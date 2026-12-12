// 石大哥's 講師平台: 部位風險 and 出席紀錄 (2026-12-04, the owner: 「出席紀錄和部位風險分析也做進講師平台」, and why:
// 「這平台就是不斷讓學生越來越厲害，透過我們抓到他步驟，讓他知道我們一直在幫助他們」). Pure, like coach-stats.ts:
// rounds in, totals, names and notes out; `person` never leaves the server. Guests cannot be followed from one week
// to the next (a new 「訪客 N 號」 each time, deleted after 30 days), so 出席紀錄 lists accounts only.
import { exitMoney, STOP_LOSS_TICK_CHOICES } from "./morning-exit.ts";
import { LOT_SHARES } from "./market/ticks.ts";
import {
  bestRounds,
  displayName,
  exitCounts,
  hasReview,
  median,
  personNames,
  pnlOf,
  roundsByDay,
  COACH_ACTIVE_MS,
  type CoachExits,
  type CoachRun,
  type StockName,
} from "./coach-stats.ts";

/** A lesson day's 參考價 (yesterday's close) of a stock, for the day's 漲停／跌停; undefined when unknown. */
export type CoachReference = (lessonDate: string | null, code: string) => number | undefined;
const noReference: CoachReference = () => undefined;
const codeOnly: StockName = (_date, code) => code;

/** 一次停損 (or the worst sale) at least this share of the starting cash is 「很大」; at least WATCH is 「偏大」. */
export const RISK_HIGH_PCT = 1;
export const RISK_WATCH_PCT = 0.3;
const DEFAULT_CASH = 10_000_000;

// ── One round ───────────────────────────────────────────────────────────────────────────────────────────────────

/** The biggest holding of a round: its stock, 張, average price (fees aside) and what it cost. */
export type CoachPeak = { code: string; lots: number; price: number; value: number };

export type CoachRoundRisk = {
  peak: CoachPeak | null;
  /** The biggest single buy order, in 張. */
  maxOrderLots: number;
  /** What the plan's 停損 / 停利 would make on the peak holding (fees and tax in); null without 自動出場. */
  stop: number | null;
  take: number | null;
  stopTicks: number | null;
  /** Each sell order's result, fees and tax in: the worst and the best, and how many. */
  worst: number | null;
  best: number | null;
  sells: number;
  exits: CoachExits;
  /** Fees and tax paid in the round. */
  costs: number;
  /** 張 still held at the round's last save. */
  openLots: number;
  /** Bought with 自動出場 off. */
  noExit: boolean;
};

/** A round's exposure, from its fills in order (the engine's average-cost bookkeeping, buy fees carried). */
export function roundRisk(run: CoachRun, reference: CoachReference = noReference): CoachRoundRisk {
  const held = new Map<string, { shares: number; amount: number; fees: number }>();
  const sold = new Map<string, number>();
  const bought = new Map<string, number>();
  let peak: CoachPeak | null = null;
  let costs = 0;
  for (const fill of run.fills) {
    if (!(fill.shares > 0) || !(fill.price > 0)) continue;
    costs += fill.fee + fill.tax;
    const holding = held.get(fill.code) ?? { shares: 0, amount: 0, fees: 0 };
    held.set(fill.code, holding);
    if (fill.side === "buy") {
      bought.set(fill.id, (bought.get(fill.id) ?? 0) + fill.shares);
      holding.shares += fill.shares;
      holding.amount += fill.price * fill.shares;
      holding.fees += fill.fee;
      if (!peak || holding.amount > peak.value)
        peak = {
          code: fill.code,
          lots: holding.shares / LOT_SHARES,
          price: holding.amount / holding.shares,
          value: Math.round(holding.amount),
        };
      continue;
    }
    const part = Math.min(fill.shares, holding.shares);
    if (part <= 0) continue;
    const share = part / holding.shares;
    const kept = part / fill.shares;
    const result = fill.price * part - (fill.fee + fill.tax) * kept - (holding.amount + holding.fees) * share;
    sold.set(fill.id, (sold.get(fill.id) ?? 0) + result);
    holding.amount -= holding.amount * share;
    holding.fees -= holding.fees * share;
    holding.shares -= part;
  }
  const money =
    peak && run.exit
      ? exitMoney({
          price: peak.price,
          lots: peak.lots,
          previousClose: reference(run.lessonDate, peak.code) ?? peak.price,
          exit: run.exit,
        })
      : null;
  const results = [...sold.values()].map((value) => Math.round(value));
  return {
    peak,
    maxOrderLots: Math.max(0, ...[...bought.values()].map((shares) => shares / LOT_SHARES)),
    stop: money?.stopLoss?.money ?? null,
    take: money?.takeProfit?.money ?? null,
    stopTicks: money?.stopLoss?.ticks ?? null,
    worst: results.length ? Math.min(...results) : null,
    best: results.length ? Math.max(...results) : null,
    sells: results.length,
    exits: exitCounts([{ ...run, abandoned: false }]),
    costs: Math.round(costs),
    openLots: run.open.reduce((sum, position) => sum + position.shares, 0) / LOT_SHARES,
    noExit: peak !== null && run.exit === null,
  };
}

