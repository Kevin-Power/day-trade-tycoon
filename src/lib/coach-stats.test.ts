import assert from "node:assert/strict";
import { test } from "node:test";
import {
  bestRounds,
  classDays,
  coachLessonDate,
  dayReflections,
  dayScores,
  displayName,
  exitCounts,
  isClassDay,
  liveCounts,
  median,
  pastDaySummary,
  personNames,
  planTemplateTitle,
  practiceDays,
  taipeiDate,
  taipeiDayStart,
  type CoachRun,
} from "./coach-stats.ts";
import { PLAN_TEMPLATES } from "./plan-templates.ts";

// 2026-11-29 (石大哥 講師平台): the coach pages' totals from fixture rounds.
const CLASS = "2026-12-01";
const at = (time: string, date = CLASS) => Date.parse(`${date}T${time}:00+08:00`);
const BREAKOUT = PLAN_TEMPLATES.find((template) => template.id === "breakout")!;
let serial = 0;

function run(person: string, overrides: Partial<CoachRun> = {}): CoachRun {
  serial += 1;
  return {
    id: `run-${String(serial).padStart(3, "0")}`,
    person,
    guest: person.startsWith("g"),
    name: person.startsWith("g") ? "" : `${person}-name`,
    createdAt: at("20:00"),
    updatedAt: at("20:05"),
    lessonDate: "2026-11-27",
    cursor: 0,
    completed: false,
    abandoned: false,
    startingCash: 10_000_000,
    equity: 10_000_000,
    focusCode: "2308",
    entry: BREAKOUT.entry,
    stop: BREAKOUT.stop,
    reflected: false,
    reflection: "",
    orders: [],
    fills: [],
    exit: null,
    open: [],
    ...overrides,
  };
}

/** A round that bought and sold `code` once, the sell by `how`. */
function traded(person: string, pnl: number, how: "takeProfit" | "stopLoss" | "sellAll" | "own", overrides: Partial<CoachRun> = {}) {
  const code = overrides.focusCode ?? "2308";
  return run(person, {
    cursor: 60,
    equity: 10_000_000 + pnl,
    orders: [
      { id: "b1", auto: null, sellAll: false },
      { id: "s1", auto: how === "takeProfit" || how === "stopLoss" ? how : null, sellAll: how === "sellAll" },
    ],
    fills: [
      { id: "b1", code, side: "buy", shares: 1000, price: 100, fee: 20, tax: 0 },
      { id: "s1", code, side: "sell", shares: 1000, price: 100, fee: 20, tax: 0 },
    ],
    ...overrides,
  });
}

test("Taipei days, class days and lesson ids", () => {
  assert.equal(taipeiDate(Date.parse("2026-11-30T16:30:00Z")), "2026-12-01");
  assert.equal(taipeiDayStart("2026-12-01"), Date.parse("2026-11-30T16:00:00Z"));
  assert.ok(Number.isNaN(taipeiDayStart("2026-02-30")));
  assert.ok(Number.isNaN(taipeiDayStart("12/01")));
  assert.equal(isClassDay("2026-12-01"), true);
  assert.equal(isClassDay("2026-11-27"), false);
  assert.equal(coachLessonDate("fubon-20261127-am"), "2026-11-27");
  assert.equal(coachLessonDate("morning-20261005-v1-bd566804b809"), null);
});

test("names: accounts by display name, never an e-mail; guests numbered by their first round that day", () => {
  assert.equal(displayName("  小安  "), "小安");
  assert.equal(displayName("kevin@example.com"), "kevin");
  assert.equal(displayName("@example.com"), "學員");
  assert.equal(displayName(""), "學員");
  assert.equal(displayName(null), "學員");
  assert.equal(displayName("a\u0007b"), "ab");
  assert.equal(displayName("長".repeat(30)), "長".repeat(20));
  const runs = [
    run("g-late", { createdAt: at("20:30") }),
    run("acct", { createdAt: at("19:50"), name: "student@example.com" }),
    run("g-early", { createdAt: at("19:55") }),
    run("g-late", { createdAt: at("19:58") }),
    run("g-third", { createdAt: at("20:10") }),
  ];
  const names = personNames(runs);
  assert.equal(names.get("acct"), "student");
  assert.equal(names.get("g-early"), "訪客 1 號");
  assert.equal(names.get("g-late"), "訪客 2 號", "numbered by the first of their rounds");
  assert.equal(names.get("g-third"), "訪客 3 號");
  // A guest arriving later never renumbers the others.
  const more = personNames([...runs, run("g-new", { createdAt: at("21:00") })]);
  assert.deepEqual([more.get("g-early"), more.get("g-late"), more.get("g-third"), more.get("g-new")], ["訪客 1 號", "訪客 2 號", "訪客 3 號", "訪客 4 號"]);
});

