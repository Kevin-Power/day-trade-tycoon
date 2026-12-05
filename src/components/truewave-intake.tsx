import { useEffect, useRef } from "react";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { useGate } from "@/lib/gate/context";
import { importNotice, type ImportSummary } from "@/lib/truewave";
import {
  NOTICE_EVENT,
  TRUEWAVE_CHANGED_EVENT,
  browserStorage,
  capturePendingLink,
  clearPendingLink,
  readPendingLink,
  saveNotice,
  strippedSearch,
} from "@/lib/truewave-intake";

type ImportReply =
  | { ok: true; synced: true; count: number }
  | { ok: true; synced: false; summary: ImportSummary; fromDate: string }
  | { ok: false; message?: string };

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

  // The gate screen replaces the page and keeps the URL, so this runs once the gate is open.
  useEffect(() => {
    if (captured.current) return;
    captured.current = true;
    const link = capturePendingLink(window.location.search, browserStorage(), Date.now());
    if (!link) return;
    try {
      const next = `${window.location.pathname}${strippedSearch(window.location.search)}${window.location.hash}`;
      window.history.replaceState(window.history.state, "", next);
    } catch {
      /* the address bar keeps the parameters; the pending link is already saved */
    }
    window.dispatchEvent(new Event(NOTICE_EVENT));
  }, []);

  useEffect(() => {
    if (!id || !unlocked || sending.current) return;
    const storage = browserStorage();
    const pending = readPendingLink(storage);
    if (!pending) return;
    sending.current = true;
    void (async () => {
      try {
        const response = await fetch("/api/truewave", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "import", codes: pending.codes, full: pending.full, badFormat: pending.badFormat }),
        });
        // Network errors and 5xx keep the pending link for the next load.
        if (response.status >= 500) return;
        let body: ImportReply | null = null;
        try {
          body = (await response.json()) as ImportReply;
        } catch {
          body = null;
        }
        clearPendingLink(storage);
        if (response.ok && body && body.ok) {
          saveNotice(
            body.synced
              ? `已從真波同步 ${body.count} 檔`
              : importNotice(body.summary, body.fromDate),
            storage,
          );
          window.dispatchEvent(new Event(TRUEWAVE_CHANGED_EVENT));
        } else {
          saveNotice(
            body && !body.ok && body.message ? body.message : "真波清單沒有存進去，請再點一次真波股研裡的連結。",
            storage,
          );
        }
        window.dispatchEvent(new Event(NOTICE_EVENT));
      } catch {
        /* offline: try again on the next load */
      } finally {
        sending.current = false;
      }
    })();
  }, [id, unlocked]);

  return null;
}
