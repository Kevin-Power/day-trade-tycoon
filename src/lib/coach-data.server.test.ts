import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { clearCoachCaches, coachDay, coachDayAllowed, coachHistory, coachLive, coachStudents, mergePastDays, readHistoryFile } from "./coach-data.server.ts";
import { pastDaySummary, type CoachPastDay } from "./coach-stats.ts";
import type { Sql } from "./db.ts";

// 2026-11-29 (石大哥 講師平台): the answers around the numbers: allowed days, the kept class-day file, the shapes.
const NOW = Date.parse("2026-12-01T20:30:00+08:00");

function summary(date: string, people: number): CoachPastDay {
  return { ...pastDaySummary(date, []), people, rounds: people * 2 };
}

/** A database that answers every query with the same rows. */
function fakeSql(rows: Record<string, unknown>[] = []): Sql & { queries: string[] } {
  const queries: string[] = [];
  const sql = (async () => rows) as unknown as Sql & { queries: string[] };
  sql.query = async <T>(text: string) => {
    queries.push(text);
    return rows as T[];
  };
  sql.queries = queries;
  return sql;
}

test("a day page may be today or up to 400 days back, never ahead or malformed", () => {
  assert.equal(coachDayAllowed("2026-12-01", NOW), true);
  assert.equal(coachDayAllowed("2026-11-10", NOW), true);
  assert.equal(coachDayAllowed("2026-12-02", NOW), false);
  assert.equal(coachDayAllowed("2025-10-01", NOW), false);
  for (const bad of ["2026-02-30", "12/01", "", null, 20261201]) assert.equal(coachDayAllowed(bad, NOW), false, String(bad));
});

test("kept class days outlive the guest purge: a smaller recount never replaces a bigger one", () => {
  const kept = new Map([
    ["2026-11-10", summary("2026-11-10", 164)],
    ["2026-11-17", summary("2026-11-17", 40)],
  ]);
  const { days, changed } = mergePastDays([summary("2026-11-10", 3), summary("2026-11-17", 41), summary("2026-11-24", 54)], kept);
  assert.equal(changed, true);
  assert.deepEqual(days.map((day) => [day.date, day.people]), [["2026-11-24", 54], ["2026-11-17", 41], ["2026-11-10", 164]]);
  assert.equal(mergePastDays([summary("2026-11-10", 164)], new Map([["2026-11-10", summary("2026-11-10", 164)]])).changed, false);
});

test("the kept file is read defensively: missing, foreign or broken files keep nothing", () => {
  const dir = mkdtempSync(join(tmpdir(), "coach-history-"));
  assert.equal(readHistoryFile(join(dir, "none.json")).size, 0);
  assert.equal(readHistoryFile(null).size, 0);
  const file = join(dir, "coach-history.json");
  writeFileSync(file, "{not json");
  assert.equal(readHistoryFile(file).size, 0);
  writeFileSync(file, JSON.stringify({ days: [summary("2026-11-24", 54), { date: "x", people: 1 }, null] }));
  assert.deepEqual([...readHistoryFile(file).keys()], ["2026-11-24"]);
});

test("history counts, keeps and lists class days; the live count reads only today's rounds", async () => {
  clearCoachCaches();
  const dir = mkdtempSync(join(tmpdir(), "coach-history-"));
  const historyFile = join(dir, "coach-history.json");
  writeFileSync(historyFile, JSON.stringify({ days: [summary("2026-11-10", 164)] }));
  const sql = fakeSql();
  const history = await coachHistory({ sql, config: {}, now: NOW, dir: "", historyFile });
  assert.equal(history.today, "2026-12-01");
  assert.deepEqual(history.days.map((day) => [day.date, day.people]), [["2026-11-10", 164]], "kept days show with no rounds left");
  assert.deepEqual(history.practiceDays, []);
  assert.equal(JSON.parse(readFileSync(historyFile, "utf8")).days[0].people, 164, "the file is left as it was");

  const live = await coachLive({ sql, config: {}, now: NOW, dir: "" });
  assert.equal(live.ok, true);
  assert.equal(live.date, "2026-12-01");
  assert.equal(live.lesson, null, "no market data: no 上課行情");
  assert.deepEqual(live.counts, { active: 0, people: 0, rounds: 0, played: 0, ordered: 0, filled: 0, reached: 0, reviewed: 0, up: 0, down: 0 });
  assert.ok(sql.queries.every((text) => /FROM morning_sessions/.test(text)));
  clearCoachCaches();
});

/** One account's round as `morning_sessions` gives it: 10 張 8046 at 810, out by the 停損 at 800. */
function accountRow(created: string): Record<string, unknown> {
  const ms = Date.parse(created);
  return {
    id: "11111111-1111-1111-1111-111111111111",
    user_id: "user-1",
    lesson_id: "fubon-20261201-am",
    completed: true,
    created_ms: ms,
    updated_ms: ms + 20 * 60_000,
    guest: false,
    name: "小安",
    cursor: 90,
    equity: 10_000_000 - 125_766,
    starting: 10_000_000,
    abandoned: false,
    focus_code: "8046",
    entry: null,
    stop: null,
    reflected: true,
    reflection: null,
    orders: [{ id: "b1" }, { id: "s1", auto: "stopLoss" }],
    fills: [
      { id: "b1", code: "8046", side: "buy", shares: 10_000, price: 810, fee: 6_926, tax: 0 },
      { id: "s1", code: "8046", side: "sell", shares: 10_000, price: 800, fee: 6_840, tax: 12_000 },
    ],
    exit: { takeProfitTicks: 0, stopLossTicks: 10 },
    positions: [{ code: "8046", shares: 0, averageCost: 0 }],
  };
}

test("出席紀錄 reads accounts only and lays out each one's days; a day's page carries its 部位風險", async () => {
  clearCoachCaches();
  const sql = fakeSql([accountRow("2026-12-01T20:00:00+08:00")]);
  const now = Date.parse("2026-12-04T21:00:00+08:00");
  const view = await coachStudents({ sql, config: {}, now, dir: "", historyFile: null });
  assert.equal(view.ok, true);
  assert.equal(view.today, "2026-12-04");
  assert.deepEqual(view.classes, [], "one person is not a class");
  assert.equal(view.students.length, 1);
  const [student] = view.students;
  assert.equal(student.name, "小安");
  assert.deepEqual(student.practice, ["2026-12-01"]);
  assert.equal(student.days[0].level, "high");
  assert.equal(student.days[0].worst, -125_766);
  assert.equal(student.days[0].stop, -125_766);
  assert.ok(!JSON.stringify(view).includes("user-1"), "no user id goes out");
  assert.ok(sql.queries.some((text) => /AND NOT u\."isAnonymous"/.test(text)), "the 出席紀錄 query leaves guests out in SQL");
  assert.ok(sql.queries.filter((text) => /AND NOT u\."isAnonymous"/.test(text)).length === 1, "only that query does");

  const day = await coachDay({ sql, config: {}, now, dir: "" }, "2026-12-01");
  assert.equal(day.risk.summary.people, 1);
  assert.equal(day.risk.lines[0].name, "小安");
  assert.equal(day.risk.lines[0].level, "high");
  assert.deepEqual(day.risk.summary.orderSizes.map((size) => size.count), [0, 0, 1, 0]);
  clearCoachCaches();
});
