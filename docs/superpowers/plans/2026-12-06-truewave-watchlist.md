# 接收真波股研觀察清單 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 真波會員點連結（或貼金鑰）就把觀察清單存進大富翁帳號，從收到後的下一個交易日的教材起，開局預設自選就是這份清單。

**Architecture:** 伺服器端每位使用者一份「真波清單」（PGlite 表），選股器在共用的當日選股器之上「逐人疊加」，不改共用快取。網址代號由瀏覽器分頁暫存，登入後送 `/api/truewave` 驗證並存起來。金鑰用 AES-256-GCM 加密存放，同步一律在伺服器端、在資料庫交易之外呼叫真波。

**Tech Stack:** TanStack Start（React 19、檔案路由、Nitro server handlers）、PGlite／Postgres、`node:test`（`--experimental-strip-types`）、`node:crypto`、Playwright QA 腳本。

**Spec:** `docs/superpowers/specs/2026-12-05-truewave-watchlist-design.md`。先讀完整份，本計畫的值都抄自它。

## Global Constraints

- 只在 `.worktrees/truewave-watchlist`（分支 `claude/truewave-watchlist`）工作。不碰正式環境、不 push、不合併。
- 提交用 `git -c user.name=Claude -c user.email=noreply@anthropic.com commit`，訊息最後一行 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`。只 `git add` 自己的檔案，不要 `git add -A`。
- 每個任務結束前都要跑：`npm test`、`npm run typecheck`、`npx eslint src --quiet`（不要用 `npm run lint`）。
- 代號格式 `^[0-9][0-9A-Z]{3,5}$`；先轉大寫再檢查；網址最多 50 檔；真波清單最多存 200 檔；一局最多 80 檔（`MAX_RUN_CODES`）。
- 金鑰格式 `^wl_[A-Za-z0-9_-]{32}$`。金鑰不能出現在瀏覽器儲存、網址、回應、記錄檔、錯誤訊息。
- 起算日 `fromDate`（台北時間 UTC+8，以大富翁收到的時間為準）：09:00 前收到算前一個日曆日，09:00 以後算當天。教材日 `L > fromDate` 才套用。不用真波的 `addedDataDate`。
- 對外呼叫：正式主機 `https://win.yilutek.com/api/ext/watchlist`，標頭 `Authorization: Bearer <key>`；逾時 8 秒；回應上限 1 MB；`redirect: "manual"`（轉址算錯誤）；全站同時最多 4 個。
- 同步：每人 10 分鐘最多真的呼叫一次；同一人同時的請求合併成一次。
- 真波回應只讀白名單欄位；頂層 `user` 永遠不存、不記錄、不比對。`tradable` 的 `null` 保留為「不知道」。
- 遷移檔名 `migrations/0012_truewave.sql`（0010、0011 已被 `claude/privacy-gaps` 用掉）。
- 畫面文字一律照設計文件第 6 節，逐字。日期顯示 `12/05`，星期顯示 `（一）`。
- 程式內註解、識別字用英文；使用者看到的字用繁體中文。

## Review Focus

1. **共用選股器被改到**：`dayPicker` 回傳的物件是全站共用的。疊加真波清單如果直接改它，別人會看到你的清單。期待：疊加一律回傳新物件，原物件不變。（Task 4 測試 `overlay never changes the shared picker`）
2. **台北時間的分界**：伺服器、測試機的時區不一定是台北。期待：`2026-12-07T00:59:59Z`（台北 08:59:59）的起算日是 `2026-12-06`，`2026-12-07T01:00:00Z`（台北 09:00）的起算日是 `2026-12-07`，在任何 `TZ` 下都一樣。（Task 1 測試 `fromDate uses Taipei time in any TZ`，用 `TZ=America/New_York` 另跑一次）
3. **瀏覽器不能用 sessionStorage**（Safari 私密、LINE 內建瀏覽器）：期待不丟錯，暫存改留在記憶體，同一頁登入後還是會送出。（Task 6 測試 `pending link survives a storage that throws`）
4. **真波回 200 卻不是預期的 JSON**（HTML、`items` 不是陣列、截斷）：期待當成錯誤，保留舊清單，不把清單清空。（Task 3 測試 `a 200 that is not the list keeps the old list`）
5. **同一人兩個分頁同時送連結或同步**：期待最後只有一列、不丟錯、對真波最多一次呼叫。（Task 2 測試 `two imports at once leave one row`；Task 3 測試 `concurrent syncs make one call`）

---

### Task 1: 純函式模組 `truewave.ts`

**Files:**
- Create: `src/lib/truewave.ts`
- Test: `src/lib/truewave.test.ts`

