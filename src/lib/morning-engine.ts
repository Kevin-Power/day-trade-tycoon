import { z } from "zod";
import { commission, DAYTRADE_TAX, LOT_SHARES } from "./market/ticks.ts";
import type { Bar } from "./game/types.ts";
import type {
  MorningAction,
  MorningCatalog,
  MorningDelta,
  MorningFill,
  MorningIndexBar,
  MorningIndexSeries,
  MorningOrder,
  MorningPlan,
  MorningState,
  MorningTape,
} from "./morning.ts";
import { validMorningLimit } from "./morning-book.ts";
import { MAX_RUN_CODES } from "./lessons/default-codes.ts";
import { endReason, matchOrder, tradesBefore } from "./lessons/matching.ts";
import { MAX_LOTS, MIN_LOTS } from "./morning-lots.ts";
import { cellSlice, CELL_MS, type TradeRow } from "./lessons/trades.ts";
import {
  DEFAULT_EXIT,
  EXIT_CANCEL,
  EXIT_REPLACED_CANCEL,
  exitPlanOf,
  exitPrices,
  exitTrigger,
  holdingBuyFees,
  replaceableExit,
  SELL_ALL_CANCEL,
  STOP_LOSS_TICK_CHOICES,
  STOP_SWITCH_CANCEL,
  TAKE_PROFIT_TICK_CHOICES,
} from "./morning-exit.ts";

export const MORNING_STARTING_CASH = 10_000_000;
export const MORNING_ADVANCE_INTERVAL = 1_000;
/** 10:00, where the desk stops until the learner extends to 10:30 (morning-practice.tsx atCheckpoint). */
export const MORNING_CHECKPOINT_CURSOR = 60;
export const MORNING_MAX_ORDERS = 200;
/** The latest revealed trades sent per stock when a run is opened. */
export const MORNING_TAPE_LENGTH = 40;
export type MorningStoredState = Omit<MorningState, "bars" | "index">;
/**
 * A lesson's data for a run. With `trades` (a run of a Fubon lesson day) orders match against the real trades and
 * bars are found by `t`; without them (the old lessons) orders fill at the next minute's open. Callers may hand in
 * cached data by reference: nothing here ever changes a source.
 */
export type MorningSource = {
  catalog: MorningCatalog;
  bars: Record<string, Bar[]>;
  /** The lesson's real TAIEX, when the lesson carries one. Never read by matching, validation or P&L. */
  index?: MorningIndexSeries;
  /** Each stock's real trades of the morning in time order (ms after 09:00). */
  trades?: Record<string, readonly TradeRow[]>;
  /** The published files the data was read from; a run started on other files is refused. */
  sourceHash?: string;
};
export class MorningError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
const text = z
  .string()
  .trim()
  .min(1)
  .max(600)
  .refine((value) =>
    [...value].every((character) => {
      const code = character.charCodeAt(0);
      return code !== 127 && (code >= 32 || code === 9 || code === 10 || code === 13);
    }),
  );
const stockCode = z.string().regex(/^\d{4,6}$/);
export const planSchema = z
  .object({
    exerciseId: z
      .enum(["first-order", "position", "exit", "n-breakout", "patience", "review"])
      .optional(),
    bias: z.enum(["observe", "bullish", "bearish"]),
    focusCode: stockCode,
    reason: text,
    entry: text,
    stop: text,
    exit: z
      .union([
        z
          .object({
            takeProfitTicks: z.number().refine((value) => (TAKE_PROFIT_TICK_CHOICES as readonly number[]).includes(value)),
            stopLossTicks: z.number().refine((value) => (STOP_LOSS_TICK_CHOICES as readonly number[]).includes(value)),
          })
          .strict(),
        // A page still open from before 2026-11-09 sends the percentages it offered: the run takes the default ticks.
        z
          .object({
            takeProfitPct: z.number().refine((value) => [0, 0.5, 1, 1.5, 2, 3].includes(value)),
            stopLossPct: z.number().refine((value) => [0.5, 1, 1.5, 2].includes(value)),
          })
          .strict()
          .transform(() => ({ ...DEFAULT_EXIT })),
      ])
      .optional(),
  })
  .strict();
