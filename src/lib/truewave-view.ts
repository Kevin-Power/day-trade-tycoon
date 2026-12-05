import { monthDay, type ImportSummary } from "./truewave.ts";

const TAIPEI_OFFSET_MS = 8 * 3_600_000;

type KeyStateView = { status: "ok" | "unauthorized" | "error"; checkedAt: number | null; syncedAt: number | null };

/** "12/05 14:02" in Taipei time, independent of the local time zone. */
export function stampText(ms: number): string {
  const shifted = new Date(ms + TAIPEI_OFFSET_MS).toISOString();
  return `${shifted.slice(5, 7)}/${shifted.slice(8, 10)} ${shifted.slice(11, 16)}`;
}

/** Same stamp from an ISO string; "—" when it does not parse. */
export function isoStampText(iso: string | null | undefined): string {
  const ms = iso ? Date.parse(iso) : Number.NaN;
  return Number.isFinite(ms) ? stampText(ms) : "—";
}

/** Truewave sends null for "not known"; it is never shown as 否. */
export function answerText(value: boolean | null | undefined): string {
  if (value === true) return "是";
  if (value === false) return "否";
  return "不知道";
}

export function percentText(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const text = value.toFixed(2);
  return value > 0 ? `+${text}%` : `${text}%`;
}

export function streakText(streak: number | null | undefined): string {
  return streak ? `連 ${streak} 根漲停` : "";
}

export function lotsText(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return `${Number.isInteger(value) ? value.toLocaleString("en-US") : value.toLocaleString("en-US", { maximumFractionDigits: 2 })} 張`;
}

export function setKeyProblemText(reason: "format" | "unauthorized" | "unreachable"): string {
  if (reason === "format") return "這不是真波金鑰的格式（wl_ 開頭，共 35 字）";
  if (reason === "unauthorized") return "金鑰無效，或真波會員已停用／到期";
  return "真波股研暫時連不上，請稍後再試";
}

export function keyProblemText(reason: "format" | "unauthorized" | "unreachable" | undefined): string {
  return setKeyProblemText(reason ?? "unreachable");
}

/** Status line for a stored key; `listDay` is the date the list stopped at (YYYY-MM-DD). */
export function keyStatusText(state: KeyStateView, listDay: string | null): string {
  const tail = listDay ? `，清單停在 ${monthDay(listDay)}` : "";
  if (state.status === "unauthorized") return `金鑰無效，或真波會員已停用／到期${tail}`;
  if (state.status === "error") return `真波股研暫時連不上${tail}`;
  return state.syncedAt ? `已設定，上次同步 ${stampText(state.syncedAt)}` : "已設定";
}

export function importLine(summary: ImportSummary): string {
  const received = summary.saved + summary.badFormat + summary.notHere;
  return `${stampText(summary.at)} 收到 ${received} 檔，略過 ${summary.badFormat + summary.notHere} 檔`;
}

/** Newest close date among the items (the list header says "{date} 收盤後"). */
export function listDate(items: { latest?: { date: string | null } | null }[]): string | null {
  let best: string | null = null;
  for (const item of items) {
    const date = item.latest?.date ?? null;
    if (date && (best === null || date > best)) best = date;
  }
  return best;
}

/** Where a member finds the key on 真波股研 (their Q2), said wherever the key box is. */
export const KEY_WHERE = "金鑰在真波股研：觀察清單頁 › 接下單、看盤系統（API）› 複製";

/** The page header's 「收到 N 檔，略過 k 檔」: only about a list that came by link, never over a list a key replaced. */
export function headerImportLine(source: "link" | "key" | null, lastImport: ImportSummary | null): string | null {
  return source === "link" && lastImport ? importLine(lastImport) : null;
}

/**
 * The key box goes above the list when there is no working key to show (a guest, an account without one, or one
 * truewave refused): a member sent by 真波's 「到當沖大富翁貼上金鑰」 finds it without scrolling past up to 200 cards.
 */
export function keyBoxFirst(page: { guest: boolean; key: KeyStateView | null }): boolean {
  return page.guest || page.key === null || page.key.status === "unauthorized";
}
