import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { PGlite } from "@electric-sql/pglite";
import {
  decryptKey, encryptKey, hasWorkingKey, markKey, moveTruewaveList, readKey, readKeyState, readTruewaveList, removeKey, saveKey, saveLinkList, saveSyncedList,
} from "./truewave-store.server.ts";
import type { Sql } from "./db.ts";
import type { ImportSummary, RemoteItem, TruewaveRemote } from "./truewave.ts";

function sqlFor(db: { query: <T>(query: string, params?: unknown[]) => Promise<{ rows: T[] }> }): Sql {
  const sql = (async <T>(strings: TemplateStringsArray, ...values: unknown[]) =>
    (await db.query<T>(strings.reduce((text, part, index) => text + (index ? `$${index}` : "") + part, ""), values)).rows) as Sql;
  sql.query = async <T>(query: string, params?: unknown[]) => (await db.query<T>(query, params)).rows;
  return sql;
}

async function fixture(run: (tools: { db: PGlite; sql: Sql; tx: <T>(work: (sql: Sql) => Promise<T>) => Promise<T> }) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "truewave-store-test-"));
  const db = new PGlite({ dataDir: join(root, "pglite") });
  try {
    for (const migration of ["0001_auth.sql", "0003_classroom.sql", "0007_morning_replay.sql", "0008_anonymous_users.sql", "0009_daily_questions.sql", "0012_truewave.sql"])
      await db.exec(await readFile(new URL("../../migrations/" + migration, import.meta.url), "utf8"));
    for (const id of ["alice", "bob"])
      await db.query('INSERT INTO "user"(id,name,email,"emailVerified","isAnonymous") VALUES($1,$1,$2,FALSE,FALSE)', [id, id + "@example.invalid"]);
    await run({ db, sql: sqlFor(db), tx: (work) => db.transaction((t) => work(sqlFor(t))) });
  } finally {
    await db.close();
    await rm(root, { recursive: true, force: true });
  }
}

const at = (iso: string) => Date.parse(iso);
const SUMMARY: ImportSummary = { at: 0, saved: 2, badFormat: 0, notHere: 0, full: false };
const name = (code: string) => ({ code, name: "股" + code });
const remoteItem = (code: string, note: string | null = null): RemoteItem => ({
  code, name: "股" + code, market: "TWSE", note, addedAt: null, addedDataDate: null, addedClose: null, latest: null, sinceAddedPctRaw: null, tradable: null,
});
const remote = (updatedAt: string, items: RemoteItem[]): TruewaveRemote => ({ updatedAt, generatedAt: null, count: items.length, max: 200, items });

test("saveLinkList replaces the list and keeps earlier fromDates", () => fixture(async ({ tx }) => {
  await tx((sql) => saveLinkList(sql, "alice", [name("2330"), name("2317")], SUMMARY, at("2026-12-01T20:00:00+08:00")));
  const stored = await tx((sql) => saveLinkList(sql, "alice", [name("2330"), name("3037")], SUMMARY, at("2026-12-05T20:00:00+08:00")));
  assert.deepEqual(stored.items.map((item) => [item.code, item.fromDate]), [["2330", "2026-12-01"], ["3037", "2026-12-05"]]);
  const read = await tx((sql) => readTruewaveList(sql, "alice"));
  assert.deepEqual(read?.items.map((item) => [item.code, item.fromDate]), [["2330", "2026-12-01"], ["3037", "2026-12-05"]]);
  assert.equal(read?.source, "link");
  assert.equal(read?.receivedAt, at("2026-12-05T20:00:00+08:00"));
  assert.equal(await tx((sql) => readTruewaveList(sql, "bob")), null);
}));

test("two imports at once leave one row", () => fixture(async ({ db, tx }) => {
  const now = at("2026-12-05T20:00:00+08:00");
  const settled = await Promise.allSettled([
    tx((sql) => saveLinkList(sql, "alice", [name("2330")], SUMMARY, now)),
    tx((sql) => saveLinkList(sql, "alice", [name("2317")], SUMMARY, now)),
  ]);
  assert.ok(settled.every((result) => result.status === "fulfilled"));
  assert.equal(Number((await db.query<{ count: number }>("SELECT count(*) FROM truewave_watchlists")).rows[0]!.count), 1);
}));

