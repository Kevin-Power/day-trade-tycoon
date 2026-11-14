# WebKit QA 變慢的原因：Smart App Control 擋掉 WebKitGPUProcess.exe（2026-11-14）

## 現象

2026-11-14 13:09–14:05，這台電腦上 Playwright 1.62.1 的 WebKit（`%LOCALAPPDATA%\ms-playwright\webkit-2336`）：

- 空白頁的 `requestAnimationFrame` 一秒只有約 3 次（Chromium 57 次）；
- 三個 WebKit 桌面 QA 失敗，對上線版 20261111T135005114Z 也一樣：
  - `desk-phone-fields`：`locator.click` 4 秒逾時，等不到元素「stable」；
  - `desk-controls`：`image.decode()` 拋出 `EncodingError: Loading error.`；
  - `desk-phone`：自選卡片的江波圖沒畫（`canvas.td-mini` 沒有 `data-painted`）。

原本懷疑是 11/12 的 Windows Update（KB5132061）或 Dell 韌體，查證後都不是。

## 根因

**Windows 的「智慧型應用程式控制」（Smart App Control，SAC）在那一小時封鎖了 `WebKitGPUProcess.exe`。**

- 這台電腦的 SAC 是「開啟」（`Get-MpComputerStatus` → `SmartAppControlState: On`）。
- Playwright 的 WebKit 檔案全都**沒有數位簽章**（`Get-AuthenticodeSignature` → `NotSigned`）。SAC 對未簽章檔案靠 Defender 雲端信譽判斷，結果會在本機快取幾天。
- 快取到期時，WebKit 的檔案會一起重新查一次。Defender 記錄（事件 2010「使用雲端保護取得額外情報」）在 10/31、11/04、11/06、11/09 各有一批 13–16 筆，11/14 13:09:16–19 也有一批 16 筆，正好是當天第一次啟動 WebKit 的時間。事件本身沒有寫檔名，所以「每批對應 WebKit」是依時間推斷。
- 11/14 13:09:18 那一次，雲端有回應（HTTP 200），但對 `WebKitGPUProcess.exe` 一個檔案回「信譽不明」。事件 3118 的內容是 `DefenderMadeCloudCall=true`、`DefenderTrust=-16777216`。
- 接下來一小時，每次啟動都沿用這個結果，不再重查（`DefenderMadeCloudCall=false`、`TTLValid=false`）。Code Integrity 事件 3077 記了 92 筆封鎖（53 個不同時間點），從 13:09:18 到 14:05:00，每次都是「Playwright.exe 嘗試載入 WebKitGPUProcess.exe，不符合簽章層級」，Policy 為 `VerifiedAndReputableDesktop`。
- 14:05 之後沒有人再開 WebKit。15:24 再開時，Defender 重新查了雲端（事件 2010），這次放行，之後一切正常。

Windows 版 WebKit 的網頁內容要經過這個 GPU 行程畫（`flushImageBuffers` 柵欄）。GPU 行程起不來時，WebKit 還是會跑，但畫不出東西：

- 開新頁要等 15 秒；
- rAF 一秒只有 3–4 次；
- canvas 是空的；
- `image.decode()` 拋出 `EncodingError`。

## 證據（因果重現）

複製一份 webkit-2336，拿掉 `WebKitGPUProcess.exe`，用 `PLAYWRIGHT_BROWSERS_PATH` 指過去跑。結果和 13:09–14:05 完全一樣：

| | 正常的 WebKit | 拿掉 GPU 行程 | 13:28 被 SAC 擋時（另一個 session 量的） |
|---|---|---|---|
| 新頁到第一個 rAF | 33 ms | 15,028 ms | 15,037 ms |
| rAF／秒 | 64 | 4 | 3 |
| setTimeout(0)／秒 | 65 | 65 | 未量 |
| PNG decode | 正常 | `EncodingError: Loading error.` | `EncodingError: Loading error.`（desk-controls） |
| desk-phone-fields | 通過 | click 4 秒逾時 ×3 | click 4 秒逾時 ×3 |
| desk-controls | 通過 | EncodingError ×3 + click 逾時 | 相同 |
| desk-phone | 通過（58 秒） | 江波圖沒畫 ×3（395 秒） | 相同（406 秒） |

