import { createHash, timingSafeEqual } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import type { ClassPassKind, ClassPassStatus } from "./class-pass-copy.ts";

/**
 * Class passes (2026-11-14, for 石大哥's Tuesday class): a link a teacher hands out as a QR code that opens the
 * classroom without the 入場碼 until a set time, the end of the class day. The runtime keeps only each pass's hash
 * and closing time, in `data/class-passes.json` next to the database (written by scripts/hosting/class-pass.mjs);
 * the app reads it on each check, so a pass is added or closed without a restart. A partner pass (2026-12-07, kind
 * "partner", 真波股研's members) opens the classroom the same way for up to 120 days; only its words differ.
 */
export type ClassPass = { id: string; label: string; kind: ClassPassKind; tokenHash: string; expiresAt: number };
/** A closed partner pass says so (`kind`), so its closed answer is worded for the partner's members. */
export type ClassPassCheck =
  | { ok: true; pass: ClassPass }
  | { ok: false; reason: "invalid" }
  | { ok: false; reason: "expired"; kind?: "partner" };

/** A pass token: 24 url-safe characters from 18 random bytes; anything else is refused before any lookup. */
export const CLASS_PASS_TOKEN = /^[A-Za-z0-9_-]{20,64}$/;

export function classPassTokenHash(token: string): string {
  return createHash("sha256").update("classroom-class-pass-v1:" + token).digest("base64url");
}

/** `CLASSROOM_CLASS_PASSES_FILE`, or `class-passes.json` beside the PGlite folder (the runtime's `data/`). */
export function classPassFile(): string | null {
  const explicit = process.env.CLASSROOM_CLASS_PASSES_FILE?.trim();
  if (explicit) return isAbsolute(explicit) ? explicit : null;
  const data = process.env.PGLITE_DATA_DIR?.trim();
  return data && isAbsolute(data) ? join(dirname(data), "class-passes.json") : null;
}

function parsePasses(text: string): ClassPass[] {
  const doc = JSON.parse(text) as { passes?: unknown };
  if (!Array.isArray(doc.passes)) return [];
  const passes: ClassPass[] = [];
  for (const item of doc.passes as Record<string, unknown>[]) {
    const expiresAt = typeof item?.expiresAt === "string" ? Date.parse(item.expiresAt) : NaN;
    if (
      typeof item?.id === "string" &&
      typeof item.tokenHash === "string" &&
      /^[A-Za-z0-9_-]{43}$/.test(item.tokenHash) &&
      Number.isFinite(expiresAt)
    )
      passes.push({
        id: item.id,
        label: typeof item.label === "string" ? item.label : item.id,
        kind: item.kind === "partner" ? "partner" : "class",
        tokenHash: item.tokenHash,
        expiresAt,
      });
  }
  return passes;
}

let cache: { file: string; mtimeMs: number; size: number; passes: ClassPass[] } | null = null;

/** The configured passes; a missing or unreadable file means none. Re-read only when the file changes. */
export function readClassPasses(file = classPassFile()): ClassPass[] {
  if (!file) return [];
  try {
    const stat = statSync(file);
    if (cache && cache.file === file && cache.mtimeMs === stat.mtimeMs && cache.size === stat.size) return cache.passes;
    if (stat.size > 64 * 1024) return [];
    const passes = parsePasses(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
    cache = { file, mtimeMs: stat.mtimeMs, size: stat.size, passes };
    return passes;
  } catch {
    return [];
  }
}

/** The pass a token belongs to, and whether it is still open; "invalid" when it is no pass at all. */
function findClassPass(token: unknown, now: number, passes: readonly ClassPass[]): { pass: ClassPass; open: boolean } | null {
  if (typeof token !== "string" || !CLASS_PASS_TOKEN.test(token)) return null;
  const wanted = Buffer.from(classPassTokenHash(token));
  const pass = passes.find((item) => {
    const stored = Buffer.from(item.tokenHash);
    return stored.length === wanted.length && timingSafeEqual(stored, wanted);
  });
  return pass ? { pass, open: now < pass.expiresAt } : null;
}

export function checkClassPass(token: unknown, now = Date.now(), passes = readClassPasses()): ClassPassCheck {
  const found = findClassPass(token, now, passes);
  if (!found) return { ok: false, reason: "invalid" };
  if (!found.open) return found.pass.kind === "partner" ? { ok: false, reason: "expired", kind: "partner" } : { ok: false, reason: "expired" };
  return { ok: true, pass: found.pass };
}

/**
 * POST /api/gate?check=pass `{ pass, check: true }` (2026-11-29): what the class link's screen shows before its form, without
 * entering. The pass's label and closing time go only to a request holding its token; never the token or its hash.
 * A partner pass adds `kind: "partner"` (and, while open, when it closes); a class pass's answer is as before.
 */
export function classPassCheckReply(token: unknown, now = Date.now(), passes = readClassPasses()): ClassPassStatus {
  const found = findClassPass(token, now, passes);
  if (!found) return { status: "invalid" };
  const { label, kind, expiresAt } = found.pass;
  const closes = new Date(expiresAt).toISOString();
  if (kind === "partner")
    return found.open ? { status: "open", label, kind, closesAt: closes } : { status: "expired", label, closedAt: closes, kind };
  if (found.open) return { status: "open", label };
  return { status: "expired", label, closedAt: closes };
}
