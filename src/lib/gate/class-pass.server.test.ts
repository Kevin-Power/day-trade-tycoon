import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { classPassFile, classPassTokenHash, checkClassPass, readClassPasses, type ClassPass } from "./class-pass.server.ts";
import { classPassOf } from "./class-pass-copy.ts";

const TOKEN = "AbCdEfGhIjKlMnOpQrStUvWx";
const CLOSES = Date.parse("2026-11-18T00:00:00+08:00");
const pass: ClassPass = { id: "20261117", label: "11/17 週二課程", tokenHash: classPassTokenHash(TOKEN), expiresAt: CLOSES };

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