**Interfaces:**
- Produces（瀏覽器、伺服器都能用；不能 import 任何 server 模組）：
  ```ts
  export const TRUEWAVE_CODE: RegExp;          // /^[0-9][0-9A-Z]{3,5}$/
  export const TRUEWAVE_KEY: RegExp;           // /^wl_[A-Za-z0-9_-]{32}$/
  export const LINK_MAX = 50, LIST_MAX = 200;
  export type LinkParse = { codes: string[]; badFormat: number; full: boolean };
  export function parseTruewaveLink(search: string): LinkParse | null;
  export function taipeiFromDate(ms: number): string;            // "YYYY-MM-DD"
  export function taipeiDate(ms: number): string;                // calendar date in Taipei
  export function nextWeekday(date: string): string;
  export function monthDay(date: string): string;               // "12/05"
  export function weekdayMark(date: string): string;            // "（一）"
  export type TruewaveLatest = { date: string | null; close: number | null; changePct: number | null; volumeLots: number | null; isLimitUp: boolean | null; streak: number | null };
  export type TruewaveTradable = { daytradable: boolean | null; disposalActive: boolean | null; disposalUpcoming: boolean | null; hasStockFutures: boolean | null };
  export type RemoteItem = { code: string; name: string | null; market: "TWSE" | "OTC" | null; note: string | null; addedAt: string | null; addedDataDate: string | null; addedClose: number | null; latest: TruewaveLatest | null; sinceAddedPctRaw: number | null; tradable: TruewaveTradable | null };
  export type TruewaveItem = Partial<Omit<RemoteItem, "code">> & { code: string; fromDate: string };
  export type TruewaveRemote = { updatedAt: string | null; generatedAt: string | null; count: number | null; max: number | null; items: RemoteItem[] };
  export function parseTruewaveResponse(body: unknown): TruewaveRemote | null;
  export function mergeFromDates(previous: readonly TruewaveItem[], next: readonly (Omit<TruewaveItem, "fromDate">)[], fromDate: string): TruewaveItem[];
  export function sameListContent(a: readonly { code: string; note?: string | null }[], b: readonly { code: string; note?: string | null }[]): boolean;
  export function splitForLesson(items: readonly TruewaveItem[], lessonDate: string): { due: string[]; later: TruewaveItem[] };
  export function normalizeKey(input: string): string;
  export type ImportSummary = { at: number; saved: number; badFormat: number; notHere: number; full: boolean };
  export function importNotice(summary: ImportSummary, fromDate: string): string;
  ```

- [ ] **Step 1: 寫失敗的測試** `src/lib/truewave.test.ts`，至少包含：
  ```ts
  test("parseTruewaveLink reads only from=truewave and watch", () => {
    assert.equal(parseTruewaveLink("?watch=2330"), null);
    assert.equal(parseTruewaveLink("?from=other&watch=2330"), null);
    assert.deepEqual(parseTruewaveLink("?from=truewave&watch=2330, 3029 ,00878,2330,abc,00631l&x=1"),
      { codes: ["2330", "3029", "00878", "00631L"], badFormat: 1, full: false });
  });
  test("parseTruewaveLink keeps the first 50 and marks a full link", () => {
    const codes = Array.from({ length: 52 }, (_, i) => String(1000 + i));
    const parsed = parseTruewaveLink("?from=truewave&watch=" + codes.join(","))!;
    assert.equal(parsed.codes.length, 50); assert.equal(parsed.full, true);
    assert.equal(parseTruewaveLink("?from=truewave&watch=" + codes.slice(0, 50).join(","))!.full, true);
  });
  test("fromDate uses Taipei time in any TZ", () => {
    assert.equal(taipeiFromDate(Date.parse("2026-12-07T00:59:59Z")), "2026-12-06");
    assert.equal(taipeiFromDate(Date.parse("2026-12-07T01:00:00Z")), "2026-12-07");
    assert.equal(taipeiFromDate(Date.parse("2026-12-05T06:00:00Z")), "2026-12-05"); // Sat 14:00
  });
  test("nextWeekday skips the weekend", () => {
    assert.equal(nextWeekday("2026-12-05"), "2026-12-07");
    assert.equal(nextWeekday("2026-12-07"), "2026-12-08");
    assert.equal(monthDay("2026-12-07") + weekdayMark("2026-12-07"), "12/07（一）");
  });
  test("mergeFromDates keeps the earlier date of a code already listed", () => {
    const merged = mergeFromDates([{ code: "2330", fromDate: "2026-12-01" }, { code: "2317", fromDate: "2026-12-01" }],
      [{ code: "2330" }, { code: "3037" }], "2026-12-05");
    assert.deepEqual(merged.map((i) => [i.code, i.fromDate]), [["2330", "2026-12-01"], ["3037", "2026-12-05"]]);
  });
  test("splitForLesson counts a code only on lessons after its fromDate", () => {
    const items = [{ code: "2330", fromDate: "2026-12-05" }, { code: "3037", fromDate: "2026-12-08" }];
    assert.deepEqual(splitForLesson(items, "2026-12-08").due, ["2330"]);
    assert.deepEqual(splitForLesson(items, "2026-12-05").due, []);
  });
  test("parseTruewaveResponse keeps nulls, drops bad items and the user field", () => {
    const parsed = parseTruewaveResponse({ user: "line:U123", updatedAt: "2026-12-05T14:30:51.131Z", count: 2, max: 200,
      items: [{ code: "2330", name: "台積電", market: "TWSE", note: null, addedAt: "2026-12-05T06:00:00.000Z", addedDataDate: "2026-12-04",
        addedClose: 1000, latest: { date: "2026-12-04", close: 1010, changePct: 1, volumeLots: 12.5, isLimitUp: false, streak: null },
        sinceAddedPctRaw: 1, tradable: { daytradable: null, disposalActive: false, disposalUpcoming: null, hasStockFutures: true } },
        { code: "bad!" }] })!;
    assert.equal(parsed.items.length, 1);
    assert.equal(parsed.items[0].tradable!.daytradable, null);
    assert.equal(JSON.stringify(parsed).includes("U123"), false);
    assert.equal(parseTruewaveResponse("<html>"), null);
    assert.equal(parseTruewaveResponse({ items: "x" }), null);
  });
  test("normalizeKey strips a pasted Bearer prefix and spaces", () => {
    assert.equal(normalizeKey("  Bearer wl_" + "a".repeat(32) + " "), "wl_" + "a".repeat(32));
  });
  test("importNotice says what was kept and when it can be practised", () => {
    assert.equal(importNotice({ at: 0, saved: 2, badFormat: 0, notHere: 1, full: false }, "2026-12-05"),
      "已收到真波觀察清單 2 檔（略過 1 檔：本站沒有行情）。預計 12/07（一）收盤後約 17:30 教材上架，開局就會預設用這份清單。");
  });
  ```
  另外補：`full: true` 時 `importNotice` 尾端接 `真波清單超過 50 檔時，連結只帶最近加入的 50 檔；要完整清單，請到這裡貼上真波金鑰`；略過 0 檔時不寫括號；`sameListContent` 比代號集合與每檔備註，不看順序。

