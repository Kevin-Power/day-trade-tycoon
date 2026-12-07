import { appendFile, mkdir, stat } from "node:fs/promises";
import { isIP } from "node:net";
import { dirname, isAbsolute, join } from "node:path";
import { describeAgent } from "./user-agent.ts";
import { lookupPlace, type GeoPlace } from "./visit-geo.server.ts";
import { hasPerf, PERF_COUNT_KEYS, PERF_REASONS, type PerfCountKey, type PerfCounts, type PerfReason } from "../replay-perf.ts";

/**
 * Anonymous visit and error logs (2026-11-15, the owner: 「開始分析使用者來源 主機 手機 型號 地區」, then 「沒問題」 to
 * this log). One JSON line per entry at the classroom gate, in `<runtime>/data/visits/<Taipei date>.jsonl`: how the
 * learner came in, device, system, browser, an Android phone's model, and the county and carrier their IP belongs to.
 * The IP, the user-agent string, names and accounts are never written. Errors learners' browsers hit go to
 * `client-errors/` the same way, and how the replay ran on their devices to `client-perf/` (2026-11-29). Writing never
 * fails or slows a request: a full or unwritable log is skipped.
 */
export type VisitEntry =
  | "code"
  | "class-pass"
  | "code-refused"
  | "pass-closed"
  | "pass-invalid"
  // A partner's link (2026-12-07, 真波股研): entered with it, or tried after it closed; never counted as a class link.
  | "partner-pass"
  | "partner-closed";

/** What the gate page sends along with the code: the Android model its browser handed over, and where it came from. */
export type ClientHints = { model?: unknown; platformVersion?: unknown; from?: unknown };

const MAX_FILE_BYTES = {
  visits: 8 * 1024 * 1024,
  "client-errors": 2 * 1024 * 1024,
  // About 400 bytes a summary: some ten thousand a day, a class sends about a thousand.
  "client-perf": 4 * 1024 * 1024,
} as const;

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
  // 2026-11-29 (石大哥 講師平台): a teacher link's token never reaches a log either.
  if (path.startsWith("/coach/")) return "/coach/…";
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

const DAY_MS = 86_400_000;
/** The most each count of a replay summary can be: a day of frames at 120 Hz is 10 million. */
const PERF_LIMITS: Record<PerfCountKey, number> = {
  frames: 10_000_000,
  gap250: 1_000_000,
  gap1s: 1_000_000,
  gap5s: 1_000_000,
  gap60s: 1_000_000,
  gap250Ms: DAY_MS,
  gap1sMs: DAY_MS,
  gap5sMs: DAY_MS,
  gap60sMs: DAY_MS,
  maxGap: DAY_MS,
  steps: 10_000_000,
  timerSteps: 10_000_000,
  playMs: DAY_MS,
  hidden: 100_000,
  hiddenMs: DAY_MS,
};
const PERF_LAYOUTS = ["phone", "tablet", "desktop", "senior"];
const PERF_SPEEDS = [1, 3, 6];

/** A whole number in 0..limit; anything that is not a finite number is 0. */
function clampCount(value: unknown, limit: number): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(limit, Math.max(0, Math.round(value))) : 0;
}

/**
 * One replay summary from a learner's browser (src/lib/use-replay-perf.ts, 2026-11-29), as logged: only the known
 * counts, each a clamped whole number, why and when it was sent, the pace and layout when they are known values, the
 * cleaned page path and the device and browser names. No account, IP or user-agent string. Null when the summary is
 * not version 1, has no known reason, or measured nothing.
 */
export function clientPerfRecord(
  body: Record<string, unknown>,
  userAgent: string | null,
  now: number,
): Record<string, string | number> | null {
  if (body.v !== 1 || !PERF_REASONS.includes(body.reason as PerfReason)) return null;
  const counts = Object.fromEntries(
    PERF_COUNT_KEYS.map((key) => [key, clampCount(body[key], PERF_LIMITS[key])]),
  ) as PerfCounts;
  counts.timerSteps = Math.min(counts.timerSteps, counts.steps);
  if (!hasPerf(counts)) return null;
  const agent = describeAgent(userAgent);
  const seq = clampCount(body.seq, 20);
  const record: Record<string, string | number | undefined> = {
    t: new Date(now).toISOString().slice(0, 19) + "Z",
    reason: body.reason as PerfReason,
    seq: seq || undefined,
    speed: PERF_SPEEDS.includes(body.speed as number) ? (body.speed as number) : undefined,
    layout: PERF_LAYOUTS.includes(body.layout as string) ? (body.layout as string) : undefined,
    ...counts,
    path: cleanPath(body.path),
    device: agent.device,
    os: agent.os,
    osVersion: agent.osVersion,
    browser: agent.browser,
    inApp: agent.inApp,
  };
  return Object.fromEntries(
    Object.entries(record).filter((pair): pair is [string, string | number] => pair[1] !== undefined),
  );
}