test("saveSyncedList reports changed only when codes or notes differ", () => fixture(async ({ tx }) => {
  const first = at("2026-12-01T20:00:00+08:00");
  assert.deepEqual(await tx((sql) => saveSyncedList(sql, "alice", remote("2026-12-01T12:00:00Z", [remoteItem("2330"), remoteItem("2317")]), first)), { changed: true });
  assert.deepEqual(await tx((sql) => saveSyncedList(sql, "alice", remote("2026-12-02T12:00:00Z", [remoteItem("2317"), remoteItem("2330")]), first + 3_600_000)), { changed: false });
  assert.deepEqual(await tx((sql) => saveSyncedList(sql, "alice", remote("2026-12-03T12:00:00Z", [remoteItem("2330", "看"), remoteItem("2317")]), first + 7_200_000)), { changed: true });
  const later = at("2026-12-05T20:00:00+08:00");
  assert.deepEqual(await tx((sql) => saveSyncedList(sql, "alice", remote("2026-12-05T12:00:00Z", [remoteItem("2330", "看"), remoteItem("2317"), remoteItem("3037")]), later)), { changed: true });
  const stored = await tx((sql) => readTruewaveList(sql, "alice"));
  assert.equal(stored?.source, "key");
  assert.equal(stored?.remoteUpdatedAt, "2026-12-05T12:00:00Z");
  assert.deepEqual(stored?.items.map((item) => [item.code, item.fromDate]), [["2330", "2026-12-01"], ["2317", "2026-12-01"], ["3037", "2026-12-05"]]);
}));

test("the key round-trips and never sits in the table as text", () => fixture(async ({ db, tx }) => {
  const key = "wl_" + "a1B2c3D4".repeat(4);
  const now = at("2026-12-05T20:00:00+08:00");
  assert.equal(await tx((sql) => readKey(sql, "alice", "secret-one")), null);
  assert.equal(await tx((sql) => readKeyState(sql, "alice")), null);
  await tx((sql) => saveKey(sql, "alice", key, "secret-one", now));
  const cipher = (await db.query<{ key_ciphertext: string }>("SELECT key_ciphertext FROM truewave_keys WHERE user_id = 'alice'")).rows[0]!.key_ciphertext;
  assert.ok(!cipher.includes(key) && !cipher.includes(key.slice(3)));
  assert.ok(cipher.startsWith("v1."));
  assert.equal(await tx((sql) => readKey(sql, "alice", "secret-one")), key);
  assert.equal(await tx((sql) => readKey(sql, "alice", "secret-two")), null);
  assert.equal(decryptKey("garbage", "secret-one"), null);
  assert.equal(decryptKey(encryptKey(key, "secret-one"), "secret-one"), key);
  assert.notEqual(encryptKey(key, "secret-one"), encryptKey(key, "secret-one"));
  assert.deepEqual(await tx((sql) => readKeyState(sql, "alice")), { status: "ok", checkedAt: now, syncedAt: null });
  await tx((sql) => markKey(sql, "alice", "unauthorized", now + 1000, false));
  assert.deepEqual(await tx((sql) => readKeyState(sql, "alice")), { status: "unauthorized", checkedAt: now + 1000, syncedAt: null });
  await tx((sql) => markKey(sql, "alice", "ok", now + 2000, true));
  assert.deepEqual(await tx((sql) => readKeyState(sql, "alice")), { status: "ok", checkedAt: now + 2000, syncedAt: now + 2000 });
  await tx((sql) => removeKey(sql, "alice"));
  assert.equal(await tx((sql) => readKeyState(sql, "alice")), null);
}));

test("deleting the user deletes both rows", () => fixture(async ({ db, tx }) => {
  const now = at("2026-12-05T20:00:00+08:00");
  await tx((sql) => saveLinkList(sql, "alice", [name("2330")], SUMMARY, now));
  await tx((sql) => saveKey(sql, "alice", "wl_" + "x".repeat(32), "s", now));
  await db.query(`DELETE FROM "user" WHERE id = 'alice'`);
  for (const table of ["truewave_watchlists", "truewave_keys"])
    assert.equal(Number((await db.query<{ count: number }>(`SELECT count(*) FROM ${table}`)).rows[0]!.count), 0);
}));

