import assert from "node:assert/strict";
import { test } from "node:test";
import { myRounds } from "./my-rounds.ts";
import type { CoachFill, CoachOrder, CoachRun } from "./coach-stats.ts";

let serial = 0;
/** One finished round of the learner's own, later than the ones made before it. */
function run(overrides: Partial<CoachRun> = {}): CoachRun {
  serial += 1;
  return {
    id: `run-${serial}`,
    person: "me",
    guest: true,
    name: "",
    createdAt: serial * 1_000_000,
    updatedAt: serial * 1_000_000 + 500_000,
    lessonDate: "2026-12-15",
    cursor: 60,
    completed: true,
    abandoned: false,
    startingCash: 10_000_000,
    equity: 10_000_000,
    focusCode: "8046",
    entry: "",
    stop: "",
    reflected: true,
    reflection: "",
    orders: [],
    fills: [],
    exit: { takeProfitTicks: 0, stopLossTicks: 10 },
    open: [],
    ...overrides,
  };
}
const order = (id: string, auto: CoachOrder["auto"] = null): CoachOrder => ({ id, auto, sellAll: false });
function fill(id: string, code: string, side: "buy" | "sell", lots: number, price: number): CoachFill {
  const shares = lots * 1000;
  const fee = Math.max(20, Math.floor(price * shares * 0.000855));
  return { id, code, side, shares, price, fee, tax: side === "sell" ? Math.floor(price * shares * 0.0015) : 0 };
}
/** Bought and sold by the plan's 停損 or 停利. */
const trade = (lots: number, price: number, out: number, auto: "takeProfit" | "stopLoss", code = "8046"): Partial<CoachRun> => ({
  orders: [order("b"), order("s", auto)],
  fills: [fill("b", code, "buy", lots, price), fill("s", code, "sell", lots, out)],
});

test("nothing to say before a round has ended, or about a round given up before anything happened", () => {
  assert.equal(myRounds([]), null);
  assert.equal(myRounds([run({ completed: false, ...trade(1, 50, 50.3, "takeProfit") })]), null, "still being played");
  assert.equal(myRounds([run({ abandoned: true, reflected: false })]), null, "given up with no trade and no 復盤");
});

test("a round too big for one 停損 is told how many 張 of the same stock fit, with the money", () => {
  const mine = myRounds([run(trade(10, 810, 800, "stopLoss"))]);
  assert.ok(mine);
  assert.deepEqual(mine.rows, [], "no round before it to compare with");
  assert.equal(mine.next.why, "最多同時抱 10 張，停損一次約賠 12.6 萬元");
  assert.equal(mine.next.todo, "同一檔股票買 2 張以內，停損一次約賠 2.5 萬元");
});

test("when even 1 張 is too big, the answer is a cheaper stock or fewer 停損 檔, never fewer 張", () => {
  const one = myRounds([run(trade(1, 2_500, 2_450, "stopLoss"))]);
  assert.ok(one);
  assert.match(one.next.why, /^只買 1 張，停損一次就約賠 5(\.\d)? 萬元$/);
  assert.equal(one.next.todo, "選便宜一點的股票，或把停損從 10 檔設少一點");
  const three = myRounds([run({ ...trade(3, 2_500, 2_450, "stopLoss") })]);
  assert.equal(three?.next.todo, "選便宜一點的股票，或把停損從 10 檔設少一點");
  const fewest = myRounds([run({ ...trade(1, 6_000, 5_985, "stopLoss"), exit: { takeProfitTicks: 0, stopLossTicks: 3 } })]);
  assert.equal(fewest?.next.todo, "選便宜一點的股票", "already at the fewest 檔");
});