- [ ] **Step 2: 跑測試確認失敗**
  Run: `node --experimental-strip-types --test src/lib/truewave.test.ts`
  Expected: FAIL（模組不存在）

- [ ] **Step 3: 實作 `src/lib/truewave.ts`**
  - 台北時間用 `ms + 8 * 3_600_000` 再取 UTC 欄位，不要用本機時區。
  - `parseTruewaveResponse` 的白名單：頂層 `updatedAt`、`generatedAt`、`count`、`max`、`items`。單檔驗證照設計文件第 4 節「回應驗證」：`name` 1–40 字；`market` 非 `TWSE`／`OTC` 當 `null`；日期 `YYYY-MM-DD`；數字要有限數；`note` 最多 200 字（超過就截斷）；`streak` 是 ≥1 的整數或 `null`；`tradable` 每項只收 `true`／`false`／`null`。單檔 `code` 不合格就丟掉那一檔。`items` 去重後最多留前 200 檔。
  - `mergeFromDates` 依 `next` 的順序輸出，舊清單有的代號沿用舊 `fromDate`（取兩者較早）。

- [ ] **Step 4: 跑測試確認通過**（另外用 `TZ=America/New_York` 再跑一次）
  Run: `node --experimental-strip-types --test src/lib/truewave.test.ts` 和 `TZ=America/New_York node --experimental-strip-types --test src/lib/truewave.test.ts`
  Expected: PASS

- [ ] **Step 5: Commit** `feat(truewave): pure link, date and response rules`

---

### Task 2: 遷移、存放與加密 `truewave-store.server.ts`

**Files:**
- Create: `migrations/0012_truewave.sql`, `src/lib/truewave-store.server.ts`
- Modify: `src/lib/guest-link.server.ts`（`linkGuestRecords` 裡搬清單）
- Test: `src/lib/truewave-store.server.test.ts`、`src/lib/guest-link.server.test.ts`（加一個案例）

**Interfaces:**
- Consumes: Task 1 的 `TruewaveItem`、`TruewaveRemote`、`ImportSummary`、`mergeFromDates`、`sameListContent`、`taipeiFromDate`。
- Produces:
  ```ts
  export type StoredList = { source: "link" | "key"; items: TruewaveItem[]; receivedAt: number; remoteUpdatedAt: string | null; lastImport: ImportSummary | null };
  export type KeyState = { status: "ok" | "unauthorized" | "error"; checkedAt: number | null; syncedAt: number | null };
  export function readTruewaveList(sql: Sql, userId: string): Promise<StoredList | null>;
  export function saveLinkList(sql: Sql, userId: string, codes: readonly { code: string; name: string }[], summary: ImportSummary, now: number): Promise<StoredList>;
  export function saveSyncedList(sql: Sql, userId: string, remote: TruewaveRemote, now: number): Promise<{ changed: boolean }>;
  export function readKeyState(sql: Sql, userId: string): Promise<KeyState | null>;
  export function readKey(sql: Sql, userId: string, secret: string): Promise<string | null>;  // null: none, or cannot decrypt
  export function saveKey(sql: Sql, userId: string, key: string, secret: string, now: number): Promise<void>;
  export function markKey(sql: Sql, userId: string, status: KeyState["status"], now: number, synced: boolean): Promise<void>;
  export function removeKey(sql: Sql, userId: string): Promise<void>;
  export function encryptKey(key: string, secret: string): string;
  export function decryptKey(blob: string, secret: string): string | null;
  export function moveTruewaveList(sql: Sql, guestId: string, accountId: string): Promise<void>;
  ```

- [ ] **Step 1: 寫遷移** `migrations/0012_truewave.sql`：
  - `truewave_watchlists(user_id TEXT PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE, source TEXT NOT NULL CHECK (source IN ('link','key')), items JSONB NOT NULL, received_at TIMESTAMPTZ NOT NULL, remote_updated_at TEXT, last_import JSONB, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`
  - `truewave_keys(user_id TEXT PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE, key_ciphertext TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('ok','unauthorized','error')), checked_at TIMESTAMPTZ, synced_at TIMESTAMPTZ)`

- [ ] **Step 2: 寫失敗的測試** `src/lib/truewave-store.server.test.ts`。PGlite fixture 照 `src/lib/daily-question.server.test.ts` 的 `sqlFor`／`fixture` 寫法，載入 0001、0003、0007、0008、0009、0012。至少包含：
  - `saveLinkList replaces the list and keeps earlier fromDates`：先存 `2330, 2317`（now = 12/01 20:00 台北），再存 `2330, 3037`（now = 12/05 20:00）→ 讀回 `[["2330","2026-12-01"],["3037","2026-12-05"]]`，`source` 為 `link`。
  - `two imports at once leave one row`：`Promise.all` 兩個 `saveLinkList`（各自交易）→ 不丟錯、`truewave_watchlists` 只有一列。
  - `saveSyncedList reports changed only when codes or notes differ`：同內容、只有 `updatedAt` 不同 → `{ changed: false }`；多一檔 → `{ changed: true }`。新出現的代號 `fromDate` 用 `taipeiFromDate(now)`，原有的保留。
  - `the key round-trips and never sits in the table as text`：`saveKey` 後 `SELECT key_ciphertext` 不含金鑰字串；`readKey` 拿回原值；換一個 secret 讀 → `null`。
  - `deleting the user deletes both rows`。
  - 在 `guest-link.server.test.ts` 加 `the newer truewave list wins when a guest signs in`：訪客清單 received 12/05、帳號清單 received 12/01 → 帳號拿到訪客的；帳號有 `status = 'ok'` 的金鑰時 → 留帳號的。

