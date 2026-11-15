// 2026-11-15 class care on a disposable desk-server runtime (the owner: 「其他也好好檢查 要讓客戶學生用的滿意與開心」):
//  1. A run nobody has played yet: 播放 carries the pulse and the hint row says 「按上方「播放」…」; the coach's second
//     step on a phone says 「下方紅色的「買進」」 and rings the trade bar; once 播放 is pressed, pulse and line are gone.
//  2. A buy from the trade bar on a paused desk: its waiting row says 「按「播放」，下一分鐘有成交才會買到」; playing,
//     the progress is back.
//  3. A run at the 10:00 stop: the phone's 買進/賣出 say 「10:00 暫停」 and cannot be pressed; the desktop ticket says
//     to choose 延伸觀察 first.
//  4. The anonymous visit log: a class-link entry and a refused code each add one line (how, device; no IP or
//     user-agent), and a browser error lands in the error log with its page and device.
// Usage: node scripts/qa/desk-care.mjs <label> <proxyPort> [chromium|webkit]
import { chromium } from "playwright";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createClassPass } from "../hosting/class-pass.mjs";
import { launchWebKit } from "./webkit-launch.mjs";

const [label = "care", proxyPort = "18811", engine = "chromium"] = process.argv.slice(2);
const state = JSON.parse(
  readFileSync(fileURLToPath(new URL(`../../artifacts/trading-desk-qa/server-${proxyPort}.json`, import.meta.url)), "utf8"),
);
if (!state.appBase || !state.runtime) throw new Error("Restart desk-server.mjs: its state file has no appBase/runtime");
const base = `http://127.0.0.1:${proxyPort}`;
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
async function freshRun() {
  let data = await call();
  if (data.state && !data.state.completed) {
    await call({ action: "abandon", id: data.state.id, expectedRevision: data.state.revision });
    data = await call();
  }
  return (await call({
    action: "start",
    codes: data.picker.defaults,
    plan: { exerciseId: "first-order", focusCode: data.picker.defaults[0], bias: "bullish", reason: "看開始提示。", entry: "價格站上前高（圖上標「前高」的虛線）再買", stop: "跌回前高下方就賣出" },
  })).state;
}
const taipeiDay = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
const logLines = (kind) => {
  const file = join(state.runtime, "data", kind, `${taipeiDay()}.jsonl`);
  return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];
};

const browser = engine === "webkit" ? await launchWebKit() : await chromium.launch().catch(() => chromium.launch({ channel: "chrome" }));
const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: engine !== "webkit", hasTouch: true };
const rows = [];

// 1–2. The start nudge, the coach's phone step, and the paused waiting order.
{
  // As 用這個計畫開始 does: the run opens on its first minute (the coach waits for it).
  const run = await freshRun();
  await sleep(1100);
  await call({ action: "advance", id: run.id, expectedRevision: run.revision });
  const context = await browser.newContext(phone);
  const page = await context.newPage();
  try {
    await page.goto(`${base}/morning?coach=1`, { waitUntil: "domcontentloaded" });
    const dialog = page.getByRole("dialog").filter({ hasText: "看走勢圖" });
    await dialog.waitFor({ timeout: 20000 });
    if (await page.locator(".td-nudge").count()) fail("the start line shows over the coach");
    await dialog.getByRole("button", { name: "下一步" }).click();
    const step = page.getByRole("dialog").filter({ hasText: "讓行情動起來" });
    await step.waitFor({ timeout: 5000 });
    const text = (await step.textContent()) ?? "";
    if (!text.includes("下方紅色的「買進」")) fail(`coach step 2 on a phone says 「${text.trim()}」`);
    await sleep(800); // the rings slide from the chart to 播放 and 買進
    await page.screenshot({ path: `${out}${engine}-coach-play.png` });
    await step.getByRole("button", { name: "下一步" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "完成" }).click();

    const play = page.locator(".td-play");
    const line = page.locator(".td-nudge");
    await line.waitFor({ timeout: 5000 }).catch(() => fail("no start line before 播放"));
    if (!((await line.textContent()) ?? "").includes("按上方「播放」")) fail(`start line says 「${await line.textContent()}」`);
    if ((await play.getAttribute("data-nudge")) === null) fail("播放 has no pulse before it is pressed");
    const overflowX = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    if (overflowX > 0) fail(`the start line scrolls the phone sideways by ${overflowX}px`);
    await page.screenshot({ path: `${out}${engine}-nudge.png` });
    await play.click();
    await sleep(400);
    if (await line.count()) fail("the start line stays after 播放");
    if ((await play.getAttribute("data-nudge")) !== null) fail("播放 still pulses while playing");
    await page.waitForFunction(() => /0?9:0[2-9]/.test(document.querySelector(".td-clock strong")?.textContent ?? ""), null, { timeout: 30000 });
    await play.click(); // 暫停
    await sleep(2500);
    const buy = page.locator(".td-tradebar-buy");
    await buy.click();
    const wait = page.locator(".td-tradebar[data-state='waiting'] .td-tradebar-wait span");
    await wait.waitFor({ timeout: 10000 });
    const hint = (await wait.textContent()) ?? "";
    if (hint !== "按「播放」，下一分鐘有成交才會買到") fail(`a paused desk's waiting order says 「${hint}」`);
    await page.screenshot({ path: `${out}${engine}-paused-order.png` });
    await play.click();
    await sleep(300);
    const after = page.locator(".td-tradebar[data-state='waiting'] .td-tradebar-wait span[data-hint]");
    if (await after.count()) fail("the 播放 hint stays while playing");
    rows.push({ check: "nudge+coach+paused order", engine, overflowX });
  } catch (error) {
    fail(`nudge: ${error.message.split("\n")[0]}`);
    await page.screenshot({ path: `${out}${engine}-nudge-error.png` }).catch(() => {});
  }
  await context.close();
}