// ── One person, one day ─────────────────────────────────────────────────────────────────────────────────────────

export type CoachRiskLevel = "high" | "watch" | "ok" | "none";

export type CoachRiskFigures = {
  rounds: number;
  /** The day's best result (as 全班成績 ranks it); null with only 重來一局 rounds. */
  pnl: number | null;
  peak: (CoachPeak & { name: string }) | null;
  maxOrderLots: number;
  stop: number | null;
  take: number | null;
  stopTicks: number | null;
  /** 一次停損 as % of the starting cash. */
  stopPct: number | null;
  /** How many 停利 make up for one 停損 (at least 1); null without both. */
  cover: number | null;
  worst: number | null;
  /** The worst sale's loss as % of the starting cash (0 without a losing sale). */
  worstPct: number;
  best: number | null;
  takeProfit: number;
  stopLoss: number;
  sellAll: number;
  costs: number;
  /** Rounds no longer being played that were left holding stock. */
  leftHolding: number;
  /** Rounds bought with 自動出場 off. */
  noExit: number;
  level: CoachRiskLevel;
};

export type CoachRiskLine = CoachRiskFigures & { name: string; guest: boolean };

/** One person's day (all their rounds, 重來一局 too: what they did still counts here). */
export function riskFigures(
  runs: readonly CoachRun[],
  now: number,
  stockName: StockName = codeOnly,
  reference: CoachReference = noReference,
): CoachRiskFigures {
  const risks = runs.map((run) => roundRisk(run, reference));
  let top = -1;
  for (const [index, risk] of risks.entries())
    if (risk.peak && (top < 0 || risk.peak.value > (risks[top].peak?.value ?? 0))) top = index;
  const main = top >= 0 ? risks[top] : null;
  const cash = runs.find((run) => run.startingCash > 0)?.startingCash ?? DEFAULT_CASH;
  const best = [...bestRounds(runs).values()][0];
  const worsts = risks.flatMap((risk) => (risk.worst === null ? [] : [risk.worst]));
  const bests = risks.flatMap((risk) => (risk.best === null ? [] : [risk.best]));
  const worst = worsts.length ? Math.min(...worsts) : null;
  const noExit = risks.filter((risk) => risk.noExit).length;
  const stop = main?.stop ?? null;
  const take = main?.take ?? null;
  const stopPct = stop === null ? null : (Math.abs(Math.min(0, stop)) / cash) * 100;
  const worstPct = worst === null ? 0 : (Math.abs(Math.min(0, worst)) / cash) * 100;
  const pct = Math.max(stopPct ?? 0, worstPct);
  const level: CoachRiskLevel = !main
    ? "none"
    : pct >= RISK_HIGH_PCT
      ? "high"
      : pct >= RISK_WATCH_PCT || noExit > 0
        ? "watch"
        : "ok";
  const sum = (pick: (risk: CoachRoundRisk) => number) => risks.reduce((total, risk) => total + pick(risk), 0);
  const topRun = top >= 0 ? runs[top] : null;
  return {
    rounds: runs.length,
    pnl: best ? pnlOf(best) : null,
    peak: main?.peak && topRun ? { ...main.peak, name: stockName(topRun.lessonDate, main.peak.code) } : null,
    maxOrderLots: Math.max(0, ...risks.map((risk) => risk.maxOrderLots)),
    stop,
    take,
    stopTicks: main?.stopTicks ?? null,
    stopPct,
    cover: stop !== null && take !== null && take > 0 && stop < 0 ? Math.max(1, Math.round(-stop / take)) : null,
    worst,
    worstPct,
    best: bests.length ? Math.max(...bests) : null,
    takeProfit: sum((risk) => risk.exits.takeProfit),
    stopLoss: sum((risk) => risk.exits.stopLoss),
    sellAll: sum((risk) => risk.exits.sellAll),
    costs: sum((risk) => risk.costs),
    leftHolding: runs.filter((run, index) => risks[index].openLots > 0 && now - run.updatedAt > COACH_ACTIVE_MS).length,
    noExit,
    level,
  };
}

