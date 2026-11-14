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

    // 2. A closed link, in a fresh browser: it says so and offers the code entry.
    const fresh = await browser.newContext({ viewport, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
    const second = await fresh.newPage();
    await second.goto(`${state.appBase}/join/${closed.token}`, { waitUntil: "domcontentloaded" });
    await second.getByRole("checkbox").check({ timeout: 20000 });
    await second.getByRole("button", { name: "進入教室" }).click();
    const alert = second.getByRole("alert");
    await alert.waitFor({ timeout: 10000 });
    if (!/已經關閉/.test((await alert.textContent()) ?? "")) fail(`${viewport.name}: a closed link says 「${await alert.textContent()}」`);
    await second.screenshot({ path: `${out}${viewport.name}-closed.png`, fullPage: true });
    await alert.getByRole("link", { name: "改用入場碼進入" }).click();
    await second.getByLabel("教室入場碼", { exact: true }).waitFor({ timeout: 10000 })
      .catch(() => fail(`${viewport.name}: 改用入場碼進入 does not show the code entry`));
    await fresh.close();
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
