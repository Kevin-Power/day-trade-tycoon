import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { PGlite } from "@electric-sql/pglite";
import { betterAuth } from "better-auth";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { pgliteDialect } from "./auth/pglite-dialect.ts";
import {
  AccountCheckLimits,
  RESET_DIGITS,
  RESET_LETTERS,
  RESET_MESSAGES,
  RESET_PASSWORD_BITS,
  accountExists,
  betterAuthPasswordWriter,
  findResetTarget,
  generateResetPassword,
  normalizeAccountEmail,
  resetStudentPasswordWith,
  staffAccess,
  type PasswordWriter,
} from "./account-help.server.ts";
import { GateRateLimiter } from "./gate/rate-limit.server.ts";
import type { Sql } from "./db.ts";

// 2026-11-29 (class 12/1): account check for the login page and the teacher's password reset.
function sqlFor(db: { query: <T>(query: string, params?: unknown[]) => Promise<{ rows: T[] }> }): Sql {
  const sql = (async <T>(strings: TemplateStringsArray, ...values: unknown[]) =>
    (await db.query<T>(strings.reduce((text, part, index) => text + (index ? `$${index}` : "") + part, ""), values)).rows) as Sql;
  sql.query = async <T>(query: string, params?: unknown[]) => (await db.query<T>(query, params)).rows;
  return sql;
}

const CONFIG = { teacherIds: "teacher-by-id", teacherEmails: "teacher@example.test" };

async function fixture(run: (tools: { db: PGlite; sql: Sql }) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "account-help-test-"));
  const db = new PGlite({ dataDir: join(root, "pglite") });
  try {
    for (const migration of ["0001_auth.sql", "0003_classroom.sql", "0004_admin_setup.sql", "0008_anonymous_users.sql"])
      await db.exec(await readFile(new URL("../../migrations/" + migration, import.meta.url), "utf8"));
    const users: [string, string, boolean, boolean][] = [
      // id, email, emailVerified, isAnonymous
      ["student", "student@example.test", false, false],
      ["bare", "bare@example.test", false, false],
      ["guest", "temp-guest@guest.invalid", false, true],
      ["owner", "owner@example.test", true, false],
      ["teacher-by-id", "t1@example.test", false, false],
      ["teacher-mail", "teacher@example.test", true, false],
      ["teacher-unverified", "teacher-unverified@example.test", false, false],
      ["stale-teacher", "stale@example.test", false, false],
    ];
    for (const [id, email, verified, anonymous] of users)
      await db.query('INSERT INTO "user"(id,name,email,"emailVerified","isAnonymous") VALUES($1,$2,$3,$4,$5)',
        [id, id + "-name", email, verified, anonymous]);
    await db.exec(`INSERT INTO classroom_profiles(user_id,display_name,role,class_code,tos_accepted_at) VALUES
      ('student','小安','student','GWVGZ',NOW()), ('owner','站長','teacher','GWVGZ',NOW()),
      ('stale-teacher','舊講師','teacher','GWVGZ',NOW())`);
    await db.exec(`INSERT INTO classroom_admin_setup(id,user_id) VALUES (1,'owner')`);
    await db.query(`INSERT INTO account(id,"accountId","providerId","userId",password,"updatedAt") VALUES('acc-student','student','credential','student',$1,NOW())`,
      [await hashPassword("old-password-123")]);
    for (const token of ["s1", "s2"])
      await db.query(`INSERT INTO session(id,"expiresAt",token,"updatedAt","userId") VALUES($1,NOW() + INTERVAL '1 day',$1,NOW(),'student')`, [token]);
    await run({ db, sql: sqlFor(db) });
  } finally {
    await db.close();
    await rm(root, { recursive: true, force: true });
  }
}

test("emails are normalised like Better Auth stores them: trimmed by the page, lowercased", () => {
  assert.equal(normalizeAccountEmail("  Student@Example.TEST "), "student@example.test");
  for (const bad of ["", "   ", "student", "a b@example.test", "x".repeat(250) + "@e.tw", null, 42])
    assert.equal(normalizeAccountEmail(bad), null, String(bad));
});

test("the account check counts real accounts only, whatever the case or spacing", () =>
  fixture(async ({ sql }) => {
    assert.equal(await accountExists(sql, " STUDENT@example.test "), true);
    assert.equal(await accountExists(sql, "nobody@example.test"), false);
    assert.equal(await accountExists(sql, "temp-guest@guest.invalid"), false, "guests are not accounts");
    assert.equal(await accountExists(sql, "not-an-email"), false);
  }));

