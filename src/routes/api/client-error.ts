import { createFileRoute } from "@tanstack/react-router";
import { checkGateSession, isAllowedGateOrigin } from "@/lib/gate/session.server";
import { GateRateLimiter, gateRateKey } from "@/lib/gate/rate-limit.server";
import { appendLogLine, clientErrorRecord } from "@/lib/visits/visit-log.server";

// Errors learners' browsers hit (2026-11-15): which device, which page, what message; no account, IP or free text.
const limiter = new GateRateLimiter(20, 600_000, 5_000);
const globalLimiter = new GateRateLimiter(600, 60_000, 1);
const done = () => new Response(null, { status: 204, headers: { "cache-control": "no-store" } });

export const Route = createFileRoute("/api/client-error")({
  server: { handlers: {
    POST: async ({ request }) => {
      if (!isAllowedGateOrigin(request) || !checkGateSession(request)) return done();
      if (Number(request.headers.get("content-length") || "0") > 2048) return done();
      if (!globalLimiter.take("all") || !limiter.take(gateRateKey(request.headers))) return done();
      let body: unknown;
      try {
        const text = await request.text();
        if (text.length > 2048) return done();
        body = JSON.parse(text);
      } catch {
        return done();
      }
      const now = Date.now();
      const record = body && typeof body === "object" ? clientErrorRecord(body as Record<string, unknown>, request.headers.get("user-agent"), now) : null;
      if (record) await appendLogLine("client-errors", record, now);
      return done();
    },
  } },
});
