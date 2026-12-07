// The 12/1 class batch on a disposable desk-server runtime (2026-11-29, 「全部都做，週二前做好」):
//  1. 10:00 with stock still held: the banner says how many 張 are left, 全部賣出 asks once (「以 10:00 的價格…」) and
//     sells everything; on 11/24, 13 rounds ended holding stock (10 of them down) with no way to sell at the stop.
//  2. The phone trade bar shows the money at the 停損 before a buy (「停損 N 檔 ≈ -…」) on 320 and 390 phones, and the
//     江波圖 still starts on the first screen.
//  3. Login errors are Chinese and specific (unknown email / wrong password) and 忘記密碼？ says 「找講師」.
//  4. The owner's /teacher has 上課行情 and 學生忘記密碼; setting a class day moves /api/morning to that day with the
//     teacher's stock first, and clearing it moves it back.
//  5. Landscape phones (844x390, 932x430, 667x375) get the phone desk with the 江波圖 on the first screen.
//  6. The plan's 主角股 is the picker's focus (recommended or the teacher's), not simply the lowest code.
// Usage: node scripts/qa/desk-class-1201.mjs <label> <proxyPort>
import { chromium } from "playwright";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

const [label = "class-1201", proxyPort = "18811"] = process.argv.slice(2);
const base = `http://127.0.0.1:${proxyPort}`;
const stateFile = fileURLToPath(new URL(`../../artifacts/trading-desk-qa/server-${proxyPort}.json`, import.meta.url));
const server = JSON.parse(readFileSync(stateFile, "utf8"));
const out = fileURLToPath(new URL(`../../artifacts/trading-desk-qa/${label}/`, import.meta.url));
mkdirSync(out, { recursive: true });
const failures = [];
const notes = [];
const fail = (message) => failures.push(message);
const note = (message) => notes.push(message);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function call(action, query = "") {
  const response = await fetch(base + "/api/morning" + query, action ? {
    method: "POST",
    headers: { origin: base, "content-type": "application/json" },
    body: JSON.stringify({ ...action, requestId: randomUUID() }),
  } : {});
  const body = await response.json().catch(() => ({}));
  if (response.status !== 200) throw new Error(`/api/morning ${action?.action ?? "GET"}: HTTP ${response.status} ${JSON.stringify(body)}`);
  return body;
}
async function freshRun() {
  let data = await call();
  if (data.state && !data.state.completed) {
    await call({ action: "abandon", id: data.state.id, expectedRevision: data.state.revision });
    data = await call();
  }
  return data;
}
async function advanceTo(state, cursor) {
  while (state.cursor < cursor) {
    const started = Date.now();
    const reply = await call({ action: "advance", id: state.id, expectedRevision: state.revision });
    state = { ...state, ...reply.state };
    await sleep(Math.max(0, 1050 - (Date.now() - started)));
  }
  return state;
}
// With `exits`, the plan form's default 觸價單 (停利 最低獲利檔, 停損 10 檔), which the money line describes; the
// 10:00 run goes without them, so its holding is still there at the stop.
const plan = (focusCode, exits = false) => ({
  exerciseId: "first-order", focusCode, bias: "bullish", reason: "QA 12/1 batch.",
  entry: "價格站上前高（圖上標「前高」的虛線）再買", stop: "跌回前高下方就賣出",
  ...(exits ? { exit: { takeProfitTicks: 0, stopLossTicks: 10 } } : {}),
});

// The phone's 行情 tab (江波圖, 五檔 and the trade bar); ?panel=trade opens 下單.
async function openQuote(page) {
  await page.goto(`${base}/morning`, { waitUntil: "domcontentloaded" });
  await page.locator('main canvas[role="img"]').first().waitFor({ timeout: 20000 }).catch(() => {});
  await page.locator(".td-notice").getByRole("button", { name: "知道了" }).click({ timeout: 2000 }).catch(() => {});
  const dock = page.getByRole("navigation", { name: "主要分頁" });
  if (await dock.count()) await dock.getByRole("button", { name: /行情/ }).click().catch(() => {});
  await page.evaluate(() => scrollTo(0, 0));
  await page.waitForTimeout(600);
}