test("the check tolerates a whole class on one Wi-Fi but caps each network and the site", () => {
  const previous = process.env.CLASSROOM_TRUST_PROXY;
  process.env.CLASSROOM_TRUST_PROXY = "true";
  try {
    const classroom = new Headers({ "cf-connecting-ip": "203.0.113.7" });
    const home = new Headers({ "cf-connecting-ip": "198.51.100.9" });
    const limits = new AccountCheckLimits(300, 1_200);
    for (let i = 0; i < 300; i++) assert.equal(limits.take(classroom, 1_000), true, `check ${i}`);
    assert.equal(limits.take(classroom, 1_000), false, "the 301st from one network waits");
    assert.equal(limits.take(home, 1_000), true, "another network is not blocked by the classroom");
    assert.equal(limits.take(classroom, 1_000 + 600_001), true, "ten minutes later it answers again");
    const tight = new AccountCheckLimits(300, 2);
    assert.equal(tight.take(classroom, 0), true);
    assert.equal(tight.take(home, 0), true);
    assert.equal(tight.take(new Headers({ "cf-connecting-ip": "192.0.2.1" }), 0), false, "the global cap holds");
  } finally {
    if (previous === undefined) delete process.env.CLASSROOM_TRUST_PROXY;
    else process.env.CLASSROOM_TRUST_PROXY = previous;
  }
});

test("reset passwords are easy to read aloud, unambiguous and carry at least 40 bits", () => {
  assert.ok(RESET_PASSWORD_BITS >= 40, String(RESET_PASSWORD_BITS));
  assert.doesNotMatch(RESET_LETTERS + RESET_DIGITS, /[0O1lIi o]/);
  assert.equal(new Set(RESET_LETTERS).size, RESET_LETTERS.length);
  const seen = new Set<string>();
  for (let i = 0; i < 2_000; i++) {
    const password = generateResetPassword();
    assert.match(password, /^[a-hjkmnp-z]{4}-[2-9]{4}-[a-hjkmnp-z]{4}$/, password);
    assert.ok(password.length >= 12 && password.length <= 128, "within Better Auth's 10..128");
    seen.add(password);
  }
  assert.equal(seen.size, 2_000, "no repeats in 2,000");
  // Every symbol of each alphabet is reachable: the picker is asked for exactly the alphabet sizes.
  const asked: number[] = [];
  generateResetPassword((max) => (asked.push(max), max - 1));
  assert.deepEqual(asked, [23, 23, 23, 23, 8, 8, 8, 8, 23, 23, 23, 23]);
  assert.equal(generateResetPassword((max) => max - 1), "zzzz-9999-zzzz");
  assert.equal(generateResetPassword(() => 0), "aaaa-2222-aaaa");
});

test("only a teacher (by id or verified email) or the site owner may reset", () =>
  fixture(async ({ sql, db }) => {
    const caller = (id: string, email: string | null, emailVerified: boolean) => staffAccess(sql, { id, email, emailVerified }, CONFIG);
    assert.equal(await caller("teacher-by-id", "t1@example.test", false), "teacher");
    assert.equal(await caller("teacher-mail", "teacher@example.test", true), "teacher");
    assert.equal(await caller("teacher-unverified", "teacher@example.test", false), null, "an unverified teacher email is a student");
    assert.equal(await caller("owner", "owner@example.test", true), "owner");
    assert.equal(await caller("owner", "owner@example.test", false), null);
    assert.equal(await caller("student", "student@example.test", false), null);
    assert.equal(await caller("stale-teacher", "stale@example.test", false), null, "a stored teacher profile alone grants nothing");
    await db.exec(`UPDATE "user" SET "emailVerified" = FALSE WHERE id = 'owner'`);
    assert.equal(await caller("owner", "owner@example.test", true), null, "the owner row needs the verified account");
  }));

test("the reset target is a real learner, never a guest, teacher or the owner", () =>
  fixture(async ({ sql }) => {
    assert.deepEqual(await findResetTarget(sql, " Student@Example.test", CONFIG), { ok: true, id: "student", name: "小安" });
    assert.deepEqual(await findResetTarget(sql, "bare@example.test", CONFIG), { ok: true, id: "bare", name: "bare-name" },
      "a learner who never finished the class profile still counts");
    for (const email of ["nobody@example.test", "temp-guest@guest.invalid", "not-an-email"])
      assert.deepEqual(await findResetTarget(sql, email, CONFIG), { ok: false, code: "not-found" }, email);
    for (const email of ["owner@example.test", "t1@example.test", "teacher@example.test", "stale@example.test"])
      assert.deepEqual(await findResetTarget(sql, email, CONFIG), { ok: false, code: "protected" }, email);
  }));

