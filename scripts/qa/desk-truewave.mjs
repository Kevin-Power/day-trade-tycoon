// 真波股研 (Truewave) watch list, walked as a member would on a disposable desk-server runtime (design
// docs/superpowers/specs/2026-12-05-truewave-watchlist-design.md). Start the fake truewave and the server first:
//   node scripts/qa/fake-truewave.mjs 18942
//   PORT_APP=18940 PORT_PROXY=18941 TRUEWAVE_API_BASE=http://127.0.0.1:18942/api/ext/watchlist \
//     TRUEWAVE_NOW_ISO=2026-10-21T20:00:00+08:00 node scripts/qa/desk-server.mjs
// With the clock pinned to 10/21 20:00 (Taipei) the list counts from the 10/22 lesson on (fixture days 10/21, 10/22,
// 10/27). Fresh browsers, no injected cookie, the app port (the proxy would add the owner's session):
//   1. /?from=truewave&watch=2330,3037,00878 → entry code → the address bar has no from/watch → the lobby says
//      「已收到真波清單 3 檔，登入或開始練習後就會存進你的帳號」.
//   2. 開始今天的練習 (a guest) → 10/22 → the picker's note starts 「預設：你的真波觀察清單」 with 2330 and 3037 chosen
//      (已選 2 檔) → 改用平常預設 → the day's usual default count → the run starts with those stocks.
//   3. 10/21 → 「你的真波清單從 10/22（四）的教材起才會用」.
//   4. 390 and 320 phones: the folded row says 「・真波」, nothing scrolls sideways; /truewave fits too.
//   5. sign-up (the guest's list moves to the account) → /truewave → a malformed key never reaches truewave →
//      wl_+b×32 shows 「金鑰無效，或真波會員已停用／到期」 → wl_+a×32 lists 4 stocks, 6488 and 00878 「本站沒有行情」;
//      truewave's nulls render as unknown: 6488's whole `tradable: null` gives 「不知道」 on all four answers, 2330's
//      whole `latest: null` gives 「—」 for its numbers and 「不知道」 for 漲停, never 「否」.
//   6. No page, API response, address, cookie or browser storage holds the key or truewave's `user` (a LINE id); the
//      runtime's files are scanned for them too. Only the fake's calls made during this run are judged (its log is
//      counted at the start), so an earlier run's calls never make a check pass.
// Findings B1–B7 (docs/truewave-watchlist-2026-12-06.md, fixed in the final wave) are failures, prefixed 「B1:」–「B7:」:
// B1 the start button and the guest's consent line on the plan's first screen, wholly above the bottom tabs
// (desk-guest's rule, 2026-12-06) on 390×844, 375×667 and 320×640, on a day the list counts and on one it does not,
// and for a plain guest with no list; B2 the short 「你的真波清單 …起才會用」 line in
// view while the phone picker is folded; B3 the lobby's truewave lines (before and after the import) on the lobby's
// first screen; B4 link stocks the site has say 上市; B5 no link 「收到 N 檔」 line over a keyed list; B6 the guest's
// /truewave links to sign-up; B7 the key box above the list for anyone without a key, with where 真波 shows the key.
// Also: a plain guest (no link) sees no 真波 anywhere; a link tapped by a member whose key was just synced keeps the
// key list and calls nobody (ruling R14, the pinned clock makes every key 「just checked」).
// Evening mode (the usual real case, 真波 updates about 21:30): restart desk-server with
// TRUEWAVE_NOW_ISO=2026-10-27T20:00:00+08:00 (the newest fixture day) and pass `evening`: the link tapped that evening on
// 390×844, 375×667, 320×640 and 1366×900 → the plan of 10/27 says 「你的真波清單 10/28（三）起才會用」 folded, the start
// button stays on the first screen, the lobby's notice says 預計 10/28（三） on its first screen.
// Screenshots go to artifacts/trading-desk-qa/<label>/.
// Usage: node scripts/qa/desk-truewave.mjs <label> <proxyPort> [fakeTruewavePort=18942] [day|evening]
import { chromium } from "playwright";
import { randomBytes } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const [label = "truewave", proxyPort = "18811", fakePort = "18942", mode = "day"] = process.argv.slice(2);
if (mode !== "day" && mode !== "evening") throw new Error(`mode is day or evening, not ${mode}`);
const state = JSON.parse(
  readFileSync(fileURLToPath(new URL(`../../artifacts/trading-desk-qa/server-${proxyPort}.json`, import.meta.url)), "utf8"),
);
if (!state.appBase || !state.gateCode) throw new Error("Restart desk-server.mjs: its state file has no appBase/gateCode");
if (!state.fixture) throw new Error("desk-truewave needs the fixture market data (no MARKET_DATA_DIR)");
const out = fileURLToPath(new URL(`../../artifacts/trading-desk-qa/${label}/`, import.meta.url));
mkdirSync(out, { recursive: true });
const fake = `http://127.0.0.1:${fakePort}`;

const GOOD_KEY = `wl_${"a".repeat(32)}`;
const STOPPED_KEY = `wl_${"b".repeat(32)}`;
/** fake-truewave.mjs's top-level `user`: a LINE id the app must never store or show. */
const FAKE_USER = "U1234567890abcdef1234567890abcdef";
const SECRETS = { "the good key": GOOD_KEY, "the stopped key": STOPPED_KEY, "truewave's user": FAKE_USER, "a LINE id prefix": "U1234567890" };
const LINK = "/?from=truewave&watch=2330,3037,00878";
const PENDING = "已收到真波清單 3 檔，登入或開始練習後就會存進你的帳號";
const TRUEWAVE_TITLE = "預設：你的真波觀察清單";
const LATER_LINE = "你的真波清單從 10/22（四）的教材起才會用";
const LATER_SHORT = "你的真波清單 10/22（四）起才會用";
const KEY_WHERE = "金鑰在真波股研：觀察清單頁 › 接下單、看盤系統（API）› 複製";
const NOTICE = "已收到真波觀察清單 2 檔（略過 1 檔：本站沒有行情）。預計 10/22（四）收盤後約 17:30 教材上架，開局就會預設用這份清單。";
const STOPPED = "金鑰無效，或真波會員已停用／到期";
const FORMAT = "這不是真波金鑰的格式（wl_ 開頭，共 35 字）";
const NO_DATA = "本站沒有行情";

const failures = [];
const notes = [];
/** The fake's calls between the start of this run and the first key pasted (set in the desktop walk). */
let callsBeforeKey = null;
const results = { responsesScanned: 0, apiResponsesScanned: 0 };
const fail = (message) => failures.push(message);
const note = (message) => notes.push(message);

const truewaveCalls = async () => {
  const response = await fetch(`${fake}/__qa/requests`);
  if (!response.ok) throw new Error(`fake truewave answers ${response.status}`);
  return response.json();
};
// The fake keeps every call since it started: only the ones after this count belong to this run.
const callsAtStart = (
  await truewaveCalls().catch((error) => {
    throw new Error(`start scripts/qa/fake-truewave.mjs ${fakePort} first (${error.message})`);
  })
).length;

