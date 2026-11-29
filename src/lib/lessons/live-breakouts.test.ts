import assert from "node:assert/strict";
import test from "node:test";
import type { Bar } from "../game/types.ts";
import { deriveSwingHighs } from "../market/swing-highs.ts";
import { breakoutsOf } from "../morning-alerts.ts";
import {
  FOCUS_FROM,
  FOCUS_UNTIL,
  breakoutSummary,
  clockText,
  liveBreakoutTimes,
  recommendFocus,
  summaryText,
} from "./live-breakouts.ts";

// 2026-11-29 (class 12/1): 過前高 counted as the desk showed them live, and the 主角股 picked from them.

/** One bar a minute (open = high = low = close) at these prices, from 09:00. */
const bars = (prices: number[]): Bar[] => prices.map((price, minute) => ({ t: minute * 60, o: price, h: price, l: price, c: price, v: 1 }));
/** Flat until `at`, then a 前高 at `at` (two lower minutes each side) and a close above it four minutes later. */
const climb = (at: number, length = 90, price = 100): number[] =>
  Array.from({ length }, (_, minute) =>
    minute < at ? price : [price + 3, price + 2, price + 1, price + 2][minute - at] ?? price + 4,
  );

test("a 過前高 shows once the minute that closed above the confirmed 前高 has ended", () => {
  // 前高 at 09:12 (confirmed when 09:14 closes, at 09:15); 09:16 closes above it, seen at 09:17.
  assert.deepEqual(liveBreakoutTimes(bars(climb(12)), 90), [17 * 60]);
  assert.deepEqual(liveBreakoutTimes(bars(climb(2)), 90), [7 * 60]);
  // A flat morning, or one whose break comes after 10:00, has none before the desk's 10:00 stop.
  assert.deepEqual(liveBreakoutTimes(bars(Array(90).fill(100)), 90), []);
  assert.deepEqual(liveBreakoutTimes(bars(climb(58)), 90), []);
  assert.deepEqual(liveBreakoutTimes(bars(climb(58)), 90, 90), [63 * 60], "counted when the class goes on");
});

test("every 過前高 the desk drew at its minute counts, also over a 前高 it later dropped", () => {
  // 前高 101, 102, 103 at 09:02, 09:07, 09:12: 09:07 closes above the first (seen 09:08), 09:12 above the second
  // (seen 09:13). Looked at once at 10:00, the desk keeps only the two newest 前高 and would show the second alone.
  const prices = Array(90).fill(100);
  for (const [at, high] of [[2, 101], [7, 102], [12, 103]]) prices[at] = high;
  assert.deepEqual(liveBreakoutTimes(bars(prices), 90), [8 * 60, 13 * 60]);
  const atTen = bars(prices).filter((bar) => bar.t + 60 <= 3600);
  const highs = deriveSwingHighs(atTen, 3600, 0, 90 * 60).confirmed;
  assert.deepEqual(breakoutsOf(atTen, highs).map((breakout) => breakout.t + 60), [13 * 60]);
});

test("the recommended 主角股: the first 過前高 from 09:10 to 09:45, else any before 10:00, else the most traded", () => {
  assert.equal(FOCUS_FROM, 600);
  assert.equal(FOCUS_UNTIL, 2700);
  const entry = (code: string, rank: number, times: number[]) => ({ code, rank, times });
  // 1256 (lowest code, most traded) has none; 4545 shows one at 09:13; 2618 at 09:16; 9933 only at 09:05.
  assert.equal(
    recommendFocus([entry("1256", 0, []), entry("2618", 3, [960]), entry("4545", 5, [780]), entry("9933", 1, [300])]),
    "4545",
  );
  // A break before 09:10 is passed over for the stock's next one in the window.
  assert.equal(recommendFocus([entry("9933", 1, [300, 700]), entry("4545", 5, [780])]), "9933");
  // The same minute: the more traded stock.
  assert.equal(recommendFocus([entry("2618", 3, [960]), entry("9933", 2, [960])]), "9933");
  // Exactly on the window's edges counts.
  assert.equal(recommendFocus([entry("1101", 0, [3000]), entry("2002", 9, [FOCUS_UNTIL])]), "2002");
  assert.equal(recommendFocus([entry("1101", 0, [3000]), entry("2002", 9, [FOCUS_FROM])]), "2002");
  // Nothing in the window: the earliest before 10:00 (here 09:05 beats 09:50).
  assert.equal(recommendFocus([entry("1101", 0, [3000]), entry("2002", 9, [300])]), "2002");
  // No 過前高 at all: the most traded.
  assert.equal(recommendFocus([entry("1301", 4, []), entry("2330", 1, []), entry("1101", 2, [])]), "2330");
  assert.equal(recommendFocus([]), null);
});

test("the teacher card's line for a day", () => {
  const day = [{ times: [960, 1500] }, { times: [] }, { times: [900] }, { times: [2400] }];
  assert.deepEqual(breakoutSummary(day), { withBreakout: 3, total: 4, earliest: 900, early: 2 });
  assert.equal(summaryText(breakoutSummary(day)), "過前高 3/4 檔，最早 09:15，09:30 前 2 檔");
  assert.equal(summaryText(breakoutSummary([{ times: [] }, { times: [] }])), "過前高 0/2 檔");
  assert.equal(summaryText(breakoutSummary([{ times: [1800] }])), "過前高 1/1 檔，最早 09:30，09:30 前 1 檔", "09:30 itself counts");
  assert.equal(clockText(0), "09:00");
  assert.equal(clockText(960), "09:16");
  assert.equal(clockText(3600), "10:00");
  assert.equal(clockText(5399), "10:29");
});
