// 和上一局比 (2026-12-22) on a disposable desk-server runtime, as new guests on five screens at once: a first round far
// too big and given up while holding, the tip with the next plan, a small second round reviewed on screen, the card
// against the round before, and the tip again for a third. Nothing of it may show while a round is being played.
// Usage: node scripts/qa/desk-my-round.mjs [label] [proxyPort]
import { chromium } from "playwright";
import { mkdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const [label = "my-round", proxyPort = "18811"] = process.argv.slice(2);
const state = JSON.parse(readFileSync(fileURLToPath(new URL(`../../artifacts/trading-desk-qa/server-${proxyPort}.json`, import.meta.url)), "utf8"));
const out = fileURLToPath(new URL(`../../artifacts/trading-desk-qa/${label}/`, import.meta.url));
mkdirSync(out, { recursive: true });
const cases = [
  { name: "375", width: 375, height: 812 },
  { name: "320", width: 320, height: 640 },
  { name: "375-large", width: 375, height: 812, senior: true },
  { name: "820", width: 820, height: 1100 },
  { name: "1366", width: 1366, height: 900 },
];
const CODE = "2382";
const failures = [];

/** One round through the page's own session: `lots` bought at once, played on, then sold or left as it is. */
const play = async ({ code, lots, sell, end }) => {
  const send = async (action, query = "") => {
    const reply = await fetch("/api/morning" + query, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...action, requestId: crypto.randomUUID() }) });
    const body = await reply.json();
    if (reply.status !== 200) throw new Error(`${action.action}: HTTP ${reply.status} ${JSON.stringify(body)}`);
    return body.state;
  };
  const wait = () => new Promise((resolve) => setTimeout(resolve, 1080));
  const open = await (await fetch("/api/morning")).json();
  let run = await send({
    action: "start", codes: [code], guestTerms: true,
    plan: { exerciseId: "first-order", bias: "bullish", focusCode: code, reason: "QA", entry: "站上前高再買", stop: "跌回前高下方就賣出", exit: { takeProfitTicks: 0, stopLossTicks: 10 } },
  }, `?lesson=${open.picker.lessonId}`);
  const advance = async (cells) => {
    for (let cell = 0; cell < cells; cell++) { await wait(); run = await send({ action: "advance", id: run.id, expectedRevision: run.revision }); }
  };
  await advance(2);
  run = await send({ action: "order", id: run.id, expectedRevision: run.revision, code, side: "buy", lots });
  await advance(3);
  const held = () => (run.positions.find((position) => position.code === code)?.shares ?? 0) / 1000;
  if (sell && held() > 0) {
    run = await send({ action: "order", id: run.id, expectedRevision: run.revision, code, side: "sell", lots: held() });
    await advance(2);
  }
  const summary = { fills: run.fills.length, held: held() };
  if (end) await send({ action: "abandon", id: run.id, expectedRevision: run.revision });
  return summary;
};