/** Every response of the app is read for the key and truewave's user; so are request addresses. */
function guard(page, where) {
  page.on("request", (request) => {
    for (const [name, secret] of Object.entries(SECRETS))
      if (request.url().includes(secret)) fail(`${where}: ${name} in a request address ${request.url().slice(0, 80)}`);
  });
  page.on("response", async (response) => {
    if (!response.url().startsWith(state.appBase)) return;
    const type = response.headers()["content-type"] ?? "";
    if (!/json|html|text|javascript/.test(type)) return;
    let body;
    try {
      body = await response.text();
    } catch {
      return; // a redirect or a body the page navigated away from
    }
    results.responsesScanned++;
    if (new URL(response.url()).pathname.startsWith("/api/")) results.apiResponsesScanned++;
    for (const [name, secret] of Object.entries(SECRETS))
      if (body.includes(secret)) fail(`${where}: ${name} in the answer of ${new URL(response.url()).pathname}`);
  });
}
/** The page's own HTML, address, cookies and storage: none may hold a secret. */
async function sweep(page, where) {
  const held = await page.evaluate(() => {
    const dump = (storage) => {
      try {
        return JSON.stringify(Object.fromEntries(Object.entries(storage)));
      } catch {
        return "";
      }
    };
    return [document.documentElement.outerHTML, location.href, document.cookie, dump(localStorage), dump(sessionStorage)];
  });
  for (const [name, secret] of Object.entries(SECRETS))
    for (const [index, text] of held.entries())
      if (text.includes(secret)) fail(`${where}: ${name} in the page's ${["HTML", "address", "cookies", "localStorage", "sessionStorage"][index]}`);
}
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const text = async (locator) => ((await locator.first().textContent({ timeout: 2000 }).catch(() => "")) ?? "").trim();
/** Waits until `read` returns something `ok` accepts; the last value either way. */
async function until(read, ok, timeout = 15000) {
  const deadline = Date.now() + timeout;
  let value = await read();
  while (!ok(value) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 150));
    value = await read();
  }
  return value;
}