排除的其他假設：

- CPU 滿載（20 執行緒）：rAF 仍是 64。
- 內顯 GPU 96% 滿載：rAF 仍是 62。
- 螢幕：這台接 HDMI 假負載，螢幕電源、使用者在場、鎖定狀態都正常。
- 電源計畫：從 11/12 起沒有變過。
- Playwright 啟動參數：Windows 上本來就帶 `--disable-accelerated-compositing`。

## QA 腳本的修改

新增 `scripts/qa/webkit-launch.mjs` 的 `launchWebKit()`。啟動 WebKit 後，它會先畫一個 8×8 canvas，再把它當 PNG 解碼。這兩件事都需要 GPU 行程，正常時多花約 0.2 秒。

如果做不到：

- 關掉瀏覽器；
- 讀 Code Integrity 記錄，找最近 10 分鐘的 3077 事件；
- 印出清楚的原因，以**結束碼 3** 停止，不再跑下去。

這樣不會白等 6 分鐘，也不會報出誤導的失敗。

檢查本身一行都沒放寬。改用 `launchWebKit()` 的地方：

- desk-phone-fields
- desk-controls
- desk-phone
- desk-exit
- desk-lots
- webkit-preload

在一串 WebKit 步驟之前，可以先單獨確認：

```
node scripts/qa/webkit-launch.mjs
```

結束碼 0 代表 WebKit 能畫，3 代表被擋。

## 怎麼查是不是又被擋

```powershell
Get-WinEvent -FilterHashtable @{ LogName = 'Microsoft-Windows-CodeIntegrity/Operational'; Id = 3077; StartTime = (Get-Date).AddHours(-2) } |
  Where-Object { $_.Message -match 'ms-playwright' } | Select-Object TimeCreated, Message
```

## 會不會再發生

會。本機快取每幾天到期一次，每次都會重新查雲端；只要雲端剛好回「不明」，GPU 行程就會被擋大約一小時。

不更動系統設定的前提下，QA 只能「早點知道、清楚說明」，沒辦法繞過。也不應該繞過 SAC。

要根本避免，需要擁有者決定以下其中之一：

1. **維持現狀**：SAC 繼續開，偶爾遇到時等一小時再跑。有 `launchWebKit()` 之後會直接看到原因。
2. **關閉 SAC**：這是資安設定，由擁有者決定。微軟過去的說明是關掉後要重灌或重設 Windows 才能再開；動手前請先確認目前版本的規則。
3. **WebKit QA 改在別處跑**：例如 WSL 加 Playwright 的 `webkit-wsl` 通道（Linux 版 WebKit 不受 Windows SAC 管），或真的 Mac／iPhone。這台目前沒有安裝 WSL，安裝也算系統變更。

## 驗證（2026-11-14 16:00–16:06，用改好的腳本）

| 步驟（WebKit） | 20261111T135005114Z | 20261114T060702247Z（15:26 起的上線版） |
|---|---|---|
| desk-phone-fields | 通過（21 秒） | 通過（21 秒） |
| desk-controls | 通過（12 秒） | 通過（13 秒） |
| desk-phone | 通過（58 秒） | 通過（58 秒） |

沒有 GPU 行程時，desk-phone 會在 16 秒內以結束碼 3 停下，並印出原因。原本要等 395 秒，最後報「江波圖沒畫」。

證據檔都在 `artifacts/webkit-sac/`：

- 各步驟的紀錄；
- `evidence/` 裡有探針腳本、每分鐘的 rAF 時間軸，以及沒有 GPU 行程時的失敗紀錄。