const base = {
  requestId: z
    .string()
    .uuid()
    .transform((value) => value.toLowerCase()),
};
const existing = {
  ...base,
  id: z
    .string()
    .uuid()
    .transform((value) => value.toLowerCase()),
  expectedRevision: z.number().int().min(0).max(10_000),
};
export const morningActionSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("start"),
      ...base,
      plan: planSchema,
      // The stocks of the run in the order chosen; checked against the lesson day's picker by the caller.
      codes: z.array(stockCode).min(1).max(MAX_RUN_CODES),
      // A guest accepts the teaching statement by pressing start (see morning-session.server.ts).
      guestTerms: z.literal(true).optional(),
    })
    .strict(),
  // `view`: the stock whose recorded books the desk shows, for the cell this advance reveals.
  z.object({ action: z.literal("advance"), ...existing, view: stockCode.optional() }).strict(),
  z.object({ action: z.literal("abandon"), ...existing }).strict(),
  z
    .object({
      action: z.literal("order"),
      ...existing,
      code: stockCode,
      side: z.enum(["buy", "sell"]),
      lots: z.number().int().min(MIN_LOTS).max(MAX_LOTS),
      limitPrice: z.number().finite().positive().max(1_000_000).optional(),
      entryMode: z.literal("lightning").optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("cancel"),
      ...existing,
      orderId: z
        .string()
        .uuid()
        .transform((value) => value.toLowerCase()),
    })
    .strict(),
  z.object({ action: z.literal("finish"), ...existing, reflection: text }).strict(),
  // 全部賣出 at the 10:00 stop or the 10:30 end (2026-11-29, class 12/1).
  z.object({ action: z.literal("sellAll"), ...existing }).strict(),
]);
export function parseMorningAction(input: unknown): MorningAction {
  const result = morningActionSchema.safeParse(input);
  if (!result.success) throw new MorningError(400, "請確認練習資料、操作編號與目前進度");
  if (
    result.data.action === "order" &&
    result.data.entryMode === "lightning" &&
    result.data.limitPrice === undefined
  )
    throw new MorningError(400, "閃電下單需指定限價");
  return result.data;
}
const money = (amount: number) => Math.round(amount * 100) / 100;
function symbolExists(source: MorningSource, code: string): boolean {
  return source.catalog.symbols.some((symbol) => symbol.code === code);
}
/** The stocks of a run: the ones chosen, or every stock of the lesson for an old run, which chose none. */
function runCodes(state: MorningStoredState, source: MorningSource): string[] {
  return state.codes ?? source.catalog.symbols.map((symbol) => symbol.code);
}
function validBar(bar: Bar): boolean {
  return (
    [bar.o, bar.h, bar.l, bar.c].every((price) => Number.isFinite(price) && price > 0) &&
    bar.l <= Math.min(bar.o, bar.c) &&
    bar.h >= Math.max(bar.o, bar.c) &&
    bar.l <= bar.h &&
    Number.isFinite(bar.v) &&
    bar.v >= 0
  );
}
/** An old lesson's bar: every stock has every minute, at the minute's index. */
function barAt(source: MorningSource, code: string, index: number): Bar {
  const bar = source.bars[code]?.[index];
  if (!bar || bar.t !== index * 60 || !validBar(bar)) throw new MorningError(503, "這段分鐘資料目前無法讀取");
  return { t: bar.t, o: bar.o, h: bar.h, l: bar.l, c: bar.c, v: bar.v };
}
/** A real run's bar of a cell (a copy, average kept), found by `t`; none before the stock's first trade. */
function cellBar(source: MorningSource, code: string, cell: number): Bar | null {
  const bars = source.bars[code] ?? [];
  const t = cell * 60;
  let low = 0;
  let high = bars.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (bars[middle].t < t) low = middle + 1;
    else high = middle;
  }
  const bar = bars[low];
  if (!bar || bar.t !== t) return null;
  if (!validBar(bar)) throw new MorningError(503, "這段分鐘資料目前無法讀取");
  return { ...bar };
}
/** A stock's bars of the cells before the cursor (copies). A real run's stock has none before its first trade. */
function revealedBars(state: MorningStoredState, source: MorningSource, code: string): Bar[] {
  if (!source.trades) return Array.from({ length: state.cursor }, (_, index) => barAt(source, code, index));
  const end = state.cursor * 60;
  return (source.bars[code] ?? [])
    .filter((bar) => bar.t < end)
    .map((bar) => {
      if (!validBar(bar)) throw new MorningError(503, "這段分鐘資料目前無法讀取");
      return { ...bar };
    });
}
const copyIndexBar = (bar: MorningIndexBar): MorningIndexBar => ({ ...bar, p: [...bar.p] });
function stockTrades(source: MorningSource, code: string): readonly TradeRow[] {
  return source.trades?.[code] ?? [];
}
/** The price of a real run's last revealed trade of a stock; null before its first trade. */
function lastTradePrice(source: MorningSource, code: string, cursor: number): number | null {
  const rows = stockTrades(source, code);
  const count = tradesBefore(rows, cursor * CELL_MS);
  return count > 0 ? rows[count - 1][1] : null;
}
/** The last revealed price: a real run's last trade (the reference price before the first), else the last close. */
function revealedPrice(state: MorningStoredState, source: MorningSource, code: string): number {
  if (!source.trades) return barAt(source, code, state.cursor - 1).c;
  return (
    lastTradePrice(source, code, state.cursor) ??
    source.catalog.symbols.find((symbol) => symbol.code === code)!.previousClose
  );
}
function assertLesson(state: MorningStoredState, source: MorningSource): void {
  if (
    state.lessonId !== source.catalog.lessonId ||
    !Number.isInteger(state.cursor) ||
    state.cursor < 0 ||
    state.cursor > source.catalog.maxCursor ||
    (state.sourceHash !== undefined && state.sourceHash !== source.sourceHash) ||
    (state.codes !== undefined && !state.codes.every((code) => symbolExists(source, code)))
  )
    throw new MorningError(409, "課程版本已變更，請聯絡講師確認這份練習");
}
/** Holdings at the last revealed price (a real run's last revealed trade). */
function valueHoldings(state: MorningStoredState, source: MorningSource): void {
  state.equity = money(
    state.cash +
      state.positions.reduce(
        (total, position) => total + position.shares * revealedPrice(state, source, position.code),
        0,
      ),
  );
}
/** Fills `order` at `price` when cash and holdings still allow it, checked now at the fill; otherwise rejects it. */
function fillOrder(
  state: MorningStoredState,
  order: MorningOrder,
  price: number,
  at: { t: number; ms?: number },
  shortOfCash: string,
): void {
  const notional = money(order.shares * price);
  const fee = commission(notional);
  const tax = order.side === "sell" ? Math.round(notional * DAYTRADE_TAX) : 0;
  const position = state.positions.find((item) => item.code === order.code);
  if (order.side === "buy" && notional + fee > state.cash) {
    order.status = "rejected";
    order.reason = shortOfCash;
    return;
  }
  if (order.side === "sell" && (!position || position.shares < order.shares)) {
    order.status = "rejected";
    order.reason = "持有股數不足，未成交";
    return;
  }
  if (order.side === "buy") {
    state.cash = money(state.cash - notional - fee);
    if (position) {
      position.averageCost =
        (position.averageCost * position.shares + notional) / (position.shares + order.shares);
      position.shares += order.shares;
    } else state.positions.push({ code: order.code, shares: order.shares, averageCost: price });
  } else {
    state.cash = money(state.cash + notional - fee - tax);
    position!.shares -= order.shares;
    state.positions = state.positions.filter((item) => item.shares > 0);
  }
  order.status = "filled";
  order.price = price;
  const fill: MorningFill = {
    id: order.id,
    code: order.code,
    side: order.side,
    shares: order.shares,
    price,
    fee,
    tax,
    t: at.t,
  };
  if (at.ms !== undefined) fill.ms = at.ms;
  state.fills.push(fill);
}
/** The learner's waiting order (one at a time); the classroom's 自動出場 sells are not the learner's. */
function learnerPending(state: MorningStoredState): MorningOrder | undefined {
  return state.orders.find((order) => order.status === "pending" && !order.auto);
}
/** The classroom's own order: the run's id with the order's number as its last group, so it stays UUID-shaped. */
function autoOrderId(state: MorningStoredState): string {
  return `${state.id.slice(0, 24)}${state.orders.length.toString(16).padStart(12, "0")}`;
}
/** After a buy fill: the holding's 停利／停損 from its average now; only trades after `fromMs` fire them. */
function armExit(state: MorningStoredState, source: MorningSource, code: string, fromMs: number): void {
  const position = state.positions.find((item) => item.code === code);
  if (!state.plan.exit || !position) return;
  const previousClose = source.catalog.symbols.find((symbol) => symbol.code === code)!.previousClose;
  // 最低獲利檔 counts the fees this holding's buys paid (2026-11-08).
  const holding = { shares: position.shares, buyFees: holdingBuyFees(state.fills, code) };
  // A run started before 2026-11-09 kept its percentages: it now takes the default ticks (exitPlanOf).
  const plan = exitPlanOf(state.plan.exit);
  position.exit = { ...exitPrices(position.averageCost, plan, previousClose, holding), takeProfitTicks: plan.takeProfitTicks, fromMs };
}
/**
 * A trade at `price` fired the holding's exit: the learner's waiting order of the stock gives way (a sell would sell
 * twice, a buy would be averaged with shares being sold), and the classroom sells the whole holding from that moment:
 * 停損 at market; 停利 as a limit at the 停利 price (2026-11-29, class 12/1: a market 停利 of several lots filled at
 * the average of the lots after the trigger, under 最低獲利檔, and 12 「停利出場」 lost money over three classes).
 * `limit: false` (the old lessons, which fill at a minute's open) keeps the market sell.
 */
