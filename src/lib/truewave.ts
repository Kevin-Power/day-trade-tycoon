// Pure rules for receiving a 真波股研 (Truewave) watch list: link parsing, Taipei dates,
// response validation and merging. Browser-safe: no node: imports, no server modules.

export const TRUEWAVE_CODE = /^[0-9][0-9A-Z]{3,5}$/;
export const TRUEWAVE_KEY = /^wl_[A-Za-z0-9_-]{32}$/;
export const LINK_MAX = 50;
export const LIST_MAX = 200;

const TAIPEI_OFFSET_MS = 8 * 3_600_000;
const OPEN_HOUR_MS = 9 * 3_600_000;
const DAY_MS = 86_400_000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// ---------- link ----------

export type LinkParse = { codes: string[]; badFormat: number; full: boolean };

/** Reads `watch` only when `from` is exactly `truewave`; returns null otherwise. */
export function parseTruewaveLink(search: string): LinkParse | null {
  const params = new URLSearchParams(search);
  if (params.get("from") !== "truewave") return null;
  const watch = params.get("watch");
  if (watch === null) return null;
  const all: string[] = [];
  const seen = new Set<string>();
  let badFormat = 0;
  for (const raw of watch.split(",")) {
    const code = raw.trim().toUpperCase();
    if (code === "") continue;
    if (!TRUEWAVE_CODE.test(code)) {
      badFormat += 1;
      continue;
    }
    if (seen.has(code)) continue;
    seen.add(code);
    all.push(code);
  }
  return { codes: all.slice(0, LINK_MAX), badFormat, full: all.length >= LINK_MAX };
}

// ---------- Taipei dates ----------

function ymd(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Calendar date in Taipei ("YYYY-MM-DD"), independent of the local time zone. */
export function taipeiDate(ms: number): string {
  return ymd(ms + TAIPEI_OFFSET_MS);
}

/** The date a list received at `ms` starts to count from: before 09:00 Taipei is the previous day. */
export function taipeiFromDate(ms: number): string {
  return ymd(ms + TAIPEI_OFFSET_MS - OPEN_HOUR_MS);
}

/** First weekday strictly after `date` (holidays are not known here). */
export function nextWeekday(date: string): string {
  let ms = Date.parse(`${date}T00:00:00Z`) + DAY_MS;
  for (;;) {
    const day = new Date(ms).getUTCDay();
    if (day !== 0 && day !== 6) return ymd(ms);
    ms += DAY_MS;
  }
}

export function monthDay(date: string): string {
  return `${date.slice(5, 7)}/${date.slice(8, 10)}`;
}

export function weekdayMark(date: string): string {
  const names = ["日", "一", "二", "三", "四", "五", "六"];
  return `（${names[new Date(`${date}T00:00:00Z`).getUTCDay()]}）`;
}

// ---------- types ----------

export type TruewaveLatest = {
  date: string | null;
  close: number | null;
  changePct: number | null;
  volumeLots: number | null;
  isLimitUp: boolean | null;
  streak: number | null;
};
export type TruewaveTradable = {
  daytradable: boolean | null;
  disposalActive: boolean | null;
  disposalUpcoming: boolean | null;
  hasStockFutures: boolean | null;
};
export type RemoteItem = {
  code: string;
  name: string | null;
  market: "TWSE" | "OTC" | null;
  note: string | null;
  addedAt: string | null;
  addedDataDate: string | null;
  addedClose: number | null;
  latest: TruewaveLatest | null;
  sinceAddedPctRaw: number | null;
  tradable: TruewaveTradable | null;
};
export type TruewaveItem = Partial<Omit<RemoteItem, "code">> & { code: string; fromDate: string };
export type TruewaveRemote = {
  updatedAt: string | null;
  generatedAt: string | null;
  count: number | null;
  max: number | null;
  items: RemoteItem[];
};

// ---------- response validation ----------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
function bool(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}
function date(value: unknown): string | null {
  return typeof value === "string" && DATE_RE.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) ? value : null;
}
function timestamp(value: unknown): string | null {
  return typeof value === "string" && value.length <= 40 && !Number.isNaN(Date.parse(value)) ? value : null;
}

function parseLatest(value: unknown): TruewaveLatest | null {
  if (!isRecord(value)) return null;
  const streak = num(value.streak);
  return {
    date: date(value.date),
    close: num(value.close),
    changePct: num(value.changePct),
    volumeLots: num(value.volumeLots),
    isLimitUp: bool(value.isLimitUp),
    streak: streak !== null && Number.isInteger(streak) && streak >= 1 ? streak : null,
  };
}

