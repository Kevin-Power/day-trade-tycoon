# 當沖大富翁：本機對外服務

應用部署在這台 Windows 主機，以正式 Node build 提供網頁，專用 Cloudflare Tunnel 將 `https://rich.yilutek.com` 轉送到 `127.0.0.1:8790`。不需要新增路由器或 Windows inbound 規則。網站可用性仍依賴本機開機、網路正常且服務正在執行；排程以預設方式安裝時還要使用者已登入，改用「開機自動啟動（免登入）」一節的安裝方式則開機後自己啟動。

## 檔案與秘密

- 程式與維運腳本：本專案；build 產出 `.output/server/index.mjs`。正式發佈將整個 `.output` 複製到 runtime `releases/<build-id>`，再把 `hosting.json` 的 `appEntry` 指到 `releases/<build-id>/server/index.mjs`。保留上一份 release 供程式回滾，避免開發中的 build 覆寫已在服務的 assets。
- 可變資料根目錄：`%USERPROFILE%\YilutekServices\DayTradeTycoon`（本機為 `C:\Users\kevin\YilutekServices\DayTradeTycoon`），在 Git 專案外。
- `hosting.json`：正式入口、8790 port、cloudflared executable、專用 tunnel config 的路徑。
- `secrets/app.env`：伺服器秘密。初始化不產生、也不顯示秘密。
- `secrets/tunnel.yml`：只屬於當沖大富翁的 tunnel ingress，結尾應有 `http_status:404`。不得共用或改寫 TAIFEX、波哥的 config。
- `data/pglite`：持久資料庫；`logs`：輪替日誌；`backups`：停機一致備份，含設定與秘密，因此也必須受保護。
- `state.json`、`service.lock`：服務狀態與鎖的紀錄。真正的互斥鎖為 Windows named pipe，由作業系統在程序死亡時釋放；啟動器不會根據殘留 PID 檔殺程序。不可在服務執行中手動移除這些紀錄。

`init` 將 runtime ACL 限定為目前使用者、SYSTEM、Administrators。啟動器只載入 runtime 的 `secrets/app.env`，不讀專案 `.env`，也不沿用 shell 的應用秘密。`HOST/NITRO_HOST` 固定為 loopback；`PORT/NITRO_PORT` 固定為設定中的 port；`PGLITE_DATA_DIR` 固定為 runtime `data/pglite`。

此部署與備份流程使用 PGlite，若 `DATABASE_URL` 有值會拒絕啟動。`app.env` 必需欄位：

```dotenv
BETTER_AUTH_URL=https://rich.yilutek.com
BETTER_AUTH_SECRET=<持續保存的至少32字元隨機秘密>
CLASSROOM_AUTH_ENABLED=true
CLASSROOM_TRUST_PROXY=true
CLASSROOM_GATE_PASSWORD_HASH=<入場碼的伺服器scrypt雜湊>
CLASSROOM_CODE=<班級代碼>
TEACHER_EMAILS=<核准講師Email>
ADMIN_SETUP_EMAIL=<首位管理講師Email>
ADMIN_SETUP_TOKEN=<一次性隨機初始化token>
```

不要把 `.env`、密碼、雜湊、Cloudflare credential/token 貼到聊天、Git 或公開頁。`TEACHER_EMAILS` 只加入已核准講師；後端同時要求其 email 已由可信流程驗證，學生自行註冊或填班級碼不能取得講師權限。`CLASSROOM_TRUST_PROXY=true` 僅適用目前 loopback 專用 Tunnel 架構，以 Cloudflare 傳入來源位址限速。不要為了啟動關閉登入驗證。請使用 Node 24 或更新且相容的版本。

首位講師使用 `/setup#token=...` 初始化，token 僅保存在本機私密設定，勿放公開文件。進入教室後，由講師自己輸入名稱及新密碼；初始化以同一資料庫交易建立帳號、講師身份與完成標記。成功後不可重用，公開註冊也不能搶先建立保留的管理 Email。未初始化前不得宣稱講師帳號已建立。

