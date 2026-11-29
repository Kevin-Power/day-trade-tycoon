import { useEffect } from "react";
import {
  createPerfMeter,
  hasPerf,
  meterFrame,
  meterPlaying,
  meterStep,
  meterVisible,
  perfPayload,
  takePerf,
  type PerfMeter,
  type PerfReason,
} from "./replay-perf.ts";

/**
 * The browser side of the replay measurement (2026-11-29, for the class of 12/1; the counting is replay-perf.ts).
 * While 播放 is on and the page is on screen, an animation-frame loop counts the gaps between frames; the replay
 * clock reports its updates (noteReplayStep); hidden stretches are counted from visibilitychange and pagehide. A small
 * summary goes to /api/client-perf when the page is hidden, the run stops at 10:00 or is finished, or the desk is
 * left: at most six a page load, none when nothing was measured, none in the offline build, never retried.
 */
const MAX_SENDS = 6;

let meter: PerfMeter | null = null;
let sends = 0;
let frame = 0;
let context = { speed: 0, layout: "" };

const enabled = () => typeof window !== "undefined" && import.meta.env.BASE_URL !== "./";

function loop(now: number) {
  frame = 0;
  if (!meter?.playing || !meter.visible) return;
  meterFrame(meter, now);
  frame = window.requestAnimationFrame(loop);
}

function startLoop() {
  if (!frame && meter?.playing && meter.visible) frame = window.requestAnimationFrame(loop);
}

function stopLoop() {
  if (frame) window.cancelAnimationFrame(frame);
  frame = 0;
}

/** One replay update (use-tick-replay.ts): by an animation frame, or by its fallback timer. Not while hidden. */
export function noteReplayStep(by: "frame" | "timer"): void {
  if (!meter || document.hidden) return;
  meterStep(meter, by);
}

function send(reason: PerfReason): void {
  // The last send is kept for 10:00, the end or leaving, which then carries everything counted since the one before.
  if (!meter || sends >= (reason === "hide" ? MAX_SENDS - 1 : MAX_SENDS)) return;
  const counts = takePerf(meter, performance.now());
  if (!hasPerf(counts)) return;
  sends += 1;
  const body = perfPayload(counts, { reason, seq: sends, ...context, path: window.location.pathname });
  void fetch("/api/client-perf", {
    method: "POST",
    headers: { "content-type": "application/json" },
    credentials: "same-origin",
    keepalive: true,
    body: JSON.stringify(body),
  }).catch(() => {
    // Measurement is best effort.
  });
}

function onVisibility() {
  if (!meter) return;
  const visible = !document.hidden;
  meterVisible(meter, performance.now(), visible);
  if (visible) startLoop();
  else {
    stopLoop();
    send("hide");
  }
}

function onPageHide() {
  if (!meter) return;
  meterVisible(meter, performance.now(), false);
  stopLoop();
  send("hide");
}

function onPageShow() {
  if (!meter || document.hidden) return;
  meterVisible(meter, performance.now(), true);
  startLoop();
}

/** Mounted once by the desk: what it is doing (播放, pace, layout) and when the run stops at 10:00 or is finished. */
export function useReplayPerf({
  playing,
  speed,
  layout,
  checkpoint,
  completed,
}: {
  playing: boolean;
  speed: number;
  layout: string;
  checkpoint: boolean;
  completed: boolean;
}): void {
  useEffect(() => {
    if (!enabled()) return;
    meter = createPerfMeter(!document.hidden);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
      stopLoop();
      send("leave");
      meter = null;
    };
  }, []);
  useEffect(() => {
    context = { speed, layout };
  }, [speed, layout]);
  useEffect(() => {
    if (!meter) return;
    meterPlaying(meter, performance.now(), playing);
    if (playing) startLoop();
    else stopLoop();
  }, [playing]);
  useEffect(() => {
    if (checkpoint) send("10:00");
  }, [checkpoint]);
  useEffect(() => {
    if (completed) send("end");
  }, [completed]);
}
