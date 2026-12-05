import { MorningError } from "./morning-engine.ts";
import {
  hasWorkingKey, readKeyState, readTruewaveList, removeKey, saveLinkList, type KeyState,
} from "./truewave-store.server.ts";
import { setTruewaveKey, syncTruewave, type SetKeyResult, type SyncDeps } from "./truewave-sync.server.ts";
import { LINK_MAX, TRUEWAVE_CODE, taipeiFromDate, type ImportSummary, type RemoteItem } from "./truewave.ts";

export type TruewaveAction =
  | { action: "import"; codes: string[]; full?: boolean; badFormat?: number }
  | { action: "sync" } | { action: "setKey"; key: string } | { action: "removeKey" };
export type TruewaveSummary = { count: number; keySet: boolean; status: KeyState["status"] | "none" };
export type TruewavePageItem = {
  code: string; name: string | null; market: "TWSE" | "OTC" | null; here: boolean; fromDate: string;
} & Partial<RemoteItem>;
export type TruewavePage = {
  guest: boolean; source: "link" | "key" | null; receivedAt: number | null; remoteUpdatedAt: string | null;
  items: TruewavePageItem[]; key: KeyState | null; lastImport: ImportSummary | null;
};
export type TruewaveDeps = SyncDeps & { stocks: () => Promise<ReadonlyMap<string, string>> };

const KEY_MAX = 600;
const BAD_FORMAT_MAX = 1000;
const invalid = () => new MorningError(400, "資料格式不正確，請重新操作");
const needAccount = () => new MorningError(403, "請先登入學員帳號");

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Strict parse: unknown shapes become a fixed 400, never an echo of the body. */
function parseAction(input: unknown): TruewaveAction {
  if (!isRecord(input)) throw invalid();
  switch (input.action) {
    case "import": {
      const { codes, full, badFormat } = input;
      if (!Array.isArray(codes) || codes.length > LINK_MAX) throw invalid();
      const clean: string[] = [];
      for (const raw of codes) {
        if (typeof raw !== "string") throw invalid();
        const code = raw.trim().toUpperCase();
        if (!TRUEWAVE_CODE.test(code)) throw invalid();
        if (!clean.includes(code)) clean.push(code);
      }
      if (full !== undefined && typeof full !== "boolean") throw invalid();
      if (badFormat !== undefined && (typeof badFormat !== "number" || !Number.isInteger(badFormat) || badFormat < 0 || badFormat > BAD_FORMAT_MAX)) throw invalid();
      return { action: "import", codes: clean, full: full ?? false, badFormat: badFormat ?? 0 };
    }
    case "setKey":
      if (typeof input.key !== "string" || input.key.length > KEY_MAX) throw invalid();
      return { action: "setKey", key: input.key };
    case "sync": return { action: "sync" };
    case "removeKey": return { action: "removeKey" };
    default: throw invalid();
  }
}

async function loadPage(deps: TruewaveDeps, user: { id: string; guest: boolean }): Promise<TruewavePage> {
  const stocks = await deps.stocks();
  const sql = await deps.read();
  const [list, key] = await Promise.all([readTruewaveList(sql, user.id), user.guest ? null : readKeyState(sql, user.id)]);
  return {
    guest: user.guest,
    source: list?.source ?? null,
    receivedAt: list?.receivedAt ?? null,
    remoteUpdatedAt: list?.remoteUpdatedAt ?? null,
    items: (list?.items ?? []).map((item) => ({
      ...item,
      name: item.name ?? stocks.get(item.code) ?? null,
      market: item.market ?? null,
      here: stocks.has(item.code),
    })),
    key,
    lastImport: list?.lastImport ?? null,
  };
}

const IMPORT_SYNC_MIN_AGE_MS = 60_000;

async function importLink(deps: TruewaveDeps, user: { id: string }, action: Extract<TruewaveAction, { action: "import" }>): Promise<object> {
  // A link whose codes were all malformed must not wipe the member's list.
  if (action.codes.length === 0 && (action.badFormat ?? 0) > 0) throw invalid();
  const state = await readKeyState(await deps.read(), user.id);
  const recent = state?.checkedAt != null && deps.now() - state.checkedAt < IMPORT_SYNC_MIN_AGE_MS;
  if (hasWorkingKey(state) && !recent) {
    const result = await syncTruewave(deps, user.id, { force: true });
    if (result.ran && result.status === "ok") {
      const list = await readTruewaveList(await deps.read(), user.id);
      return { ok: true, synced: true, count: list?.items.length ?? 0 };
    }
    // Otherwise the link is the newest data on hand; a later successful sync replaces it.
  }
  const stocks = await deps.stocks();
  if (stocks.size === 0) throw new MorningError(503, "目前無法讀取真波清單，請稍後再試");
  const now = deps.now();
  const kept = action.codes.filter((code) => stocks.has(code)).map((code) => ({ code, name: stocks.get(code)! }));
  const summary: ImportSummary = {
    at: now, saved: kept.length, badFormat: action.badFormat ?? 0,
    notHere: action.codes.length - kept.length, full: action.full ?? false,
  };
  await deps.transaction((tx) => saveLinkList(tx, user.id, kept, summary, now));
  return { ok: true, synced: false, summary, fromDate: taipeiFromDate(now) };
}

export async function serveTruewave(
  deps: TruewaveDeps,
  user: { id: string; guest: boolean },
  request: { method: "GET" } | { method: "POST"; input: unknown },
): Promise<object> {
  if (request.method === "GET") return loadPage(deps, user);
  const action = parseAction(request.input);
  if (action.action === "import") return importLink(deps, user, action);
  if (user.guest && action.action !== "sync") throw needAccount();
  if (action.action === "setKey") {
    const result: SetKeyResult = await setTruewaveKey(deps, user.id, action.key);
    return result;
  }
  if (action.action === "removeKey") {
    await deps.transaction((tx) => removeKey(tx, user.id));
    return { ok: true };
  }
  const result = await syncTruewave(deps, user.id);
  const list = await readTruewaveList(await deps.read(), user.id);
  const summary: TruewaveSummary = { count: list?.items.length ?? 0, keySet: result.status !== "none", status: result.status };
  return { ok: true, changed: result.changed, summary };
}
