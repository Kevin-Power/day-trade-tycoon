// The teacher's class link on a disposable desk-server runtime (2026-11-14): a fresh phone opens /join/<pass> and
// sees the entry screen without the code field, with the class-link note, the disclaimer and its checkbox;
// 進入教室 stays off until the box is ticked, then opens the lobby (開始今天的練習) with the link gone from the address
// bar. A closed pass says it is closed and offers 改用入場碼進入, which leads to the usual code entry. The plain
// entry screen (no link) still asks for the code. Passes are created with scripts/hosting/class-pass.mjs.
// 真波股研's one-tap entry (2026-12-06/07, docs/truewave-watchlist-2026-12-06.md): a partner pass made the owner's way
// (class-pass.mjs create --kind partner, closing 100 days ahead; its printed link has no query) with 真波's button query
// appended, /join/<pass>?from=truewave&watch=2330,3037,00878&openExternalBrowser=1: the entry screen names the label and
// when it closes (「真波股研會員專用連結，有效到 …」) and never the teacher or the class day, opens the classroom without
// the code and brings the list to the lobby (「已收到真波清單 3 檔…」, the import notice after 開始今天的練習) with no from,
// watch or openExternalBrowser left in the address bar. Closed, it says 「這個專用連結已經關閉」 (so does the gate API,
// which never returns the token or its hash) and 用入場碼進入 keeps the list through the code, so the import still
// happens. The 真波 walks need the fixture market data (2330 and 3037, no 00878).
// Usage: node scripts/qa/desk-class-pass.mjs <label> <proxyPort>
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { closeClassPass, createClassPass } from "../hosting/class-pass.mjs";

const [label = "class-pass", proxyPort = "18811"] = process.argv.slice(2);
const state = JSON.parse(
  readFileSync(fileURLToPath(new URL(`../../artifacts/trading-desk-qa/server-${proxyPort}.json`, import.meta.url)), "utf8"),
);
if (!state.appBase || !state.runtime || !state.gateCode) throw new Error("Restart desk-server.mjs: its state file has no appBase/runtime/gateCode");
const out = fileURLToPath(new URL(`../../artifacts/trading-desk-qa/${label}/`, import.meta.url));
mkdirSync(out, { recursive: true });
const failures = [];
const fail = (message) => failures.push(message);

