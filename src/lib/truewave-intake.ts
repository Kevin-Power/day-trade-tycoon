// Carries a 真波股研 (Truewave) link's codes through the gate and sign-in. Pure: storage is injected, and a
// storage that throws (Safari private mode, in-app browsers) falls back to memory for this page.
import { importNotice, nextWeekday, parseTruewaveLink, taipeiFromDate, type ImportSummary } from "./truewave.ts";

export type PendingLink = { codes: string[]; badFormat: number; full: boolean; at: number };
export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;
/** A lobby notice belongs to the member it was made for and lasts until its 預計 date has passed. */
export type StoredNotice = { text: string; userId: string; until: string };

export const NOTICE_EVENT = "truewave-notice";
/** Fired on window after a successful import so an open desk reloads its picker. */
export const TRUEWAVE_CHANGED_EVENT = "truewave-changed";
export const PENDING_KEY = "truewave-pending";
export const NOTICE_KEY = "truewave-notice";
/** A link not imported within 30 minutes is dropped: the next person on a shared classroom phone gets nothing of it. */
export const PENDING_TTL_MS = 30 * 60_000;
export const KEPT_NOTICE = "真波股研暫時連不上，清單維持原樣，下次進教室會再同步";
const FAILED_NOTICE = "真波清單沒有存進去，請再點一次真波股研裡的連結。";

let pendingMemory: PendingLink | null = null;
let noticeMemory: StoredNotice | null = null;

function isPendingLink(value: unknown): value is PendingLink {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    Array.isArray(v.codes) &&
    v.codes.every((c) => typeof c === "string") &&
    typeof v.badFormat === "number" &&
    typeof v.full === "boolean" &&
    typeof v.at === "number"
  );
}

function isStoredNotice(value: unknown): value is StoredNotice {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.text === "string" && typeof v.userId === "string" && typeof v.until === "string";
}

/** Removes only `from` and `watch`; every other parameter stays. */
export function strippedSearch(search: string): string {
  const params = new URLSearchParams(search);
  params.delete("from");
  params.delete("watch");
  const rest = params.toString();
  return rest ? `?${rest}` : "";
}

/** 真波 sends at most 50 codes (about 350 characters); anything much longer is not its link. */
export const WATCH_MAX = 1_000;

/**
 * Where a class link (/join/<pass>) leads, to the lobby once the pass has opened the classroom or to the code entry
 * from a closed or unknown link (2026-12-06, 真波股研's one-tap entry): `/`, keeping only a 真波股研 link's two
 * parameters (`from` exactly `truewave`, `watch` as given) so TruewaveIntake takes the codes there. Everything else,
 * `openExternalBrowser` (LINE) included, is dropped; without both parameters, or with a `watch` longer than any real
 * list (WATCH_MAX characters), it is plain `/`. The target always starts with `/?`, so it never leaves the site.
 */
export function joinTarget(search: string): string {
  const params = new URLSearchParams(search);
  const watch = params.get("watch");
  if (params.get("from") !== "truewave" || watch === null || watch.length > WATCH_MAX) return "/";
  // Commas stay readable; anything that could start another parameter (& = # and so on) stays encoded.
  return `/?from=truewave&watch=${encodeURIComponent(watch).replace(/%2C/gi, ",")}`;
}

export function capturePendingLink(search: string, storage: StorageLike | null, now: number): PendingLink | null {
  const parsed = parseTruewaveLink(search);
  if (!parsed) return null;
  const link: PendingLink = { codes: parsed.codes, badFormat: parsed.badFormat, full: parsed.full, at: now };
  pendingMemory = link;
  try {
    storage?.setItem(PENDING_KEY, JSON.stringify(link));
  } catch {
    /* memory copy is enough for this page */
  }
  return link;
}