// ── 部位風險 of a day ───────────────────────────────────────────────────────────────────────────────────────────

/** Buy orders by size. */
export const ORDER_SIZES: readonly { label: string; test: (lots: number) => boolean }[] = [
  { label: "1 張", test: (lots) => lots <= 1 },
  { label: "2～5 張", test: (lots) => lots > 1 && lots <= 5 },
  { label: "6～20 張", test: (lots) => lots > 5 && lots <= 20 },
  { label: "21 張以上", test: (lots) => lots > 20 },
];

export type CoachRiskSummary = {
  people: number;
  /** People with a fill. */
  traded: number;
  levels: { high: number; watch: number; ok: number };
  orderSizes: { label: string; count: number }[];
  /** Fees and tax of a round with a fill: the middle one. */
  medianCosts: number | null;
  /** Rounds left holding stock. */
  leftHolding: number;
  exits: CoachExits;
  /** 要停利幾次才補得回一次停損: the middle of the people's. */
  medianCover: number | null;
};

export type CoachRisk = { summary: CoachRiskSummary; lines: CoachRiskLine[] };

const LEVEL_ORDER: Record<CoachRiskLevel, number> = { high: 0, watch: 1, ok: 2, none: 3 };

/** A day's 部位風險: everyone (guests too), the biggest risk first. */
export function dayRisk(
  runs: readonly CoachRun[],
  now: number,
  stockName: StockName = codeOnly,
  reference: CoachReference = noReference,
  names = personNames(runs),
): CoachRisk {
  const byPerson = new Map<string, CoachRun[]>();
  for (const run of runs) byPerson.set(run.person, [...(byPerson.get(run.person) ?? []), run]);
  const lines = [...byPerson.entries()]
    .map(([person, list]): CoachRiskLine => ({
      name: names.get(person) ?? "學員",
      guest: list[0].guest,
      ...riskFigures(list, now, stockName, reference),
    }))
    .sort(
      (a, b) =>
        LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] ||
        Math.abs(b.stop ?? 0) - Math.abs(a.stop ?? 0) ||
        (b.peak?.value ?? 0) - (a.peak?.value ?? 0) ||
        a.name.localeCompare(b.name, "zh-Hant"),
    );
  const buys = new Map<string, number>();
  for (const run of runs)
    for (const fill of run.fills)
      if (fill.side === "buy" && fill.shares > 0) buys.set(`${run.id}\n${fill.id}`, (buys.get(`${run.id}\n${fill.id}`) ?? 0) + fill.shares);
  const orderLots = [...buys.values()].map((shares) => shares / LOT_SHARES);
  const traded = runs.filter((run) => run.fills.length > 0);
  const covers = lines.flatMap((line) => (line.cover === null ? [] : [line.cover]));
  const exits = lines.reduce(
    (total, line) => ({
      takeProfit: total.takeProfit + line.takeProfit,
      stopLoss: total.stopLoss + line.stopLoss,
      sellAll: total.sellAll + line.sellAll,
    }),
    { takeProfit: 0, stopLoss: 0, sellAll: 0 },
  );
  return {
    summary: {
      people: lines.length,
      traded: lines.filter((line) => line.level !== "none").length,
      levels: {
        high: lines.filter((line) => line.level === "high").length,
        watch: lines.filter((line) => line.level === "watch").length,
        ok: lines.filter((line) => line.level === "ok").length,
      },
      orderSizes: ORDER_SIZES.map((size) => ({ label: size.label, count: orderLots.filter(size.test).length })),
      medianCosts: median(traded.map((run) => roundRisk(run).costs)),
      leftHolding: lines.reduce((total, line) => total + line.leftHolding, 0),
      exits,
      medianCover: median(covers),
    },
    lines,
  };
}

