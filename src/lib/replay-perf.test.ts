import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createPerfMeter,
  gapBucket,
  hasPerf,
  meterFrame,
  meterPlaying,
  meterStep,
  meterVisible,
  PERF_COUNT_KEYS,
  perfPayload,
  takePerf,
} from "./replay-perf.ts";

test("frame gaps fall in four buckets from 250 ms; shorter gaps are only frames (2026-11-29)", () => {
  assert.equal(gapBucket(16.7), null);
  assert.equal(gapBucket(249.9), null);
  assert.equal(gapBucket(250), "gap250");
  assert.equal(gapBucket(999), "gap250");
  assert.equal(gapBucket(1_000), "gap1s");
  assert.equal(gapBucket(4_999), "gap1s");
  assert.equal(gapBucket(5_000), "gap5s");
  assert.equal(gapBucket(60_000), "gap60s");
  assert.equal(gapBucket(Number.NaN), null);
});

test("while 播放 is on and the page is on screen, frames and their gaps are counted, with play time", () => {
  const meter = createPerfMeter(true);
  meterFrame(meter, 0);
  assert.equal(meter.counts.frames, 0, "not playing yet");
  meterPlaying(meter, 1_000, true);
  for (const at of [1_000, 1_016, 1_033, 1_400, 3_400, 10_400, 10_416]) meterFrame(meter, at);
  const counts = takePerf(meter, 11_000);
  assert.equal(counts.frames, 7);
  assert.deepEqual([counts.gap250, counts.gap1s, counts.gap5s, counts.gap60s], [1, 1, 1, 0]);
  assert.deepEqual([counts.gap250Ms, counts.gap1sMs, counts.gap5sMs], [367, 2_000, 7_000]);
  assert.equal(counts.maxGap, 7_000);
  assert.equal(counts.playMs, 10_000);
  // A take starts the next slice: play time goes on from the take.
  meterPlaying(meter, 12_000, false);
  assert.equal(takePerf(meter, 13_000).playMs, 1_000);
});

test("a hidden stretch is counted as hidden, never as a frame gap, and its length when the page comes back", () => {
  const meter = createPerfMeter(true);
  meterVisible(meter, 0, false);
  meterVisible(meter, 5_000, true);
  assert.equal(meter.counts.hidden, 0, "nothing played yet: not counted");
  meterPlaying(meter, 10_000, true);
  meterFrame(meter, 10_000);
  meterFrame(meter, 10_016);
  meterVisible(meter, 11_000, false);
  meterFrame(meter, 20_000);
  const atHide = takePerf(meter, 11_000);
  assert.equal(atHide.hidden, 1);
  assert.equal(atHide.hiddenMs, 0, "still hidden: its length is not known yet");
  assert.equal(atHide.playMs, 1_000);
  meterVisible(meter, 41_000, true);
  meterFrame(meter, 41_016);
  meterFrame(meter, 41_033);
  const back = takePerf(meter, 42_000);
  assert.equal(back.hiddenMs, 30_000);
  assert.equal(back.gap60s + back.gap5s + back.gap1s + back.gap250, 0, "the hidden 30 s is not a gap");
  assert.equal(back.frames, 2);
  assert.equal(back.playMs, 1_000);
});

test("replay steps are counted with those the fallback timer took, and an empty take is not worth sending", () => {
  const meter = createPerfMeter(true);
  assert.equal(hasPerf(takePerf(meter, 0)), false);
  meterStep(meter, "frame");
  meterStep(meter, "frame");
  meterStep(meter, "timer");
  const counts = takePerf(meter, 100);
  assert.equal(counts.steps, 3);
  assert.equal(counts.timerSteps, 1);
  assert.equal(hasPerf(counts), true);
  assert.equal(meter.armed, true);
});

test("the payload carries the reason, its number, the pace, layout, path and every count as whole numbers", () => {
  const meter = createPerfMeter(true);
  meterPlaying(meter, 0.4, true);
  meterFrame(meter, 0.4);
  meterFrame(meter, 300.9);
  const payload = perfPayload(takePerf(meter, 1_000.6), { reason: "10:00", seq: 2, speed: 3, layout: "phone", path: "/morning" });
  assert.equal(payload.v, 1);
  assert.equal(payload.reason, "10:00");
  assert.equal(payload.gap250Ms, 301);
  for (const key of PERF_COUNT_KEYS) assert.ok(Number.isInteger(payload[key]), key);
  assert.ok(JSON.stringify(payload).length < 600);
});