- [ ] **Step 3: 跑測試確認失敗**
  Run: `node --experimental-strip-types --test src/lib/truewave-store.server.test.ts src/lib/guest-link.server.test.ts`
  Expected: FAIL

- [ ] **Step 4: 實作**
  - 加密：`hkdfSync("sha256", secret, "daytrade-tycoon", "truewave-api-key v1", 32)` 當 AES-256-GCM 的金鑰；存成 `v1.` + base64url(iv 12 bytes ‖ tag 16 bytes ‖ ciphertext)。`decryptKey` 任何失敗都回 `null`，不丟錯。
  - 寫入一律 `INSERT … ON CONFLICT (user_id) DO UPDATE`。
  - `moveTruewaveList` 在 `linkGuestRecords` 刪除訪客之前呼叫（同一個交易）。規則照設計文件第 2 節「訪客」。

- [ ] **Step 5: 跑測試確認通過**，再跑全套 `npm test`。Expected: PASS

- [ ] **Step 6: Commit** `feat(truewave): lists and encrypted keys in the database`

---

### Task 3: 呼叫真波與同步 `truewave-sync.server.ts`

**Files:**
- Create: `src/lib/truewave-client.server.ts`, `src/lib/truewave-sync.server.ts`
- Test: `src/lib/truewave-client.server.test.ts`, `src/lib/truewave-sync.server.test.ts`

**Interfaces:**
- Consumes: Task 1 `parseTruewaveResponse`、`TRUEWAVE_KEY`、`normalizeKey`；Task 2 的 store 函式。
- Produces:
  ```ts
  // truewave-client.server.ts
  export const TRUEWAVE_API = "https://win.yilutek.com/api/ext/watchlist";
  export type FetchResult = { kind: "ok"; remote: TruewaveRemote } | { kind: "unauthorized" } | { kind: "error"; status: number | null };
  export function truewaveBase(env?: Record<string, string | undefined>): string; // TRUEWAVE_API unless TRUEWAVE_API_BASE is http://127.0.0.1:<port>/… or http://localhost:<port>/…
  export function fetchTruewaveList(key: string, options?: { base?: string; timeoutMs?: number; maxBytes?: number }): Promise<FetchResult>;
  // truewave-sync.server.ts
  export const SYNC_EVERY_MS = 600_000;
  export type SyncDeps = { read: () => Sql | Promise<Sql>; transaction: <T>(work: (sql: Sql) => Promise<T>) => Promise<T>; secret: string; now: () => number; fetchList?: typeof fetchTruewaveList };
  export type SyncResult = { ran: boolean; changed: boolean; status: KeyState["status"] | "none" };
  export function syncTruewave(deps: SyncDeps, userId: string, options?: { force?: boolean }): Promise<SyncResult>;
  export type SetKeyResult = { ok: true; count: number } | { ok: false; reason: "format" | "unauthorized" | "unreachable" };
  export function setTruewaveKey(deps: SyncDeps, userId: string, rawKey: string): Promise<SetKeyResult>;
  ```
  （`read`／`transaction` 的形狀照 `src/routes/api/morning.ts` 傳給 `serveMorningRequest` 的 `{ read: getSql, transaction: withSqlTransaction }`。）

- [ ] **Step 1: 寫失敗的測試**（用 `node:http` 在 127.0.0.1:0 起假伺服器）
  - client：
    - `200 with the list` → `kind: "ok"`，而且請求帶 `Authorization: Bearer wl_…`。
    - `401` → `unauthorized`。
    - `405`、`500`、`502` JSON → `error`，帶狀態碼。
    - `530 with an HTML body` → `error`。
    - `a 200 that is not the list keeps the old list`：回 `text/html` 或 `{"items":"x"}` → `error`。
    - `over 1 MB` → `error`。
    - `a redirect` → `error`，而且假伺服器的轉址目標沒有收到請求。
    - `timeout`（`timeoutMs: 200`，伺服器不回）→ `error`，`status: null`。
    - `truewaveBase` 忽略 `https://evil.example`，只接受 loopback 的 http。
  - sync：
    - `no key` → `{ ran: false, status: "none" }`，假伺服器沒收到請求。
    - `throttles to once in 10 minutes`：同一個 `now` 連兩次，第二次 `ran: false`；`now` 加 600_001 後 `ran: true`。
    - `concurrent syncs make one call`。
    - `401 marks the key and keeps the list`。
    - `setTruewaveKey refuses a bad format without calling truewave`。
    - `setTruewaveKey stores nothing on 401 or on 502`。
    - `setTruewaveKey on 200 stores the key and the list`，`source = "key"`。

- [ ] **Step 2: 跑測試確認失敗**
  Run: `node --experimental-strip-types --test src/lib/truewave-client.server.test.ts src/lib/truewave-sync.server.test.ts`
  Expected: FAIL

