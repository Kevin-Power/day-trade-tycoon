import test from "node:test";
import assert from "node:assert/strict";
import { commission } from "./market/ticks.ts";
import type { MorningState } from "./morning.ts";
import {
  classifySendFailure,
  exceedsCash,
  holdingsLeft,
  isLargeOrder,
  sendFailureText,
  LARGE_ORDER_CASH_SHARE,
  orderReports,
  sendFailureMessage,
  type LocalOrderFailure,
} from "./morning-orders.ts";

const NAMES = { "2330": "台積電", "2317": "鴻海" };
const run = (over: Partial<MorningState> = {}): MorningState => ({
  id: "run-1",
  lessonId: "lesson",
  cursor: 41,
  revision: 7,
  plan: { focusCode: "2330" } as MorningState["plan"],
  bars: {},
  startingCash: 10_000_000,
  cash: 9_990_000,
  equity: 9_990_000,
  positions: [],
  orders: [
    { id: "A", code: "2330", side: "buy", shares: 1000, status: "filled", submittedCursor: 20, price: 2575 },
    {
      id: "B",
      code: "2330",
      side: "sell",
      shares: 1000,
      status: "cancelled",
      submittedCursor: 36,
      limitPrice: 2595,
      reason: "由學員取消",
    },
  ],
  fills: [{ id: "A", code: "2330", side: "buy", shares: 1000, price: 2575, fee: 2202, tax: 0, t: 1200 }],
  completed: false,
  reflection: "",
  nextAdvanceAt: 0,
  ...over,
});
const FAILURE: LocalOrderFailure = {
  id: "f-1",
  cursor: 41,
  code: "2330",
  side: "buy",
  lots: 1,
  message: "目前模擬資金不足，無法委託",
};

test("a buy is large from half of the available cash; sells never are", () => {
  assert.equal(LARGE_ORDER_CASH_SHARE, 0.5);
  assert.equal(isLargeOrder({ side: "buy", amount: 2_580_000, availableCash: 10_000_000 }), false);
  assert.equal(isLargeOrder({ side: "buy", amount: 5_160_000, availableCash: 10_000_000 }), true);
  assert.equal(isLargeOrder({ side: "buy", amount: 5_165_000, availableCash: 9_990_000 }), true);
  assert.equal(isLargeOrder({ side: "sell", amount: 9_000_000, availableCash: 1_000 }), false);
  assert.equal(isLargeOrder({ side: "buy", amount: null, availableCash: 10_000_000 }), false);
  assert.equal(isLargeOrder({ side: "buy", amount: 1_000, availableCash: 0 }), false);
});

// 2026-11-02, 石大哥 on a phone: one 川湖 lot left 556,800, and a second 9,415,000 buy could still be confirmed and
// sent, again and again, each turned down with 「目前模擬資金不足」. The classroom's own rule decides it before sending.
test("a buy the cash cannot pay for, its fee included, is held back; sells and unknown amounts never are", () => {
  const fee = commission(9_415_000);
  assert.equal(exceedsCash({ side: "buy", amount: 9_415_000, availableCash: 556_800 }), true);
  assert.equal(exceedsCash({ side: "buy", amount: 9_415_000, availableCash: 9_415_000 + fee }), false);
  assert.equal(exceedsCash({ side: "buy", amount: 9_415_000, availableCash: 9_415_000 + fee - 1 }), true);
  assert.equal(exceedsCash({ side: "buy", amount: 9_415_000, availableCash: 9_415_000 }), true, "the fee counts");
  assert.equal(exceedsCash({ side: "sell", amount: 9_415_000, availableCash: 0 }), false);
  assert.equal(exceedsCash({ side: "buy", amount: null, availableCash: 0 }), false);
  assert.equal(exceedsCash({ side: "buy", amount: Number.NaN, availableCash: 0 }), false);
});