私密的「講師首次設定.url」可用 `node scripts/hosting/owner-entry.mjs` 產生或修復；加 `--check` 只驗證，也支援 `--runtime`。工具使用 dotenv 解析設定，避免將設定檔包裹字串的引號誤當成 token；舊捷徑先備份到受保護的 runtime/backups，再原子替換並讀回核對。只顯示路徑和結果，不顯示網址或 token，不變更密碼、資料庫或服務。捷徑和備份均含初始化秘密，不可分享。

離線教材由 `/api/download/offline` 提供，需有效入場 cookie，禁止快取。檔案在 release 的 `downloads` 目錄，supervisor 自動設定 `CLASSROOM_DOWNLOADS_DIR`；不可搬到 public。測試網域舊靜態 `/daytrade-tycoon-offline.zip` 曾被 CDN 快取，已停用這個下載入口；舊快取僅含舊版公开教材，不含帳號或秘密。

原先 `%LOCALAPPDATA%\DayTradeTycoon` 在 Codex MSIX 與一般 Windows 排程中可能對應不同檔案視圖，造成程序內存在的設定被排程讀成不存在；因此預設改用使用者目錄下的 `YilutekServices`。腳本不會自動搬移舊資料。已有舊 runtime 時，須正常停機與備份後複製，保留舊副本，修正入口／tunnel／credential 絕對路徑與專屬排程，再驗證同一份資料與登入。不要在新舊位置同時啟動資料庫副本。

PowerShell `-RuntimeRoot` 與 Node 維運腳本 `--runtime` 均可明確覆蓋預設；stage 及公開驗收也使用同一選擇方式。不得只修改排程路徑而讓驗收或備份繼續讀舊 runtime。

## 更新版本的建置順序

先產生離線包，再建置正式應用；正式 build 的 `copy-runtime-assets.mjs` 會把當時的離線包複製到 `.output/downloads`。若之後又重建離線包，必須重新執行該複製腳本，再建立新的 release，不能直接修改已發布的 release。

```powershell
npm run build:offline
if ($LASTEXITCODE -ne 0) { throw 'Offline build failed.' }
npm run build
if ($LASTEXITCODE -ne 0) { throw 'Formal build failed.' }
if ((Get-FileHash downloads/daytrade-tycoon-offline.zip).Hash -ne (Get-FileHash .output/downloads/daytrade-tycoon-offline.zip).Hash) { throw 'Staged offline package differs.' }
node scripts/hosting/stage-release.mjs
```

stage 不會啟用候選版本。先通過型別、相關測試、候選真實 HTTP 與必要的外部 Chrome 驗收，再正常停機、確認關閉、完成一致備份、切換 `appEntry` 並啟動。最後執行 `node --experimental-strip-types scripts/hosting/verify-public.mjs`，核對外網及下載雜湊；前一份 release 保留供回退。

## 啟動與檢查