- [ ] **Step 3: 實作**
  - client 用全域 `fetch`，參數 `redirect: "manual"`、`AbortSignal.timeout`；用 reader 讀 body 並累計位元組，超過上限就 `cancel()`。只有 `content-type` 是 `application/json` 才解析。全站同時最多 4 個呼叫（簡單的計數佇列）。
  - sync 的順序：讀金鑰與狀態（短交易）→ 交易外呼叫真波 → 寫入（短交易）。絕對不要在交易裡 `await` 網路。
  - 每人合併：模組層的 `Map<userId, Promise<SyncResult>>`，完成後刪掉。
  - 節流以 `checked_at` 判斷，`force` 時略過。
  - 記錄檔只寫 `truewave sync <status> <ms>`，不寫金鑰和 body。

- [ ] **Step 4: 跑測試確認通過**，再跑全套 `npm test`。Expected: PASS

- [ ] **Step 5: Commit** `feat(truewave): server-side fetch and sync with throttling`

---

### Task 4: 選股器逐人疊加真波清單

**Files:**
- Create: `src/lib/truewave-picker.ts`, `src/lib/truewave-picker.test.ts`
- Modify:
  - `src/lib/lessons/types.ts`（`LessonPicker` 加欄位）
  - `src/lib/lessons/daily-lessons.server.ts`（新增 `truewaveChoice`、`newestDayStocks`）
  - `src/lib/morning-data.server.ts`（`MorningMarket.truewave`；`pickerCatalog` 的快取鍵）
  - `src/lib/morning-session.server.ts`（`loadMorningSession` 疊加）
- Test: `src/lib/truewave-picker.test.ts`、`src/lib/lessons/daily-lessons.test.ts`（加案例）、`src/lib/morning-session.test.ts`（加案例）

**Interfaces:**
- Consumes: Task 1 `splitForLesson`、`nextWeekday`、`monthDay`、`taipeiDate`；Task 2 `readTruewaveList`。
- Produces:
  ```ts
  // types.ts
  export type PickerList = { kind: "standard" | "truewave"; defaults: string[]; note: { title: string; detail: string | null }; focus: PickerFocus | null };
  // LessonPicker gains: listKind?: "standard" | "truewave"; alternative?: PickerList; truewaveLine?: string;
  // truewave-picker.ts (pure)
  export type TruewaveOverlay = { due: string[]; picked: string[]; focus: string | null; total: number; later: TruewaveItem[]; receivedDate: string };
  export function overlayTruewave(base: LessonPicker, overlay: TruewaveOverlay): LessonPicker;
  export function swapList(picker: LessonPicker): LessonPicker;   // primary <-> alternative; unchanged when none
  // daily-lessons.server.ts
  export function truewaveChoice(dir: string, date: string, codes: readonly string[]): Promise<{ codes: string[]; focus: string | null }>;
  export function newestDayStocks(dir: string): Promise<ReadonlyMap<string, string>>; // code -> name
  // morning-data.server.ts, class MorningMarket
  truewave(date: string, codes: readonly string[]): Promise<{ codes: string[]; focus: string | null }>;
  ```
  - `overlay.due`：`fromDate < L` 的代號。
  - `overlay.picked`：其中那天可練、過了嚴格檢查的，依代號排序、最多 80 檔。
  - `notHere = due.length - picked.length`。

- [ ] **Step 1: 寫失敗的測試** `src/lib/truewave-picker.test.ts`（base 用手寫的 `LessonPicker`）：
  - `overlay makes the truewave list the default`：
    - `defaults` = focus 先、其餘依代號。
    - `note.title` = `預設：你的真波觀察清單（12/05 收到，2 檔）`。
    - `listKind` = `"truewave"`。
    - `alternative` 帶原本的 `defaults`、`note`、`focus`，`kind: "standard"`。
  - `the detail counts codes without data and codes not yet due`：`清單 4 檔：1 檔本站沒有行情，1 檔要到 12/08 的教材起才算`。
  - `a class day keeps the teacher's list and offers truewave as the alternative`（base.focus.by = "teacher"）。
  - `nothing due adds only the line`：清單唯一一檔 fromDate = 2026-12-05、教材日 = 2026-12-04 → `你的真波清單從 12/07（一）的教材起才會用（預計收盤後約 17:30 上架）`。
  - `due but none practisable`：line = `你的真波清單這天沒有本站有行情的股票`，預設不變。
  - `overlay never changes the shared picker`：先 `structuredClone(base)`，疊加後 `assert.deepEqual(base, clone)`。
  - `swapList swaps twice back to the same picker`。
  - daily-lessons：`truewaveChoice drops OTC, unknown and failing codes`，用該檔現有 fixture 的上櫃、mismatch、不存在代號。
  - daily-lessons：`newestDayStocks lists the newest open day's listed stocks`。
  - morning-session：`a member's GET shows their truewave list from the day after it arrived`，存一份清單（fromDate = 前一個教材日），GET 該日 → `picker.listKind === "truewave"`；GET fromDate 當日 → 沒有 `listKind`，有 `truewaveLine`。

- [ ] **Step 2: 跑測試確認失敗**
  Run: `node --experimental-strip-types --test src/lib/truewave-picker.test.ts src/lib/lessons/daily-lessons.test.ts src/lib/morning-session.test.ts`
  Expected: FAIL