test("reports read newest first: a failed send, the cancel, its send, the fill and the first send", () => {
  assert.deepEqual(
    orderReports(run(), NAMES, [FAILURE]).map(({ tone, time, text }) => ({ tone, time, text })),
    [
      { tone: "failed", time: "09:41", text: "送出失敗 · 買進 台積電 1 張 · 目前模擬資金不足，無法委託" },
      { tone: "closed", time: null, text: "已撤回 · 賣出 台積電 1 張 限價 2595 · 由學員取消" },
      { tone: "sent", time: "09:36", text: "委託成功 · 賣出 台積電 1 張 限價 2595" },
      { tone: "filled", time: "09:20", text: "成交 · 買進 台積電 1 張 @ 2575" },
      { tone: "sent", time: "09:20", text: "委託成功 · 買進 台積電 1 張 市價（量夠才成交，用平均價）" },
    ],
  );
});

test("reports stop at the limit, and without a run only local failures remain", () => {
  assert.equal(orderReports(run(), NAMES, [FAILURE], 2).length, 2);
  assert.deepEqual(
    orderReports(null, NAMES, [FAILURE]).map((report) => report.tone),
    ["failed"],
  );
});

test("an order the next open turned down reads 未成交 with its reason", () => {
  const rejected = run({
    orders: [
      {
        id: "C",
        code: "2317",
        side: "buy",
        shares: 2000,
        status: "rejected",
        submittedCursor: 12,
        reason: "下一分鐘開盤價變動後，模擬資金不足，未成交",
      },
    ],
    fills: [],
  });
  const [latest, sent] = orderReports(rejected, NAMES, []);
  assert.deepEqual(
    { tone: latest.tone, time: latest.time, text: latest.text },
    { tone: "closed", time: null, text: "未成交 · 買進 鴻海 2 張 市價 · 下一分鐘開盤價變動後，模擬資金不足，未成交" },
  );
  assert.equal(sent.text, "委託成功 · 買進 鴻海 2 張 市價（量夠才成交，用平均價）");
});

test("a lightning order says so", () => {
  const lightning = run({
    orders: [
      {
        id: "D",
        code: "2330",
        side: "buy",
        shares: 1000,
        status: "pending",
        submittedCursor: 25,
        limitPrice: 2570,
        entryMode: "lightning",
      },
    ],
    fills: [],
  });
  assert.equal(orderReports(lightning, NAMES, [])[0].text, "委託成功 · 閃電 · 買進 台積電 1 張 限價 2570");
});

test("sendFailureMessage reports an order that did not go through, from its own send", () => {
  assert.equal(
    sendFailureMessage({ kind: "conflict", reason: "本次練習已達委託筆數上限" }),
    "本次練習已達委託筆數上限",
  );
  assert.equal(sendFailureMessage({ kind: "conflict", reason: "" }), "進度已更新，這次操作沒有送出。");
  assert.equal(
    sendFailureMessage({ kind: "error", message: "暫時連不上教室，請重試同一筆操作或重新載入進度。" }),
    "暫時連不上教室，請重試同一筆操作或重新載入進度。",
  );
});

test("sendFailureMessage says so when another operation kept the order from being sent", () => {
  assert.equal(sendFailureMessage({ kind: "busy" }), "另一個操作還在處理，這筆委託沒有送出。");
});

test("sendFailureMessage stays quiet for sent orders, sign-in problems and replaced requests", () => {
  assert.equal(sendFailureMessage({ kind: "sent" }), "");
  assert.equal(sendFailureMessage({ kind: "access" }), "");
  assert.equal(sendFailureMessage({ kind: "stale" }), "");
});

test("sendFailureMessage keeps the message of a send whose result is unclear", () => {
  const message = "教室回應超過 20 秒，已停止等待。請核對進度，或重試同一筆操作。";
  assert.equal(sendFailureMessage({ kind: "unknown", message }), message);
});

test("classifySendFailure: no reply at all (timeout, dropped connection) is 回覆不明", () => {
  const message = "暫時連不上教室，請重試同一筆操作或重新載入進度。";
  assert.deepEqual(classifySendFailure({ timedOut: true, networkError: false, message }), { kind: "unknown", message });
  assert.deepEqual(classifySendFailure({ timedOut: false, networkError: true, message }), { kind: "unknown", message });
});

