# 接收真波股研觀察清單（2026-12-06，分支完成、未上線）

依據：使用者 2026-12-05 貼上的需求「請在當沖大富翁加上『接收真波股研觀察清單』的功能」，以及真波股研的回覆（Q1–Q8、補充 1–2）。設計文件 `docs/superpowers/specs/2026-12-05-truewave-watchlist-design.md`。分支 `claude/truewave-watchlist`（從主線 c46def5 開出），**沒有合併、沒有 push、沒有部署**。

## 做了什麼

| 項目 | 內容 |
|---|---|
| 連結 | `/?from=truewave&watch=2330,3037,00878`：只有 `from` 剛好是 `truewave` 才讀 `watch`。代號先轉大寫再查格式、去重、最多 50 檔。過入場碼後網址上的 `from`、`watch` 會拿掉，代號暫存在分頁裡，等有登入（帳號或試玩訪客）才送伺服器。 |
| 存清單 | 每人一份 `truewave_watchlists`。新連結取代舊清單，舊代號保留較早的起算日。本站沒有行情的（上櫃、ETF、不存在）不存，算「略過」。 |
| 起算日 | 以大富翁收到的台北時間為準：09:00 前收到算前一天，09:00 以後算當天。教材日比起算日晚，才用這份清單。不用真波的 `addedDataDate`。 |
| 選股器 | 隔天起的教材，預設自選就是真波清單（本站有行情的那些），說明「預設：你的真波觀察清單（10/21 收到，2 檔）」，旁邊「改用平常預設」／「改用我的真波清單」。還用不到的日子照舊，多一行「你的真波清單從 10/22（四）的教材起才會用（預計收盤後約 17:30 上架）」。手機收合列寫「股票 2 檔・真波」；收合時「改用平常預設」放在「看／改」裡面，還用不到的日子收合列下面一行短句「你的真波清單 10/22（四）起才會用」（最終修正）。講師上課日不換預設，真波清單只當選項。 |
| 大廳 | 還沒存進帳號前：「已收到真波清單 3 檔，登入或開始練習後就會存進你的帳號」。存好後：「已收到真波觀察清單 2 檔（略過 1 檔：本站沒有行情）。預計 10/22（四）收盤後約 17:30 教材上架，開局就會預設用這份清單。」這兩行放在大廳最上面（最終修正）。提示只給存的那個人看，過了預計日就不再出現；連結暫存 30 分鐘沒送出就作廢（共用的教室手機）。有清單或金鑰的人多一張「真波股研觀察清單 N 檔」卡片。 |
| `/truewave` | 清單每檔：代號、名稱、市場（本站有行情的一律「上市」）、「10/22 起可練」或「本站沒有行情」。用金鑰同步的再加加入時間、真波收盤、漲跌幅、張數、漲停（連 N 根）、加入後漲跌、備註、可當沖／處置中／即將處置／有個股期貨（是／否／不知道）。真波的數字只在這頁。還沒有能用的金鑰時，金鑰欄在清單上面，並寫「金鑰在真波股研：觀察清單頁 › 接下單、看盤系統（API）› 複製」；訪客有「註冊學員帳號」按鈕。「收到 N 檔，略過 k 檔」只在清單來自連結時顯示（最終修正）。 |
| 金鑰 | 只有帳號能設。格式不對（不是 `wl_` + 32 字）不送真波；401 寫「金鑰無效，或真波會員已停用／到期」；其他錯誤寫「真波股研暫時連不上，請稍後再試」。金鑰用 AES-256-GCM 加密存，金鑰本身不回到瀏覽器。進大廳或交易台時同步，每人 10 分鐘最多真的呼叫一次。有能用的金鑰時，連結不會蓋掉金鑰讀來的完整清單（裁定 R14，見下）。 |
| QA 工具 | `scripts/qa/fake-truewave.mjs`（假真波，回應照真波的真實形狀，含頂層 `user`）、`scripts/qa/desk-truewave.mjs`（會員走一遍）、`scripts/qa/desk-server.mjs` 可以帶 `TRUEWAVE_API_BASE`、`TRUEWAVE_NOW_ISO`（沒設就不帶）。 |