function placeExit(
  state: MorningStoredState,
  position: MorningStoredState["positions"][number],
  price: number,
  cursor: number,
  limit = true,
): MorningOrder {
  const waiting = learnerPending(state);
  if (waiting?.code === position.code) {
    waiting.status = "cancelled";
    waiting.reason = EXIT_CANCEL;
  }
  const kind = exitTrigger(position.exit!, price)!;
  const takeProfit = position.exit!.takeProfit;
  const order: MorningOrder = {
    id: autoOrderId(state),
    code: position.code,
    side: "sell",
    shares: position.shares,
    status: "pending",
    submittedCursor: cursor,
    ...(limit && kind === "takeProfit" && takeProfit !== null ? { limitPrice: takeProfit } : {}),
    auto: kind,
    triggerPrice: price,
  };
  state.orders.push(order);
  return order;
}
/**
 * A 自動出場 sell meets `rows` (from its trigger on, or a later cell's). A 停利 limit still short of its lots when a
 * trade reaches the holding's 停損 is cancelled, and the 停損's market sell takes over from that trade on: the holding
 * is never left without its stop while the 停利 waits (2026-11-29).
 */
function matchExit(
  state: MorningStoredState,
  source: MorningSource,
  order: MorningOrder,
  rows: readonly TradeRow[],
  cell: number,
): void {
  const position =
    order.auto === "takeProfit" && order.limitPrice !== undefined
      ? state.positions.find((item) => item.code === order.code)
      : undefined;
  const stop = position?.exit?.stopLoss ?? null;
  const at = stop === null ? -1 : rows.findIndex(([, price]) => price <= stop);
  matchInCell(state, source, order, at < 0 ? rows : rows.slice(0, at));
  if (at < 0 || order.status !== "pending" || !position || !state.positions.includes(position)) return;
  order.status = "cancelled";
  order.reason = STOP_SWITCH_CANCEL;
  matchInCell(state, source, placeExit(state, position, rows[at][1], cell), rows.slice(at));
}
/** An old lesson: a waiting order meets this minute's OPEN only; limits wait, never infer intraminute fills. */
function advanceOnOpens(state: MorningStoredState, source: MorningSource, pending: MorningOrder | undefined): void {
  // Validate this minute for every symbol before changing cash or revealing any bar.
  for (const symbol of source.catalog.symbols) barAt(source, symbol.code, state.cursor);
  if (pending) {
    const bar = barAt(source, pending.code, state.cursor);
    const eligible =
      pending.limitPrice === undefined ||
      (pending.side === "buy" ? bar.o <= pending.limitPrice : bar.o >= pending.limitPrice);
    if (eligible) {
      fillOrder(state, pending, bar.o, { t: bar.t }, "下一分鐘開盤價變動後，模擬資金不足，未成交");
      if (pending.side === "buy" && pending.status === "filled") armExit(state, source, pending.code, bar.t * 1000);
    }
  }
  // 自動出場: a holding armed before this minute meets its open, and is sold there.
  for (const position of [...state.positions]) {
    if (!position.exit || position.exit.fromMs >= state.cursor * CELL_MS) continue;
    const bar = barAt(source, position.code, state.cursor);
    if (!exitTrigger(position.exit, bar.o)) continue;
    fillOrder(state, placeExit(state, position, bar.o, state.cursor, false), bar.o, { t: bar.t }, "");
  }
  state.cursor++;
  if (state.cursor === source.catalog.maxCursor && pending?.status === "pending") {
    pending.status = "cancelled";
    pending.reason = "教材已結束，限價未達價，取消未成交委託";
  }
}
/**
 * A waiting order meets `trades` of the cell being revealed (③ §5 with 量夠才成交), in their order. What they gather
 * for it (lots and value of the touching trades) is saved on the order for the next cell.
 */
