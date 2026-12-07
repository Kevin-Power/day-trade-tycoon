import { useEffect, useRef, useState } from "react";
import { useRouter, useRouterState } from "@tanstack/react-router";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { useGate } from "@/lib/gate/context";
import { classPassOf } from "@/lib/gate/class-pass-copy";
import {
  NOTICE_EVENT,
  TRUEWAVE_CHANGED_EVENT,
  browserStorage,
  capturePendingLink,
  clearPendingLink,
  importOutcome,
  readPendingLink,
  saveNotice,
  strippedSearch,
} from "@/lib/truewave-intake";

/**
 * Takes a 真波股研 link's codes out of the address bar, keeps them while the gate and sign-in are in the way, and
 * posts them once someone (an account or a guest) is signed in. Renders nothing; a normal visit changes nothing.
 */
export function TruewaveIntake() {
  const { user, guest } = useCurrentUserState();
  const { unlocked } = useGate();
  const id = user?.id ?? guest?.id ?? null;
  const captured = useRef(false);
  const sending = useRef(false);
  // Bumped by a capture, so a member already signed in when the codes arrive (through /join, after the first render)
  // has them sent at once, whatever else renders when.
  const [captures, setCaptures] = useState(0);
  const router = useRouter();
  const href = useRouterState({ select: (s) => s.location.href });

  // The gate screen replaces the page and keeps the URL, so this runs once the gate is open. A class link
  // (/join/<pass>) hands a 真波 link's from and watch on to the lobby (joinTarget) and the codes are taken there, so
  // this looks again at each address until it has seen one that is not a class link, whichever renders first. It
  // reads the router's history, not window.location: a navigation made in an effect renders (and runs this) before
  // the browser's address bar is written, a moment later.
  useEffect(() => {
    if (captured.current) return;
    const { pathname, search, hash, state } = router.history.location;
    if (classPassOf(pathname)) return;
    captured.current = true;
    const link = capturePendingLink(search, browserStorage(), Date.now());
    if (!link) return;
    // Through the same history, so it lands after any address still waiting to be written, never under it.
    router.history.replace(`${pathname}${strippedSearch(search)}${hash}`, state);
    setCaptures((count) => count + 1);
    window.dispatchEvent(new Event(NOTICE_EVENT));
  }, [router, href]);

  useEffect(() => {
    if (!id || !unlocked || sending.current) return;
    const storage = browserStorage();
    const pending = readPendingLink(storage, Date.now());
    if (!pending) return;
    sending.current = true;
    void (async () => {
      let status: number | null = null;
      let body: unknown = null;
      try {
        const response = await fetch("/api/truewave", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "import", codes: pending.codes, full: pending.full, badFormat: pending.badFormat }),
        });
        status = response.status;
        body = await response.json().catch(() => null);
      } catch {
        /* offline: status stays null and the link waits for the next load */
      } finally {
        sending.current = false;
      }
      // Only 2xx and 400 settle the link; 401, 403, 408, 429, 5xx and network errors keep it for the next load.
      const outcome = importOutcome(status, body, Date.now());
      if (!outcome.clear) return;
      clearPendingLink(storage);
      if (outcome.notice) saveNotice({ ...outcome.notice, userId: id }, storage);
      if (outcome.changed) window.dispatchEvent(new Event(TRUEWAVE_CHANGED_EVENT));
      window.dispatchEvent(new Event(NOTICE_EVENT));
    })();
  }, [id, unlocked, captures]);

  return null;
}
