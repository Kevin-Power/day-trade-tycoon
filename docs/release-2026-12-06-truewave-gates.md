# 真波觀察清單＋江波圖三關價上線 — 2026-12-06

## 上線結果

- 站長 12/06 說「上線 維持B」。
- 發行版 `20261205T231216157Z`（357 個檔案），主線合併 `claude/three-gates` 與 `claude/truewave-watchlist`（兩次合併都沒有衝突）。
- 台北 2026-12-06 07:18:11 停站，07:18:34 開站，停了 23 秒。
- 備份 `backups/2026-12-05T23-18-16-005Z`（1,095 個檔案，核對過）。
- 資料庫新增遷移 `0012_truewave.sql`（兩張新表，開站時自動套用）。
- 回復方式：`host.ps1 stop`，把 `hosting.json` 的 appEntry 指回 `20261129T040620390Z`，再 `host.ps1 start`。新表留著不影響舊版。

## 上線內容

| 項目 | 說明 |
|---|---|
| 江波圖三關價 | 交易台主圖（江波、放大、K 線）畫上關／中關／下關，用前一個交易日整天的高低點算（係數 1.382），取到升降單位。放大照站長選的 B 把三關價算進刻度；超出 ±10% 的那條不畫。設計 `docs/superpowers/specs/2026-12-06-three-gates-design.md`。 |
| 真波觀察清單 | `rich.yilutek.com/?from=truewave&watch=…` 帶進來的代號，過入場碼和登入後存進帳號；從收到後的下一個交易日起，開局預設自選改成真波清單，可一鍵換回。`/truewave` 頁看清單、貼金鑰（伺服器端加密存放，進教室時自動同步）。設計 `docs/superpowers/specs/2026-12-05-truewave-watchlist-design.md`，建置紀錄 `docs/truewave-watchlist-2026-12-06.md`。 |

## 驗證

- 合併後主線：`npm test` 1,505 項，1,500 通過、4 略過、1 失敗。
  - 失敗的是 `scripts/hosting/supervisor-stop.test.mjs` 的「Windows lock-file cleanup」那項。整套同時跑時，暫存資料夾改名遇到 EPERM；單獨重跑兩次都通過。
  - 兩條分支各自的完整測試都是 0 失敗，`scripts/hosting` 這次沒有改動，判定為 Windows 檔案鎖定的偶發失敗。
- `tsc --noEmit`、`eslint src`、`npm run build` 都通過。
- 候選版整合測試 4/4 通過。
- 候選版畫面 QA 全部通過（Chromium）：
  - desk-gates（測試資料）
  - desk-truewave（白天、晚上兩種情境）
  - desk-guest
- 分支階段另外在真實行情（唯讀）上核對過三關價：
  - 台積電 12/04 → 2350／2305／2260，跟直接讀 12/03 原始檔算的一樣。
  - 1303 的下關超出 −10%，不畫。
- verify-release 通過：
  - 正式站 54 個前端檔案和候選版一致。
  - 設定只改了 appEntry，3 個 secrets 檔案沒動，舊版還在。
- post-checks：
  - 各頁 200；`/truewave` 200；`/api/truewave` 沒有入場碼時 403。
  - 正式站的前端檔案裡有真波頁、選股切換和三關價的文字。
  - 兩個 NO（「想買就按下方紅色的「買進」」、「本課總結」）是字串放在別的檔案，上一版也一樣。
- 正式環境沒有設定 `TRUEWAVE_API_BASE`、`TRUEWAVE_NOW_ISO`（只給 QA 用）。
- 紀錄在 `artifacts/deploy-20261206-truewave-gates/`（git 忽略）。

## 沒有驗證 / 要站長做的事

- **真金鑰測試**（照真波 Q7 的建議）：
  1. 站長用自己的 LINE 登入真波。
  2. 在 `/admin` 開通自己。
  3. 加上市、上櫃、ETF 各一檔。
  4. 在 `https://rich.yilutek.com/truewave` 貼金鑰。
  5. 從真波按「帶 N 檔到當沖大富翁」。
  6. 在 `/admin` 停用自己，確認出現「金鑰無效，或真波會員已停用／到期」。
  7. 順便確認 iPhone Safari 會不會詢問要不要儲存密碼。
- 真波會員要有入場碼或課程連結才進得來。
- 真的 iPhone 沒有測（WebKit 被 Smart App Control 擋）。

## 已知事項

- 放大選 B 的代價：12/01–12/04 的真實資料，開盤後約 10 分鐘，班上活躍股有七到八成的放大會變成 ±10%。站長看過數字後決定維持 B。
- 小手機（320×640）上，下方分頁列會蓋住「用這個計畫開始」，是這次之前就有的問題，所有學員都會遇到。真波清單還沒到可練那天時，按鈕會整個被蓋住。另案處理。
- 手機收合列的短句「你的真波清單 10/28（三）起才會用」是新增的文案，站長可以再改。
