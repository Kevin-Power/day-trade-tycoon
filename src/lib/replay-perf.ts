// How the replay runs on learners' phones (2026-11-29, for the class of 12/1). iPhone runs reached 10:00 about half as
// often as Android ones (34% vs 62% on 11/24) and had two to three times more 5-60 s gaps between requests, while the
// server's logs were clean and Chromium never stuttered. These counts tell the two causes apart: long gaps between
// animation frames while the page is on screen (a stuck screen) against the page being hidden (the learner switched
// to LINE or locked the phone). Pure: the browser side (frames, visibility, sending) is in use-replay-perf.ts.

/** Frame gaps are counted from 250 ms up, in four buckets: 250 ms-1 s, 1-5 s, 5-60 s, over 60 s. */
export const GAP_BUCKETS = [
  { key: "gap250", from: 250 },
  { key: "gap1s", from: 1_000 },
  { key: "gap5s", from: 5_000 },
  { key: "gap60s", from: 60_000 },
] as const;
export type GapKey = (typeof GAP_BUCKETS)[number]["key"];

/** The numbers one summary carries; every one is a whole number of events or milliseconds. */
export const PERF_COUNT_KEYS = [
  "frames",
  "gap250",
  "gap1s",
  "gap5s",
  "gap60s",
  "gap250Ms",
  "gap1sMs",
  "gap5sMs",
  "gap60sMs",
  "maxGap",
  "steps",
  "timerSteps",
  "playMs",
  "hidden",
  "hiddenMs",
] as const;
export type PerfCountKey = (typeof PERF_COUNT_KEYS)[number];

/**
 * What was counted in one stretch of a page: `frames` animation frames while playing and on screen, the gaps between
 * them by bucket (count and total ms) and the longest; `steps` replay updates, `timerSteps` of them taken by the
 * fallback timer because no frame came in time; `playMs` time playing on screen; `hidden` times the page was hidden
 * and `hiddenMs` how long those hidden stretches lasted (a stretch's length is counted when the page comes back).
 */
export type PerfCounts = Record<PerfCountKey, number>;

export type PerfMeter = {
  counts: PerfCounts;
  /** The automatic replay (播放) is on. */
  playing: boolean;
  visible: boolean;
  /** Something was played or stepped on this page: hidden stretches before that are not counted. */
  armed: boolean;
  /** The last animation frame's time while playing and on screen; null after a pause or a hidden stretch. */
  lastFrame: number | null;
  /** When the current stretch of playing on screen began. */
  playSince: number | null;
  /** When the page was hidden, while it is. */
  hiddenSince: number | null;
};

export const emptyPerfCounts = (): PerfCounts =>
  Object.fromEntries(PERF_COUNT_KEYS.map((key) => [key, 0])) as PerfCounts;

export function createPerfMeter(visible = true): PerfMeter {
  return {
    counts: emptyPerfCounts(),
    playing: false,
    visible,
    armed: false,
    lastFrame: null,
    playSince: null,
    hiddenSince: null,
  };
}

/** The bucket a gap between two frames falls in, or null for a gap under 250 ms (or not a number). */
export function gapBucket(ms: number): GapKey | null {
  if (!Number.isFinite(ms)) return null;
  for (let index = GAP_BUCKETS.length - 1; index >= 0; index--)
    if (ms >= GAP_BUCKETS[index]!.from) return GAP_BUCKETS[index]!.key;
  return null;
}

/** An animation frame at `now` (its timestamp, ms). Counted only while playing and on screen. */
export function meterFrame(meter: PerfMeter, now: number): void {
  if (!meter.playing || !meter.visible || !Number.isFinite(now)) return;
  const { counts } = meter;
  if (meter.lastFrame !== null && now > meter.lastFrame) {
    const gap = now - meter.lastFrame;
    const bucket = gapBucket(gap);
    if (bucket) {
      counts[bucket] += 1;
      counts[`${bucket}Ms` as const] += gap;
    }
    counts.maxGap = Math.max(counts.maxGap, gap);
  }
  meter.lastFrame = now;
  counts.frames += 1;
}

/** One replay update, by an animation frame or by the fallback timer. */
export function meterStep(meter: PerfMeter, by: "frame" | "timer"): void {
  meter.armed = true;
  meter.counts.steps += 1;
  if (by === "timer") meter.counts.timerSteps += 1;
}

function closePlay(meter: PerfMeter, now: number): void {
  if (meter.playSince !== null) meter.counts.playMs += Math.max(0, now - meter.playSince);
  meter.playSince = null;
  meter.lastFrame = null;
}

/** 播放 turned on or off at `now`. */
export function meterPlaying(meter: PerfMeter, now: number, playing: boolean): void {
  if (playing === meter.playing) return;
  if (playing) {
    meter.playing = true;
    meter.armed = true;
    meter.lastFrame = null;
    if (meter.visible) meter.playSince = now;
  } else {
    closePlay(meter, now);
    meter.playing = false;
  }
}

/** The page was hidden (visibilitychange, pagehide) or came back at `now`. */
export function meterVisible(meter: PerfMeter, now: number, visible: boolean): void {
  if (visible === meter.visible) return;
  meter.visible = visible;
  if (!visible) {
    closePlay(meter, now);
    if (meter.armed) {
      meter.counts.hidden += 1;
      meter.hiddenSince = now;
    }
    return;
  }
  if (meter.hiddenSince !== null) meter.counts.hiddenMs += Math.max(0, now - meter.hiddenSince);
  meter.hiddenSince = null;
  meter.lastFrame = null;
  if (meter.playing) meter.playSince = now;
}

/**
 * What was counted since the last take, in whole numbers, with the time played so far; the meter starts counting
 * again from `now`. A hidden stretch still going on is counted in the next take, when its length is known.
 */
export function takePerf(meter: PerfMeter, now: number): PerfCounts {
  if (meter.playSince !== null) {
    meter.counts.playMs += Math.max(0, now - meter.playSince);
    meter.playSince = now;
  }
  const taken = Object.fromEntries(
    PERF_COUNT_KEYS.map((key) => [key, Math.round(meter.counts[key])]),
  ) as PerfCounts;
  meter.counts = emptyPerfCounts();
  return taken;
}

/** Whether a take measured anything worth sending. */
export const hasPerf = (counts: PerfCounts): boolean =>
  counts.frames > 0 || counts.steps > 0 || counts.hidden > 0 || counts.hiddenMs > 0;

/** Why a summary was sent: the page was hidden, the run stopped at 10:00, it was finished, or the desk was left. */
export type PerfReason = "hide" | "10:00" | "end" | "leave";
export const PERF_REASONS: readonly PerfReason[] = ["hide", "10:00", "end", "leave"];

/** The summary sent to /api/client-perf: why it was sent, the n-th of the page, the pace and layout, and the counts. */
export type PerfPayload = PerfCounts & {
  v: 1;
  reason: PerfReason;
  seq: number;
  speed: number;
  layout: string;
  path: string;
};

export function perfPayload(
  counts: PerfCounts,
  context: { reason: PerfReason; seq: number; speed: number; layout: string; path: string },
): PerfPayload {
  return { v: 1, ...context, ...counts };
}