function matchInCell(
  state: MorningStoredState,
  source: MorningSource,
  order: MorningOrder,
  trades: readonly TradeRow[],
): void {
  const result = matchOrder({ ...order, lots: order.shares / LOT_SHARES }, trades);
  if (result.kind === "fill") {
    delete order.filledLots;
    delete order.filledValue;
    delete order.atLimit;
    order.seen = true;
    fillOrder(
      state,
      order,
      result.price,
      { t: Math.floor(result.ms / 1000), ms: result.ms },
      "成交價變動後，模擬資金不足，未成交",
    );
    if (order.side === "buy" && order.status === "filled") armExit(state, source, order.code, result.ms);
    return;
  }
  if (result.seen) order.seen = true;
  if (result.filledLots > 0) {
    order.filledLots = result.filledLots;
    order.filledValue = result.filledValue;
  }
  if (result.atLimit) order.atLimit = true;
}
/**
 * The classroom's 自動出場 sell of `code` is waiting: no learner order of the stock may be sent meanwhile, except a
 * sell that replaces a waiting 停利 limit (replaceableExit).
 */
function exitWaiting(state: MorningStoredState, code: string): boolean {
  return waitingExit(state, code) !== undefined;
}
function waitingExit(state: MorningStoredState, code: string): MorningOrder | undefined {
  return state.orders.find((order) => order.status === "pending" && order.auto && order.code === code);
}
/** The index in `rows` of the first trade after the holding's fill at or past its 停利／停損; −1: none. */
function exitAt(position: MorningStoredState["positions"][number], rows: readonly TradeRow[]): number {
  const exit = position.exit;
  return exit ? rows.findIndex(([ms, price]) => ms > exit.fromMs && exitTrigger(exit, price) !== null) : -1;
}
/**
 * A real run's cell. The classroom's 自動出場 sells still waiting meet its trades first. Then the learner's waiting
 * order, unless its stock's 停利／停損 is reached at or before the trade that would fill it: then the exit goes first
 * and the order is cancelled. Then each armed holding: its first trade at or past 停利／停損 places a sell of the
 * whole holding (placeExit), which meets the trades from that one on (matchExit).
 */