提交：9869cc1、bdd0e2d、d340dac、fe6a85d、113cde3、51d8c2e、9a43687、bec04fe、31185b3、99b45ba、833e324、QA d6bd228、2e9d66d；最終修正 ea9293e、6eb073c、6e30fc3、8b2fbf6、a3edc5d，以及本紀錄這次的 QA 提交。

## 設計文件「我的決定」對應的檔案

| # | 決定 | 檔案 |
|---|---|---|
| 1 | 帳號和訪客都能收連結清單；訪客轉帳號時較新的留下；只有帳號能設金鑰 | `src/lib/truewave-api.server.ts`（import 不分帳號訪客，setKey／removeKey 對訪客 403）、`src/lib/truewave-store.server.ts` `moveTruewaveList`、`src/lib/guest-link.server.ts` |
| 2 | 新連結取代舊清單，舊代號保留較早起算日 | `src/lib/truewave.ts` `mergeFromDates`、`src/lib/truewave-store.server.ts` `saveLinkList` |
| 3 | 設了能用的金鑰時，連結只觸發同步 | `src/lib/truewave-api.server.ts` `keyedImport`、`importLink`（裁定 R1、R14；R14 取代 R11、R12 的退路）、`src/lib/truewave-store.server.ts` `hasWorkingKey`（R7） |
| 4 | 起算日看大富翁收到的時間，09:00 分界 | `src/lib/truewave.ts` `taipeiFromDate`、`splitForLesson`；`src/lib/truewave-client.server.ts` `truewaveNow`（`TRUEWAVE_NOW_ISO` 只在 `TRUEWAVE_API_BASE` 指到本機假伺服器時有效） |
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

### 最終修正（2026-12-06，整支分支審查之後）

審查通過伺服器端，要求上線前修 A1–A12（`.superpowers/sdd/2026-12-06-truewave-watchlist/final-fix-brief.md`）。改了什麼：

- **晚上用手機點連結的會員一進來就看得到（B2、B3）**：大廳的「已收到真波清單 N 檔…」和存好後的提示移到大廳最上面（英雄區塊上方），只有帶連結或有提示的人才有，一般學員的大廳不變；卡片留在原處。手機收合的選股器在還用不到清單的日子，日期列下面多一行短句「你的真波清單 10/28（三）起才會用」（完整那句在「看／改」裡）。
- **連結不會蓋掉金鑰讀來的完整清單（裁定 R14，取代 R11、R12 的退路）**：有能用的金鑰時——一分鐘內剛確認過（ok）就直接回 `{ ok: true, synced: true, count }`，什麼都不寫；強制同步成功也是 `synced: true`；真波連不上（或剛連不上、這次不再打）而現在的清單是金鑰讀來的，清單不動，回 `{ ok: true, synced: false, kept: true }`，大廳寫「真波股研暫時連不上，清單維持原樣，下次進教室會再同步」；只有金鑰被拒（401）或手上沒有金鑰清單時，才把連結的代號當一般匯入存下來。
- **連結暫存只在伺服器真的處理過才清掉**：2xx 或 400 才清；401、403、408、429、5xx、網路錯誤都留著下次再送（`clearsPendingLink`、`importOutcome`，純函式有單元測試）。`/api/truewave` 每個 IP 每分鐘上限 120 → 240（跟 `/api/daily` 一樣；一班同一個 IP，每次載入送兩次同步，裁定 R16）。
- **小手機的開始按鈕（B1）**：收合時「改用平常預設」／「改用我的真波清單」移進「看／改」裡；收合列的「・真波」已經說了現在用哪份清單。
- **`/truewave`**：還沒有能用的金鑰（訪客、沒設金鑰的帳號、金鑰被拒）時金鑰欄在清單上面，位置在第一次載入時決定，存好金鑰後不會跳到下面（B7）；金鑰欄和訪客區都寫「金鑰在真波股研：觀察清單頁 › 接下單、看盤系統（API）› 複製」；本站有行情的股票寫「上市」（B4）；「收到 N 檔，略過 k 檔」只在清單來自連結時顯示（B5）；訪客多一個「註冊學員帳號」按鈕，連到 `/login?mode=up&next=/truewave`（B6）。
- **沒有可練的股票時不亂承諾**：連結裡全是上櫃／ETF（存 0 檔）時，提示改成「本站目前只有上市股票，這份清單沒有可練的股票（略過 k 檔：本站沒有行情）」。
- **共用的教室手機（裁定 R15）**：提示存的時候帶使用者編號，只給那個人看；過了提示的預計日就丟掉（用這台裝置自己的時鐘，規則跟伺服器的起算日一樣，手機時間不準也不會永遠留著或馬上消失）。連結暫存 30 分鐘沒送出就作廢。
- **超過 80 檔可練的取哪些（裁定 R9）**：依前一交易日成交值取前 80 檔（2026-12-06 改，原本依代號）；前一日沒有成交值的排最後、同值依代號，選好後仍按代號排列；不用上課日當天的成交值（09:00 前不看當天）。
- **大廳卡片不會不見**：同步的回應回來、畫面接到了，才算這個人同步過；工作階段檢查讓元件重跑時不會丟掉結果。
- **QA 時鐘有防護**：`TRUEWAVE_NOW_ISO` 只在 `TRUEWAVE_API_BASE` 指到本機（loopback）假伺服器時有效（`truewaveNow`），正式環境就算誤設也不會動到日期規則。

