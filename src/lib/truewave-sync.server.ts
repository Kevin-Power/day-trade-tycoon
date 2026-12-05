import type { Sql } from "./db.ts";
import { fetchTruewaveList } from "./truewave-client.server.ts";
import {
  markKey, readKey, readKeyState, saveKey, saveSyncedList, type KeyState,
} from "./truewave-store.server.ts";
import { normalizeKey, TRUEWAVE_KEY } from "./truewave.ts";

export const SYNC_EVERY_MS = 600_000;

export type SyncDeps = {
  read: () => Sql | Promise<Sql>;
  transaction: <T>(work: (sql: Sql) => Promise<T>) => Promise<T>;
  secret: string;
  now: () => number;
  fetchList?: typeof fetchTruewaveList;
  /** One line per call: `truewave sync <status> <ms>`. Never a key or a body. */
  log?: (line: string) => void;
};
export type SyncResult = { ran: boolean; changed: boolean; status: KeyState["status"] | "none" };
export type SetKeyResult = { ok: true; count: number } | { ok: false; reason: "format" | "unauthorized" | "unreachable" };

// One sync at a time per member; the network call is never made inside a transaction (PGlite holds its lock for the whole of one).
const inFlight = new Map<string, Promise<SyncResult>>();

async function runSync(deps: SyncDeps, userId: string, force: boolean): Promise<SyncResult> {
  const started = Date.now();
  const log = deps.log ?? ((line: string) => console.info(line));
  const sql = await deps.read();
  const state = await readKeyState(sql, userId);
  if (!state) return { ran: false, changed: false, status: "none" };
  const now = deps.now();
  if (!force && state.checkedAt !== null && now - state.checkedAt < SYNC_EVERY_MS)
    return { ran: false, changed: false, status: state.status };
  const key = await readKey(sql, userId, deps.secret);
  if (key === null) {
    await deps.transaction((tx) => markKey(tx, userId, "unauthorized", now, false));
    log(`truewave sync unauthorized ${Date.now() - started}`);
    return { ran: false, changed: false, status: "unauthorized" };
  }
  const result = await (deps.fetchList ?? fetchTruewaveList)(key);
  const status: KeyState["status"] = result.kind === "ok" ? "ok" : result.kind === "unauthorized" ? "unauthorized" : "error";
  const outcome = await deps.transaction(async (tx) => {
    // The member may have replaced or removed the key while we waited for Truewave.
    if ((await readKey(tx, userId, deps.secret)) !== key) return null;
    if (result.kind === "ok") {
      const { changed } = await saveSyncedList(tx, userId, result.remote, now);
      await markKey(tx, userId, "ok", now, true);
      return { changed };
    }
    await markKey(tx, userId, status, now, false);
    return { changed: false };
  });
  log(`truewave sync ${status} ${Date.now() - started}`);
  if (outcome === null) return { ran: true, changed: false, status: (await readKeyState(await deps.read(), userId))?.status ?? "none" };
  return { ran: true, changed: outcome.changed, status };
}

export function syncTruewave(deps: SyncDeps, userId: string, options: { force?: boolean } = {}): Promise<SyncResult> {
  const force = options.force === true;
  const existing = inFlight.get(userId);
  // A forced call that joined a run which was throttled must still reach Truewave: it runs again after that run.
  if (existing) return force ? existing.then((result) => (result.ran ? result : syncTruewave(deps, userId, { force: true }))) : existing;
  const promise = runSync(deps, userId, force).finally(() => {
    inFlight.delete(userId);
  });
  inFlight.set(userId, promise);
  return promise;
}

/** Checks the key against Truewave first; nothing is stored unless Truewave answers with the list. */
export async function setTruewaveKey(deps: SyncDeps, userId: string, rawKey: string): Promise<SetKeyResult> {
  const key = normalizeKey(rawKey);
  if (!TRUEWAVE_KEY.test(key)) return { ok: false, reason: "format" };
  const started = Date.now();
  const log = deps.log ?? ((line: string) => console.info(line));
  const result = await (deps.fetchList ?? fetchTruewaveList)(key);
  if (result.kind !== "ok") {
    log(`truewave sync ${result.kind === "unauthorized" ? "unauthorized" : "error"} ${Date.now() - started}`);
    return { ok: false, reason: result.kind === "unauthorized" ? "unauthorized" : "unreachable" };
  }
  const now = deps.now();
  await deps.transaction(async (tx) => {
    await saveKey(tx, userId, key, deps.secret, now);
    await saveSyncedList(tx, userId, result.remote, now);
    await markKey(tx, userId, "ok", now, true);
  });
  log(`truewave sync ok ${Date.now() - started}`);
  return { ok: true, count: result.remote.items.length };
}