test("best round per person: unfinished rounds count, abandoned rounds never", () => {
  const runs = [
    traded("a", 3_000, "takeProfit", { completed: true }),
    traded("a", 9_000, "own", { abandoned: true, completed: true }),
    traded("a", 5_000, "sellAll"),
    traded("b", -2_000, "stopLoss", { abandoned: true, completed: true }),
  ];
  const best = bestRounds(runs);
  assert.equal(best.get("a")?.equity, 10_005_000, "the open round at its equity now beats the finished one");
  assert.equal(best.has("b"), false, "someone with only 重來一局 rounds has no result");
});

test("今晚上課: the funnel in people, rounds, who is playing now, and who is up or down", () => {
  const now = at("20:40");
  const runs = [
    run("g1", { createdAt: at("20:00"), updatedAt: now - 30_000, cursor: 12 }),
    run("g1", { createdAt: at("19:40"), updatedAt: at("19:50"), abandoned: true, completed: true }),
    traded("g2", 1_200, "takeProfit", { updatedAt: now - 3 * 60_000, completed: true, reflected: true, reflection: "有等過前高" }),
    traded("a1", -800, "stopLoss", { updatedAt: now - 60_000 }),
    run("a2", { orders: [{ id: "x", auto: null, sellAll: false }], cursor: 30, updatedAt: at("20:10") }),
    run("a3"),
    // Yesterday's round saved a moment ago: playing now, but not one of today's people.
    run("old", { createdAt: at("21:00", "2026-11-30"), updatedAt: now - 10_000, cursor: 40 }),
  ];
  assert.deepEqual(liveCounts(runs, CLASS, now), {
    active: 3,
    people: 5,
    rounds: 6,
    played: 4,
    ordered: 3,
    filled: 2,
    reached: 2,
    reviewed: 1,
    up: 1,
    down: 1,
  });
});

test("全班成績: bands, exits, the 主角股 share and the top 10 with shared ranks", () => {
  const runs = [
    traded("a", 60_000, "takeProfit", { completed: true, reflected: true, reflection: "照計畫" }),
    traded("b", 12_000, "sellAll", { fills: [{ id: "b1", code: "2308", side: "buy", shares: 1000, price: 100, fee: 20, tax: 0 }, { id: "s1", code: "2308", side: "sell", shares: 1000, price: 100, fee: 20, tax: 0 }, { id: "s1", code: "2308", side: "sell", shares: 1000, price: 100, fee: 20, tax: 0 }] }),
    traded("c", 12_000, "own"),
    run("d"),
    traded("e", -500, "stopLoss", { focusCode: "2330" }),
    traded("e", -400, "stopLoss", { focusCode: "2330", fills: [{ id: "b1", code: "2603", side: "buy", shares: 1000, price: 100, fee: 20, tax: 0 }, { id: "s1", code: "2603", side: "sell", shares: 1000, price: 100, fee: 20, tax: 0 }] }),
    traded("f", -20_000, "stopLoss"),
    traded("g1", -70_000, "own"),
    traded("g2", 0, "own", { abandoned: true, completed: true }),
  ];
  const scores = dayScores(runs);
  assert.equal(scores.people, 7);
  assert.deepEqual([scores.up, scores.flat, scores.down], [3, 1, 3]);
  assert.deepEqual(
    scores.bands.map((band) => band.count),
    [1, 1, 0, 1, 1, 0, 2, 1],
    "−5 萬以下, −5～−1 萬, −1 萬～−3 千, −3 千～0, 0～3 千 (打平 here), 3 千～1 萬, 1～5 萬, 5 萬以上",
  );
  assert.equal(scores.bands.reduce((sum, band) => sum + band.count, 0), scores.people);
  // One per sell order that filled (b's two fills of one order count once); g2's abandoned round not at all.
  assert.deepEqual(scores.exits, { takeProfit: 1, stopLoss: 3, sellAll: 1 });
  assert.deepEqual(scores.focus, { traded: 7, onFocus: 6 }, "e's second round traded 2603, not its 主角股");
  assert.deepEqual(
    scores.top.map((line) => [line.rank, line.name, line.pnl, line.fills, line.reviewed]),
    [
      [1, "a-name", 60_000, 2, true],
      [2, "b-name", 12_000, 3, false],
      [2, "c-name", 12_000, 2, false],
      [4, "d-name", 0, 0, false],
      [5, "e-name", -400, 2, false],
      [6, "f-name", -20_000, 2, false],
      [7, "訪客 1 號", -70_000, 2, false],
    ],
  );
  assert.equal(dayScores(runs, undefined, 3).top.length, 3);
  assert.ok(!JSON.stringify(scores).includes("run-"), "no round ids");
});