/** The link waiting to be imported, or null; one captured more than 30 minutes from `now` is dropped. */
export function readPendingLink(storage: StorageLike | null, now: number): PendingLink | null {
  let link: PendingLink | null = null;
  try {
    const raw = storage?.getItem(PENDING_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (isPendingLink(parsed)) link = parsed;
    }
  } catch {
    /* fall through to memory */
  }
  link ??= pendingMemory;
  if (link && Math.abs(now - link.at) > PENDING_TTL_MS) {
    clearPendingLink(storage);
    return null;
  }
  return link;
}

export function clearPendingLink(storage: StorageLike | null): void {
  pendingMemory = null;
  try {
    storage?.removeItem(PENDING_KEY);
  } catch {
    /* nothing to clean */
  }
}

/**
 * An import reply settles the link only when the server read it: 2xx, or 400 (the link itself is bad). A network
 * error (null), 401/403 (not signed in or not through the gate yet), 408, 429 and 5xx keep it for the next load.
 */
export function clearsPendingLink(status: number | null): boolean {
  return status !== null && ((status >= 200 && status < 300) || status === 400);
}

type ImportReply =
  | { ok: true; synced: true; count: number }
  | { ok: true; synced: false; kept: true }
  | { ok: true; synced: false; summary: ImportSummary; fromDate: string }
  | { ok: false; message?: string };

/**
 * What one import reply means: whether the pending link is settled, the lobby notice to save (with the date it lasts
 * to) and whether the list may have changed (an open desk and the lobby card read it again).
 */
export function importOutcome(
  status: number | null,
  body: unknown,
  now: number,
): { clear: boolean; changed: boolean; notice: { text: string; until: string } | null } {
  if (!clearsPendingLink(status)) return { clear: false, changed: false, notice: null };
  // The first lesson day a list received now counts on (the notice's 預計 date), on this device's clock.
  const until = nextWeekday(taipeiFromDate(now));
  const reply = (typeof body === "object" && body !== null ? body : null) as ImportReply | null;
  if (status !== null && status < 300 && reply?.ok === true) {
    if (reply.synced) return { clear: true, changed: true, notice: { text: `已從真波同步 ${reply.count} 檔`, until } };
    if ("kept" in reply) return { clear: true, changed: true, notice: { text: KEPT_NOTICE, until } };
    // The text names the server's 預計 date; how long it shows is judged on this device's clock alone (same rule, so
    // the same date in practice), so a phone clock that is off can neither keep it for ever nor drop it at once.
    return { clear: true, changed: true, notice: { text: importNotice(reply.summary, reply.fromDate), until } };
  }
  const message = reply && reply.ok === false && typeof reply.message === "string" && reply.message ? reply.message : FAILED_NOTICE;
  return { clear: true, changed: false, notice: { text: message, until } };
}

export function saveNotice(notice: StoredNotice, storage: StorageLike | null): void {
  noticeMemory = notice;
  try {
    storage?.setItem(NOTICE_KEY, JSON.stringify(notice));
  } catch {
    /* memory copy is enough */
  }
}

/** The notice's text for `userId` on the Taipei date `today`, or null; a notice whose date has passed is dropped. */
export function readNotice(storage: StorageLike | null, userId: string | null, today: string): string | null {
  let notice: StoredNotice | null = null;
  let stored = false;
  try {
    const raw = storage?.getItem(NOTICE_KEY);
    if (raw) {
      stored = true;
      const parsed: unknown = JSON.parse(raw);
      if (isStoredNotice(parsed)) notice = parsed;
    }
  } catch {
    /* fall through to memory */
  }
  if (!stored) notice = noticeMemory;
  if (!notice) return null;
  if (today > notice.until) {
    clearNotice(storage);
    return null;
  }
  return userId !== null && notice.userId === userId ? notice.text : null;
}

export function clearNotice(storage: StorageLike | null): void {
  noticeMemory = null;
  try {
    storage?.removeItem(NOTICE_KEY);
  } catch {
    /* nothing to clean */
  }
}

/** sessionStorage or null (the accessor itself can throw). */
export function browserStorage(): StorageLike | null {
  try {
    return typeof sessionStorage === "undefined" ? null : sessionStorage;
  } catch {
    return null;
  }
}