const stamp = Date.now();
const open = createClassPass(state.runtime, { id: `qa-open-${stamp}`, label: "QA 課程", until: new Date(stamp + 3_600_000).toISOString() });
const closed = createClassPass(state.runtime, { id: `qa-closed-${stamp}`, label: "QA 課程", until: new Date(stamp + 3_600_000).toISOString() });
closeClassPass(state.runtime, `qa-closed-${stamp}`);
/** The owner's command, run as the owner would; the token is read back from the link it prints. */
const script = fileURLToPath(new URL("../hosting/class-pass.mjs", import.meta.url));
// A Taipei midnight about 100 days ahead, as the owner's 2027-03-01T00:00:00+08:00: shown as 24:00 of the day before.
const DAY = 86_400_000;
const partnerUntil = new Date(Math.ceil((stamp + 100 * DAY + 8 * 3_600_000) / DAY) * DAY - 8 * 3_600_000).toISOString();
function createPartner(id) {
  const printed = JSON.parse(execFileSync(process.execPath, [script, "create", "--runtime", state.runtime, "--id", id, "--kind", "partner",
    "--label", "真波股研會員", "--until", partnerUntil, "--public-url", state.appBase], { encoding: "utf8" }));
  const link = new URL(printed.link);
  if (printed.kind !== "partner") fail(`${id}: create printed kind ${printed.kind}`);
  if (link.search) fail(`${id}: the partner link carries a query (${link.search}); 真波's button appends its own`);
  return { token: link.pathname.split("/").pop(), link: printed.link };
}
const truewave = createPartner(`qa-truewave-${stamp}`);
const truewaveClosed = createPartner(`qa-truewave-closed-${stamp}`);
execFileSync(process.execPath, [script, "close", "--runtime", state.runtime, "--id", `qa-truewave-closed-${stamp}`], { encoding: "utf8" });
/** 「2027/02/28 24:00」 in Taipei, as the partner screens write a closing time (midnight is 24:00 of the day before). */
const taipeiFull = (iso) => {
  const local = Date.parse(iso) + 8 * 3_600_000;
  const midnight = local % DAY === 0;
  const t = new Date(local - (midnight ? 1 : 0));
  const pad = (value) => String(value).padStart(2, "0");
  const day = `${t.getUTCFullYear()}/${pad(t.getUTCMonth() + 1)}/${pad(t.getUTCDate())}`;
  return midnight ? `${day} 24:00` : `${day} ${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}`;
};
/** Words of the teacher's class link that a partner's screen must never show. */
const CLASS_WORDS = /講師|上課當天|課程連結|今天的 QR/;
const PARTNER_NOTE = "這是專用連結，不用輸入入場碼。";
const PARTNER_NEXT = "請改用教室入場碼，或向提供這個連結的單位詢問新的連結。";
/** The page's own words (not the address): none of the class link's. */
async function noClassWords(page, where) {
  const words = await page.evaluate(() => document.body.innerText);
  const found = words.match(/.{0,12}(講師|上課當天|課程連結|今天的 QR).{0,12}/);
  if (CLASS_WORDS.test(words)) fail(`${where}: the partner screen says 「${found?.[0]}」`);
}
const TRUEWAVE_QUERY = "?from=truewave&watch=2330,3037,00878&openExternalBrowser=1";
/** What the lobby says before the import: every code of the link counts (00878 is found missing only at the import). */
const TRUEWAVE_PENDING = "已收到真波清單 3 檔，登入或開始練習後就會存進你的帳號";
const TRUEWAVE_NOTICE = /^已收到真波觀察清單 2 檔（略過 1 檔：本站沒有行情）。預計 .+開局就會預設用這份清單。$/;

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
    const plainHref = await wrong.getByRole("link", { name: "用入場碼進入" }).getAttribute("href");
    if (plainHref !== "/") fail(`${viewport.name}: an unknown link without a 真波 list sends 用入場碼進入 to ${plainHref}`);
    // The same screen from 真波's button: worded as a partner's link (its kind is unknown, the list says whose), and
    // the list kept for after the code.
    await wrong.goto(`${state.appBase}/join/${"x".repeat(24)}${TRUEWAVE_QUERY}`, { waitUntil: "domcontentloaded" });
    await wrong.getByRole("heading", { name: "這個專用連結不正確" }).waitFor({ timeout: 20000 })
      .catch(() => fail(`${viewport.name}: an unknown 真波 link does not say 這個專用連結不正確`));
    await noClassWords(wrong, `${viewport.name} unknown 真波 link`);
    const listHref = await wrong.getByRole("link", { name: "用入場碼進入" }).getAttribute("href");
    if (listHref !== "/?from=truewave&watch=2330,3037,00878") fail(`${viewport.name}: an unknown 真波 link sends 用入場碼進入 to ${listHref}`);
    await third.close();
    rows.push({ viewport: viewport.name, overflowX: report.overflowX, under44: report.short.length });
  } catch (error) {
    fail(`${viewport.name}: ${error.message.split("\n")[0]}`);
  }
}
/** The address bar is `/` with no from, watch, openExternalBrowser or pass left in it. */
function cleanAddress(page, where) {
  const url = new URL(page.url());
  if (url.pathname !== "/") fail(`${where}: after the link the address is ${url.pathname}`);
  for (const name of ["from", "watch", "openExternalBrowser"])
    if (url.searchParams.has(name)) fail(`${where}: the address bar still has ${name} (${url.search})`);
  if (page.url().includes(truewave.token) || page.url().includes(truewaveClosed.token)) fail(`${where}: the pass is still in the address bar`);
  return { path: url.pathname, search: url.search };
}

/**
 * The lobby after a 真波 link: the address bar is `/` with nothing of the link left, and the list waits to be saved.
 * Then 開始今天的練習 (a guest) imports it, and the lobby's notice says what was saved.
 */