test("exits count only filled sells the classroom made", () => {
  const pending = run("a", { orders: [{ id: "s1", auto: "takeProfit", sellAll: false }], fills: [] });
  const ownSell = traded("b", 100, "own");
  assert.deepEqual(exitCounts([pending, ownSell]), { takeProfit: 0, stopLoss: 0, sellAll: 0 });
});

test("學生復盤: written ones only, newest first, with the plan's template and 主角股 name", () => {
  const own = "等量出來再買";
  const runs = [
    traded("a", 800, "takeProfit", { completed: true, reflected: true, reflection: " 有等過前高 ", updatedAt: at("20:30") }),
    traded("g1", -300, "stopLoss", { completed: true, reflected: true, reflection: "<b>太早買</b>", updatedAt: at("20:45"), entry: own, stop: "跌破就走" }),
    run("b", { completed: true, abandoned: true, reflected: true, reflection: "重來的不算" }),
    run("c", { completed: false, reflected: false }),
  ];
  const names = (date: string | null, code: string) => (date === "2026-11-27" && code === "2308" ? "台達電" : code);
  const list = dayReflections(runs, undefined, names);
  assert.deepEqual(
    list.map((item) => [item.name, item.pnl, item.template, item.focusCode, item.focusName, item.text]),
    [
      ["訪客 1 號", -300, "自己寫", "2308", "台達電", "<b>太早買</b>"],
      ["a-name", 800, "突破前高", "2308", "台達電", "有等過前高"],
    ],
  );
  assert.equal(list[0].entry, own);
  assert.equal(list[1].stop, BREAKOUT.stop);
  assert.equal(planTemplateTitle(PLAN_TEMPLATES[1].entry), PLAN_TEMPLATES[1].title);
});

test("歷次上課: class days with at least ten people, newest first, with the funnel and results", () => {
  const day = (date: string, people: number, extra: CoachRun[] = []) => [
    ...Array.from({ length: people }, (_, index) =>
      index % 2
        ? traded(`p${index}`, index * 100, index % 4 === 1 ? "takeProfit" : "stopLoss", {
            createdAt: at("20:00", date),
            completed: index % 3 === 0,
            reflected: index % 3 === 0,
            reflection: index % 3 === 0 ? "ok" : "",
          })
        : run(`p${index}`, { createdAt: at("20:00", date), cursor: index ? 5 : 0, focusCode: index === 2 ? "2330" : "2308" }),
    ),
    ...extra,
  ];
  const runs = [
    ...day("2026-11-24", 12),
    ...day("2026-11-25", 3),
    ...day("2026-11-03", 20),
    ...day("2026-11-17", 10, [run("p0", { createdAt: at("21:00", "2026-11-17"), lessonDate: "2026-11-14" })]),
  ];
  const days = classDays(runs, (_date, code) => (code === "2308" ? "台達電" : code));
  assert.deepEqual(days.map((item) => [item.date, item.classDay, item.people, item.rounds]), [
    ["2026-11-24", true, 12, 12],
    ["2026-11-17", true, 10, 11],
  ]);
  const summary = days[0];
  assert.deepEqual(summary.funnel, { played: 11, ordered: 6, filled: 6, reached: 6, finished: 2 });
  // Six traders up 100..1100, six without a trade at 0: the middle of twelve is (0 + 100) / 2.
  assert.equal(summary.medianPnl, 50);
  assert.equal(summary.upShare, 0.5);
  assert.deepEqual([summary.takeProfit, summary.stopLoss, summary.reviews], [3, 3, 2]);
  assert.deepEqual(summary.lessons, [{ date: "2026-11-27", rounds: 12 }]);
  assert.deepEqual(summary.focus, { code: "2308", name: "台達電", rounds: 11 });
  assert.deepEqual(days[1].lessons, [{ date: "2026-11-27", rounds: 10 }, { date: "2026-11-14", rounds: 1 }]);
  assert.deepEqual(practiceDays(runs, "2026-11-10"), ["2026-11-25", "2026-11-24", "2026-11-17"]);
  const empty = pastDaySummary("2026-11-26", []);
  assert.deepEqual([empty.people, empty.medianPnl, empty.upShare, empty.focus], [0, null, null, null]);
});

test("median of an odd and an even list", () => {
  assert.equal(median([]), null);
  assert.equal(median([5, 1, 3]), 3);
  assert.equal(median([4, 1, 3, 2]), 3, "(2 + 3) / 2 rounded");
});
