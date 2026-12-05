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

async function fixture(run: (tools: { deps: TruewaveDeps; sql: Sql; calls: string[]; set: (codes: string[]) => void; mode: { kind: "ok" | "unauthorized" | "error"; noStocks: boolean } }) => Promise<void>) {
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
    const mode = { kind: "ok" as "ok" | "unauthorized" | "error", noStocks: false };
    const deps: TruewaveDeps = {
      read: () => sql,
      transaction: (work) => db.transaction((t) => work(sqlFor(t))),
      secret: SECRET,
      now: () => NOW,
      fetchList: async (key) => {
        calls.push(key);
        return mode.kind === "ok" ? { kind: "ok", remote: remote(remoteCodes) } : mode.kind === "unauthorized" ? { kind: "unauthorized" } : { kind: "error", status: 503 };
      },
      log: () => {},
      stocks: async () => mode.noStocks ? new Map() : new Map([["2330", "台積電"], ["3037", "欣興"], ["2317", "鴻海"]]),
    };
    await run({ deps, sql, calls, mode, set: (codes) => { remoteCodes = codes; } });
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
  for (const input of [{ action: "setKey", key: KEY }, { action: "removeKey" }])
    await assert.rejects(serveTruewave(deps, guest, post(input)), (error) =>
      error instanceof MorningError && error.status === 403 && error.message === "請先登入學員帳號");
  assert.equal(calls.length, 0);
  const imported = await serveTruewave(deps, guest, post({ action: "import", codes: ["2330"] })) as { ok: boolean };
  assert.equal(imported.ok, true);
  assert.deepEqual(await serveTruewave(deps, guest, post({ action: "sync" })),
    { ok: true, changed: false, summary: { count: 1, keySet: false, status: "none" } });
  assert.equal(calls.length, 0);
}));

for (const kind of ["unauthorized", "error"] as const)
  test(`import falls back to the link when the sync is ${kind} and no key list is stored`, () => fixture(async ({ deps, sql, calls, mode }) => {
    await saveKey(sql, "alice", KEY, SECRET, NOW - 5_000_000);
    mode.kind = kind;
    const result = await serveTruewave(deps, alice, post({ action: "import", codes: ["2330", "3037"] })) as { synced: boolean; summary: { saved: number } };
    assert.equal(result.synced, false);
    assert.equal(result.summary.saved, 2);
    assert.equal(calls.length, 1);
    const list = await readTruewaveList(sql, "alice");
    assert.equal(list?.source, "link");
    assert.deepEqual(list?.items.map((item) => item.code), ["2330", "3037"]);
  }));

test("a key checked under 60 seconds ago is not hammered by link imports", () => fixture(async ({ deps, sql, calls }) => {
  await saveKey(sql, "alice", KEY, SECRET, NOW - 10_000);
  const result = await serveTruewave(deps, alice, post({ action: "import", codes: ["2330"] })) as { synced: boolean };
  assert.equal(result.synced, false);
  assert.equal(calls.length, 0);
  assert.deepEqual((await readTruewaveList(sql, "alice"))?.items.map((item) => item.code), ["2330"]);
}));

// Ruling R14: a link never truncates a complete key list. 65 codes on truewave, the link carries the newest 50.
const sixtyFive = Array.from({ length: 65 }, (_, index) => String(2000 + index));
const linkOf50 = sixtyFive.slice(15);
const listCodes = async (sql: Sql) => (await readTruewaveList(sql, "alice"))?.items.map((item) => item.code);

test("a link right after a fresh key sync keeps the key list and calls nobody (R14)", () => fixture(async ({ deps, sql, calls, set }) => {
  set(sixtyFive);
  await serveTruewave(deps, alice, post({ action: "setKey", key: KEY }));
  const before = await readTruewaveList(sql, "alice");
  assert.equal(before?.items.length, 65);
  const tenSecondsLater = { ...deps, now: () => NOW + 10_000 };
  const result = await serveTruewave(tenSecondsLater, alice, post({ action: "import", codes: linkOf50, full: true }));
  assert.deepEqual(result, { ok: true, synced: true, count: 65 });
  assert.equal(calls.length, 1, "only the setKey call");
  assert.deepEqual(await readTruewaveList(sql, "alice"), before, "nothing written");
}));