function advanceOnTrades(state: MorningStoredState, source: MorningSource, pending: MorningOrder | undefined): void {
  const cell = state.cursor;
  // Check the cell's bars before changing cash or revealing anything.
  for (const code of runCodes(state, source)) cellBar(source, code, cell);
  const rowsOf = (code: string) => cellSlice(stockTrades(source, code), cell);
  for (const order of state.orders.filter((item) => item.status === "pending" && item.auto))
    matchExit(state, source, order, rowsOf(order.code), cell);
  if (pending) {
    const rows = rowsOf(pending.code);
    const position = state.positions.find((item) => item.code === pending.code);
    const at = position && !exitWaiting(state, pending.code) ? exitAt(position, rows) : -1;
    const result = at >= 0 ? matchOrder({ ...pending, lots: pending.shares / LOT_SHARES }, rows) : null;
    if (position && result && (result.kind !== "fill" || rows[at][0] <= result.ms))
      matchExit(state, source, placeExit(state, position, rows[at][1], cell), rows.slice(at), cell);
    else matchInCell(state, source, pending, rows);
  }
  for (const position of [...state.positions]) {
    if (!state.positions.includes(position) || exitWaiting(state, position.code)) continue;
    const rows = rowsOf(position.code);
    const at = exitAt(position, rows);
    if (at >= 0) matchExit(state, source, placeExit(state, position, rows[at][1], cell), rows.slice(at), cell);
  }
  state.cursor++;
  if (state.cursor === source.catalog.maxCursor)
    for (const order of state.orders)
      if (order.status === "pending") {
        order.status = "cancelled";
        order.reason = endReason(order);
      }
}
/** A new run; `codes` are its stocks in the order chosen (an old lesson's run may have none: all its stocks). */
export function createMorningState(
  id: string,
  plan: MorningPlan,
  source: MorningSource,
  now: number,
  codes?: readonly string[],
): MorningStoredState {
  if (!symbolExists(source, plan.focusCode)) throw new MorningError(400, "請選擇本課程提供的股票");
  if (
    codes !== undefined &&
    (codes.length === 0 ||
      new Set(codes).size !== codes.length ||
      !codes.every((code) => symbolExists(source, code)))
  )
    throw new MorningError(400, "請選擇本課程提供的股票");
  return {
    id,
    lessonId: source.catalog.lessonId,
    ...(codes !== undefined ? { codes: [...codes] } : {}),
    ...(source.sourceHash !== undefined ? { sourceHash: source.sourceHash } : {}),
    cursor: 0,
    revision: 0,
    plan: structuredClone(plan),
    startingCash: MORNING_STARTING_CASH,
    cash: MORNING_STARTING_CASH,
    equity: MORNING_STARTING_CASH,
    positions: [],
    orders: [],
    fills: [],
    completed: false,
    reflection: "",
    nextAdvanceAt: now + MORNING_ADVANCE_INTERVAL,
    startedAt: now,
  };
}
/** Only completed cells are materialized, for the run's stocks only. The persisted state never contains source data. */
export function visibleMorningState(
  state: MorningStoredState,
  source: MorningSource,
): MorningState {
  assertLesson(state, source);
  const end = state.cursor * 60;
  return {
    ...structuredClone(state),
    bars: Object.fromEntries(
      runCodes(state, source).map((code) => [code, revealedBars(state, source, code)]),
    ),
    ...(source.index
      ? { index: { ...source.index, bars: source.index.bars.filter((bar) => bar.t < end).map(copyIndexBar) } }
      : {}),
  };
}
/**
 * What the advance that brought the run to its cursor revealed: cell `cursor − 1` of every stock of the run (its bar,
 * null before the stock's first trade, and all its real trades) and of the TAIEX. Nothing at or after the cursor.
 * `book` is left to the caller, which reads the recorded books.
 */
