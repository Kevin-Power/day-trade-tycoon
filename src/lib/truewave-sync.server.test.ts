import test from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { PGlite } from "@electric-sql/pglite";
import { fetchTruewaveList } from "./truewave-client.server.ts";
import { SYNC_EVERY_MS, setTruewaveKey, syncTruewave, type SyncDeps } from "./truewave-sync.server.ts";
import { readKey, readKeyState, readTruewaveList, saveKey, saveLinkList } from "./truewave-store.server.ts";
import type { Sql } from "./db.ts";

const KEY = "wl_" + "a1B2c3D4".repeat(4);
const SECRET = "test-secret";
const NOW = Date.parse("2026-12-05T20:00:00+08:00");
const remoteBody = (codes: string[]) => ({
  updatedAt: "2026-12-05T12:00:00Z", count: codes.length, max: 200,
  items: codes.map((code) => ({ code, name: "股" + code, market: "TWSE", note: null })),
});

function sqlFor(db: { query: <T>(query: string, params?: unknown[]) => Promise<{ rows: T[] }> }): Sql {
  const sql = (async <T>(strings: TemplateStringsArray, ...values: unknown[]) =>
    (await db.query<T>(strings.reduce((text, part, index) => text + (index ? `$${index}` : "") + part, ""), values)).rows) as Sql;
  sql.query = async <T>(query: string, params?: unknown[]) => (await db.query<T>(query, params)).rows;
  return sql;
}

type Fake = { status: number; body: unknown; delayMs: number };

