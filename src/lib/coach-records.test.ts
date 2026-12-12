import assert from "node:assert/strict";
import { test } from "node:test";
import {
  attendance,
  dayRisk,
  moneyWords,
  riskFigures,
  roundRisk,
  shortDate,
  studentMessage,
  type CoachReference,
} from "./coach-records.ts";
import type { CoachFill, CoachOrder, CoachRun } from "./coach-stats.ts";
import { commission, DAYTRADE_TAX } from "./market/ticks.ts";

// 2026-12-04 (石大哥 講師平台: 部位風險 and 出席紀錄) from fixture rounds. The first case is the 12/1 class's own: 10 張
// of 8046 bought at 810, the 停損 (10 檔) sold them at 800, −125,766 with fees and tax.
const at = (time: string, date: string) => Date.parse(`${date}T${time}:00+08:00`);
const NOW = at("23:00", "2026-12-04");
let serial = 0;

function fill(id: string, code: string, side: "buy" | "sell", lots: number, price: number): CoachFill {
  const notional = Math.round(price * lots * 1000 * 100) / 100;
  return { id, code, side, shares: lots * 1000, price, fee: commission(notional), tax: side === "sell" ? Math.round(notional * DAYTRADE_TAX) : 0 };
}

function run(person: string, date: string, overrides: Partial<CoachRun> = {}): CoachRun {
  serial += 1;
  return {
    id: `run-${String(serial).padStart(3, "0")}`,
    person,
    guest: person.startsWith("g"),
    name: person.startsWith("g") ? "" : `${person}同學`,
    createdAt: at("20:00", date),
    updatedAt: at("20:20", date),
    lessonDate: date,
    cursor: 60,
    completed: true,
    abandoned: false,
    startingCash: 10_000_000,
    equity: 10_000_000,
    focusCode: "8046",
    entry: "",
    stop: "",
    reflected: false,
    reflection: "",
    orders: [],
    fills: [],
    exit: { takeProfitTicks: 0, stopLossTicks: 10 },
    open: [],
    ...overrides,
  };
}

const order = (id: string, auto: CoachOrder["auto"] = null): CoachOrder => ({ id, auto, sellAll: false });
const reference: CoachReference = (_date, code) => ({ "8046": 790, "2303": 50, "2330": 1000 })[code];

/** 10 張 8046 at 810, out by the 停損 at 800. */
function bigLoss(person: string, date: string, overrides: Partial<CoachRun> = {}) {
  return run(person, date, {
    equity: 10_000_000 - 125_766,
    orders: [order("b1"), order("s1", "stopLoss")],
    fills: [fill("b1", "8046", "buy", 10, 810), fill("s1", "8046", "sell", 10, 800)],
    ...overrides,
  });
}

/** 1 張 2303 at 50, out by the 停利. */
function smallWin(person: string, date: string, overrides: Partial<CoachRun> = {}) {
  return run(person, date, {
    focusCode: "2303",
    equity: 10_000_000 + 40,
    orders: [order("b1"), order("s1", "takeProfit")],
    fills: [fill("b1", "2303", "buy", 1, 50), fill("s1", "2303", "sell", 1, 50.3)],
    ...overrides,
  });
}

test("one round: the 12/1 case, −125,766 sold at the 停損, and the plan says the same before it happens", () => {
  const risk = roundRisk(bigLoss("g1", "2026-12-01"), reference);
  assert.deepEqual(risk.peak, { code: "8046", lots: 10, price: 810, value: 8_100_000 });
  assert.equal(risk.maxOrderLots, 10);
  assert.equal(risk.worst, -125_766);
  assert.equal(risk.best, -125_766);
  assert.equal(risk.sells, 1);
  assert.equal(risk.stop, -125_766, "10 檔 under 810 is 800: the plan's 停損 is exactly what happened");
  assert.equal(risk.stopTicks, 10);
  assert.ok(risk.take !== null && risk.take > 0 && risk.take < 10_000, `停利 at 最低獲利檔 makes a little: ${risk.take}`);
  assert.equal(risk.costs, 6_926 + 6_840 + 12_000);
  assert.deepEqual(risk.exits, { takeProfit: 0, stopLoss: 1, sellAll: 0 });
  assert.equal(risk.openLots, 0);
  assert.equal(risk.noExit, false);
});