/** A new visitor with the truewave link: the gate, then the lobby. */
async function arrive(page, where) {
  await page.goto(state.appBase + LINK, { waitUntil: "domcontentloaded" });
  await page.getByLabel("教室入場碼", { exact: true }).fill(state.gateCode);
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "進入教室" }).click();
  await page.getByRole("link", { name: "開始今天的練習" }).waitFor({ timeout: 20000 });
  const url = new URL(page.url());
  if (url.searchParams.has("from") || url.searchParams.has("watch")) fail(`${where}: the address still has the link's parameters (${url.search})`);
  const pending = page.getByText(PENDING, { exact: true });
  await pending.waitFor({ timeout: 8000 }).catch(() => fail(`${where}: the lobby does not say 「${PENDING}」`));
  // Where a member finds it: the lobby is long, so its place on the page is measured (CSS px from the top).
  const box = await pending.boundingBox().catch(() => null);
  const height = page.viewportSize().height;
  results[`${where}-pendingTop`] = box && Math.round(box.y);
  if (box && box.y + box.height > height) fail(`B3: ${where}: 「${PENDING}」 starts ${Math.round(box.y)}px down the lobby, below the first screen (${height}px)`);
}
/** The picker's date menu set to the lesson of `date` (YYYY-MM-DD), waiting for the picker of that day. */
async function chooseDay(page, date) {
  const menu = page.locator('select[aria-label="練習日期"]').first();
  const label = `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
  const options = await menu.locator("option").evaluateAll((nodes) => nodes.map((node) => ({ value: node.value, label: node.textContent })));
  const option = options.find((item) => item.label.startsWith(label));
  if (!option) throw new Error(`the date menu has no ${label} (${options.map((item) => item.label).join(", ")})`);
  await menu.selectOption(option.value);
  await until(() => menu.inputValue().catch(() => ""), (value) => value === option.value, 15000);
  await page.waitForTimeout(800);
  return option.value;
}
const pickerOf = (page, lessonId) =>
  page.evaluate(async (id) => (await (await fetch(`/api/morning?lesson=${encodeURIComponent(id)}`, { cache: "no-store" })).json()).picker, lessonId);
const title = (page) => text(page.locator(".td-picker-note-title"));
const chosen = (page) => page.$$eval(".td-picker-list .td-picker-row", (rows) => rows.map((row) => row.dataset.code));
const sameSet = (a, b) => a.length === b.length && a.every((code) => b.includes(code));
/**
 * desk-guest's rule on phones: the start button on the plan's first screen (one tap from the lobby to 09:00), wholly
 * above the bottom tabs (nav.td-dock) with nothing lying on it, and so is the guest's consent line, which pressing it
 * records (2026-12-06: the tabs used to cover the button, from 579px on 320×640). Every phone walk here is a guest.
 * The desk scrolls its plan (.td-plan) to the top when the plan opens, so the plan is put there again before measuring
 * (a day change or 看／改 may have moved the page since).
 */
async function startOnFirstScreen(page, where, height) {
  const placed = await page.evaluate(() => {
    const plan = document.querySelector(".td-plan");
    plan?.scrollIntoView({ block: "start", behavior: "instant" });
    return Boolean(plan);
  });
  if (!placed) fail(`${where}: no plan (.td-plan) on screen to measure`);
  await page.waitForTimeout(250);
  const seen = await page.evaluate(() => {
    const dock = document.querySelector("nav.td-dock");
    const shown = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { top: Math.round(r.top), bottom: Math.round(r.bottom), clear: Boolean(hit && (hit === el || el.contains(hit))) };
    };
    return {
      dockTop: dock ? Math.round(dock.getBoundingClientRect().top) : null,
      button: shown([...document.querySelectorAll("button")].find((el) => el.textContent.trim().startsWith("用這個計畫開始"))),
      terms: shown([...document.querySelectorAll(".td-guest-terms")].find((el) => el.textContent.includes("按下開始，表示你了解"))),
    };
  });
  const limit = seen.dockTop ?? height;
  results[`${where}-start`] = { bottom: seen.button?.bottom, dockTop: seen.dockTop, screen: height, termsTop: seen.terms?.top, termsBottom: seen.terms?.bottom };
  for (const [what, box] of [
    ["the start button", seen.button],
    ["the guest's consent line", seen.terms],
  ]) {
    if (!box) fail(`B1: ${where}: no ${what.slice(4)} on the plan`);
    else if (box.top < 0 || box.bottom > limit)
      fail(`B1: ${where}: ${what} (${box.top}–${box.bottom}px) is not wholly above ${seen.dockTop === null ? `the screen (${height}px)` : `the tab dock (from ${limit}px)`}`);
    else if (!box.clear) fail(`B1: ${where}: something lies on ${what}`);
  }
}
/** Is 「真波」 anywhere on the screen now (a visible leaf element)? */
const truewaveOnScreen = (page) =>
  page.evaluate(() => [...document.querySelectorAll("body *")].some((el) => {
    if (el.childElementCount !== 0 || !/真波/.test(el.textContent ?? "")) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight;
  }));
/** Top of the first element matching `selector`, in page px (null when absent). */
const topOf = (page, selector) =>
  page.evaluate((s) => {
    const el = document.querySelector(s);
    return el ? Math.round(el.getBoundingClientRect().top + scrollY) : null;
  }, selector);

const browser = await chromium.launch().catch(() => chromium.launch({ channel: "chrome" }));

// ── Desktop: steps 1, 2, 3, 5, 6 ────────────────────────────────────────────────────────────────────────────────────
if (mode === "day") {
  const where = "1366";
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const page = await context.newPage();
  guard(page, where);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  try {
    await arrive(page, where);
    await page.screenshot({ path: `${out}${where}-1-lobby-link.png`, fullPage: true });

    // 2. The guest is made on /morning; the import lands after the picker's first read (ruling R2), so the note may
    // change on screen: every title seen is kept to say how it looked.
    // Timing: msClickToPicker is the tap → the picker on screen (page load, guest sign-in, first picker read);
    // msPickerToTruewaveTitle is the picker on screen → its note naming the truewave list (0 when the first note seen
    // already names it, i.e. the import landed before the picker was drawn and nothing changed on screen).
    await page.getByRole("link", { name: "開始今天的練習" }).click();
    const tapped = Date.now();
    await page.locator(".td-picker").first().waitFor({ timeout: 20000 });
    const drawn = Date.now();
    results.msClickToPicker = drawn - tapped;
    const seen = [];
    await until(
      async () => {
        const value = await title(page);
        if (value && seen.at(-1) !== value) seen.push(value);
        return value;
      },
      (value) => value.startsWith(TRUEWAVE_TITLE),
      15000,
    );
    results.firstDayTitles = seen;
    results.msPickerToTruewaveTitle = seen.length === 1 && seen[0].startsWith(TRUEWAVE_TITLE) ? 0 : Date.now() - drawn;
    if (!seen.at(-1)?.startsWith(TRUEWAVE_TITLE)) fail(`${where}: the newest day's picker never showed the list (titles: ${seen.join(" → ")})`);
    if (seen.length > 1) note(`${where}: on /morning the picker note changed on screen: ${seen.join(" → ")} (${results.msPickerToTruewaveTitle} ms after the picker was drawn)`);
    await page.screenshot({ path: `${out}${where}-2-picker-newest.png`, fullPage: true });

    // 3. 10/21: the list counts from 10/22, so the usual default stays with the line saying when.
    await chooseDay(page, "2026-10-21");
    const line = page.locator(".td-picker-truewave-line");
    await line.first().waitFor({ timeout: 10000 }).catch(() => undefined);
    const lineText = await text(line);
    results.line1021 = lineText;
    if (!lineText.startsWith(LATER_LINE)) fail(`${where} 10/21: the line is 「${lineText}」, not 「${LATER_LINE}…」`);
    if (await page.locator(".td-picker-swap").count()) fail(`${where} 10/21: a swap button shows on a day the list does not count`);
    if ((await title(page)).startsWith(TRUEWAVE_TITLE)) fail(`${where} 10/21: the list is the default on the day it was received`);
    await page.screenshot({ path: `${out}${where}-3-picker-1021.png`, fullPage: true });

    // 2 (continued). 10/22: the list is the default, then the usual one.
    const lesson1022 = await chooseDay(page, "2026-10-22");
    const own = await until(() => title(page), (value) => value.startsWith(TRUEWAVE_TITLE), 10000);
    results.title1022 = own;
    if (!own.startsWith(TRUEWAVE_TITLE)) fail(`${where} 10/22: the note is 「${own}」`);
    const count = await text(page.locator(".td-picker-count"));
    const codes = await chosen(page);
    results.chosen1022 = { count, codes };
    if (count !== "已選 2 檔") fail(`${where} 10/22: 「${count}」, not 已選 2 檔`);
    if (!sameSet(codes, ["2330", "3037"])) fail(`${where} 10/22: chosen ${codes.join(",")}, not 2330,3037`);
    const server = await pickerOf(page, lesson1022);
    const usual = server?.alternative;
    if (server?.listKind !== "truewave" || usual?.kind !== "standard") fail(`${where} 10/22: the server's picker has listKind ${server?.listKind}, alternative ${usual?.kind}`);
    await page.screenshot({ path: `${out}${where}-4-picker-1022-truewave.png`, fullPage: true });

    await page.getByRole("button", { name: "改用平常預設" }).click();
    const back = await until(() => text(page.locator(".td-picker-count")), (value) => value === `已選 ${usual?.defaults.length} 檔`, 5000);
    results.standard1022 = { count: back, title: await title(page), expected: usual?.defaults.length, expectedTitle: usual?.note.title };
    if (back !== `已選 ${usual?.defaults.length} 檔`) fail(`${where} 10/22 改用平常預設: 「${back}」, the usual default has ${usual?.defaults.length}`);
    if ((await title(page)) !== usual?.note.title) fail(`${where} 10/22 改用平常預設: the note is 「${await title(page)}」, not 「${usual?.note.title}」`);
    if (!sameSet(await chosen(page), usual?.defaults ?? [])) fail(`${where} 10/22 改用平常預設: the chosen stocks are not the usual default`);
    if (!(await page.getByRole("button", { name: "改用我的真波清單" }).isVisible())) fail(`${where} 10/22: no 改用我的真波清單 after the swap`);
    await page.screenshot({ path: `${out}${where}-5-picker-1022-usual.png`, fullPage: true });

    await page.getByRole("button", { name: "用這個計畫開始" }).click();
    const run = await until(
      () => page.evaluate(async (id) => (await (await fetch(`/api/morning?lesson=${encodeURIComponent(id)}`, { cache: "no-store" })).json()).state, lesson1022).catch(() => null),
      (value) => Boolean(value && value.cursor >= 1),
      20000,
    );
    results.run = run ? { lessonId: run.lessonId, cursor: run.cursor, codes: run.codes?.length } : null;
    if (!(run && run.cursor >= 1)) fail(`${where}: the run did not start (cursor ${run?.cursor})`);
    else if (!sameSet(run.codes ?? [], usual?.defaults ?? [])) fail(`${where}: the run holds ${run.codes?.length} stocks, not the usual ${usual?.defaults.length}`);
    await page.locator('main canvas[role="img"]').first().waitFor({ timeout: 10000 }).catch(() => fail(`${where}: no chart after the start`));
    await page.screenshot({ path: `${out}${where}-6-run.png` });

    // After the import: the lobby's notice and card.
    await page.goto(state.appBase + "/", { waitUntil: "domcontentloaded" });
    const notice = page.getByRole("complementary", { name: "真波清單提示" });
    await notice.waitFor({ timeout: 10000 }).catch(() => undefined);
    const noticeText = await text(notice.locator("a"));
    results.notice = noticeText;
    if (noticeText !== NOTICE) fail(`${where}: the lobby notice is 「${noticeText}」`);
    const noticeBox = await notice.boundingBox().catch(() => null);
    results[`${where}-lobbyNotice`] = { top: noticeBox && Math.round(noticeBox.y) };
    if (noticeBox && noticeBox.y + noticeBox.height > 900) fail(`B3: ${where}: after the import the lobby's truewave notice starts ${Math.round(noticeBox.y)}px down, below the first screen (900px)`);
    const card = await text(page.getByRole("complementary", { name: "真波股研觀察清單" }));
    results.lobbyCard = card;
    if (!card.includes("真波股研觀察清單 2 檔")) fail(`${where}: the lobby card says 「${card}」`);
    if (await page.getByText(PENDING).count()) fail(`${where}: the 「not saved yet」 line stays after the import`);
    await page.screenshot({ path: `${out}${where}-7-lobby-after.png`, fullPage: true });

    // The guest's /truewave: the link's two stocks, no key box.
    await page.goto(state.appBase + "/truewave", { waitUntil: "domcontentloaded" });
    await page.locator("li.academy-card").first().waitFor({ timeout: 15000 });
    const guestCards = await page.locator("li.academy-card").allTextContents();
    results.guestPage = guestCards.map((card) => card.replace(/\s+/g, " ").slice(0, 40));
    if (guestCards.length !== 2) fail(`${where}: the guest's /truewave lists ${guestCards.length} stocks, not 2`);
    if (!guestCards.every((card) => card.includes("10/22 起可練"))) fail(`${where}: the guest's stocks do not all say 10/22 起可練`);
    if (!(await page.getByText("註冊學員帳號後才能設定金鑰").isVisible())) fail(`${where}: the guest's /truewave does not say a key needs an account`);
    const signUp = page.getByRole("link", { name: "註冊學員帳號", exact: true });
    const signUpHref = await signUp.getAttribute("href", { timeout: 2000 }).catch(() => null);
    results.guestPageSignUp = signUpHref;
    if (signUpHref !== "/login?mode=up&next=/truewave") fail(`B6: ${where}: the guest's /truewave sign-up link is ${signUpHref}`);
    if (!(await page.getByText(KEY_WHERE, { exact: true }).isVisible())) fail(`B7: ${where}: the guest's /truewave does not say where 真波 shows the key`);
    const guestKeyTop = await topOf(page, 'section[aria-label="真波金鑰"]');
    const guestListTop = await topOf(page, "li.academy-card");
    results.guestPageOrder = { keyBlock: guestKeyTop, firstCard: guestListTop };
    if (!(guestKeyTop !== null && guestListTop !== null && guestKeyTop < guestListTop)) fail(`B7: ${where}: the guest's key block (${guestKeyTop}px) is not above the list (${guestListTop}px)`);
    // B4: every stock the site has is 上市; the link brings no market of its own.
    if (guestCards.some((card) => card.includes("市場不明"))) fail(`B4: ${where}: a link stock the site has says 市場不明`);
    if (!guestCards.every((card) => card.includes("上市"))) fail(`B4: ${where}: the guest's link stocks do not all say 上市`);
    await sweep(page, `${where} guest /truewave`);
    await page.screenshot({ path: `${out}${where}-8-truewave-guest.png`, fullPage: true });

    // 5. Sign up (test values made here, never printed) through the guest page's own 註冊學員帳號 link (B6).
    const email = `qa-truewave-${randomBytes(4).toString("hex")}@example.invalid`;
    if (signUpHref) await signUp.click();
    else await page.goto(state.appBase + "/login?mode=up&next=%2Ftruewave", { waitUntil: "domcontentloaded" });
    await page.waitForURL((url) => url.pathname === "/login", { timeout: 15000 });
    await page.locator("#learner-name").fill("真波驗收");
    await page.locator("#learner-email").fill(email);
    await page.locator("#learner-password").fill(randomBytes(18).toString("base64url"));
    await page.getByRole("button", { name: "建立帳號，繼續下一步" }).click();
    await page.getByRole("checkbox").check({ timeout: 20000 });
    await page.getByRole("button", { name: "儲存資料，進入教室" }).click();
    await page.waitForURL((url) => url.pathname === "/truewave", { timeout: 20000 });
    await page.locator("li.academy-card").first().waitFor({ timeout: 15000 }).catch(() => undefined);
    const moved = await page.locator("li.academy-card").count();
    results.afterSignUp = moved;
    if (moved !== 2) fail(`${where}: after sign-up /truewave lists ${moved} stocks, not the guest's 2`);
    const keyBox = page.locator("#truewave-key");
    if (!(await keyBox.isVisible())) throw new Error("no key box for the new account");
    if ((await keyBox.getAttribute("type")) !== "password" || (await keyBox.getAttribute("autocomplete")) !== "off")
      fail(`${where}: the key box is type=${await keyBox.getAttribute("type")} autocomplete=${await keyBox.getAttribute("autocomplete")}`);
    // B7: an account without a key finds the box above its list, and is told where 真波 shows the key.
    const accountKeyTop = await topOf(page, 'section[aria-label="真波金鑰"]');
    const accountListTop = await topOf(page, "li.academy-card");
    results.accountPageOrder = { keyBox: accountKeyTop, firstCard: accountListTop, screen: 900 };
    if (!(accountKeyTop !== null && accountListTop !== null && accountKeyTop < accountListTop)) fail(`B7: ${where}: the account's key box (${accountKeyTop}px) is not above the list (${accountListTop}px)`);
    if (accountKeyTop !== null && accountKeyTop > 900) fail(`B7: ${where}: the account's key box starts ${accountKeyTop}px down, below the first screen`);
    if (!(await page.locator('section[aria-label="真波金鑰"]').getByText(KEY_WHERE, { exact: true }).isVisible())) fail(`B7: ${where}: the key box does not say where 真波 shows the key`);
    await page.screenshot({ path: `${out}${where}-9-truewave-account.png`, fullPage: true });

    const save = page.getByRole("button", { name: "儲存並測試" });
    const alert = page.locator('section[aria-label="真波金鑰"] [role="alert"]');
    // A malformed key is refused here and never sent to truewave.
    const callsBefore = (await truewaveCalls()).length;
    callsBeforeKey = callsBefore - callsAtStart;
    await keyBox.fill("not-a-truewave-key");
    await save.click();
    await alert.filter({ hasText: FORMAT }).waitFor({ timeout: 10000 }).catch(async () => fail(`${where}: a malformed key shows 「${await text(alert)}」`));
    if ((await truewaveCalls()).length !== callsBefore) fail(`${where}: a malformed key reached truewave`);

    await keyBox.fill(STOPPED_KEY);
    await save.click();
    await alert.filter({ hasText: STOPPED }).waitFor({ timeout: 15000 }).catch(async () => fail(`${where}: wl_+b×32 shows 「${await text(alert)}」`));
    if ((await keyBox.inputValue()) !== "") fail(`${where}: the key box keeps the key after 儲存並測試`);
    if (await page.locator('section[aria-label="真波金鑰"]').getByRole("button", { name: "移除金鑰" }).count())
      fail(`${where}: a refused key was stored (移除金鑰 shows)`);
    await sweep(page, `${where} stopped key`);
    await page.screenshot({ path: `${out}${where}-10-key-stopped.png`, fullPage: true });

    await keyBox.fill(GOOD_KEY);
    await save.click();
    await page.getByText("已儲存，同步了 4 檔").waitFor({ timeout: 15000 }).catch(async () => fail(`${where}: wl_+a×32 shows 「${await text(alert)}」`));
    await until(() => page.locator("li.academy-card").count(), (value) => value === 4, 10000);
    const cards = {};
    for (const card of await page.locator("li.academy-card").all()) {
      const content = ((await card.textContent()) ?? "").replace(/\s+/g, " ");
      cards[content.trim().split(" ")[0]] = content;
    }
    results.keyedCards = Object.fromEntries(Object.entries(cards).map(([code, content]) => [code, content.slice(0, 60)]));
    if (Object.keys(cards).length !== 4) fail(`${where}: the keyed list has ${Object.keys(cards).length} stocks, not 4`);
    for (const code of ["6488", "00878"]) if (!cards[code]?.includes(NO_DATA)) fail(`${where}: ${code} does not say ${NO_DATA}`);
    for (const code of ["2330", "3037"]) if (!cards[code]?.includes("10/22 起可練")) fail(`${where}: ${code} does not say 10/22 起可練`);
    if (!Object.values(cards).some((content) => content.includes("不知道"))) fail(`${where}: no 「不知道」 for truewave's nulls`);
    if (!cards["3037"]?.includes("連 2 根漲停")) fail(`${where}: 3037 does not say 連 2 根漲停`);
    if (!cards["00878"]?.includes("51,234.56 張")) fail(`${where}: 00878's lots are not 51,234.56 張`);
    if (!cards["6488"]?.includes("上櫃")) fail(`${where}: 6488 is not marked 上櫃`);
    // truewave's nulls are 「不知道」 (or 「—」 for a missing number), never 「否」: 6488 has `tradable: null`, 2330 has
    // `latest: null` (fake-truewave.mjs). Each card's rows are read as label → value.
    const rowsByCode = await page.evaluate(() =>
      Object.fromEntries(
        [...document.querySelectorAll("li.academy-card")].map((card) => [
          (card.textContent ?? "").trim().split(/\s+/)[0],
          Object.fromEntries(
            [...card.querySelectorAll("dl > div")].map((row) => [row.querySelector("dt")?.textContent?.trim(), row.querySelector("dd")?.textContent?.trim()]),
          ),
        ]),
      ),
    );
    const rows6488 = rowsByCode["6488"] ?? {};
    const rows2330 = rowsByCode["2330"] ?? {};
    results.nullRows = { "6488": rows6488, "2330": rows2330 };
    for (const label of ["可當沖", "處置中", "即將處置", "有個股期貨"])
      if (rows6488[label] !== "不知道") fail(`${where}: 6488 (tradable null) shows 「${rows6488[label]}」 for ${label}, not 不知道`);
    for (const label of ["收盤", "漲跌幅", "張數"])
      if (rows2330[label] !== "—") fail(`${where}: 2330 (latest null) shows 「${rows2330[label]}」 for ${label}, not —`);
    if (rows2330["漲停"] !== "不知道") fail(`${where}: 2330 (latest null) shows 「${rows2330["漲停"]}」 for 漲停, not 不知道`);
    if (!String(rows2330["加入後漲跌"] ?? "").startsWith("—")) fail(`${where}: 2330 (sinceAddedPctRaw null) shows 「${rows2330["加入後漲跌"]}」 for 加入後漲跌`);
    const fromNulls = [
      ...["可當沖", "處置中", "即將處置", "有個股期貨"].map((label) => rows6488[label]),
      ...["收盤", "漲跌幅", "張數", "漲停", "加入後漲跌"].map((label) => rows2330[label]),
    ];
    if (fromNulls.some((value) => value === "否")) fail(`${where}: a null from truewave shows as 否`);
    const status = await text(page.locator('section[aria-label="真波金鑰"] p[role="status"]'));
    results.keyStatus = status;
    if (status !== "已設定，上次同步 10/21 20:00") fail(`${where}: the key status is 「${status}」`);
    const source = await text(page.getByRole("region", { name: "清單來源" }));
    results.source = source;
    if (!source.startsWith("資料來源：真波股研（10/21 收盤後）")) fail(`${where}: the header is 「${source}」`);
    if (/收到 \d+ 檔/.test(source)) fail(`B5: ${where}: over the keyed list of 4 the header still says the link's 「${source}」`);
    if (Object.values(cards).some((content) => content.includes("市場不明"))) fail(`${where}: a keyed stock says 市場不明`);
    // The box stayed where it was when the page opened (above the list), with its 「已儲存」 line.
    const keyedKeyTop = await topOf(page, 'section[aria-label="真波金鑰"]');
    const keyedListTop = await topOf(page, "li.academy-card");
    results.keyedPageOrder = { keyBox: keyedKeyTop, firstCard: keyedListTop };
    if (!(keyedKeyTop !== null && keyedListTop !== null && keyedKeyTop < keyedListTop)) note(`${where}: after saving, the key box moved under the list`);
    if ((await keyBox.inputValue()) !== "") fail(`${where}: the key box keeps the good key`);
    await sweep(page, `${where} keyed /truewave`);
    await page.screenshot({ path: `${out}${where}-11-key-ok.png`, fullPage: true });

    // The keyed list on phone widths, and the account's lobby.
    for (const [width, height] of [[390, 844], [320, 640]]) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(500);
      const sideways = await overflow(page);
      if (sideways > 0) fail(`${width}: the keyed /truewave scrolls sideways by ${sideways}px`);
      await page.screenshot({ path: `${out}${width}-12-truewave-keyed.png`, fullPage: true });
    }
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto(state.appBase + "/", { waitUntil: "domcontentloaded" });
    await page.getByRole("complementary", { name: "真波股研觀察清單" }).waitFor({ timeout: 10000 }).catch(() => fail(`${where}: the account's lobby has no truewave card`));
    results.accountLobbyCard = await text(page.getByRole("complementary", { name: "真波股研觀察清單" }));
    // The guest's notice was saved for the guest: the new account (another id) does not get it (A10).
    results.accountLobbyGuestNotice = await page.getByRole("complementary", { name: "真波清單提示" }).count();
    await sweep(page, `${where} account lobby`);
    await page.screenshot({ path: `${out}${where}-13-lobby-account.png`, fullPage: true });

    // The account's picker on 10/27 (its guest run of 10/22 moved with it and is still open): the four keyed stocks,
    // the two with data chosen, the other two counted as 本站沒有行情.
    const lessons = await page.evaluate(async () => (await (await fetch("/api/morning", { cache: "no-store" })).json()).lessons ?? []);
    const lesson1027 = lessons.find((lesson) => lesson.date === "2026-10-27")?.lessonId;
    await page.goto(state.appBase + `/morning?lesson=${lesson1027}`, { waitUntil: "domcontentloaded" });
    await page.locator(".td-picker").first().waitFor({ timeout: 20000 }).catch(() => undefined);
    const keyedTitle = await until(() => title(page), (value) => value.startsWith(TRUEWAVE_TITLE), 10000);
    const detail = await text(page.locator(".td-picker-note-detail"));
    results.keyedPicker = { title: keyedTitle, detail, chosen: await chosen(page) };
    if (keyedTitle !== "預設：你的真波觀察清單（10/21 收到，2 檔）") fail(`${where}: the account's 10/27 picker reads 「${keyedTitle}」`);
    if (detail !== "清單 4 檔：2 檔本站沒有行情") fail(`${where}: the account's 10/27 picker detail is 「${detail}」`);
    if (!sameSet(await chosen(page), ["2330", "3037"])) fail(`${where}: the account's 10/27 picker chose ${(await chosen(page)).join(",")}`);
    await sweep(page, `${where} account picker`);
    await page.screenshot({ path: `${out}${where}-14-picker-account.png`, fullPage: true });

    // R14 on screen: a link (1 code) tapped by a member whose key was just checked (the pinned clock makes every check
    // 「just now」) keeps the 4-stock key list, says 「已從真波同步 4 檔」 and calls nobody.
    const callsBeforeLink = (await truewaveCalls()).length;
    await page.goto(state.appBase + "/?from=truewave&watch=2330", { waitUntil: "domcontentloaded" });
    const gateField = page.getByLabel("教室入場碼", { exact: true });
    if (await gateField.isVisible({ timeout: 3000 }).catch(() => false)) {
      await gateField.fill(state.gateCode);
      await page.getByRole("checkbox").check();
      await page.getByRole("button", { name: "進入教室" }).click();
    }
    const keyedNotice = page.getByRole("complementary", { name: "真波清單提示" });
    await keyedNotice.waitFor({ timeout: 15000 }).catch(() => undefined);
    const keyedNoticeText = await text(keyedNotice.locator("a"));
    const keyedAfter = await page.evaluate(async () => (await (await fetch("/api/truewave", { cache: "no-store" })).json()));
    results.keyedLink = { notice: keyedNoticeText, source: keyedAfter.source, items: keyedAfter.items?.length, calls: (await truewaveCalls()).length - callsBeforeLink };
    if (keyedNoticeText !== "已從真波同步 4 檔") fail(`${where}: a link over a fresh key list says 「${keyedNoticeText}」, not 已從真波同步 4 檔`);
    if (keyedAfter.source !== "key" || keyedAfter.items?.length !== 4) fail(`${where}: a link changed the key list (source ${keyedAfter.source}, ${keyedAfter.items?.length} stocks)`);
    if (results.keyedLink.calls !== 0) fail(`${where}: a link over a fresh key list called truewave ${results.keyedLink.calls} times`);
    const keyedLinkBox = await keyedNotice.boundingBox().catch(() => null);
    if (!keyedLinkBox || keyedLinkBox.y + keyedLinkBox.height > 900) fail(`B3: ${where}: the keyed member's notice is not on the lobby's first screen (${keyedLinkBox && Math.round(keyedLinkBox.y)}px)`);
    await sweep(page, `${where} keyed link`);
    await page.screenshot({ path: `${out}${where}-15-lobby-keyed-link.png` });
  } catch (error) {
    fail(`${where}: flow stopped: ${error.message.split("\n")[0]}`);
    await page.screenshot({ path: `${out}${where}-error.png`, fullPage: true }).catch(() => {});
  }
  if (errors.length) fail(`${where}: page errors: ${errors.slice(0, 3).join(" | ")}`);
  await context.close();
}

