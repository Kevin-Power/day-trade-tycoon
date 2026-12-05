import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { PGlite } from "@electric-sql/pglite";
import type { Sql } from "./db.ts";
import { MorningError } from "./morning-engine.ts";
import { serveTruewave, type TruewaveDeps } from "./truewave-api.server.ts";
import { readTruewaveList, saveKey } from "./truewave-store.server.ts";

const KEY = "wl_" + "a1B2c3D4".repeat(4);
const SECRET = "test-secret";
const NOW = Date.parse("2026-12-05T20:00:00+08:00");
const remote = (codes: string[]) => ({
  updatedAt: "2026-12-05T12:00:00Z", generatedAt: null, count: codes.length, max: 200,
  items: codes.map((code) => ({
    code, name: "股" + code, market: "TWSE" as const, note: null, addedAt: null, addedDataDate: null,
    addedClose: null, latest: null, sinceAddedPctRaw: null, tradable: null,
  })),
});

function sqlFor(db: { query: <T>(query: string, params?: unknown[]) => Promise<{ rows: T[] }> }): Sql {
  const sql = (async <T>(strings: TemplateStringsArray, ...values: unknown[]) =>
    (await db.query<T>(strings.reduce((text, part, index) => text + (index ? `$${index}` : "") + part, ""), values)).rows) as Sql;
  sql.query = async <T>(query: string, params?: unknown[]) => (await db.query<T>(query, params)).rows;
  return sql;
}

async function fixture(run: (tools: { deps: TruewaveDeps; sql: Sql; calls: string[]; set: (codes: string[]) => void }) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "truewave-api-test-"));
  const db = new PGlite({ dataDir: join(root, "pglite") });
  try {
    for (const migration of ["0001_auth.sql", "0003_classroom.sql", "0007_morning_replay.sql", "0008_anonymous_users.sql", "0009_daily_questions.sql", "0012_truewave.sql"])
      await db.exec(await readFile(new URL("../../migrations/" + migration, import.meta.url), "utf8"));
    for (const id of ["alice", "guest1"])
      await db.query('INSERT INTO "user"(id,name,email,"emailVerified","isAnonymous") VALUES($1,$1,$2,FALSE,FALSE)', [id, id + "@example.invalid"]);
    const sql = sqlFor(db);
    const calls: string[] = [];
    let remoteCodes = ["2330", "2317"];
    const deps: TruewaveDeps = {
      read: () => sql,
      transaction: (work) => db.transaction((t) => work(sqlFor(t))),
      secret: SECRET,
      now: () => NOW,
      fetchList: async (key) => { calls.push(key); return { kind: "ok", remote: remote(remoteCodes) }; },
      log: () => {},
      stocks: async () => new Map([["2330", "台積電"], ["3037", "欣興"], ["2317", "鴻海"]]),
    };
    await run({ deps, sql, calls, set: (codes) => { remoteCodes = codes; } });
  } finally {
    await db.close();
    await rm(root, { recursive: true, force: true });
  }
}

const alice = { id: "alice", guest: false };
const post = (input: unknown) => ({ method: "POST" as const, input });

test("import keeps listed codes and counts the rest", () => fixture(async ({ deps, sql }) => {
  const result = await serveTruewave(deps, alice, post({ action: "import", codes: ["2330", "3037", "6488", "00878"], badFormat: 1, full: true })) as
    { ok: boolean; synced: boolean; summary: { saved: number; notHere: number; badFormat: number; full: boolean; at: number }; fromDate: string };
  assert.equal(result.ok, true);
  assert.equal(result.synced, false);
  assert.equal(result.summary.saved, 2);
  assert.equal(result.summary.notHere, 2);
  assert.equal(result.summary.badFormat, 1);
  assert.equal(result.summary.full, true);
  assert.equal(result.summary.at, NOW);
  assert.equal(result.fromDate, "2026-12-05");
  assert.deepEqual((await readTruewaveList(sql, "alice"))?.items.map((item) => item.code), ["2330", "3037"]);
}));