test("a sync with unchanged content keeps received_at and last_import", () => fixture(async ({ tx }) => {
  const first = at("2026-12-01T20:00:00+08:00");
  const summary = { ...SUMMARY, at: first };
  await tx((sql) => saveLinkList(sql, "alice", [name("2330"), name("2317")], summary, first));
  const items = [remoteItem("2330"), remoteItem("2317")];
  // the first key sync follows a link: received_at moves
  await tx((sql) => saveSyncedList(sql, "alice", remote("2026-12-02T12:00:00Z", items), first + 3_600_000));
  assert.equal((await tx((sql) => readTruewaveList(sql, "alice")))?.receivedAt, first + 3_600_000);
  assert.deepEqual((await tx((sql) => readTruewaveList(sql, "alice")))?.lastImport, summary);
  // unchanged content: received_at stays
  assert.deepEqual(await tx((sql) => saveSyncedList(sql, "alice", remote("2026-12-03T12:00:00Z", items), first + 7_200_000)), { changed: false });
  const kept = await tx((sql) => readTruewaveList(sql, "alice"));
  assert.equal(kept?.receivedAt, first + 3_600_000);
  assert.deepEqual(kept?.lastImport, summary);
  assert.equal(kept?.remoteUpdatedAt, "2026-12-03T12:00:00Z");
  // changed content moves it
  await tx((sql) => saveSyncedList(sql, "alice", remote("2026-12-04T12:00:00Z", [remoteItem("2330")]), first + 10_800_000));
  assert.equal((await tx((sql) => readTruewaveList(sql, "alice")))?.receivedAt, first + 10_800_000);
}));

test("a ciphertext byte flipped is refused", () => {
  const blob = encryptKey("wl_" + "a".repeat(32), "secret-one");
  const raw = Buffer.from(blob.slice(3), "base64url");
  raw[raw.length - 1] ^= 1;
  assert.equal(decryptKey("v1." + raw.toString("base64url"), "secret-one"), null);
});

test("hasWorkingKey is true for ok and error, false for unauthorized and none", () => {
  assert.equal(hasWorkingKey(null), false);
  assert.equal(hasWorkingKey({ status: "ok", checkedAt: null, syncedAt: null }), true);
  assert.equal(hasWorkingKey({ status: "error", checkedAt: null, syncedAt: null }), true);
  assert.equal(hasWorkingKey({ status: "unauthorized", checkedAt: null, syncedAt: null }), false);
});

test("moving a guest list: a working key keeps the account list, an unauthorized key lets the newer guest list win", () => fixture(async ({ db, tx }) => {
  await db.query('INSERT INTO "user"(id,name,email,"emailVerified","isAnonymous") VALUES($1,$1,$2,FALSE,TRUE)', ["guest", "guest@example.invalid"]);
  const old = at("2026-12-01T20:00:00+08:00");
  const newer = at("2026-12-05T20:00:00+08:00");
  await tx((sql) => saveLinkList(sql, "alice", [name("2330")], SUMMARY, old));
  await tx((sql) => saveKey(sql, "alice", "wl_" + "x".repeat(32), "s", old));
  await tx((sql) => saveLinkList(sql, "guest", [name("3037")], SUMMARY, newer));
  await tx((sql) => markKey(sql, "alice", "error", old, false));
  await tx((sql) => moveTruewaveList(sql, "guest", "alice"));
  assert.deepEqual((await tx((sql) => readTruewaveList(sql, "alice")))?.items.map((i) => i.code), ["2330"]);
  await tx((sql) => markKey(sql, "alice", "unauthorized", old, false));
  await tx((sql) => moveTruewaveList(sql, "guest", "alice"));
  assert.deepEqual((await tx((sql) => readTruewaveList(sql, "alice")))?.items.map((i) => i.code), ["3037"]);
  assert.equal(await tx((sql) => readTruewaveList(sql, "guest")), null);
}));
