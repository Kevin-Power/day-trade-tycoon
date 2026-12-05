// Carries a 真波股研 (Truewave) link's codes through the gate and sign-in. Pure: storage is injected, and a
// storage that throws (Safari private mode, in-app browsers) falls back to memory for this page.
import { parseTruewaveLink } from "./truewave.ts";

export type PendingLink = { codes: string[]; badFormat: number; full: boolean; at: number };
export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export const NOTICE_EVENT = "truewave-notice";
/** Fired on window after a successful import so an open desk reloads its picker. */
export const TRUEWAVE_CHANGED_EVENT = "truewave-changed";
export const PENDING_KEY = "truewave-pending";
export const NOTICE_KEY = "truewave-notice";

let pendingMemory: PendingLink | null = null;
let noticeMemory: string | null = null;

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

/** Removes only `from` and `watch`; every other parameter stays. */
export function strippedSearch(search: string): string {
  const params = new URLSearchParams(search);
  params.delete("from");
  params.delete("watch");
  const rest = params.toString();
  return rest ? `?${rest}` : "";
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

export function readPendingLink(storage: StorageLike | null): PendingLink | null {
  try {
    const raw = storage?.getItem(PENDING_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (isPendingLink(parsed)) return parsed;
    }
  } catch {
    /* fall through to memory */
  }
  return pendingMemory;
}

export function clearPendingLink(storage: StorageLike | null): void {
  pendingMemory = null;
  try {
    storage?.removeItem(PENDING_KEY);
  } catch {
    /* nothing to clean */
  }
}

export function saveNotice(text: string, storage: StorageLike | null): void {
  noticeMemory = text;
  try {
    storage?.setItem(NOTICE_KEY, text);
  } catch {
    /* memory copy is enough */
  }
}

export function readNotice(storage: StorageLike | null): string | null {
  try {
    const raw = storage?.getItem(NOTICE_KEY);
    if (raw) return raw;
  } catch {
    /* fall through to memory */
  }
  return noticeMemory;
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