test("import refuses more than 50 or a bad code with 400", () => fixture(async ({ deps }) => {
  const bad = async (input: unknown) => {
    await assert.rejects(serveTruewave(deps, alice, post(input)), (error) => error instanceof MorningError && error.status === 400);
  };
  await bad({ action: "import", codes: Array.from({ length: 51 }, (_, index) => String(1000 + index)) });
  await bad({ action: "import", codes: ["2330", "abc"] });
  await bad({ action: "import", codes: "2330" });
  await bad({ action: "import", codes: [2330] });
  await bad({ action: "import", codes: ["2330"], badFormat: -1 });
  await bad({ action: "import", codes: ["2330"], badFormat: 1001 });
  await bad({ action: "import", codes: ["2330"], full: "yes" });
  await bad({ action: "nope" });
  await bad(null);
}));

test("import with a working key syncs instead", () => fixture(async ({ deps, sql, calls }) => {
  await saveKey(sql, "alice", KEY, SECRET, NOW - 5_000_000);
  const result = await serveTruewave(deps, alice, post({ action: "import", codes: ["2330"] }));
  assert.deepEqual(result, { ok: true, synced: true, count: 2 });
  assert.equal(calls.length, 1);
  assert.equal((await readTruewaveList(sql, "alice"))?.source, "key");
}));

test("a guest cannot set a key", () => fixture(async ({ deps, calls }) => {
  const guest = { id: "guest1", guest: true };
  for (const input of [{ action: "setKey", key: KEY }, { action: "sync" }, { action: "removeKey" }])
    await assert.rejects(serveTruewave(deps, guest, post(input)), (error) =>
      error instanceof MorningError && error.status === 403 && error.message === "請先登入學員帳號");
  assert.equal(calls.length, 0);
  const imported = await serveTruewave(deps, guest, post({ action: "import", codes: ["2330"] })) as { ok: boolean };
  assert.equal(imported.ok, true);
}));

test("setKey, sync and removeKey dispatch", () => fixture(async ({ deps, sql, calls }) => {
  assert.deepEqual(await serveTruewave(deps, alice, post({ action: "setKey", key: "Bearer " + KEY })), { ok: true, count: 2 });
  assert.deepEqual(await serveTruewave(deps, alice, post({ action: "setKey", key: "bad" })), { ok: false, reason: "format" });
  await assert.rejects(serveTruewave(deps, alice, post({ action: "setKey", key: "x".repeat(601) })), (error) => error instanceof MorningError && error.status === 400);
  const sync = await serveTruewave(deps, alice, post({ action: "sync" })) as { ok: boolean; changed: boolean; summary: { count: number; keySet: boolean; status: string } };
  assert.equal(sync.ok, true);
  assert.deepEqual(sync.summary, { count: 2, keySet: true, status: "ok" });
  assert.equal(calls.length, 1);
  assert.deepEqual(await serveTruewave(deps, alice, post({ action: "removeKey" })), { ok: true });
  const page = await serveTruewave(deps, alice, { method: "GET" }) as { key: unknown };
  assert.equal(page.key, null);
  assert.equal((await readTruewaveList(sql, "alice"))?.items.length, 2);
}));

test("GET never returns the key", () => fixture(async ({ deps }) => {
  await serveTruewave(deps, alice, post({ action: "setKey", key: KEY }));
  const page = await serveTruewave(deps, alice, { method: "GET" });
  const text = JSON.stringify(page);
  assert.ok(!text.includes(KEY));
  assert.ok(!text.includes(KEY.slice(3)));
  assert.ok(!/ciphertext/i.test(text));
}));

test("GET marks codes without data", () => fixture(async ({ deps, set }) => {
  set(["2330", "6488"]);
  await serveTruewave(deps, alice, post({ action: "setKey", key: KEY }));
  const page = await serveTruewave(deps, alice, { method: "GET" }) as
    { guest: boolean; source: string; items: { code: string; here: boolean; name: string | null; fromDate: string }[]; key: { status: string } };
  assert.equal(page.guest, false);
  assert.equal(page.source, "key");
  assert.equal(page.key.status, "ok");
  assert.deepEqual(page.items.map((item) => [item.code, item.here]), [["2330", true], ["6488", false]]);
  assert.equal(page.items[0]!.fromDate, "2026-12-05");
}));

test("GET with no list gives an empty page", () => fixture(async ({ deps }) => {
  const page = await serveTruewave(deps, { id: "guest1", guest: true }, { method: "GET" });
  assert.deepEqual(page, { guest: true, source: null, receivedAt: null, remoteUpdatedAt: null, items: [], key: null, lastImport: null });
}));
