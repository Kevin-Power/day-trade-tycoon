// 「和上一局比」 (2026-12-22): what the learner did in their latest round against the round before, and one thing to
// try next. The teacher has had these notes in 講師平台 since 12/04; until now a student saw them only when the
// teacher pasted them into LINE. The same rules (coach-records.ts), said to the learner, from their own rounds only.
// It compares what they did, never the result: as with 我的紀律, 賺賠 is not a score. Pure; the server reads the
// rounds and sends the finished words, so a page needs none of this code.
import { moneyWords, riskFigures, roundRisk, RISK_WATCH_PCT, type CoachRiskFigures } from "./coach-records.ts";
import { hasReview, type CoachRun } from "./coach-stats.ts";
import { STOP_LOSS_TICK_CHOICES } from "./morning-exit.ts";

export type MyRoundRow = { label: string; before: string; last: string; better: boolean };
export type MyRounds = {
  /** The round this is about (the learner's own latest one that ended). */
  id: string;
  /** What went well, the comparison with the round before first; at most two. */
  good: string[];
  /** One thing only: what happened in this round, and what to try in the next. */
  next: { why: string; todo: string };
  /** The round before and this one side by side; empty without a round before. */
  rows: MyRoundRow[];
};

/** How many of the learner's latest rounds are looked at. */
export const MY_ROUNDS_READ = 8;
const GOOD_SHOWN = 2;

type Facts = CoachRiskFigures & { traded: boolean; openLots: number; offPlan: boolean; reviewed: boolean };

function factsOf(run: CoachRun): Facts {
  return {
    ...riskFigures([run], run.updatedAt),
    traded: run.fills.length > 0,
    openLots: roundRisk(run).openLots,
    offPlan: run.focusCode !== "" && run.fills.some((fill) => fill.code !== run.focusCode),
    reviewed: hasReview(run),
  };
}

const lotsText = (lots: number) => `${Number.isInteger(lots) ? lots : lots.toFixed(1)} 張`;
const exitsText = (facts: Facts) =>
  [
    ...(facts.takeProfit ? [`停利 ${facts.takeProfit} 次`] : []),
    ...(facts.stopLoss ? [`停損 ${facts.stopLoss} 次`] : []),
  ].join("、");

/** One 停損 costs too much of the cash: fewer 張 of the same stock, or a cheaper one when even 1 張 is too much. */
function sizeStep(facts: Facts): MyRounds["next"] | null {
  const { peak, stop, stopPct, stopTicks } = facts;
  if (!peak || stop === null || stopPct === null || stopPct < RISK_WATCH_PCT) return null;
  const fits = Math.ceil((RISK_WATCH_PCT * peak.lots) / stopPct) - 1;
  if (fits >= 1)
    return {
      why: `最多同時抱 ${lotsText(peak.lots)}，停損一次約賠 ${moneyWords(stop)}`,
      todo: `同一檔股票買 ${fits} 張以內，停損一次約賠 ${moneyWords((stop / peak.lots) * fits)}`,
    };
  const fewerTicks = stopTicks !== null && stopTicks > STOP_LOSS_TICK_CHOICES[0] ? `，或把停損從 ${stopTicks} 檔設少一點` : "";
  return {
    why:
      peak.lots <= 1
        ? `只買 1 張，停損一次就約賠 ${moneyWords(stop)}`
        : `最多同時抱 ${lotsText(peak.lots)}，停損一次約賠 ${moneyWords(stop)}`,
    todo: `選便宜一點的股票${fewerTicks}`,
  };
}

function nextStep(facts: Facts): MyRounds["next"] {
  const size = sizeStep(facts);
  if (size) return size;
  if (facts.openLots > 0) return { why: `結束時還抱著 ${lotsText(facts.openLots)}`, todo: "結束前按「全部賣出」，當沖不留倉" };
  if (facts.noExit) return { why: "沒開自動出場（停利停損）", todo: "把自動出場打開，先決定賠多少就走" };
  if (facts.offPlan) return { why: "買了計畫以外的股票", todo: "只下計畫寫的那一檔" };
  if (!facts.reviewed) return { why: "沒寫復盤", todo: "停下來後先點一句復盤，再重來" };
  if (!facts.traded) return { why: "沒有成交", todo: "進場前先說出你在等哪一個條件" };
  return { why: "部位、出場、復盤都做到了", todo: "用一樣的張數再做一次，變成習慣" };
}

const cameDown = (last: Facts, before: Facts) =>
  last.stop !== null && before.stop !== null && Math.abs(last.stop) <= Math.abs(before.stop) * 0.7;

function whatWentWell(last: Facts, before: Facts | null): string[] {
  const good: string[] = [];
  if (before) {
    if (cameDown(last, before))
      good.push(`停損一次會賠的錢，從上一局的 ${moneyWords(before.stop ?? 0)}降到 ${moneyWords(last.stop ?? 0)}`);
    if (before.openLots > 0 && last.traded && last.openLots === 0) good.push(`上一局結束時還抱著 ${lotsText(before.openLots)}，這局都賣掉了`);
    if (before.noExit > 0 && last.traded && !last.noExit) good.push("這局有開自動出場了");
    if (last.reviewed && !before.reviewed) good.push("這局有寫復盤，上一局沒有");
  }
  const sized = (last.stopPct ?? 0) >= RISK_WATCH_PCT;
  if (exitsText(last) && !sized) good.push(`${exitsText(last)}，照計畫出場`);
  if (last.level === "ok" && last.stop !== null) good.push(`部位控制得穩，停損一次約賠 ${moneyWords(last.stop)}`);
  if (last.reviewed && !last.traded) good.push("沒有成交，也寫了復盤");
  return good.slice(0, GOOD_SHOWN);
}

function rowsOf(last: Facts, before: Facts): MyRoundRow[] {
  const stop = (facts: Facts) => (facts.stop !== null ? moneyWords(facts.stop) : facts.traded ? "沒開自動出場" : "沒有成交");
  return [
    { label: "停損一次約賠", before: stop(before), last: stop(last), better: cameDown(last, before) || (before.noExit > 0 && last.stop !== null) },
    { label: "照計畫出場", before: exitsText(before) || "0 次", last: exitsText(last) || "0 次", better: false },
    {
      label: "結束時庫存",
      before: lotsText(before.openLots),
      last: lotsText(last.openLots),
      better: last.traded && last.openLots < before.openLots,
    },
    { label: "復盤", before: before.reviewed ? "有寫" : "沒寫", last: last.reviewed ? "有寫" : "沒寫", better: last.reviewed && !before.reviewed },
  ];
}

/**
 * The learner's latest ended round against the one before it, from their own rounds, newest first. A round given up
 * before anything happened in it does not count; the round before is the last one with a trade. Null when no round
 * has ended yet.
 */
export function myRounds(runs: readonly CoachRun[]): MyRounds | null {
  const ended = runs.filter((run) => run.completed && (run.fills.length > 0 || hasReview(run)));
  const latest = ended[0];
  if (!latest) return null;
  const earlier = ended.slice(1).find((run) => run.fills.length > 0);
  const last = factsOf(latest);
  const before = earlier ? factsOf(earlier) : null;
  return {
    id: latest.id,
    good: whatWentWell(last, before),
    next: nextStep(last),
    rows: before ? rowsOf(last, before) : [],
  };
}
