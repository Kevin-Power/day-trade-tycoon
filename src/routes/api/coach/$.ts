import { createFileRoute } from "@tanstack/react-router";
import { readAuthConfig } from "@/lib/auth/config.server";
import { clearGateCookie, gateConfigured, isAllowedGateOrigin, issueGateCookie } from "@/lib/gate/session.server";
import { GateRateLimiter, gateRateKey } from "@/lib/gate/rate-limit.server";
import { readLimitedJson } from "@/lib/gate/body.server";
import { checkTeacherPass, clearTeacherLinkCookie, issueTeacherLinkCookie } from "@/lib/gate/teacher-pass.server";
import { coachAccess, type CoachAccess } from "@/lib/coach-access.server";
import { COACH_TITLE } from "@/lib/coach-copy";
import { taipeiDate } from "@/lib/coach-stats";

// 石大哥's 講師平台 (2026-11-29). Outside the classroom entry check (server/middleware/gate.ts): every handler here
// checks its own access (coach-access.server.ts). Totals and names only; never ids, e-mails, addresses or tokens.
//   POST   /api/coach/enter    { token }  the teacher link's token for the teacher-link cookie and a classroom entry
//   GET    /api/coach/session             who is looking (or why not)
//   DELETE /api/coach/session             leaves the 講師平台 on this device
//   GET    /api/coach/live                今晚上課
//   GET    /api/coach/day?date=YYYY-MM-DD 全班成績, 部位風險 and 學生復盤 of a day
//   GET    /api/coach/history             歷次上課 and the day picker
//   GET    /api/coach/students            出席紀錄 (accounts only; 2026-12-04)

// Opening the link: per address and for the whole site, like the classroom entry (the token is never logged).
const enterLimiter = new GateRateLimiter(12, 600_000);
const enterGlobal = new GateRateLimiter(60, 60_000, 1);
// Reading: the live count refreshes every 15 s; this only stops a runaway page from tying up the database.
const readLimiter = new GateRateLimiter(120, 60_000, 2_000);

function reply(body: object, status = 200, cookies: readonly string[] = []): Response {
  const headers = new Headers({ "cache-control": "no-store", vary: "Cookie" });
  for (const cookie of cookies) headers.append("set-cookie", cookie);
  return Response.json(body, { status, headers });
}

/** A same-origin fetch from this site's own pages (or a direct load): never a scripted request from elsewhere. */
function sameSite(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (origin && origin !== readAuthConfig().origin) return false;
  const site = request.headers.get("sec-fetch-site");
  return !site || site === "same-origin" || site === "none";
}

/** A teacher or the site owner signed in behind the classroom entry (asked only without an open teacher link). */
async function staffOf(request: Request): Promise<"teacher" | "owner" | null> {
  const { auth } = await import("@/lib/auth/server");
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session?.user || session.user.isAnonymous) return null;
  const [{ getSql }, { staffAccess, teacherConfig }] = await Promise.all([import("@/lib/db"), import("@/lib/account-help.server")]);
  return staffAccess(
    await getSql(),
    { id: session.user.id, email: session.user.email ?? null, emailVerified: session.user.emailVerified === true },
    teacherConfig(),
  );
}

async function deps(now: number) {
  const [{ getSql }, { teacherConfig }] = await Promise.all([import("@/lib/db"), import("@/lib/account-help.server")]);
  return { sql: await getSql(), config: teacherConfig(), now };
}

function refusal(access: CoachAccess): Response {
  const reason = access.link === "closed" || access.link === "expired" ? access.link : "none";
  // A closed or worn-out link's cookie is dropped, so the device stops presenting it.
  return reply({ ok: false, reason }, 401, reason === "none" ? [] : [clearTeacherLinkCookie()]);
}

async function enter(request: Request): Promise<Response> {
  if (!isAllowedGateOrigin(request)) return reply({ ok: false, reason: "origin" }, 403);
  if (!gateConfigured()) return reply({ ok: false, reason: "unavailable" }, 503);
  const key = gateRateKey(request.headers);
  if (!enterGlobal.take("all") || !enterLimiter.take(key)) return reply({ ok: false, reason: "busy" }, 429);
  let token: unknown;
  try {
    token = ((await readLimitedJson(request, 1024)) as { token?: unknown } | null)?.token;
  } catch {
    return reply({ ok: false, reason: "closed" }, 400);
  }
  const checked = checkTeacherPass(token);
  // Closed and unknown links get the same answer: a page never learns whether a token once worked.
  if (!checked.ok) return reply({ ok: false, reason: "closed" }, 401);
  enterLimiter.clear(key);
  const now = Date.now();
  console.info("[coach] teacher link opened", { link: checked.pass.id });
  return reply({ ok: true }, 200, [issueTeacherLinkCookie(checked.pass, now), issueGateCookie(now, checked.pass.expiresAt)]);
}

async function handle(request: Request, path: string): Promise<Response> {
  if (path === "enter") return request.method === "POST" ? enter(request) : reply({ ok: false, reason: "method" }, 405);
  if (!["session", "live", "day", "history", "students"].includes(path)) return reply({ ok: false, reason: "not-found" }, 404);
  if (request.method === "DELETE" && path === "session") {
    if (!isAllowedGateOrigin(request)) return reply({ ok: false, reason: "origin" }, 403);
    // Leaving on a shared device: the teacher link's cookie and the classroom entry it renewed.
    return reply({ ok: true }, 200, [clearTeacherLinkCookie(), clearGateCookie()]);
  }
  if (request.method !== "GET") return reply({ ok: false, reason: "method" }, 405);
  if (!sameSite(request)) return reply({ ok: false, reason: "origin" }, 403);
  if (!readLimiter.take(gateRateKey(request.headers))) return reply({ ok: false, reason: "busy" }, 429);
  const now = Date.now();
  const access = await coachAccess(request, () => staffOf(request), now);
  const viewer = access.viewer;
  if (!viewer) return refusal(access);
  const cookies = access.cookies;
  try {
    if (path === "session") {
      const { warmCoachHistory } = await import("@/lib/coach-data.server");
      warmCoachHistory(await deps(now));
      const title = viewer.via === "link" ? viewer.label : COACH_TITLE;
      return reply({ ok: true, title, via: viewer.via, today: taipeiDate(now) }, 200, cookies);
    }
    const data = await import("@/lib/coach-data.server");
    if (path === "live") return reply(await data.coachLive(await deps(now)), 200, cookies);
    if (path === "history") return reply(await data.coachHistory(await deps(now)), 200, cookies);
    if (path === "students") return reply(await data.coachStudents(await deps(now)), 200, cookies);
    const date = new URL(request.url).searchParams.get("date");
    if (!data.coachDayAllowed(date, now)) return reply({ ok: false, reason: "date" }, 400, cookies);
    return reply(await data.coachDay(await deps(now), date), 200, cookies);
  } catch {
    // Rounds, names and 復盤 are never echoed or logged.
    return reply({ ok: false, reason: "unavailable" }, 503, cookies);
  }
}

export const Route = createFileRoute("/api/coach/$")({
  server: {
    handlers: {
      GET: ({ request, params }) => handle(request, params._splat ?? ""),
      POST: ({ request, params }) => handle(request, params._splat ?? ""),
      DELETE: ({ request, params }) => handle(request, params._splat ?? ""),
    },
  },
});
