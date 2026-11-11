import test from "node:test";
import assert from "node:assert/strict";
import type { Bar } from "./game/types.ts";
import type { TradeRow } from "./lessons/trades.ts";
import type { MorningBookCell, MorningFill, MorningOrder } from "./morning.ts";
import {
  advanceReplay,
  holdAccount,
  lastTrade,
  liveSession,
  recentTrades,
  referencePrice,
  replayClock,
  replayMs,
  replayPlaying,
  replayStep,
  serverSession,
  settledSession,
  shownAccount,
  shownBook,
  startReplay,
  type ReplayCatalog,
  withoutNewestMinute,
} from "./morning-live.ts";
import type { ReplayState } from "./market/real-replay.ts";

const bar = (t: number, o: number, h: number, l: number, c: number, v: number, a: number): Bar => ({ t, o, h, l, c, v, a });
const row = (ms: number, price: number, size: number, bid: number | null, ask: number | null): TradeRow => [
  ms,
  price,
  size,
  bid,
  ask,
];
// 2317 traded from 09:00; 2330's first trade is at 09:02:20, inside the minute the run just revealed.
const TAPE: Record<string, TradeRow[]> = {
  "2317": [row(1_000, 100, 3, null, 100), row(40_000, 101, 2, 100.5, 101), row(61_000, 101, 1, 101, 101.5), row(100_000, 100.5, 3, 100.5, 101)],
  "2330": [],
};
const PLAYING: Record<string, TradeRow[]> = {
  "2317": [
    row(122_000, 100.5, 1, 100, 100.5),
    row(135_000, 101, 2, 101, 101.5),
    row(135_000, 102, 1, 101.5, 102),
    row(170_000, 101.5, 2, 101, 102),
  ],
  "2330": [row(140_000, 1000, 1, null, null), row(150_000, 1005, 2, 1000, 1005)],
};
const BARS: Record<string, Bar[]> = {
  "2317": [bar(0, 100, 101, 100, 101, 5, 100.4), bar(60, 101, 101, 100.5, 100.5, 4, 100.5), bar(120, 100.5, 102, 100.5, 101.5, 6, 100.8)],
  "2330": [bar(120, 1000, 1005, 1000, 1005, 3, 1003.33)],
};
const CATALOG: ReplayCatalog = { symbols: [{ code: "2317", previousClose: 99 }, { code: "2330", previousClose: 990 }] };
const session = (over: Partial<ReplayState> = {}): ReplayState => ({
  id: "run-1",
  lessonId: "fubon-20261027-am",
  cursor: 3,
  revision: 9,
  plan: { focusCode: "2317" } as ReplayState["plan"],
  codes: ["2317", "2330"],
  bars: BARS,
  startingCash: 10_000_000,
  cash: 9_800_000,
  equity: 9_800_000 + 2000 * 101.5,
  positions: [{ code: "2317", shares: 2000, averageCost: 100 }],
  orders: [],
  fills: [],
  completed: false,
  reflection: "",
  nextAdvanceAt: 0,
  tape: TAPE,
  latest: { cell: 2, trades: PLAYING },
  ...over,
});

test("at rest the desk shows the session itself, so nothing re-renders for the replay", () => {
  const s = session();
  assert.equal(liveSession(s, 1, CATALOG), s);
  assert.equal(settledSession(s), s);
  assert.equal(serverSession(s), s);
});

test("part-way through a minute every stock's newest bar is what its real trades so far made", () => {
  const s = session();
  // A quarter of the way through the minute is 09:02:15, so the two trades at that moment are in.
  const live = liveSession(s, 0.25, CATALOG);
  assert.equal(live.replay?.playedMs, 135_000);
  assert.deepEqual(live.bars["2317"].slice(0, 2), BARS["2317"].slice(0, 2));
  // Volume adds the trades; the average is the day's: (904.5 + 404.5) ÷ (9 + 4).
  assert.deepEqual(live.bars["2317"][2], bar(120, 100.5, 102, 100.5, 102, 4, 100.69));
  assert.deepEqual(live.bars["2330"], [], "no bar before the stock's first trade");
  for (const key of ["id", "cursor", "revision", "cash", "orders", "fills", "positions"] as const)
    assert.deepEqual(live[key], s[key]);
  assert.equal(live.replay?.fraction, 0.25);
  assert.equal(serverSession(live), s, "orders and their defaults use the server's session");
  // Holdings are valued at the latest trade, and land back on the server's value when the minute closes.
  assert.equal(live.equity, s.equity + 2000 * (102 - 101.5));
  // Once every trade of the minute has played, the minute's own bar (the source's average) shows.
  const late = liveSession(s, 0.9, CATALOG);
  assert.deepEqual(late.bars["2317"], BARS["2317"]);
  assert.deepEqual(late.bars["2330"], BARS["2330"]);
});

