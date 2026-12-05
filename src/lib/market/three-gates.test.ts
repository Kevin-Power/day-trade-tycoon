import test from "node:test";
import assert from "node:assert/strict";
import { chartZoomBand, JIANGBO_BAND } from "./chart-data.ts";
import { roundToTick } from "./ticks.ts";
import { dayHighLow, gateLevels, threeGates } from "./three-gates.ts";

test("threeGates puts the gates 1.382 ranges from the low and the high", () => {
  assert.deepEqual(threeGates(110, 100), { upper: roundToTick(113.82), middle: 105, lower: roundToTick(96.18) });
  assert.deepEqual(threeGates(110, 100), { upper: 114, middle: 105, lower: 96.2 });
});

test("flat day gives one price", () => {
  assert.deepEqual(threeGates(50, 50), { upper: 50, middle: 50, lower: 50 });
});

test("threeGates is null unless high and low are positive finite numbers and high >= low", () => {
  assert.equal(threeGates(0, 10), null);
  assert.equal(threeGates(NaN, 1), null);
  assert.equal(threeGates(9, 10), null);
  assert.equal(threeGates(10, 0), null);
  assert.equal(threeGates(Infinity, 1), null);
});

test("dayHighLow takes the highest h and lowest l, ignoring rows with h or l at or below 0", () => {
  const rows = [
    [0, 10, 12, 9, 11, 1, 10],
    [60, 11, 15, 10, 14, 1, 12],
    [120, 14, 99, 0, 14, 1, 12], // l = 0: ignored
    [180, 14, 0, 8, 14, 1, 12], // h = 0: ignored
    [240, 14, 13, 7, 13, 1, 12],
  ];
  assert.deepEqual(dayHighLow(rows), { high: 15, low: 7 });
  assert.equal(dayHighLow([]), null);
  assert.equal(dayHighLow([[0, 1, 0, 0, 1, 1, 1]]), null);
});

test("gateLevels drops a gate beyond the band when one is given, keeps all three without", () => {
  const gates = { upper: 115, middle: 100, lower: 85 };
  assert.deepEqual(gateLevels(gates, 100, 0.1), [{ price: 100, label: "中關", tone: "gate" }]);
  assert.deepEqual(gateLevels({ upper: 108, middle: 100, lower: 85 }, 100, 0.1).map((level) => level.label), ["上關", "中關"]);
  assert.deepEqual(gateLevels(gates, 100), [
    { price: 115, label: "上關", tone: "gate" },
    { price: 100, label: "中關", tone: "gate" },
    { price: 85, label: "下關", tone: "gate" },
  ]);
  assert.deepEqual(gateLevels(null, 100), []);
  assert.deepEqual(gateLevels(undefined, 100, 0.1), []);
});

test("chartZoomBand counts the gates", () => {
  // The desk's 放大 holds the revealed highs and lows (±1% here, so ±2%) and, since 2026-12-06, the gates too.
  assert.equal(chartZoomBand(100, [101, 99]), 0.02);
  assert.equal(chartZoomBand(100, [101, 99, 104.5]), 0.05);
  const gates = gateLevels({ upper: 104.5, middle: 100.5, lower: 96.5 }, 100, JIANGBO_BAND);
  assert.equal(chartZoomBand(100, [101, 99, ...gates.map((level) => level.price)]), 0.05);
});

test("fixed band drops a gate beyond ±10%", () => {
  assert.deepEqual(gateLevels({ upper: 111, middle: 100, lower: 89 }, 100, 0.1), [{ price: 100, label: "中關", tone: "gate" }]);
  // On the edge of the band a gate stays: 110 is the ±10% frame's top.
  assert.deepEqual(gateLevels({ upper: 110, middle: 100, lower: 90 }, 100, 0.1).map((level) => level.label), ["上關", "中關", "下關"]);
});

test("放大 leaves out a gate the day cannot reach, so it neither sits off the chart nor squeezes the zoom to ±10%", () => {
  // A wide day before (low 92, high 108: 上關 114, 下關 85.9): 放大 stops at ±10%, so those two could not be drawn,
  // and counting them would force every minute onto ±10%. Only 中關 is drawn and counted.
  const gates = threeGates(108, 92)!;
  assert.deepEqual(gates, { upper: 114, middle: 100, lower: 85.9 });
  const levels = gateLevels(gates, 100, JIANGBO_BAND);
  assert.deepEqual(levels.map((level) => level.label), ["中關"]);
  assert.equal(chartZoomBand(100, [101, 99, ...levels.map((level) => level.price)]), 0.02);
});
