import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { classPassCheckReply, classPassFile, classPassTokenHash, checkClassPass, readClassPasses, type ClassPass } from "./class-pass.server.ts";
import {
  CLASS_PASS_CLOSED,
  CLASS_PASS_NEXT,
  CLASS_PASS_NOTE,
  PARTNER_PASS_CLOSED,
  PARTNER_PASS_NEXT,
  PARTNER_PASS_NOTE,
  classPassClosedLine,
  classPassOf,
  parseClassPassStatus,
  partnerPassClosedLine,
  partnerPassLine,
  partnerTimeText,
} from "./class-pass-copy.ts";

const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWx";
const CLOSES = Date.parse("2026-11-18T00:00:00+08:00");
const pass: ClassPass = { id: "20261117", label: "11/17 週二課程", kind: "class", tokenHash: classPassTokenHash(TOKEN), expiresAt: CLOSES };
const PARTNER_TOKEN = "PaRtNeRtOkEnTrUeWaVe1234";
const PARTNER_CLOSES = Date.parse("2027-03-01T00:00:00+08:00");
const partner: ClassPass = { id: "truewave", label: "真波股研會員", kind: "partner", tokenHash: classPassTokenHash(PARTNER_TOKEN), expiresAt: PARTNER_CLOSES };

test("the class's link opens the classroom until midnight, then says it is closed", () => {
  const before = checkClassPass(TOKEN, CLOSES - 1, [pass]);
  assert.equal(before.ok, true);
  assert.deepEqual(checkClassPass(TOKEN, CLOSES, [pass]), { ok: false, reason: "expired" });
  assert.deepEqual(checkClassPass(TOKEN, CLOSES + 3_600_000, [pass]), { ok: false, reason: "expired" });
});

test("any other token, or one of the wrong shape, is refused as invalid", () => {
  assert.deepEqual(checkClassPass("AbCdEfGhIjKlMnOpQrStUvWy", CLOSES - 1, [pass]), { ok: false, reason: "invalid" });
  for (const token of ["", "short", "has spaces in it here!!", 42, null, undefined, "x".repeat(65)])
    assert.deepEqual(checkClassPass(token, CLOSES - 1, [pass]), { ok: false, reason: "invalid" });
  assert.deepEqual(checkClassPass(TOKEN, CLOSES - 1, []), { ok: false, reason: "invalid" });
});

test("the passes file beside the database holds hashes; a missing or broken file means no passes", () => {
  const dir = mkdtempSync(join(tmpdir(), "class-pass-"));
  const file = join(dir, "class-passes.json");
  assert.deepEqual(readClassPasses(file), []);
  writeFileSync(file, "\uFEFF" + JSON.stringify({
    passes: [
      { id: pass.id, label: pass.label, tokenHash: pass.tokenHash, expiresAt: "2026-11-17T16:00:00.000Z" },
      { id: "bad", tokenHash: "not-a-hash", expiresAt: "2026-11-17T16:00:00.000Z" },
      { id: "no-time", tokenHash: pass.tokenHash },
    ],
  }));
  const passes = readClassPasses(file);
  assert.deepEqual(passes, [pass]);
  assert.equal(checkClassPass(TOKEN, CLOSES - 1, passes).ok, true);
  writeFileSync(file, "{ not json");
  assert.deepEqual(readClassPasses(file), []);
});

test("the file sits next to the PGlite folder unless set explicitly", () => {
  const saved = { data: process.env.PGLITE_DATA_DIR, file: process.env.CLASSROOM_CLASS_PASSES_FILE };
  try {
    delete process.env.CLASSROOM_CLASS_PASSES_FILE;
    process.env.PGLITE_DATA_DIR = join(tmpdir(), "runtime", "data", "pglite");
    assert.equal(classPassFile(), join(tmpdir(), "runtime", "data", "class-passes.json"));
    process.env.CLASSROOM_CLASS_PASSES_FILE = "relative.json";
    assert.equal(classPassFile(), null);
    delete process.env.PGLITE_DATA_DIR;
    delete process.env.CLASSROOM_CLASS_PASSES_FILE;
    assert.equal(classPassFile(), null);
  } finally {
    if (saved.data === undefined) delete process.env.PGLITE_DATA_DIR;
    else process.env.PGLITE_DATA_DIR = saved.data;
    if (saved.file === undefined) delete process.env.CLASSROOM_CLASS_PASSES_FILE;
    else process.env.CLASSROOM_CLASS_PASSES_FILE = saved.file;
  }
});