// ── Phones: steps 1, 3 and 4 ────────────────────────────────────────────────────────────────────────────────────────
const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
// 375×667 is the iPhone SE 2/3 and iPhone 8: the smallest iPhones members still carry.
const PHONES = [
  { name: "390", width: 390, height: 844, iphone: true },
  { name: "375", width: 375, height: 667, iphone: true },
  { name: "320", width: 320, height: 640, iphone: false },
];
const phoneContext = (viewport) =>
  browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    ...(viewport.iphone ? { userAgent: IPHONE_UA } : {}),
  });
for (const viewport of mode === "day" ? PHONES : []) {
  const where = viewport.name;
  const context = await phoneContext(viewport);
  const page = await context.newPage();
  guard(page, where);
  try {
    await arrive(page, where);
    if ((await overflow(page)) > 0) fail(`${where}: the lobby scrolls sideways`);
    await page.screenshot({ path: `${out}${where}-1-lobby-first-screen.png` });

    await page.getByRole("link", { name: "開始今天的練習" }).click();
    const toggle = page.locator(".td-picker-toggle");
    await toggle.first().waitFor({ timeout: 20000 });
    const folded = await until(() => text(toggle), (value) => value.includes("・真波"), 15000);
    results[`${where}-newest`] = folded;
    if (!folded.includes("・真波")) fail(`${where}: the folded row reads 「${folded}」, no ・真波`);
    // B1: folded, the swap waits behind 看／改, so the row of the day and the stocks is all there is above the plan.
    const swap = page.getByRole("button", { name: "改用平常預設" });
    if (await swap.isVisible()) fail(`B1: ${where}: 改用平常預設 shows on the folded picker (it belongs behind 看／改)`);
    await startOnFirstScreen(page, `${where}-due`, viewport.height);
    if ((await overflow(page)) > 0) fail(`${where}: the plan scrolls sideways by ${await overflow(page)}px`);
    await page.screenshot({ path: `${out}${where}-2-picker-folded.png` });
    // Behind 看／改: the note, then the swap (44px at least).
    await toggle.first().click();
    await swap.waitFor({ timeout: 5000 }).catch(() => fail(`${where}: no 改用平常預設 behind 看／改`));
    const swapBox = await swap.boundingBox().catch(() => null);
    results[`${where}-swapHeight`] = swapBox && Math.round(swapBox.height);
    if (swapBox && swapBox.height < 44) fail(`${where}: 改用平常預設 is ${Math.round(swapBox.height)}px tall, under 44px`);
    if ((await overflow(page)) > 0) fail(`${where} 看／改: the plan scrolls sideways`);
    await swap.scrollIntoViewIfNeeded().catch(() => undefined);
    await page.screenshot({ path: `${out}${where}-2b-picker-open.png` });
    await toggle.first().click();

    // 10/21 on a phone: the usual default; folded, one short line says when the list starts (B2).
    await chooseDay(page, "2026-10-21");
    const plain = await text(toggle);
    if (plain.includes("・真波")) fail(`${where} 10/21: the folded row says ・真波 on the day the list does not count`);
    const short = page.locator(".td-picker-truewave-short").first();
    const shortShown = await short.isVisible().catch(() => false);
    const shortText = await text(short);
    const shortBox = await short.boundingBox().catch(() => null);
    results[`${where}-1021-short`] = { shown: shortShown, text: shortText, height: shortBox && Math.round(shortBox.height) };
    if (!shortShown || shortText !== LATER_SHORT) fail(`B2: ${where} 10/21: folded, the row reads 「${plain}」 and the short line is 「${shortText}」, not 「${LATER_SHORT}」`);
    else if (shortBox && shortBox.height > 24) note(`${where} 10/21: the short line wraps (${Math.round(shortBox.height)}px)`);
    await startOnFirstScreen(page, `${where}-notDue`, viewport.height);
    if ((await overflow(page)) > 0) fail(`${where} 10/21: the plan scrolls sideways`);
    await page.screenshot({ path: `${out}${where}-3-picker-1021-folded.png` });
    await toggle.first().click();
    const lineBox = page.locator(".td-picker-truewave-line").first();
    const line = await text(lineBox);
    if (!line.startsWith(LATER_LINE)) fail(`${where} 10/21 看／改: the line is 「${line}」`);
    if (await short.isVisible().catch(() => false)) fail(`${where} 10/21 看／改: the short line stays beside the full one`);
    if ((await overflow(page)) > 0) fail(`${where} 10/21 看／改: scrolls sideways`);
    await lineBox.scrollIntoViewIfNeeded().catch(() => undefined);
    await page.screenshot({ path: `${out}${where}-4-picker-1021-open.png` });

    await chooseDay(page, "2026-10-22");
    const again = await until(() => text(toggle), (value) => value.includes("・真波"), 10000);
    if (!again.includes("・真波")) fail(`${where} 10/22: the folded row reads 「${again}」`);
    if ((await toggle.first().getAttribute("aria-expanded")) !== "true") await toggle.first().click();
    if ((await overflow(page)) > 0) fail(`${where} 10/22 看／改: scrolls sideways`);
    await page.locator(".td-picker-note").first().scrollIntoViewIfNeeded().catch(() => undefined);
    await page.screenshot({ path: `${out}${where}-5-picker-1022-open.png` });

    // The guest's /truewave on a phone: the sign-up block comes first.
    await page.goto(state.appBase + "/truewave", { waitUntil: "domcontentloaded" });
    await page.locator("li.academy-card").first().waitFor({ timeout: 15000 });
    if ((await overflow(page)) > 0) fail(`${where}: the guest's /truewave scrolls sideways`);
    const phoneKeyTop = await topOf(page, 'section[aria-label="真波金鑰"]');
    results[`${where}-guestKeyBlockTop`] = phoneKeyTop;
    if (phoneKeyTop === null || phoneKeyTop > viewport.height) fail(`B7: ${where}: the guest's key block starts ${phoneKeyTop}px down, below the first screen`);
    await sweep(page, `${where} guest /truewave`);
    await page.screenshot({ path: `${out}${where}-6-truewave-guest.png` });

    // Back in the lobby after the import: the notice, where it sits and how big its 關閉 is.
    await page.goto(state.appBase + "/", { waitUntil: "domcontentloaded" });
    const notice = page.getByRole("complementary", { name: "真波清單提示" });
    await notice.waitFor({ timeout: 10000 }).catch(() => fail(`${where}: no truewave notice in the lobby after the import`));
    const noticeText = await text(notice.locator("a"));
    if (noticeText !== NOTICE) fail(`${where}: the lobby notice is 「${noticeText}」`);
    const noticeBox = await notice.boundingBox().catch(() => null);
    const close = await notice.getByRole("button", { name: "關閉" }).boundingBox().catch(() => null);
    results[`${where}-lobbyNotice`] = { top: noticeBox && Math.round(noticeBox.y), bottom: noticeBox && Math.round(noticeBox.y + noticeBox.height), closeHeight: close && Math.round(close.height) };
    if (!noticeBox || noticeBox.y + noticeBox.height > viewport.height) fail(`B3: ${where}: after the import the lobby's truewave notice ends ${noticeBox && Math.round(noticeBox.y + noticeBox.height)}px down, below the first screen (${viewport.height}px)`);
    if (close && close.height < 44) fail(`${where}: the notice's 關閉 is ${Math.round(close.height)}px tall (phones want 44px)`);
    if ((await overflow(page)) > 0) fail(`${where}: the lobby scrolls sideways after the import`);
    await page.screenshot({ path: `${out}${where}-7-lobby-notice.png` });
  } catch (error) {
    fail(`${where}: flow stopped: ${error.message.split("\n")[0]}`);
    await page.screenshot({ path: `${out}${where}-error.png`, fullPage: true }).catch(() => {});
  }
  await context.close();
}