test("before a minute's first trade the bar is flat at the last trade, with no volume", () => {
  const live = liveSession(session(), 0, CATALOG);
  assert.equal(live.replay?.playedMs, 120_000);
  assert.deepEqual(live.bars["2317"][2], bar(120, 100.5, 100.5, 100.5, 100.5, 0, 100.5));
  assert.equal(live.equity, session().equity + 2000 * (100.5 - 101.5));
});

test("while a minute replays, alerts, swing highs and minute tables see only the minutes before it", () => {
  const settled = settledSession(liveSession(session(), 0.3, CATALOG));
  assert.equal(settled.cursor, 2);
  assert.deepEqual(settled.bars["2317"], BARS["2317"].slice(0, 2));
  assert.deepEqual(settled.bars["2330"], []);
});

test("the latest trade and the replay clock follow the real trades played, and rest on the minute's last one", () => {
  const live = liveSession(session(), 0.25, CATALOG);
  const trade = lastTrade(live, "2317", CATALOG)!;
  assert.deepEqual(
    { ms: trade.ms, price: trade.price, size: trade.size, side: trade.side, second: trade.second },
    { ms: 135_000, price: 102, size: 1, side: "ask", second: 135 },
  );
  assert.equal(trade.index, TAPE["2317"].length + 2);
  assert.equal(replayClock(live), 135);
  assert.equal(lastTrade(live, "2330", CATALOG), null, "not traded yet");
  // Before the minute's first trade, the last trade is the one before the minute.
  const start = lastTrade(liveSession(session(), 0, CATALOG), "2317", CATALOG)!;
  assert.deepEqual([start.price, start.side, start.second], [100.5, "bid", 100]);
  const rest = lastTrade(session(), "2317", CATALOG)!;
  assert.deepEqual([rest.price, rest.side, rest.second], [101.5, null, 170], "between the bid and the ask: neither");
  assert.equal(replayClock(session()), 180);
  assert.equal(lastTrade(session({ cursor: 0, bars: {}, tape: {}, latest: undefined }), "2317", CATALOG), null);
});

test("the desk is playing until its newest minute has played out, then it rests", () => {
  assert.equal(replayPlaying(liveSession(session(), 0, CATALOG)), true);
  assert.equal(replayPlaying(liveSession(session(), 0.99, CATALOG)), true);
  assert.equal(replayPlaying(liveSession(session(), 1, CATALOG)), false);
  assert.equal(replayPlaying(session()), false);
});

test("recent trades run newest first across minutes and never show a trade the replay has not reached", () => {
  const live = liveSession(session(), 0.25, CATALOG);
  const trades = recentTrades(live, "2317", 30, CATALOG);
  assert.deepEqual(
    trades.map((trade) => [trade.second, trade.price, trade.size, trade.side, trade.move]),
    [
      [135, 102, 1, "ask", "up"],
      [135, 101, 2, "bid", "up"],
      [122, 100.5, 1, "ask", "same"],
      [100, 100.5, 3, "bid", "down"],
      [61, 101, 1, "bid", "same"],
      [40, 101, 2, "ask", "up"],
      [1, 100, 3, "ask", "same"],
    ],
  );
  // The trades shown keep their ids as the minute plays on and when it rests.
  const ids = new Map(trades.map((trade) => [`${trade.ms}:${trade.price}`, trade.id]));
  const rest = recentTrades(session(), "2317", 30, CATALOG);
  assert.equal(rest.length, 8);
  assert.equal(new Set(rest.map((trade) => trade.id)).size, 8);
  for (const trade of rest.slice(1)) assert.equal(trade.id, ids.get(`${trade.ms}:${trade.price}`));
  // A short list still compares its oldest trade with the one before it.
  assert.deepEqual(
    recentTrades(live, "2317", 2, CATALOG).map((trade) => trade.move),
    ["up", "up"],
  );
  assert.deepEqual(recentTrades(live, "2330", 30, CATALOG), []);
  assert.deepEqual(recentTrades(live, "2317", 0, CATALOG), []);
});

