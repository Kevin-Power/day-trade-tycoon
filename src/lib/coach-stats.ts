// 石大哥's 講師平台 numbers (2026-11-29, the owner: 上課即時狀況, 全班成績與排行, 歷次上課報告, 看學生的復盤). Pure: rounds
// in, totals and names out. The server (coach-data.server.ts) picks the rounds: never a teacher's or the owner's,
// guests included. A round's day is the Taipei day it was started on, as in the class reports (artifacts/usage-*).
// Nothing here returns an id or an email: people are told apart by `person`, which never leaves the server.
import { PLAN_TEMPLATES } from "./plan-templates.ts";
import { planTemplateOf } from "./review-quick.ts";

export type CoachOrder = { id: string; auto: "takeProfit" | "stopLoss" | null; sellAll: boolean };
/** A fill; `id` is its order's id (an order may fill in parts). Fee and tax in 元, as the engine charged them. */
export type CoachFill = { id: string; code: string; side: "buy" | "sell"; shares: number; price: number; fee: number; tax: number };
/** The plan's 自動出場 (停利／停損 in ticks); null when the round had it off. */
export type CoachExitPlan = { takeProfitTicks: number; stopLossTicks: number };

/** One practice round (a `morning_sessions` row) as the coach pages need it. */
export type CoachRun = {
  /** The round's id: only to break ties in a stable way. */
  id: string;
  /** Who played it (the user id on the server); never sent to a page. */
  person: string;
  guest: boolean;
  /** An account's display name ('' for guests); cleaned by displayName before it is shown. */
  name: string;
  createdAt: number;
  updatedAt: number;
  /** The lesson day the round replays (YYYY-MM-DD), from its lesson id. */
  lessonDate: string | null;
  /** Minutes after 09:00 the replay has reached: 60 is the 10:00 stop, 90 the 10:30 end. */
  cursor: number;
  completed: boolean;
  abandoned: boolean;
  startingCash: number;
  equity: number;
  focusCode: string;
  entry: string;
  stop: string;
  /** Whether the round carries a written 復盤 (it may be loaded without its text). */
  reflected: boolean;
  reflection: string;
  orders: readonly CoachOrder[];
  fills: readonly CoachFill[];
  /** 部位風險 (2026-12-04): the plan's 自動出場 and the stocks still held at the round's last save. */
  exit: CoachExitPlan | null;
  open: readonly { code: string; shares: number }[];
};

/** 正在練習: a round saved in the last two minutes (the replay saves every few seconds while it plays). */
export const COACH_ACTIVE_MS = 2 * 60_000;
/** 播到 10:00. */
export const COACH_STOP_CURSOR = 60;
/** 歷次上課 lists the days at least this many people practised on, from the first class on. */
export const COACH_CLASS_MIN_PEOPLE = 10;
export const COACH_FIRST_CLASS = "2026-11-10";
export const COACH_TOP = 10;

const TAIPEI_MS = 8 * 60 * 60 * 1000;
export const DAY_MS = 24 * 60 * 60 * 1000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The Taipei day (YYYY-MM-DD) a time falls on. */
export function taipeiDate(ms: number): string {
  return new Date(ms + TAIPEI_MS).toISOString().slice(0, 10);
}

/** 00:00 Taipei of a day, or NaN for anything that is not a real date. */
export function taipeiDayStart(date: string): number {
  if (!DATE.test(date)) return NaN;
  const start = Date.parse(`${date}T00:00:00+08:00`);
  return Number.isFinite(start) && taipeiDate(start) === date ? start : NaN;
}

/** 石大哥's class is on Tuesday evenings. */
export function isClassDay(date: string): boolean {
  return DATE.test(date) && new Date(`${date}T00:00:00Z`).getUTCDay() === 2;
}

/** `fubon-20261127-am` → "2026-11-27" (the old lessons of October have no day here). */
export function coachLessonDate(lessonId: string): string | null {
  const match = /^fubon-(\d{4})(\d{2})(\d{2})-am$/.exec(lessonId);
  return match ? `${match[1]}-${match[2]}-${match[3]}` : null;
}

/** A round's result: equity minus starting cash, fees and tax already paid; an open position at its last price. */
export const pnlOf = (run: CoachRun): number => Math.round(run.equity - run.startingCash);
/** 寫完復盤: finished (not 重來一局) with something written. */
export const hasReview = (run: CoachRun): boolean => run.completed && !run.abandoned && run.reflected;
const finished = (run: CoachRun): boolean => run.completed && !run.abandoned;