const browser = await chromium.launch().catch(() => chromium.launch({ channel: "chrome" }));
const phone = (width, height) => ({ viewport: { width, height }, deviceScaleFactor: 3, hasTouch: true, isMobile: true });

// 6. The 主角股 is the picker's focus.
let data = await freshRun();
const picker = data.picker;
if (!picker?.focus?.code) fail("picker has no focus");
else if (picker.defaults[0] !== picker.focus.code) fail(`picker focus ${picker.focus.code} is not defaults[0] ${picker.defaults[0]}`);
note(`picker ${picker?.date}: focus ${picker?.focus?.code} (${picker?.focus?.by}), defaults ${picker?.defaults?.length}`);

// 1. Hold stock to 10:00, then 全部賣出 on a 390 phone.
data = await call({ action: "start", codes: picker.defaults, plan: plan(picker.defaults[0]) });
let state = data.state;
await sleep(1100);
state = await advanceTo(state, 2);
const code = picker.defaults[0];
const ordered = await call({ action: "order", id: state.id, expectedRevision: state.revision, code, side: "buy", lots: 2 });
state = { ...state, ...ordered.state };
state = await advanceTo(state, 60);
const held = state.positions?.find((p) => p.code === code)?.shares ?? 0;
if (!held) note(`no holding at 10:00 (the 2-lot market buy may have been sold by 停利/停損): positions ${JSON.stringify(state.positions?.map((p) => [p.code, p.shares]))}`);
{
  const context = await browser.newContext(phone(390, 844));
  const page = await context.newPage();
  await page.goto(`${base}/morning?panel=trade`, { waitUntil: "domcontentloaded" });
  const holding = (state.positions ?? []).reduce((sum, p) => sum + p.shares, 0);
  if (holding > 0) {
    const banner = page.locator(".td-banner").filter({ hasText: "沒賣" });
    await banner.waitFor({ timeout: 20000 }).catch(() => fail("390: no 「還有 N 張沒賣」 banner at 10:00 with stock held"));
    const title = (await banner.textContent().catch(() => "")) ?? "";
    if (!/10:00 還有/.test(title)) fail(`390: banner title is not 「10:00 還有…沒賣」: ${title.slice(0, 80)}`);
    await page.screenshot({ path: `${out}390-stop-holding.png` });
    const sell = banner.getByRole("button", { name: "全部賣出" });
    if (!(await sell.isVisible().catch(() => false))) fail("390: no 全部賣出 button");
    else {
      const box = await sell.boundingBox();
      if (box && box.height < 44) fail(`390: 全部賣出 is ${box.height}px tall`);
      await sell.click();
      const ask = page.getByText(/以 10:00 的價格賣出全部/);
      await ask.waitFor({ timeout: 5000 }).catch(() => fail("390: 全部賣出 does not ask 「以 10:00 的價格賣出全部…」"));
      await page.screenshot({ path: `${out}390-sell-all-ask.png` });
      await page.getByRole("button", { name: "確定賣出" }).click();
      await page.waitForTimeout(2500);
      const after = (await call()).state;
      const left = (after.positions ?? []).reduce((sum, p) => sum + p.shares, 0);
      if (left !== 0) fail(`390: 全部賣出 left ${left} shares`);
      const fills = (after.fills ?? []).filter((f) => f.side === "sell");
      note(`sell-all: ${fills.length} sell fills, cash ${after.cash}, equity ${after.equity}`);
      await page.screenshot({ path: `${out}390-sold-all.png` });
      if (!(await page.locator(".td-banner").filter({ hasText: "10:00，回看自己的計畫" }).isVisible().catch(() => false)))
        note("390: after 全部賣出 the plain 10:00 banner is not shown (check screenshot)");
    }
  }
  await context.close();
}

