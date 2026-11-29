import { createFileRoute } from "@tanstack/react-router";
import { checkGateSession, isAllowedGateOrigin } from "@/lib/gate/session.server";
import { GateRateLimiter, gateRateKey } from "@/lib/gate/rate-limit.server";
import { appendLogLine, clientPerfRecord } from "@/lib/visits/visit-log.server";

// How the replay ran on learners' devices (2026-11-29, class 12/1): frame gaps, hidden time and replay steps, with
// the device and browser names; no account, IP or free text (src/lib/use-replay-perf.ts). A classroom's Wi-Fi is one
// address for about a hundred phones, each page sending at most six, so the per-address limit is a class's worth.
const limiter = new GateRateLimiter(1_500, 600_000, 5_000);
const globalLimiter = new GateRateLimiter(1_200, 60_000, 1);
const MAX_BYTES = 2048;
const done = () => new Response(null, { status: 204, headers: { "cache-control": "no-store" } });

export const Route = createFileRoute("/api/client-perf")({
  server: { handlers: {
    POST: async ({ request }) => {
      if (!isAllowedGateOrigin(request) || !checkGateSession(request)) return done();
      if (Number(request.headers.get("content-length") || "0") > MAX_BYTES) return done();
      if (!globalLimiter.take("all") || !limiter.take(gateRateKey(request.headers))) return done();
      let body: unknown;
      try {
        const text = await request.text();
        if (text.length > MAX_BYTES) return done();
        body = JSON.parse(text);
      } catch {
        return done();
      }
      const now = Date.now();
      const record =
        body && typeof body === "object" && !Array.isArray(body)
          ? clientPerfRecord(body as Record<string, unknown>, request.headers.get("user-agent"), now)
          : null;
      if (record) await appendLogLine("client-perf", record, now);
      return done();
    },
  } },
});