/** Text that is too small, sideways overflow and hard-to-read colours inside `selector`. */
const scan = (selector) => {
  const root = document.querySelector(selector);
  const rgb = (value) => (value.match(/[\d.]+/g) ?? []).map(Number);
  const light = (color) => color.slice(0, 3).map((v) => v / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
  const problems = [];
  for (const el of root.querySelectorAll("*")) {
    if (el.closest(".sr-only") || ![...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim())) continue;
    const style = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    const text = el.textContent.trim().slice(0, 16);
    if (parseFloat(style.fontSize) < 12) problems.push(`small ${style.fontSize} ${text}`);
    if (rect.right > innerWidth + 1 || rect.left < -1) problems.push(`off screen ${text}`);
    let back = el;
    while (back && (rgb(getComputedStyle(back).backgroundColor)[3] ?? 1) === 0) back = back.parentElement;
    const [a, b] = [light(rgb(style.color)), light(rgb(getComputedStyle(back ?? document.body).backgroundColor))].sort((x, y) => y - x);
    if ((a + 0.05) / (b + 0.05) < 4.5) problems.push(`contrast ${((a + 0.05) / (b + 0.05)).toFixed(1)} ${text}`);
  }
  if (document.documentElement.scrollWidth > innerWidth) problems.push(`page overflows by ${document.documentElement.scrollWidth - innerWidth}px`);
  return problems;
};

async function walk(browser, item) {
  const fail = (message) => failures.push(`${item.name}: ${message}`);
  const context = await browser.newContext({ viewport: { width: item.width, height: item.height }, hasTouch: item.width < 1200, isMobile: item.width < 800 });
  if (item.senior) await context.addInitScript(() => localStorage.setItem("day-tycoon-display-v1", "senior"));
  const page = await context.newPage();
  page.on("pageerror", (error) => fail(`page error: ${error.message}`));
  const shoot = async (screen, locator) => {
    await locator.evaluate((el) => el.scrollIntoView({ block: "start" }));
    await page.evaluate(() => scrollBy(0, -70));
    await page.screenshot({ path: `${out}${item.name}-${screen}.png` });
  };
  const check = async (screen, selector) => { for (const problem of await page.evaluate(scan, selector)) fail(`${screen}: ${problem}`); };
  try {
    await page.goto(state.appBase + "/", { waitUntil: "domcontentloaded" });
    await page.getByLabel("教室入場碼", { exact: true }).fill(state.gateCode);
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "進入教室" }).click();
    await page.getByRole("link", { name: "開始今天的練習" }).waitFor({ timeout: 20000 });
    await page.goto(state.appBase + "/morning", { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "用這個計畫開始" }).waitFor({ timeout: 20000 });
    if (await page.locator(".td-mine").count()) fail("a first plan already has a tip");

    const first = await page.evaluate(play, { code: CODE, lots: 20, sell: false, end: true });
    if (!first.fills) fail("the first round has no fill");
    await page.reload({ waitUntil: "domcontentloaded" });
    const tip = page.locator(".td-mine-tip");
    await tip.waitFor({ timeout: 20000 });
    const said = (await tip.innerText()).replace(/\s+/g, "");
    if (!/這局試一件事同一檔股票買\d張以內，停損一次約賠[\d,.]+(萬)?元上一局最多同時抱[\d.]+張，停損一次約賠[\d.]+萬元。/.test(said)) fail(`tip says ${said}`);
    if (!(await page.getByRole("button", { name: "用這個計畫開始" }).isVisible())) fail("the start button is gone");
    await page.evaluate(() => scrollTo(0, 0));
    await page.screenshot({ path: `${out}${item.name}-1-next-plan.png` });
    await check("tip", ".td-mine-tip");

    await page.evaluate(play, { code: CODE, lots: 2, sell: true, end: false });
    await page.reload({ waitUntil: "domcontentloaded" });
    const review = page.getByRole("button", { name: "復盤", exact: true });
    await review.waitFor({ timeout: 20000 });
    if (await page.locator(".td-mine").count()) fail("the card shows while a round is being played");
    const coach = page.getByRole("dialog");
    if (await coach.isVisible().catch(() => false)) await coach.getByRole("button", { name: /略過|跳過|關閉/ }).first().click({ timeout: 2000 }).catch(() => {});
    await review.click();
    await page.locator("textarea").last().fill("這次只買 2 張，照停損走。");
    await page.getByRole("button", { name: "保存復盤，完成這一輪" }).click();
    const card = page.locator(".td-mine");
    await card.waitFor({ timeout: 15000 });
    await page.waitForTimeout(1500);
    const text = await card.innerText();
    if (!text.includes("和上一局比")) fail("no 和上一局比");
    if (!/停損一次會賠的錢，從上一局的 .+降到 .+元/.test(text)) fail(`the smaller size is not said: ${text.slice(0, 80)}`);
    if ((await card.locator("tbody tr").count()) !== 4) fail("the table does not have four rows");
    if ((await card.locator(".td-mine-better").count()) < 2) fail("fewer than two rows marked 進步");
    if (/賺|損益|報酬/.test(text.replace("不比賺賠", ""))) fail("the card talks about the result");
    if (!(await page.locator(".td-celebrate").isVisible())) fail("the points card is gone");
    await shoot("2-compare", card);
    await check("card", ".td-mine");
    const broken = await card.locator("tbody td").evaluateAll((cells) => cells.filter((cell) => {
      const range = document.createRange();
      range.selectNodeContents(cell.firstChild);
      return range.getClientRects().length > 1 && !cell.textContent.includes("、");
    }).map((cell) => cell.textContent));
    if (broken.length) fail(`a value is broken over two lines: ${broken.join(" | ")}`);

    await page.getByRole("button", { name: "寫新計畫，再練一輪" }).click();
    await tip.waitFor({ timeout: 10000 });
    if (!/上一局/.test(await tip.innerText())) fail("the third plan has no tip");
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${out}${item.name}-3-third-plan.png` });
    // The tip must not push the start button off a phone's screen or under the tab bar (2026-12-06, 開始按鈕).
    for (const [width, height] of item.width < 800 ? [[item.width, item.height], [375, 548], [390, 664], [320, 640]] : []) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(400);
      const place = await page.evaluate(() => {
        const start = [...document.querySelectorAll("button")].find((button) => button.textContent.trim() === "用這個計畫開始" && button.getBoundingClientRect().height > 0);
        const dock = document.querySelector('nav[aria-label="主要分頁"]');
        return { bottom: start?.getBoundingClientRect().bottom ?? Infinity, top: start?.getBoundingClientRect().top ?? -1, floor: dock?.getBoundingClientRect().top ?? innerHeight };
      });
      if (place.top < 0 || place.bottom > place.floor + 1) fail(`${width}x${height}: with the tip, the start button is not on the first screen (${Math.round(place.top)}–${Math.round(place.bottom)}, bar at ${Math.round(place.floor)})`);
    }
  } catch (error) {
    fail(`flow stopped: ${error.message.split("\n")[0]}`);
    await page.screenshot({ path: `${out}${item.name}-stopped.png` }).catch(() => {});
  }
  await context.close();
}

const browser = await chromium.launch().catch(() => chromium.launch({ channel: "chrome" }));
// The gate checks at most four codes at the same moment and refuses the fifth, so the five come in a little apart.
await Promise.all(cases.map(async (item, index) => {
  await new Promise((resolve) => setTimeout(resolve, index * 1200));
  await walk(browser, item);
}));
await browser.close();
if (failures.length) {
  console.log("FAILURES:\n" + failures.join("\n"));
  process.exitCode = 1;
} else console.log("All 和上一局比 checks passed.");