test("one round: an order filled in parts is one order; sales are counted per order, each with its share of the buy fees", () => {
  const risk = roundRisk(
    run("a", "2026-12-01", {
      orders: [order("b1"), order("b2"), order("s1", "takeProfit"), order("s2", "stopLoss")],
      fills: [
        fill("b1", "2330", "buy", 3, 1000),
        fill("b1", "2330", "buy", 2, 1000),
        fill("b2", "2330", "buy", 1, 1005),
        fill("s1", "2330", "sell", 3, 1010),
        fill("s2", "2330", "sell", 3, 990),
      ],
      open: [{ code: "2330", shares: 0 }],
    }),
  );
  assert.equal(risk.maxOrderLots, 5);
  assert.equal(risk.peak?.lots, 6);
  assert.equal(risk.peak?.value, 6_005_000);
  assert.equal(risk.sells, 2);
  assert.ok(risk.best !== null && risk.best > 0);
  assert.ok(risk.worst !== null && risk.worst < -30_000);
  assert.deepEqual(risk.exits, { takeProfit: 1, stopLoss: 1, sellAll: 0 });
});

test("one round: 自動出場 off has no planned 停損; stock held at the end is counted", () => {
  const risk = roundRisk(
    run("a", "2026-12-01", { exit: null, fills: [fill("b1", "2303", "buy", 2, 50)], open: [{ code: "2303", shares: 2000 }] }),
  );
  assert.equal(risk.noExit, true);
  assert.equal(risk.stop, null);
  assert.equal(risk.take, null);
  assert.equal(risk.openLots, 2);
  assert.equal(risk.worst, null, "nothing sold yet");
  assert.deepEqual(roundRisk(run("b", "2026-12-01")).peak, null, "no fill, no holding");
});

test("a person's day: levels by 停損 (or the worst sale) against the starting cash", () => {
  const high = riskFigures([bigLoss("g1", "2026-12-01")], NOW, (_d, code) => (code === "8046" ? "南電" : code), reference);
  assert.equal(high.level, "high");
  assert.equal(high.peak?.name, "南電");
  assert.ok(high.stopPct !== null && Math.abs(high.stopPct - 1.25766) < 1e-9);
  assert.ok(high.cover !== null && high.cover >= 10);
  assert.equal(high.pnl, -125_766);

  const ok = riskFigures([smallWin("a", "2026-12-01")], NOW, undefined, reference);
  assert.equal(ok.level, "ok");
  assert.equal(ok.takeProfit, 1);

  const watch = riskFigures(
    [run("b", "2026-12-01", { fills: [fill("b1", "2330", "buy", 3, 1000), fill("s1", "2330", "sell", 3, 990)] })],
    NOW,
    undefined,
    reference,
  );
  assert.equal(watch.level, "watch", `3 張 of a 1000 元 stock: 10 檔 is about ${watch.stop}`);
  const under = riskFigures([run("b", "2026-12-01", { fills: [fill("b1", "2330", "buy", 2, 1000)] })], NOW, undefined, reference);
  assert.equal(under.level, "ok", `2 張: about ${under.stop}, under 0.3% of the cash`);

  const noExit = riskFigures([smallWin("c", "2026-12-01", { exit: null })], NOW);
  assert.equal(noExit.level, "watch", "bought with 自動出場 off");
  assert.equal(noExit.noExit, 1);

  assert.equal(riskFigures([run("d", "2026-12-01")], NOW).level, "none", "no trade");
});

