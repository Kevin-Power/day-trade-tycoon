import { appendFile, mkdir, stat } from "node:fs/promises";
import { isIP } from "node:net";
import { dirname, isAbsolute, join } from "node:path";
import { describeAgent } from "./user-agent.ts";
import { lookupPlace, type GeoPlace } from "./visit-geo.server.ts";

/**
 * Anonymous visit and error logs (2026-11-15, the owner: 「開始分析使用者來源 主機 手機 型號 地區」, then 「沒問題」 to
 * this log). One JSON line per entry at the classroom gate, in `<runtime>/data/visits/<Taipei date>.jsonl`: how the
 * learner came in, device, system, browser, an Android phone's model, and the county and carrier their IP belongs to.
 * The IP, the user-agent string, names and accounts are never written. Errors learners' browsers hit go to
 * `client-errors/` the same way. Writing never fails or slows a request: a full or unwritable log is skipped.
 */
export type VisitEntry = "code" | "class-pass" | "code-refused" | "pass-closed" | "pass-invalid";

/** What the gate page sends along with the code: the Android model its browser handed over, and where it came from. */
export type ClientHints = { model?: unknown; platformVersion?: unknown; from?: unknown };

const MAX_FILE_BYTES = { visits: 8 * 1024 * 1024, "client-errors": 2 * 1024 * 1024 } as const;

/** `<runtime>/data` (beside the PGlite folder), or `CLASSROOM_LOG_DIR`. */
export function logRoot(): string | null {
  const explicit = process.env.CLASSROOM_LOG_DIR?.trim();
  if (explicit) return isAbsolute(explicit) ? explicit : null;
  const data = process.env.PGLITE_DATA_DIR?.trim();
  return data && isAbsolute(data) ? dirname(data) : null;
}

/** The Taipei calendar day (UTC+8, no daylight saving) of a moment. */
export function taipeiDay(now: number): string {
  return new Date(now + 8 * 3600_000).toISOString().slice(0, 10);
}

/** The client IP only when the configured loopback proxy supplied it (as the gate's rate limit reads it). */
export function clientIp(headers: Headers): string | null {
  if (process.env.CLASSROOM_TRUST_PROXY !== "true") return null;
  const address = headers.get("cf-connecting-ip")?.trim() ?? "";
  return isIP(address) ? address : null;
}

function cleanHost(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const host = value.trim().toLowerCase();
  return /^[a-z0-9.-]{1,80}$/.test(host) ? host : undefined;
}

export function visitRecord(input: {
  entry: VisitEntry;
  pass?: string;
  userAgent: string | null;
  country: string | null;
  place: GeoPlace;
  client?: ClientHints;
  now: number;
}): Record<string, string> {
  const agent = describeAgent(input.userAgent, input.client?.model);
  // Android Chrome freezes its user-agent at "Android 10"; the version it hands over on request is the real one.
  const platform = typeof input.client?.platformVersion === "string" ? /^(\d{1,2})(\.\d+){0,3}$/.exec(input.client.platformVersion)?.[1] : undefined;
  const osVersion = agent.os === "Android" && platform ? platform : agent.osVersion;
  const country = input.country && /^[A-Z]{2}$/.test(input.country) && input.country !== "XX" ? input.country : input.place.county ? "TW" : undefined;
  const from = cleanHost(input.client?.from);
  const record: Record<string, string | undefined> = {
    t: new Date(input.now).toISOString().slice(0, 19) + "Z",
    entry: input.entry,
    pass: input.pass,
    device: agent.device,
    os: agent.os,
    osVersion,
    browser: agent.browser,
    inApp: agent.inApp,
    model: agent.model,
    country,
    county: input.place.county,
    carrier: input.place.carrier,
    network: input.place.network,
    from,
  };
  return Object.fromEntries(Object.entries(record).filter((pair): pair is [string, string] => pair[1] !== undefined));
}

/** Appends one line to `<root>/<kind>/<Taipei day>.jsonl`; false when skipped (no root, file full, or an error). */
export async function appendLogLine(
  kind: keyof typeof MAX_FILE_BYTES,
  record: object,
  now = Date.now(),
  root = logRoot(),
): Promise<boolean> {
  if (!root) return false;
  try {
    const dir = join(root, kind);
    const file = join(dir, `${taipeiDay(now)}.jsonl`);
    await mkdir(dir, { recursive: true });
    const size = await stat(file).then((info) => info.size, () => 0);
    if (size >= MAX_FILE_BYTES[kind]) return false;
    await appendFile(file, JSON.stringify(record) + "\n", "utf8");
    return true;
  } catch {
    return false;
  }
}

/** Logs a gate entry in the background; the IP is looked up and dropped here. */
export function recordVisit(request: Request, entry: VisitEntry, extra: { pass?: string; client?: ClientHints } = {}): void {
  const now = Date.now();
  const ip = clientIp(request.headers);
  const record = visitRecord({
    entry,
    pass: extra.pass,
    userAgent: request.headers.get("user-agent"),
    country: request.headers.get("cf-ipcountry"),
    place: ip ? lookupPlace(ip) : {},
    client: extra.client,
    now,
  });
  void appendLogLine("visits", record, now);
}

export type ClientErrorKind = "error" | "rejection" | "render";

/** The page a learner was on, without a class pass's token or record ids. */
export function cleanPath(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.startsWith("/")) return undefined;
  const path = value.split(/[?#]/)[0].slice(0, 160);
  if (path.startsWith("/join/")) return "/join/…";
  return path
    .split("/")
    .map((part) => (/^[\w-]{16,}$/.test(part) || /^\d{4,}$/.test(part) ? ":id" : part))
    .join("/")
    .slice(0, 120);
}

/** An error's message, without e-mail addresses, query strings or long numbers, in at most 300 characters. */
export function cleanMessage(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const message = value
    .replace(/\p{Cc}+/gu, " ")
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "<email>")
    .replace(/\?[^\s'"]*/g, "?…")
    .replace(/\d{6,}/g, "<n>")
    .trim()
    .slice(0, 300);
  return message || undefined;
}

export function clientErrorRecord(
  body: { kind?: unknown; message?: unknown; where?: unknown; path?: unknown },
  userAgent: string | null,
  now: number,
): Record<string, string> | null {
  const kind = body.kind === "error" || body.kind === "rejection" || body.kind === "render" ? body.kind : null;
  const message = cleanMessage(body.message);
  if (!kind || !message) return null;
  const where = typeof body.where === "string" && /^[\w.-]{1,80}:\d{1,7}:\d{1,7}$/.test(body.where) ? body.where : undefined;
  const agent = describeAgent(userAgent);
  const record: Record<string, string | undefined> = {
    t: new Date(now).toISOString().slice(0, 19) + "Z",
    kind,
    message,
    where,
    path: cleanPath(body.path),
    device: agent.device,
    os: agent.os,
    osVersion: agent.osVersion,
    browser: agent.browser,
    inApp: agent.inApp,
  };
  return Object.fromEntries(Object.entries(record).filter((pair): pair is [string, string] => pair[1] !== undefined));
}