test("a run loaded as it is replays nothing: its tape holds every revealed trade", () => {
  const loaded = session({ latest: undefined, tape: { "2317": [...TAPE["2317"], ...PLAYING["2317"]], "2330": PLAYING["2330"] } });
  assert.equal(liveSession(loaded, 0.5, CATALOG), loaded);
  assert.equal(lastTrade(loaded, "2330", CATALOG)!.price, 1005);
  assert.equal(recentTrades(loaded, "2317", 3, CATALOG)[0].price, 101.5);
  assert.equal(replayStep({ id: "run-1", cursor: 2 }, loaded), "rest", "no trades to play");
});

test("a new minute plays only when the run moves forward exactly one minute with that minute's trades", () => {
  const before = { id: "run-1", cursor: 2 };
  assert.equal(replayStep(null, session()), "rest");
  assert.equal(replayStep(before, session()), "play");
  assert.equal(replayStep({ id: "run-1", cursor: 3 }, session({ revision: 10 })), "keep");
  assert.equal(replayStep({ id: "run-1", cursor: 1 }, session()), "rest");
  assert.equal(replayStep({ id: "run-1", cursor: 4 }, session()), "rest");
  assert.equal(replayStep(before, session({ id: "run-2" })), "rest");
  assert.equal(replayStep(before, null), "rest");
});

test("replay progress starts with the new minute, runs at the current speed and never rewinds", () => {
  const resting = startReplay({ fraction: 1, at: 0 }, session({ cursor: 2, latest: undefined }), 1000, 6000);
  assert.deepEqual(resting, { id: "run-1", cursor: 2, fraction: 1, at: 1000 });
  const playing = startReplay(resting, session(), 2000, 6000);
  assert.deepEqual(playing, { id: "run-1", cursor: 3, fraction: 0, at: 2000, startedAt: 2000, intervalMs: 6000 });
  // 1x: a minute every 6 seconds, so 3 seconds in is half-way through it.
  const at1x = advanceReplay(playing, 5000, 6000);
  assert.equal(at1x.fraction, 0.5);
  // Switching to 3x halfway: the replay carries on from where it is, only faster.
  const at3x = advanceReplay(at1x, 6000, 2000);
  assert.equal(at3x.fraction, 1);
  assert.equal(advanceReplay(advanceReplay(playing, 5000, 6000), 5100, 12000).fraction > 0.5, true);
  // The learner's own order answers with the same minute: the replay carries on untouched.
  assert.deepEqual(startReplay(at1x, session({ revision: 10 }), 5200, 6000), at1x);
});

const minute = (cursor: number) => session({ cursor, latest: { cell: cursor - 1, trades: {} } });

test("a minute plays for as long as minutes really take to arrive, so the line does not stop to wait", () => {
  const first = startReplay({ id: "run-1", cursor: 2, fraction: 1, at: 0 }, session(), 10_000, 6000);
  assert.equal(first.lagMs, undefined, "nothing measured yet: the minute plays in the 6 seconds between advances");
  assert.equal(advanceReplay(first, 13_000, 6000).fraction, 0.5);
  // The next minute came 6.12 s after this one started: 120 ms was the wait for the server's answer.
  const second = startReplay(first, minute(4), 16_120, 6000);
  assert.equal(second.lagMs, 120);
  assert.equal(advanceReplay(second, 16_120 + 3060, 6000).fraction, 0.5);
  // Each new measurement moves the estimate half-way.
  const third = startReplay(second, minute(5), 22_200, 6000);
  assert.equal(third.lagMs, 100);
  // A pause, a faster manual step or a speed change is not a measurement: the estimate stays.
  const paused = startReplay(third, minute(6), 60_000, 6000);
  assert.equal(paused.lagMs, 100);
  const early = startReplay(paused, minute(7), 61_500, 6000);
  assert.equal(early.lagMs, 100);
  const faster = startReplay(early, minute(8), 67_700, 2000);
  assert.deepEqual([faster.lagMs, faster.intervalMs], [100, 2000]);
  assert.equal(startReplay(faster, minute(9), 69_760, 2000).lagMs, 80);
  // A loaded run (no trades to play) rests and starts measuring afresh.
  assert.deepEqual(startReplay(faster, session({ cursor: 9, latest: undefined }), 70_000, 2000), {
    id: "run-1",
    cursor: 9,
    fraction: 1,
    at: 70_000,
  });
});