export function advanceDelta(state: MorningStoredState, source: MorningSource): MorningDelta {
  assertLesson(state, source);
  const cell = state.cursor - 1;
  const bars: Record<string, Bar | null> = {};
  const trades: Record<string, TradeRow[]> = {};
  for (const code of runCodes(state, source)) {
    bars[code] = cell < 0 ? null : source.trades ? cellBar(source, code, cell) : barAt(source, code, cell);
    trades[code] = cell < 0 ? [] : [...cellSlice(stockTrades(source, code), cell)];
  }
  const index = cell < 0 ? undefined : source.index?.bars.find((bar) => bar.t === cell * 60);
  return { cell, bars, index: index ? copyIndexBar(index) : null, trades };
}
/** The last `limit` revealed trades of every stock of the run, for the trade list when a run is opened. */
export function visibleTape(
  state: MorningStoredState,
  source: MorningSource,
  limit = MORNING_TAPE_LENGTH,
): MorningTape {
  assertLesson(state, source);
  const end = state.cursor * CELL_MS;
  const keep = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 0;
  return Object.fromEntries(
    runCodes(state, source).map((code) => {
      const rows = stockTrades(source, code);
      const count = tradesBefore(rows, end);
      return [code, rows.slice(Math.max(0, count - keep), count)];
    }),
  );
}
/**
 * One action on a run. Old lessons fill at the next minute's OPEN; real runs match against the real trades of each
 * cell as it is revealed. Abandon ends a run without a reflection (never counted for discipline).
 */
