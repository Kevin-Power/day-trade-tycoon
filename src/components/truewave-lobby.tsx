import { useEffect, useRef, useState } from "react";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import {
  NOTICE_EVENT,
  TRUEWAVE_CHANGED_EVENT,
  browserStorage,
  clearNotice,
  readNotice,
  readPendingLink,
} from "@/lib/truewave-intake";

type SyncReply = { ok: true; changed: boolean; summary: { count: number; keySet: boolean; status: string } };

/**
 * Lobby notice and card for 真波股研 users. A student who never used it has no pending link, no notice, no list
 * and no key, so this renders nothing.
 */
export function TruewaveLobby() {
  const { user, guest, isPending } = useCurrentUserState();
  const id = user?.id ?? guest?.id ?? null;
  const [pending, setPending] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [card, setCard] = useState<number | null>(null);
  const synced = useRef<string | null>(null);

  useEffect(() => {
    const read = () => {
      const storage = browserStorage();
      const link = readPendingLink(storage);
      setPending(link ? link.codes.length : null);
      setNotice(readNotice(storage));
    };
    read();
    window.addEventListener(NOTICE_EVENT, read);
    return () => window.removeEventListener(NOTICE_EVENT, read);
  }, []);

  useEffect(() => {
    if (isPending || !id) return;
    let active = true;
    const sync = (force: boolean) => {
      // A link still waiting to be imported is handled by the intake (an import with a key syncs by itself).
      if (!force && readPendingLink(browserStorage())) return;
      if (!force && synced.current === id) return;
      synced.current = id;
      void fetch("/api/truewave", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "sync" }),
      })
        .then((response) => (response.ok ? (response.json() as Promise<SyncReply>) : null))
        .then((body) => {
          if (!active || !body || !body.ok) return;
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

  const dismiss = () => {
    clearNotice(browserStorage());
    setNotice(null);
  };

  if (!pending && !notice && card === null) return null;
  return (
    <div className="space-y-3">
      {!id && pending ? (
        <aside className="rounded-2xl border border-brand/20 bg-brand/5 p-5" aria-label="真波清單已收到">
          <p className="text-base">已收到真波清單 {pending} 檔，登入或開始練習後就會存進你的帳號</p>
        </aside>
      ) : null}
      {notice ? (
        <aside className="rounded-2xl border border-brand/20 bg-brand/5 p-5" aria-label="真波清單提示">
          <p className="text-base">
            <a href="/truewave" className="underline underline-offset-2">
              {notice}
            </a>
          </p>
          <button type="button" onClick={dismiss} className="mt-3 text-sm text-muted underline underline-offset-2">
            關閉
          </button>
        </aside>
      ) : null}
      {card !== null ? (
        <aside className="rounded-2xl border border-brand/20 bg-brand/5 p-5" aria-label="真波股研觀察清單">
          <p className="text-base font-semibold">真波股研觀察清單 {card} 檔</p>
          <a href="/truewave" className="mt-3 inline-block text-sm text-brand underline underline-offset-2">
            看清單／設定金鑰
          </a>
        </aside>
      ) : null}
    </div>
  );
}