在專案 PowerShell 中執行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\hosting\host.ps1 init
# 完成正式 build、runtime app.env 與專用 tunnel.yml 後：
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\hosting\host.ps1 start
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\hosting\host.ps1 status
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\hosting\host.ps1 stop
```

`start` 會先檢查本產品專用排程：若已安裝，必須核對執行檔、參數和工作目錄都屬於目前 workspace/runtime，再以 `Start-ScheduledTask` 啟動，使排程的失敗重啟設定涵蓋這次 supervisor。若已有 supervisor，僅等待就緒、不重啟；維護鎖、排程停用、權限錯誤或擁有權不符都會拒絕啟動，不退回直接啟動。只有未安裝排程的 runtime（例如隔離測試）仍使用隱藏背景程序直啟。

啟動等待有 95 秒期限（加上當次有時限的狀態查詢），要求 named-pipe 擁有者 PID 與 `state.json` 的 supervisor PID 一致且本地健康檢查通過。app 回覆 `/api/health` JSON `ok:true` 或 `status:"ok"` 後才啟動 tunnel。`status` 的 `healthy` 代表本地應用健康；不保證 DNS、Cloudflare 或外部網路已驗證。正式切換前還要从外部網址實測頁面、登入、完整模擬流程與靜態檔案。

正常停機釋放 runtime 鎖後，Windows 排程可能仍在收尾。`start` 在排程為 `Running`／`Queued` 且沒有 runtime 擁有者時會於同一期限內等候，直到 `Ready` 才提交新啟動，避免 `IgnoreNew` 丟棄請求。等待期間若服務重新取得鎖，便沿用並驗證健康；出現維護鎖或排程擁有權改變則拒絕。

supervisor 監控 app 和 tunnel，app 異常時撤下 tunnel，失敗後有間隔重啟；每 5 分鐘最多 5 次恢復嘗試，超過便停止並留下日誌。每種日誌最大約 10 MiB、保留 5 份歷史檔。只有本次 supervisor 建立的 child process 可被終止，沒有依 process name 或陌生 PID 強制關閉的指令。8790 被其他程序占用時拒絕啟動。健康檢查失敗會記錄 timeout、HTTP、JSON 或 payload 等分類、耗時與連續失敗次數；`state.json` 的 `lastHealthCheck` 亦保留最近摘要，不含回應正文、網址、header 或原始錯誤文字。秘密值與常見授權 header 會在日誌寫入前遮蔽，仍請勿公開整份日誌。

停止順序是關閉專用 tunnel，再向 app 發送 IPC `{type:"shutdown"}`。資料庫關閉 hook 必須完成 flush 後回覆 `{type:"shutdown-complete"}`；只有收到確認且程序實際退出，才記錄 clean shutdown。30 秒未確認時會要求結束本次 app；沒有成功關閉確認的退出標記為 `stopped-unclean`，備份拒絕執行，需查明原因並完成一次正常啟停。

`kill` 請求成功不代表程序已退出。退出確認逾時時，supervisor 會保留原 child handle 與 runtime ownership、記錄 `stop-failed` 並持續重試；不另開 app、不釋放資料庫給第二個服務。若 `host.ps1 stop` 的 45 秒等待先結束，命令會報錯，但原 supervisor 可能仍在停止中；先用 `status` 確認活的 ownership 和日誌，不能刪锁檔或跳過備份守衛。所有 owned children 退出並寫入最終狀態後才釋放 ownership；程序持續不退出或狀態檔持續無法寫入時，會保持持有狀態，需要診斷主機。不要使用工作管理員、`Stop-Process node` 或 `Stop-ScheduledTask` 代替正常停止。

## 使用者登入自動啟動

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\hosting\host.ps1 install-task
```

建立專用排程 `DayTradeTycoonHost`，以目前使用者、Limited 權限執行。此命令只安裝排程，不即時啟動，也不需要管理員權限。**主機開機但使用者尚未登入時不會啟動網站；登出可能中斷服務。** 不可把這個設定描述成全天候、不需登入的 Windows 系統服務。要在開機後不必登入就供應服務，改用下一節的免登入安裝。

排程對它啟動的 supervisor 設有失敗後每分鐘重啟、最多 3 次；不會接管原先由其他程序直接啟動的 instance。更新啟動腳本後，既有直接啟動的 instance 仍應在計畫停機時正常 `stop`、完成備份，再以 `start` 啟動，並確認輸出 `launchMode: "scheduled-task"`。`launchMode: "existing-supervisor"` 只表示沿用當前 instance，不證明它由排程監督。排程重試次數用完、電腦離線或使用者登出仍可能中斷服務。supervisor 日誌會記錄每次程序啟動；run 前置失敗會留下執行階段與錯誤類型，不寫入環境秘密。

