import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { PGlite } from "@electric-sql/pglite";
import { loadCoachRuns } from "./coach-runs.server.ts";
import { clearCoachCaches, coachDay, coachHistory, coachLive } from "./coach-data.server.ts";
import { dayReflections, dayScores, personNames } from "./coach-stats.ts";
import type { Sql } from "./db.ts";

// 2026-11-29 (石大哥 講師平台): the rounds the coach pages count come from morning_sessions, staff left out in SQL.
function sqlFor(db: PGlite): Sql {
  const sql = (async <T>(strings: TemplateStringsArray, ...values: unknown[]) =>
    (await db.query<T>(strings.reduce((text, part, index) => text + (index ? `$${index}` : "") + part, ""), values)).rows) as Sql;
  sql.query = async <T>(query: string, params?: unknown[]) => (await db.query<T>(query, params)).rows;
  return sql;
}

const CONFIG = { teacherIds: "teacher-by-id", teacherEmails: " Teacher@Example.test " };
const at = (time: string, date = "2026-12-01") => Date.parse(`${date}T${time}:00+08:00`);

test("coach rounds: guests and students in, teachers and the owner out, no e-mail or id in what is shown", async () => {
  const root = await mkdtemp(join(tmpdir(), "coach-runs-test-"));
  const db = new PGlite({ dataDir: join(root, "pglite") });
  try {
    for (const migration of ["0001_auth.sql", "0003_classroom.sql", "0004_admin_setup.sql", "0007_morning_replay.sql", "0008_anonymous_users.sql"])
      await db.exec(await readFile(new URL("../../migrations/" + migration, import.meta.url), "utf8"));
    const users: [string, string, string, boolean, boolean][] = [
      // id, name, email, emailVerified, isAnonymous
      ["student", "student-name", "student@example.test", false, false],
      ["mailname", "mail@example.test", "mail@example.test", false, false],
      ["guest-a", "Guest", "temp-a@guest.invalid", false, true],
      ["guest-b", "Guest", "temp-b@guest.invalid", false, true],
      ["owner", "owner-name", "owner@example.test", true, false],
      ["teacher-by-id", "t1", "t1@example.test", false, false],
      ["teacher-mail", "t2", "teacher@example.test", true, false],
      ["teacher-unverified", "t3", "teacher-copy@example.test", false, false],
      ["profile-teacher", "t4", "t4@example.test", false, false],
    ];
    for (const [id, name, email, verified, anonymous] of users)
      await db.query('INSERT INTO "user"(id,name,email,"emailVerified","isAnonymous") VALUES($1,$2,$3,$4,$5)', [id, name, email, verified, anonymous]);
    await db.exec(`INSERT INTO classroom_profiles(user_id,display_name,role,class_code) VALUES
      ('student','小安','student','GWVGZ'), ('owner','站長','teacher','GWVGZ'), ('profile-teacher','老師','teacher','GWVGZ')`);
    await db.exec(`INSERT INTO classroom_admin_setup(id,user_id) VALUES (1,'owner')`);
    let serial = 0;
    const insert = async (user: string, created: number, updated: number, state: Record<string, unknown>, completed = false) => {
      serial += 1;
      const id = `00000000-0000-4000-8000-${String(serial).padStart(12, "0")}`;
      await db.query(
        `INSERT INTO morning_sessions(id,user_id,lesson_id,state_json,completed,created_at,updated_at) VALUES($1::uuid,$2,$3,$4::jsonb,$5,$6::timestamptz,$7::timestamptz)`,
        [id, user, "fubon-20261127-am", JSON.stringify(state), completed, new Date(created).toISOString(), new Date(updated).toISOString()],
      );
    };
    const state = (pnl: number, extra: Record<string, unknown> = {}) => ({
      cursor: 60,
      startingCash: 10_000_000,
      equity: 10_000_000 + pnl,
      plan: { focusCode: "2308", entry: "價格站上前高（圖上標「前高」的虛線）再買", stop: "跌破前高就賣", bias: "bullish", reason: "r" },
      orders: [{ id: "o1", code: "2308", side: "buy", status: "filled" }],
      fills: [{ id: "o1", code: "2308", side: "buy", price: 100, shares: 1000, fee: 20, tax: 0, t: 300 }],
      reflection: "",
      ...extra,
    });
    await insert("student", at("20:00"), at("20:30"), state(1_500, { reflection: "有等過前高" }), true);
    await insert(
      "mailname",
      at("20:01"),
      at("20:20"),
      state(-300, {
        plan: { focusCode: "2308", entry: "e", stop: "s", bias: "bullish", reason: "r", exit: { takeProfitTicks: 2, stopLossTicks: 6 } },
        positions: [{ code: "2308", shares: 1000, averageCost: 100 }, { code: "2303", shares: 0, averageCost: 0 }],
      }),
    );
    await insert("guest-b", at("20:02"), at("20:40"), state(0, { cursor: 4, orders: [], fills: [] }));
    await insert("guest-a", at("20:03"), at("20:10"), state(200, { abandoned: true }), true);
    for (const staff of ["owner", "teacher-by-id", "teacher-mail", "profile-teacher"])
      await insert(staff, at("20:05"), at("20:06"), state(99_999, { reflection: "staff" }), true);
    await insert("teacher-unverified", at("20:07"), at("20:08"), state(10));
    // Another day: out of range, unless saved recently.
    await insert("student", at("21:00", "2026-11-30"), at("20:39"), state(5));
    await insert("guest-a", at("21:00", "2026-11-24"), at("21:30", "2026-11-24"), state(7));

    const sql = sqlFor(db);
    const from = at("00:00");
    const to = from + 24 * 60 * 60 * 1000;
    const runs = await loadCoachRuns(sql, { from, to }, CONFIG);
    assert.deepEqual(runs.map((run) => run.person), ["student", "mailname", "guest-b", "guest-a", "teacher-unverified"]);
    const student = runs[0];
    assert.equal(student.name, "小安", "the class display name first");
    assert.equal(student.reflected, true);
    assert.equal(student.reflection, "", "no text unless asked for");
    assert.equal(student.entry, "");
    assert.equal(student.lessonDate, "2026-11-27");
    assert.equal(student.focusCode, "2308");
    assert.equal(student.equity - student.startingCash, 1_500);
    assert.equal(student.createdAt, at("20:00"));
    assert.deepEqual(student.fills, [{ id: "o1", code: "2308", side: "buy", shares: 1000, price: 100, fee: 20, tax: 0 }]);
    assert.equal(student.exit, null, "no 自動出場 in the plan");
    assert.deepEqual(student.open, []);
    assert.deepEqual(runs[1].exit, { takeProfitTicks: 2, stopLossTicks: 6 });
    assert.deepEqual(runs[1].open, [{ code: "2308", shares: 1000 }], "only stocks still held");
    assert.equal(runs[3].abandoned, true);
    assert.equal(runs[2].name, "", "a guest has no account name");

    // 出席紀錄 (2026-12-04): accounts only, staff still out.
    const accounts = await loadCoachRuns(sql, { from, to, accountsOnly: true }, CONFIG);
    assert.deepEqual(accounts.map((run) => run.person), ["student", "mailname", "teacher-unverified"]);

    const recent = await loadCoachRuns(sql, { from, to, savedSince: at("20:35") }, CONFIG);
    assert.equal(recent.length, 6, "yesterday's round saved at 20:39 comes along");

    const withText = await loadCoachRuns(sql, { from, to, withText: true }, CONFIG);
    assert.equal(withText[0].reflection, "有等過前高");
    assert.match(withText[0].entry, /前高/);
    const names = personNames(withText);
    const shown = JSON.stringify({ scores: dayScores(withText, names), reflections: dayReflections(withText, names) });
    for (const secret of ["@", "student-name", "guest.invalid", "00000000-", "guest-a", "staff", "99999"])
      assert.ok(!shown.includes(secret), `nothing like ${secret} is shown`);
    assert.ok(shown.includes("訪客 1 號") && shown.includes("小安") && shown.includes('"mail"'));
  } finally {
    await db.close();
    await rm(root, { recursive: true, force: true });
  }
});

