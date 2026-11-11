// The desk while a newly revealed minute plays out trade by trade (display only; client-side).
//
// The server reveals a whole minute at a time, with every real Fubon trade in it. When the run moves forward one
// minute, the desk replays that minute's trades on their real seconds until the next minute arrives (the minute's
// 60 s in REPLAY_DELAY plus the measured wait for the server; trades that land in the same screen update show
// together): every stock's newest bar is rebuilt from the trades played so far, holdings are valued at the latest
// trade, and the clock runs through the minute's seconds without stopping between minutes. What the minute did to
// the learner's account (a fill, a 停利／停損 exit) is kept back until the replay reaches that trade (holdAccount /
// shownAccount). Order defaults, alerts and minute tables come from the server's session (serverSession /
// settledSession), so nothing played here reaches the server and nothing is announced early.
import type { Bar } from "./game/types.ts";
import { CELL_MS, type TradeRow } from "./lessons/trades.ts";
import type { MorningBookCell, MorningCatalog, MorningState } from "./morning.ts";
import { formingBar, liveTrade, tradesUpTo, type LiveTrade, type ReplayState } from "./market/real-replay.ts";
import { displayBook, type DisplayedBook } from "./morning-book.ts";
import { formingIndexBar } from "./morning-index.ts";

export type LiveMorningState = ReplayState & {
  /**
   * Present only while a minute is playing: how far through it, the moment of the day it has reached (ms after
   * 09:00; every trade at or before it has played), and the server's session.
   */
  replay?: { fraction: number; playedMs: number; source: ReplayState };
};

/** The lesson as the desk's callers pass it; real trades need nothing from it. */
export type ReplayCatalog = Pick<MorningCatalog, "volumeUnit"> & {
  symbols: readonly Pick<MorningCatalog["symbols"][number], "code" | "previousClose">[];
};

/** The newest trade of a stock; `index` is its place among the stock's trades the desk holds. */
export type LastTrade = LiveTrade & { index: number; second: number };
/** `id` names the trade (its ms and how many later trades share it), stable while the tape scrolls. */
export type RecentTrade = LiveTrade & { id: string; second: number; move: "up" | "down" | "same" };

/** The newest cell's trades when the desk can replay them: they came with the advance that revealed the cell. */
function playingCell(session: ReplayState): ReplayState["latest"] {
  const latest = session.latest;
  return latest && latest.cell === session.cursor - 1 ? latest : undefined;
}

/** The server's session behind what the desk shows. */
export function serverSession(session: LiveMorningState): ReplayState {
  return session.replay?.source ?? session;
}

/** A stock's trades on the desk: the tape before the newest cell, that cell's, and how many of those have played. */
function shownTrades(session: LiveMorningState, code: string): { tape: readonly TradeRow[]; cell: readonly TradeRow[]; count: number } {
  const source = serverSession(session);
  const tape = source.tape?.[code] ?? [];
  const cell = playingCell(source)?.trades[code] ?? [];
  const count = session.replay ? tradesUpTo(cell, session.replay.playedMs) : cell.length;
  return { tape, cell, count };
}

/**
 * The session as the desk shows it `fraction` of the way through its newest minute: each stock's newest bar made of
 * the trades up to that moment of the minute (none before a stock's first trade; the minute's own bar once all have
 * played). The session itself at 1, or when the newest minute's trades did not come with it (a loaded run).
 */