test("classifySendFailure: a 2xx reply that could not be read is 回覆不明, the classroom has the action", () => {
  const message = "這次操作尚未完成，請重試或重新載入進度。";
  assert.deepEqual(classifySendFailure({ timedOut: false, networkError: false, status: 200, message }), { kind: "unknown", message });
  assert.deepEqual(classifySendFailure({ timedOut: true, networkError: false, status: 201, message }), { kind: "unknown", message });
});

test("classifySendFailure: a refusal stays 送出失敗 even when reading its body then timed out or dropped", () => {
  const message = "目前模擬資金不足，無法委託";
  assert.deepEqual(classifySendFailure({ timedOut: true, networkError: false, status: 400, message }), { kind: "error", message });
  assert.deepEqual(classifySendFailure({ timedOut: false, networkError: true, status: 503, message }), { kind: "error", message });
  assert.deepEqual(classifySendFailure({ timedOut: false, networkError: false, status: 429, message }), { kind: "error", message });
});

test("classifySendFailure: a 409 whose reload failed keeps the server's reason", () => {
  assert.deepEqual(
    classifySendFailure({ timedOut: true, networkError: false, status: 409, conflictReason: "練習已更新，請重新讀取目前進度", message: "x" }),
    { kind: "conflict", reason: "練習已更新，請重新讀取目前進度" },
  );
  assert.deepEqual(classifySendFailure({ timedOut: false, networkError: true, status: 409, conflictReason: "", message: "x" }), {
    kind: "conflict",
    reason: "",
  });
});

test("sendFailureText: a refusal whose reason could not be read says so, not that the classroom never answered", () => {
  const unread = "教室拒絕了這次操作，但沒有讀到原因。請重新載入進度核對。";
  assert.equal(sendFailureText({ timedOut: true, networkError: false, status: 400 }), unread);
  assert.equal(sendFailureText({ timedOut: false, networkError: true, status: 503 }), unread);
});

test("sendFailureText: no reply, a dropped connection, a failed reload after 409, or the classroom's own reason", () => {
  const late = "教室回應超過 20 秒，已停止等待。請核對進度，或重試同一筆操作。";
  const offline = "暫時連不上教室，請重試同一筆操作或重新載入進度。";
  assert.equal(sendFailureText({ timedOut: true, networkError: false }), late);
  assert.equal(sendFailureText({ timedOut: true, networkError: false, status: 200 }), late);
  // The 409's reason was read; what failed was the reload after it.
  assert.equal(sendFailureText({ timedOut: true, networkError: false, status: 409, conflictReason: "練習已更新" }), late);
  assert.equal(sendFailureText({ timedOut: false, networkError: true }), offline);
  assert.equal(
    sendFailureText({ timedOut: false, networkError: false, status: 400, errorMessage: "目前模擬資金不足，無法委託" }),
    "目前模擬資金不足，無法委託",
  );
  assert.equal(sendFailureText({ timedOut: false, networkError: false }), "暫時連不上教室，請重試。");
});

test("classifySendFailure: any other failure before a reply is 送出失敗", () => {
  assert.deepEqual(classifySendFailure({ timedOut: false, networkError: false, message: "m" }), { kind: "error", message: "m" });
});

test("a send whose result is unclear is reported as 回覆不明, not as a failed send", () => {
  const unclear: LocalOrderFailure = {
    ...FAILURE,
    id: "f-2",
    unknown: true,
    message: "暫時連不上教室，請重試同一筆操作或重新載入進度。",
  };
  const [latest] = orderReports(null, NAMES, [unclear]);
  assert.equal(latest!.tone, "unknown");
  assert.equal(latest!.text, "回覆不明 · 買進 台積電 1 張 · 暫時連不上教室，請重試同一筆操作或重新載入進度。");
});

// The classroom stores an order under its send's requestId.
const LANDED = run({
  orders: [
    ...run().orders,
    { id: "C", code: "2330", side: "buy", shares: 1000, status: "pending", submittedCursor: 41 },
  ],
});

