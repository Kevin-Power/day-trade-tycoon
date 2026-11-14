import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ADVANCE_FLOOR_MS,
  DEFAULT_REPLAY_SPEED,
  REPLAY_DELAY,
  REPLAY_SPEEDS,
  advanceWait,
  repacedArrival,
  replayFrameMs,
} from "./replay-speed.ts";

test("the desk opens at 3x, two seconds a market minute; 1x is six, 6x is the server's floor", () => {
  assert.equal(DEFAULT_REPLAY_SPEED, 3);
  assert.deepEqual(REPLAY_SPEEDS.map((speed) => REPLAY_DELAY[speed]), [6000, 2000, 1000]);
  assert.equal(REPLAY_DELAY[6], ADVANCE_FLOOR_MS);
});

test("at 1x and 3x the desk updates once a market second; 6x is held to about thirty updates a second", () => {
  const marketSecondsPerUpdate = (speed: 1 | 3 | 6) => replayFrameMs(REPLAY_DELAY[speed]) / (REPLAY_DELAY[speed] / 60);
  assert.equal(replayFrameMs(REPLAY_DELAY[1]), 100);
  assert.ok(Math.abs(marketSecondsPerUpdate(1) - 1) < 1e-9);
  assert.ok(Math.abs(marketSecondsPerUpdate(3) - 1) < 1e-9);
  assert.ok(marketSecondsPerUpdate(6) <= 2);
  assert.equal(replayFrameMs(REPLAY_DELAY[6]), 33);
  // A slower pace never updates less than ten times a second.
  assert.equal(replayFrameMs(60_000), 100);
});

test("the next minute is due one pace after the minute on screen came", () => {
  const minute = { at: 10_000, stepped: true };
  assert.equal(advanceWait(minute, 6000, 10_000), 6000);
  assert.equal(advanceWait(minute, 6000, 14_000), 2000);
});

test("an order sent meanwhile does not restart the wait: only the minute's arrival counts", () => {
  // The order's answer comes 4 s into the minute; the next minute is still due at 6 s, not 4 + 6.
  assert.equal(advanceWait({ at: 10_000, stepped: true }, 6000, 14_015), 1985);
});

test("播放 moves at once when the minute on screen has had its time", () => {
  assert.equal(advanceWait({ at: 10_000, stepped: true }, 6000, 16_000), 0);
  assert.equal(advanceWait({ at: 10_000, stepped: true }, 6000, 60_000), 0);
});

test("a run that was loaded or started waits only the server's floor from its answer", () => {
  assert.equal(advanceWait({ at: 10_000, stepped: false }, 6000, 10_000), ADVANCE_FLOOR_MS);
  assert.equal(advanceWait({ at: 10_000, stepped: false }, 6000, 10_400), 600);
  assert.equal(advanceWait({ at: 10_000, stepped: false }, 6000, 12_000), 0);
});

test("no pace asks sooner than the server's floor", () => {
  assert.equal(advanceWait({ at: 10_000, stepped: true }, 200, 10_000), ADVANCE_FLOOR_MS);
});

test("a faster pace mid-minute: the rest of the minute at the new pace, never under the floor", () => {
  // 3 s into a 6 s minute, to 6x: half is left, half a second of it.
  const faster = repacedArrival({ at: 10_000, stepped: true }, 6000, 1000, 13_000);
  assert.equal(advanceWait(faster, 1000, 13_000), 500);
  // Just after the minute came: the whole new pace is still ahead, so the floor holds.
  const early = repacedArrival({ at: 10_000, stepped: true }, 6000, 1000, 10_100);
  assert.ok(10_100 + advanceWait(early, 1000, 10_100) - 10_000 >= ADVANCE_FLOOR_MS);
});

test("a slower pace mid-minute: the rest of the minute takes the new pace's share", () => {
  // Half a second into a 1 s minute, to 1x: half is left, three seconds of it.
  const slower = repacedArrival({ at: 10_000, stepped: true }, 1000, 6000, 10_500);
  assert.equal(advanceWait(slower, 6000, 10_500), 3000);
});

test("a minute that is over stays over at any pace; a loaded run is left as it is", () => {
  const over = repacedArrival({ at: 10_000, stepped: true }, 2000, 6000, 15_000);
  assert.equal(advanceWait(over, 6000, 15_000), 0);
  const loaded = { at: 10_000, stepped: false };
  assert.equal(repacedArrival(loaded, 6000, 1000, 10_300), loaded);
});

test("every change of pace keeps the server's floor from the minute's arrival", () => {
  for (const from of REPLAY_SPEEDS)
    for (const to of REPLAY_SPEEDS)
      for (let elapsed = 0; elapsed <= REPLAY_DELAY[from]; elapsed += 50) {
        const now = 10_000 + elapsed;
        const next = repacedArrival({ at: 10_000, stepped: true }, REPLAY_DELAY[from], REPLAY_DELAY[to], now);
        assert.ok(elapsed + advanceWait(next, REPLAY_DELAY[to], now) >= ADVANCE_FLOOR_MS - 1e-6, `${from}x → ${to}x at ${elapsed} ms`);
      }
});