export function applyMorningAction(
  previous: MorningStoredState,
  action: Exclude<MorningAction, { action: "start" }>,
  source: MorningSource,
  now: number,
): MorningStoredState {
  assertLesson(previous, source);
  assertActionable(previous, action);
  const state = structuredClone(previous);
  const pending = learnerPending(state);
  if (action.action === "advance") {
    if (state.cursor >= source.catalog.maxCursor)
      throw new MorningError(409, "已到本次教材結尾，請完成復盤");
    if (now < state.nextAdvanceAt) throw new MorningError(429, "請稍候一秒，再前進下一個分鐘");
    if (source.trades) advanceOnTrades(state, source, pending);
    else advanceOnOpens(state, source, pending);
    state.nextAdvanceAt = now + MORNING_ADVANCE_INTERVAL;
  } else if (action.action === "order") {
    if (state.cursor < 1 || state.cursor >= source.catalog.maxCursor)
      throw new MorningError(409, "需先看完第一分鐘，並保留下一分鐘才能委託");
    if (!runCodes(state, source).includes(action.code))
      throw new MorningError(400, "請選擇本課程提供的股票");
    if (
      action.limitPrice !== undefined &&
      !validMorningLimit(
        action.limitPrice,
        source.catalog.symbols.find((symbol) => symbol.code === action.code)!.previousClose,
      )
    )
      throw new MorningError(400, "限價需符合股價升降單位及本課昨收上下 10% 範圍");
    if (action.entryMode === "lightning" && action.limitPrice === undefined)
      throw new MorningError(400, "閃電下單需指定限價");
    if (pending) throw new MorningError(409, "已有待撮合委託，請先等待達價或撤回");
    if (state.orders.length >= MORNING_MAX_ORDERS)
      throw new MorningError(409, "本次練習已達委託筆數上限");
    const shares = action.lots * LOT_SHARES;
    const knownNotional = money(
      shares * (action.limitPrice ?? revealedPrice(state, source, action.code)),
    );
    if (action.side === "buy" && knownNotional + commission(knownNotional) > state.cash)
      throw new MorningError(400, "目前模擬資金不足，無法委託");
    // A 停利 limit waiting for its lots may wait long: the learner's own sell replaces it (2026-11-29, class 12/1).
    // A buy waits for it, and a 停損's market sell, which fills on the next trades, is never replaced.
    const exiting = waitingExit(state, action.code);
    const replacing = exiting && action.side === "sell" && replaceableExit(exiting) ? exiting : undefined;
    if (exiting && !replacing)
      throw new MorningError(
        409,
        replaceableExit(exiting) ? "這檔的停利單還在等成交，先不能再買" : "這檔正在自動出場，請等它成交",
      );
    const holding = state.positions.find((item) => item.code === action.code);
    if (action.side === "sell" && (holding?.shares ?? 0) < shares)
      throw new MorningError(400, "只可賣出已持有股數，本課程不提供放空");
    if (replacing) {
      replacing.status = "cancelled";
      replacing.reason = EXIT_REPLACED_CANCEL;
      // The 停利 fired once already and the learner took the sale over: it is not armed again, or its next trade at
      // or over it would cancel the learner's sell. The 停損 stays armed, so the holding keeps its stop.
      if (holding?.exit) holding.exit = { ...holding.exit, takeProfit: null };
    }
    state.orders.push({
      id: action.requestId,
      code: action.code,
      side: action.side,
      shares,
      status: "pending",
      submittedCursor: state.cursor,
      ...(action.limitPrice !== undefined ? { limitPrice: action.limitPrice } : {}),
      ...(action.entryMode ? { entryMode: action.entryMode } : {}),
    });
  } else if (action.action === "cancel") {
    if (!pending || pending.id !== action.orderId)
      throw new MorningError(409, "這筆委託已不在等待成交狀態");
    pending.status = "cancelled";
    pending.reason = "由學員取消";
  } else if (action.action === "sellAll") sellAllHoldings(state, source);
  else closeRun(state, action);
  state.revision++;
  valueHoldings(state, source);
  return state;
}
/**
 * 全部賣出 (2026-11-29, class 12/1: on 11/24, 13 runs ended still holding at 10:00, 10 of them at a loss, with no way
 * to sell there but 延伸觀察): only where the replay stops, at 10:00 or at the 10:30 end, with something held. Every
 * holding is sold at once at its last revealed trade, the price on screen, with the usual fee and 當沖 tax; the run's
 * waiting orders (the learner's and 自動出場's) are cancelled first, and the holdings go with their 觸價單. Each sale
 * is an order of its own, filled, as the ledger, notices and records read them.
 */
