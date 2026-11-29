// 過前高 as the desk showed them live (2026-11-29, class 12/1). On 11/17 (1256) and 11/24 (1301) the plan's first
// stock never showed a 過前高 before 10:00, so students following the teacher's rule (前高確認 → 過前高, then buy) had
// nothing to do. These helpers count what a student really saw, minute by minute, so a lesson can open on a stock
// that gives the rule a chance, and the teacher can pick a day that has some. Pure: no I/O, no clock.
import type { Bar } from "../game/types.ts";
import { deriveSwingHighs } from "../market/swing-highs.ts";
import { breakoutsOf } from "../morning-alerts.ts";

/** The minutes a class watches before the desk's 10:00 stop. */
export const LIVE_MINUTES = 60;
/** The recommended 主角股's window: a 過前高 seen from 09:10 (students have pressed 播放 by then) to 09:45. */
export const FOCUS_FROM = 10 * 60;
export const FOCUS_UNTIL = 45 * 60;
/** The teacher card's 「09:30 前」 count. */
export const EARLY_BY = 30 * 60;

/**
 * When each 過前高 of one stock became visible on the desk (seconds after 09:00, earliest first), up to the 10:00
 * stop. At every minute m the desk knows only the minutes completed before it and the two newest 前高 confirmed by
 * then (deriveSwingHighs keeps only two), exactly as it draws them; a breakout drawn at minute t shows once that
 * minute has closed, at t + 60. Validated against the 11/17, 11/24 and 11/27 classes.
 */
export function liveBreakoutTimes(bars: readonly Bar[], maxCursor: number, minutes = LIVE_MINUTES): number[] {
  const all = bars.filter((bar) => Number.isFinite(bar.t)).sort((a, b) => a.t - b.t);
  const seen = new Set<number>();
  for (let minute = 1; minute <= minutes; minute += 1) {
    const cut = minute * 60;
    const shown = all.filter((bar) => bar.t + 60 <= cut);
    const highs = deriveSwingHighs(shown, cut, 0, maxCursor * 60).confirmed.filter((high) => high.confirmedAt <= cut);
    for (const breakout of breakoutsOf(shown, highs)) seen.add(breakout.t);
  }
  return [...seen].sort((a, b) => a - b).map((t) => t + 60);
}

/** One stock of a default list: its live 過前高 times and its place in the day's default order (0 = most traded). */
export type BreakoutEntry = { code: string; rank: number; times: readonly number[] };

/**
 * The 主角股 a lesson recommends among its default list: the stock whose first 過前高 from 09:10 on is seen earliest,
 * if that is by 09:45; else the one whose first 過前高 before 10:00 is earliest; else the most traded. Ties go to the
 * more traded stock. Null only for an empty list.
 */
export function recommendFocus(entries: readonly BreakoutEntry[]): string | null {
  const pick = (time: (entry: BreakoutEntry) => number | undefined): string | null => {
    let best: { code: string; rank: number; at: number } | null = null;
    for (const entry of entries) {
      const at = time(entry);
      if (at === undefined) continue;
      if (!best || at < best.at || (at === best.at && entry.rank < best.rank)) best = { code: entry.code, rank: entry.rank, at };
    }
    return best?.code ?? null;
  };
  return (
    pick((entry) => {
      const at = entry.times.find((time) => time >= FOCUS_FROM);
      return at !== undefined && at <= FOCUS_UNTIL ? at : undefined;
    }) ??
    pick((entry) => entry.times[0]) ??
    pick((entry) => entry.rank)
  );
}

/** What the teacher card says of one day: 「過前高 N/20 檔，最早 HH:MM，09:30 前 K 檔」. */
export type BreakoutSummary = { withBreakout: number; total: number; earliest: number | null; early: number };

export function breakoutSummary(stocks: readonly { times: readonly number[] }[]): BreakoutSummary {
  const firsts = stocks.flatMap((stock) => (stock.times.length ? [stock.times[0]] : []));
  return {
    withBreakout: firsts.length,
    total: stocks.length,
    earliest: firsts.length ? Math.min(...firsts) : null,
    early: firsts.filter((time) => time <= EARLY_BY).length,
  };
}

/** Seconds after 09:00 as the desk's clock: 960 → "09:16". */
export function clockText(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  return `${String(9 + Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

export function summaryText(summary: BreakoutSummary): string {
  if (!summary.withBreakout) return `過前高 0/${summary.total} 檔`;
  return `過前高 ${summary.withBreakout}/${summary.total} 檔，最早 ${clockText(summary.earliest!)}，09:30 前 ${summary.early} 檔`;
}
