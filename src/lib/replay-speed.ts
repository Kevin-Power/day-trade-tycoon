/** How many times the classroom's base pace: 1x plays one market minute in six seconds (ten times real time). */
export type ReplaySpeed = 1 | 3 | 6;

export const REPLAY_SPEEDS = [1, 3, 6] as const satisfies readonly ReplaySpeed[];

/**
 * Milliseconds between automatic one-minute advances, which is also how long the desk takes to play a minute's
 * trades. 6x equals the server's one-second floor.
 */
export const REPLAY_DELAY: Record<ReplaySpeed, number> = { 1: 6000, 3: 2000, 6: 1000 };

/**
 * The pace a desk opens with. 3x (two seconds a minute) since 2026-11-14: on the 11/10 class almost every run kept
 * the opening pace and played about two minutes, which at 1x shows only the first twenty minutes of the morning.
 */
export const DEFAULT_REPLAY_SPEED: ReplaySpeed = 3;

/** Fewest and most milliseconds between two desk updates while a minute plays. */
const FRAME_MS = { min: 33, max: 100 };

/**
 * How often the desk updates while a minute plays: once a market second when that is no faster than about thirty
 * times a second, so at 1x and 3x the clock and the line move one real second at a time; 6x moves two.
 */
export function replayFrameMs(paceMs: number): number {
  return Math.min(FRAME_MS.max, Math.max(FRAME_MS.min, paceMs / 60));
}

/** The server's floor between two minutes of one run; timed here from its answer, never from this device's clock. */
export const ADVANCE_FLOOR_MS = 1000;

/**
 * When this desk got the minute on screen (its own clock, ms). `stepped`: the run moved one minute forward to it,
 * so the desk is playing it; a run that was loaded, started or changed plays nothing.
 */
export type MinuteArrival = { at: number; stepped: boolean };

/**
 * How long the automatic replay waits before asking for the next minute: until the minute on screen has had its
 * pace, counted from when it came. So 播放 moves at once when that minute is over, and an order, a cancel or a
 * pause in between neither restarts the wait nor stops the clock. Never sooner than the server's floor.
 */
export function advanceWait(minute: MinuteArrival, paceMs: number, now: number): number {
  const due = minute.at + (minute.stepped ? Math.max(paceMs, ADVANCE_FLOOR_MS) : ADVANCE_FLOOR_MS);
  return Math.max(0, due - now);
}

/**
 * The arrival to count from after the pace changed mid-minute: the minute keeps how far it has played and ends
 * when the rest of it has, at the new pace (the desk plays it the same way).
 */
export function repacedArrival(minute: MinuteArrival, fromMs: number, toMs: number, now: number): MinuteArrival {
  if (!minute.stepped) return minute;
  const played = Math.min(1, Math.max(0, now - minute.at) / fromMs);
  return { ...minute, at: now - played * toMs };
}