- [ ] **Step 3: 實作**
  - `truewaveChoice`：
    - 篩選條件：`LISTED_CODE`、`base.practisable`、`!knownNotToAgree`、`passesStrictCheck`。用 `mapLimited` 和 `READ_CONCURRENCY`。
    - 有剩下的股票才算主角股：`within(recommendedFocus(...), FOCUS_WAIT_MS, null)`。
  - `newestDayStocks`：最新一個開放教材日的 `core.symbols` 經 `listedAndComplete` 過濾。沒有開放日時回空 Map。
  - `MorningMarket.truewave`：走 `#get`，鍵為 `truewave|${date}|${codes.join(",")}`。這樣交易中第一次會 `MarketMiss`，由現有的 `loadMissed` 機制補讀。
  - `pickerCatalog` 的鍵改成 `catalog|${guest}|${picker.date}|${picker.defaults.join(",")}`。
  - `loadMorningSession`：兩處拿到 `picker` 後（已完成的一局、最後的選股器），先經 `withTruewave(sql, userId, market, picker)` 再用。沒有清單就原樣回傳。
  - 一局用真波清單開局時，交易台的說明文字照舊規則（R11：學員自己的清單沒有說明），`runSourceFor` 不改。

- [ ] **Step 4: 跑測試確認通過**，再跑全套 `npm test`、`npm run typecheck`。Expected: PASS

- [ ] **Step 5: Commit** `feat(truewave): picker defaults to the truewave list from the day after it arrived`

---

### Task 5: API `/api/truewave`

**Files:**
- Create: `src/lib/truewave-api.server.ts`, `src/routes/api/truewave.ts`
- Test: `src/lib/truewave-api.server.test.ts`

**Interfaces:**
- Consumes: Task 1–4 的函式。
- Produces:
  ```ts
  export type TruewaveAction =
    | { action: "import"; codes: string[]; full?: boolean; badFormat?: number }
    | { action: "sync" } | { action: "setKey"; key: string } | { action: "removeKey" };
  export type TruewaveSummary = { count: number; keySet: boolean; status: KeyState["status"] | "none" };
  export type TruewavePageItem = { code: string; name: string | null; market: "TWSE" | "OTC" | null; here: boolean; fromDate: string } & Partial<RemoteItem>;
  export type TruewavePage = { guest: boolean; source: "link" | "key" | null; receivedAt: number | null; remoteUpdatedAt: string | null; items: TruewavePageItem[]; key: KeyState | null; lastImport: ImportSummary | null };
  export type TruewaveDeps = SyncDeps & { stocks: () => Promise<ReadonlyMap<string, string>> };
  export function serveTruewave(deps: TruewaveDeps, user: { id: string; guest: boolean }, request: { method: "GET" } | { method: "POST"; input: unknown }): Promise<object>;
  ```
  - POST `import` 回 `{ ok: true, synced: false, summary: ImportSummary, fromDate }`；有可用金鑰時改回 `{ ok: true, synced: true, count }`。
  - POST `sync` 回 `{ ok: true, changed, summary: TruewaveSummary }`。
  - POST `setKey` 回 `SetKeyResult`。
  - POST `removeKey` 回 `{ ok: true }`。
  - GET 回 `TruewavePage`。

- [ ] **Step 1: 寫失敗的測試**（PGlite + 假 `stocks` Map + 假 `fetchList`）：
  - `import keeps listed codes and counts the rest`：codes `["2330","3037","6488","00878"]`，`stocks` 只有 2330、3037 → `summary.saved 2, notHere 2`。
  - `import refuses more than 50 or a bad code with 400`（丟 `MorningError(400, …)`，同 `/api/daily` 的錯誤類別）。
  - `import with a working key syncs instead`（假 `fetchList` 被呼叫一次，回 `synced: true`）。
  - `a guest cannot set a key`（403，訊息「請先登入學員帳號」）。
  - `GET never returns the key`：存金鑰後 GET 的 JSON 字串不含金鑰。
  - `GET marks codes without data`：`here: false`。

- [ ] **Step 2: 跑測試確認失敗**
  Run: `node --experimental-strip-types --test src/lib/truewave-api.server.test.ts`
  Expected: FAIL

- [ ] **Step 3: 實作**
  - `serveTruewave` 只做驗證和派送。輸入解析要嚴格：`codes` 是字串陣列、長度 ≤ 50、每個符合 `TRUEWAVE_CODE`；`key` 是字串、長度 ≤ 600。
  - `src/routes/api/truewave.ts` 照 `src/routes/api/daily.ts` 的結構：
    - `checkGateSession`、`assertInquiryOrigin`、IP 限流 `GateRateLimiter(120, 60_000)`、使用者限流 `GateRateLimiter(30, 60_000)`、`readCourseInquiryJson`。
    - `secret` 來自 `readAuthConfig().secret`。
    - `now` 讀 `TRUEWAVE_NOW_ISO`（QA 專用，同 `DAILY_NOW_ISO` 的寫法）。
    - `stocks` 用 `newestDayStocks(process.env.MARKET_DATA_DIR)`，在交易外讀。
    - 錯誤一律回固定中文訊息，不回傳 body、金鑰或例外內容。

- [ ] **Step 4: 跑測試確認通過**；`npm run build` 一次，確認路由出現在 `src/routeTree.gen.ts`，連同它一起提交。Expected: PASS、建置成功

- [ ] **Step 5: Commit** `feat(truewave): /api/truewave for link import, sync and keys`

---

### Task 6: 網址暫存與大廳提示

**Files:**
- Create: `src/lib/truewave-intake.ts`, `src/lib/truewave-intake.test.ts`, `src/components/truewave-intake.tsx`, `src/components/truewave-lobby.tsx`
- Modify: `src/routes/__root.tsx`（在 `<GateProvider>` 內、`<Outlet />` 旁掛 `<TruewaveIntake />`）、`src/components/lobby.tsx`（放 `<TruewaveLobby />`，位置在 `<PracticeGoalReminder />` 之後）

