// Launches Playwright's WebKit for desk QA and first makes sure it can draw: WebKit on Windows draws pages through a
// separate WebKitGPUProcess.exe. On this PC, Windows Smart App Control can block that file (Code Integrity event 3077):
// Playwright's WebKit is unsigned, Smart App Control re-asks the Defender cloud about it every few days, and on
// 2026-11-14 13:09-14:05 the cloud answered "unknown" for WebKitGPUProcess.exe alone. WebKit then still runs but cannot
// draw: a new page takes 15 s, requestAnimationFrame fires about 3 times a second, canvases stay blank and
// image.decode() throws "EncodingError: Loading error.". Desk QA then fails with misleading messages (clicks never
// "stable", 江波圖 not drawn) after minutes of waiting. This check stops the run at once with exit code 3 and says
// why, instead. It changes nothing in the checks themselves. See docs/webkit-smart-app-control-2026-11-14.md.
// Usage: import { launchWebKit } from "./webkit-launch.mjs"; const browser = await launchWebKit(options);
// Or on its own, before a chain of WebKit steps: node scripts/qa/webkit-launch.mjs  (exit 0 when WebKit can draw)
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { webkit } from "playwright";

export const WEBKIT_BLOCKED_EXIT = 3;
const CHECK_TIMEOUT_MS = 30000;

// Draws on a canvas and decodes it as a PNG: both need WebKit's GPU process.
async function canDraw(browser) {
  const started = Date.now();
  const page = await browser.newPage();
  try {
    const check = (async () => {
      await page.setContent('<canvas width="8" height="8"></canvas>');
      return page.evaluate(async () => {
        const canvas = document.querySelector("canvas");
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#f00";
        ctx.fillRect(0, 0, 8, 8);
        const image = new Image();
        image.src = canvas.toDataURL("image/png");
        try {
          await image.decode();
        } catch (error) {
          return `${error.name}: ${error.message}`;
        }
        return image.width === 8 ? "" : `the decoded PNG is ${image.width}px wide, not 8`;
      });
    })();
    let timer;
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => resolve(`no answer within ${CHECK_TIMEOUT_MS / 1000} s`), CHECK_TIMEOUT_MS);
    });
    const problem = await Promise.race([check, timeout]).finally(() => clearTimeout(timer));
    return { problem, ms: Date.now() - started };
  } finally {
    await page.close().catch(() => {});
  }
}

// Code Integrity blocks of Playwright files in the last few minutes (Windows only; empty when none or unreadable).
export function recentBlocks(minutes = 10) {
  if (process.platform !== "win32") return [];
  const script = [
    "$ErrorActionPreference = 'SilentlyContinue'",
    `$since = (Get-Date).AddMinutes(-${minutes})`,
    "Get-WinEvent -FilterHashtable @{ LogName = 'Microsoft-Windows-CodeIntegrity/Operational'; Id = 3077; StartTime = $since } |",
    "  Where-Object { $_.Message -match 'ms-playwright' } |",
    "  ForEach-Object { if ($_.Message -match 'attempted to load (\\S+)') { $_.TimeCreated.ToString('HH:mm:ss') + ' ' + (Split-Path $Matches[1] -Leaf) } }",
  ].join("\n");
  try {
    const output = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
      encoding: "utf8",
      timeout: 20000,
      windowsHide: true,
    });
    return [...new Set(output.split(/\r?\n/).map((line) => line.trim()).filter(Boolean))];
  } catch {
    return [];
  }
}

export async function launchWebKit(options = {}) {
  const browser = await webkit.launch(options);
  const { problem, ms } = await canDraw(browser).catch((error) => ({ problem: error.message, ms: 0 }));
  if (!problem) return browser;
  await browser.close().catch(() => {});
  const blocks = recentBlocks();
  const lines = [
    `WebKit cannot draw on this PC right now (a canvas drawn and decoded as a PNG gave "${problem}" after ${ms} ms), so`,
    "every WebKit result would be wrong. This run stops here; nothing in the desk was checked.",
  ];
  if (blocks.length)
    lines.push(
      `Windows Smart App Control blocked Playwright's WebKit (Code Integrity event 3077): ${blocks.join(", ")}.`,
      "Playwright's WebKit is unsigned and Smart App Control re-checks it with the Defender cloud every few days; on",
      "2026-11-14 the cloud answered 'unknown' for WebKitGPUProcess.exe and the block lasted about an hour. Rerun later.",
    );
  else lines.push("No Smart App Control block was logged in the last 10 minutes; look at WebKitGPUProcess.exe first.");
  lines.push("Details: docs/webkit-smart-app-control-2026-11-14.md");
  console.error(lines.join("\n"));
  process.exit(WEBKIT_BLOCKED_EXIT);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const started = Date.now();
  const browser = await launchWebKit();
  console.log(`WebKit ${browser.version()} can draw (GPU process up), checked in ${Date.now() - started} ms.`);
  await browser.close();
}
