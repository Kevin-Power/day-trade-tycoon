import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { coachAccess } from "./coach-access.server.ts";
import { createGatePasswordHash } from "./gate/password.server.ts";
import { checkGateSession, issueGateCookie } from "./gate/session.server.ts";
import { issueTeacherLinkCookie, readTeacherPasses, teacherPassTokenHash } from "./gate/teacher-pass.server.ts";

// 2026-11-29 (石大哥 講師平台): who may open /coach — an open teacher link alone, or the entry plus a teacher or owner.
test("an open teacher link opens /coach and renews the entry; closing it ends access; staff need the entry", async () => {
  const saved = { ...process.env };
  try {
    const dir = mkdtempSync(join(tmpdir(), "coach-access-"));
    const file = join(dir, "teacher-passes.json");
    const now = Date.parse("2026-12-01T19:30:00+08:00");
    const closes = Date.parse("2027-03-01T00:00:00+08:00");
    // The note makes the closed file a different size, so the passes cache sees the change on any file system.
    const write = (expiresAt: number, note = "") =>
      writeFileSync(file, JSON.stringify({ note, passes: [{ id: "shi", label: "石大哥 講師平台", tokenHash: teacherPassTokenHash("x".repeat(32)), expiresAt: new Date(expiresAt).toISOString() }] }));
    write(closes);
    Object.assign(process.env, {
      NODE_ENV: "test",
      BETTER_AUTH_SECRET: "c".repeat(48),
      BETTER_AUTH_URL: "http://127.0.0.1:18999",
      CLASSROOM_GATE_PASSWORD_HASH: await createGatePasswordHash("test-gate-code-123"),
      CLASSROOM_TEACHER_PASSES_FILE: file,
    });
    const linkCookie = issueTeacherLinkCookie(readTeacherPasses(file)[0], now).split(";")[0];
    const gateCookie = issueGateCookie(now).split(";")[0];
    const request = (...cookies: string[]) => new Request("http://127.0.0.1:18999/api/coach/live", { headers: { cookie: cookies.join("; ") } });
    let asked = 0;
    const staff = (answer: "teacher" | "owner" | null) => async () => {
      asked += 1;
      return answer;
    };

    const link = await coachAccess(request(linkCookie), staff(null), now + 1000);
    assert.deepEqual(link.viewer, { via: "link", passId: "shi", label: "石大哥 講師平台" });
    assert.equal(link.cookies.length, 1, "the classroom entry is renewed for the link");
    assert.equal(checkGateSession(new Headers({ cookie: link.cookies[0].split(";")[0] }), now + 2000), true);
    assert.equal((await coachAccess(request(linkCookie, gateCookie), staff(null), now + 1000)).cookies.length, 0, "not while it lasts");
    assert.equal(asked, 0, "an open link never asks for an account");

    // Closed with the CLI (an earlier closing time): the next request is refused and says why.
    write(now + 1500, "closed");
    const closed = await coachAccess(request(linkCookie), staff("teacher"), now + 2000);
    assert.deepEqual([closed.viewer, closed.link, closed.cookies], [null, "closed", []]);
    assert.equal(asked, 0, "without the classroom entry no account is asked either");

    assert.deepEqual((await coachAccess(request(linkCookie, gateCookie), staff("teacher"), now + 2000)).viewer, { via: "teacher" });
    assert.deepEqual((await coachAccess(request(gateCookie), staff("owner"), now + 2000)).viewer, { via: "owner" });
    const student = await coachAccess(request(gateCookie), staff(null), now + 2000);
    assert.deepEqual([student.viewer, student.link], [null, "none"]);
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
});