驗證（2026-12-06）：

- `npm test` 共 1,488 個測試，1,484 個通過、4 個略過、0 個失敗。`npm run typecheck`、`npx eslint src --quiet` 乾淨；`npm run build` 通過（建置前確認沒有其他 `run-vite.mjs … build`）。
- `desk-truewave`（白天，時鐘 10/21 20:00，標籤 `truewave-final`）**全部通過，0 個失敗**。B1–B7 都是硬性檢查；手機多了 375×667（iPhone SE 2／3、iPhone 8）；676 個回應（133 個 API）、1,742 個 runtime 檔案裡都沒有金鑰和真波的 `user`；假真波這輪只收到停用金鑰 1 次（401）和好金鑰（200），貼金鑰前 0 次。
  - 開始按鈕底部（第一個畫面高度內）：清單當天可用 616px（390×844、375×667、320×640）；清單還用不到、收合列多一行短句 637px；沒有清單的一般訪客 616px（375×667、320×640）。改用平常預設在「看／改」裡 44px 高。
  - 大廳：待存那行在 108px（1366×900）、204px（390、375）、256px（320）；存好後的提示底部 341px（390×844）、365px（375×667）、417px（320×640），1366 的提示從 87px 開始。關閉按鈕 44px。
  - `/truewave`：訪客的註冊區在 144px、第一張卡片 318px；帳號沒金鑰時金鑰欄在 144px、清單 350px；存好金鑰後金鑰欄還在上面（140px），頁首沒有「收到 N 檔」。2330、3037 寫「上市」。
  - R14 畫面驗證：剛同步過的帳號再點一次連結（只帶 2330），大廳寫「已從真波同步 4 檔」，清單仍是金鑰的 4 檔，真波 0 次呼叫。新註冊的帳號看不到訪客那份提示（提示跟人走）。
  - 一般訪客（沒帶連結）的大廳和計畫畫面完全沒有「真波」兩個字。
- `desk-truewave … evening`（晚上，時鐘 10/27 20:00，最新教材日當晚點連結，標籤 `truewave-evening-final`）**全部通過**：390、375、320 的計畫畫面打開在 10/27，收合列下面就是「你的真波清單 10/28（三）起才會用」（185px），開始按鈕底部 637px；1366 顯示完整那句；四種寬度的大廳提示都寫「預計 10/28（三）…」且在第一個畫面內；真波 0 次呼叫。
- 回歸（新的 desk-server，沒帶真波設定）：desk-guest（5 種畫面）、desk-picker、desk-lessons、desk-pages 全部通過。
- 舊問題（不是這次造成的，沒有改）：375×667 和 320×640 的底部分頁列從 606px／579px 開始，開始按鈕（616px 起）被它蓋住一部分，一般學員也一樣。
- 紀錄：`artifacts/trading-desk-qa/truewave-logs/`（`desk-truewave-final.log`、`desk-truewave-evening.log`、`desk-*-wave.log`、`npm-test-final.log`），結果 `truewave-final/truewave.json`、`truewave-evening-final/truewave.json`，截圖在 `artifacts/trading-desk-qa/truewave-final/`、`truewave-evening-final/`。

