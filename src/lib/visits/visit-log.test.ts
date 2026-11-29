import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ipKey, lookupPlace } from "./visit-geo.server.ts";
import {
  appendLogLine,
  cleanMessage,
  cleanPath,
  clientErrorRecord,
  clientIp,
  clientPerfRecord,
  taipeiDay,
  visitRecord,
} from "./visit-log.server.ts";

const ANDROID_CHROME =
  "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36";
const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1";
const NOW = Date.parse("2026-11-17T11:05:09.123Z"); // 19:05 in Taipei

test("a visit line has how the learner came in, the device and the place, and nothing that names them", () => {
  const record = visitRecord({
    entry: "class-pass",
    pass: "20261117",
    userAgent: ANDROID_CHROME,
    country: "TW",
    place: { county: "台中市", carrier: "中華電信", network: "手機網路" },
    client: { model: "SM-A5360", platformVersion: "15.0.0", from: "LINE.ME" },
    now: NOW,
  });
  assert.deepEqual(record, {
    t: "2026-11-17T11:05:09Z",
    entry: "class-pass",
    pass: "20261117",
    device: "Android 手機",
    os: "Android",
    osVersion: "15",
    browser: "Chrome",
    model: "SM-A5360",
    country: "TW",
    county: "台中市",
    carrier: "中華電信",
    network: "手機網路",
    from: "line.me",
  });
  const plain = visitRecord({ entry: "code-refused", userAgent: IPHONE, country: null, place: {}, now: NOW });
  assert.deepEqual(plain, { t: "2026-11-17T11:05:09Z", entry: "code-refused", device: "iPhone", os: "iOS", osVersion: "18", browser: "Safari" });
  // Odd hints are dropped, not written.
  const odd = visitRecord({ entry: "code", userAgent: IPHONE, country: "XX", place: {}, client: { from: "<x>", platformVersion: "abc" }, now: NOW });
  assert.equal("from" in odd || "country" in odd, false);
});

test("the client IP is read only behind the configured proxy, and only to look the place up", () => {
  const headers = new Headers({ "cf-connecting-ip": "203.0.113.9" });
  const before = process.env.CLASSROOM_TRUST_PROXY;
  try {
    delete process.env.CLASSROOM_TRUST_PROXY;
    assert.equal(clientIp(headers), null);
    process.env.CLASSROOM_TRUST_PROXY = "true";
    assert.equal(clientIp(headers), "203.0.113.9");
    assert.equal(clientIp(new Headers({ "cf-connecting-ip": "not-an-ip" })), null);
  } finally {
    if (before === undefined) delete process.env.CLASSROOM_TRUST_PROXY;
    else process.env.CLASSROOM_TRUST_PROXY = before;
  }
});