### 桌面上的黑色視窗

排程跑在使用者的桌面工作階段，所以 Windows 會替它開一個主控台視窗。2026-12-22 以前 supervisor 就在那個視窗裡，**關掉視窗網站就直接停掉，日誌也不會留下任何一行**（11/14 兩次、11/29、12/16，都在重開後幾分鐘到半小時內），要等看門狗 5 到 10 分鐘內重新開站。

現在排程執行的 `supervisor.mjs run` 只負責把真正的 supervisor（`supervisor.mjs serve`）開成獨立、沒有視窗的程序，然後等它結束：

- 視窗標題是「當沖大富翁網站」，可以直接關掉，網站繼續跑；`supervisor.log` 會留下 `Console window closed`。
- 視窗還在時，排程狀態是 `Running`，結束代碼和 supervisor 相同。關掉視窗後排程會變成 `Ready`，但 runtime 鎖還在，`start`、`status` 和看門狗都以鎖為準，不會開出第二份。
- 停站一律用 `host.ps1 stop`。關視窗、在視窗裡按 Ctrl+C 或結束排程工作都不是停站的方法。

## 開機自動啟動（免登入）

2026-11-12 凌晨 Windows Update 重開機後沒有人登入，主機排程和看門狗都沒有跑，網站停到早上登入為止（約 9 小時）。免登入安裝讓兩個排程在沒有人登入時也會執行。在**以系統管理員身分開啟**的 PowerShell 中執行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\hosting\host.ps1 install-task -Unattended
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\hosting\watchdog-install.ps1 -Unattended
```

- 兩個排程仍以同一位使用者、Limited 權限執行，登入類型改為 S4U（工作排程器畫面上的「不論使用者登入與否均執行」加「不要儲存密碼」）。不儲存任何密碼。
- `DayTradeTycoonHost`：開機後一分鐘啟動，另保留登入觸發作為第二次機會；`IgnoreNew` 和 runtime 鎖確保只有一個 supervisor。
- `DayTradeTycoonWatchdog`：只有一個每 5 分鐘的觸發條件，重開機後沿用原本的節拍，所以連續兩次檢查一定相隔 5 分鐘。看門狗的判斷規則見 `docs/desk-review-2026-11-08.md` 第 2 節。
- S4U 的限制：程序在 session 0 執行、沒有視窗，拿不到網路共用的認證，也解不開 DPAPI 保護的個人資料。網站只用 runtime 內的一般檔案和對外連線，不需要這些。
- 沒有提權時腳本會拒絕並說明原因，不會改動任何排程。已是免登入的排程，再用不帶 `-Unattended` 的安裝指令也會被拒絕，避免不小心改回「登入後才啟動」；真的要改回去，先 `uninstall-task`（看門狗用 `-Uninstall`）再安裝。
- 重新註冊不會中斷正在執行的 supervisor，它會留在原本的登入工作階段，直到下一次正常 `stop`／`start`。註冊後安排一次計畫內的 `stop`、`start`，確認輸出 `launchMode: "scheduled-task"`、外網 `/api/health` 正常、`logs\watchdog.log` 持續出現 `ok`。

確認目前的安裝方式：

```powershell
Get-ScheduledTask -TaskName DayTradeTycoonHost, DayTradeTycoonWatchdog | ForEach-Object { $_.TaskName + ' ' + $_.Principal.LogonType }
```

`S4U` 是免登入，`Interactive` 是登入後才執行。免登入安裝仍然救不了這些情況：電腦沒有開機（停電後要靠 BIOS 的來電自動開機）、網路中斷；另外 Windows 重開機當下 app 仍是被系統直接結束，資料庫沒有確認關閉（11/12 那次重新啟動後健康檢查正常）。富邦錄製等其他排程不受這個設定影響，仍然要登入後才會執行。

```powershell
# 停止本服務並移除專用排程，保留資料、tunnel 與 DNS：
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\hosting\host.ps1 uninstall-task
```

不要更動 `TaifexPaperStack`、其他排程或現有 Cloudflared/Tailscale 程序。本機原有 `3000/3001/3002/8765/8766/8788` 服務與當沖大富翁無關。

## 停機一致備份

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\hosting\host.ps1 stop
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\hosting\host.ps1 backup
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\hosting\host.ps1 start
```