function countPeople(runs: readonly CoachRun[], test: (run: CoachRun) => boolean): number {
  const people = new Set<string>();
  for (const run of runs) if (test(run)) people.add(run.person);
  return people.size;
}

const earlier = (a: CoachRun, b: CoachRun): number => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * Each person's best round of the day: unfinished rounds count at their equity now, 重來一局 (abandoned) rounds never.
 * Equal results go to the earlier round.
 */
export function bestRounds(runs: readonly CoachRun[]): Map<string, CoachRun> {
  const best = new Map<string, CoachRun>();
  for (const run of [...runs].sort(earlier)) {
    if (run.abandoned) continue;
    const held = best.get(run.person);
    if (!held || pnlOf(run) > pnlOf(held)) best.set(run.person, run);
  }
  return best;
}

/**
 * An account's name as the class may see it: never an e-mail (an address typed as a name keeps only what comes before
 * the @), no control characters, at most 20 characters; 「學員」 when nothing is left.
 */
export function displayName(raw: string | null | undefined): string {
  const printable = (char: string) => {
    const code = char.codePointAt(0) ?? 0;
    return code >= 32 && (code < 127 || code > 159);
  };
  let name = Array.from(raw ?? "")
    .filter(printable)
    .join("")
    .trim();
  const at = name.indexOf("@");
  if (at >= 0) name = name.slice(0, at).trim();
  const chars = Array.from(name);
  return chars.length ? chars.slice(0, 20).join("") : "學員";
}

export const guestName = (number: number): string => `訪客 ${number} 號`;

/**
 * Everyone's name for a day's rounds: an account by its display name, a guest as 「訪客 N 號」, numbered by their
 * first round that day (so a number never changes as more guests arrive).
 */
export function personNames(runs: readonly CoachRun[]): Map<string, string> {
  const names = new Map<string, string>();
  let guests = 0;
  for (const run of [...runs].sort(earlier)) {
    if (names.has(run.person)) continue;
    names.set(run.person, run.guest ? guestName(++guests) : displayName(run.name));
  }
  return names;
}

// ── 今晚上課 ────────────────────────────────────────────────────────────────────────────────────────────────────

export type CoachLiveCounts = {
  /** People with a round saved in the last two minutes. */
  active: number;
  /** People who started a round today. */
  people: number;
  rounds: number;
  played: number;
  ordered: number;
  filled: number;
  reached: number;
  reviewed: number;
  /** People whose best round today is up / down (as 全班成績 counts them). */
  up: number;
  down: number;
};

/** Today's counts: `runs` may hold rounds of other days saved in the last two minutes (they count as 正在練習 only). */
export function liveCounts(runs: readonly CoachRun[], today: string, now: number): CoachLiveCounts {
  const todays = runs.filter((run) => taipeiDate(run.createdAt) === today);
  const best = [...bestRounds(todays).values()];
  return {
    active: countPeople(runs, (run) => now - run.updatedAt <= COACH_ACTIVE_MS),
    people: countPeople(todays, () => true),
    rounds: todays.length,
    played: countPeople(todays, (run) => run.cursor > 0),
    ordered: countPeople(todays, (run) => run.orders.length > 0),
    filled: countPeople(todays, (run) => run.fills.length > 0),
    reached: countPeople(todays, (run) => run.cursor >= COACH_STOP_CURSOR),
    reviewed: countPeople(todays, hasReview),
    up: best.filter((run) => pnlOf(run) > 0).length,
    down: best.filter((run) => pnlOf(run) < 0).length,
  };
}

// ── 全班成績 ────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * The result bands, lowest first; 0 (打平, also no trade) sits in 「0～3 千」. Most rounds of a class land within a
 * few thousand either way (one 張 of a 50–200 元 stock), so the bands split finer near zero.
 */
export const PNL_BANDS: readonly { label: string; test: (pnl: number) => boolean }[] = [
  { label: "−5 萬以下", test: (pnl) => pnl <= -50_000 },
  { label: "−5 萬～−1 萬", test: (pnl) => pnl > -50_000 && pnl <= -10_000 },
  { label: "−1 萬～−3 千", test: (pnl) => pnl > -10_000 && pnl <= -3_000 },
  { label: "−3 千～0", test: (pnl) => pnl > -3_000 && pnl < 0 },
  { label: "0～3 千", test: (pnl) => pnl >= 0 && pnl < 3_000 },
  { label: "3 千～1 萬", test: (pnl) => pnl >= 3_000 && pnl < 10_000 },
  { label: "1 萬～5 萬", test: (pnl) => pnl >= 10_000 && pnl < 50_000 },
  { label: "5 萬以上", test: (pnl) => pnl >= 50_000 },
];