test("a sync error keeps a stored key list (R14)", () => fixture(async ({ deps, sql, calls, mode, set }) => {
  set(sixtyFive);
  const earlier = { ...deps, now: () => NOW - 5_000_000 };
  await serveTruewave(earlier, alice, post({ action: "setKey", key: KEY }));
  const before = await readTruewaveList(sql, "alice");
  mode.kind = "error";
  const result = await serveTruewave(deps, alice, post({ action: "import", codes: linkOf50, full: true }));
  assert.deepEqual(result, { ok: true, synced: false, kept: true });
  assert.equal(calls.length, 2, "setKey, then one forced sync");
  assert.deepEqual(await readTruewaveList(sql, "alice"), before, "the list is not written");
  // The key was just marked 'error' (checked now): another link a few seconds later neither calls nor writes.
  const result2 = await serveTruewave({ ...deps, now: () => NOW + 5_000 }, alice, post({ action: "import", codes: ["2330"] }));
  assert.deepEqual(result2, { ok: true, synced: false, kept: true });
  assert.equal(calls.length, 2);
  assert.deepEqual(await listCodes(sql), sixtyFive);
}));

test("an unauthorized key lets the link replace the key list (R14)", () => fixture(async ({ deps, sql, mode, set }) => {
  set(sixtyFive);
  await serveTruewave({ ...deps, now: () => NOW - 5_000_000 }, alice, post({ action: "setKey", key: KEY }));
  mode.kind = "unauthorized";
  const result = await serveTruewave(deps, alice, post({ action: "import", codes: ["2330", "3037"] })) as { synced: boolean; summary: { saved: number } };
  assert.equal(result.synced, false);
  assert.equal(result.summary.saved, 2);
  const list = await readTruewaveList(sql, "alice");
  assert.equal(list?.source, "link");
  assert.deepEqual(list?.items.map((item) => item.code), ["2330", "3037"]);
}));

test("a working key over a link list (after a 401, then an outage) still takes the newer link (R14)", () => fixture(async ({ deps, sql, mode }) => {
  await serveTruewave(deps, alice, post({ action: "import", codes: ["2317"] }));
  await saveKey(sql, "alice", KEY, SECRET, NOW - 5_000_000);
  mode.kind = "error";
  const result = await serveTruewave(deps, alice, post({ action: "import", codes: ["2330", "3037"] })) as { synced: boolean; kept?: boolean };
  assert.equal(result.synced, false);
  assert.equal(result.kept, undefined);
  assert.deepEqual(await listCodes(sql), ["2330", "3037"]);
}));

test("GET says 上市 for link stocks the site has (B4)", () => fixture(async ({ deps, set }) => {
  await serveTruewave(deps, alice, post({ action: "import", codes: ["2330", "6488"] }));
  const linkPage = await serveTruewave(deps, alice, { method: "GET" }) as { items: { code: string; market: string | null }[] };
  assert.deepEqual(linkPage.items.map((item) => [item.code, item.market]), [["2330", "TWSE"]]);
  // A keyed list: truewave's market for stocks the site lacks, 上市 for the ones it has, unknown otherwise.
  set(["2330", "6488", "00878"]);
  const fetchList = async () => ({
    kind: "ok" as const,
    remote: { ...remote(["2330", "6488", "00878"]), items: remote(["2330", "6488", "00878"]).items.map((item) =>
      item.code === "6488" ? { ...item, market: "OTC" as const } : item.code === "00878" ? { ...item, market: null } : { ...item, market: null }) },
  });
  await serveTruewave({ ...deps, fetchList }, alice, post({ action: "setKey", key: KEY }));
  const keyPage = await serveTruewave(deps, alice, { method: "GET" }) as { items: { code: string; market: string | null }[] };
  assert.deepEqual(keyPage.items.map((item) => [item.code, item.market]), [["2330", "TWSE"], ["6488", "OTC"], ["00878", null]]);
}));

test("import writes nothing when the market data is unreadable or the link is all malformed", () => fixture(async ({ deps, sql, mode }) => {
  mode.noStocks = true;
  await assert.rejects(serveTruewave(deps, alice, post({ action: "import", codes: ["2330"] })), (error) => error instanceof MorningError && error.status === 503);
  mode.noStocks = false;
  await assert.rejects(serveTruewave(deps, alice, post({ action: "import", codes: [], badFormat: 3 })), (error) => error instanceof MorningError && error.status === 400);
  assert.equal(await readTruewaveList(sql, "alice"), null);
  const empty = await serveTruewave(deps, alice, post({ action: "import", codes: [], badFormat: 0 })) as { summary: { saved: number } };
  assert.equal(empty.summary.saved, 0);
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