export function liveSession(session: ReplayState, fraction: number, _catalog?: ReplayCatalog): LiveMorningState {
  const latest = playingCell(session);
  if (fraction >= 1 || !latest) return session;
  const cellStart = latest.cell * CELL_MS;
  const t = latest.cell * 60;
  const playedMs = cellStart + Math.max(0, fraction) * CELL_MS;
  const bars = Object.fromEntries(
    Object.entries(session.bars).map(([code, list]): [string, Bar[]] => {
      const last = list.at(-1);
      if (!last || last.t !== t) return [code, list];
      const rows = latest.trades[code] ?? [];
      const count = tradesUpTo(rows, playedMs);
      if (count >= rows.length) return [code, list];
      const earlier = list.slice(0, -1);
      const volumeBefore = earlier.reduce((sum, bar) => sum + bar.v, 0);
      const forming = formingBar(cellStart, rows, count, earlier.at(-1), volumeBefore);
      return [code, forming ? [...earlier, forming] : earlier];
    }),
  );
  const revaluation = session.positions.reduce((sum, position) => {
    const settled = session.bars[position.code]?.at(-1)?.c;
    const latestPrice = bars[position.code]?.at(-1)?.c;
    return settled === undefined || latestPrice === undefined ? sum : sum + position.shares * (latestPrice - settled);
  }, 0);
  // The TAIEX minute replays with its real 5-second values, in step with the stocks; only when the index has the
  // playing minute (an index that stops earlier keeps its completed minutes as they are).
  const indexBars = session.index?.bars;
  const index =
    session.index && indexBars?.length && indexBars[indexBars.length - 1].t === t
      ? { ...session.index, bars: [...indexBars.slice(0, -1), formingIndexBar(indexBars[indexBars.length - 1], fraction)] }
      : session.index;
  return {
    ...session,
    bars,
    ...(index ? { index } : {}),
    equity: session.equity + revaluation,
    replay: { fraction, playedMs, source: session },
  };
}

/** The session one minute earlier: without its newest minute. */
export function withoutNewestMinute(session: MorningState): MorningState {
  const end = (session.cursor - 1) * 60;
  const before = <T extends { t: number }>(list: T[]) => (list.length && list[list.length - 1].t >= end ? list.slice(0, -1) : list);
  return {
    ...session,
    cursor: session.cursor - 1,
    bars: Object.fromEntries(Object.entries(session.bars).map(([code, list]) => [code, before(list)])),
    // At most the minutes before the newest one; an index that stops earlier keeps all of its minutes.
    ...(session.index ? { index: { ...session.index, bars: session.index.bars.filter((bar) => bar.t < end) } } : {}),
  };
}

/** While a minute replays: the server's session without that minute, for alerts, swing highs and minute tables. */
export function settledSession(session: LiveMorningState): MorningState {
  const source = session.replay?.source;
  return source ? withoutNewestMinute(source) : session;
}

/** The newest trade of a stock: the last one the replay has played, or the newest revealed one at rest. */
export function lastTrade(session: LiveMorningState, code: string, _catalog?: ReplayCatalog): LastTrade | null {
  const { tape, cell, count } = shownTrades(session, code);
  const row = count > 0 ? cell[count - 1] : tape[tape.length - 1];
  if (!row) return null;
  return { ...liveTrade(row), index: tape.length + count - 1, second: Math.floor(row[0] / 1000) };
}

/** Seconds after 09:00 on the replay clock: inside the playing minute, or the end of the newest minute. */
export function replayClock(session: LiveMorningState): number {
  return session.replay ? Math.floor(session.replay.playedMs / 1000) : session.cursor * 60;
}

/**
 * Whether the desk is still playing its newest minute's trades. A minute the server gave is played to its end even
 * when the replay was paused meanwhile, so a paused desk can still have a running clock.
 */
export function replayPlaying(session: LiveMorningState): boolean {
  return Boolean(session.replay);
}

/**
 * How far the desk has played, in ms after 09:00: inside the playing minute, or at rest the last millisecond of the
 * newest minute (its end itself belongs to the minute after). A book is shown at this moment and no later one.
 */
export function replayMs(session: LiveMorningState): number {
  return session.replay ? session.replay.playedMs : session.cursor * CELL_MS - 1;
}

/**
 * The five-level area of one stock now. `book` is what the server sent for the newest minute (one stock's); it only
 * counts for its own stock. Without it, or inside a recording gap, the real best bid and ask of the last played trade.
 * The catalog's previous close of the stock bounds the recorded levels offered.
 */
export function shownBook(
  session: LiveMorningState | null,
  catalog: Pick<MorningCatalog, "booksAvailable"> & { symbols?: ReplayCatalog["symbols"] },
  book: MorningBookCell | undefined,
  code: string,
): DisplayedBook {
  const previousClose = catalog.symbols?.find((symbol) => symbol.code === code)?.previousClose;
  return displayBook({
    catalog,
    book: book?.code === code ? book : undefined,
    lastTrade: session ? lastTrade(session, code) : null,
    playedMs: session ? replayMs(session) : 0,
    ...(previousClose !== undefined ? { previousClose } : {}),
  });
}

