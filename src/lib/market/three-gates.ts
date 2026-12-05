// 三關價: three prices from the previous trading day's full-day high and low. Pure and browser-safe (the desk imports it).
import { roundToTick } from "./ticks.ts";

export type ThreeGates = { upper: number; middle: number; lower: number };

const GATE_RATIO = 1.382;

/** 上關 = low + range × 1.382, 中關 = midpoint, 下關 = high − range × 1.382, each to the tick; null for a bad high/low. */
export function threeGates(high: number, low: number): ThreeGates | null {
  if (!Number.isFinite(high) || !Number.isFinite(low) || high <= 0 || low <= 0 || high < low) return null;
  const range = high - low;
  return {
    upper: roundToTick(low + range * GATE_RATIO),
    middle: roundToTick((high + low) / 2),
    lower: roundToTick(high - range * GATE_RATIO),
  };
}

/** Highest h and lowest l of the rows [t, o, h, l, c, v, a]; rows whose h or l is not above 0 are ignored. */
export function dayHighLow(rows: readonly (readonly number[])[]): { high: number; low: number } | null {
  let high = -Infinity;
  let low = Infinity;
  for (const row of rows) {
    const h = row[2];
    const l = row[3];
    if (!(h > 0) || !(l > 0)) continue;
    if (h > high) high = h;
    if (l < low) low = l;
  }
  return high === -Infinity ? null : { high, low };
}

/**
 * The gates as chart levels. With a band a gate outside previous × (1 ± band) is dropped; without one all three stay.
 * The desk's 江波圖 passes ±10% on both 江波 (±10%) and 放大 (the day cannot reach a gate beyond it, and 放大 stops at
 * ±10%, so it would sit off the chart) and no band on K線, whose price range grows to hold all three. A gate at or
 * below 0 (a very wide range) is never drawn.
 */
export function gateLevels(
  gates: ThreeGates | null | undefined,
  previous: number,
  band?: number,
): { price: number; label: string; tone: "gate" }[] {
  if (!gates) return [];
  const all = [
    { price: gates.upper, label: "上關", tone: "gate" as const },
    { price: gates.middle, label: "中關", tone: "gate" as const },
    { price: gates.lower, label: "下關", tone: "gate" as const },
  ];
  return all.filter(
    (level) => level.price > 0 && (band === undefined || (level.price <= previous * (1 + band) && level.price >= previous * (1 - band))),
  );
}
