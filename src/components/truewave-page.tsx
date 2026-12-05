import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { monthDay, nextWeekday, taipeiDate } from "@/lib/truewave.ts";
import {
  KEY_WHERE, answerText, headerImportLine, isoStampText, keyBoxFirst, keyProblemText, keyStatusText, listDate, lotsText,
  percentText, setKeyProblemText, streakText,
} from "@/lib/truewave-view.ts";
import type { TruewavePage } from "@/lib/truewave-api.server.ts";

type Item = TruewavePage["items"][number];

const BOX = "rounded-2xl border border-border bg-surface p-4 sm:p-5";

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 justify-between gap-3 py-1 text-sm">
      <dt className="shrink-0 text-muted">{label}</dt>
      <dd className="min-w-0 break-words text-right">{children}</dd>
    </div>
  );
}

function HereText({ item }: { item: Item }) {
  if (!item.here) return <>本站沒有行情</>;
  const day = nextWeekday(item.fromDate);
  return <>{monthDay(day)} 起可練</>;
}

function StockCard({ item, withRemote }: { item: Item; withRemote: boolean }) {
  const latest = item.latest ?? null;
  const tradable = item.tradable ?? null;
  const added = item.addedAt ? isoStampText(item.addedAt) : null;
  const streak = streakText(latest?.streak);
  return (
    <li className="academy-card min-w-0 rounded-2xl border border-border bg-surface p-4">
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p className="min-w-0 break-words text-base font-semibold">
          {item.code} {item.name ?? ""}
        </p>
        <p className="text-xs text-muted">{item.market === "TWSE" ? "上市" : item.market === "OTC" ? "上櫃" : "市場不明"}</p>
      </div>
      <dl className="mt-2 divide-y divide-border">
        <Row label="本站"><HereText item={item} /></Row>
        {withRemote ? (
          <>
            <Row label="加入時間">
              {added ?? "—"}
              {item.addedClose != null ? `，加入時收盤 ${item.addedClose}${item.addedDataDate ? `（${monthDay(item.addedDataDate)}）` : ""}` : ""}
            </Row>
            <Row label="收盤">{latest?.close ?? "—"}</Row>
            <Row label="漲跌幅">{percentText(latest?.changePct)}</Row>
            <Row label="張數">{lotsText(latest?.volumeLots)}</Row>
            <Row label="漲停">{latest?.isLimitUp ? (streak || "是") : answerText(latest?.isLimitUp)}</Row>
            <Row label="加入後漲跌">{percentText(item.sinceAddedPctRaw)}（未還原除權息）</Row>
            <Row label="備註">{item.note ? item.note : "—"}</Row>
            <Row label="可當沖">{answerText(tradable?.daytradable)}</Row>
            <Row label="處置中">{answerText(tradable?.disposalActive)}</Row>
            <Row label="即將處置">{answerText(tradable?.disposalUpcoming)}</Row>
            <Row label="有個股期貨">{answerText(tradable?.hasStockFutures)}</Row>
          </>
        ) : null}
      </dl>
    </li>
  );
}