// ── 出席紀錄 ────────────────────────────────────────────────────────────────────────────────────────────────────

/** A class day: everyone who practised (guests too, from 歷次上課), and how many of them had accounts. */
export type CoachClassCount = { date: string; people: number; accounts: number; guests: number };

export type CoachStudentDay = CoachRiskFigures & { date: string; classDay: boolean; reviewed: boolean };

/** Something the teacher noticed: 做得好 (good) or 要注意 (watch). */
export type CoachNote = { tone: "good" | "watch"; text: string };

export type CoachStudent = {
  name: string;
  first: string;
  last: string;
  /** Class days practised on, and the ones since their first day they missed (today never counts as missed). */
  attended: string[];
  missed: string[];
  /** Other days practised on. */
  practice: string[];
  /** Class days attended with a written 復盤. */
  reviewedClasses: number;
  /** Their days, newest first (at most STUDENT_DAYS). */
  days: CoachStudentDay[];
  notes: CoachNote[];
  /** The notes as a message the teacher can paste into LINE. */
  message: string;
};

export const STUDENT_DAYS = 12;

/** 「12/1」. */
export function shortDate(date: string): string {
  const [, month, day] = date.split("-");
  return `${Number(month)}/${Number(day)}`;
}

/** 「12.6 萬元」 from 10,000 up, else 「5,525 元」; no sign. */
export function moneyWords(value: number): string {
  const abs = Math.abs(Math.round(value));
  if (abs >= 10_000) return `${(abs / 10_000).toFixed(1).replace(/\.0$/, "")} 萬元`;
  return `${abs.toLocaleString("zh-TW")} 元`;
}

const lotsText = (lots: number) => `${Number.isInteger(lots) ? lots : lots.toFixed(1)} 張`;
const stockText = (peak: { code: string; name: string }) => (peak.name && peak.name !== peak.code ? `${peak.code} ${peak.name}` : peak.code);

/**
 * What the teacher can tell a student, from their record (newest day first): what went well first, then what to
 * watch. Plain sentences, numbers from the rounds; nothing is said about a day with no trade.
 */