const WAITING: MorningOrder = { id: "o-1", code: "2317", side: "buy", shares: 1000, status: "pending", submittedCursor: 2 };
const BOUGHT: MorningFill = { id: "o-1", code: "2317", side: "buy", shares: 1000, price: 101, fee: 143, tax: 0, t: 135, ms: 135_000 };
// The run one minute earlier, with a buy waiting; then the minute that filled it at 09:02:15.
const earlier = (over: Partial<ReplayState> = {}) =>
  session({
    cursor: 2,
    revision: 8,
    bars: { "2317": BARS["2317"].slice(0, 2), "2330": [] },
    equity: 9_800_000 + 2000 * 100.5,
    orders: [WAITING],
    latest: { cell: 1, trades: {} },
    ...over,
  });
const filled = (over: Partial<ReplayState> = {}) =>
  session({
    cash: 9_800_000 - 101_000 - 143,
    equity: 9_800_000 - 101_000 - 143 + 3000 * 101.5,
    positions: [{ code: "2317", shares: 3000, averageCost: 100.33 }],
    orders: [{ ...WAITING, status: "filled", price: 101 }],
    fills: [BOUGHT],
    ...over,
  });

test("what a minute did to the account shows when the replay reaches that trade, never before it", () => {
  const before = earlier();
  const after = filled();
  const hold = holdAccount(before, after)!;
  assert.equal(hold.dueMs, 135_000);
  // Kept back: the account as it was, on the server's run, minute, revision and bars.
  for (const key of ["orders", "fills", "positions", "cash"] as const) assert.deepEqual(hold.shown[key], before[key]);
  for (const key of ["id", "cursor", "revision", "bars", "latest", "tape"] as const) assert.equal(hold.shown[key], after[key]);
  // Its holdings follow the minute's prices: valued at the minute's close here, at each trade played on the desk.
  assert.equal(hold.shown.equity, before.equity + 2000 * (101.5 - 100.5));
  assert.equal(liveSession(hold.shown, 0.2, CATALOG).equity, before.equity + 2000 * (100.5 - 100.5));
  // 09:02:12 is before the fill; 09:02:15 is its moment; the minute's end always shows the server's account.
  assert.equal(shownAccount(after, hold, 0.2), hold.shown);
  assert.equal(shownAccount(after, hold, 0.25), after);
  assert.equal(shownAccount(after, hold, 0.6), after);
  assert.equal(shownAccount(after, hold, 1), after);
  assert.equal(shownAccount(after, null, 0.1), after);
  assert.equal(JSON.stringify(before), JSON.stringify(earlier()), "the views are not changed");
});

test("a minute that left the account alone keeps nothing back", () => {
  // Only prices moved: the same cash, orders, fills and holdings (their value is the desk's to follow).
  assert.equal(holdAccount(earlier({ orders: [] }), session()), null);
  assert.equal(holdAccount(earlier(), session({ orders: [{ ...WAITING }] })), null);
});

test("only a newly revealed minute is kept back: the learner's own orders, loads and jumps show at once", () => {
  const after = filled();
  assert.equal(holdAccount(null, after), null);
  assert.equal(holdAccount(earlier(), null), null);
  assert.equal(holdAccount(session(), filled({ revision: 10 })), null, "the same minute: an answer to the learner's own action");
  assert.equal(holdAccount(earlier({ cursor: 1 }), after), null, "a jump");
  assert.equal(holdAccount(earlier({ id: "run-0" }), after), null, "another run");
  assert.equal(holdAccount(earlier(), filled({ latest: undefined })), null, "a loaded run plays nothing");
});

