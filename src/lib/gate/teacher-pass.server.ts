import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { readAuthConfig } from "../auth/config.server.ts";

/**
 * Teacher links (2026-11-29, 石大哥 講師平台): the owner chose 「專屬連結」 over a password for the teacher's own pages
 * (/coach). Like a class pass (class-pass.server.ts) the runtime keeps only each link's hash and closing time, in
 * `teacher-passes.json` beside the database (written by scripts/hosting/teacher-pass.mjs) or `CLASSROOM_TEACHER_PASSES_FILE`;
 * the app reads it on each check, so a link is added or closed without a restart. Opening the link trades the token
 * for a signed teacher-link cookie (30 days at most, never past the link's closing time); every coach request
 * checks the link again, so closing it ends every device's access at once.
 */
export type TeacherPass = { id: string; label: string; tokenHash: string; expiresAt: number };
export type TeacherPassCheck = { ok: true; pass: TeacherPass } | { ok: false; reason: "invalid" | "expired" };

/** A teacher-link token: 32 url-safe characters from 24 random bytes; anything else is refused before any lookup. */
export const TEACHER_PASS_TOKEN = /^[A-Za-z0-9_-]{32,64}$/;

/** Its own domain prefix: a class pass's token can never open the teacher's pages, nor the other way round. */
export function teacherPassTokenHash(token: string): string {
  return createHash("sha256").update("classroom-teacher-pass-v1:" + token).digest("base64url");
}

/** `CLASSROOM_TEACHER_PASSES_FILE`, or `teacher-passes.json` beside the PGlite folder (the runtime's `data/`). */
export function teacherPassFile(): string | null {
  const explicit = process.env.CLASSROOM_TEACHER_PASSES_FILE?.trim();
  if (explicit) return isAbsolute(explicit) ? explicit : null;
  const data = process.env.PGLITE_DATA_DIR?.trim();
  return data && isAbsolute(data) ? join(dirname(data), "teacher-passes.json") : null;
}

function parsePasses(text: string): TeacherPass[] {
  const doc = JSON.parse(text) as { passes?: unknown };
  if (!Array.isArray(doc.passes)) return [];
  const passes: TeacherPass[] = [];
  for (const item of doc.passes as Record<string, unknown>[]) {
    const expiresAt = typeof item?.expiresAt === "string" ? Date.parse(item.expiresAt) : NaN;
    if (
      typeof item?.id === "string" &&
      /^[A-Za-z0-9_-]{1,40}$/.test(item.id) &&
      typeof item.tokenHash === "string" &&
      /^[A-Za-z0-9_-]{43}$/.test(item.tokenHash) &&
      Number.isFinite(expiresAt)
    )
      passes.push({
        id: item.id,
        label: typeof item.label === "string" && item.label.trim() ? item.label.trim().slice(0, 40) : item.id,
        tokenHash: item.tokenHash,
        expiresAt,
      });
  }
  return passes;
}

let cache: { file: string; mtimeMs: number; size: number; passes: TeacherPass[] } | null = null;