export function studentNotes(student: Omit<CoachStudent, "notes" | "message">): CoachNote[] {
  const notes: CoachNote[] = [];
  const { attended, missed, practice, days } = student;
  if (attended.length && !missed.length)
    notes.push({ tone: "good", text: attended.length === 1 ? `${shortDate(attended[0])} 有來上課` : `${attended.length} 堂課都有來` });
  else if (missed.length)
    notes.push({
      tone: "watch",
      text: `來了 ${attended.length} 堂課，${missed.map(shortDate).join("、")} 沒來`,
    });
  if (practice.length)
    notes.push({ tone: "good", text: `另外自己回來練了 ${practice.length} 天（最近一次 ${shortDate(practice[practice.length - 1])}）` });

  const traded = days.filter((day) => day.peak);
  const [latest, before] = traded;
  if (latest?.peak) {
    const when = shortDate(latest.date);
    // Down: against their riskiest earlier day (a calm practice day between must not hide it). Up: against the day
    // before, when it is a jump to something that is no longer 穩.
    const earlier = traded.slice(1).filter((day) => day.stop !== null);
    const riskiest = earlier.reduce<CoachStudentDay | null>((top, day) => (!top || Math.abs(day.stop ?? 0) > Math.abs(top.stop ?? 0) ? day : top), null);
    const now = Math.abs(latest.stop ?? 0);
    const down = latest.stop !== null && riskiest?.stop != null && now <= Math.abs(riskiest.stop) * 0.7;
    // Coming down from their riskiest day wins over a jump from the day before.
    const grew = !down && latest.stop !== null && before?.stop != null && now >= Math.abs(before.stop) * 1.5 && latest.level !== "ok";
    if (down && riskiest?.stop != null)
      notes.push({
        tone: "good",
        text: `停損一次會賠的錢，從 ${shortDate(riskiest.date)} 的 ${moneyWords(riskiest.stop)} 降到 ${when} 的 ${moneyWords(now)}`,
      });
    // A 很大 or 偏大 day says the jump in its own sentence (one number, said once); otherwise it stands alone.
    const sized = latest.stop !== null && (latest.level === "high" || (latest.level === "watch" && (latest.stopPct ?? 0) >= RISK_WATCH_PCT));
    const was = grew && before?.stop != null ? `，${shortDate(before.date)} 是 ${moneyWords(before.stop)}` : "";
    if (grew && !sized && before?.stop != null)
      notes.push({
        tone: "watch",
        text: `停損一次會賠的錢，從 ${shortDate(before.date)} 的 ${moneyWords(before.stop)} 變成 ${when} 的 ${moneyWords(now)}，部位變大了`,
      });
    if (latest.level === "high" && latest.stop !== null)
      notes.push({
        tone: "watch",
        text:
          `${when} 最多同時抱 ${lotsText(latest.peak.lots)} ${stockText(latest.peak)}，停損一次約賠 ${moneyWords(latest.stop)}` +
          `（本金的 ${(latest.stopPct ?? 0).toFixed(1)}%${was}）` +
          (latest.cover ? `，要停利約 ${latest.cover} 次才補得回來` : ""),
      });
    else if (sized && latest.stop !== null) {
      // 2026-12-10 (the 12/8 class): 1 張 of a 1,060 元 stock at 停損 10 檔 is 偏大 by itself, so 「張數可以再少一點」
      // cannot help. When even 1 張 is 偏大, say a cheaper stock, or fewer 停損 檔 unless already at the fewest.
      const pct = `（本金的 ${(latest.stopPct ?? 0).toFixed(1)}%${was}）`;
      const lots = latest.peak.lots;
      const ticks = latest.stopTicks;
      const fewerTicks =
        ticks === null ? "，或把停損檔數設少一點" : ticks > STOP_LOSS_TICK_CHOICES[0] ? `，或把停損從 ${ticks} 檔設少一點` : "";
      const instead = `可以選便宜一點的股票${fewerTicks}`;
      const text =
        lots <= 1
          ? `${when} 只買 1 張 ${stockText(latest.peak)}，停損一次就約賠 ${moneyWords(latest.stop)}${pct}，${instead}`
          : (latest.stopPct ?? 0) / lots >= RISK_WATCH_PCT
            ? `${when} 停損一次約賠 ${moneyWords(latest.stop)}${pct}，只買 1 張也約賠 ${moneyWords(latest.stop / lots)}，${instead}`
            : `${when} 停損一次約賠 ${moneyWords(latest.stop)}${pct}，張數可以再少一點`;
      notes.push({ tone: "watch", text });
    }
    else if (latest.stop !== null && latest.level === "ok")
      notes.push({
        tone: "good",
        text: `${when} 每次買 ${lotsText(latest.maxOrderLots)}以內，停損一次約賠 ${moneyWords(latest.stop)}，部位控制得穩`,
      });
    if (latest.noExit) notes.push({ tone: "watch", text: `${when} 有 ${latest.noExit} 局沒開自動出場（停利停損）` });
    if (latest.worst !== null && latest.worstPct >= RISK_HIGH_PCT)
      notes.push({ tone: "watch", text: `${when} 最大一筆虧損 ${moneyWords(latest.worst)}` });
    if (latest.takeProfit + latest.stopLoss > 0 && latest.level !== "high")
      notes.push({
        tone: "good",
        text: `${when} 停利出場 ${latest.takeProfit} 次、停損出場 ${latest.stopLoss} 次，都照計畫出場`,
      });
    if (latest.leftHolding) notes.push({ tone: "watch", text: `${when} 有 ${latest.leftHolding} 局練習結束時還抱著股票沒賣` });
  }
  const newest = days[0];
  if (attended.length >= 2 && student.reviewedClasses === attended.length) notes.push({ tone: "good", text: "每堂課都有寫復盤" });
  else if (newest?.reviewed) notes.push({ tone: "good", text: `${shortDate(newest.date)} 有寫復盤` });
  else if (newest?.peak) notes.push({ tone: "watch", text: `${shortDate(newest.date)} 沒寫復盤` });
  return [...notes.filter((note) => note.tone === "good"), ...notes.filter((note) => note.tone === "watch")];
}