## QA 找到的問題（B1–B7 已在最終修正修好，B8 未修）

| # | 問題 | 怎麼重現 | 應該 | 實際（修正前） | 截圖 | 狀態 |
|---|---|---|---|---|---|---|
| B1 | 小手機上「用這個計畫開始」被擠到畫面外 | 帶連結進來、開始練習，手機寬度 | 開始按鈕在計畫的第一個畫面（desk-guest 的規則：大廳兩下到 09:00） | 「改用平常預設」多一列 54px，按鈕底部從 616px 變 670px。320×640、375×667（iPhone SE 2／3、iPhone 8）都超出畫面；底部分頁列（從 579／606px 起）本來就蓋住一部分，沒清單時也是（舊問題） | `truewave/320-2-picker-folded.png`，數字 `start-button.log` | 已修（最終修正） |
| B2 | 手機上看不出清單為什麼沒用 | 晚上（教材最新那天收盤後）點真波連結，手機開始練習 | 看得到「你的真波清單從 10/28（三）的教材起才會用」 | 收合時只寫「股票 20 檔 · 看／改」，整個計畫畫面沒有「真波」兩個字；要按「看／改」才看得到。電腦版會顯示。這是最常見的情況（真波約 21:30 才更新） | `truewave-evening/390-2-plan.png`、`390-3-plan-open.png`、`1366-2-plan.png` | 已修（最終修正） |
| B3 | 大廳的真波提示在很下面 | 帶連結過入場碼 | 一進大廳就看得到 | 待存提示在 1080px（1366×900）、1622px（390×844）、1504px（320×640）；存好後的提示在 1821px（390）、1743px（320）。第一個畫面完全沒有 | `truewave/390-1-lobby-first-screen.png`、`390-1-lobby-link.png` | 已修（最終修正） |
| B4 | 連結收來的股票寫「市場不明」 | 訪客或帳號的 `/truewave`（只有連結清單） | 2330 台積電寫「上市」（本站有行情的都是上市股） | 「市場不明」 | `truewave/1366-8-truewave-guest.png` | 已修（最終修正） |
| B5 | 金鑰同步後頁首還寫連結那次的數字 | 先收連結、再貼金鑰 | 頁首說的是現在這份清單 | 4 檔清單上面寫「10/21 20:00 收到 3 檔，略過 1 檔」（裁定 R6 保留 last_import） | `truewave/1366-11-key-ok.png` | 已修（最終修正） |
| B6 | 訪客的 `/truewave` 沒有註冊連結 | 訪客開 `/truewave` | 「註冊學員帳號後才能設定金鑰」旁有連結 | 只有字 | `truewave/1366-8-truewave-guest.png` | 已修（最終修正） |
| B7 | 金鑰欄在整份清單下面 | 用金鑰同步後的 `/truewave` | 會員從真波「到當沖大富翁貼上金鑰」來，一眼找到金鑰欄 | 每檔卡片在手機上約 430px，真波最多 200 檔，金鑰欄在最底下；頁面也沒說金鑰在真波哪裡拿 | `truewave/390-12-truewave-keyed.png` | 已修（最終修正） |
| B8 | 小地方 | 320 寬的 `/truewave`；電腦版兩欄卡片 | — | 標題斷成「真波股研觀察清 / 單」、「回大 / 廳」；「加入時間」日期和時間被拆到兩行 | `truewave/320-12-truewave-keyed.png`、`1366-11-key-ok.png` | 未修（外觀，不在這次範圍） |

## 沒有測到

- 真的真波（只有站長能做，見下面）；真的 iPhone Safari、LINE 內建瀏覽器（本機 WebKit 被 Smart App Control 擋）；sessionStorage 不能用的瀏覽器（只有單元測試）。
- 連結剛好 50 檔的提示、真波回 405／500／502／530 HTML／逾時（只有單元測試）；畫面上的 10 分鐘節流。
- 最終修正裡只有單元測試、沒在畫面上走過的：真波連不上時點連結的「清單維持原樣」（假真波沒有會失敗的金鑰）、匯入回 401／429 時保留連結、連結 30 分鐘作廢、提示過了預計日消失、存 0 檔的提示。
- iPhone Safari 可能把金鑰欄當密碼問要不要儲存（`autocomplete="off"` 在那裡沒用）；真的 200 回應的 content-type；真波會員有沒有入場碼——都等站長上線後用真的金鑰測。

