import test from "node:test";
import assert from "node:assert/strict";
import type { MorningState } from "./morning.ts";
import { phoneTrade, tapAllowed, TAP_GUARD_MS, type PhoneTradeInput } from "./phone-trade.ts";

type Order = MorningState["orders"][number];
const NAMES = { "2330": "台積電", "3037": "欣興" };
const order = (over: Partial<Order>): Order => ({
  id: "o1", code: "2330", side: "buy", shares: 1000, status: "pending", submittedCursor: 3, ...over,
});
const input = (over: Partial<PhoneTradeInput> = {}, session: Partial<PhoneTradeInput["session"]> = {}): PhoneTradeInput => ({
  session: { cursor: 4, completed: false, cash: 10_000_000, orders: [], positions: [], ...session },
  code: "2330",
  names: NAMES,
  lots: 1,
  reference: 1465,
  serverReference: null,
  atEnd: false,
  busy: false,
  sending: null,
  missed: null,
  armed: false,
  ...over,
});
const ready = (view: ReturnType<typeof phoneTrade>) => {
  assert.equal(view.kind, "ready");
  return view as Extract<typeof view, { kind: "ready" }>;
};

test("with no holding, 買進 sends at market and 賣出 says there is nothing to sell", () => {
  const view = ready(phoneTrade(input()));
  assert.deepEqual(view.buy, { enabled: true, label: "買進", sub: "市價", tap: "send" });
  assert.deepEqual(view.sell, { enabled: false, label: "賣出", sub: "沒有庫存", lots: 0 });
});

test("賣出 sells the whole holding of the stock on screen and says how many lots", () => {
  const view = ready(phoneTrade(input({}, { positions: [{ code: "2330", shares: 2000, averageCost: 1462.5 }] })));
  assert.deepEqual(view.sell, { enabled: true, label: "賣出", sub: "全部 2 張", lots: 2 });
  // Another stock's holding is not this stock's.
  const other = ready(phoneTrade(input({ code: "3037" }, { positions: [{ code: "2330", shares: 2000, averageCost: 1462.5 }] })));
  assert.equal(other.sell.enabled, false);
});

test("the learner's waiting order takes the buttons' place, with its progress and its id to withdraw it", () => {
  const view = phoneTrade(input({}, { orders: [order({ filledLots: 0 })] }));
  assert.deepEqual(view, {
    kind: "waiting",
    orderId: "o1",
    text: "委託中 · 買進 台積電 1 張 市價",
    progress: "已累計 0／1 張",
  });
  // One waiting order for the whole run: another stock's order also waits here, named.
  const limit = phoneTrade(input({ code: "3037" }, { orders: [order({ side: "sell", shares: 2000, limitPrice: 1470 })] }));
  assert.equal(limit.kind === "waiting" && limit.text, "委託中 · 賣出 台積電 2 張 限價 1470");
});

test("at the 10:00 stop neither button can be pressed, and a waiting order says what makes it fill", () => {
  const view = ready(phoneTrade(input({ checkpoint: true }, { cursor: 60 })));
  assert.deepEqual([view.buy.enabled, view.buy.sub, view.sell.enabled, view.sell.sub], [false, "10:00 暫停", false, "10:00 暫停"]);
  const waiting = phoneTrade(input({ checkpoint: true, playing: false }, { cursor: 60, orders: [order({})] }));
  assert.equal(waiting.kind === "waiting" && waiting.hint, "10:00 已停，延伸觀察才會再成交");
  // Once extended (or at the end) the stop says nothing.
  assert.equal(ready(phoneTrade(input({ checkpoint: true, atEnd: true }, { cursor: 90 }))).buy.sub, "已收盤");
});

