import assert from "node:assert/strict";
import { test } from "node:test";
import { createGatePasswordHash } from "./password.server.ts";
import { checkGateSession, issueGateCookie } from "./session.server.ts";

// A class pass's entry closes when the pass does (2026-11-14): the cookie is capped at the pass's closing time.
test("an entry made with a class pass ends when the pass closes; a code entry keeps its 8 hours", async () => {
  const saved = { ...process.env };
  try {
    process.env.CLASSROOM_GATE_PASSWORD_HASH = await createGatePasswordHash("test-gate-code-123");
    process.env.BETTER_AUTH_SECRET = "x".repeat(48);
    process.env.BETTER_AUTH_URL = "http://127.0.0.1:18999";
    const now = Date.parse("2026-11-17T19:30:00+08:00");
    const midnight = Date.parse("2026-11-18T00:00:00+08:00");
    const headersOf = (cookie: string) => new Headers({ cookie: cookie.split(";")[0] });

    const passCookie = issueGateCookie(now, midnight);
    assert.match(passCookie, new RegExp(`Max-Age=${(midnight - now) / 1000}(;|$)`));
    assert.equal(checkGateSession(headersOf(passCookie), midnight - 1), true);
    assert.equal(checkGateSession(headersOf(passCookie), midnight), false);

    const codeCookie = issueGateCookie(now);
    assert.match(codeCookie, /Max-Age=28800(;|$)/);
    assert.equal(checkGateSession(headersOf(codeCookie), midnight + 1000), true);

    // A pass closing later than 8 hours from now never lengthens the entry.
    assert.match(issueGateCookie(now, now + 24 * 3_600_000), /Max-Age=28800(;|$)/);
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
});
