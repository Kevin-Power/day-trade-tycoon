# 接收真波股研觀察清單（2026-12-06，分支完成、未上線）

依據：使用者 2026-12-05 貼上的需求「請在當沖大富翁加上『接收真波股研觀察清單』的功能」，以及真波股研的回覆（Q1–Q8、補充 1–2）。設計文件 `docs/superpowers/specs/2026-12-05-truewave-watchlist-design.md`。分支 `claude/truewave-watchlist`（從主線 c46def5 開出），**沒有合併、沒有 push、沒有部署**。

## 做了什麼

| 項目 | 內容 |
|---|---|
| 連結 | `/?from=truewave&watch=2330,3037,00878`：只有 `from` 剛好是 `truewave` 才讀 `watch`。代號先轉大寫再查格式、去重、最多 50 檔。過入場碼後網址上的 `from`、`watch` 會拿掉，代號暫存在分頁裡，等有登入（帳號或試玩訪客）才送伺服器。 |
| 存清單 | 每人一份 `truewave_watchlists`。新連結取代舊清單，舊代號保留較早的起算日。本站沒有行情的（上櫃、ETF、不存在）不存，算「略過」。 |
| 起算日 | 以大富翁收到的台北時間為準：09:00 前收到算前一天，09:00 以後算當天。教材日比起算日晚，才用這份清單。不用真波的 `addedDataDate`。 |
| 選股器 | 隔天起的教材，預設自選就是真波清單（本站有行情的那些），說明「預設：你的真波觀察清單（10/21 收到，2 檔）」，旁邊「改用平常預設」／「改用我的真波清單」。還用不到的日子照舊，多一行「你的真波清單從 10/22（四）的教材起才會用（預計收盤後約 17:30 上架）」。手機收合列寫「股票 2 檔・真波」。講師上課日不換預設，真波清單只當選項。 |
| 大廳 | 還沒存進帳號前：「已收到真波清單 3 檔，登入或開始練習後就會存進你的帳號」。存好後：「已收到真波觀察清單 2 檔（略過 1 檔：本站沒有行情）。預計 10/22（四）收盤後約 17:30 教材上架，開局就會預設用這份清單。」有清單或金鑰的人多一張「真波股研觀察清單 N 檔」卡片。 |
| `/truewave` | 清單每檔：代號、名稱、市場、「10/22 起可練」或「本站沒有行情」。用金鑰同步的再加加入時間、真波收盤、漲跌幅、張數、漲停（連 N 根）、加入後漲跌、備註、可當沖／處置中／即將處置／有個股期貨（是／否／不知道）。真波的數字只在這頁。 |
| 金鑰 | 只有帳號能設。格式不對（不是 `wl_` + 32 字）不送真波；401 寫「金鑰無效，或真波會員已停用／到期」；其他錯誤寫「真波股研暫時連不上，請稍後再試」。金鑰用 AES-256-GCM 加密存，金鑰本身不回到瀏覽器。進大廳或交易台時同步，每人 10 分鐘最多真的呼叫一次。 |
| QA 工具 | `scripts/qa/fake-truewave.mjs`（假真波，回應照真波的真實形狀，含頂層 `user`）、`scripts/qa/desk-truewave.mjs`（會員走一遍）、`scripts/qa/desk-server.mjs` 可以帶 `TRUEWAVE_API_BASE`、`TRUEWAVE_NOW_ISO`（沒設就不帶）。 |

提交：9869cc1、bdd0e2d、d340dac、fe6a85d、113cde3、51d8c2e、9a43687、bec04fe、31185b3、99b45ba、833e324，以及本紀錄這次的 QA 提交。

## 設計文件「我的決定」對應的檔案