test("a person's day: 重來一局 rounds count here, rounds still being played are not 'left holding'", () => {
  const figures = riskFigures(
    [
      bigLoss("a", "2026-12-01", { abandoned: true }),
      smallWin("a", "2026-12-01"),
      run("a", "2026-12-01", { fills: [fill("b1", "2303", "buy", 1, 50)], open: [{ code: "2303", shares: 1000 }] }),
      run("a", "2026-12-01", {
        fills: [fill("b1", "2303", "buy", 1, 50)],
        open: [{ code: "2303", shares: 1000 }],
        updatedAt: NOW - 30_000,
      }),
    ],
    NOW,
  );
  assert.equal(figures.rounds, 4);
  assert.equal(figures.peak?.code, "8046", "the abandoned round's 10 張 is still what they did");
  assert.equal(figures.level, "high");
  assert.equal(figures.pnl, 40, "the result is the best kept round, as 全班成績 ranks it");
  assert.equal(figures.leftHolding, 1, "the round saved 30 s ago is being played");
});

test("a day's 部位風險: biggest risk first, guests numbered, order sizes and the middle numbers", () => {
  const date = "2026-12-01";
  const runs = [
    smallWin("acct", date, { createdAt: at("19:50", date) }),
    bigLoss("g-late", date, { createdAt: at("20:10", date) }),
    run("g-early", date, { createdAt: at("19:55", date) }),
    smallWin("g-early", date, { createdAt: at("20:05", date) }),
  ];
  const { summary, lines } = dayRisk(runs, NOW, undefined, reference);
  assert.deepEqual(
    lines.map((line) => [line.name, line.level]),
    [
      ["訪客 2 號", "high"],
      ["訪客 1 號", "ok"],
      ["acct同學", "ok"],
    ],
  );
  assert.equal(lines[0].guest, true);
  assert.equal(summary.people, 3);
  assert.equal(summary.traded, 3);
  assert.deepEqual(summary.levels, { high: 1, watch: 0, ok: 2 });
  assert.deepEqual(summary.orderSizes, [
    { label: "1 張", count: 2 },
    { label: "2～5 張", count: 0 },
    { label: "6～20 張", count: 1 },
    { label: "21 張以上", count: 0 },
  ]);
  assert.deepEqual(summary.exits, { takeProfit: 2, stopLoss: 1, sellAll: 0 });
  assert.equal(summary.leftHolding, 0);
  assert.ok(summary.medianCosts !== null && summary.medianCosts > 0);
});

