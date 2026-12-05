import { useEffect, useRef, useState } from "react";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { taipeiDate } from "@/lib/truewave";
import {
  NOTICE_EVENT,
  TRUEWAVE_CHANGED_EVENT,
  browserStorage,
  clearNotice,
  readNotice,
  readPendingLink,
} from "@/lib/truewave-intake";

type SyncReply = { ok: true; changed: boolean; summary: { count: number; keySet: boolean; status: string } };

const BOX = "rounded-2xl border border-brand/20 bg-brand/5 p-4 sm:p-5";

/**
 * The first thing a member coming from 真波股研 sees in the lobby (above the hero): the link waiting for a sign-in, or
 * what became of it. A student who never used 真波 has no pending link and no notice, so this renders nothing. The
 * notice is shown only to the member it was saved for, until its 預計 date has passed.
 */
export function TruewaveLobbyNotice() {
  const { user, guest, isPending } = useCurrentUserState();
  const id = user?.id ?? guest?.id ?? null;
  const [pending, setPending] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const read = () => {
      const storage = browserStorage();
      const now = Date.now();
      const link = readPendingLink(storage, now);
      setPending(link ? link.codes.length : null);
      setNotice(readNotice(storage, id, taipeiDate(now)));
    };
    read();
    window.addEventListener(NOTICE_EVENT, read);
    return () => window.removeEventListener(NOTICE_EVENT, read);
  }, [id]);

  const dismiss = () => {
    clearNotice(browserStorage());
    setNotice(null);
  };

  const waiting = !isPending && !id && pending ? pending : null;
  if (!waiting && !notice) return null;
  return (
    <div className="mt-4 space-y-3">
      {waiting ? (
        <aside className={BOX} aria-label="真波清單已收到">
          <p className="text-base">已收到真波清單 {waiting} 檔，登入或開始練習後就會存進你的帳號</p>
        </aside>
      ) : null}
      {notice ? (
        <aside className={BOX} aria-label="真波清單提示">
          <p className="text-base">
            <a href="/truewave" className="underline underline-offset-2">
              {notice}
            </a>
          </p>
          <button
            type="button"
            onClick={dismiss}
            className="mt-1 inline-flex min-h-11 items-center text-sm text-muted underline underline-offset-2"
          >
            關閉
          </button>
        </aside>
      ) : null}
    </div>
  );
}

/**
 * The lobby card for members with a 真波 list or key (「真波股研觀察清單 N 檔」), from the one sync a lobby load
 * sends. Nobody else gets a card.
 */
export function TruewaveLobbyCard() {
  const { user, guest, isPending } = useCurrentUserState();
  const id = user?.id ?? guest?.id ?? null;
  const [card, setCard] = useState<number | null>(null);
  const synced = useRef<string | null>(null);

  useEffect(() => {
    if (isPending || !id) return;
    let active = true;
    const sync = (force: boolean) => {
      // A link still waiting to be imported is handled by the intake (an import with a key syncs by itself).
      if (!force && readPendingLink(browserStorage(), Date.now())) return;
      if (!force && synced.current === id) return;
      void fetch("/api/truewave", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "sync" }),
      })
        .then((response) => (response.ok ? (response.json() as Promise<SyncReply>) : null))
        .then((body) => {
          if (!active || !body || !body.ok) return;
          // Marked only once the answer is on screen: an effect run again for the same member (the session check
          // settling) must not drop it.
          synced.current = id;
          const { count, keySet } = body.summary;
          setCard(count > 0 || keySet ? count : null);
        })
        .catch(() => undefined);
    };
    sync(false);
    // After the intake has imported a link, count again so the card shows the new list.
    const afterImport = () => sync(true);
    window.addEventListener(TRUEWAVE_CHANGED_EVENT, afterImport);
    return () => {
      active = false;
      window.removeEventListener(TRUEWAVE_CHANGED_EVENT, afterImport);
    };
  }, [id, isPending]);

  if (card === null) return null;
  return (
    <aside className={BOX} aria-label="真波股研觀察清單">
      <p className="text-base font-semibold">真波股研觀察清單 {card} 檔</p>
      <a href="/truewave" className="mt-3 inline-block text-sm text-brand underline underline-offset-2">
        看清單／設定金鑰
      </a>
    </aside>
  );
}