test("an account change without a trade's moment waits for the minute's end; several fills wait for the last", () => {
  const due = (after: ReplayState) => holdAccount(earlier(), after)!.dueMs;
  // The classroom closed the waiting order (教材結束, 資金不足): nothing says when, so the minute's end.
  assert.equal(due(session({ orders: [{ ...WAITING, status: "cancelled", reason: "教材已結束，限價未達價，取消未成交委託" }] })), 180_000);
  // A waiting limit's gathered lots changed, no fill yet.
  assert.equal(due(session({ orders: [{ ...WAITING, filledLots: 1, filledValue: 101 }] })), 180_000);
  // An old lesson's fill has no ms.
  assert.equal(due(filled({ fills: [{ ...BOUGHT, ms: undefined }] })), 180_000);
  // The buy at 09:02:15 and its 停利 sell at 09:02:50: both show at the later one (late, never early).
  const sold: MorningFill = { id: "o-2", code: "2317", side: "sell", shares: 3000, price: 101.5, fee: 433, tax: 456, t: 170, ms: 170_000 };
  assert.equal(due(filled({ fills: [BOUGHT, sold] })), 170_000);
  assert.equal(due(filled({ fills: [sold, BOUGHT] })), 170_000);
  // A moment outside the minute cannot be trusted: inside it at the nearest edge.
  assert.equal(due(filled({ fills: [{ ...BOUGHT, ms: 119_000 }] })), 120_000);
  assert.equal(due(filled({ fills: [{ ...BOUGHT, ms: 999_000 }] })), 180_000);
  // Fills the desk had already shown do not count.
  assert.equal(holdAccount(earlier({ fills: [BOUGHT] }), filled({ fills: [BOUGHT] }))!.dueMs, 180_000);
});

// 2317's recorded book in the playing minute (cell 2: 120 000 to 179 999 ms).
const BOOK: MorningBookCell = {
  code: "2317",
  start: { bids: [[100, 10]], asks: [[100.5, 12]] },
  frames: [
    [130_000, { bids: [[100.5, 4]], asks: [[101, 6]] }],
    [150_000, { bids: [[101, 9]], asks: [[101.5, 2]] }],
  ],
  gaps: [],
  sizes: true,
};
const BOOKS_DAY = { booksAvailable: true };

test("the desk's moment is the replay's, and at rest the last millisecond of the newest minute", () => {
  assert.equal(replayMs(liveSession(session(), 0.25, CATALOG)), 135_000);
  assert.equal(replayMs(liveSession(session(), 0, CATALOG)), 120_000);
  assert.equal(replayMs(session()), 179_999);
  assert.equal(replayMs(session({ cursor: 0, latest: undefined })), -1);
});

test("the five levels follow the replay: the recorded book at the moment played, the real quote of the last trade without one", () => {
  const live = (fraction: number) => liveSession(session(), fraction, CATALOG);
  const bids = (shown: ReturnType<typeof shownBook>) => shown.bids.map((level) => level.price);
  // The minute starts on its starting book, then follows the changes as the replay reaches them, and rests on the last.
  assert.deepEqual(bids(shownBook(live(0), BOOKS_DAY, BOOK, "2317")), [100]);
  assert.deepEqual(bids(shownBook(live(0.25), BOOKS_DAY, BOOK, "2317")), [100.5]);
  assert.deepEqual(bids(shownBook(live(0.5), BOOKS_DAY, BOOK, "2317")), [101]);
  assert.deepEqual(bids(shownBook(session(), BOOKS_DAY, BOOK, "2317")), [101]);
  assert.equal(shownBook(live(0.25), BOOKS_DAY, BOOK, "2317").depth, "full");
  // Another stock never takes this stock's book: its real best bid and ask, from the trade last played.
  const other = shownBook(live(0.25), BOOKS_DAY, BOOK, "2330");
  assert.equal(other.depth, "top");
  assert.deepEqual([other.bids, other.asks], [[], []], "2330 has not traded yet");
  const traded = shownBook(session(), { booksAvailable: false }, undefined, "2317");
  assert.deepEqual([traded.depth, traded.bids[0].price, traded.asks[0].price], ["top", 101, 102]);
  assert.equal(traded.note, "這天沒有五檔掛單資料");
  // On a day with books, the stock just picked has none until the next advance brings it (R8): the line says when.
  const pending = shownBook(live(0.25), BOOKS_DAY, undefined, "2317");
  assert.equal(pending.note, "下一分鐘起顯示這檔的五檔");
  assert.equal(shownBook(live(0.25), BOOKS_DAY, BOOK, "2330").note, "下一分鐘起顯示這檔的五檔", "another stock's book is not this stock's");
  const gapped = shownBook(live(0.25), BOOKS_DAY, { ...BOOK, gaps: [[120_000, 180_000]] }, "2317");
  assert.equal(gapped.note, "這段時間沒有五檔資料", "a gap inside this stock's own book keeps the gap line");
  // The previous close of the catalog's stock bounds the levels shown.
  const wild: MorningBookCell = { ...BOOK, start: { bids: [[100, 10], [0, 1], [80, 2]], asks: [[100.5, 12], [130, 3]] }, frames: [] };
  const bounded = shownBook(live(0), { ...BOOKS_DAY, symbols: [{ code: "2317", previousClose: 99 }] }, wild, "2317");
  assert.deepEqual([bounded.bids.map((level) => level.price), bounded.asks.map((level) => level.price)], [[100], [100.5]]);
  // Before a run there is nothing to show but the note.
  const preview = shownBook(null, { booksAvailable: false }, undefined, "2317");
  assert.deepEqual([preview.bids, preview.asks, preview.depth], [[], [], "top"]);
});