// ── A plain student (no link): nothing of 真波 anywhere, the start button above the tabs ─────────────────────────
for (const viewport of mode === "day" ? PHONES.filter((phone) => phone.name !== "390") : []) {
  const where = `plain-${viewport.name}`;
  const context = await phoneContext(viewport);
  const page = await context.newPage();
  guard(page, where);
  try {
    await page.goto(state.appBase + "/", { waitUntil: "domcontentloaded" });
    await page.getByLabel("教室入場碼", { exact: true }).fill(state.gateCode);
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "進入教室" }).click();
    await page.getByRole("link", { name: "開始今天的練習" }).waitFor({ timeout: 20000 });
    await page.waitForTimeout(1500);
    const lobbyText = await page.locator("body").innerText();
    if (lobbyText.includes("真波")) fail(`${where}: a plain student's lobby mentions 真波`);
    await page.getByRole("link", { name: "開始今天的練習" }).click();
    await page.locator(".td-picker-toggle").first().waitFor({ timeout: 20000 });
    await page.waitForTimeout(1500);
    const planText = await page.locator("body").innerText();
    if (planText.includes("真波")) fail(`${where}: a plain student's plan mentions 真波`);
    await startOnFirstScreen(page, where, viewport.height);
    await page.screenshot({ path: `${out}${where}-plan.png` });
  } catch (error) {
    fail(`${where}: flow stopped: ${error.message.split("\n")[0]}`);
    await page.screenshot({ path: `${out}${where}-error.png`, fullPage: true }).catch(() => {});
  }
  await context.close();
}

