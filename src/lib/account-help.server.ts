import { randomInt } from "node:crypto";
import { z } from "zod";
import { classroomRole, type ClassroomIdentity } from "./classroom-policy.ts";
import { GateRateLimiter, gateRateKey } from "./gate/rate-limit.server.ts";
import type { Sql } from "./db.ts";

/**
 * 2026-11-29 (class 12/1): account help for learners who cannot get in. In the 11/24 class 12 of 13 account sign-ins
 * failed and 42 new guests were made that day: students gave up on their accounts. Two pieces live here:
 *  - the account check the login page asks after Better Auth's single 401, so it can say 「還沒有註冊」 or 「密碼不對」;
 *  - the teacher's password reset (the site sends no mail, so 忘記密碼 means 「找講師」).
 * No email address or password is ever logged; only user ids are.
 */

/** Better Auth stores emails lowercased and looks them up as given; the login page trims before sending. */
export function normalizeAccountEmail(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const email = input.trim().toLowerCase();
  if (!email || email.length > 254 || !z.email().safeParse(email).success) return null;
  return email;
}

/** Only real (non-guest) accounts count: guests carry made-up guest.invalid addresses. */
export async function accountExists(sql: Sql, email: unknown): Promise<boolean> {
  const normalized = normalizeAccountEmail(email);
  if (!normalized) return false;
  const rows = await sql<{ one: number }>`
    SELECT 1 AS one FROM "user" WHERE email = ${normalized} AND NOT "isAnonymous" LIMIT 1`;
  return rows.length > 0;
}

/**
 * A whole class signs in together on one classroom Wi-Fi (one IP for ~100 learners), so the per-network limit is
 * generous; the global cap bounds what anyone holding the entry code can probe in ten minutes.
 */
export class AccountCheckLimits {
  private sources: GateRateLimiter;
  private global: GateRateLimiter;
  constructor(perSource = 300, total = 1_200, windowMs = 600_000) {
    this.sources = new GateRateLimiter(perSource, windowMs, 5_000);
    this.global = new GateRateLimiter(total, windowMs, 1);
  }
  take(headers: Headers, now = Date.now()): boolean {
    return this.sources.take(gateRateKey(headers), now) && this.global.take("all", now);
  }
}
export const accountCheckLimits = new AccountCheckLimits();

// Easy to read aloud and to type on a phone: two letter groups around one digit group (one keyboard switch each
// way), nothing that looks like another character (no i, l, o, 0, 1). 8 letters x log2(23) + 4 digits x log2(8)
// is about 48 bits of crypto randomness; 14 characters with the dashes, over Better Auth's 10-character minimum.
export const RESET_LETTERS = "abcdefghjkmnpqrstuvwxyz";
export const RESET_DIGITS = "23456789";
export const RESET_PASSWORD_BITS = 8 * Math.log2(RESET_LETTERS.length) + 4 * Math.log2(RESET_DIGITS.length);

export function generateResetPassword(pick: (max: number) => number = randomInt): string {
  const group = (alphabet: string) =>
    Array.from({ length: 4 }, () => alphabet[pick(alphabet.length)]).join("");
  return `${group(RESET_LETTERS)}-${group(RESET_DIGITS)}-${group(RESET_LETTERS)}`;
}

export type TeacherConfig = { teacherIds?: string; teacherEmails?: string };
export function teacherConfig(env: NodeJS.ProcessEnv = process.env): TeacherConfig {
  return { teacherIds: env.CLASSROOM_TEACHER_IDS, teacherEmails: env.TEACHER_EMAILS };
}

/**
 * The site owner, under the same conditions as course-inquiries.server.ts ownerRecord (verified email, teacher
 * profile, statement accepted). No FOR SHARE: this runs outside a transaction because the password write below goes
 * through Better Auth's own adapter, which on PGlite would wait forever behind an open transaction.
 */
async function siteOwnerId(sql: Sql): Promise<string | null> {
  const rows = await sql<{ user_id: string }>`
    SELECT setup.user_id FROM classroom_admin_setup setup
    JOIN "user" u ON u.id = setup.user_id
    JOIN classroom_profiles profile ON profile.user_id = setup.user_id
    WHERE setup.id = 1 AND u."emailVerified" = TRUE
      AND profile.role = 'teacher' AND profile.tos_accepted_at IS NOT NULL`;
  return rows[0]?.user_id ?? null;
}

export type StaffCaller = { id: string; email: string | null; emailVerified: boolean };

/** A teacher (classroomRole) or the site owner may reset a learner's password; nobody else. */
export async function staffAccess(
  sql: Sql,
  caller: StaffCaller,
  config: TeacherConfig,
): Promise<"teacher" | "owner" | null> {
  if (classroomRole(caller, config) === "teacher") return "teacher";
  if (caller.emailVerified !== true) return null;
  return (await siteOwnerId(sql)) === caller.id ? "owner" : null;
}

export type ResetTarget =
  | { ok: true; id: string; name: string }
  | { ok: false; code: "not-found" | "protected" };

/**
 * The learner whose password a teacher resets: a real account (not a guest) that is not a teacher and not the owner.
 * Protection is broad on purpose: any owner-setup row, a stored teacher profile, or a current teacher by config.
 */