// 3. The 10:00 stop on a phone and a desktop.
{
  let run = await freshRun();
  await sleep(1100);
  while (run.cursor < 60) {
    const started = Date.now();
    const reply = await call({ action: "advance", id: run.id, expectedRevision: run.revision });
    run = { ...run, ...reply.state };
    await sleep(Math.max(0, 1050 - (Date.now() - started)));
  }
  for (const [name, options] of [["phone", phone], ["desktop", { viewport: { width: 1366, height: 900 } }]]) {
    const context = await browser.newContext(options);
    const page = await context.newPage();
    try {
      await page.goto(`${base}/morning`, { waitUntil: "domcontentloaded" });
      await page.locator(".td-banner").filter({ hasText: "10:00，回看自己的計畫" }).waitFor({ timeout: 20000 });
      if (name === "phone") {
        const buy = page.locator(".td-tradebar-buy");
        await buy.waitFor({ timeout: 10000 });
        const sub = (await buy.locator("small").textContent()) ?? "";
        if (sub !== "10:00 暫停") fail(`phone 買進 at 10:00 says 「${sub}」`);
        if (await buy.isEnabled()) fail("phone 買進 can be pressed at 10:00");
        if (await page.locator(".td-nudge").count()) fail("the start line shows at 10:00");
      } else {
        const message = page.locator(".sim-ticket-message");
        await message.waitFor({ timeout: 10000 }).catch(() => {});
        const text = (await message.textContent().catch(() => "")) ?? "";
        if (!text.includes("延伸觀察至 10:30")) fail(`desktop ticket at 10:00 says 「${text}」`);
      }
      await page.screenshot({ path: `${out}${engine}-${name}-stop.png` });
      rows.push({ check: `10:00 ${name}`, engine });
    } catch (error) {
      fail(`10:00 ${name}: ${error.message.split("\n")[0]}`);
    }
    await context.close();
  }
}

// 4. The visit and error logs (straight to the app, as a learner's phone comes through the tunnel).
{
  const visitsBefore = logLines("visits").length;
  const stamp = Date.now();
  const pass = createClassPass(state.runtime, { id: `qa-care-${stamp}`, label: "QA", until: new Date(stamp + 3_600_000).toISOString() });
  const context = await browser.newContext(phone);
  const page = await context.newPage();
  try {
    await page.goto(`${state.appBase}/join/${pass.token}`, { waitUntil: "domcontentloaded" });
    await page.getByRole("checkbox").check({ timeout: 20000 });
    await page.getByRole("button", { name: "進入教室" }).click();
    await page.getByRole("link", { name: "開始今天的練習" }).waitFor({ timeout: 20000 });
    const refused = await page.evaluate(async () => (await fetch("/api/gate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password: "qa-wrong-code", client: { model: "Pixel 8", from: "line.me" } }),
    })).status);
    if (refused !== 401) fail(`a wrong code answered ${refused}`);
    await sleep(500);
    const added = logLines("visits").slice(visitsBefore);
    const entered = added.find((line) => line.entry === "class-pass" && line.pass === `qa-care-${stamp}`);
    if (!entered) fail(`no class-pass visit line (added: ${JSON.stringify(added)})`);
    if (!added.some((line) => line.entry === "code-refused")) fail("no code-refused visit line");
    const text = JSON.stringify(added);
    if (/127\.0\.0\.1|::1|Mozilla|AppleWebKit/.test(text)) fail(`a visit line keeps an IP or user-agent: ${text}`);
    if (entered && !entered.device) fail("the visit line has no device");

    const errorsBefore = logLines("client-errors").length;
    await page.evaluate(() => {
      void Promise.reject(new Error("qa-care rejection for kevin@example.com"));
    });
    await sleep(1500);
    const errors = logLines("client-errors").slice(errorsBefore);
    const caught = errors.find((line) => line.message?.includes("qa-care rejection"));
    if (!caught) fail(`the browser error did not reach the log (${JSON.stringify(errors)})`);
    else {
      if (caught.message.includes("@example.com")) fail("the error line keeps an e-mail address");
      if (caught.path !== "/") fail(`the error line's page is ${caught.path}`);
    }
    rows.push({ check: "visit + error logs", engine, visits: added.length, errors: errors.length });
  } catch (error) {
    fail(`logs: ${error.message.split("\n")[0]}`);
  }
  await context.close();
}

await browser.close();
writeFileSync(`${out}care-${engine}.json`, JSON.stringify({ rows, failures }, null, 2));
console.table(rows);
if (failures.length) {
  console.log("FAILURES:\n" + failures.join("\n"));
  process.exit(1);
}
console.log(`care (${engine}): all checks passed`);