async function truewaveLobby(page, where) {
  await page.getByRole("link", { name: "開始今天的練習" }).waitFor({ timeout: 20000 });
  const pending = page.getByText(TRUEWAVE_PENDING, { exact: true });
  await pending.waitFor({ timeout: 8000 }).catch(() => fail(`${where}: the lobby does not say 「${TRUEWAVE_PENDING}」`));
  const address = cleanAddress(page, where);
  const stored = await page.evaluate(() => JSON.parse(sessionStorage.getItem("truewave-pending") ?? "null")?.codes ?? null);
  if (JSON.stringify(stored) !== JSON.stringify(["2330", "3037", "00878"])) fail(`${where}: the pending list is ${JSON.stringify(stored)}`);
  await page.screenshot({ path: `${out}${where}-lobby.png` });

  await page.getByRole("link", { name: "開始今天的練習" }).click();
  await page.locator(".td-picker").first().waitFor({ timeout: 20000 });
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline && !(await page.evaluate(() => sessionStorage.getItem("truewave-notice")))) await page.waitForTimeout(200);
  await page.goto(state.appBase + "/", { waitUntil: "domcontentloaded" });
  const notice = page.getByRole("complementary", { name: "真波清單提示" });
  await notice.waitFor({ timeout: 10000 }).catch(() => undefined);
  const noticeText = ((await notice.locator("a").first().textContent({ timeout: 2000 }).catch(() => "")) ?? "").trim();
  if (!TRUEWAVE_NOTICE.test(noticeText)) fail(`${where}: after 開始今天的練習 the lobby notice is 「${noticeText}」`);
  if (await page.getByText(TRUEWAVE_PENDING).count()) fail(`${where}: the 「not saved yet」 line stays after the import`);
  await page.screenshot({ path: `${out}${where}-imported.png` });
  return { ...address, pending: stored?.length ?? 0, notice: noticeText.slice(0, 24) };
}

// 4. 真波's button on an open class link: no code, one tap on 進入教室, the list in the lobby.
const truewaveRows = [];
{
  const where = "truewave-open";
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  try {
    await page.goto(`${truewave.link}${TRUEWAVE_QUERY}`, { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: "進入交易教室" }).waitFor({ timeout: 20000 });
    if (await page.getByLabel("教室入場碼", { exact: true }).count()) fail(`${where}: the 真波 partner link asks for the code`);
    const line = `真波股研會員專用連結，有效到 ${taipeiFull(partnerUntil)} 止`;
    if (!line.includes(" 24:00 止")) fail(`${where}: the QA's closing time is not a midnight (${partnerUntil})`);
    if (!(await page.getByText(line, { exact: true }).isVisible().catch(() => false))) fail(`${where}: the link does not say 「${line}」`);
    if (!(await page.getByText(PARTNER_NOTE, { exact: true }).isVisible().catch(() => false))) fail(`${where}: no 「${PARTNER_NOTE}」`);
    await noClassWords(page, where);
    const look = await page.evaluate(async (pass) => {
      const response = await fetch("/api/gate?check=pass", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pass, check: true }) });
      return response.text();
    }, truewave.token);
    if (look.includes(truewave.token)) fail(`${where}: the check answer holds the token`);
    const answer = JSON.parse(look);
    if (answer.kind !== "partner" || answer.label !== "真波股研會員" || answer.status !== "open") fail(`${where}: the check answers ${look}`);
    if (Object.keys(answer).some((key) => !["status", "label", "kind", "closesAt"].includes(key))) fail(`${where}: the check answers more than it should (${look})`);
    await page.screenshot({ path: `${out}${where}-join.png`, fullPage: true });
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "進入教室" }).click();
    truewaveRows.push({ case: where, ...(await truewaveLobby(page, where)) });

    // The button tapped again, the classroom already open and the guest signed in: the class link and the lobby mount
    // together, and the list is imported at once.
    const again = `${where}-again`;
    await page.goto(`${state.appBase}/join/${truewave.token}?from=truewave&watch=3037&openExternalBrowser=1`, { waitUntil: "domcontentloaded" });
    const notice = page.getByRole("complementary", { name: "真波清單提示" }).locator("a").first();
    await notice.filter({ hasText: /^已收到真波觀察清單 1 檔。/ }).waitFor({ timeout: 15000 })
      .catch(async () => fail(`${again}: the lobby notice is 「${((await notice.textContent({ timeout: 1000 }).catch(() => "")) ?? "").trim()}」`));
    const address = cleanAddress(page, again);
    await page.screenshot({ path: `${out}${again}.png` });
    truewaveRows.push({ case: again, ...address, pending: 0, notice: ((await notice.textContent({ timeout: 1000 }).catch(() => "")) ?? "").trim().slice(0, 24) });
  } catch (error) {
    fail(`${where}: ${error.message.split("\n")[0]}`);
  }
  await context.close();
}

