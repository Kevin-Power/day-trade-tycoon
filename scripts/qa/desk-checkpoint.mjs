// The 10:00 stop on a disposable desk-server runtime (2026-11-14): a run played to 10:00 stops with
// 「10:00，回看自己的計畫」 and three choices, 現在寫復盤, 延伸觀察至 10:30 and 重來一局 (asked first); every choice is a
// 44px target and nothing overflows on 320/390 phones and a desktop. 重來一局 asks 「要不要先寫復盤？」 (2026-11-22):
// 先寫復盤 opens the review and keeps the round, 取消 keeps it, and 直接重來 ends it and opens a new plan. On the 11/10
// class 71 rounds reached 10:00 and only 7 were
// finished: learners got stuck here and started over with 換人練習, losing their practice. (The 44px rule applies
// below 1200px, as in desk-guest.)
// Usage: node scripts/qa/desk-checkpoint.mjs <baseUrl> <label>
import { chromium } from "playwright";
import { mkdirSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

const [base = "http://127.0.0.1:18811", label = "checkpoint"] = process.argv.slice(2);
const out = fileURLToPath(new URL(`../../artifacts/trading-desk-qa/${label}/`, import.meta.url));
mkdirSync(out, { recursive: true });
const failures = [];
const fail = (message) => failures.push(message);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function call(action) {
  const response = await fetch(base + "/api/morning", action ? {
    method: "POST",
    headers: { origin: base, "content-type": "application/json" },
    body: JSON.stringify({ ...action, requestId: randomUUID() }),
  } : {});
  if (response.status !== 200) throw new Error(`/api/morning ${action?.action ?? "GET"}: HTTP ${response.status} ${await response.text()}`);
  return response.json();
}

// A fresh run on the lesson's default stocks, played to 10:00 at the server's one-minute-a-second floor.
let data = await call();
if (data.state && !data.state.completed) {
  await call({ action: "abandon", id: data.state.id, expectedRevision: data.state.revision });
  data = await call();
}
data = await call({
  action: "start",
  codes: data.picker.defaults,
  plan: { exerciseId: "first-order", focusCode: data.picker.defaults[0], bias: "bullish", reason: "看 10:00 停下來的畫面。", entry: "價格站上前高（圖上標「前高」的虛線）再買", stop: "跌回前高下方就賣出" },
});
let state = data.state;
await sleep(1100);
while (state.cursor < 60) {
  const started = Date.now();
  const reply = await call({ action: "advance", id: state.id, expectedRevision: state.revision });
  state = { ...state, ...reply.state };
  await sleep(Math.max(0, 1050 - (Date.now() - started)));
}
const runId = state.id;

const browser = await chromium.launch().catch(() => chromium.launch({ channel: "chrome" }));
const rows = [];
const viewports = [
  { name: "390", width: 390, height: 844, mobile: true },
  { name: "320", width: 320, height: 700, mobile: true },
  { name: "1366", width: 1366, height: 900, mobile: false },
];
for (const [index, viewport] of viewports.entries()) {
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: viewport.mobile ? 3 : 1,
    hasTouch: viewport.mobile,
    isMobile: viewport.mobile,
  });
  const page = await context.newPage();
  try {
    await page.goto(`${base}/morning`, { waitUntil: "domcontentloaded" });
    const banner = page.locator(".td-banner").filter({ hasText: "10:00，回看自己的計畫" });
    await banner.waitFor({ timeout: 20000 });
    for (const name of ["現在寫復盤", "延伸觀察至 10:30", "重來一局"])
      if (!(await banner.getByRole("button", { name }).isVisible())) fail(`${viewport.name}: 10:00 stop has no 「${name}」`);
    const report = await page.evaluate(() => {
      const banner = [...document.querySelectorAll(".td-banner")].find((el) => el.textContent.includes("10:00，回看自己的計畫"));
      const buttons = banner ? [...banner.querySelectorAll("button")] : [];
      return {
        short: buttons.filter((b) => b.getBoundingClientRect().height < 44).map((b) => b.textContent.trim()),
        outside: buttons.filter((b) => { const r = b.getBoundingClientRect(); return r.left < 0 || r.right > innerWidth + 0.5; }).map((b) => b.textContent.trim()),
        overflowX: document.documentElement.scrollWidth - innerWidth,
      };
    });
    // Touch targets: 44px below 1200px, as desk-guest checks; desktops keep the desk's smaller mouse buttons.
    if (viewport.width < 1200 && report.short.length) fail(`${viewport.name}: 10:00 choices below 44px: ${report.short.join(" | ")}`);
    if (report.outside.length || report.overflowX > 0) fail(`${viewport.name}: 10:00 choices off the screen (${report.outside.join(" | ")}; overflow ${report.overflowX}px)`);
    await banner.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${out}${viewport.name}-stop.png` });

    // 重來一局 asks first (2026-11-22): 「要不要先寫復盤？」 with 先寫復盤 (focused), 直接重來 and 取消, all on the
    // screen and 44px on phones; 取消 keeps the round. On 11/17, 32 of 45 restarts came at this stop with no 復盤.
    const askRestart = async () => {
      await banner.getByRole("button", { name: "重來一局" }).click();
      const ask = page.getByRole("alertdialog").filter({ hasText: "要不要先寫復盤？" });
      await ask.waitFor({ timeout: 5000 }).catch(() => fail(`${viewport.name}: 重來一局 does not ask about 復盤 first`));
      return ask;
    };
    const ask = await askRestart();
    for (const name of ["先寫復盤", "直接重來", "取消"])
      if (!(await ask.getByRole("button", { name }).isVisible())) fail(`${viewport.name}: the question has no 「${name}」`);
    const asked = await page.evaluate(() => {
      const box = document.querySelector('[role="alertdialog"]');
      const buttons = box ? [...box.querySelectorAll("button")] : [];
      const stop = [...document.querySelectorAll(".td-banner")].find((el) => el.textContent.includes("10:00，回看自己的計畫"));
      return {
        // The other choices keep their width while it asks (on phones they stood one character a line).
        narrow: stop ? [...stop.querySelectorAll("button")].filter((b) => !box?.contains(b) && b.getBoundingClientRect().width < 72).map((b) => b.textContent.trim()) : [],
        focused: document.activeElement?.textContent?.trim() ?? "",
        short: buttons.filter((b) => b.getBoundingClientRect().height < 44).map((b) => b.textContent.trim()),
        outside: buttons.filter((b) => { const r = b.getBoundingClientRect(); return r.left < 0 || r.right > innerWidth + 0.5; }).map((b) => b.textContent.trim()),
        overflowX: document.documentElement.scrollWidth - innerWidth,
      };
    });
    if (asked.focused !== "先寫復盤") fail(`${viewport.name}: the question focuses 「${asked.focused}」, not 先寫復盤`);
    if (asked.narrow.length) fail(`${viewport.name}: choices squeezed while 重來一局 asks: ${asked.narrow.join(" | ")}`);
    if (viewport.width < 1200 && asked.short.length) fail(`${viewport.name}: question buttons below 44px: ${asked.short.join(" | ")}`);
    if (asked.outside.length || asked.overflowX > 0) fail(`${viewport.name}: question off the screen (${asked.outside.join(" | ")}; overflow ${asked.overflowX}px)`);
    await page.screenshot({ path: `${out}${viewport.name}-restart-ask.png` });
    await ask.getByRole("button", { name: "取消" }).click();
    if (!(await banner.getByRole("button", { name: "重來一局" }).isVisible())) fail(`${viewport.name}: 取消 did not keep the 10:00 stop`);
    const kept = (await call()).state;
    if (!kept || kept.id !== runId || kept.completed) fail(`${viewport.name}: 取消 changed the round`);

    // 先寫復盤 opens the review (heading focused and in view) and leaves the round open. On the second screen the
    // review is already open (現在寫復盤 first, page scrolled back up): 先寫復盤 brings it back into view.
    if (index < viewports.length - 1) {
      if (index === 1) {
        await banner.getByRole("button", { name: "現在寫復盤" }).click();
        await page.evaluate(() => window.scrollTo(0, 0));
      }
      await (await askRestart()).getByRole("button", { name: "先寫復盤" }).click();
      const heading = page.getByRole("heading", { name: "先寫下這一輪看到的事" });
      await heading.waitFor({ timeout: 5000 }).catch(() => fail(`${viewport.name}: 先寫復盤 did not open the review`));
      await page.waitForTimeout(400);
      const review = await page.evaluate(() => {
        const h = document.getElementById("morning-review-title");
        const r = h?.getBoundingClientRect();
        return { focused: document.activeElement === h, inView: Boolean(r && r.top >= -1 && r.top < innerHeight - 40) };
      });
      if (!review.focused) fail(`${viewport.name}: 先寫復盤 did not focus the review heading`);
      if (!review.inView) fail(`${viewport.name}: 先寫復盤 left the review out of view`);
      await page.screenshot({ path: `${out}${viewport.name}-review-first.png` });
      const open = (await call()).state;
      if (!open || open.id !== runId || open.completed) fail(`${viewport.name}: 先寫復盤 changed the round`);
      await page.getByRole("button", { name: "回看行情，保持暫停" }).click();
    }

    // On the last screen: 直接重來 ends the round and the desk opens a new plan.
    if (index === viewports.length - 1) {
      await (await askRestart()).getByRole("button", { name: "直接重來" }).click();
      await page.getByRole("button", { name: "用這個計畫開始" }).first().waitFor({ timeout: 15000 })
        .catch(() => fail(`${viewport.name}: 直接重來 did not open a new plan`));
      const after = (await call()).state;
      if (after && after.id === runId && !after.completed) fail(`${viewport.name}: the round is still open after 直接重來`);
      await page.screenshot({ path: `${out}${viewport.name}-new-plan.png` });
    }
    rows.push({ viewport: viewport.name, short: report.short.length, askShort: asked.short.length, overflowX: report.overflowX });
  } catch (error) {
    fail(`${viewport.name}: ${error.message.split("\n")[0]}`);
  }
  await context.close();
}
await browser.close();
writeFileSync(`${out}checkpoint.json`, JSON.stringify({ rows, failures }, null, 2));
console.table(rows);
if (failures.length) {
  console.log("FAILURES:\n" + failures.join("\n"));
  process.exit(1);
}
console.log("checkpoint: all checks passed");
