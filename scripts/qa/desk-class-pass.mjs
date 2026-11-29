// The teacher's class link on a disposable desk-server runtime (2026-11-14): a fresh phone opens /join/<pass> and
// sees the entry screen without the code field, with the class-link note, the disclaimer and its checkbox;
// 進入教室 stays off until the box is ticked, then opens the lobby (開始今天的練習) with the link gone from the address
// bar. A closed pass says it is closed and offers 改用入場碼進入, which leads to the usual code entry. The plain
// entry screen (no link) still asks for the code. Passes are created with scripts/hosting/class-pass.mjs.
// Usage: node scripts/qa/desk-class-pass.mjs <label> <proxyPort>
import { chromium } from "playwright";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { closeClassPass, createClassPass } from "../hosting/class-pass.mjs";

const [label = "class-pass", proxyPort = "18811"] = process.argv.slice(2);
const state = JSON.parse(
  readFileSync(fileURLToPath(new URL(`../../artifacts/trading-desk-qa/server-${proxyPort}.json`, import.meta.url)), "utf8"),
);
if (!state.appBase || !state.runtime) throw new Error("Restart desk-server.mjs: its state file has no appBase/runtime");
const out = fileURLToPath(new URL(`../../artifacts/trading-desk-qa/${label}/`, import.meta.url));
mkdirSync(out, { recursive: true });
const failures = [];
const fail = (message) => failures.push(message);

const stamp = Date.now();
const open = createClassPass(state.runtime, { id: `qa-open-${stamp}`, label: "QA 課程", until: new Date(stamp + 3_600_000).toISOString() });
const closed = createClassPass(state.runtime, { id: `qa-closed-${stamp}`, label: "QA 課程", until: new Date(stamp + 3_600_000).toISOString() });
closeClassPass(state.runtime, `qa-closed-${stamp}`);

const browser = await chromium.launch().catch(() => chromium.launch({ channel: "chrome" }));
const rows = [];
for (const viewport of [{ name: "390", width: 390, height: 844 }, { name: "320", width: 320, height: 640 }]) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  try {
    // 1. The open link: no code field, the class note, the disclaimer; the button waits for the box.
    await page.goto(`${state.appBase}/join/${open.token}?openExternalBrowser=1`, { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: "進入交易教室" }).waitFor({ timeout: 20000 });
    if (await page.getByLabel("教室入場碼", { exact: true }).count()) fail(`${viewport.name}: the class link still asks for the code`);
    if (!(await page.getByText("這是講師給的課程連結，不用輸入入場碼").isVisible())) fail(`${viewport.name}: no class-link note`);
    if (await page.getByText("沒有入場碼？").count()) fail(`${viewport.name}: the class link offers the no-code trial`);
    if (!(await page.getByText("QA 課程").first().isVisible().catch(() => false))) fail(`${viewport.name}: the open link does not show its class label`);
    const enter = page.getByRole("button", { name: "進入教室" });
    if (await enter.isEnabled()) fail(`${viewport.name}: 進入教室 is on before the disclaimer is ticked`);
    const report = await page.evaluate(() => ({
      overflowX: document.documentElement.scrollWidth - innerWidth,
      short: [...document.querySelectorAll("button, a")].filter((el) => el.getBoundingClientRect().height && el.getBoundingClientRect().height < 44).map((el) => el.textContent?.trim()).filter(Boolean),
    }));
    if (report.overflowX > 0) fail(`${viewport.name}: the class-link screen scrolls sideways by ${report.overflowX}px`);
    await page.screenshot({ path: `${out}${viewport.name}-join.png`, fullPage: true });
    await page.getByRole("checkbox").check();
    await enter.click();
    await page.getByRole("link", { name: "開始今天的練習" }).waitFor({ timeout: 20000 });
    const url = new URL(page.url());
    if (url.pathname !== "/") fail(`${viewport.name}: after the link the address is ${url.pathname}`);
    if (page.url().includes(open.token)) fail(`${viewport.name}: the pass is still in the address bar`);
    const gate = await page.evaluate(async () => (await (await fetch("/api/gate")).json()).ok);
    if (!gate) fail(`${viewport.name}: the classroom is not open after the link`);
    await page.screenshot({ path: `${out}${viewport.name}-lobby.png` });
    await context.close();

    // 2. A closed link, in a fresh browser: since 2026-11-29 it says so at once (no agreement box, nothing to
    // submit), names the class and when it closed, and offers one big way on, the code entry. Before, it said
    // 「不用輸入入場碼」 and only failed after 進入教室.
    const fresh = await browser.newContext({ viewport, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
    const second = await fresh.newPage();
    await second.goto(`${state.appBase}/join/${closed.token}`, { waitUntil: "domcontentloaded" });
    await second.getByRole("heading", { name: "這個課程連結已經關閉" }).waitFor({ timeout: 20000 })
      .catch(() => fail(`${viewport.name}: a closed link does not say 這個課程連結已經關閉 at once`));
    if (await second.getByRole("checkbox").count()) fail(`${viewport.name}: a closed link still shows the agreement box`);
    if (await second.getByText("不用輸入入場碼").count()) fail(`${viewport.name}: a closed link still says 不用輸入入場碼`);
    if (!(await second.getByText(/QA 課程的連結在 .+ 關閉。/).isVisible().catch(() => false)))
      fail(`${viewport.name}: a closed link does not name the class and when it closed`);
    const useCode = second.getByRole("link", { name: "用入場碼進入" });
    const box = await useCode.boundingBox();
    if (!box || box.height < 44) fail(`${viewport.name}: 用入場碼進入 is ${box?.height ?? 0}px tall`);
    await second.screenshot({ path: `${out}${viewport.name}-closed.png`, fullPage: true });
    await useCode.click();
    await second.getByLabel("教室入場碼", { exact: true }).waitFor({ timeout: 10000 })
      .catch(() => fail(`${viewport.name}: 用入場碼進入 does not show the code entry`));
    await fresh.close();

    // 3. A link that was never a class link: 「這個課程連結不正確」 and the same way on.
    const third = await browser.newContext({ viewport, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
    const wrong = await third.newPage();
    await wrong.goto(`${state.appBase}/join/${"x".repeat(24)}`, { waitUntil: "domcontentloaded" });
    await wrong.getByRole("heading", { name: "這個課程連結不正確" }).waitFor({ timeout: 20000 })
      .catch(() => fail(`${viewport.name}: an unknown link does not say 這個課程連結不正確`));
    await wrong.screenshot({ path: `${out}${viewport.name}-invalid.png`, fullPage: true });
    await third.close();
    rows.push({ viewport: viewport.name, overflowX: report.overflowX, under44: report.short.length });
  } catch (error) {
    fail(`${viewport.name}: ${error.message.split("\n")[0]}`);
  }
}
await browser.close();
writeFileSync(`${out}class-pass.json`, JSON.stringify({ rows, failures }, null, 2));
console.table(rows);
if (failures.length) {
  console.log("FAILURES:\n" + failures.join("\n"));
  process.exit(1);
}
console.log("class pass: all checks passed");
