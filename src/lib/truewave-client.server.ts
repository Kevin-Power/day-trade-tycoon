import { parseTruewaveResponse, type TruewaveRemote } from "./truewave.ts";

export const TRUEWAVE_API = "https://win.yilutek.com/api/ext/watchlist";

export type FetchResult =
  | { kind: "ok"; remote: TruewaveRemote }
  | { kind: "unauthorized" }
  | { kind: "error"; status: number | null };

const DEFAULT_TIMEOUT_MS = 8_000;
const DEFAULT_MAX_BYTES = 1_048_576;
const MAX_CONCURRENT = 4;

/** The real endpoint, unless a test points TRUEWAVE_API_BASE at a loopback http server. Anything else is ignored. */
export function truewaveBase(env: Record<string, string | undefined> = process.env): string {
  const raw = env.TRUEWAVE_API_BASE?.trim();
  if (!raw) return TRUEWAVE_API;
  try {
    const url = new URL(raw);
    const loopback = url.hostname === "127.0.0.1" || url.hostname === "localhost";
    if (url.protocol === "http:" && loopback && url.port !== "" && url.username === "" && url.password === "") return raw;
  } catch {
    // fall through to the real endpoint
  }
  return TRUEWAVE_API;
}

/**
 * The time the truewave route works with. QA pins it with TRUEWAVE_NOW_ISO, honoured only while TRUEWAVE_API_BASE
 * points at a loopback fake (so a stray variable on the real site can never move the date rule).
 */
export function truewaveNow(env: Record<string, string | undefined> = process.env, real: number = Date.now()): number {
  if (truewaveBase(env) === TRUEWAVE_API) return real;
  const pinned = Date.parse(env.TRUEWAVE_NOW_ISO ?? "");
  return Number.isFinite(pinned) ? pinned : real;
}

// At most 4 calls to Truewave at once, site-wide.
let running = 0;
const waiting: Array<() => void> = [];
async function slot<T>(work: () => Promise<T>): Promise<T> {
  if (running >= MAX_CONCURRENT) await new Promise<void>((resolve) => waiting.push(resolve));
  else running += 1;
  try {
    return await work();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running -= 1;
  }
}

async function readBody(response: Response, maxBytes: number): Promise<string | null> {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** Never throws and never puts the key or the body into an error. */
export function fetchTruewaveList(
  key: string,
  options: { base?: string; timeoutMs?: number; maxBytes?: number } = {},
): Promise<FetchResult> {
  const base = options.base ?? truewaveBase();
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  return slot(async (): Promise<FetchResult> => {
    let response: Response | null = null;
    try {
      response = await fetch(base, {
        method: "GET",
        headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (response.status === 401) {
        await response.body?.cancel().catch(() => {});
        return { kind: "unauthorized" };
      }
      if (response.status !== 200) {
        await response.body?.cancel().catch(() => {});
        return { kind: "error", status: response.status };
      }
      if (!(response.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
        await response.body?.cancel().catch(() => {});
        return { kind: "error", status: 200 };
      }
      const text = await readBody(response, maxBytes);
      if (text === null) return { kind: "error", status: 200 };
      const parsed: unknown = JSON.parse(text);
      const remote = parseTruewaveResponse(parsed);
      // Items were sent but none is usable: not a real empty list, so the old list stays.
      const rawCount = remote && Array.isArray((parsed as { items?: unknown }).items) ? (parsed as { items: unknown[] }).items.length : 0;
      if (remote && rawCount > 0 && remote.items.length === 0) return { kind: "error", status: 200 };
      return remote ? { kind: "ok", remote } : { kind: "error", status: 200 };
    } catch {
      return { kind: "error", status: response && response.status === 200 ? 200 : null };
    }
  });
}