function sellAllHoldings(state: MorningStoredState, source: MorningSource): void {
  if (state.cursor !== MORNING_CHECKPOINT_CURSOR && state.cursor !== source.catalog.maxCursor)
    throw new MorningError(409, "只有在 10:00 暫停或 10:30 結束時可以全部賣出");
  if (!state.positions.length) throw new MorningError(409, "目前沒有庫存可以賣出");
  for (const order of state.orders)
    if (order.status === "pending") {
      order.status = "cancelled";
      order.reason = SELL_ALL_CANCEL;
    }
  const t = state.cursor * 60;
  for (const position of [...state.positions]) {
    const order: MorningOrder = {
      id: autoOrderId(state),
      code: position.code,
      side: "sell",
      shares: position.shares,
      status: "pending",
      submittedCursor: state.cursor,
      sellAll: true,
    };
    state.orders.push(order);
    fillOrder(state, order, revealedPrice(state, source, position.code), { t }, "");
  }
}
/** The checks every action on a saved run passes first, in this order. */
function assertActionable(previous: MorningStoredState, action: Exclude<MorningAction, { action: "start" }>): void {
  if (action.id !== previous.id) throw new MorningError(404, "找不到這份練習");
  // Abandoning an ended run gets the same answer whatever revision it is sent with.
  if (action.action === "abandon" && previous.completed) throw new MorningError(409, "這局已經結束");
  if (action.expectedRevision !== previous.revision)
    throw new MorningError(409, "練習已更新，請重新讀取目前進度");
  if (previous.completed) throw new MorningError(409, "這份練習已完成，無法再修改");
}
/** Finish (with the reflection) or abandon: the waiting orders (the learner's and 自動出場's) are cancelled and the run is completed. */
function closeRun(state: MorningStoredState, action: Extract<MorningAction, { action: "finish" | "abandon" }>): void {
  const reason = action.action === "abandon" ? "放棄這局時取消尚未成交委託" : "結束練習時取消尚未成交委託";
  for (const order of state.orders)
    if (order.status === "pending") {
      order.status = "cancelled";
      order.reason = reason;
    }
  state.completed = true;
  if (action.action === "abandon") state.abandoned = true;
  else state.reflection = action.reflection;
}
/**
 * Finish or abandon from what is saved, without the lesson's data (③ decision R): holdings keep the value saved
 * with the last action, which is what valuing them again would give, since nothing is revealed in between. A run
 * whose data can no longer be read (republished, not agreeing, unreadable) can still be ended.
 */
export function endMorningRun(
  previous: MorningStoredState,
  action: Extract<MorningAction, { action: "finish" | "abandon" }>,
): MorningStoredState {
  assertActionable(previous, action);
  const state = structuredClone(previous);
  closeRun(state, action);
  state.revision++;
  return state;
}
