import assert from "node:assert/strict";
import { test } from "node:test";
import { createGatePasswordHash } from "./password.server.ts";
import { checkGateSession, issueGateCookie, readGateSession } from "./session.server.ts";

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

// 2026-12-07: a partner's link (真波股研) is signed into the entry, so its members' rounds stay off the teacher's pages.
test("a partner entry is signed into the cookie; old cookies read as a normal entry; a forged mark is refused", async () => {
  const saved = { ...process.env };
  try {
    process.env.CLASSROOM_GATE_PASSWORD_HASH = await createGatePasswordHash("test-gate-code-123");
    process.env.BETTER_AUTH_SECRET = "x".repeat(48);
    process.env.BETTER_AUTH_URL = "http://127.0.0.1:18999";
    const now = Date.parse("2026-12-08T19:30:00+08:00");
    const headersOf = (cookie: string) => new Headers({ cookie: cookie.split(";")[0] });
    const split = (cookie: string) => {
      const [name, value] = cookie.split(";")[0].split("=");
      const [body, signature] = value.split(".");
      return { name, body: JSON.parse(Buffer.from(body, "base64url").toString("utf8")), signature };
    };
    const forge = (name: string, body: object, signature: string) =>
      new Headers({ cookie: `${name}=${Buffer.from(JSON.stringify(body)).toString("base64url")}.${signature}` });

    const partner = issueGateCookie(now, Date.parse("2027-03-01T00:00:00+08:00"), "partner");
    assert.deepEqual(readGateSession(headersOf(partner), now + 1000), { via: "partner" });
    assert.equal(checkGateSession(headersOf(partner), now + 1000), true);
    assert.match(partner, /Max-Age=28800(;|$)/, "a partner entry keeps the usual 8 hours");

    // A code or class-link entry is written exactly as before this change: no mark, read as a normal entry.
    const normal = issueGateCookie(now);
    const plain = split(normal);
    assert.deepEqual(Object.keys(plain.body).sort(), ["exp", "gate", "nonce", "v"]);
    assert.deepEqual(readGateSession(headersOf(normal), now + 1000), {});
    assert.deepEqual(readGateSession(headersOf(issueGateCookie(now, now + 3_600_000)), now + 1000), {});

    // The mark is inside the signed body: adding it to a normal entry, or taking it off a partner one, breaks the
    // signature, and so does any other change.
    assert.equal(readGateSession(forge(plain.name, { ...plain.body, via: "partner" }, plain.signature), now + 1000), null);
    const marked = split(partner);
    const { via: _via, ...unmarked } = marked.body;
    assert.equal(readGateSession(forge(marked.name, unmarked, marked.signature), now + 1000), null);
    assert.equal(readGateSession(forge(marked.name, { ...marked.body, exp: marked.body.exp + 1 }, marked.signature), now + 1000), null);
    assert.equal(readGateSession(new Headers({ cookie: partner.split(";")[0].slice(0, -2) + "xx" }), now + 1000), null);
    assert.equal(checkGateSession(forge(plain.name, { ...plain.body, via: "partner" }, plain.signature), now + 1000), false);
    // Expired or under another code, a partner entry is no entry at all.
    assert.equal(readGateSession(headersOf(partner), now + 9 * 3_600_000), null);
    process.env.CLASSROOM_GATE_PASSWORD_HASH = await createGatePasswordHash("another-code-456");
    assert.equal(readGateSession(headersOf(partner), now + 1000), null);
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
});