// 2026-12-07: a round started under a partner's link (真波股研, `via: "partner"`) never reaches the teacher's pages.
test("coach rounds: a 真波 member's rounds are left out of every coach view; a normal student is still counted", async () => {
  const root = await mkdtemp(join(tmpdir(), "coach-runs-partner-"));
  const db = new PGlite({ dataDir: join(root, "pglite") });
  clearCoachCaches();
  try {
    for (const migration of ["0001_auth.sql", "0003_classroom.sql", "0004_admin_setup.sql", "0007_morning_replay.sql", "0008_anonymous_users.sql"])
      await db.exec(await readFile(new URL("../../migrations/" + migration, import.meta.url), "utf8"));
    for (const [id, name, anonymous] of [["student", "student-name", false], ["member", "truewave-member", false], ["guest-tw", "Guest", true]] as const)
      await db.query('INSERT INTO "user"(id,name,email,"emailVerified","isAnonymous") VALUES($1,$2,$3,FALSE,$4)', [id, name, `${id}@example.test`, anonymous]);
    await db.exec(`INSERT INTO classroom_profiles(user_id,display_name,role,class_code) VALUES
      ('student','小安','student','GWVGZ'), ('member','真波會員','student','GWVGZ')`);
    let serial = 0;
    const insert = async (user: string, created: number, state: Record<string, unknown>) => {
      serial += 1;
      await db.query(
        `INSERT INTO morning_sessions(id,user_id,lesson_id,state_json,completed,created_at,updated_at) VALUES($1::uuid,$2,$3,$4::jsonb,TRUE,$5::timestamptz,$5::timestamptz)`,
        [`00000000-0000-4000-8000-${String(serial).padStart(12, "0")}`, user, "fubon-20261127-am", JSON.stringify(state), new Date(created).toISOString()],
      );
    };
    const state = (extra: Record<string, unknown> = {}) => ({
      cursor: 60, startingCash: 10_000_000, equity: 10_001_000, reflection: "有等過前高",
      plan: { focusCode: "2308", entry: "站上前高再買", stop: "s", bias: "bullish", reason: "r" },
      orders: [{ id: "o1" }], fills: [{ id: "o1", code: "2308", side: "buy" }], ...extra,
    });
    // Each of five people practises: the student as before, and a 真波 member (an account and a guest) under the link.
    await insert("student", at("20:00"), state());
    await insert("member", at("20:01"), state({ via: "partner", reflection: "真波會員的復盤" }));
    await insert("guest-tw", at("20:02"), state({ via: "partner", plan: { focusCode: "2308", entry: "真波會員的進場", stop: "s", bias: "bullish", reason: "r" } }));
    // A mark that is not "partner" (an old or foreign value) is a normal round.
    await insert("member", at("20:03"), state({ via: "code" }));

    const sql = sqlFor(db);
    const from = at("00:00");
    const to = from + 24 * 60 * 60 * 1000;
    for (const query of [{ from, to }, { from, to, withText: true }, { from, to, savedSince: at("00:00", "2026-11-01") }]) {
      const runs = await loadCoachRuns(sql, query, CONFIG);
      assert.deepEqual(runs.map((run) => run.person), ["student", "member"], JSON.stringify(query));
      assert.ok(!JSON.stringify(runs).includes("真波會員的"), "no partner plan or 復盤 text");
    }

    const deps = { sql, config: CONFIG, now: at("20:30"), dir: "", historyFile: join(root, "coach-history.json") };
    const live = await coachLive(deps);
    assert.equal(live.counts.people, 2, "the student and the member's own normal round");
    assert.equal(live.counts.rounds, 2);
    const day = await coachDay(deps, "2026-12-01");
    assert.ok(!JSON.stringify(day).includes("真波會員的"), "the day view shows no partner text");
    assert.equal(day.scores.people, 2);
    assert.equal(day.reflections.length, 2, "the student's and the member's normal round");
    const history = await coachHistory(deps);
    assert.ok(history.practiceDays.includes("2026-12-01"));
  } finally {
    clearCoachCaches();
    await db.close();
    await rm(root, { recursive: true, force: true });
  }
});