test("a 回覆不明 send the classroom turns out to have drops out of 委託回報; one it lacks stays", () => {
  const reports = orderReports(LANDED, NAMES, [
    {
      ...FAILURE,
      id: "f-1",
      requestId: "C",
      unknown: true,
      message: "教室回應超過 20 秒，已停止等待。請核對進度，或重試同一筆操作。",
    },
    {
      ...FAILURE,
      id: "f-2",
      requestId: "D",
      unknown: true,
      message: "暫時連不上教室，請重試同一筆操作或重新載入進度。",
    },
  ]);
  assert.deepEqual(
    reports.slice(0, 2).map(({ tone, text }) => ({ tone, text })),
    [
      { tone: "unknown", text: "回覆不明 · 買進 台積電 1 張 · 暫時連不上教室，請重試同一筆操作或重新載入進度。" },
      { tone: "sent", text: "委託成功 · 買進 台積電 1 張 市價（量夠才成交，用平均價）" },
    ],
  );
  assert.equal(reports.filter((report) => report.text.includes("超過 20 秒")).length, 0);
});

test("a 送出失敗 whose order the classroom shows drops out too (e.g. a gateway error after the order was stored)", () => {
  const reports = orderReports(LANDED, NAMES, [
    { ...FAILURE, id: "f-3", requestId: "C", message: "這次操作尚未完成，請重試或重新載入進度。" },
  ]);
  assert.equal(reports.filter((report) => report.key.startsWith("failed:")).length, 0);
});

test("an order filled from several trades reports their average; one still waiting at 10:30 for lots says why", () => {
  const large = run({
    orders: [
      { id: "E", code: "2330", side: "buy", shares: 400_000, status: "filled", submittedCursor: 3, price: 1462.5 },
      {
        id: "F",
        code: "2317",
        side: "buy",
        shares: 200_000,
        status: "cancelled",
        submittedCursor: 40,
        limitPrice: 226,
        reason: "成交量不足",
      },
    ],
    fills: [{ id: "E", code: "2330", side: "buy", shares: 400_000, price: 1462.5, fee: 0, tax: 0, t: 250 }],
  });
  assert.deepEqual(
    orderReports(large, NAMES, []).map(({ text }) => text),
    [
      "未成交 · 買進 鴻海 200 張 限價 226.0 · 成交量不足",
      "委託成功 · 買進 鴻海 200 張 限價 226.0",
      "成交 · 買進 台積電 400 張 @ 1462.50",
      "委託成功 · 買進 台積電 400 張 市價（量夠才成交，用平均價）",
    ],
  );
});

test("a fired 觸價單 says so: 停利／停損 at the trade price that fired it", () => {
  const exit = run({
    orders: [
      { id: "A", code: "2330", side: "buy", shares: 1000, status: "filled", submittedCursor: 20, price: 2575 },
      {
        id: "E",
        code: "2330",
        side: "sell",
        shares: 1000,
        status: "filled",
        submittedCursor: 31,
        price: 2615,
        auto: "takeProfit",
        triggerPrice: 2615,
      },
    ],
    fills: [
      { id: "A", code: "2330", side: "buy", shares: 1000, price: 2575, fee: 2202, tax: 0, t: 1200 },
      { id: "E", code: "2330", side: "sell", shares: 1000, price: 2615, fee: 2236, tax: 3923, t: 1880 },
    ],
  });
  assert.deepEqual(
    orderReports(exit, NAMES, []).slice(0, 2).map(({ tone, time, text }) => ({ tone, time, text })),
    [
      { tone: "filled", time: "09:31", text: "成交 · 停利觸價單 · 賣出 台積電 1 張 @ 2615" },
      // A run saved before 2026-11-29 has a market 停利 (no limitPrice), and says so.
      { tone: "sent", time: "09:31", text: "停利觸價單觸發 · 成交價到 2615 · 市價賣出 台積電 1 張" },
    ],
  );
  // Since 2026-11-29 the 停利 sells at its own price as a limit.
  const limited = run({
    ...exit,
    orders: exit.orders.map((order) => (order.auto ? { ...order, limitPrice: 2615 } : order)),
  });
  assert.equal(orderReports(limited, NAMES, [])[1].text, "停利觸價單觸發 · 成交價到 2615 · 限價 2615 賣出 台積電 1 張");
  // A 停利 sell that lost money all the same is never named 停利 (the safety net).
  const lost = run({
    ...exit,
    fills: exit.fills.map((fill) => (fill.side === "sell" ? { ...fill, price: 2570 } : fill)),
  });
  assert.deepEqual(
    orderReports(lost, NAMES, []).slice(0, 2).map(({ text }) => text),
    ["成交 · 觸價單 · 賣出 台積電 1 張 @ 2570", "觸價單觸發 · 成交價到 2615 · 市價賣出 台積電 1 張"],
  );
});

