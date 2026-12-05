import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import type { Sql } from "./db.ts";
import {
  mergeFromDates, sameListContent, taipeiFromDate,
  type ImportSummary, type TruewaveItem, type TruewaveRemote,
} from "./truewave.ts";

export type StoredList = {
  source: "link" | "key";
  items: TruewaveItem[];
  receivedAt: number;
  remoteUpdatedAt: string | null;
  lastImport: ImportSummary | null;
};
export type KeyState = { status: "ok" | "unauthorized" | "error"; checkedAt: number | null; syncedAt: number | null };

type ListRow = {
  source: "link" | "key";
  items: TruewaveItem[];
  received_at: Date | string;
  remote_updated_at: string | null;
  last_import: ImportSummary | null;
};

const ms = (value: Date | string | null): number | null => (value === null ? null : new Date(value).getTime());

function toStored(row: ListRow): StoredList {
  return {
    source: row.source,
    items: row.items,
    receivedAt: ms(row.received_at) ?? 0,
    remoteUpdatedAt: row.remote_updated_at,
    lastImport: row.last_import,
  };
}

export async function readTruewaveList(sql: Sql, userId: string): Promise<StoredList | null> {
  const rows = await sql<ListRow>`
    SELECT source, items, received_at, remote_updated_at, last_import
    FROM truewave_watchlists WHERE user_id = ${userId}`;
  return rows[0] ? toStored(rows[0]) : null;
}

async function previousItems(sql: Sql, userId: string): Promise<TruewaveItem[]> {
  const rows = await sql<{ items: TruewaveItem[] }>`SELECT items FROM truewave_watchlists WHERE user_id = ${userId}`;
  return rows[0]?.items ?? [];
}

/** A link replaces the whole list; codes already on it keep their earlier fromDate. */
export async function saveLinkList(
  sql: Sql,
  userId: string,
  codes: readonly { code: string; name: string }[],
  summary: ImportSummary,
  now: number,
): Promise<StoredList> {
  const items = mergeFromDates(await previousItems(sql, userId), codes.map(({ code, name }) => ({ code, name })), taipeiFromDate(now));
  const rows = await sql<ListRow>`
    INSERT INTO truewave_watchlists(user_id, source, items, received_at, remote_updated_at, last_import, updated_at)
    VALUES (${userId}, 'link', ${JSON.stringify(items)}::jsonb, ${new Date(now)}, NULL, ${JSON.stringify(summary)}::jsonb, NOW())
    ON CONFLICT (user_id) DO UPDATE SET
      source = 'link', items = EXCLUDED.items, received_at = EXCLUDED.received_at,
      remote_updated_at = NULL, last_import = EXCLUDED.last_import, updated_at = NOW()
    RETURNING source, items, received_at, remote_updated_at, last_import`;
  return toStored(rows[0]!);
}

/**
 * Stores a list read with the member's key. `changed` looks at codes and notes only, never at updatedAt.
 * received_at moves only when the content changed or the stored list came from a link; last_import is never cleared.
 */
export async function saveSyncedList(sql: Sql, userId: string, remote: TruewaveRemote, now: number): Promise<{ changed: boolean }> {
  const rows = await sql<{ items: TruewaveItem[]; source: "link" | "key" }>`SELECT items, source FROM truewave_watchlists WHERE user_id = ${userId}`;
  const previous = rows[0]?.items ?? [];
  const items = mergeFromDates(previous, remote.items, taipeiFromDate(now));
  const changed = !sameListContent(previous, remote.items);
  const moveReceived = changed || rows[0]?.source !== "key";
  await sql`
    INSERT INTO truewave_watchlists(user_id, source, items, received_at, remote_updated_at, last_import, updated_at)
    VALUES (${userId}, 'key', ${JSON.stringify(items)}::jsonb, ${new Date(now)}, ${remote.updatedAt}, NULL, NOW())
    ON CONFLICT (user_id) DO UPDATE SET
      source = 'key', items = EXCLUDED.items,
      received_at = CASE WHEN ${moveReceived} THEN EXCLUDED.received_at ELSE truewave_watchlists.received_at END,
      remote_updated_at = EXCLUDED.remote_updated_at, updated_at = NOW()`;
  return { changed };
}