test("出席紀錄: accounts only, missed classes from their first day, practice days, and notes they can be sent", () => {
  const classes = [
    { date: "2026-11-17", people: 40 },
    { date: "2026-11-24", people: 54 },
    { date: "2026-12-01", people: 28 },
  ];
  const runs = [
    // 小安: two classes (big, then small), a practice day in between, 復盤 both times.
    bigLoss("an", "2026-11-24", { name: "小安", reflected: true }),
    smallWin("an", "2026-11-30", { name: "小安" }),
    smallWin("an", "2026-12-01", { name: "小安", reflected: true }),
    // 阿明: first seen on a practice day before 11/17, then 11/17 and 12/1; missed 11/24; left holding on 12/1.
    smallWin("ming", "2026-11-16", { name: "阿明" }),
    smallWin("ming", "2026-11-17", { name: "阿明" }),
    run("ming", "2026-12-01", { name: "阿明", fills: [fill("b1", "2303", "buy", 1, 50)], open: [{ code: "2303", shares: 1000 }] }),
    // 新同學: only tonight's class; a guest is never listed.
    smallWin("new", "2026-12-01", { name: "new@example.com" }),
    smallWin("g1", "2026-12-01"),
  ];
  const { classes: counts, students } = attendance(runs, classes, "2026-12-04", NOW, undefined, reference);
  assert.deepEqual(counts, [
    { date: "2026-12-01", people: 28, accounts: 3, guests: 25 },
    { date: "2026-11-24", people: 54, accounts: 1, guests: 53 },
    { date: "2026-11-17", people: 40, accounts: 1, guests: 39 },
  ]);
  assert.deepEqual(
    students.map((student) => [student.name, student.attended.length, student.missed, student.practice]),
    [
      ["小安", 2, [], ["2026-11-30"]],
      ["阿明", 2, ["2026-11-24"], ["2026-11-16"]],
      ["new", 1, [], []],
    ],
  );
  const an = students.find((student) => student.name === "小安")!;
  assert.deepEqual(
    an.days.map((day) => [day.date, day.classDay, day.reviewed, day.level]),
    [
      ["2026-12-01", true, true, "ok"],
      ["2026-11-30", false, false, "ok"],
      ["2026-11-24", true, true, "high"],
    ],
  );
  const texts = an.notes.map((note) => `${note.tone}:${note.text}`);
  assert.ok(texts.includes("good:2 堂課都有來"), texts.join("\n"));
  assert.ok(texts.includes("good:另外自己回來練了 1 天（最近一次 11/30）"), texts.join("\n"));
  assert.ok(texts.some((text) => text.startsWith("good:停損一次會賠的錢，從 11/24 的 12.6 萬元 降到 12/1 的")), texts.join("\n"));
  assert.ok(texts.includes("good:每堂課都有寫復盤"), texts.join("\n"));
  assert.ok(an.notes.every((note) => note.tone === "good"));
  assert.ok(an.message.startsWith("小安，這是你最近的練習紀錄：\n・2 堂課都有來"));

  const ming = students.find((student) => student.name === "阿明")!;
  const mingTexts = ming.notes.map((note) => `${note.tone}:${note.text}`);
  assert.ok(mingTexts.includes("watch:來了 2 堂課，11/24 沒來"), mingTexts.join("\n"));
  assert.ok(mingTexts.includes("watch:12/1 有 1 局練習結束時還抱著股票沒賣"), mingTexts.join("\n"));
  assert.ok(mingTexts.includes("watch:12/1 沒寫復盤"), mingTexts.join("\n"));
  assert.equal(ming.notes[0].tone, "good", "what went well comes first");
});

test("a big 停損 on the latest day is spelled out with the stock, the share of the cash and the 停利 it takes", () => {
  const { students } = attendance(
    [bigLoss("a", "2026-12-01", { name: "大膽" })],
    [{ date: "2026-12-01", people: 28 }],
    "2026-12-04",
    NOW,
    (_d, code) => (code === "8046" ? "南電" : code),
    reference,
  );
  const texts = students[0].notes.map((note) => note.text);
  assert.ok(
    texts.some((text) => /^12\/1 最多同時抱 10 張 8046 南電，停損一次約賠 12\.6 萬元（本金的 1\.3%），要停利約 \d+ 次才補得回來$/.test(text)),
    texts.join("\n"),
  );
  assert.ok(texts.includes("12/1 最大一筆虧損 12.6 萬元"), texts.join("\n"));
});