/** The close of a stock's newest settled minute: while a minute replays, the one before it. */
function settledClose(session: LiveMorningState, code: string): number | undefined {
  const source = serverSession(session);
  const list = source.bars[code] ?? [];
  const last = list.at(-1);
  if (!session.replay || !last) return last?.c;
  // The server's newest bar is the playing minute's own: its close has not been played yet.
  return last.t >= (source.cursor - 1) * 60 ? list.at(-2)?.c : last.c;
}

/**
 * The price an order ticket starts from and values an order at: the last trade the replay has played, else the
 * newest settled minute's close, else the previous close. Never the playing minute's close before it is reached.
 */
export function referencePrice(session: LiveMorningState | null, code: string, previousClose?: number): number | null {
  if (!session) return null;
  return lastTrade(session, code)?.price ?? settledClose(session, code) ?? previousClose ?? null;
}

/** Trades of one stock, newest first, up to the point the replay has reached. */
export function recentTrades(session: LiveMorningState, code: string, limit: number, _catalog?: ReplayCatalog): RecentTrade[] {
  if (!(limit >= 1)) return [];
  const { tape, cell, count } = shownTrades(session, code);
  // One trade more than shown, so the oldest shown trade still compares with the one before it.
  const wanted = Math.floor(limit) + 1;
  const fromCell = cell.slice(Math.max(0, count - wanted), count);
  const rows = [...tape.slice(Math.max(0, tape.length - (wanted - fromCell.length))), ...fromCell];
  // Trades of the same moment are told apart by how many of them come later: those never change as the tape scrolls.
  const later = new Map<number, number>();
  const ids = rows.map(() => "");
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const ms = rows[i][0];
    const after = later.get(ms) ?? 0;
    ids[i] = `${ms}:${after}`;
    later.set(ms, after + 1);
  }
  const trades = rows.map((row, i): RecentTrade => {
    const before = i > 0 ? rows[i - 1][1] : row[1];
    return {
      ...liveTrade(row),
      id: ids[i],
      second: Math.floor(row[0] / 1000),
      move: row[1] > before ? "up" : row[1] < before ? "down" : "same",
    };
  });
  return trades.slice(-Math.floor(limit)).reverse();
}

/**
 * Whether a new session should play its newest minute: only when the same run moved forward one minute and that
 * minute's trades came with it.
 */
export function replayStep(
  previous: { id: string; cursor: number } | null,
  session: ReplayState | null,
): "play" | "keep" | "rest" {
  if (!previous || !session || previous.id !== session.id) return "rest";
  if (session.cursor === previous.cursor + 1) return playingCell(session) ? "play" : "rest";
  return session.cursor === previous.cursor ? "keep" : "rest";
}

/**
 * Where the replay stands: for which run and minute, how far through it, and when that was measured. While a minute
 * plays: when it started, the pace it started at (ms between advances) and `lagMs`, how much longer than that pace
 * minutes have been taking to arrive (the server's answer on the way).
 */
export type ReplayProgress = {
  id?: string;
  cursor?: number;
  fraction: number;
  at: number;
  startedAt?: number;
  intervalMs?: number;
  lagMs?: number;
};

/** The longest wait between minutes that still counts as the server's answer; beyond it the replay was paused. */
const LAG_LIMIT_MS = 1000;

/**
 * The progress for a new session: play its newest minute from the start, keep going, or rest on it. `intervalMs` is
 * the pace of the automatic replay; a minute that follows the last one at that pace measures how long minutes really
 * take to arrive, so the next one plays for exactly that long and the line does not stop to wait.
 */