function dbWriter(db: PGlite, revoke?: () => Promise<void>): PasswordWriter {
  return {
    hash: hashPassword,
    setPassword: async (userId, hash) => {
      await db.query(`UPDATE account SET password = $1 WHERE "userId" = $2 AND "providerId" = 'credential'`, [hash, userId]);
    },
    revokeSessions: revoke ?? (async (userId) => { await db.query(`DELETE FROM session WHERE "userId" = $1`, [userId]); }),
  };
}
function recorder() {
  const lines: unknown[][] = [];
  return { lines, log: { info: (...args: unknown[]) => lines.push(args), warn: (...args: unknown[]) => lines.push(args) } };
}
const TEACHER = { id: "teacher-mail", email: "teacher@example.test", emailVerified: true };

test("a teacher's reset gives a new password Better Auth can verify and signs the learner out", () =>
  fixture(async ({ sql, db }) => {
    const { lines, log } = recorder();
    const result = await resetStudentPasswordWith({ sql, caller: TEACHER, email: "student@example.test", config: CONFIG, writer: dbWriter(db), log });
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.name, "小安");
    const stored = (await db.query<{ password: string }>(`SELECT password FROM account WHERE "userId" = 'student'`)).rows[0].password;
    assert.equal(await verifyPassword({ hash: stored, password: result.password }), true, "the new password works");
    assert.equal(await verifyPassword({ hash: stored, password: "old-password-123" }), false, "the old one no longer does");
    assert.equal((await db.query(`SELECT 1 FROM session WHERE "userId" = 'student'`)).rows.length, 0);
    // Only ids are logged: no email, no password.
    assert.deepEqual(lines, [["[staff] password reset", { target: "student", by: "teacher-mail" }]]);
    assert.doesNotMatch(JSON.stringify(lines), new RegExp(`${result.password}|@`));
  }));

test("refusals: students, unknown emails, guests, teachers, the owner, bad input and too many resets", () =>
  fixture(async ({ sql, db }) => {
    const writes: string[] = [];
    const writer: PasswordWriter = { ...dbWriter(db), setPassword: async (userId) => { writes.push(userId); } };
    const reset = (caller: typeof TEACHER, email: unknown, limiter = new GateRateLimiter(60, 600_000)) =>
      resetStudentPasswordWith({ sql, caller, email, config: CONFIG, writer, limiter, log: recorder().log });
    const student = { id: "student", email: "student@example.test", emailVerified: false };
    assert.deepEqual(await reset(student, "bare@example.test"), { ok: false, code: "forbidden", message: RESET_MESSAGES.forbidden });
    assert.deepEqual(await reset(TEACHER, "nobody@example.test"), { ok: false, code: "not-found", message: "找不到這個信箱的帳號。請和學生確認註冊時用的信箱。" });
    assert.equal((await reset(TEACHER, "temp-guest@guest.invalid")).ok, false);
    for (const email of ["owner@example.test", "t1@example.test", "teacher@example.test"])
      assert.deepEqual(await reset(TEACHER, email), { ok: false, code: "protected", message: "這是講師或管理者帳號，不能在這裡重設。" }, email);
    assert.deepEqual(await reset(TEACHER, "student"), { ok: false, code: "invalid-email", message: RESET_MESSAGES.invalidEmail });
    const owner = { id: "owner", email: "owner@example.test", emailVerified: true };
    assert.equal((await reset(owner, "bare@example.test")).ok, true, "the owner may reset a learner");
    const limiter = new GateRateLimiter(2, 600_000);
    assert.equal((await reset(TEACHER, "bare@example.test", limiter)).ok, true);
    assert.equal((await reset(TEACHER, "bare@example.test", limiter)).ok, true);
    assert.deepEqual(await reset(TEACHER, "bare@example.test", limiter), { ok: false, code: "busy", message: RESET_MESSAGES.busy });
    assert.deepEqual(writes, ["bare", "bare", "bare"], "nothing else was written");
  }));