// ---------- key ----------

/** A key that Truewave has not rejected; 'error' is only a temporary Truewave outage. */
export function hasWorkingKey(state: KeyState | null): boolean {
  return state !== null && state.status !== "unauthorized";
}

export async function readKeyState(sql: Sql, userId: string): Promise<KeyState | null> {
  const rows = await sql<{ status: KeyState["status"]; checked_at: Date | string | null; synced_at: Date | string | null }>`
    SELECT status, checked_at, synced_at FROM truewave_keys WHERE user_id = ${userId}`;
  const row = rows[0];
  return row ? { status: row.status, checkedAt: ms(row.checked_at), syncedAt: ms(row.synced_at) } : null;
}

/** The plain key, or null when there is none or it cannot be decrypted (for example the secret changed). */
export async function readKey(sql: Sql, userId: string, secret: string): Promise<string | null> {
  const rows = await sql<{ key_ciphertext: string }>`SELECT key_ciphertext FROM truewave_keys WHERE user_id = ${userId}`;
  return rows[0] ? decryptKey(rows[0].key_ciphertext, secret) : null;
}

export async function saveKey(sql: Sql, userId: string, key: string, secret: string, now: number): Promise<void> {
  const blob = encryptKey(key, secret);
  await sql`
    INSERT INTO truewave_keys(user_id, key_ciphertext, status, checked_at, synced_at)
    VALUES (${userId}, ${blob}, 'ok', ${new Date(now)}, NULL)
    ON CONFLICT (user_id) DO UPDATE SET
      key_ciphertext = EXCLUDED.key_ciphertext, status = 'ok', checked_at = EXCLUDED.checked_at, synced_at = NULL`;
}

export async function markKey(sql: Sql, userId: string, status: KeyState["status"], now: number, synced: boolean): Promise<void> {
  await sql`
    UPDATE truewave_keys
    SET status = ${status}, checked_at = ${new Date(now)},
        synced_at = CASE WHEN ${synced} THEN ${new Date(now)}::timestamptz ELSE synced_at END
    WHERE user_id = ${userId}`;
}

export async function removeKey(sql: Sql, userId: string): Promise<void> {
  await sql`DELETE FROM truewave_keys WHERE user_id = ${userId}`;
}

// ---------- encryption ----------

const PREFIX = "v1.";

function derive(secret: string): Buffer {
  return Buffer.from(hkdfSync("sha256", secret, "daytrade-tycoon", "truewave-api-key v1", 32));
}

/** `v1.` + base64url(iv 12 ‖ tag 16 ‖ ciphertext), AES-256-GCM. */
export function encryptKey(key: string, secret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", derive(secret), iv);
  const body = Buffer.concat([cipher.update(key, "utf8"), cipher.final()]);
  return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64url");
}

/** Never throws: any failure is null. */
export function decryptKey(blob: string, secret: string): string | null {
  try {
    if (!blob.startsWith(PREFIX)) return null;
    const raw = Buffer.from(blob.slice(PREFIX.length), "base64url");
    if (raw.length < 29) return null;
    const decipher = createDecipheriv("aes-256-gcm", derive(secret), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

// ---------- guest -> account ----------

/**
 * Runs inside linkGuestRecords' transaction, before the guest is deleted. The newer list wins;
 * an account with a working key keeps its own list because the next sync follows 真波.
 */
export async function moveTruewaveList(sql: Sql, guestId: string, accountId: string): Promise<void> {
  const guest = await sql<{ received_at: Date | string }>`SELECT received_at FROM truewave_watchlists WHERE user_id = ${guestId}`;
  if (!guest[0]) return;
  const account = await sql<{ received_at: Date | string }>`SELECT received_at FROM truewave_watchlists WHERE user_id = ${accountId}`;
  if (account[0]) {
    if (hasWorkingKey(await readKeyState(sql, accountId)) || (ms(account[0].received_at) ?? 0) >= (ms(guest[0].received_at) ?? 0)) return;
    await sql`DELETE FROM truewave_watchlists WHERE user_id = ${accountId}`;
  }
  await sql`UPDATE truewave_watchlists SET user_id = ${accountId}, updated_at = NOW() WHERE user_id = ${guestId}`;
}
