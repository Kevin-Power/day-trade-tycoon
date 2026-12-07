import { createFileRoute } from "@tanstack/react-router";
import { checkGateSession, clearGateCookie, gateConfigured, isAllowedGateOrigin, issueGateCookie } from "@/lib/gate/session.server";
import { verifyGatePassword } from "@/lib/gate/password.server";
import { GateRateLimiter, gateRateKey } from "@/lib/gate/rate-limit.server";
import { checkClassPass, classPassCheckReply } from "@/lib/gate/class-pass.server";
import { CLASS_PASS_CLOSED, CLASS_PASS_INVALID, PARTNER_PASS_CLOSED } from "@/lib/gate/class-pass-copy";
import { recordVisit, type ClientHints } from "@/lib/visits/visit-log.server";

const limiter = new GateRateLimiter();
const globalLimiter = new GateRateLimiter(300, 60_000, 1);
// 2026-11-29: a class link is looked at before its form ({ pass, check: true }). The look has the same limits as an
// entry, per address and for the whole classroom, in budgets of its own: a class opening the QR together (one Wi-Fi,
// one address) must never spend what its entries need, and an open link clears its address like an entry does.
const checkLimiter = new GateRateLimiter();
const checkGlobalLimiter = new GateRateLimiter(300, 60_000, 1);
let verifying = 0;
function reply(body: object, status = 200, extra: Record<string, string> = {}) {
  return Response.json(body, { status, headers: { "cache-control": "no-store", ...extra } });
}
export const Route = createFileRoute("/api/gate")({
  server: { handlers: {
    GET: async ({ request }) => reply({ ok: checkGateSession(request) }),
    DELETE: async ({ request }) => {
      if (!isAllowedGateOrigin(request)) return reply({ ok: false, reason: "來源不符" }, 403);
      return reply({ ok: true }, 200, { "set-cookie": clearGateCookie() });
    },
    POST: async ({ request }) => {
      if (!isAllowedGateOrigin(request)) return reply({ ok: false, reason: "來源不符" }, 403);
      if (!gateConfigured()) return reply({ ok: false, reason: "教室入口尚未完成設定，請聯絡講師" }, 503);
      const key = gateRateKey(request.headers);
      // A look at a class link says so in its query too, so it is counted in its own budget before the body is read.
      const looking = new URL(request.url).searchParams.get("check") === "pass";
      if (looking ? !checkGlobalLimiter.take("all") || !checkLimiter.take(key) : !globalLimiter.take("all") || !limiter.take(key) || verifying >= 4)
        return reply({ ok: false, reason: "嘗試太多次，稍後再試" }, 429, { "retry-after": "600" });
      if (Number(request.headers.get("content-length") || "0") > 2048)
        return reply({ ok: false, reason: "輸入內容過長" }, 413);
      let password: unknown;
      let pass: unknown;
      let check = false;
      let client: ClientHints | undefined;
      try {
        const reader = request.body?.getReader();
        if (!reader) return reply({ ok: false, reason: "請輸入入場密碼" }, 400);
        const chunks: Uint8Array[] = [];
        let size = 0;
        while (true) {
          const item = await reader.read();
          if (item.done) break;
          size += item.value.byteLength;
          if (size > 2048) { await reader.cancel(); return reply({ ok: false, reason: "輸入內容過長" }, 413); }
          chunks.push(item.value);
        }
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        password = body?.password;
        pass = body?.pass;
        check = body?.check === true;
        // The anonymous visit log's device hints (src/lib/visits); nothing in them opens anything.
        client = body?.client && typeof body.client === "object" ? (body.client as ClientHints) : undefined;
      } catch { return reply({ ok: false, reason: "請輸入入場密碼" }, 400); }
      // Looking at a class link (2026-11-29): open, closed or no link. Never enters, sets no cookie and logs no visit;
      // a look is only ever a look (query and body both say so), so its budget can never verify a code.
      if (looking || check) {
        if (!looking || !check || pass === undefined) return reply({ ok: false, reason: "請重新整理頁面" }, 400);
        const status = classPassCheckReply(pass);
        if (status.status === "open") checkLimiter.clear(key);
        return reply(status);
      }
      // A class pass (the teacher's QR link) opens the classroom in place of the code, until the pass closes.
      if (pass !== undefined) {
        const checked = checkClassPass(pass);
        if (!checked.ok) {
          const closedPartner = checked.reason === "expired" && checked.kind === "partner";
          recordVisit(request, closedPartner ? "partner-closed" : checked.reason === "expired" ? "pass-closed" : "pass-invalid", { client });
          // A closed partner link (2026-12-07) is worded for the partner's members, never the teacher's class day.
          const reason = checked.reason === "invalid" ? CLASS_PASS_INVALID : checked.kind === "partner" ? PARTNER_PASS_CLOSED : CLASS_PASS_CLOSED;
          return reply({ ok: false, reason, pass: checked.reason }, 401);
        }
        limiter.clear(key);
        // A partner's link (2026-12-07) is logged and signed into the entry as such, so its members' rounds stay off
        // the teacher's pages and out of the class-link count.
        const partner = checked.pass.kind === "partner";
        recordVisit(request, partner ? "partner-pass" : "class-pass", { pass: checked.pass.id, client });
        return reply({ ok: true }, 200, { "set-cookie": issueGateCookie(Date.now(), checked.pass.expiresAt, partner ? "partner" : undefined) });
      }
      if (typeof password !== "string" || !password.trim() || password.length > 256)
        return reply({ ok: false, reason: "請輸入有效的入場密碼" }, 400);
      verifying++;
      try {
        if (!await verifyGatePassword(password, process.env.CLASSROOM_GATE_PASSWORD_HASH!)) {
          recordVisit(request, "code-refused", { client });
          return reply({ ok: false, reason: "密碼錯誤" }, 401);
        }
        limiter.clear(key);
        recordVisit(request, "code", { client });
        return reply({ ok: true }, 200, { "set-cookie": issueGateCookie() });
      } finally { verifying--; }
    },
  } },
});