export async function findResetTarget(sql: Sql, email: unknown, config: TeacherConfig): Promise<ResetTarget> {
  const normalized = normalizeAccountEmail(email);
  if (!normalized) return { ok: false, code: "not-found" };
  const rows = await sql<{
    id: string;
    email: string;
    emailVerified: boolean;
    isAnonymous: boolean;
    name: string | null;
    display_name: string | null;
    role: string | null;
    owner: boolean;
  }>`
    SELECT u.id, u.email, u."emailVerified", u."isAnonymous", u.name, p.display_name, p.role,
      EXISTS (SELECT 1 FROM classroom_admin_setup setup WHERE setup.user_id = u.id) AS owner
    FROM "user" u LEFT JOIN classroom_profiles p ON p.user_id = u.id
    WHERE u.email = ${normalized}`;
  const row = rows[0];
  if (!row || row.isAnonymous) return { ok: false, code: "not-found" };
  const identity: ClassroomIdentity = { id: row.id, email: row.email, emailVerified: row.emailVerified };
  if (row.owner || row.role === "teacher" || classroomRole(identity, config) === "teacher")
    return { ok: false, code: "protected" };
  return { ok: true, id: row.id, name: (row.display_name || row.name || "").trim() };
}

/** Writes through Better Auth so its own sign-in can verify the hash. */
export type PasswordWriter = {
  hash(password: string): Promise<string>;
  setPassword(userId: string, hash: string): Promise<void>;
  revokeSessions(userId: string): Promise<void>;
};

type BetterAuthPasswordContext = {
  password: { hash(password: string): Promise<string> };
  internalAdapter: {
    findAccounts(userId: string): Promise<{ providerId: string }[]>;
    updatePassword(userId: string, password: string): Promise<void>;
    createAccount(account: { userId: string; providerId: string; accountId: string; password: string }): Promise<unknown>;
    deleteUserSessions(userId: string): Promise<void>;
  };
};

/** The same steps as Better Auth's admin plugin setUserPassword (1.6.30), plus signing the learner out everywhere. */
export function betterAuthPasswordWriter(context: BetterAuthPasswordContext): PasswordWriter {
  return {
    hash: (password) => context.password.hash(password),
    setPassword: async (userId, hash) => {
      const accounts = await context.internalAdapter.findAccounts(userId);
      if (accounts.some((account) => account.providerId === "credential"))
        await context.internalAdapter.updatePassword(userId, hash);
      else
        await context.internalAdapter.createAccount({
          userId,
          providerId: "credential",
          accountId: userId,
          password: hash,
        });
    },
    revokeSessions: (userId) => context.internalAdapter.deleteUserSessions(userId),
  };
}

export const RESET_MESSAGES = {
  forbidden: "只有講師可以重設學員密碼。",
  invalidEmail: "信箱格式不對，請再檢查一次。",
  notFound: "找不到這個信箱的帳號。請和學生確認註冊時用的信箱。",
  protected: "這是講師或管理者帳號，不能在這裡重設。",
  busy: "重設太多次了，請等幾分鐘再試。",
} as const;

export type ResetResult =
  | { ok: true; password: string; name: string }
  | { ok: false; code: "forbidden" | "invalid-email" | "not-found" | "protected" | "busy"; message: string };

// A stolen teacher session should not be able to lock out a whole class in one go.
export const resetLimits = new GateRateLimiter(60, 600_000, 200);

export async function resetStudentPasswordWith(input: {
  sql: Sql;
  /** The signed-in account, if any (a teacher-link device has none). */
  caller: StaffCaller | null;
  /** 2026-11-29 (石大哥 講師平台): an open teacher link on this device (checked by classToolsMiddleware). */
  link?: { passId: string } | null;
  email: unknown;
  config: TeacherConfig;
  writer: PasswordWriter;
  limiter?: Pick<GateRateLimiter, "take">;
  generate?: () => string;
  log?: Pick<Console, "info" | "warn">;
}): Promise<ResetResult> {
  const { sql, caller, link, config, writer, limiter = resetLimits, generate = generateResetPassword, log = console } = input;
  const staff = caller ? await staffAccess(sql, caller, config) : null;
  if (!staff && !link) return { ok: false, code: "forbidden", message: RESET_MESSAGES.forbidden };
  // Who reset it, for the log and the limit: the account, or the teacher link by its id (never its token).
  const by = staff && caller ? caller.id : `teacher-link:${link?.passId ?? ""}`;
  if (!limiter.take(by)) return { ok: false, code: "busy", message: RESET_MESSAGES.busy };
  if (!normalizeAccountEmail(input.email))
    return { ok: false, code: "invalid-email", message: RESET_MESSAGES.invalidEmail };
  const target = await findResetTarget(sql, input.email, config);
  if (!target.ok)
    return target.code === "protected"
      ? { ok: false, code: "protected", message: RESET_MESSAGES.protected }
      : { ok: false, code: "not-found", message: RESET_MESSAGES.notFound };
  const password = generate();
  await writer.setPassword(target.id, await writer.hash(password));
  try {
    await writer.revokeSessions(target.id);
  } catch {
    // The new password already works; an old session elsewhere simply stays until it expires.
    log.warn("[staff] password reset: old sessions not revoked", { target: target.id });
  }
  log.info("[staff] password reset", { target: target.id, by });
  return { ok: true, password, name: target.name };
}
