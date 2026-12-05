import { createFileRoute } from "@tanstack/react-router";
import { readAuthConfig } from "@/lib/auth/config.server";
import { checkGateSession } from "@/lib/gate/session.server";
import { GateRateLimiter, gateRateKey } from "@/lib/gate/rate-limit.server";
import { assertInquiryOrigin, readCourseInquiryJson, CourseInquiryError } from "@/lib/course-inquiries.server";
import { MorningError } from "@/lib/morning-engine";

// Per IP 240 a minute, as /api/daily: a class shares one IP and every desk and lobby load sends a sync (ruling R16).
const sourceRate = new GateRateLimiter(240, 60_000, 2_000);
const userRate = new GateRateLimiter(30, 60_000, 2_000);
let active = 0;
const reply = (body: object, status = 200) => Response.json(body, {
  status, headers: { "Cache-Control": "private, no-store", "Vary": "Cookie, Origin", ...(status === 429 ? { "Retry-After": "1" } : {}) },
});
async function handle(request: Request): Promise<Response> {
  let counted = false;
  try {
    if (!checkGateSession(request)) throw new MorningError(403, "請先進入教室");
    const config = readAuthConfig();
    assertInquiryOrigin(request, config.origin, request.method === "POST");
    if (!sourceRate.take(gateRateKey(request.headers)) || active >= 12) throw new MorningError(429, "操作較頻繁，請稍候再試");
    active++; counted = true;
    const { auth } = await import("@/lib/auth/server");
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session?.user) throw new MorningError(401, "請先登入學員帳號");
    if (!userRate.take(session.user.id)) throw new MorningError(429, "操作較頻繁，請稍候再試");
    const input = request.method === "POST" ? await readCourseInquiryJson(request) : undefined;
    const [{ getSql, withSqlTransaction }, { serveTruewave }, { newestDayStocks }, { truewaveNow }] = await Promise.all([
      import("@/lib/db"), import("@/lib/truewave-api.server"), import("@/lib/lessons/daily-lessons.server"),
      import("@/lib/truewave-client.server"),
    ]);
    const dir = process.env.MARKET_DATA_DIR?.trim() ?? "";
    // The market files are read here, outside any database transaction. QA may pin the clock beside its fake truewave.
    const deps = {
      read: getSql, transaction: withSqlTransaction, secret: config.secret, now: () => truewaveNow(),
      stocks: () => newestDayStocks(dir),
    };
    const user = { id: session.user.id, guest: session.user.isAnonymous === true };
    return reply(await serveTruewave(deps, user, request.method === "POST" ? { method: "POST", input } : { method: "GET" }));
  } catch (error) {
    if (error instanceof CourseInquiryError) return reply({ ok: false, message: "請從本網站重新操作" }, error.status);
    if (error instanceof MorningError) return reply({ ok: false, message: error.message }, error.status);
    // Keys, request bodies and exception text are never echoed or logged.
    return reply({ ok: false, message: "目前無法處理真波清單，請稍後再試" }, 503);
  } finally { if (counted) active--; }
}
const unsupported = () => reply({ ok: false, message: "不支援此請求方式" }, 405);
export const Route = createFileRoute("/api/truewave")({
  server: { handlers: {
    GET: ({ request }) => handle(request), POST: ({ request }) => handle(request),
    PATCH: unsupported, PUT: unsupported, DELETE: unsupported, OPTIONS: unsupported, HEAD: unsupported,
  } },
});