**Interfaces:**
- Consumes: Task 1 `parseTruewaveLink`、`importNotice`；Task 5 的 API 形狀。
- Produces:
  ```ts
  // truewave-intake.ts (pure, storage injected)
  export type PendingLink = { codes: string[]; badFormat: number; full: boolean; at: number };
  export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;
  export function capturePendingLink(search: string, storage: StorageLike | null, now: number): PendingLink | null;
  export function readPendingLink(storage: StorageLike | null): PendingLink | null;
  export function clearPendingLink(storage: StorageLike | null): void;
  export function strippedSearch(search: string): string; // removes only from and watch
  export const NOTICE_EVENT = "truewave-notice";
  ```

- [ ] **Step 1: 寫失敗的測試** `src/lib/truewave-intake.test.ts`：
  - `capture keeps the codes and strips only from and watch`：`strippedSearch("?from=truewave&watch=2330&lesson=x")` 回 `"?lesson=x"`。
  - `pending link survives a storage that throws`：`getItem`／`setItem` 都丟錯的 storage → `capturePendingLink` 回 `PendingLink`、不丟錯；之後 `readPendingLink` 讀得到記憶體裡的那份。
  - `no capture without from=truewave`。

- [ ] **Step 2: 跑測試確認失敗**
  Run: `node --experimental-strip-types --test src/lib/truewave-intake.test.ts`
  Expected: FAIL

- [ ] **Step 3: 實作**
  - `truewave-intake.tsx`：
    - 掛載時呼叫 `capturePendingLink(location.search, …)`。有抓到就 `history.replaceState`，網址改成 `strippedSearch` 的結果。
    - 用 `useCurrentUserState()` 判斷登入：`user?.id ?? guest?.id`。有 id、而且 `useGate().unlocked` 時才送 `POST /api/truewave { action: "import", codes, full, badFormat }`。
    - 成功或 4xx：清掉暫存，把提示文字存到 `sessionStorage("truewave-notice")`，並發出 `NOTICE_EVENT`。網路錯誤或 5xx：保留暫存。
  - `truewave-lobby.tsx`：
    - 有暫存、但還沒登入：顯示「已收到真波清單 N 檔，登入或開始練習後就會存進你的帳號」。
    - 有提示：顯示提示文字，可以關掉，並連到 `/truewave`。
    - 已登入：掛載時送一次 `POST /api/truewave { action: "sync" }`。`summary.count > 0 || summary.keySet` 時顯示一張卡片「真波股研觀察清單 N 檔」，連到 `/truewave`，文字「看清單／設定金鑰」。
    - 樣式比照大廳既有卡片（`academy-*` 與 Tailwind 類別）。一般學員（沒有清單、沒有金鑰）的大廳完全不變。

- [ ] **Step 4: 跑測試確認通過**，加上 `npm run typecheck`、`npx eslint src --quiet`。Expected: PASS

- [ ] **Step 5: Commit** `feat(truewave): carry the link through the gate and sign-in, lobby notice`

---

### Task 7: 選股器畫面與交易台同步

**Files:**
- Modify: `src/components/lesson-picker.tsx`、`src/components/morning-practice.tsx`、`src/trading-desk.css`
- Test: `src/lib/lesson-choice.test.ts`（加案例）

**Interfaces:**
- Consumes: Task 4 `swapList`、`LessonPicker.alternative`／`listKind`／`truewaveLine`。

- [ ] **Step 1: 寫失敗的測試**（`lesson-choice.test.ts`）：
  - `previewCatalog of a swapped picker carries the alternative's note`：`previewCatalog(catalog, swapList(picker), alternative.defaults).note` 等於 `alternative.note`。

- [ ] **Step 2: 跑測試確認失敗**，再實作：
  - `morning-practice.tsx`：
    - 新增 state `swapped: { lessonId: string } | null`。`shown = swapped?.lessonId === picker?.lessonId ? swapList(picker) : picker`。
    - 原本用 `picker` 的地方（`pickedCodes`、`previewCatalog`、`<LessonPicker picker>`、`defaultFocus`、開局的 `pickedCodes`）都改用 `shown`。
    - 切換時把 `choice` 設成 `null`。
  - `lesson-picker.tsx`：
    - 說明文字下方，有 `truewaveLine` 時加一行。
    - 有 `alternative` 時加按鈕：`alternative.kind === "standard"` 寫「改用平常預設」，否則寫「改用我的真波清單」。按下呼叫新的 prop `onSwap()`。
    - 收合列寫 `股票 {n} 檔` + (`listKind === "truewave"` 時 `・真波`)。
  - 交易台載入時送一次 `POST /api/truewave { action: "sync" }`（只對已登入的人）。回 `changed: true` 而且畫面在開局前（`showPlan`）時，用現有的 `refresh(lessonId)` 重抓。
  - CSS 放在 `src/trading-desk.css`，類別用 `td-picker-` 開頭。手機寬度下按鈕至少 44px 高。

- [ ] **Step 3: 跑測試**：`npm test`、`npm run typecheck`、`npx eslint src --quiet`。Expected: PASS

- [ ] **Step 4: Commit** `feat(truewave): picker switch between the truewave list and the usual default`

---

### Task 8: `/truewave` 頁面

**Files:**
- Create: `src/routes/truewave.tsx`, `src/components/truewave-page.tsx`
- Modify: `src/routeTree.gen.ts`（由 `npm run build` 產生）

**Interfaces:**
- Consumes: Task 5 `TruewavePage`、`SetKeyResult`；Task 1 `monthDay`、`weekdayMark`、`nextWeekday`。