test("at the 10:00 stop with something held the bar points at 全部賣出 above (2026-11-29, class 12/1)", () => {
  const held = [{ code: "3037", shares: 3000, averageCost: 120 }];
  // Any stock held, not only the one on screen: the banner's 全部賣出 sells them all.
  assert.deepEqual(phoneTrade(input({ checkpoint: true }, { cursor: 60, positions: held })), {
    kind: "stopped",
    text: "10:00 已停：可按上方「全部賣出」",
    hint: "要再下單，先按「延伸觀察至 10:30」",
  });
  const waiting = phoneTrade(input({ checkpoint: true }, { cursor: 60, positions: held, orders: [order({})] }));
  assert.equal(waiting.kind === "waiting" && waiting.hint, "10:00 已停：可按上方「全部賣出」");
  // Extended past the stop, the buttons are back.
  assert.equal(phoneTrade(input({ checkpoint: false }, { cursor: 60, positions: held })).kind, "ready");
});

test("a waiting order on a paused desk says to press 播放; while it plays, its progress shows", () => {
  const paused = phoneTrade(input({ playing: false }, { orders: [order({ filledLots: 0 })] }));
  assert.equal(paused.kind === "waiting" && paused.hint, "按「播放」，下一分鐘有成交才會買到");
  const selling = phoneTrade(input({ playing: false }, { orders: [order({ side: "sell" })] }));
  assert.equal(selling.kind === "waiting" && selling.hint, "按「播放」，下一分鐘有成交才會賣出");
  const playing = phoneTrade(input({ playing: true }, { orders: [order({ filledLots: 0 })] }));
  assert.equal(playing.kind === "waiting" && "hint" in playing, false);
});

test("while the classroom's 自動出場 sell of the stock waits, neither button can be pressed", () => {
  const view = ready(phoneTrade(input({}, {
    positions: [{ code: "2330", shares: 1000, averageCost: 1465 }],
    orders: [order({ id: "auto", side: "sell", auto: "takeProfit" })],
  })));
  assert.equal(view.buy.enabled, false);
  assert.equal(view.sell.enabled, false);
  // The 觸價單 that fired is selling the holding (2026-11-06: the 自動出場 is shown as 觸價單).
  assert.equal(view.sell.sub, "停利觸發中");
  assert.equal(view.buy.sub, "觸價賣出中");
  // Another stock's 自動出場 does not lock this one.
  const other = ready(phoneTrade(input({ code: "3037" }, { orders: [order({ id: "auto", side: "sell", auto: "stopLoss" })] })));
  assert.equal(other.buy.enabled, true);
});

test("while a 停利 limit waits for lots, 賣出 replaces it and 買進 waits (2026-11-29)", () => {
  const view = ready(phoneTrade(input({ exit: { takeProfitTicks: 0, stopLossTicks: 10 }, previousClose: 1400 }, {
    positions: [{ code: "2330", shares: 2000, averageCost: 1465 }],
    orders: [order({ id: "auto", side: "sell", shares: 2000, auto: "takeProfit", limitPrice: 1470 })],
  })));
  assert.deepEqual([view.buy.enabled, view.buy.sub], [false, "停利等成交"]);
  assert.deepEqual(view.sell, { enabled: true, label: "賣出", sub: "取代停利", lots: 2 });
  assert.equal(view.note, "停利單限價 1470 等成交，按「賣出」改市價賣");
  assert.equal(view.risk, undefined, "no buy, so no money line");
});

test("a buy the cash cannot pay for, its fee included, cannot be pressed and says so", () => {
  const view = ready(phoneTrade(input({ lots: 7 }, { cash: 10_000_000 })));
  assert.deepEqual(view.buy, { enabled: false, label: "買進", sub: "資金不足", tap: "send" });
});

test("a buy of half the cash or more needs a second tap, which the first one asks for", () => {
  const first = ready(phoneTrade(input({ lots: 4 })));
  assert.deepEqual(first.buy, { enabled: true, label: "買進", sub: "市價", tap: "arm" });
  const second = ready(phoneTrade(input({ lots: 4, armed: true })));
  assert.deepEqual(second.buy, { enabled: true, label: "確認買進", sub: "大額 59%", tap: "send" });
});