test("a fired 觸價單 whose sell waits for its lots is listed once, as that sell; a finished run lists none waiting (2026-11-29)", () => {
  const exit = { takeProfit: 1115, stopLoss: 1065, fromMs: 60_000, takeProfitTicks: 0 };
  const waiting = run({
    orders: [
      { id: "A", code: "2330", side: "buy", shares: 5000, status: "filled", submittedCursor: 1, price: 1111 },
      { id: "X", code: "2330", side: "sell", shares: 5000, status: "pending", submittedCursor: 30, auto: "takeProfit", triggerPrice: 1115, limitPrice: 1115, filledLots: 2 },
    ],
    fills: [{ id: "A", code: "2330", side: "buy", shares: 5000, price: 1111, fee: 4750, tax: 0, t: 60 }],
    positions: [{ code: "2330", shares: 5000, averageCost: 1111, exit }],
  });
  const reports = orderReports(waiting, NAMES, [], 1);
  assert.deepEqual(
    reports.map(({ tone, time, text }) => ({ tone, time, text })),
    [
      { tone: "armed", time: "09:30", text: "停利 限價 1115 賣出 台積電 5 張 · 等成交量（已累計 2／5 張）" },
      { tone: "sent", time: "09:30", text: "停利觸價單觸發 · 成交價到 1115 · 限價 1115 賣出 台積電 5 張" },
    ],
  );
  const over = run({ ...waiting, completed: true, orders: waiting.orders.map((order) => (order.auto ? { ...order, status: "cancelled" as const, reason: "結束練習時取消尚未成交委託" } : order)) });
  assert.ok(orderReports(over, NAMES, []).every((report) => report.tone !== "armed"), "nothing waits once the run is over");
});

test("the holding's waiting 觸價單 head 委託回報 (on top of its latest five events), from the minute they were set", () => {
  const held = run({
    orders: [{ id: "A", code: "2330", side: "buy", shares: 2000, status: "filled", submittedCursor: 1, price: 1465 }],
    fills: [{ id: "A", code: "2330", side: "buy", shares: 2000, price: 1465, fee: 4175, tax: 0, t: 60 }],
    positions: [{ code: "2330", shares: 2000, averageCost: 1465, exit: { takeProfit: 1490, stopLoss: 1450, fromMs: 60_734, takeProfitTicks: 4 } }],
  });
  const reports = orderReports(held, NAMES, [], 1);
  assert.deepEqual(
    reports.map(({ tone, time, text }) => ({ tone, time, text })),
    [
      { tone: "armed", time: "09:01", text: "停利觸價單 · 成交價 ≥ 1490（最低獲利檔 +4 檔，約 +1.7%）限價 1490 賣出 台積電 2 張 · 等待觸發" },
      { tone: "armed", time: "09:01", text: "停損觸價單 · 成交價 ≤ 1450（-3 檔，約 -1.0%）市價賣出 台積電 2 張 · 等待觸發" },
      { tone: "filled", time: "09:01", text: "成交 · 買進 台積電 2 張 @ 1465" },
    ],
  );
  assert.equal(new Set(reports.map((report) => report.key)).size, 3, "keys are unique");
});