test("the ticket's reference price is the last trade played, never the minute's close before the replay reaches it", () => {
  const live = (fraction: number) => liveSession(session(), fraction, CATALOG);
  // 2317's minute closes at 101.5; the first trade of the minute (100.5) is only played at 09:02:02.
  assert.equal(referencePrice(live(0), "2317", 99), 100.5, "the trade before the minute");
  assert.equal(referencePrice(live(0.25), "2317", 99), 102);
  assert.equal(referencePrice(live(0.9), "2317", 99), 101.5);
  assert.equal(referencePrice(session(), "2317", 99), 101.5, "at rest, the newest trade");
  // 2330 trades for the first time inside the playing minute: before that, its previous close.
  assert.equal(referencePrice(live(0.25), "2330", 990), 990);
  assert.equal(referencePrice(live(0.4), "2330", 990), 1000);
  assert.equal(referencePrice(live(0.5), "2330", 990), 1005);
  assert.equal(referencePrice(session(), "2330", 990), 1005);
  assert.equal(referencePrice(live(0.25), "2330"), null, "nothing to fall back to");
  assert.equal(referencePrice(null, "2317", 99), null);
});

test("without trades to play, the reference is the last settled close", () => {
  // A loaded run holds its trades on the tape only; a stock whose tape is empty falls back to its settled close.
  const loaded = session({ latest: undefined, tape: { "2317": [], "2330": [] } });
  assert.equal(referencePrice(loaded, "2317", 99), 101.5);
  // While the minute replays, the server's newest bar is the playing minute's own and is not used.
  const playing = liveSession(session({ tape: { "2317": [], "2330": [] } }), 0, CATALOG);
  assert.equal(referencePrice(playing, "2317", 99), 100.5, "the minute before it closed at 100.5; this minute's close is 101.5");
});

const indexBar = (minute: number) => {
  const p = Array.from({ length: 12 }, (_, point) => 49700 + minute * 10 + ((point * 7) % 12));
  return { t: minute * 60, o: p[0], h: Math.max(...p), l: Math.min(...p), c: p[11], p };
};
const INDEX = {
  code: "TAIEX" as const,
  name: "加權指數",
  previousClose: 49712.04,
  source: "fixture",
  bars: [indexBar(0), indexBar(1), indexBar(2)],
};

test("while a minute replays, the index's newest minute shows its real 5-second values so far", () => {
  const live = liveSession(session({ index: INDEX }), 0.25, CATALOG);
  const newest = live.index!.bars.at(-1)!;
  assert.equal(newest.c, INDEX.bars[2].p[2]);
  assert.equal(newest.h, Math.max(...INDEX.bars[2].p.slice(0, 3)));
  assert.deepEqual(live.index!.bars.slice(0, 2), INDEX.bars.slice(0, 2));
  assert.deepEqual(serverSession(live).index, INDEX);
});

test("a run without index data replays and settles without one", () => {
  const live = liveSession(session(), 0.4, CATALOG);
  assert.equal(live.index, undefined);
  assert.equal(withoutNewestMinute(session()).index, undefined);
  assert.equal(settledSession(live).index, undefined);
});

test("the settled run leaves out the replaying index minute too", () => {
  assert.equal(withoutNewestMinute(session({ index: INDEX })).index!.bars.length, 2);
  assert.equal(settledSession(liveSession(session({ index: INDEX }), 0.5, CATALOG)).index!.bars.length, 2);
});

// A lesson whose index stops before the run (not the case today) must not replay or drop an older minute.
test("an index shorter than the run is never replayed or trimmed as the playing minute", () => {
  const short = { ...INDEX, bars: INDEX.bars.slice(0, 2) };
  assert.deepEqual(liveSession(session({ index: short }), 0.25, CATALOG).index, short);
  assert.deepEqual(withoutNewestMinute(session({ index: short })).index, short);
});
