# 江波圖三關價 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 交易台的江波圖（放大、±10%）和 K 線畫出每檔股票的上關、中關、下關三條虛線，數字用前一個交易日整天的高低點算。

**Architecture:** 伺服器在組這一局的 catalog 時，讀前一個已上架全市場交易日的分鐘資料（`readSymbolBars`），算出三關價放進 `MorningCatalog.symbols[].gates`。交易台把它們轉成現有 `levels` 畫出，並放進放大刻度的計算。

**Tech Stack:** TypeScript、React、canvas（`src/components/charts.tsx`）、`node:test`、Playwright QA。

**Spec:** `docs/superpowers/specs/2026-12-06-three-gates-design.md`（先讀完）。

## Global Constraints

- 只在 `.worktrees/three-gates`（分支 `claude/three-gates`）工作；不碰正式環境、不 push、不合併。
- 提交：`git -c user.name=Claude -c user.email=noreply@anthropic.com commit`，訊息最後一行 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`。只 `git add` 自己的檔。
- 每個任務提交前跑 `npm test`、`npm run typecheck`、`npx eslint src --quiet`（不要 `npm run lint`）。
- 公式：上關 = 昨低 + (昨高 − 昨低) × 1.382；中關 = (昨高 + 昨低) ÷ 2；下關 = 昨高 − (昨高 − 昨低) × 1.382。三個數都用 `roundToTick`（`src/lib/market/ticks.ts`）取到升降單位。
- 昨高、昨低 = 前一個已上架全市場交易日（`ref.previousDays.at(-1)`）這檔股票整天所有分鐘列的最高 `h`、最低 `l`。拿不到就沒有三關價（`null`），不畫。
- 標籤文字：`上關`、`中關`、`下關`，價格由圖表照現有規則接在後面（例如「上關 1,250」）。
- 放大：三關價算進 `chartZoomBand`（使用者選 B）。±10%：超出 `previous × (1 ± 0.1)` 的那條不畫。
- 自選小江波圖不畫。不加開關。
- 新虛線 `lineCap = "butt"`（`desk-sharpness` 會檢查虛線列的模糊像素）。

## Review Focus

1. **前一天沒有這檔或沒有前一天**（例如資料裡的第一個全市場交易日、新上市股；真實資料從 10/16 起是全市場，10/21 有前一天 10/20，只有測試假資料只放 10/21 一天時它才沒有）：期待那檔沒有三關價、圖上沒有線，也不會丟錯。（Task 1 測試 `no previous day, no gates`）
2. **±10% 模式下三關價超出漲跌停**：期待那條不畫，其他照畫，刻度不變。（Task 2 測試 `fixed band drops a gate beyond ±10%`）
3. **三條線和成本、停利、停損、前高擠在一起**：期待線全畫，放不下的三關標籤被省略，成本、停利、停損、前高的標籤優先保留。（Task 2：在 `fitLabels` 的排序裡，三關排在其他 level 之後，並有測試）
4. **整天只有零星成交的股票**（高 = 低）：期待三條線同價、不丟錯。（Task 1 測試 `flat day gives one price`）
5. **真實資料對得上**：期待某一天某檔的三關價，跟直接從前一天 gz 檔手算的一致。（Task 2 的真實資料檢查步驟）

---

### Task 1: 三關價計算與 catalog 欄位

**Files:**
- Create: `src/lib/market/three-gates.ts`, `src/lib/market/three-gates.test.ts`
- Modify: `src/lib/morning.ts`（`MorningCatalog.symbols[]` 加 `gates?: ThreeGates | null`）、`src/lib/lessons/daily-lessons.server.ts`（`buildRunSource` 填 `gates`）
- Test: `src/lib/lessons/daily-lessons.test.ts`（加案例）

**Interfaces:**
- Produces:
  ```ts
  // src/lib/market/three-gates.ts (pure, browser-safe)
  export type ThreeGates = { upper: number; middle: number; lower: number };
  export function threeGates(high: number, low: number): ThreeGates | null; // null unless both finite, > 0, high >= low
  export function dayHighLow(rows: readonly (readonly number[])[]): { high: number; low: number } | null; // rows [t,o,h,l,c,v,a]; ignores h/l <= 0
  export function gateLevels(gates: ThreeGates | null | undefined, previous: number, band?: number): { price: number; label: string; tone: "gate" }[];
  // band given (±10% fixed): drops a gate outside previous*(1±band); band undefined: keeps all three
  // (as built, after rulings G1 and G2 revised 2026-12-06: the desk passes ±10% on 江波, 放大 and K線 alike)
  ```

- [ ] **Step 1: 寫失敗的測試** `three-gates.test.ts`：
  - `threeGates(110, 100)` → `{ upper: roundToTick(113.82), middle: 105, lower: roundToTick(96.18) }`（寫出實際數字斷言）。
  - `flat day gives one price`：`threeGates(50, 50)` 三個都是 50。
  - `threeGates(0, 10)`、`threeGates(NaN, 1)`、`threeGates(9, 10)` → `null`。
  - `dayHighLow` 取全部列的最大 h、最小 l，忽略 h 或 l ≤ 0 的列；空陣列回 `null`。
  - `gateLevels(g, 100, 0.1)` 去掉 > 110 或 < 90 的那條；`gateLevels(g, 100)` 三條全留；`gateLevels(null, 100)` 回 `[]`。
  - daily-lessons：`buildRunSource gives gates from the previous day` 用該檔現有 fixture 的兩個連續全市場日，斷言某檔 `catalog.symbols[0].gates` 等於用前一天 bars 手算的值；`no previous day, no gates`（第一個全市場日）斷言 `gates === null`。

- [ ] **Step 2: 跑測試確認失敗**
  Run: `node --experimental-strip-types --test src/lib/market/three-gates.test.ts src/lib/lessons/daily-lessons.test.ts`
  Expected: FAIL

- [ ] **Step 3: 實作**
  - `buildRunSource`：對這一局的每個代號，用 `readSymbolBars(dir, ref.previousDays.at(-1), code)` 讀前一天的列，交給 `dayHighLow`、`threeGates`。
    - 讀檔要在這個函式原本讀檔的地方（交易外）。用 `mapLimited` 和 `READ_CONCURRENCY`。
    - 結果按 `(前一天日期, 代號)` 放進一個有上限的 `Lru` 快取，比照同檔其他快取（例如 `breakoutTimes`）。
    - 讀不到就是 `null`。
  - `ref` 若沒有 `previousDays` 的最後一天，全部 `gates: null`。

- [ ] **Step 4: 跑測試確認通過**，再跑全套。Expected: PASS

- [ ] **Step 5: Commit** `feat(gates): 三關價 from the previous day's full-day high and low in the run's catalog`

---

### Task 2: 江波圖畫三關價、刻度、QA 與真實資料檢查

**Files:**
- Modify:
  - `src/components/charts.tsx`（`levels[].tone` 加 `"gate"`；色票 `gate` 讀 `--color-gate`；`fitLabels` 排序把 gate 標籤排在其他 level 之後）
  - `src/trading-desk.css`（淺色、深色主題的 `--color-gate`）
  - `src/components/morning-practice.tsx`（主圖 `levels` 加上 `gateLevels(...)`；`chartZoomBand` 的價位加上三關價）
- Create: `scripts/qa/desk-gates.mjs`
- Test: `src/lib/market/chart-data.test.ts` 或 `src/lib/market/three-gates.test.ts`（加案例）

**Interfaces:**
- Consumes: Task 1 `ThreeGates`、`gateLevels`、`catalog.symbols[].gates`。

- [ ] **Step 1: 寫失敗的測試**：
  - `chartZoomBand counts the gates`：`chartZoomBand(100, [101, 99, 104.5])` 的結果是 0.05（原本只有 101、99 時是 0.02）。可以直接用現有函式加一筆斷言，證明把三關價放進價位清單就會撐開。
  - `fixed band drops a gate beyond ±10%`：`gateLevels({ upper: 111, middle: 100, lower: 89 }, 100, 0.1)` 只剩中關。
  - 標籤排序：如果排序是抽成純函式，就測「gate 排在 level 之後」；如果寫在 `charts.tsx` 裡面，就把排序抽成 `chart-data.ts` 的小函式再測。

- [ ] **Step 2: 實作**：
  - `morning-practice.tsx` 的主圖：
    - `const gates = gateLevels(symbol.gates, symbol.previousClose, zoom || candles ? undefined : JIANGBO_BAND)`
    - `levels = [...holdingLevels(held), ...gates]`
    - `chartZoomBand` 的價位清單加上 `gates` 的價格。
  - 色票：顏色要跟琥珀（前高、昨高）、紅綠（停利、停損、漲跌停）、藍（成本）、`--color-ema-fast`、`--color-ema-slow` 分得開；淺色、深色主題都要清楚。
  - 自選的小江波圖不動。

- [ ] **Step 3: 跑測試**：`npm test`、`npm run typecheck`、`npx eslint src --quiet`。Expected: PASS

- [ ] **Step 4: 畫面 QA** `scripts/qa/desk-gates.mjs <label> <proxyPort>`，寫法照 `scripts/qa/desk-jiangbo.mjs`，先 `npm run build`，再用 `scripts/qa/desk-server.mjs` 起伺服器：
  - 開 10/22 的教材開局，主圖畫布的 `dataset.levels` 包含 `上關`、`中關`、`下關`。
  - 放大和 ±10% 各一次；1440、390、320 寬各截一張圖，淺色和深色主題各一次。
  - 截圖存到 `artifacts/trading-desk-qa/<label>/`。
  - 跑 `desk-sharpness`、`desk-jiangbo`、`desk-layout --strict`、`desk-phone`，不能退步。

- [ ] **Step 5: 真實資料檢查**（唯讀）：
  - 用 `MARKET_DATA_DIR=C:\Users\kevin\YilutekServices\DayTradeTycoon\market-data` 起 desk-server。它只讀不寫。
  - 開 2026-12-04 的教材，用台積電（2330）開局，從 `dataset.levels` 讀出三關價。
  - 另寫一段獨立的 Node 計算：直接 gunzip 讀 `days/2026-12-03/symbols/2330.json.gz`，取最大 h、最小 l，套公式和升降單位。
  - 兩邊數字要一樣。把兩邊數字寫進 QA 紀錄。

- [ ] **Step 6: Commit** `feat(gates): draw 上關／中關／下關 on the desk 江波圖, counted in 放大` 和 `qa(gates): desk-gates and the real 12/04 check`