/** The configured links; a missing, oversized or unreadable file means none. Re-read only when the file changes. */
export function readTeacherPasses(file = teacherPassFile()): TeacherPass[] {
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

/** The link a token opens: "invalid" when it is no link at all, "expired" once the link is closed. */
export function checkTeacherPass(token: unknown, now = Date.now(), passes = readTeacherPasses()): TeacherPassCheck {
  if (typeof token !== "string" || !TEACHER_PASS_TOKEN.test(token)) return { ok: false, reason: "invalid" };
  const wanted = Buffer.from(teacherPassTokenHash(token));
  const pass = passes.find((item) => {
    const stored = Buffer.from(item.tokenHash);
    return stored.length === wanted.length && timingSafeEqual(stored, wanted);
  });
  if (!pass) return { ok: false, reason: "invalid" };
  return now < pass.expiresAt ? { ok: true, pass } : { ok: false, reason: "expired" };
}

// ── The teacher-link cookie ─────────────────────────────────────────────────────────────────────────────────────

/** The longest a device stays signed in to /coach from one opening of the link. */
export const TEACHER_LINK_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

function cookieConfig() {
  const auth = readAuthConfig();
  return { secret: auth.secret, secure: auth.secure, name: auth.secure ? "__Host-classroom_coach" : "classroom_coach" };
}

function signature(body: string, secret: string): string {
  return createHmac("sha256", secret).update("classroom-coach-v1:" + body).digest("base64url");
}

/**
 * Binds a cookie to the exact link record it was made from: a link closed and later written again under the same id
 * (by hand) never wakes the old cookies.
 */
function passFingerprint(pass: TeacherPass): string {
  return createHash("sha256").update("classroom-coach-pass-v1:" + pass.tokenHash).digest("base64url").slice(0, 22);
}

function cookieValue(headers: Headers, name: string): string | null {
  const pair = (headers.get("cookie") || "")
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(name + "="));
  return pair ? pair.slice(name.length + 1) : null;
}

/**
 * The Set-Cookie value for a device that opened the link: signed `{ v, pass, ph, exp }`, HttpOnly, SameSite=Lax (a
 * tap from LINE is a cross-site navigation), Secure and `__Host-` on HTTPS. Ends after 30 days or when the link closes.
 */
export function issueTeacherLinkCookie(pass: TeacherPass, now = Date.now()): string {
  const cfg = cookieConfig();
  const exp = Math.min(now + TEACHER_LINK_MAX_AGE_MS, pass.expiresAt);
  const maxAge = Math.max(1, Math.floor((exp - now) / 1000));
  const body = Buffer.from(
    JSON.stringify({ v: 1, pass: pass.id, ph: passFingerprint(pass), exp, nonce: randomBytes(12).toString("base64url") }),
  ).toString("base64url");
  return (
    `${cfg.name}=${body}.${signature(body, cfg.secret)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}` +
    (cfg.secure ? "; Secure" : "")
  );
}

export function clearTeacherLinkCookie(): string {
  const cfg = cookieConfig();
  return `${cfg.name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0` + (cfg.secure ? "; Secure" : "");
}

/**
 * What the request's teacher-link cookie is worth now: "open" (its link is still open), "closed" (signed by this
 * site, but its link is closed or gone), "expired" (its 30 days are over) or "none" (no cookie, or not one of ours).
 */
export type TeacherLinkState =
  | { state: "open"; pass: TeacherPass }
  | { state: "closed" }
  | { state: "expired" }
  | { state: "none" };

export function checkTeacherLink(headers: Headers, now = Date.now(), passes?: readonly TeacherPass[]): TeacherLinkState {
  const cfg = cookieConfig();
  const value = cookieValue(headers, cfg.name);
  if (!value || value.length > 1024) return { state: "none" };
  const pieces = value.split(".");
  if (pieces.length !== 2) return { state: "none" };
  const [body, supplied] = pieces;
  const expected = signature(body, cfg.secret);
  if (supplied.length !== expected.length || !timingSafeEqual(Buffer.from(supplied), Buffer.from(expected)))
    return { state: "none" };
  let data: { v?: unknown; pass?: unknown; ph?: unknown; exp?: unknown };
  try {
    data = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
  } catch {
    return { state: "none" };
  }
  if (data.v !== 1 || typeof data.pass !== "string" || typeof data.ph !== "string" || !Number.isSafeInteger(data.exp))
    return { state: "none" };
  const exp = data.exp as number;
  if (exp > now + TEACHER_LINK_MAX_AGE_MS) return { state: "none" };
  if (exp <= now) return { state: "expired" };
  const pass = (passes ?? readTeacherPasses()).find((item) => item.id === data.pass && passFingerprint(item) === data.ph);
  if (!pass || now >= pass.expiresAt) return { state: "closed" };
  return { state: "open", pass };
}