test("全部賣出 reads as such in 委託回報, at the stop's price; the orders it cancelled read 已撤回 (2026-11-29)", () => {
  const sold = run({
    cursor: 60,
    orders: [
      { id: "A", code: "2330", side: "buy", shares: 3000, status: "filled", submittedCursor: 20, price: 1465 },
      { id: "W", code: "2317", side: "buy", shares: 1000, status: "cancelled", submittedCursor: 55, limitPrice: 200, reason: "全部賣出時取消尚未成交委託" },
      { id: "S", code: "2330", side: "sell", shares: 3000, status: "filled", submittedCursor: 60, price: 1470, sellAll: true },
    ],
    fills: [
      { id: "A", code: "2330", side: "buy", shares: 3000, price: 1465, fee: 3758, tax: 0, t: 1201 },
      { id: "S", code: "2330", side: "sell", shares: 3000, price: 1470, fee: 3771, tax: 6615, t: 3600 },
    ],
  });
  assert.deepEqual(
    orderReports(sold, NAMES, []).slice(0, 4).map(({ time, text }) => ({ time, text })),
    [
      { time: "10:00", text: "成交 · 全部賣出 · 賣出 台積電 3 張 @ 1470" },
      { time: "10:00", text: "全部賣出 · 賣出 台積電 3 張 · 以 10:00 的價格" },
      { time: null, text: "已撤回 · 買進 鴻海 1 張 限價 200.0 · 全部賣出時取消尚未成交委託" },
      { time: "09:55", text: "委託成功 · 買進 鴻海 1 張 限價 200.0" },
    ],
  );
});

test("a 停利 limit replaced by the learner's own sell reads 已撤回, and only the 停損 still waits (2026-11-29)", () => {
  const replaced = run({
    orders: [
      { id: "A", code: "2330", side: "buy", shares: 2000, status: "filled", submittedCursor: 1, price: 1465 },
      { id: "X", code: "2330", side: "sell", shares: 2000, status: "cancelled", submittedCursor: 30, auto: "takeProfit", triggerPrice: 1470, limitPrice: 1470, reason: "改用自己的賣單" },
      { id: "O", code: "2330", side: "sell", shares: 2000, status: "pending", submittedCursor: 31, limitPrice: 1480 },
    ],
    fills: [{ id: "A", code: "2330", side: "buy", shares: 2000, price: 1465, fee: 2505, tax: 0, t: 60 }],
    positions: [{ code: "2330", shares: 2000, averageCost: 1465, exit: { takeProfit: null, stopLoss: 1450, fromMs: 60_000, takeProfitTicks: 0 } }],
  });
  const texts = orderReports(replaced, NAMES, []).map(({ text }) => text);
  assert.ok(texts[0].startsWith("停損觸價單 · 成交價 ≤ 1450"), texts[0]);
  assert.ok(!texts.some((text) => text.startsWith("停利觸價單 · 成交價")), "no 停利 waits");
  assert.ok(texts.includes("已撤回 · 停利觸價單 · 賣出 台積電 2 張 限價 1470 · 改用自己的賣單"), texts.join("\n"));
});

test("what is still held at the stop: one stock by name, several as a count, and 全部賣出's question", () => {
  assert.equal(holdingsLeft([], NAMES, "10:00"), null);
  assert.equal(holdingsLeft([{ code: "2330", shares: 0 }], NAMES, "10:00"), null);
  assert.deepEqual(holdingsLeft([{ code: "2330", shares: 3000 }], NAMES, "10:00"), {
    title: "10:00 還有 3 張台積電沒賣",
    confirm: "以 10:00 的價格賣出全部 3 張？",
    lots: 3,
  });
  assert.deepEqual(holdingsLeft([{ code: "2330", shares: 3000 }, { code: "2317", shares: 4000 }], NAMES, "10:30"), {
    title: "10:30 還有 2 檔共 7 張沒賣",
    confirm: "以 10:30 的價格賣出全部 7 張？",
    lots: 7,
  });
});