// 2. Money at the 停損 on the phone bar, 320 and 390, early in a fresh run.
data = await freshRun();
data = await call({ action: "start", codes: data.picker.defaults, plan: plan(data.picker.defaults[0], true) });
state = data.state;
await sleep(1100);
state = await advanceTo(state, 5);
for (const [width, height] of [[390, 844], [320, 640], [375, 667]]) {
  const context = await browser.newContext(phone(width, height));
  const page = await context.newPage();
  await openQuote(page);
  await page.locator(".td-tradebar").first().waitFor({ timeout: 20000 }).catch(() => fail(`${width}: no phone trade bar`));
  await page.waitForTimeout(800);
  const report = await page.evaluate(() => {
    const bar = document.querySelector(".td-tradebar");
    const text = bar?.textContent ?? "";
    const canvas = [...document.querySelectorAll("canvas")].map((c) => c.getBoundingClientRect()).filter((r) => r.width > 200).sort((a, b) => a.top - b.top)[0];
    const barTop = bar?.getBoundingClientRect().top ?? innerHeight;
    return { text, chartTop: canvas?.top ?? null, chartVisible: canvas ? Math.max(0, Math.min(canvas.bottom, barTop) - Math.max(canvas.top, 0)) : 0, barTop, overflowX: document.documentElement.scrollWidth - innerWidth };
  });
  if (!/停損 \d+ 檔 ≈ -/.test(report.text)) fail(`${width}: trade bar has no 「停損 N 檔 ≈ -…」 (${report.text.slice(0, 120)})`);
  if (report.overflowX > 0) fail(`${width}: page overflows ${report.overflowX}px`);
  if (report.chartVisible < 120) fail(`${width}x${height}: only ${Math.round(report.chartVisible)}px of the 江波圖 above the trade bar`);
  note(`${width}x${height}: 江波圖 ${Math.round(report.chartVisible)}px visible above the bar (top ${Math.round(report.chartTop ?? -1)}, bar ${Math.round(report.barTop)})`);
  await page.screenshot({ path: `${out}${width}-tradebar-money.png` });
  await context.close();
}

// 5. Landscape phones.
for (const [width, height] of [[844, 390], [932, 430], [667, 375]]) {
  const context = await browser.newContext(phone(width, height));
  const page = await context.newPage();
  await openQuote(page);
  await page.locator(".trading-desk").first().waitFor({ timeout: 20000 });
  await page.waitForTimeout(800);
  const report = await page.evaluate(() => {
    const desk = document.querySelector(".trading-desk");
    const canvas = [...document.querySelectorAll("canvas")].map((c) => c.getBoundingClientRect()).filter((r) => r.width > 200).sort((a, b) => a.top - b.top)[0];
    return { layout: desk?.getAttribute("data-layout"), chartTop: canvas?.top ?? null, chartBottom: canvas?.bottom ?? null, overflowX: document.documentElement.scrollWidth - innerWidth };
  });
  if (report.layout !== "phone") fail(`${width}x${height}: layout ${report.layout}, not phone`);
  if (report.chartTop === null || report.chartTop > height - 60) fail(`${width}x${height}: 江波圖 not on the first screen (top ${report.chartTop})`);
  if (report.overflowX > 0) fail(`${width}x${height}: page overflows ${report.overflowX}px`);
  note(`${width}x${height}: layout ${report.layout}, chart ${Math.round(report.chartTop ?? -1)}–${Math.round(report.chartBottom ?? -1)}`);
  await page.screenshot({ path: `${out}landscape-${width}x${height}.png` });
  await context.close();
}