test("places come from the table's Taiwan ranges, IPv4 and IPv6", () => {
  const dir = mkdtempSync(join(tmpdir(), "visit-geo-"));
  try {
    const file = join(dir, "visit-geo.json");
    const v4 = (ip: string) => (ipKey(ip) as { key: number }).key;
    writeFileSync(
      file,
      JSON.stringify({
        counties: ["台北市", "台中市"],
        carriers: [["中華電信", "手機網路"]],
        v4: { county: [[v4("1.160.0.0"), v4("1.160.255.255"), 1]], carrier: [[v4("1.160.0.0"), v4("1.175.255.255"), 0]] },
        v6: { county: [["20010b00000000000000000000000000", "20010b00ffffffffffffffffffffffff", 0]], carrier: [] },
      }),
    );
    assert.deepEqual(lookupPlace("1.160.3.4", file), { county: "台中市", carrier: "中華電信", network: "手機網路" });
    assert.deepEqual(lookupPlace("1.170.0.1", file), { carrier: "中華電信", network: "手機網路" });
    assert.deepEqual(lookupPlace("2001:b00::1", file), { county: "台北市" });
    assert.deepEqual(lookupPlace("::ffff:1.160.0.9", file), { county: "台中市", carrier: "中華電信", network: "手機網路" });
    assert.deepEqual(lookupPlace("8.8.8.8", file), {});
    assert.deepEqual(lookupPlace("1.160.3.4", join(dir, "missing.json")), {});
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("lines go to one file a Taipei day; with no log folder nothing is written", async () => {
  const root = mkdtempSync(join(tmpdir(), "visit-log-"));
  try {
    assert.equal(taipeiDay(Date.parse("2026-11-17T16:30:00Z")), "2026-11-18");
    assert.equal(await appendLogLine("visits", { a: 1 }, NOW, root), true);
    assert.equal(await appendLogLine("visits", { a: 2 }, NOW, root), true);
    const file = join(root, "visits", "2026-11-17.jsonl");
    assert.deepEqual(readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line)), [{ a: 1 }, { a: 2 }]);
    assert.equal(await appendLogLine("visits", { a: 3 }, NOW, null), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("an error line keeps the message and page without addresses, tokens or ids", () => {
  assert.equal(cleanPath("/join/AbCdEfGhIjKlMnOpQrStUvWx?openExternalBrowser=1"), "/join/…");
  assert.equal(cleanPath("/coach/AbCdEfGhIjKlMnOpQrStUvWxYz012345?openExternalBrowser=1"), "/coach/…");
  assert.equal(cleanPath("/coach"), "/coach");
  assert.equal(cleanPath("/session/0f3a9c2e-1b2c-4d5e-8f90-123456789abc/review"), "/session/:id/review");
  assert.equal(cleanPath("https://example.com/"), undefined);
  assert.equal(cleanMessage("Failed for kevin@example.com at /api/x?token=abc 12345678"), "Failed for <email> at /api/x?… <n>");
  assert.deepEqual(
    clientErrorRecord({ kind: "error", message: "TypeError: x is undefined", where: "main-abc.js:1:2345", path: "/morning" }, IPHONE, NOW),
    {
      t: "2026-11-17T11:05:09Z",
      kind: "error",
      message: "TypeError: x is undefined",
      where: "main-abc.js:1:2345",
      path: "/morning",
      device: "iPhone",
      os: "iOS",
      osVersion: "18",
      browser: "Safari",
    },
  );
  assert.equal(clientErrorRecord({ kind: "other", message: "x" }, IPHONE, NOW), null);
  assert.equal(clientErrorRecord({ kind: "error", message: "  " }, IPHONE, NOW), null);
  assert.equal("where" in (clientErrorRecord({ kind: "error", message: "x", where: "https://evil/x.js:1:1" }, IPHONE, NOW) ?? {}), false);
});

test("a replay summary line keeps clamped whole counts, the pace, layout, page and device, and nothing else (2026-11-29)", () => {
  const body = {
    v: 1,
    reason: "hide",
    seq: 2,
    speed: 3,
    layout: "phone",
    path: "/join/AbCdEfGhIjKlMnOpQrStUvWx",
    frames: 1234.4,
    gap250: 3,
    gap1s: 1,
    gap5s: 0,
    gap60s: 0,
    gap250Ms: 1200,
    gap1sMs: 2300,
    gap5sMs: 0,
    gap60sMs: 0,
    maxGap: 2300,
    steps: 900,
    timerSteps: 12,
    playMs: 45000,
    hidden: 1,
    hiddenMs: 0,
    userId: "abc",
    ip: "1.2.3.4",
    note: "free text",
  };
  assert.deepEqual(clientPerfRecord(body, IPHONE, NOW), {
    t: "2026-11-17T11:05:09Z",
    reason: "hide",
    seq: 2,
    speed: 3,
    layout: "phone",
    frames: 1234,
    gap250: 3,
    gap1s: 1,
    gap5s: 0,
    gap60s: 0,
    gap250Ms: 1200,
    gap1sMs: 2300,
    gap5sMs: 0,
    gap60sMs: 0,
    maxGap: 2300,
    steps: 900,
    timerSteps: 12,
    playMs: 45000,
    hidden: 1,
    hiddenMs: 0,
    path: "/join/…",
    device: "iPhone",
    os: "iOS",
    osVersion: "18",
    browser: "Safari",
  });
  // Strings, negatives and huge numbers are clamped; unknown pace and layout are left out.
  const odd = clientPerfRecord(
    { v: 1, reason: "end", speed: 2, layout: "watch", frames: "99", steps: -5, playMs: 1e12, hidden: 2, timerSteps: 4 },
    ANDROID_CHROME,
    NOW,
  )!;
  assert.equal(odd.frames, 0);
  assert.equal(odd.steps, 0);
  assert.equal(odd.timerSteps, 0, "never more fallback steps than steps");
  assert.equal(odd.playMs, 86_400_000);
  assert.equal("speed" in odd, false);
  assert.equal("layout" in odd, false);
  assert.equal(odd.device, "Android 手機");
  // Not version 1, an unknown reason, or nothing measured: not logged.
  assert.equal(clientPerfRecord({ ...body, v: 2 }, IPHONE, NOW), null);
  assert.equal(clientPerfRecord({ ...body, reason: "boot" }, IPHONE, NOW), null);
  assert.equal(clientPerfRecord({ v: 1, reason: "hide", playMs: 5000 }, IPHONE, NOW), null);
});

test("replay summaries go to their own log folder", async () => {
  const root = mkdtempSync(join(tmpdir(), "visit-log-"));
  try {
    assert.equal(await appendLogLine("client-perf", { frames: 1 }, NOW, root), true);
    assert.deepEqual(JSON.parse(readFileSync(join(root, "client-perf", "2026-11-17.jsonl"), "utf8")), { frames: 1 });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