test("before the first minute, after the close and while a request is out, nothing is sent", () => {
  for (const [over, session, sub] of [
    [{}, { cursor: 0 }, "第一分鐘後"],
    [{ atEnd: true }, {}, "已收盤"],
    [{}, { completed: true }, "已收盤"],
  ] as const) {
    const view = ready(phoneTrade(input(over, session)));
    assert.equal(view.buy.enabled, false);
    assert.equal(view.buy.sub, sub);
    assert.equal(view.sell.enabled, false);
  }
  const busy = ready(phoneTrade(input({ busy: true }, { positions: [{ code: "2330", shares: 1000, averageCost: 1465 }] })));
  assert.equal(busy.buy.enabled, false);
  assert.equal(busy.sell.enabled, false);
  assert.equal(busy.buy.sub, "市價", "a busy desk keeps the words");
  const sending = ready(phoneTrade(input({ busy: true, sending: "buy" })));
  assert.equal(sending.buy.sub, "送出中…");
});

test("賣出 sells at most 400 lots, the most one order may have, and says so", () => {
  const view = ready(phoneTrade(input({}, { positions: [{ code: "2330", shares: 410_000, averageCost: 20 }] })));
  assert.deepEqual(view.sell, { enabled: true, label: "賣出", sub: "400 張（共 410）", lots: 400 });
});

test("the cash check also uses the minute's last trade, which the classroom prices a market buy at", () => {
  // Mid-replay the played trade is 1400 but the minute the classroom revealed ends at 1465: 7 張 cost 10.25 M.
  const view = ready(phoneTrade(input({ lots: 7, reference: 1400, serverReference: 1465 })));
  assert.equal(view.buy.enabled, false);
  assert.equal(view.buy.sub, "資金不足");
  const large = ready(phoneTrade(input({ lots: 4, reference: 1000, serverReference: 1465 })));
  assert.equal(large.buy.tap, "arm");
});

test("a tap right after the bar changed under the finger is ignored, so a double tap neither confirms nor sells", () => {
  assert.equal(tapAllowed(null, 1_000), true);
  assert.equal(tapAllowed(1_000, 1_000 + TAP_GUARD_MS - 1), false);
  assert.equal(tapAllowed(1_000, 1_000 + TAP_GUARD_MS), true);
  assert.ok(TAP_GUARD_MS >= 500, "longer than a double tap");
});

test("the bar says what the buy loses at its 停損 and makes at its 停利 before it is sent (2026-11-29, class 12/1)", () => {
  const exit = { takeProfitTicks: 0, stopLossTicks: 10 };
  // 5 張 at 1111 from 1100: over half the cash, so it is armed first; the money shows in both states.
  for (const armed of [false, true]) {
    const view = ready(phoneTrade(input({ lots: 5, reference: 1111, exit, previousClose: 1100, armed })));
    assert.deepEqual(view.risk, { stopLoss: "停損 10 檔 ≈ -247,291", takeProfit: "停利 ≈ +2,120" });
    assert.equal(view.buy.sub, armed ? "大額 56%" : "市價", "大額 % stays on the armed button");
  }
  // 自動出場 off, no price yet, or no buying now (the 10:00 stop, the end): nothing to say.
  assert.equal("risk" in ready(phoneTrade(input({ previousClose: 1100 }))), false);
  assert.equal("risk" in ready(phoneTrade(input({ exit, previousClose: 1100, reference: null }))), false);
  assert.equal("risk" in ready(phoneTrade(input({ exit, previousClose: 1100, checkpoint: true }, { cursor: 60 }))), false);
  assert.equal("risk" in ready(phoneTrade(input({ exit, previousClose: 1100, atEnd: true }, { cursor: 90 }))), false);
});

test("a send the classroom did not take says so on its button until the next one", () => {
  const view = ready(phoneTrade(input({ missed: "sell" }, { positions: [{ code: "2330", shares: 1000, averageCost: 1465 }] })));
  assert.equal(view.sell.sub, "未送出");
  assert.equal(view.sell.enabled, true, "it can be tried again");
  assert.equal(view.buy.sub, "市價");
});