不能直接複製正在寫入的 PGlite 目錄。backup 取得互斥維護鎖，要求最近狀態為已確認資料庫正常關閉、8790 無 listener，然後複製 `data`、`secrets`、`hosting.json` 到 `backups/.staging-*`，逐檔核對 SHA-256 與大小，最後原子改名為時間戳資料夾並附 manifest。拒絕 symlink/reparse-point 檔案；出錯時不公布完整備份，staging 可保留供診斷。正常備份不覆寫原始資料，不自動刪除舊備份。

備份保存在同一台主機，無法防止整台主機／磁碟故障；正式課程運營需另存一份受保護的異地副本。任何副本均包含學員資料及秘密，應維持限制存取。

## 恢復

恢復是資料替換，先安排停機。先透過 `stop` 正常關閉服務，暫停專用 logon task 以免維護時自動啟動，確認 `status` 顯示 supervisor 沒執行且 8790 無 listener。若正在備份、其他 shell 正在操作或存在活的 `service.lock`，不得恢復。

1. 讀取選定備份的 `manifest.json`，逐檔重算 SHA-256 和大小，確認所有列出的檔案存在且無 symlink、路徑逸出或額外檔案。不要使用未完成的 `.staging-*`。
2. 將現有 `data` 重新命名為 runtime 內有時間戳的 `data.before-restore-*`；不要刪除。操作前確認兩個絕對路徑都位於本 runtime 下。
3. 將備份 `data` 複製到新的 runtime `data`。同一主機的回復通常保留目前 `hosting.json` 與 `secrets`，避免回復舊入口、舊密碼或舊 DNS；若是災難恢復，先審核後才恢复對應設定／秘密，且必須保留穩定的 auth secret。
4. 重新檢查資料 ACL、PGlite 目錄與專用 tunnel 路徑，啟動、檢查 `/api/health` 與實際登入和已有學員資料，再恢復專用排程。不要導入測試用資料庫取代學員資料。
5. 驗證失敗時正常停止，再還原 `data.before-restore-*`，保留故障證據與備份，不要強行忽略資料庫錯誤。

這套腳本刻意沒有一鍵覆蓋恢復指令。首次正式接受學員前，應在另一個隔離 runtime 完成一次備份恢復演練並記錄結果。

## DNS 切換與回滾

盤點時間：2026-10-02（Asia/Taipei）。切換前已確認：

```text
rich.yilutek.com CNAME 14c2250074a6dbcc.vercel-dns-013.com
Cloudflare proxy: 關閉（公開 DNS 直接回傳 Vercel CNAME）
```

先保存 Cloudflare 原紀錄的實際 type/content/proxied/TTL/id，再切換到本產品專用 tunnel 的 `<UUID>.cfargotunnel.com`；不能改整個網域、其他產品 hostname 或其他 tunnel config。本地健康確認與 tunnel 連線成功仍不足，切換後必須從外部 HTTPS 驗證。

需要回滾時，只把 `rich.yilutek.com` 的 DNS 紀錄恢复成保存的原 Vercel CNAME 與原設定，再從外部確認原站；保留本機資料與日誌。若新站已接受學員變更，回滾前要先處理資料分歧，因為 Vercel 舊站與本機資料庫不會自動同步。這份腳本不會自動改 DNS。

官方資料：[Cloudflare Tunnel DNS](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/routing-to-tunnel/dns/)、[Windows service](https://developers.cloudflare.com/tunnel/features/locally-managed-tunnels/as-a-service/windows/)。