// ── Evening: the link tapped at 20:00 on the newest lesson day (server pinned to 2026-10-27T20:00+08:00) ───────────
const EVENING_SHORT = "你的真波清單 10/28（三）起才會用";
const EVENING_LINE = "你的真波清單從 10/28（三）的教材起才會用（預計收盤後約 17:30 上架）";
const EVENING_NOTICE = "已收到真波觀察清單 2 檔（略過 1 檔：本站沒有行情）。預計 10/28（三）收盤後約 17:30 教材上架，開局就會預設用這份清單。";
for (const viewport of mode === "evening" ? [...PHONES, { name: "1366", width: 1366, height: 900, desktop: true }] : []) {
  const where = `evening-${viewport.name}`;
  const context = viewport.desktop
    ? await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } })
    : await phoneContext(viewport);
  const page = await context.newPage();
  guard(page, where);
  try {
    await arrive(page, where);
    await page.screenshot({ path: `${out}${where}-1-lobby.png` });
    await page.getByRole("link", { name: "開始今天的練習" }).click();
    await page.locator(".td-picker").first().waitFor({ timeout: 20000 });
    const date = await page.locator('select[aria-label="練習日期"]').first().evaluate((menu) => menu.selectedOptions[0]?.textContent ?? "");
    results[`${where}-date`] = date;
    if (!date.startsWith("10/27")) fail(`${where}: the plan opened on 「${date}」, not the newest day 10/27`);
    if (viewport.desktop) {
      const line = await until(() => text(page.locator(".td-picker-truewave-line")), (value) => value === EVENING_LINE, 15000);
      results[`${where}-line`] = line;
      if (line !== EVENING_LINE) fail(`${where}: the plan's line is 「${line}」, not 「${EVENING_LINE}」`);
    } else {
      // B2: folded, the member sees right away why the 20 usual stocks are there.
      const short = await until(() => text(page.locator(".td-picker-truewave-short")), (value) => value === EVENING_SHORT, 15000);
      const box = await page.locator(".td-picker-truewave-short").first().boundingBox().catch(() => null);
      results[`${where}-short`] = { text: short, top: box && Math.round(box.y), height: box && Math.round(box.height) };
      if (short !== EVENING_SHORT) fail(`B2: ${where}: folded, the plan's short line is 「${short}」, not 「${EVENING_SHORT}」`);
      if (!box || box.y + box.height > viewport.height) fail(`B2: ${where}: the short line is not on the plan's first screen`);
      await startOnFirstScreen(page, where, viewport.height);
    }
    results[`${where}-truewaveOnScreen`] = await truewaveOnScreen(page);
    if (!results[`${where}-truewaveOnScreen`]) fail(`B2: ${where}: no 真波 on the plan's first screen`);
    await page.screenshot({ path: `${out}${where}-2-plan.png` });
    if (!viewport.desktop) {
      await page.locator(".td-picker-toggle").first().click();
      const line = page.locator(".td-picker-truewave-line").first();
      if ((await text(line)) !== EVENING_LINE) fail(`${where} 看／改: the line is 「${await text(line)}」`);
      await line.scrollIntoViewIfNeeded().catch(() => undefined);
      await page.screenshot({ path: `${out}${where}-3-plan-open.png` });
    }
    await page.goto(state.appBase + "/", { waitUntil: "domcontentloaded" });
    const notice = page.getByRole("complementary", { name: "真波清單提示" });
    await notice.waitFor({ timeout: 10000 }).catch(() => fail(`${where}: no truewave notice in the lobby`));
    const noticeText = await text(notice.locator("a"));
    const noticeBox = await notice.boundingBox().catch(() => null);
    results[`${where}-notice`] = { text: noticeText, bottom: noticeBox && Math.round(noticeBox.y + noticeBox.height) };
    if (noticeText !== EVENING_NOTICE) fail(`${where}: the lobby notice is 「${noticeText}」`);
    if (!noticeBox || noticeBox.y + noticeBox.height > viewport.height) fail(`B3: ${where}: the lobby notice is not on the first screen`);
    if ((await overflow(page)) > 0) fail(`${where}: the lobby scrolls sideways`);
    await page.screenshot({ path: `${out}${where}-4-lobby-notice.png` });
  } catch (error) {
    fail(`${where}: flow stopped: ${error.message.split("\n")[0]}`);
    await page.screenshot({ path: `${out}${where}-error.png`, fullPage: true }).catch(() => {});
  }
  await context.close();
}
await browser.close();

