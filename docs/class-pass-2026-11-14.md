# 課程專用連結（QR code，當天晚上 12:00 關閉）（2026-11-14）

## 要求

使用者 11/14：「能做一個週二課程專用 QR code 的連結與版本嗎 當天晚上 12 點就關閉」。

## 做法

1. **課程通行證（class pass）**：講師的連結長這樣：`https://rich.yilutek.com/join/<通行碼>?openExternalBrowser=1`。
   - 掃 QR 進來看到的是平常的入場畫面，但**沒有「教室入場碼」欄位**，多一段說明：「這是講師給的課程連結，不用輸入入場碼。連結只在上課當天有效，晚上 12:00 關閉。」
   - 免責說明和勾選照舊，勾選後按「進入教室」就進大廳。網址列不會留下通行碼。
   - 「沒有入場碼？先體驗模擬操作」在課程連結上不顯示。
2. **晚上 12:00 關閉**：
   - 過了關閉時間，連結會顯示「這個課程連結已經關閉（上課當天晚上 12:00 關閉）。請向講師索取入場碼。」並提供「改用入場碼進入」。
   - 用連結進來的人，入場效期也只到關閉時間（平常用入場碼是 8 小時）。過了 12:00 再操作，會回到入場畫面。
   - 用入場碼進來的人不受影響。
3. **主機只存雜湊**：通行證記在主機 `data/class-passes.json`（和資料庫同一個資料夾，會跟著備份），只有通行碼的雜湊和關閉時間；通行碼只在建立時印出一次（放進 QR code）。
   - 網站每次核對時讀這個檔，所以新增或提前關閉都**不用重新啟動**。
   - 管理：`node scripts/hosting/class-pass.mjs create|list|close --runtime <主機資料夾> ...`
     - `create --id 20261117 --label "11/17 週二課程" --until 2026-11-18T00:00:00+08:00`：建立，印出連結。關閉時間最多 7 天內。
     - `list`：列出每張的關閉時間，不印通行碼。
     - `close --id 20261117`：立刻關閉。
4. 程式：`src/lib/gate/class-pass.server.ts`、`src/lib/gate/class-pass-copy.ts`、`src/routes/api/gate.ts`（接受 `{ pass }`）、`src/lib/gate/session.server.ts`（入場效期可以提前結束）、`src/lib/gate/context.tsx` 與 `src/components/gate-screen.tsx`（課程連結畫面）、`src/routes/join.$pass.tsx`。

## 安全

- 通行碼 18 個隨機位元組（24 字），主機只存 SHA-256 雜湊，用定時比對。
- 嘗試錯誤的通行碼和入場碼共用同一個次數限制（同一個網路 10 分鐘 12 次失敗，成功就歸零）。
- 拿到連結的人在關閉前都能進教室，跟拿到入場碼一樣；所以只在上課時給，當天晚上就關。需要的話可以用 `close` 提前關。

## 驗收

- `npm test` 1,270 項：1,266 通過、0 失敗、4 跳過；型別檢查、`eslint src` 0 錯誤。新的測試：`src/lib/gate/class-pass.server.test.ts`、`src/lib/gate/gate-cookie.test.ts`、`scripts/hosting/class-pass.test.mjs`。
- 整合測試 `guest-integration` 新增一段：真的用通行證進教室、入場效期跟著通行證結束、已關閉和不存在的通行證被拒並說明原因、`/join/<通行碼>` 頁面正常。
- 新的 QA `scripts/qa/desk-class-pass.mjs`（手機 390、320）：沒有入場碼欄位、有說明、沒勾選不能按、進去後在大廳且網址沒有通行碼；已關閉的連結會說明並能改用入場碼。真實行情教室和測試教室都通過。
- 相關的入口 QA 都重跑通過：新訪客流程（desk-guest）、紀律、每日一題、訪客中斷恢復、各頁面。
- 沒驗證：實體手機掃 QR（相機、LINE）。