function KeyBox({ page, onChanged }: { page: TruewavePage; onChanged: () => void }) {
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const post = async (body: object) => {
    const response = await fetch("/api/truewave", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return (await response.json().catch(() => null)) as Record<string, unknown> | null;
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !key.trim()) return;
    const sent = key;
    setKey("");
    setBusy(true);
    setProblem(null);
    setDone(null);
    try {
      const body = await post({ action: "setKey", key: sent });
      if (body?.ok === true) {
        setDone(`已儲存，同步了 ${String(body.count)} 檔`);
        onChanged();
      } else if (body && typeof body.reason === "string") {
        setProblem(setKeyProblemText(body.reason as "format" | "unauthorized" | "unreachable"));
      } else {
        setProblem(typeof body?.message === "string" ? body.message : keyProblemText(undefined));
      }
    } catch {
      setProblem(keyProblemText(undefined));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    setDone(null);
    try {
      const body = await post({ action: "removeKey" });
      if (body?.ok === true) {
        setDone("已移除金鑰，清單保留但不再自動更新");
        onChanged();
      } else {
        setProblem(typeof body?.message === "string" ? body.message : keyProblemText(undefined));
      }
    } catch {
      setProblem(keyProblemText(undefined));
    } finally {
      setBusy(false);
    }
  };

  const status = page.key
    ? keyStatusText(page.key, listDate(page.items) ?? (page.key.syncedAt ? taipeiDate(page.key.syncedAt) : null))
    : null;
  const bad = page.key !== null && page.key.status !== "ok";

  return (
    <section className={BOX} aria-label="真波金鑰">
      <h2 className="text-base font-semibold">真波股研金鑰</h2>
      {status ? (
        <p className={`mt-2 text-sm ${bad ? "text-red-600" : "text-muted"}`} role="status">{status}</p>
      ) : null}
      <form onSubmit={save} className="mt-3 flex min-w-0 flex-col gap-3 sm:flex-row">
        <label className="sr-only" htmlFor="truewave-key">貼上真波股研金鑰</label>
        <input
          id="truewave-key"
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={key}
          onChange={(event) => setKey(event.target.value)}
          placeholder="貼上真波股研金鑰"
          className="min-h-12 min-w-0 flex-1 rounded-xl border border-border bg-bg px-3 text-base"
        />
        <button
          type="submit"
          disabled={busy || !key.trim()}
          className="academy-button-primary inline-flex min-h-12 items-center justify-center rounded-xl px-5 text-base font-semibold disabled:opacity-50"
        >
          {busy ? "測試中…" : "儲存並測試"}
        </button>
      </form>
      {page.key ? (
        <button
          type="button"
          onClick={() => void remove()}
          disabled={busy}
          className="mt-3 inline-flex min-h-11 items-center rounded-lg text-sm text-muted underline underline-offset-2 disabled:opacity-50"
        >
          移除金鑰
        </button>
      ) : null}
      {problem ? <p className="mt-3 text-sm text-red-600" role="alert">{problem}</p> : null}
      {done ? <p className="mt-3 text-sm" role="status">{done}</p> : null}
      <p className="mt-3 text-sm leading-6 text-muted">{KEY_WHERE}</p>
      <p className="mt-1 text-xs leading-6 text-muted">金鑰只存在本站伺服器，頁面不會再顯示它。</p>
    </section>
  );
}

/** /truewave: the member's Truewave list and the key box. Truewave numbers appear only here, never on the desk. */
export function TruewavePageView() {
  const { user, guest, isPending } = useCurrentUserState();
  const signedIn = Boolean(user || guest);
  const [page, setPage] = useState<TruewavePage | null>(null);
  const [failed, setFailed] = useState(false);
  // Where the key box sits is settled by the first load, so saving a key does not move it (and its 「已儲存」 line).
  const [keyFirst, setKeyFirst] = useState<boolean | null>(null);

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/truewave", { credentials: "same-origin", cache: "no-store" });
      if (!response.ok) throw new Error("load");
      const next = (await response.json()) as TruewavePage;
      setPage(next);
      setKeyFirst((value) => value ?? keyBoxFirst(next));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    if (!isPending && signedIn) void load();
  }, [isPending, signedIn, load]);

  const shell = (children: React.ReactNode) => (
    <div className="academy-page min-h-dvh bg-bg text-fg">
      <main className="mx-auto w-full max-w-3xl min-w-0 space-y-4 px-4 py-6 sm:px-6">
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-2xl font-semibold">真波股研觀察清單</h1>
          <a href="/" className="academy-nav-link inline-flex min-h-11 items-center rounded-lg px-3 text-sm">回大廳</a>
        </div>
        {children}
      </main>
    </div>
  );

  if (isPending) return shell(<p className="text-sm text-muted">載入中…</p>);
  if (!signedIn) {
    return shell(
      <section className={BOX}>
        <p className="text-base">請先登入學員帳號</p>
        <a
          href="/login?next=/truewave"
          className="academy-button-primary mt-3 inline-flex min-h-12 items-center justify-center rounded-xl px-5 text-base font-semibold"
        >
          登入
        </a>
      </section>,
    );
  }
  if (failed && !page) {
    return shell(
      <p className={BOX}>
        暫時讀不到清單，請稍後再試。{" "}
        <button type="button" onClick={() => void load()} className="underline underline-offset-2">重試</button>
      </p>,
    );
  }
  if (!page) return shell(<p className="text-sm text-muted">載入中…</p>);

  const withRemote = page.source === "key";
  const date = listDate(page.items);
  const imported = headerImportLine(page.source, page.lastImport);
  const keySection = page.guest ? (
    <section className={BOX} aria-label="真波金鑰">
      <p className="text-sm">註冊學員帳號後才能設定金鑰</p>
      <a
        href="/login?mode=up&next=/truewave"
        className="academy-button-primary mt-3 inline-flex min-h-12 items-center justify-center rounded-xl px-5 text-base font-semibold"
      >
        註冊學員帳號
      </a>
      <p className="mt-3 text-sm leading-6 text-muted">{KEY_WHERE}</p>
    </section>
  ) : (
    <KeyBox page={page} onChanged={() => void load()} />
  );
  // No working key yet: the key box comes before the list (B7); with one, it waits under the list.
  return shell(
    <>
      {page.items.length > 0 ? (
        <section className="space-y-1" aria-label="清單來源">
          <p className="text-sm">
            資料來源：真波股研{withRemote && date ? `（${monthDay(date)} 收盤後）` : ""}
          </p>
          {imported ? <p className="text-sm text-muted">{imported}</p> : null}
          {page.remoteUpdatedAt ? (
            <p className="text-xs text-muted">真波更新 {isoStampText(page.remoteUpdatedAt)}</p>
          ) : null}
        </section>
      ) : (
        <p className={BOX}>還沒有真波清單。從真波股研帶清單過來，或在下方貼上金鑰。</p>
      )}
      {keyFirst !== false ? keySection : null}
      {page.items.length > 0 ? (
        <ul className="grid min-w-0 gap-3 sm:grid-cols-2">
          {page.items.map((item) => (
            <StockCard key={item.code} item={item} withRemote={withRemote} />
          ))}
        </ul>
      ) : null}
      <p className="text-xs leading-6 text-muted">
        真波的數字只在這一頁顯示，不會出現在交易台，避免練舊日期時洩題。
      </p>
      {keyFirst === false ? keySection : null}
    </>,
  );
}