// 5. The same button once the pass is closed: the closed screen, then 用入場碼進入 keeps the list through the code.
{
  const where = "truewave-closed";
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  try {
    await page.goto(`${truewaveClosed.link}${TRUEWAVE_QUERY}`, { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: "這個專用連結已經關閉" }).waitFor({ timeout: 20000 });
    if (!(await page.getByText(/^真波股研會員專用連結在 \d{4}\/\d{2}\/\d{2} \d{2}:\d{2} 關閉。$/).isVisible().catch(() => false)))
      fail(`${where}: the closed link does not name the label and when it closed`);
    if (!(await page.getByText(PARTNER_NEXT, { exact: true }).isVisible().catch(() => false))) fail(`${where}: no 「${PARTNER_NEXT}」`);
    await noClassWords(page, where);
    // Entering with the closed link (what the form does when the look could not tell) is worded the same way.
    const entry = await page.evaluate(async (pass) => {
      const response = await fetch("/api/gate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pass }) });
      return { status: response.status, text: await response.text() };
    }, truewaveClosed.token);
    const refused = JSON.parse(entry.text);
    if (entry.status !== 401 || refused.reason !== `這個專用連結已經關閉。${PARTNER_NEXT}`) fail(`${where}: entering with the closed link answers ${entry.status} ${entry.text}`);
    if (entry.text.includes(truewaveClosed.token)) fail(`${where}: the refusal holds the token`);
    const useCode = page.getByRole("link", { name: "用入場碼進入" });
    const href = await useCode.getAttribute("href");
    if (href !== "/?from=truewave&watch=2330,3037,00878") fail(`${where}: 用入場碼進入 goes to ${href}`);
    await page.screenshot({ path: `${out}${where}-closed.png`, fullPage: true });
    await useCode.click();
    const code = page.getByLabel("教室入場碼", { exact: true });
    await code.waitFor({ timeout: 10000 });
    const atCode = new URL(page.url());
    if (atCode.searchParams.get("from") !== "truewave" || !atCode.searchParams.get("watch")) fail(`${where}: the code entry lost the list (${atCode.search})`);
    if (atCode.searchParams.has("openExternalBrowser")) fail(`${where}: the code entry still has openExternalBrowser`);
    await code.fill(state.gateCode);
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "進入教室" }).click();
    truewaveRows.push({ case: where, ...(await truewaveLobby(page, where)) });
  } catch (error) {
    fail(`${where}: ${error.message.split("\n")[0]}`);
  }
  await context.close();
}

// 6. When the look at the link cannot be answered (offline, too many tries), the form shows; a 真波 link (its list in
// the address) is still worded for 真波's members, and so is the refusal of a closed or wrong link after 進入教室.
for (const [where, token, expected] of [
  ["truewave-closed-unchecked", () => truewaveClosed.token, `這個專用連結已經關閉。${PARTNER_NEXT}`],
  ["truewave-wrong-unchecked", () => "y".repeat(24), `這個專用連結不正確。${PARTNER_NEXT}`],
]) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  try {
    await page.route("**/api/gate?check=pass", (route) => route.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
    await page.goto(`${state.appBase}/join/${token()}${TRUEWAVE_QUERY}`, { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: "進入交易教室" }).waitFor({ timeout: 20000 });
    if (!(await page.getByText(PARTNER_NOTE, { exact: true }).isVisible().catch(() => false))) fail(`${where}: no 「${PARTNER_NOTE}」 on the unchecked form`);
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "進入教室" }).click();
    const alert = page.getByRole("alert");
    await alert.waitFor({ timeout: 10000 });
    const said = ((await alert.textContent()) ?? "").trim();
    if (!said.startsWith(expected)) fail(`${where}: the refusal says 「${said}」`);
    await noClassWords(page, where);
    const href = await alert.getByRole("link", { name: "改用入場碼進入" }).getAttribute("href").catch(() => null);
    if (href !== "/?from=truewave&watch=2330,3037,00878") fail(`${where}: 改用入場碼進入 goes to ${href}`);
    await page.screenshot({ path: `${out}${where}.png`, fullPage: true });
  } catch (error) {
    fail(`${where}: ${error.message.split("\n")[0]}`);
  }
  await context.close();
}

// 7. Class and partner links stay out of search engines; other pages are as before.
for (const [path, tagged] of [[`/join/${truewave.token}`, true], [`/join/${open.token}?openExternalBrowser=1`, true], ["/", false], ["/try", false]]) {
  const response = await fetch(state.appBase + path, { redirect: "manual" });
  const robots = response.headers.get("x-robots-tag");
  if (tagged ? robots !== "noindex, nofollow" : robots !== null) fail(`${path.replace(/[A-Za-z0-9_-]{20,}/, "<token>")}: X-Robots-Tag is ${robots}`);
}

await browser.close();
writeFileSync(`${out}class-pass.json`, JSON.stringify({ rows, truewaveRows, failures }, null, 2));
console.table(truewaveRows);
console.table(rows);
if (failures.length) {
  console.log("FAILURES:\n" + failures.join("\n"));
  process.exit(1);
}
console.log("class pass: all checks passed");
