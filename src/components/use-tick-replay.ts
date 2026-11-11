import { useEffect, useMemo, useState } from "react";
import {
  advanceReplay,
  holdAccount,
  liveSession,
  shownAccount,
  startReplay,
  type AccountHold,
  type LiveMorningState,
  type ReplayCatalog,
  type ReplayProgress,
} from "@/lib/morning-live";
import type { ReplayState } from "@/lib/market/real-replay";

/**
 * About ten desk updates a second: smooth enough to read as live trading, light enough for phones. Every trade
 * that reached its moment since the last update shows in the next one, so a busy second never slows the replay.
 */
const FRAME_MS = 100;

/** The session being shown, how far its newest minute has played, and what of its account is kept back. */
type Track = {
  session: ReplayState | null;
  progress: ReplayProgress;
  hold: (AccountHold & { acted: number }) | null;
};

/**
 * Plays each newly revealed minute's real trades on their real seconds until the next minute is due: `intervalMs`
 * is the pace of the automatic replay (ms between advances), and a trade `s` seconds into the minute shows
 * `s / 60` of the way through it. Minutes that follow one another at that pace are timed, so each plays for as long
 * as minutes really take to arrive and the clock runs on without stopping. A minute plays only when the same run
 * moved forward one minute with that minute's trades; loading, switching runs or jumping shows the session as it is.
 * A speed change mid-minute only changes the pace; a hidden tab jumps to the minute's end.
 *
 * What a minute did to the learner's account (a fill, a 停利／停損 exit, a closed order) is shown when the replay
 * reaches that trade, never before it: until then the desk has the account as it was. `acted` counts the learner's
 * own actions; from the moment one is sent the desk shows the server's account, which is what the answer is about.
 */
export function useTickReplay(
  session: ReplayState | null,
  catalog: ReplayCatalog | undefined,
  intervalMs: number,
  acted = 0,
): LiveMorningState | null {
  const [track, setTrack] = useState<Track>({ session: null, progress: { fraction: 1, at: 0 }, hold: null });
  let current = track;
  // Decided while rendering, so no commit ever pairs a new minute with the old progress: the desk's first
  // frame of a minute already shows where it starts, and price flashes compare trade with trade.
  if (session !== track.session) {
    const held = holdAccount(track.session, session);
    current = {
      session,
      progress: startReplay(track.progress, session, performance.now(), intervalMs),
      hold: held ? { ...held, acted } : null,
    };
    setTrack(current);
  }

  useEffect(() => {
    if (current.progress.fraction >= 1) return;
    const timer = window.setTimeout(() => {
      setTrack((latest) => ({
        ...latest,
        progress: document.hidden
          ? { ...latest.progress, fraction: 1 }
          : advanceReplay(latest.progress, performance.now(), intervalMs),
      }));
    }, FRAME_MS);
    return () => window.clearTimeout(timer);
  }, [current, intervalMs]);

  const fraction = current.progress.fraction;
  const hold = current.hold && current.hold.acted === acted ? current.hold : null;
  const shown = session && hold ? shownAccount(session, hold, fraction) : session;
  return useMemo(() => (shown && catalog ? liveSession(shown, fraction, catalog) : shown), [shown, catalog, fraction]);
}