- [ ] **Step 1: 實作頁面**（內容照設計文件第 4、5、6 節）：
  - 沒登入：顯示「請先登入學員帳號」，連到 `/login?next=/truewave`。訪客：顯示清單，金鑰區塊改寫「註冊學員帳號後才能設定金鑰」。
  - 頁首：「資料來源：真波股研（{latest.date} 收盤後）」。有 `lastImport` 時加一行「{MM/DD HH:mm} 收到 N 檔，略過 k 檔」。
  - 清單表格每列：
    - 代號、名稱、市場。
    - 本站欄：`here` 時寫「{MM/DD} 起可練」（`nextWeekday(fromDate)`），否則寫「本站沒有行情」。
    - 有金鑰資料時再加：
      - 加入時間（`addedAt` 換台北時間），以及加入時收盤 `addedClose`（資料日 `addedDataDate`）。
      - 收盤、漲跌幅（`%`，小數兩位）、張數。
      - 漲停；`streak` 不是 null 時寫「連 N 根漲停」。
      - 加入後漲跌（`%`，未還原除權息）、備註。
      - 可當沖、處置中、即將處置、有個股期貨：各寫「是」、「否」或「不知道」。
  - 金鑰區塊（只有帳號）：
    - 輸入框：`type="password"`、`autoComplete="off"`、`spellCheck={false}`，送出後清空。
    - 按鈕「儲存並測試」、「移除金鑰」。
    - 狀態文字照第 6 節逐字。
  - 手機 320px 寬不能有橫向捲動。表格在窄螢幕改成一檔一張卡。

- [ ] **Step 2: 驗證**：`npm run build` 成功；`npm test`、`npm run typecheck`、`npx eslint src --quiet` 通過。

- [ ] **Step 3: Commit** `feat(truewave): /truewave page with the list and the key`

---

### Task 9: 假真波伺服器、畫面 QA 與紀錄

**Files:**
- Create: `scripts/qa/fake-truewave.mjs`, `scripts/qa/desk-truewave.mjs`, `docs/truewave-watchlist-2026-12-06.md`
- Modify: `scripts/qa/desk-server.mjs`（把 `TRUEWAVE_API_BASE`、`TRUEWAVE_NOW_ISO` 傳給 app 子程序；沒設就不傳）

- [ ] **Step 1: 假伺服器** `scripts/qa/fake-truewave.mjs <port>`：
  - `Bearer wl_` + 32 個 `a` → 200。回應形狀照設計文件「真波股研的回覆」，包含：
    - 頂層 `user` 欄位。
    - `items`：2330、3037（TWSE），6488（OTC），00878（TWSE）。
    - 至少一項 `tradable` 是 `null`，一檔 `streak` 是 2，`volumeLots` 帶小數。
  - `Bearer wl_` + 32 個 `b` → 401。
  - 其他 → 401。
  - 每個請求記一行到 stdout（不含金鑰）。

- [ ] **Step 2: QA 腳本** `scripts/qa/desk-truewave.mjs <label> <proxyPort>`，結構照 `scripts/qa/desk-coach.mjs`。desk-server 用 `TRUEWAVE_NOW_ISO=2026-10-21T20:00:00+08:00` 和假伺服器的 base 啟動。檢查：
  1. 新瀏覽器開 `/?from=truewave&watch=2330,3037,00878` → 入場碼 → 網址已不含 `from`、`watch` → 大廳顯示「已收到真波清單 3 檔，登入或開始練習後就會存進你的帳號」。
  2. 開始練習（訪客）→ 選日期 10/22 → 選股器說明以「預設：你的真波觀察清單」開頭、已選 2 檔（2330、3037）→ 按「改用平常預設」→ 已選檔數變回平常預設 → 開局成功。
  3. 選日期 10/21 → 出現「你的真波清單從 10/22（四）的教材起才會用」。
  4. 390px 和 320px：收合列有「・真波」，沒有橫向捲動。
  5. 註冊帳號（照 `desk-guest.mjs` 的註冊流程）→ `/truewave` → 貼 `wl_`+`b`×32 → 顯示「金鑰無效，或真波會員已停用／到期」；貼 `wl_`+`a`×32 → 列出 4 檔，6488、00878 顯示「本站沒有行情」，有「不知道」。
  6. 頁面 HTML 和所有 API 回應裡都找不到 `wl_aaaa…` 和 `U123` 這類 `user` 值。
  - 每一步截圖存到 `artifacts/trading-desk-qa/<label>/`。

- [ ] **Step 3: 跑全套**：
  - `npm test`、`npm run typecheck`、`npx eslint src --quiet`、`npm run build`。
  - 新的 `desk-truewave`。
  - 回歸：`desk-picker`、`desk-lessons`、`desk-pages`、`desk-guest`、`desk-coach`。
  - Expected：全部通過。有失敗就照記憶裡的 QA 怪癖（埠號被占、desk-server 掛掉）先排除環境問題再判斷。

- [ ] **Step 4: 紀錄** `docs/truewave-watchlist-2026-12-06.md`：
  - 做了什麼、驗證結果（數字），以及設計文件「我的決定」逐條對應到哪個檔案。
  - 上線步驟：等使用者說「上線」→ 合併進主線 → 照 `docs/deployment-2026-10-12.md` 部署 → 站長照設計文件「用真的金鑰測」做一次。
  - 律師稿要補「真波清單與金鑰」這類資料。

- [ ] **Step 5: Commit** `qa(truewave): fake truewave server, desk-truewave and the record`