export type CoachExits = { takeProfit: number; stopLoss: number; sellAll: number };

/** Sells the classroom made, one per order that filled: 停利 and 停損 觸價單, and each stock of a 全部賣出. */
export function exitCounts(runs: readonly CoachRun[]): CoachExits {
  const exits = { takeProfit: 0, stopLoss: 0, sellAll: 0 };
  for (const run of runs) {
    if (run.abandoned) continue;
    const orders = new Map(run.orders.map((order) => [order.id, order]));
    const sold = new Set(run.fills.filter((fill) => fill.side === "sell").map((fill) => fill.id));
    for (const id of sold) {
      const order = orders.get(id);
      if (order?.sellAll) exits.sellAll += 1;
      else if (order?.auto === "takeProfit") exits.takeProfit += 1;
      else if (order?.auto === "stopLoss") exits.stopLoss += 1;
    }
  }
  return exits;
}

export type CoachTopLine = { rank: number; name: string; pnl: number; fills: number; reviewed: boolean };
export type CoachScores = {
  people: number;
  up: number;
  flat: number;
  down: number;
  bands: { label: string; count: number }[];
  exits: CoachExits;
  /** Of the rounds (not 重來一局) with a fill, how many traded the plan's 主角股. */
  focus: { traded: number; onFocus: number };
  top: CoachTopLine[];
};

/** One day's 全班成績 from that day's rounds. Ranks are shared on equal results (1, 2, 2, 4). */
export function dayScores(runs: readonly CoachRun[], names = personNames(runs), limit = COACH_TOP): CoachScores {
  const best = [...bestRounds(runs).values()];
  const results = best.map(pnlOf);
  const reviewed = new Set(runs.filter(hasReview).map((run) => run.person));
  const kept = runs.filter((run) => !run.abandoned);
  const traded = kept.filter((run) => run.fills.length > 0);
  const ordered = [...best].sort(
    (a, b) => pnlOf(b) - pnlOf(a) || (names.get(a.person) ?? "").localeCompare(names.get(b.person) ?? "", "zh-Hant") || earlier(a, b),
  );
  const top: CoachTopLine[] = [];
  for (const [index, run] of ordered.slice(0, limit).entries()) {
    const previous = top[index - 1];
    top.push({
      rank: previous && previous.pnl === pnlOf(run) ? previous.rank : index + 1,
      name: names.get(run.person) ?? "學員",
      pnl: pnlOf(run),
      fills: run.fills.length,
      reviewed: reviewed.has(run.person),
    });
  }
  return {
    people: best.length,
    up: results.filter((pnl) => pnl > 0).length,
    flat: results.filter((pnl) => pnl === 0).length,
    down: results.filter((pnl) => pnl < 0).length,
    bands: PNL_BANDS.map((band) => ({ label: band.label, count: results.filter(band.test).length })),
    exits: exitCounts(runs),
    focus: {
      traded: traded.length,
      onFocus: traded.filter((run) => run.focusCode !== "" && run.fills.some((fill) => fill.code === run.focusCode)).length,
    },
    top,
  };
}

// ── 學生復盤 ────────────────────────────────────────────────────────────────────────────────────────────────────

export type StockName = (lessonDate: string | null, code: string) => string;
const codeOnly: StockName = (_date, code) => code;

/** 「突破前高」 etc. for a plan started from a template and left as it was, else 「自己寫」. */
export function planTemplateTitle(entry: string): string {
  const id = planTemplateOf(entry);
  return PLAN_TEMPLATES.find((template) => template.id === id)?.title ?? "自己寫";
}

export type CoachReflection = {
  name: string;
  pnl: number;
  template: string;
  focusCode: string;
  focusName: string;
  entry: string;
  stop: string;
  text: string;
  /** When it was written (the round's last save). */
  at: number;
};

/** A day's written 復盤, newest first. Text goes out as plain text: the page never renders it as HTML. */
export function dayReflections(
  runs: readonly CoachRun[],
  names = personNames(runs),
  stockName: StockName = codeOnly,
): CoachReflection[] {
  return runs
    .filter((run) => hasReview(run) && run.reflection.trim() !== "")
    .sort((a, b) => b.updatedAt - a.updatedAt || earlier(b, a))
    .map((run) => ({
      name: names.get(run.person) ?? "學員",
      pnl: pnlOf(run),
      template: planTemplateTitle(run.entry),
      focusCode: run.focusCode,
      focusName: run.focusCode ? stockName(run.lessonDate, run.focusCode) : "",
      entry: run.entry.trim(),
      stop: run.stop.trim(),
      text: run.reflection.trim(),
      at: run.updatedAt,
    }));
}