## 上線步驟（等使用者說「上線」）

1. B1–B7 已修（最終修正）；B8（320 寬標題斷行、電腦版加入時間換行）是外觀小地方，要不要修再決定。
2. 合併進主線（`codex/course-handover`）。會和 `claude/coach-records`、`claude/privacy-gaps` 在 `src/components/lobby.tsx`、`scripts/qa/desk-server.mjs` 衝突，遷移檔號 0012 已避開 0010、0011。
3. 照 `docs/deployment-2026-10-12.md` 部署：preflight → host.ps1 stop → backup → activate → host.ps1 start → verify-release → post-checks。正式環境**不設** `TRUEWAVE_API_BASE`、`TRUEWAVE_NOW_ISO`。
4. 站長本人照設計文件「用真的金鑰測」做一次：用自己的 LINE 登入真波、在 `/admin` 開通、加上市／上櫃／ETF 各一檔、複製金鑰到 `https://rich.yilutek.com/truewave` 貼上、走一次「帶 N 檔到當沖大富翁」、最後停用會員，確認顯示「金鑰無效，或真波會員已停用／到期」而且清單還在。我不能代貼金鑰。

## 律師稿要補

`claude/privacy-gaps` 的隱私權政策草稿還沒寫到這次的新資料，上線前要補：

- 真波觀察清單（代號、名稱、市場、備註、加入時間、真波的收盤事實），存在帳號或訪客帳號下，訪客 30 天刪除時一起刪。
- 真波金鑰：加密存放，只用來向真波讀清單，可隨時移除；不回傳到瀏覽器、不記在紀錄檔。
- 真波回應裡的 `user`（含 LINE 使用者編號）一律丟掉，不存、不記錄、不比對。

## 真波股研 12/06 回覆（上線後）

- 已上線：
  - 「帶 N 檔」網址（最近加入的 50 檔，不帶身分）。
  - 金鑰下方有「到當沖大富翁貼上金鑰」，連到 `/truewave`。
  - 按鈕旁加了說明：只有上市、教材約 17:30 上架、超過 50 檔改用金鑰、需要入場碼或課程連結。
  - 頁面提醒會員：金鑰自己複製、自己貼。
- API：
  - 200 和 401 都是 `Content-Type: application/json`（正式站實測），只有主機斷線時 Cloudflare 會回 HTML 530／502／504。
  - 頂層 `user` 欄位已拿掉。
  - 金鑰格式和狀態碼的意義不變；會員目前不能自己換金鑰，日後開放的話，舊金鑰會回 401。
- 真波隱私權政策已加上「貼到其他系統後，該系統可讀取觀察清單與收盤後資料」。
- 端對端測試：站長用 LINE 登入真波後通知對方，由對方開通；測完由對方停用，站長確認看到 401 的提示。
- 待決：真波會員怎麼拿到入場碼（站長決定）。

## 真波會員一鍵進教室：專用課程連結（2026-12-06，分支 `claude/truewave-join`，備好、未上線）

現在真波的按鈕連到 `/?from=truewave&watch=…`，會員要先有入場碼。另一個做法是給真波一條**課程連結**（`/join/<通行碼>`），按一下就進教室、順便帶進清單。開不開由站長決定（見最後的提醒）；這個分支只把路備好，正式站沒有建任何通行證。

### 這個分支改了什麼

- `/join/<通行碼>?from=truewave&watch=…`：連結還開著時，勾選免責說明、按「進入教室」就進大廳，**不用入場碼**；網址只把 `from`（剛好是 `truewave`）和 `watch`（原樣）帶到 `/`，`openExternalBrowser` 和其他參數照舊拿掉。大廳照平常的方式收下代號（「已收到真波清單 N 檔…」，開始練習或登入後存進帳號），網址列最後乾淨。規則在 `joinTarget()`（`src/lib/truewave-intake.ts`，有單元測試）。
- 代號不會因為先後順序掉：課程連結頁不收代號，等轉到大廳再收，`TruewaveIntake` 先掛上或後掛上都一樣。
- 連結已關閉或不正確：畫面照舊（「這個課程連結已經關閉」／「這個課程連結不正確」），但「用入場碼進入」現在會帶著 `from`、`watch` 到 `/`，輸入入場碼後清單照樣匯入；不是真波帶來的，一樣是 `/`。