export function studentMessage(name: string, notes: readonly CoachNote[]): string {
  if (!notes.length) return "";
  return [`${name}，這是你最近的練習紀錄：`, ...notes.map((note) => `・${note.text}`)].join("\n");
}

/**
 * 出席紀錄 from accounts' rounds (no guests) and the class days 歷次上課 lists (with everyone counted, guests too).
 * Students who came to the most classes first.
 */
export function attendance(
  accountRuns: readonly CoachRun[],
  classes: readonly { date: string; people: number }[],
  today: string,
  now: number,
  stockName: StockName = codeOnly,
  reference: CoachReference = noReference,
): { classes: CoachClassCount[]; students: CoachStudent[] } {
  const classDates = new Set(classes.map((day) => day.date));
  const byPerson = new Map<string, CoachRun[]>();
  for (const run of accountRuns) if (!run.guest) byPerson.set(run.person, [...(byPerson.get(run.person) ?? []), run]);
  const present = new Map<string, Set<string>>();
  const students: CoachStudent[] = [];
  for (const [person, runs] of byPerson) {
    const latestRun = runs.reduce((a, b) => (b.createdAt > a.createdAt ? b : a));
    const name = displayName(latestRun.name);
    const days = [...roundsByDay(runs).entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1));
    const dates = days.map(([date]) => date);
    for (const date of dates) if (classDates.has(date)) present.set(date, (present.get(date) ?? new Set()).add(person));
    const attended = dates.filter((date) => classDates.has(date));
    const first = dates[0];
    const missed = [...classDates].filter((date) => date >= first && date < today && !attended.includes(date)).sort();
    const lines: CoachStudentDay[] = days
      .slice()
      .reverse()
      .slice(0, STUDENT_DAYS)
      .map(([date, list]) => ({
        date,
        classDay: classDates.has(date),
        reviewed: list.some(hasReview),
        ...riskFigures(list, now, stockName, reference),
      }));
    const reviewedClasses = attended.filter((date) => (days.find(([day]) => day === date)?.[1] ?? []).some(hasReview)).length;
    const record = {
      name,
      first,
      last: dates[dates.length - 1],
      attended,
      missed,
      practice: dates.filter((date) => !classDates.has(date)),
      reviewedClasses,
      days: lines,
    };
    const notes = studentNotes(record);
    students.push({ ...record, notes, message: studentMessage(name, notes) });
  }
  students.sort(
    (a, b) =>
      b.attended.length - a.attended.length ||
      (a.last < b.last ? 1 : a.last > b.last ? -1 : 0) ||
      a.name.localeCompare(b.name, "zh-Hant"),
  );
  return {
    classes: [...classes]
      .sort((a, b) => (a.date < b.date ? 1 : -1))
      .map((day) => {
        const accounts = present.get(day.date)?.size ?? 0;
        return { date: day.date, people: Math.max(day.people, accounts), accounts, guests: Math.max(0, day.people - accounts) };
      }),
    students,
  };
}