test("one thing at a time: size, then stock left over, then 自動出場 off, off-plan, no 復盤, no trade, then keep going", () => {
  const next = (overrides: Partial<CoachRun>) => myRounds([run(overrides)])?.next;
  const small = trade(1, 50, 50.3, "takeProfit");
  const held = { orders: [order("b")], fills: [fill("b", "8046", "buy", 2, 50)], open: [{ code: "8046", shares: 2000 }] };
  assert.deepEqual(next({ ...held, exit: null, reflected: false }), { why: "結束時還抱著 2 張", todo: "結束前按「全部賣出」，當沖不留倉" });
  assert.deepEqual(next({ ...small, exit: null }), { why: "沒開自動出場（停利停損）", todo: "把自動出場打開，先決定賠多少就走" });
  assert.deepEqual(next({ ...small, focusCode: "2330", reflected: false }), { why: "買了計畫以外的股票", todo: "只下計畫寫的那一檔" });
  assert.deepEqual(next({ ...small, reflected: false, abandoned: true }), { why: "沒寫復盤", todo: "停下來後先點一句復盤，再重來" });
  assert.deepEqual(next({}), { why: "沒有成交", todo: "進場前先說出你在等哪一個條件" });
  assert.deepEqual(next(small), { why: "部位、出場、復盤都做到了", todo: "用一樣的張數再做一次，變成習慣" });
});

test("against the round before: what got better comes first, at most two, and never the result", () => {
  const big = run({ ...trade(10, 810, 800, "stopLoss"), reflected: false, abandoned: true, equity: 9_874_234 });
  const calm = run({ ...trade(2, 810, 800, "stopLoss"), equity: 9_974_847 });
  const mine = myRounds([calm, big]);
  assert.ok(mine);
  assert.equal(mine.id, calm.id);
  assert.deepEqual(mine.good, ["停損一次會賠的錢，從上一局的 12.6 萬元降到 2.5 萬元", "這局有寫復盤，上一局沒有"]);
  assert.deepEqual(mine.rows, [
    { label: "停損一次約賠", before: "12.6 萬元", last: "2.5 萬元", better: true },
    { label: "照計畫出場", before: "停損 1 次", last: "停損 1 次", better: false },
    { label: "結束時庫存", before: "0 張", last: "0 張", better: false },
    { label: "復盤", before: "沒寫", last: "有寫", better: true },
  ]);
  const words = JSON.stringify([mine.good, mine.next, mine.rows]);
  assert.doesNotMatch(words, /9,?974|9,?874|賺/, "the result is not what is compared");
});

test("getting worse is not praised, and the table does not mark it better", () => {
  const mine = myRounds([run({ ...trade(10, 810, 800, "stopLoss"), reflected: false }), run(trade(1, 50, 50.3, "takeProfit"))]);
  assert.ok(mine);
  assert.deepEqual(mine.good, []);
  assert.deepEqual(mine.rows.map((row) => row.better), [false, false, false, false]);
});

test("a first round says what went well without a round to compare with", () => {
  const mine = myRounds([run(trade(1, 50, 50.3, "takeProfit"))]);
  assert.ok(mine);
  assert.deepEqual(mine.rows, []);
  assert.equal(mine.good.length, 2);
  assert.equal(mine.good[0], "停利 1 次，照計畫出場");
  assert.match(mine.good[1], /^部位控制得穩，停損一次約賠 [\d,]+ 元$/);
});

test("the round before is the last one with a trade: a look around in between does not hide it", () => {
  const first = run(trade(10, 810, 800, "stopLoss"));
  const look = run({ abandoned: true, reflected: false });
  const second = run(trade(1, 810, 800, "stopLoss"));
  const mine = myRounds([second, look, first]);
  assert.deepEqual([mine?.rows[0].before, mine?.rows[0].last], ["12.6 萬元", "1.3 萬元"]);
});

test("stock sold after a round that kept some, and 自動出場 switched on, are said", () => {
  const kept = run({ orders: [order("b")], fills: [fill("b", "8046", "buy", 2, 50)], open: [{ code: "8046", shares: 2000 }], exit: null });
  const mine = myRounds([run(trade(2, 50, 50.3, "takeProfit")), kept]);
  assert.deepEqual(mine?.good, ["上一局結束時還抱著 2 張，這局都賣掉了", "這局有開自動出場了"]);
  assert.equal(mine?.rows[0].before, "沒開自動出場");
});