async function fixture(run: (tools: { deps: SyncDeps; sql: Sql; fake: Fake; seen: IncomingMessage[]; clock: { now: number } }) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "truewave-sync-test-"));
  const db = new PGlite({ dataDir: join(root, "pglite") });
  const fake: Fake = { status: 200, body: remoteBody(["2330", "2317"]), delayMs: 0 };
  const seen: IncomingMessage[] = [];
  const server = createServer((request, response) => {
    seen.push(request);
    setTimeout(() => {
      response.writeHead(fake.status, { "content-type": "application/json" });
      response.end(JSON.stringify(fake.body));
    }, fake.delayMs);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/ext/watchlist`;
  try {
    for (const migration of ["0001_auth.sql", "0003_classroom.sql", "0007_morning_replay.sql", "0008_anonymous_users.sql", "0009_daily_questions.sql", "0012_truewave.sql"])
      await db.exec(await readFile(new URL("../../migrations/" + migration, import.meta.url), "utf8"));
    await db.query('INSERT INTO "user"(id,name,email,"emailVerified","isAnonymous") VALUES($1,$1,$2,FALSE,FALSE)', ["alice", "alice@example.invalid"]);
    const sql = sqlFor(db);
    const clock = { now: NOW };
    const deps: SyncDeps = {
      read: () => sql,
      transaction: (work) => db.transaction((t) => work(sqlFor(t))),
      secret: SECRET,
      now: () => clock.now,
      fetchList: (key, options) => fetchTruewaveList(key, { ...options, base }),
      log: () => {},
    };
    await run({ deps, sql, fake, seen, clock });
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await db.close();
    await rm(root, { recursive: true, force: true });
  }
}

test("no key: nothing runs and nothing is called", () => fixture(async ({ deps, seen }) => {
  assert.deepEqual(await syncTruewave(deps, "alice"), { ran: false, changed: false, status: "none" });
  assert.equal(seen.length, 0);
}));

test("sync throttles to once in 10 minutes unless forced", () => fixture(async ({ deps, sql, seen, clock }) => {
  await saveKey(sql, "alice", KEY, SECRET, NOW - 2 * SYNC_EVERY_MS);
  const first = await syncTruewave(deps, "alice");
  assert.deepEqual(first, { ran: true, changed: true, status: "ok" });
  assert.deepEqual(await syncTruewave(deps, "alice"), { ran: false, changed: false, status: "ok" });
  assert.equal(seen.length, 1);
  assert.equal(seen[0]!.headers.authorization, `Bearer ${KEY}`);
  assert.equal((await syncTruewave(deps, "alice", { force: true })).ran, true);
  assert.equal(seen.length, 2);
  clock.now = NOW + SYNC_EVERY_MS + 1;
  const later = await syncTruewave(deps, "alice");
  assert.deepEqual(later, { ran: true, changed: false, status: "ok" });
  assert.equal(seen.length, 3);
  const list = await readTruewaveList(sql, "alice");
  assert.equal(list?.source, "key");
  assert.deepEqual(list?.items.map((item) => item.code), ["2330", "2317"]);
  assert.equal((await readKeyState(sql, "alice"))?.syncedAt, NOW + SYNC_EVERY_MS + 1);
}));

test("concurrent syncs make one call", () => fixture(async ({ deps, sql, fake, seen }) => {
  await saveKey(sql, "alice", KEY, SECRET, NOW - 2 * SYNC_EVERY_MS);
  fake.delayMs = 100;
  const results = await Promise.all([syncTruewave(deps, "alice"), syncTruewave(deps, "alice"), syncTruewave(deps, "alice")]);
  assert.equal(seen.length, 1);
  assert.ok(results.every((result) => result.ran && result.status === "ok"));
}));

test("a 401 marks the key and keeps the list", () => fixture(async ({ deps, sql, fake }) => {
  await saveKey(sql, "alice", KEY, SECRET, NOW - 2 * SYNC_EVERY_MS);
  await syncTruewave(deps, "alice");
  fake.status = 401;
  fake.body = { error: "revoked" };
  assert.deepEqual(await syncTruewave(deps, "alice", { force: true }), { ran: true, changed: false, status: "unauthorized" });
  assert.equal((await readKeyState(sql, "alice"))?.status, "unauthorized");
  assert.deepEqual((await readTruewaveList(sql, "alice"))?.items.map((item) => item.code), ["2330", "2317"]);
}));

test("a Truewave outage marks the key error and keeps the list", () => fixture(async ({ deps, sql, fake }) => {
  await saveKey(sql, "alice", KEY, SECRET, NOW - 2 * SYNC_EVERY_MS);
  await syncTruewave(deps, "alice");
  fake.status = 502;
  assert.deepEqual(await syncTruewave(deps, "alice", { force: true }), { ran: true, changed: false, status: "error" });
  assert.equal((await readKeyState(sql, "alice"))?.status, "error");
  assert.equal((await readTruewaveList(sql, "alice"))?.items.length, 2);
}));

test("setTruewaveKey refuses a bad format without calling Truewave", () => fixture(async ({ deps, sql, seen }) => {
  assert.deepEqual(await setTruewaveKey(deps, "alice", "not-a-key"), { ok: false, reason: "format" });
  assert.deepEqual(await setTruewaveKey(deps, "alice", ""), { ok: false, reason: "format" });
  assert.equal(seen.length, 0);
  assert.equal(await readKeyState(sql, "alice"), null);
}));

test("setTruewaveKey stores nothing on a 401 or a 502", () => fixture(async ({ deps, sql, fake }) => {
  fake.status = 401;
  assert.deepEqual(await setTruewaveKey(deps, "alice", KEY), { ok: false, reason: "unauthorized" });
  fake.status = 502;
  assert.deepEqual(await setTruewaveKey(deps, "alice", KEY), { ok: false, reason: "unreachable" });
  assert.equal(await readKeyState(sql, "alice"), null);
  assert.equal(await readTruewaveList(sql, "alice"), null);
}));

test("setTruewaveKey on a 200 stores the key and the list from the key", () => fixture(async ({ deps, sql, seen }) => {
  await saveLinkList(sql, "alice", [{ code: "9999", name: "x" }], { at: 0, saved: 1, badFormat: 0, notHere: 0, full: false }, NOW - 86_400_000);
  assert.deepEqual(await setTruewaveKey(deps, "alice", `  Bearer ${KEY}\n`), { ok: true, count: 2 });
  assert.equal(seen[0]!.headers.authorization, `Bearer ${KEY}`);
  assert.equal(await readKey(sql, "alice", SECRET), KEY);
  assert.deepEqual(await readKeyState(sql, "alice"), { status: "ok", checkedAt: NOW, syncedAt: NOW });
  const list = await readTruewaveList(sql, "alice");
  assert.equal(list?.source, "key");
  assert.deepEqual(list?.items.map((item) => item.code), ["2330", "2317"]);
}));

test("a key replaced while a sync is in flight is not overwritten by the old result", () => fixture(async ({ deps, sql, fake }) => {
  await saveKey(sql, "alice", KEY, SECRET, NOW - 2 * SYNC_EVERY_MS);
  fake.delayMs = 150;
  const pending = syncTruewave(deps, "alice");
  await new Promise((resolve) => setTimeout(resolve, 50));
  await saveKey(sql, "alice", "wl_" + "z".repeat(32), SECRET, NOW);
  await pending;
  assert.equal(await readKey(sql, "alice", SECRET), "wl_" + "z".repeat(32));
  assert.equal(await readTruewaveList(sql, "alice"), null);
  assert.equal((await readKeyState(sql, "alice"))?.syncedAt, null);
}));

test("an undecryptable key is marked unauthorized without a call", () => fixture(async ({ deps, sql, seen }) => {
  await saveKey(sql, "alice", KEY, "another-secret", NOW - 2 * SYNC_EVERY_MS);
  assert.deepEqual(await syncTruewave(deps, "alice"), { ran: false, changed: false, status: "unauthorized" });
  assert.equal(seen.length, 0);
  assert.equal((await readKeyState(sql, "alice"))?.status, "unauthorized");
}));

test("a throttled sync and a forced sync started together make exactly one call", () => fixture(async ({ deps, sql, seen }) => {
  await saveKey(sql, "alice", KEY, SECRET, NOW); // just checked: a plain sync is throttled
  const [plain, forced] = await Promise.all([syncTruewave(deps, "alice"), syncTruewave(deps, "alice", { force: true })]);
  assert.equal(plain.ran, false);
  assert.equal(forced.ran, true);
  assert.equal(seen.length, 1);
}));

test("a 200 with only unusable items is an error and the stored list stays", () => fixture(async ({ deps, sql, fake }) => {
  await saveKey(sql, "alice", KEY, SECRET, NOW - 2 * SYNC_EVERY_MS);
  await syncTruewave(deps, "alice");
  fake.body = { items: [{ symbol: "2330" }] };
  assert.deepEqual(await syncTruewave(deps, "alice", { force: true }), { ran: true, changed: false, status: "error" });
  assert.deepEqual((await readTruewaveList(sql, "alice"))?.items.map((item) => item.code), ["2330", "2317"]);
}));