export function startReplay(previous: ReplayProgress, session: ReplayState | null, now: number, intervalMs = 0): ReplayProgress {
  const step = replayStep(
    previous.id === undefined || previous.cursor === undefined ? null : { id: previous.id, cursor: previous.cursor },
    session,
  );
  const id = session?.id;
  const cursor = session?.cursor;
  if (step === "keep") return { ...previous, id, cursor };
  if (step === "rest") return { id, cursor, fraction: 1, at: now };
  // A minute after another at the same pace: later than the pace by the server's answer. A pause, a manual step
  // ahead of the pace or a change of speed measures nothing.
  const late =
    previous.startedAt !== undefined && previous.intervalMs === intervalMs ? now - previous.startedAt - intervalMs : undefined;
  const lagMs =
    late !== undefined && late >= 0 && late <= LAG_LIMIT_MS
      ? previous.lagMs === undefined
        ? late
        : (previous.lagMs + late) / 2
      : previous.lagMs;
  return { id, cursor, fraction: 0, at: now, startedAt: now, intervalMs, ...(lagMs !== undefined ? { lagMs } : {}) };
}

/** Moves the replay on by the time since it was last measured, at the current pace; it never goes back. */
export function advanceReplay(progress: ReplayProgress, now: number, intervalMs: number): ReplayProgress {
  const duration = intervalMs + (progress.lagMs ?? 0);
  const fraction = Math.min(1, progress.fraction + Math.max(0, now - progress.at) / duration);
  return { ...progress, fraction, at: now };
}

/**
 * The account while a newly revealed minute plays: `shown` is the session with the account as it was before the
 * minute, to be shown until the replay reaches `dueMs` (ms after 09:00).
 */
export type AccountHold = { shown: ReplayState; dueMs: number };

function sameAccount(a: ReplayState, b: ReplayState): boolean {
  return (
    a.cash === b.cash &&
    a.fills.length === b.fills.length &&
    JSON.stringify(a.orders) === JSON.stringify(b.orders) &&
    JSON.stringify(a.positions) === JSON.stringify(b.positions)
  );
}

/**
 * The new minute with the account as it was: the server's run, minute, revision, bars and trades, the earlier
 * orders, fills, holdings and cash. Those holdings are valued at the new minute's close, as the server does, so the
 * desk re-values them at each trade it plays.
 */
function heldSession(before: ReplayState, after: ReplayState): ReplayState {
  const moved = before.positions.reduce((sum, position) => {
    const was = before.bars[position.code]?.at(-1)?.c;
    const now = after.bars[position.code]?.at(-1)?.c;
    return was === undefined || now === undefined ? sum : sum + position.shares * (now - was);
  }, 0);
  return {
    ...after,
    orders: before.orders,
    fills: before.fills,
    positions: before.positions,
    cash: before.cash,
    equity: before.equity + moved,
  };
}

/**
 * When the minute's account changes belong on the desk: the moment of its last new fill; the minute's end when a
 * change has no trade's moment (a waiting order closed or gathering lots, a fill without ms). Always inside the minute.
 */
function accountDueMs(before: ReplayState, after: ReplayState): number {
  const end = after.cursor * CELL_MS;
  const known = new Set(before.fills.map((fill) => fill.id));
  const fresh = after.fills.filter((fill) => !known.has(fill.id));
  if (!fresh.length || fresh.some((fill) => fill.ms === undefined)) return end;
  const last = Math.max(...fresh.map((fill) => fill.ms ?? end));
  return Math.min(end, Math.max(end - CELL_MS, last));
}

/**
 * What to keep back when `after` arrives: only when it is the same run one minute on with that minute's trades (the
 * desk is about to play it) and the minute changed the account. An answer to the learner's own order, a loaded run
 * and a jump show at once.
 */
export function holdAccount(before: ReplayState | null, after: ReplayState | null): AccountHold | null {
  if (!before || !after || replayStep(before, after) !== "play" || sameAccount(before, after)) return null;
  return { shown: heldSession(before, after), dueMs: accountDueMs(before, after) };
}

/**
 * The session whose account the desk shows `fraction` of the way through its newest minute: the kept-back one until
 * the replay reaches the moment the account changed, the server's from then on and always at the minute's end.
 */
export function shownAccount(session: ReplayState, hold: AccountHold | null, fraction: number): ReplayState {
  if (!hold || fraction >= 1) return session;
  const playedMs = (session.cursor - 1) * CELL_MS + Math.max(0, fraction) * CELL_MS;
  return playedMs < hold.dueMs ? hold.shown : session;
}