// ── 歷次上課 ────────────────────────────────────────────────────────────────────────────────────────────────────

export type CoachPastDay = {
  date: string;
  classDay: boolean;
  people: number;
  rounds: number;
  /** People: 按播放 → 下單 → 成交 → 到 10:00 → 完成 (finished a round, not 重來一局). */
  funnel: { played: number; ordered: number; filled: number; reached: number; finished: number };
  /** The middle of everyone's best result; null with nobody. */
  medianPnl: number | null;
  /** Share of people (0..1) whose best result was up; null with nobody. */
  upShare: number | null;
  takeProfit: number;
  stopLoss: number;
  /** Written 復盤 (rounds), as many as 學生復盤 lists for the day. */
  reviews: number;
  /** The lesson days practised, most rounds first (at most two). */
  lessons: { date: string; rounds: number }[];
  /** The 主角股 most plans had. */
  focus: { code: string; name: string; rounds: number } | null;
};

export function median(values: readonly number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
}

function mostUsed<T extends string>(values: readonly T[]): { value: T; count: number }[] {
  const counts = new Map<T, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.entries()]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count || (a.value < b.value ? -1 : a.value > b.value ? 1 : 0));
}

/** One day's summary for 歷次上課, from that day's rounds. */
export function pastDaySummary(date: string, runs: readonly CoachRun[], stockName: StockName = codeOnly): CoachPastDay {
  const results = [...bestRounds(runs).values()].map(pnlOf);
  const exits = exitCounts(runs);
  const focus = mostUsed(runs.filter((run) => run.focusCode !== "").map((run) => run.focusCode))[0];
  const focusDate = focus ? (runs.find((run) => run.focusCode === focus.value)?.lessonDate ?? null) : null;
  return {
    date,
    classDay: isClassDay(date),
    people: countPeople(runs, () => true),
    rounds: runs.length,
    funnel: {
      played: countPeople(runs, (run) => run.cursor > 0),
      ordered: countPeople(runs, (run) => run.orders.length > 0),
      filled: countPeople(runs, (run) => run.fills.length > 0),
      reached: countPeople(runs, (run) => run.cursor >= COACH_STOP_CURSOR),
      finished: countPeople(runs, finished),
    },
    medianPnl: median(results),
    upShare: results.length ? results.filter((pnl) => pnl > 0).length / results.length : null,
    takeProfit: exits.takeProfit,
    stopLoss: exits.stopLoss,
    reviews: runs.filter(hasReview).length,
    lessons: mostUsed(runs.flatMap((run) => (run.lessonDate ? [run.lessonDate] : [])))
      .slice(0, 2)
      .map(({ value, count }) => ({ date: value, rounds: count })),
    focus: focus ? { code: focus.value, name: stockName(focusDate, focus.value), rounds: focus.count } : null,
  };
}

/** Rounds grouped by the Taipei day they were started on. */
export function roundsByDay(runs: readonly CoachRun[]): Map<string, CoachRun[]> {
  const days = new Map<string, CoachRun[]>();
  for (const run of runs) {
    const day = taipeiDate(run.createdAt);
    const list = days.get(day);
    if (list) list.push(run);
    else days.set(day, [run]);
  }
  return days;
}

/** 歷次上課: the days from the first class on that at least `minPeople` people practised on, newest first. */
export function classDays(
  runs: readonly CoachRun[],
  stockName: StockName = codeOnly,
  minPeople = COACH_CLASS_MIN_PEOPLE,
  from = COACH_FIRST_CLASS,
): CoachPastDay[] {
  return [...roundsByDay(runs).entries()]
    .filter(([date, list]) => date >= from && countPeople(list, () => true) >= minPeople)
    .sort((a, b) => (a[0] < b[0] ? 1 : -1))
    .map(([date, list]) => pastDaySummary(date, list, stockName));
}

/** The days anyone practised on since `since` (YYYY-MM-DD), newest first: the 全班成績 day picker. */
export function practiceDays(runs: readonly CoachRun[], since: string): string[] {
  return [...roundsByDay(runs).keys()].filter((date) => date >= since).sort((a, b) => (a < b ? 1 : -1));
}
