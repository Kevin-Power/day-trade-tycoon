import assert from "node:assert/strict";
import { test } from "node:test";
import {
  checkTeacherLink,
  checkTeacherPass,
  clearTeacherLinkCookie,
  issueTeacherLinkCookie,
  TEACHER_LINK_MAX_AGE_MS,
  teacherPassTokenHash,
  type TeacherPass,
} from "./teacher-pass.server.ts";

// 2026-11-29 (石大哥 講師平台): the teacher-link cookie /coach trades the link's token for.
const NOW = Date.parse("2026-11-29T22:00:00+08:00");
const DAY = 24 * 60 * 60 * 1000;
const TOKEN = "T".repeat(16) + "eacherLinkToken_0123";

function withEnv(env: Record<string, string>, run: () => void) {
  const saved = { ...process.env };
  try {
    Object.assign(process.env, { NODE_ENV: "test", BETTER_AUTH_SECRET: "s".repeat(48) }, env);
    run();
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
}

const pass = (expiresAt: number, id = "shi"): TeacherPass => ({ id, label: "石大哥 講師平台", tokenHash: teacherPassTokenHash(TOKEN), expiresAt });
const headersOf = (cookie: string) => new Headers({ cookie: `other=1; ${cookie.split(";")[0]}` });

test("a token opens only its own open link", () => {
  const open = pass(NOW + DAY);
  assert.equal(checkTeacherPass(TOKEN, NOW, [open]).ok, true);
  assert.deepEqual(checkTeacherPass(TOKEN, NOW + DAY, [open]), { ok: false, reason: "expired" });
  for (const bad of ["short", TOKEN + "!", 42, null, "x".repeat(65)])
    assert.deepEqual(checkTeacherPass(bad, NOW, [open]), { ok: false, reason: "invalid" }, String(bad));
});

test("the cookie lasts 30 days at most, never past the link, and is HttpOnly, Lax and Secure on HTTPS", () =>
  withEnv({ BETTER_AUTH_URL: "https://classroom.example" }, () => {
    const long = pass(NOW + 200 * DAY);
    const cookie = issueTeacherLinkCookie(long, NOW);
    assert.match(cookie, /^__Host-classroom_coach=/);
    assert.match(cookie, /; Path=\/; HttpOnly; SameSite=Lax; Max-Age=2592000; Secure$/);
    assert.ok(!cookie.includes(TOKEN), "the token never goes into the cookie");
    assert.ok(!cookie.includes(long.tokenHash), "nor its hash");
    assert.equal(checkTeacherLink(headersOf(cookie), NOW + 29 * DAY, [long]).state, "open");
    assert.equal(checkTeacherLink(headersOf(cookie), NOW + TEACHER_LINK_MAX_AGE_MS, [long]).state, "expired");
    const short = pass(NOW + 3 * 60 * 60 * 1000);
    assert.match(issueTeacherLinkCookie(short, NOW), /Max-Age=10800;/);
    assert.match(clearTeacherLinkCookie(), /^__Host-classroom_coach=; Path=\/; HttpOnly; SameSite=Lax; Max-Age=0; Secure$/);
  }));

test("closing the link, writing it again or tampering ends the cookie", () =>
  withEnv({ BETTER_AUTH_URL: "http://127.0.0.1:18999" }, () => {
    const open = pass(NOW + 10 * DAY);
    const cookie = issueTeacherLinkCookie(open, NOW);
    assert.match(cookie, /^classroom_coach=/, "plain name over local HTTP");
    assert.doesNotMatch(cookie, /Secure/);
    const headers = headersOf(cookie);
    const seen = checkTeacherLink(headers, NOW + 1000, [open]);
    assert.equal(seen.state, "open");
    assert.equal(seen.state === "open" && seen.pass.label, "石大哥 講師平台");
    // Closed by the CLI: the same record with an earlier closing time.
    assert.equal(checkTeacherLink(headers, NOW + 2000, [{ ...open, expiresAt: NOW + 1500 }]).state, "closed");
    // Removed, or written again under the same id with a new token.
    assert.equal(checkTeacherLink(headers, NOW + 2000, []).state, "closed");
    assert.equal(checkTeacherLink(headers, NOW + 2000, [{ ...open, tokenHash: teacherPassTokenHash("N".repeat(32)) }]).state, "closed");
    const value = cookie.split(";")[0];
    assert.equal(checkTeacherLink(new Headers({ cookie: value.slice(0, -1) + (value.endsWith("A") ? "B" : "A") }), NOW, [open]).state, "none");
    assert.equal(checkTeacherLink(new Headers({ cookie: "classroom_coach=abc" }), NOW, [open]).state, "none");
    assert.equal(checkTeacherLink(new Headers(), NOW, [open]).state, "none");
    // Another secret (a different site, or a rotated one) never verifies.
    process.env.BETTER_AUTH_SECRET = "t".repeat(48);
    assert.equal(checkTeacherLink(headers, NOW + 1000, [open]).state, "none");
  }));