| # | 決定 | 檔案 |
|---|---|---|
| 1 | 帳號和訪客都能收連結清單；訪客轉帳號時較新的留下；只有帳號能設金鑰 | `src/lib/truewave-api.server.ts`（import 不分帳號訪客，setKey／removeKey 對訪客 403）、`src/lib/truewave-store.server.ts` `moveTruewaveList`、`src/lib/guest-link.server.ts` |
| 2 | 新連結取代舊清單，舊代號保留較早起算日 | `src/lib/truewave.ts` `mergeFromDates`、`src/lib/truewave-store.server.ts` `saveLinkList` |
| 3 | 設了能用的金鑰時，連結只觸發同步 | `src/lib/truewave-api.server.ts` `importLink`（裁定 R1、R11、R12）、`src/lib/truewave-store.server.ts` `hasWorkingKey`（R7） |
| 4 | 起算日看大富翁收到的時間，09:00 分界 | `src/lib/truewave.ts` `taipeiFromDate`、`splitForLesson`；`src/routes/api/truewave.ts`（`TRUEWAVE_NOW_ISO` 只給 QA） |
| 5 | 代號存在與否看最新教材日的上市股票表 | `src/lib/lessons/daily-lessons.server.ts` `newestDayStocks`、`src/lib/truewave-api.server.ts` |
| 6 | 網址超過 50 檔取前 50 並告知 | `src/lib/truewave.ts` `parseTruewaveLink`（`LINK_MAX`、`full`）、`importNotice` |
| 7 | 先轉大寫再檢查格式 | `src/lib/truewave.ts` `parseTruewaveLink`、`src/lib/truewave-api.server.ts` `parseAction` |
| 8 | 講師上課日不換預設 | `src/lib/truewave-picker.ts` `overlayTruewave` |
| 9 | 加密金鑰從 `BETTER_AUTH_SECRET` 導出 | `src/lib/truewave-store.server.ts`（HKDF-SHA256，info `truewave-api-key v1`） |
| 10 | 真波的收盤數字只在 `/truewave` | `src/components/truewave-page.tsx`、`src/lib/truewave-view.ts`；選股器 `src/lib/truewave-picker.ts` 不讀真波數字 |
| 11 | 同步每人 10 分鐘最多一次，進大廳或交易台時觸發 | `src/lib/truewave-sync.server.ts`（`SYNC_EVERY_MS`、同人合併）、`src/lib/truewave-client.server.ts`（8 秒、1 MB、不跟轉址、全站 4 個）、`src/components/truewave-lobby.tsx`、`src/components/morning-practice.tsx` |
| 12 | 說明書這次不改 | 沒有改 `src/routes/manual.tsx`、`public/daytrade-tycoon-manual.pdf` |
| 13 | 只做到分支完成並驗證 | 本紀錄；分支未合併 |

存放：`migrations/0012_truewave.sql`（兩張表都 `ON DELETE CASCADE`，訪客 30 天刪除時一起刪）。

## 驗證（2026-12-06）

- `npm test` 共 1,475 個測試，1,471 個通過、4 個略過、0 個失敗。`npm run typecheck`、`npx eslint src --quiet` 乾淨；`npm run build` 通過。
- `desk-truewave`（Chromium／Chrome，假真波 + desk-server，時鐘 10/21 20:00）：
  - 通過：連結過入場碼後網址乾淨、大廳待存提示、10/22 預設是 2330 和 3037（已選 2 檔）、改用平常預設變回 20 檔再改回來、用平常預設開局成功（20 檔）、10/21 顯示「從 10/22（四）…才會用」、收到後的大廳提示逐字相符、手機 390 和 320 收合列有「・真波」且沒有橫向捲動、訪客註冊後清單搬進帳號（2 檔）、格式不對的金鑰完全沒送到假真波、wl_+b×32 顯示「金鑰無效…」且沒存、wl_+a×32 列出 4 檔（6488 上櫃、00878 都是「本站沒有行情」，有「不知道」、「連 2 根漲停」、「51,234.56 張」）、狀態「已設定，上次同步 10/21 20:00」、帳號 10/27 選股器「清單 4 檔：2 檔本站沒有行情」。
  - 金鑰和真波的 `user`（LINE 編號）：443 個回應（90 個 API）、每頁 HTML、網址、cookie、localStorage、sessionStorage，以及 runtime 的 1,742 個檔案（資料庫、紀錄）裡都找不到。假真波只收到 2 次呼叫（一次 401、一次 200）。
  - 不通過 1 項：320×640 時「用這個計畫開始」掉到第一個畫面外（見下面 B1）。
- 修正第 1 輪（審查意見，只改 QA 工具）：假真波改成 6488 整個 `tradable: null`、2330 整個 `latest: null`（3037、00878 保留單項 null）；desk-truewave 確認 6488 四項都寫「不知道」、2330 的收盤／漲跌幅／張數是「—」、漲停「不知道」，都不會寫「否」。假真波的呼叫只算這一輪開始之後的（開跑前先手動打一次，被排除了），貼金鑰前 0 次、停用金鑰剛好 1 次。B1、B2、B3 三個手機問題一律算「不通過」（訊息前面標 B1:／B2:／B3:），等產品修好才會通過；其他觀察是備註。重跑結果：只有 9 項 B1–B3 不通過（B3 6 項：1366、390、320 各「待存」和「存好後」兩行；B2 2 項：390、320；B1 1 項：320），其他全部通過；444 個回應（91 個 API）、1,742 個檔案都沒有金鑰和 `user`。
- 回歸（新的 desk-server，沒帶真波設定）：desk-picker、desk-lessons、desk-pages、desk-guest、desk-coach 全部通過。
- 紀錄：`artifacts/trading-desk-qa/truewave-logs/`（`desk-truewave.log`、`desk-truewave-results.json`、`desk-truewave-fix1.log`、`desk-truewave-fix1-results.json`、`start-button.log`、`evening.json`），截圖在 `artifacts/trading-desk-qa/truewave/`、`truewave-fix1/` 和 `truewave-evening/`（不進 git）。

## QA 找到的問題（沒有改程式，等決定）