test("a jump to a big position is one sentence, with the day before in it", () => {
  const { students } = attendance(
    [smallWin("a", "2026-11-24", { name: "騏", focusCode: "2330", fills: [fill("b1", "2330", "buy", 1, 1000), fill("s1", "2330", "sell", 1, 1010)] }), bigLoss("a", "2026-12-01", { name: "騏" })],
    [
      { date: "2026-11-24", people: 54 },
      { date: "2026-12-01", people: 28 },
    ],
    "2026-12-04",
    NOW,
    undefined,
    reference,
  );
  const texts = students[0].notes.map((note) => note.text);
  assert.ok(!texts.some((text) => text.includes("部位變大了")), texts.join("\n"));
  assert.ok(texts.some((text) => /停損一次約賠 12\.6 萬元（本金的 1\.3%，11\/24 是 [\d,.]+ (萬元|元)）/.test(text)), texts.join("\n"));

  // 偏大 the same way: 1 張 on a practice day, then 3 張 of a 1000 元 stock.
  const watch = attendance(
    [smallWin("b", "2026-11-30", { name: "Brian" }), run("b", "2026-12-01", { name: "Brian", fills: [fill("b1", "2330", "buy", 3, 1000), fill("s1", "2330", "sell", 3, 1001)] })],
    [{ date: "2026-12-01", people: 28 }],
    "2026-12-04",
    NOW,
    undefined,
    reference,
  ).students[0].notes.map((note) => note.text);
  assert.ok(!watch.some((text) => text.includes("部位變大了")), watch.join("\n"));
  assert.ok(watch.some((text) => /^12\/1 停損一次約賠 [\d.]+ 萬元（本金的 0\.\d%，11\/30 是 [\d,]+ 元），張數可以再少一點$/.test(text)), watch.join("\n"));
});

// 2026-12-10 (the 12/8 class): 1 張 2308 at 1,060 with 停損 10 檔 is 偏大 on its own, and the note said 「張數可以再少一點」.
// Fewer 張 cannot help there: a cheaper stock or fewer 停損 檔 can.
test("偏大 at 1 張 (or when even 1 張 would be): a cheaper stock or fewer 停損 檔, not fewer 張", () => {
  const notesOf = (fills: CoachFill[], exit: CoachRun["exit"] = { takeProfitTicks: 0, stopLossTicks: 10 }) =>
    attendance([run("c", "2026-12-08", { name: "小美", focusCode: fills[0].code, fills, exit })], [{ date: "2026-12-08", people: 27 }], "2026-12-10", NOW)
      .students[0].notes.filter((note) => note.tone === "watch")
      .map((note) => note.text);

  const one = notesOf([fill("b1", "2308", "buy", 1, 1060), fill("s1", "2308", "sell", 1, 1065)]);
  assert.ok(
    one.some((text) => /^12\/8 只買 1 張 2308，停損一次就約賠 5\.\d 萬元（本金的 0\.5%），可以選便宜一點的股票，或把停損從 10 檔設少一點$/.test(text)),
    one.join("\n"),
  );
  assert.ok(!one.some((text) => text.includes("張數可以再少一點")), one.join("\n"));

  // 2 張 of a 1,500 元 stock with 停損 6 檔: 1 張 alone would still be 偏大.
  const two = notesOf([fill("b1", "2308", "buy", 2, 1500), fill("s1", "2308", "sell", 2, 1505)], { takeProfitTicks: 0, stopLossTicks: 6 });
  assert.ok(
    two.some((text) => /^12\/8 停損一次約賠 [\d.]+ 萬元（本金的 0\.\d%），只買 1 張也約賠 [\d.]+ 萬元，可以選便宜一點的股票，或把停損從 6 檔設少一點$/.test(text)),
    two.join("\n"),
  );

  // Already at the fewest 檔 the plan offers (3): only the cheaper stock is left to say.
  const fewest = notesOf([fill("b1", "5274", "buy", 1, 5000), fill("s1", "5274", "sell", 1, 5010)], { takeProfitTicks: 0, stopLossTicks: 3 });
  assert.ok(fewest.some((text) => /^12\/8 只買 1 張 5274，停損一次就約賠 [\d.]+ 萬元（本金的 0\.\d%），可以選便宜一點的股票$/.test(text)), fewest.join("\n"));
});

test("words: dates, money, an empty message", () => {
  assert.equal(shortDate("2026-12-01"), "12/1");
  assert.equal(moneyWords(-125_766), "12.6 萬元");
  assert.equal(moneyWords(100_000), "10 萬元");
  assert.equal(moneyWords(5_525), "5,525 元");
  assert.equal(studentMessage("小安", []), "");
});