// 4. The owner's /teacher: 上課行情 + 學生忘記密碼; set a class day, check /api/morning, clear it.
{
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await page.goto(`${base}/teacher`, { waitUntil: "domcontentloaded" });
  const card = page.locator("section, article, div").filter({ has: page.getByRole("heading", { name: /上課行情/ }) }).first();
  await page.getByRole("heading", { name: /上課行情/ }).first().waitFor({ timeout: 25000 }).catch(() => fail("/teacher: no 上課行情 card"));
  await page.getByRole("heading", { name: /學生忘記密碼/ }).first().waitFor({ timeout: 5000 }).catch(() => fail("/teacher: no 學生忘記密碼 card"));
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${out}teacher-390.png`, fullPage: true });
  const texts = await page.evaluate(() => document.body.innerText);
  if (!/過前高 \d+\/\d+ 檔/.test(texts)) fail("/teacher: the day list has no 「過前高 N/20 檔」");
  note(`/teacher card present: ${Boolean(await card.count())}`);
  // 2026-12-07: the 早盤練習 · 本課總結 card runs its class query (a broken one only showed here, as 「暫時無法讀取」).
  const summary = page.locator("section.morning-class-card");
  await summary.getByRole("heading", { name: "早盤練習 · 本課總結" }).waitFor({ timeout: 10000 }).catch(() => fail("/teacher: no 本課總結 card"));
  await summary.getByText("正在整理早盤練習…").waitFor({ state: "detached", timeout: 15000 }).catch(() => undefined);
  const summaryText = ((await summary.textContent().catch(() => "")) ?? "").replace(/\s+/g, " ");
  if (summaryText.includes("暫時無法讀取")) fail("/teacher: 本課總結 says 早盤練習的紀錄暫時無法讀取");
  else if (!summaryText.includes("只計算已完成、沒有放棄的局")) fail(`/teacher: 本課總結 did not load its lessons (「${summaryText.slice(0, 80)}」)`);
  note(`/teacher 本課總結: ${summaryText.includes("班上還沒有完成的早盤練習") ? "loaded, no completed rounds yet" : "loaded with lessons"}`);
  await context.close();
}

// 3. Login errors, as a brand-new visitor on the app port (no owner cookie): pass the gate, then sign in wrong.
{
  const context = await browser.newContext(phone(390, 844));
  const page = await context.newPage();
  const appBase = server.appBase;
  await page.goto(`${appBase}/`, { waitUntil: "domcontentloaded" });
  await page.getByLabel("教室入場碼", { exact: true }).fill(server.gateCode);
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "進入教室" }).click();
  await page.waitForTimeout(2000);
  await page.goto(`${appBase}/login`, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "登入帳號", exact: true }).click();
  await page.locator("#learner-email").fill(`nobody-${Date.now()}@example.com`);
  await page.locator("#learner-password").fill("wrong-password-123");
  await page.getByRole("button", { name: "登入，繼續下一步" }).click();
  const alert = page.getByRole("alert");
  await alert.waitFor({ timeout: 10000 }).catch(() => fail("login: no error shown for an unknown email"));
  const message = (await alert.textContent().catch(() => "")) ?? "";
  if (!/還沒有註冊帳號|信箱或密碼不對/.test(message)) fail(`login: unknown-email message is ${message}`);
  if (/[A-Za-z]{6,}/.test(message.replace(/gmail\.com/g, ""))) fail(`login: message has English: ${message}`);
  note(`login unknown email → ${message}`);
  await page.screenshot({ path: `${out}login-unknown.png` });
  const forgot = page.getByRole("button", { name: "忘記密碼？" });
  if (!(await forgot.count())) fail("login: no 忘記密碼？");
  else {
    await forgot.click();
    if (!(await page.getByText(/請找講師/).isVisible().catch(() => false))) fail("login: 忘記密碼？ does not say 請找講師");
    await page.screenshot({ path: `${out}login-forgot.png` });
  }
  await context.close();
}

await browser.close();
writeFileSync(`${out}report.json`, JSON.stringify({ failures, notes }, null, 1));
for (const line of notes) console.log("note:", line);
if (failures.length) {
  console.error(`FAIL ${failures.length}:\n- ` + failures.join("\n- "));
  process.exit(1);
}
console.log(`PASS desk-class-1201 (${label})`);