| # | 問題 | 怎麼重現 | 應該 | 實際 | 截圖 |
|---|---|---|---|---|---|
| B1 | 小手機上「用這個計畫開始」被擠到畫面外 | 帶連結進來、開始練習，手機寬度 | 開始按鈕在計畫的第一個畫面（desk-guest 的規則：大廳兩下到 09:00） | 「改用平常預設」多一列 54px，按鈕底部從 616px 變 670px。320×640、375×667（iPhone SE 2／3、iPhone 8）都超出畫面；底部分頁列（從 579／606px 起）本來就蓋住一部分，沒清單時也是（舊問題） | `truewave/320-2-picker-folded.png`，數字 `start-button.log` |
| B2 | 手機上看不出清單為什麼沒用 | 晚上（教材最新那天收盤後）點真波連結，手機開始練習 | 看得到「你的真波清單從 10/28（三）的教材起才會用」 | 收合時只寫「股票 20 檔 · 看／改」，整個計畫畫面沒有「真波」兩個字；要按「看／改」才看得到。電腦版會顯示。這是最常見的情況（真波約 21:30 才更新） | `truewave-evening/390-2-plan.png`、`390-3-plan-open.png`、`1366-2-plan.png` |
| B3 | 大廳的真波提示在很下面 | 帶連結過入場碼 | 一進大廳就看得到 | 待存提示在 1080px（1366×900）、1622px（390×844）、1504px（320×640）；存好後的提示在 1821px（390）、1743px（320）。第一個畫面完全沒有 | `truewave/390-1-lobby-first-screen.png`、`390-1-lobby-link.png` |
| B4 | 連結收來的股票寫「市場不明」 | 訪客或帳號的 `/truewave`（只有連結清單） | 2330 台積電寫「上市」（本站有行情的都是上市股） | 「市場不明」 | `truewave/1366-8-truewave-guest.png` |
| B5 | 金鑰同步後頁首還寫連結那次的數字 | 先收連結、再貼金鑰 | 頁首說的是現在這份清單 | 4 檔清單上面寫「10/21 20:00 收到 3 檔，略過 1 檔」（裁定 R6 保留 last_import） | `truewave/1366-11-key-ok.png` |
| B6 | 訪客的 `/truewave` 沒有註冊連結 | 訪客開 `/truewave` | 「註冊學員帳號後才能設定金鑰」旁有連結 | 只有字 | `truewave/1366-8-truewave-guest.png` |
| B7 | 金鑰欄在整份清單下面 | 用金鑰同步後的 `/truewave` | 會員從真波「到當沖大富翁貼上金鑰」來，一眼找到金鑰欄 | 每檔卡片在手機上約 430px，真波最多 200 檔，金鑰欄在最底下；頁面也沒說金鑰在真波哪裡拿 | `truewave/390-12-truewave-keyed.png` |
| B8 | 小地方 | 320 寬的 `/truewave`；電腦版兩欄卡片 | — | 標題斷成「真波股研觀察清 / 單」、「回大 / 廳」；「加入時間」日期和時間被拆到兩行 | `truewave/320-12-truewave-keyed.png`、`1366-11-key-ok.png` |

## 沒有測到

- 真的真波（只有站長能做，見下面）；真的 iPhone Safari、LINE 內建瀏覽器（本機 WebKit 被 Smart App Control 擋）；sessionStorage 不能用的瀏覽器（只有單元測試）。
- 連結剛好 50 檔的提示、真波回 405／500／502／530 HTML／逾時（只有單元測試）；畫面上的 10 分鐘節流。

## 上線步驟（等使用者說「上線」）

1. 先決定 B1–B8 要不要修、怎麼修。
2. 合併進主線（`codex/course-handover`）。會和 `claude/coach-records`、`claude/privacy-gaps` 在 `src/components/lobby.tsx`、`scripts/qa/desk-server.mjs` 衝突，遷移檔號 0012 已避開 0010、0011。
3. 照 `docs/deployment-2026-10-12.md` 部署：preflight → host.ps1 stop → backup → activate → host.ps1 start → verify-release → post-checks。正式環境**不設** `TRUEWAVE_API_BASE`、`TRUEWAVE_NOW_ISO`。
4. 站長本人照設計文件「用真的金鑰測」做一次：用自己的 LINE 登入真波、在 `/admin` 開通、加上市／上櫃／ETF 各一檔、複製金鑰到 `https://rich.yilutek.com/truewave` 貼上、走一次「帶 N 檔到當沖大富翁」、最後停用會員，確認顯示「金鑰無效，或真波會員已停用／到期」而且清單還在。我不能代貼金鑰。

## 律師稿要補

`claude/privacy-gaps` 的隱私權政策草稿還沒寫到這次的新資料，上線前要補：

- 真波觀察清單（代號、名稱、市場、備註、加入時間、真波的收盤事實），存在帳號或訪客帳號下，訪客 30 天刪除時一起刪。
- 真波金鑰：加密存放，只用來向真波讀清單，可隨時移除；不回傳到瀏覽器、不記在紀錄檔。
- 真波回應裡的 `user`（含 LINE 使用者編號）一律丟掉，不存、不記錄、不比對。