const all = (await truewaveCalls()).slice(callsAtStart);
results.truewaveCalls = { atStart: callsAtStart, thisRun: all.map((line) => line.replace(/^\S+ /, "")) };
// Only the list endpoint counts; a stray probe of another path on the port (seen once: GET /api/health) is noted.
const calls = all.filter((line) => line.includes(" /api/ext/watchlist "));
if (calls.length !== all.length) note(`the fake truewave port also got: ${all.filter((line) => !calls.includes(line)).map((line) => line.replace(/^\S+ /, "")).join(" | ")}`);
if (mode === "evening") {
  // Nobody pastes a key in the evening walk: links, guests and lobby syncs never call truewave.
  if (calls.length) fail(`truewave got ${calls.length} calls in the evening walk, where nobody has a key`);
} else {
  // truewave saw, during this run only: no call before a key was pasted, one 401 for the stopped key, at least one 200
  // for the good key, nothing else.
  if (callsBeforeKey !== 0) fail(`truewave got ${callsBeforeKey} calls before any key was pasted (link import, guest and lobby syncs must not call it)`);
  const stoppedCalls = calls.filter((line) => line.includes("stopped-key -> 401")).length;
  if (stoppedCalls !== 1) fail(`truewave got the stopped key ${stoppedCalls} times in this run, not once`);
  if (!calls.some((line) => line.includes("good-key -> 200"))) fail("truewave never got the good key");
  if (calls.some((line) => /other-key|no-key/.test(line))) fail(`truewave got a call without a well-formed key: ${calls.filter((line) => /other-key|no-key/.test(line)).join(" | ")}`);
}

// 6 (files). The runtime (database, logs) never holds the key in clear or truewave's user.
const needles = Object.entries(SECRETS).map(([name, secret]) => [name, Buffer.from(secret)]);
let scanned = 0;
let unreadable = 0;
const walk = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walk(path);
    else if (entry.isFile() && statSync(path).size < 256 * 1024 * 1024) {
      let bytes;
      try {
        bytes = readFileSync(path);
      } catch {
        unreadable++;
        continue;
      }
      scanned++;
      for (const [name, needle] of needles) if (bytes.includes(needle)) fail(`runtime file ${path.slice(state.runtime.length)} holds ${name}`);
    }
  }
};
walk(state.runtime);
results.runtimeFiles = { scanned, unreadable };

writeFileSync(`${out}truewave.json`, JSON.stringify({ failures, notes, results }, null, 1));
for (const line of notes) console.log("note:", line);
console.log(`scanned ${results.responsesScanned} responses (${results.apiResponsesScanned} API), ${scanned} runtime files`);
if (failures.length) {
  console.log("FAILURES:\n" + failures.join("\n"));
  process.exit(1);
}
console.log("truewave: all checks passed");