test("only /join/<token> is a class link", () => {
  assert.equal(classPassOf(`/join/${TOKEN}`), TOKEN);
  assert.equal(classPassOf(`/join/${TOKEN}/`), TOKEN);
  for (const path of ["/join", "/join/", "/join/short", `/join/${TOKEN}/more`, `/morning`, `/x/join/${TOKEN}`])
    assert.equal(classPassOf(path), null);
});

// 2026-11-29: the class link is looked at before its form, so an old week's QR says it is closed at once.
test("a look at the link answers open with its label, closed with when, or no link; never the token", () => {
  assert.deepEqual(classPassCheckReply(TOKEN, CLOSES - 1, [pass]), { status: "open", label: "11/17 週二課程" });
  assert.deepEqual(classPassCheckReply(TOKEN, CLOSES, [pass]), { status: "expired", label: "11/17 週二課程", closedAt: "2026-11-17T16:00:00.000Z" });
  for (const token of ["AbCdEfGhIjKlMnOpQrStUvWy", "short", 42, undefined])
    assert.deepEqual(classPassCheckReply(token, CLOSES - 1, [pass]), { status: "invalid" });
  const json = JSON.stringify([classPassCheckReply(TOKEN, CLOSES - 1, [pass]), classPassCheckReply(TOKEN, CLOSES, [pass])]);
  assert.ok(!json.includes(TOKEN) && !json.includes(pass.tokenHash));
});

test("the closed link's words, and only well-formed answers are used", () => {
  assert.equal(classPassClosedLine("11/24 週二課程", "2026-11-24T16:00:00.000Z"), "11/24 週二課程的連結在 11/25 00:00 關閉。");
  assert.equal(classPassClosedLine("11/24 週二課程", ""), "11/24 週二課程的連結已經關閉。");
  assert.deepEqual(parseClassPassStatus({ status: "open", label: "12/1 週二課程" }), { status: "open", label: "12/1 週二課程" });
  assert.deepEqual(parseClassPassStatus({ status: "expired", label: "11/24 週二課程", closedAt: "2026-11-24T16:00:00.000Z" }),
    { status: "expired", label: "11/24 週二課程", closedAt: "2026-11-24T16:00:00.000Z" });
  assert.deepEqual(parseClassPassStatus({ status: "expired" }), { status: "expired", label: "這次課程", closedAt: "" });
  assert.deepEqual(parseClassPassStatus({ status: "invalid", label: "x" }), { status: "invalid" });
  for (const body of [null, "open", {}, { ok: false, reason: "嘗試太多次，稍後再試" }, { status: "ok" }])
    assert.equal(parseClassPassStatus(body), null, JSON.stringify(body));
});

// 2026-12-07: a partner's link (真波股研's members) works the same, worded without the teacher and the class day.
test("a partner pass is read with its kind; anything else in the file is a class pass", () => {
  const dir = mkdtempSync(join(tmpdir(), "class-pass-"));
  const file = join(dir, "class-passes.json");
  writeFileSync(file, JSON.stringify({
    passes: [
      { id: pass.id, label: pass.label, tokenHash: pass.tokenHash, expiresAt: "2026-11-17T16:00:00.000Z" },
      { id: partner.id, label: partner.label, kind: "partner", tokenHash: partner.tokenHash, expiresAt: "2027-02-28T16:00:00.000Z" },
      { id: "odd", label: "odd", kind: "teacher", tokenHash: pass.tokenHash, expiresAt: "2026-11-17T16:00:00.000Z" },
    ],
  }));
  assert.deepEqual(readClassPasses(file).map((item) => [item.id, item.kind]), [["20261117", "class"], ["truewave", "partner"], ["odd", "class"]]);
  assert.deepEqual(readClassPasses(file)[1], partner);
});