// 2026-11-29 (石大哥 講師平台): the teacher's own link (/coach) has no account; it may reset as a teacher does.
test("an open teacher link may reset a learner, with or without an account, logged and limited by the link's id", () =>
  fixture(async ({ sql, db }) => {
    const writes: string[] = [];
    const writer: PasswordWriter = { ...dbWriter(db), setPassword: async (userId) => { writes.push(userId); } };
    const { lines, log } = recorder();
    const limiter = new GateRateLimiter(1, 600_000);
    const link = { passId: "shi" };
    const student = { id: "student", email: "student@example.test", emailVerified: false };
    const first = await resetStudentPasswordWith({ sql, caller: null, link, email: "bare@example.test", config: CONFIG, writer, limiter, log });
    assert.equal(first.ok, true);
    assert.deepEqual(lines, [["[staff] password reset", { target: "bare", by: "teacher-link:shi" }]]);
    assert.deepEqual(
      await resetStudentPasswordWith({ sql, caller: student, link, email: "bare@example.test", config: CONFIG, writer, limiter, log }),
      { ok: false, code: "busy", message: RESET_MESSAGES.busy },
      "a student account on the teacher's device counts as the link, under its limit",
    );
    assert.deepEqual(
      await resetStudentPasswordWith({ sql, caller: null, link, email: "owner@example.test", config: CONFIG, writer, log }),
      { ok: false, code: "protected", message: RESET_MESSAGES.protected },
      "a link can never reset a teacher or the owner",
    );
    assert.deepEqual(
      await resetStudentPasswordWith({ sql, caller: null, link: null, email: "bare@example.test", config: CONFIG, writer, log }),
      { ok: false, code: "forbidden", message: RESET_MESSAGES.forbidden },
    );
    assert.deepEqual(writes, ["bare"]);
  }));

test("a failed sign-out elsewhere does not lose the new password", () =>
  fixture(async ({ sql, db }) => {
    const { lines, log } = recorder();
    const writer = dbWriter(db, async () => { throw new Error("session store down"); });
    const result = await resetStudentPasswordWith({ sql, caller: TEACHER, email: "student@example.test", config: CONFIG, writer, log });
    assert.equal(result.ok, true);
    assert.deepEqual(lines[0], ["[staff] password reset: old sessions not revoked", { target: "student" }]);
  }));

test("the Better Auth writer updates a credential account, adds one if missing, and revokes sessions", async () => {
  const calls: unknown[][] = [];
  const context = (providers: string[]) => ({
    password: { hash: async (password: string) => `hashed:${password}` },
    internalAdapter: {
      findAccounts: async () => providers.map((providerId) => ({ providerId })),
      updatePassword: async (...args: unknown[]) => { calls.push(["update", ...args]); },
      createAccount: async (account: unknown) => { calls.push(["create", account]); return account; },
      deleteUserSessions: async (userId: string) => { calls.push(["revoke", userId]); },
    },
  });
  const withPassword = betterAuthPasswordWriter(context(["credential"]));
  assert.equal(await withPassword.hash("abcd-2345-wxyz"), "hashed:abcd-2345-wxyz");
  await withPassword.setPassword("u1", "h1");
  await betterAuthPasswordWriter(context(["google"])).setPassword("u2", "h2");
  await withPassword.revokeSessions("u1");
  assert.deepEqual(calls, [
    ["update", "u1", "h1"],
    ["create", { userId: "u2", providerId: "credential", accountId: "u2", password: "h2" }],
    ["revoke", "u1"],
  ]);
});

// The real Better Auth (1.6.30) on PGlite: what the reset writes, its own sign-in accepts.
test("Better Auth signs the learner in with the reset password, refuses the old one, and ends old sessions", async () => {
  const root = await mkdtemp(join(tmpdir(), "account-help-auth-"));
  const pg = new PGlite({ dataDir: join(root, "pglite") });
  try {
    for (const migration of ["0001_auth.sql", "0008_anonymous_users.sql"])
      await pg.exec(await readFile(new URL("../../migrations/" + migration, import.meta.url), "utf8"));
    const auth = betterAuth({
      baseURL: "http://localhost:8080",
      secret: "test-secret-".repeat(4),
      database: { dialect: pgliteDialect(() => pg), type: "postgres", transaction: true },
      emailAndPassword: { enabled: true, minPasswordLength: 10, maxPasswordLength: 128 },
      logger: { disabled: true },
    });
    const email = "learner@example.test";
    const { user } = await auth.api.signUpEmail({ body: { email, password: "old-password-123", name: "小安" } });
    const sessions = async () =>
      (await pg.query<{ n: number }>(`SELECT count(*)::int AS n FROM session WHERE "userId" = $1`, [user.id])).rows[0].n;
    assert.equal(await sessions(), 1);
    const writer = betterAuthPasswordWriter(await auth.$context);
    const password = generateResetPassword();
    await writer.setPassword(user.id, await writer.hash(password));
    await writer.revokeSessions(user.id);
    assert.equal(await sessions(), 0, "signed out everywhere");
    assert.equal((await auth.api.signInEmail({ body: { email, password } })).user.id, user.id);
    await assert.rejects(auth.api.signInEmail({ body: { email, password: "old-password-123" } }),
      (error: { body?: { code?: string } }) => error.body?.code === "INVALID_EMAIL_OR_PASSWORD");
  } finally {
    await pg.close();
    await rm(root, { recursive: true, force: true });
  }
});
