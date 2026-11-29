import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { clearCoachCaches, coachDayAllowed, coachHistory, coachLive, mergePastDays, readHistoryFile } from "./coach-data.server.ts";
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