test("a partner pass opens until it closes; closed, it says it is a partner's", () => {
  const open = checkClassPass(PARTNER_TOKEN, PARTNER_CLOSES - 1, [pass, partner]);
  assert.equal(open.ok, true);
  assert.equal(open.ok && open.pass.kind, "partner");
  assert.deepEqual(checkClassPass(PARTNER_TOKEN, PARTNER_CLOSES, [pass, partner]), { ok: false, reason: "expired", kind: "partner" });
  assert.deepEqual(checkClassPass(TOKEN, CLOSES, [pass, partner]), { ok: false, reason: "expired" }, "a class pass's answer is unchanged");
});

test("a look at a partner link adds its kind and closing time; never the token or its hash", () => {
  const open = classPassCheckReply(PARTNER_TOKEN, PARTNER_CLOSES - 1, [partner]);
  assert.deepEqual(open, { status: "open", label: "真波股研會員", kind: "partner", closesAt: "2027-02-28T16:00:00.000Z" });
  const closed = classPassCheckReply(PARTNER_TOKEN, PARTNER_CLOSES, [partner]);
  assert.deepEqual(closed, { status: "expired", label: "真波股研會員", closedAt: "2027-02-28T16:00:00.000Z", kind: "partner" });
  const json = JSON.stringify([open, closed]);
  assert.ok(!json.includes(PARTNER_TOKEN) && !json.includes(partner.tokenHash));
  assert.deepEqual(parseClassPassStatus(JSON.parse(JSON.stringify(open))), open);
  assert.deepEqual(parseClassPassStatus(JSON.parse(JSON.stringify(closed))), closed);
  assert.deepEqual(parseClassPassStatus({ status: "expired", kind: "partner" }), { status: "expired", label: "", closedAt: "", kind: "partner" });
  assert.deepEqual(parseClassPassStatus({ status: "open", label: "x", kind: "teacher" }), { status: "open", label: "x" });
});

test("a partner link's words name its label, never the teacher or the class day", () => {
  // A link closing at midnight is written as 24:00 of the day before: it lasts through 2/28.
  assert.equal(partnerPassLine("真波股研會員", "2027-02-28T16:00:00.000Z"), "真波股研會員專用連結，有效到 2027/02/28 24:00 止");
  assert.equal(partnerPassLine("真波股研會員", undefined), "真波股研會員專用連結");
  assert.equal(partnerPassClosedLine("真波股研會員", "2027-02-28T16:00:00.000Z"), "真波股研會員專用連結在 2027/02/28 24:00 關閉。");
  assert.equal(partnerTimeText(Date.parse("2026-12-07T11:10:00+08:00")), "2026/12/07 11:10", "closed early with `close`");
  assert.equal(partnerTimeText(Date.parse("2027-01-01T00:00:00+08:00")), "2026/12/31 24:00", "across a year");
  assert.equal(partnerTimeText(Date.parse("2027-03-01T00:00:30+08:00")), "2027/03/01 00:00", "only midnight itself is 24:00");
  assert.equal(partnerPassClosedLine("", ""), "這個專用連結已經關閉。");
  for (const text of [PARTNER_PASS_NOTE, PARTNER_PASS_NEXT, PARTNER_PASS_CLOSED, partnerPassLine("真波股研會員", "2027-02-28T16:00:00.000Z")])
    assert.ok(!/講師|上課|課程|今天的 QR/.test(text), text);
  // The class link's words are exactly as before.
  assert.equal(CLASS_PASS_NOTE, "這是講師給的課程連結，不用輸入入場碼。連結只在上課當天有效，晚上 12:00 關閉。");
  assert.equal(CLASS_PASS_CLOSED, "這個課程連結已經關閉（上課當天晚上 12:00 關閉）。請向講師索取入場碼。");
  assert.equal(CLASS_PASS_NEXT, "請跟講師拿今天的 QR，或用入場碼進入。");
});