### 站長要開的話

1. 在主機建立通行證（通行碼只印這一次）：

   ```
   node scripts/hosting/class-pass.mjs create --runtime <主機資料夾> --id truewave --label "真波股研會員" --until 2026-12-13T00:00:00+08:00
   ```

2. 給真波的網址是印出來的連結**去掉 `?openExternalBrowser=1`**：`https://rich.yilutek.com/join/<通行碼>`。真波的按鈕在後面接上 `?from=truewave&watch=…`（要讓 LINE 用外部瀏覽器開，可以再接 `&openExternalBrowser=1`，進教室後會拿掉）。
3. 要停：`node scripts/hosting/class-pass.mjs close --runtime <主機資料夾> --id truewave`，立刻生效、不用重新啟動。之後按按鈕的會員看到「這個課程連結已經關閉」，按「用入場碼進入」、輸入入場碼，清單照樣匯入。

### 要先知道的限制（沿用現在的課程連結規則，這個分支沒改）

- **不是長期連結**：`--until` 最多 7 天後；關閉或到期的 id 不能再用（要換 id，例如 `truewave-20261213`），通行碼也會換，所以**每次續開，真波的按鈕網址都要跟著改**。要一條長期不變的連結，得另外改 `class-pass.mjs` 的上限。
- 用課程連結進來的入場，最晚在連結關閉時結束（平常入場碼是 8 小時）。
- 畫面文字是為石大哥的課寫的：「這是講師給的課程連結…連結只在上課當天有效，晚上 12:00 關閉」、關閉時「請跟講師拿今天的 QR」。對真波會員不太對，要用的話建議另寫一份文字（這個分支沒改）。
- 每個看到這條連結的真波會員都能不用入場碼進教室，連結被轉傳出去也一樣，直到關閉。律師會談把「把富邦逐筆行情重播給別人看」列為目前最大的執照風險，等於把這個風險開給真波的全部會員，**所以開不開是站長的決定**。

### 驗證（2026-12-06，建置後在拋棄式 QA 主機上，Playwright Chromium）

- `npm test` 1,508 個（1,504 通過、4 個略過、0 失敗）、`npm run typecheck`、`npx eslint src --quiet` 都通過；`joinTarget()` 有自己的單元測試（只留 `from=truewave` 和原樣的 `watch`，大廳讀到的代號和真波帶來的一樣）。
- `desk-class-pass`（標籤 `truewave-join-class-pass`）全部通過，多了三個真波情境（390×844 新瀏覽器）：
  - 開著的連結 `/join/<通行碼>?from=truewave&watch=2330,3037,00878&openExternalBrowser=1`：沒有入場碼欄位，勾選、按「進入教室」到大廳；網址列只剩 `/`；大廳寫「已收到真波清單 3 檔，登入或開始練習後就會存進你的帳號」（00878 要匯入時才知道本站沒有）；按「開始今天的練習」後大廳提示「已收到真波觀察清單 2 檔（略過 1 檔：本站沒有行情）…」。
  - 同一支手機再按一次按鈕（教室已開、訪客已登入）：直接匯入，提示變「已收到真波觀察清單 1 檔…」，網址列乾淨。
  - 已關閉的連結：顯示「這個課程連結已經關閉」，「用入場碼進入」連到 `/?from=truewave&watch=2330,3037,00878`；輸入入場碼後網址列乾淨、大廳一樣是 3 檔待存，開始練習後一樣匯入 2 檔。不正確的連結帶真波參數時也一樣保留。
- 第一次跑時「開著的連結」失敗（代號沒收到、網址留著 `from`、`watch`）：轉址在畫面更新之後才寫進網址列，大廳讀 `window.location` 時還是 `/join/…`。改成讀寫路由器自己的 history 後通過——這就是要求裡說的先後順序問題。
- 沒有退步：`desk-truewave`（白天，時鐘 10/21 20:00）全部通過（676 個回應、1,742 個 runtime 檔案裡沒有金鑰和 `user`）；`desk-guest` 全部通過。
- 沒測：真的 iPhone Safari、LINE 內建瀏覽器、真波正式站的按鈕。