function parseTradable(value: unknown): TruewaveTradable | null {
  if (!isRecord(value)) return null;
  return {
    daytradable: bool(value.daytradable),
    disposalActive: bool(value.disposalActive),
    disposalUpcoming: bool(value.disposalUpcoming),
    hasStockFutures: bool(value.hasStockFutures),
  };
}

function parseItem(value: unknown): RemoteItem | null {
  if (!isRecord(value) || typeof value.code !== "string") return null;
  const code = value.code.trim().toUpperCase();
  if (!TRUEWAVE_CODE.test(code)) return null;
  const name = typeof value.name === "string" && value.name.length >= 1 && value.name.length <= 40 ? value.name : null;
  const note = typeof value.note === "string" && value.note !== "" ? value.note.slice(0, 200) : null;
  return {
    code,
    name,
    market: value.market === "TWSE" || value.market === "OTC" ? value.market : null,
    note,
    addedAt: timestamp(value.addedAt),
    addedDataDate: date(value.addedDataDate),
    addedClose: num(value.addedClose),
    latest: parseLatest(value.latest),
    sinceAddedPctRaw: num(value.sinceAddedPctRaw),
    tradable: parseTradable(value.tradable),
  };
}

/** Whitelist parse: top-level updatedAt/generatedAt/count/max/items only; bad items are dropped. */
export function parseTruewaveResponse(body: unknown): TruewaveRemote | null {
  if (!isRecord(body) || !Array.isArray(body.items)) return null;
  const items: RemoteItem[] = [];
  const seen = new Set<string>();
  for (const raw of body.items) {
    const item = parseItem(raw);
    if (!item || seen.has(item.code)) continue;
    seen.add(item.code);
    items.push(item);
    if (items.length >= LIST_MAX) break;
  }
  return {
    updatedAt: timestamp(body.updatedAt),
    generatedAt: timestamp(body.generatedAt),
    count: num(body.count),
    max: num(body.max),
    items,
  };
}

// ---------- list rules ----------

/** Output follows `next`; a code already in `previous` keeps the earlier fromDate. */
export function mergeFromDates(
  previous: readonly TruewaveItem[],
  next: readonly Omit<TruewaveItem, "fromDate">[],
  fromDate: string,
): TruewaveItem[] {
  const before = new Map(previous.map((item) => [item.code, item.fromDate]));
  const seen = new Set<string>();
  const out: TruewaveItem[] = [];
  for (const item of next) {
    if (seen.has(item.code)) continue;
    seen.add(item.code);
    const old = before.get(item.code);
    out.push({ ...item, fromDate: old !== undefined && old < fromDate ? old : fromDate });
  }
  return out;
}

/** Same code set and same note per code; order does not matter. */
export function sameListContent(
  a: readonly { code: string; note?: string | null }[],
  b: readonly { code: string; note?: string | null }[],
): boolean {
  const notes = (list: readonly { code: string; note?: string | null }[]) =>
    new Map(list.map((item) => [item.code, item.note ?? null]));
  const left = notes(a);
  const right = notes(b);
  if (left.size !== right.size) return false;
  for (const [code, note] of left) {
    if (!right.has(code) || right.get(code) !== note) return false;
  }
  return true;
}

/** A code counts on lessons strictly after its fromDate. */
export function splitForLesson(
  items: readonly TruewaveItem[],
  lessonDate: string,
): { due: string[]; later: TruewaveItem[] } {
  const due: string[] = [];
  const later: TruewaveItem[] = [];
  for (const item of items) {
    if (item.fromDate < lessonDate) due.push(item.code);
    else later.push(item);
  }
  return { due, later };
}

export function normalizeKey(input: string): string {
  return input.trim().replace(/^bearer\s+/i, "").replace(/\s+/g, "");
}

// ---------- copy ----------

export type ImportSummary = { at: number; saved: number; badFormat: number; notHere: number; full: boolean };

export function importNotice(summary: ImportSummary, fromDate: string): string {
  const skipped = summary.notHere + summary.badFormat;
  const first = nextWeekday(fromDate);
  const skippedText = skipped > 0 ? `（略過 ${skipped} 檔：本站沒有行情）` : "";
  // Nothing practisable kept (only 上櫃／ETF codes): no default to promise.
  const base = summary.saved === 0
    ? `本站目前只有上市股票，這份清單沒有可練的股票${skippedText}`
    : `已收到真波觀察清單 ${summary.saved} 檔${skippedText}。預計 ${monthDay(first)}${weekdayMark(first)}收盤後約 17:30 教材上架，開局就會預設用這份清單。`;
  if (!summary.full) return base;
  const tail = "真波清單超過 50 檔時，連結只帶最近加入的 50 檔；要完整清單，請到這裡貼上真波金鑰";
  return summary.saved === 0 ? `${base}。${tail}` : `${base}${tail}`;
}
