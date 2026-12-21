// The plan's start button above the bottom tabs (2026-12-06, 「用這個計畫開始」 under nav.td-dock on phones): on the
// plan's first screen, without scrolling, 「用這個計畫開始」 is wholly above the tab dock and nothing lies on it; for a
// guest the consent sentence (GUEST_TERMS_TEXT, recorded when the button is pressed) is wholly in view too. Every
// combination of:
//   sizes  320×640, 375×667, 390×844, and what phones really show in a browser: 375×548 (iPhone SE in Safari or
//          LINE), 390×664 (iPhone 12–15 in Safari) and 750×342 (a phone held sideways in Safari);
//   modes  標準 and 大字;
//   people a plain student (a new account), a guest, a class day (the teacher's 主角股 set, as a guest and as a
//          student), and a 真波 list (a guest and a member, each on a day it counts, 10/22, and one it does not yet,
//          10/21: the folded picker adds 「你的真波清單 10/22（四）起才會用」).
// A screen too short for the whole bar between the first template and the tabs (大字 sideways, a class day sideways):
// the bar goes no higher than the first template, so part of the button may stay under the tabs. Such a case is
// reported as 「short」 with how much of the button shows; it fails only when less shows than on the live build
// (--baseline <label of a run on the live build>), or when nothing shows at all without a baseline to compare.
// Then, per case, nothing on the plan is hidden for good: scrolled from the top to the end, every control and line of
// the plan is wholly in view and uncovered at some point (觸價單 included), also with the plan's 看／改 open, with
// the picker's 看／改 open and with 自己寫 chosen (the button then follows the fields and is not pinned), and the start
// bar never lies on an opened 看／改's controls. Touch targets stay 44px (the start button 56px in 大字).
// Tablet and desktop (820×1100, 1366×900, no tab dock): the start block is never pinned there, and with --baseline the
// button and the plan measure exactly as on the live build.
// Needs a desk-server with the fake truewave (as for desk-truewave.mjs, clock 10/21 20:00):
//   node scripts/qa/fake-truewave.mjs 18962
//   PORT_APP=18963 PORT_PROXY=18964 TRUEWAVE_API_BASE=http://127.0.0.1:18962/api/ext/watchlist \
//     TRUEWAVE_NOW_ISO=2026-10-21T20:00:00+08:00 node scripts/qa/desk-server.mjs
// The class day is set and cleared on the owner's /teacher (the proxy's session). Screenshots and start-visible.json
// go to artifacts/trading-desk-qa/<label>/.
// Usage: node scripts/qa/desk-start-visible.mjs <label> <proxyPort> [--report] [--baseline <label>]
// (--report: measure and write the numbers but do not fail, for a run on the live build; --baseline: that run's label).
import { chromium } from "playwright";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const [label = "start-visible", proxyPort = "18811", ...flags] = process.argv.slice(2);
const reportOnly = flags.includes("--report");
const baselineLabel = flags.includes("--baseline") ? flags[flags.indexOf("--baseline") + 1] : null;
const baseline = baselineLabel
  ? JSON.parse(readFileSync(fileURLToPath(new URL(`../../artifacts/trading-desk-qa/${baselineLabel}/start-visible.json`, import.meta.url)), "utf8"))
  : null;
const baselineRow = (key) => baseline?.rows.find((row) => row.case === key) ?? null;
const state = JSON.parse(
  readFileSync(fileURLToPath(new URL(`../../artifacts/trading-desk-qa/server-${proxyPort}.json`, import.meta.url)), "utf8"),
);
if (!state.appBase || !state.gateCode) throw new Error("Restart desk-server.mjs: its state file has no appBase/gateCode");
if (!state.fixture) throw new Error("desk-start-visible needs the fixture market data (no MARKET_DATA_DIR)");
const proxy = `http://127.0.0.1:${proxyPort}`;
const out = fileURLToPath(new URL(`../../artifacts/trading-desk-qa/${label}/`, import.meta.url));
mkdirSync(out, { recursive: true });

const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const SIZES = [
  { name: "320x640", width: 320, height: 640 },
  { name: "375x667", width: 375, height: 667 },
  { name: "390x844", width: 390, height: 844 },
  { name: "375x548", width: 375, height: 548 },
  { name: "390x664", width: 390, height: 664 },
  { name: "750x342", width: 750, height: 342 },
];
const MODES = ["standard", "senior"];
const LINK = "/?from=truewave&watch=2330,3037,00878";
const START = "用這個計畫開始";
const TERMS = "按下開始，表示你了解";

const failures = [];
const notes = [];
const rows = [];
const fail = (message) => failures.push(message);
const note = (message) => notes.push(message);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const browser = await chromium.launch().catch(() => chromium.launch({ channel: "chrome" }));
const phoneContext = () =>
  browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    userAgent: IPHONE_UA,
  });

async function gate(page, path = "/") {
  await page.goto(state.appBase + path, { waitUntil: "domcontentloaded" });
  await page.getByLabel("教室入場碼", { exact: true }).fill(state.gateCode);
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "進入教室" }).click();
  await page.getByRole("link", { name: "開始今天的練習" }).waitFor({ timeout: 20000 });
}
/** A new account (test values made here, never printed), signed up after the gate; lands on /morning. */
async function signUp(page, name) {
  await page.goto(state.appBase + "/login?mode=up&next=%2Fmorning", { waitUntil: "domcontentloaded" });
  await page.locator("#learner-name").fill(name);
  await page.locator("#learner-email").fill(`qa-start-${randomBytes(4).toString("hex")}@example.invalid`);
  await page.locator("#learner-password").fill(randomBytes(18).toString("base64url"));
  await page.getByRole("button", { name: "建立帳號，繼續下一步" }).click();
  await page.getByRole("checkbox").check({ timeout: 20000 });
  await page.getByRole("button", { name: "儲存資料，進入教室" }).click();
  await page.waitForURL((url) => url.pathname === "/morning", { timeout: 20000 });
}
/** The picker's date menu set to `date` (YYYY-MM-DD). */
async function chooseDay(page, date) {
  const menu = page.locator('select[aria-label="練習日期"]').first();
  const want = `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
  const options = await menu.locator("option").evaluateAll((nodes) => nodes.map((node) => ({ value: node.value, label: node.textContent })));
  const option = options.find((item) => item.label.startsWith(want));
  if (!option) throw new Error(`the date menu has no ${want}`);
  if ((await menu.inputValue()) !== option.value) {
    await menu.selectOption(option.value);
    const deadline = Date.now() + 15000;
    while ((await menu.inputValue().catch(() => "")) !== option.value && Date.now() < deadline) await sleep(150);
  }
  await page.waitForTimeout(800);
}
/** /morning afresh in the given mode, on the plan's first screen (the desk scrolls the plan to the top as it opens). */
async function openPlan(page, mode, date) {
  await page.evaluate((value) => localStorage.setItem("day-tycoon-display-v1", value), mode);
  await page.goto(state.appBase + "/morning", { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: START }).waitFor({ state: "attached", timeout: 20000 });
  await page.locator(".td-picker").first().waitFor({ timeout: 20000 });
  const layout = await page.locator(".trading-desk").first().getAttribute("data-layout");
  if (date) await chooseDay(page, date);
  await page.evaluate(() => document.fonts?.ready);
  await page.waitForTimeout(600);
  // As the desk does when the plan opens (a day change may have moved the page since).
  await page.evaluate(() => document.querySelector(".td-plan")?.scrollIntoView({ block: "start", behavior: "instant" }));
  await page.waitForTimeout(300);
  return layout;
}

/** In the page: the start button, the consent line and the dock on this screen, and what lies on them. */
const firstScreen = ({ start, terms }) => {
  const button = [...document.querySelectorAll("button")].find((el) => el.textContent.trim().startsWith(start));
  const sentence = [...document.querySelectorAll(".td-guest-terms")].find((el) => el.textContent.includes(terms)) ?? null;
  const dock = document.querySelector("nav.td-dock");
  const dockTop = dock ? dock.getBoundingClientRect().top : innerHeight;
  const box = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { top: Math.round(r.top * 10) / 10, bottom: Math.round(r.bottom * 10) / 10, height: Math.round(r.height), left: r.left, right: r.right };
  };
  // Hit tests at the middle and just inside the top and bottom edges: whatever lies on the element answers instead.
  const uncovered = (el) => {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2;
    return [r.top + 2, r.top + r.height / 2, r.bottom - 2].every((y) => {
      const hit = document.elementFromPoint(x, y);
      return Boolean(hit && (hit === el || el.contains(hit)));
    });
  };
  const b = box(button);
  const t = box(sentence);
  const bar = button?.closest(".td-plan-start");
  const visible = (r) => (r ? Math.max(0, Math.round(Math.min(r.bottom, dockTop) - Math.max(r.top, 0))) : 0);
  // The part of the button in view (above the tabs) answers its own hit test: nothing lies on what shows.
  const shownPartClear = (() => {
    if (!button || visible(b) < 4) return false;
    const hit = document.elementFromPoint(b.left + (b.right - b.left) / 2, (Math.max(b.top, 0) + Math.min(b.bottom, dockTop)) / 2);
    return Boolean(hit && (hit === button || button.contains(hit)));
  })();
  // Pinned but held at the first template (a sticky box goes no higher than its block's top) and still running under
  // the tabs: the screen is too short for the whole bar.
  const templatesTop = document.querySelector(".td-templates")?.getBoundingClientRect().top ?? null;
  const pinned = bar ? getComputedStyle(bar).position === "sticky" : false;
  const barBox = box(bar);
  const short = Boolean(pinned && barBox && templatesTop !== null && barBox.top <= templatesTop + 1 && barBox.bottom > dockTop + 0.5);
  return {
    scrollY: Math.round(scrollY),
    dockTop: Math.round(dockTop * 10) / 10,
    dockHeight: dock ? Math.round(dock.getBoundingClientRect().height) : 0,
    button: b,
    buttonVisiblePx: visible(b),
    buttonUncovered: uncovered(button),
    shownPartClear,
    terms: t,
    termsVisiblePx: t ? visible(t) : null,
    termsUncovered: sentence ? uncovered(sentence) : null,
    short,
    templatesTop: templatesTop === null ? null : Math.round(templatesTop),
    bar: bar ? { ...barBox, position: getComputedStyle(bar).position } : null,
    picker: box(document.querySelector(".td-picker")),
    classLine: box(document.querySelector(".td-picker-class")),
    truewaveShort: box(document.querySelector(".td-picker-truewave-short")),
  };
};

/**
 * In the page: scrolled from the top of the plan to the very end in 40px steps, every visible control and line in the
 * plan (`.td-plan`) must be wholly above the dock and answer its own hit tests at least once. With `panel`, the start
 * bar must never lie on that opened 看／改's controls at any step. Also every control's height.
 */
const sweep = async ({ panel }) => {
  const plan = document.querySelector(".td-plan");
  if (!plan) return { error: "no .td-plan" };
  const dock = document.querySelector("nav.td-dock");
  // Inside a closed <details> (other than its summary) nothing is shown; rows inside a list that scrolls by itself
  // (the picker's stocks) are reached by scrolling that list, which the start bar has nothing to do with.
  const innerScroller = (el) => {
    for (let node = el.parentElement; node && node !== plan; node = node.parentElement) {
      const overflow = getComputedStyle(node).overflowY;
      if ((overflow === "auto" || overflow === "scroll") && node.scrollHeight > node.clientHeight + 1) return true;
    }
    return false;
  };
  const shown = (el) => {
    const r = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    const details = el.closest("details");
    if (details && !details.open && !el.closest("summary")) return false;
    return r.width > 1 && r.height > 1 && style.visibility === "visible" && !el.closest(".sr-only, [hidden]") && !innerScroller(el);
  };
  const name = (el) => `${el.tagName.toLowerCase()}${el.className && typeof el.className === "string" ? "." + el.className.split(" ").filter((c) => c.startsWith("td-")).slice(0, 2).join(".") : ""}[${(el.textContent || el.getAttribute("aria-label") || el.value || "").trim().slice(0, 14)}]`;
  const leafText = (el) => [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim());
  const targets = [...plan.querySelectorAll("button, select, input, textarea, summary, a, p, small, h2, h3, strong, legend, li")].filter(
    (el) => shown(el) && (el.matches("button, select, input, textarea, summary, a") || leafText(el)),
  );
  const start = [...plan.querySelectorAll("button")].find((el) => el.textContent.trim().startsWith("用這個計畫開始") || el.textContent.trim().startsWith("保存計畫"));
  const bar = start?.closest(".td-plan-start") ?? null;
  const opened = panel ? [...document.querySelectorAll(panel)].flatMap((root) => [...root.querySelectorAll("button, select, input, textarea, summary, a")]).filter(shown) : [];
  const seen = new Set();
  const overlaps = new Set();
  const planTop = plan.getBoundingClientRect().top + scrollY;
  const end = document.documentElement.scrollHeight - innerHeight;
  const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  for (let y = Math.max(0, Math.floor(planTop) - 200); ; y += 40) {
    scrollTo(0, Math.min(y, end));
    await frame();
    const limit = dock ? dock.getBoundingClientRect().top : innerHeight;
    for (const el of targets) {
      if (seen.has(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.top < 0 || r.bottom > limit + 0.5) continue;
      const x = r.left + Math.min(r.width / 2, 24);
      const ok = [r.top + Math.min(2, r.height / 2), r.top + r.height / 2, r.bottom - Math.min(2, r.height / 2)].every((py) => {
        const hit = document.elementFromPoint(x, py);
        return hit && (hit === el || el.contains(hit) || (el.tagName === "INPUT" && hit.contains(el)));
      });
      if (ok) seen.add(el);
    }
    if (bar) {
      const b = bar.getBoundingClientRect();
      for (const el of opened) {
        const r = el.getBoundingClientRect();
        if (r.bottom > b.top + 0.5 && r.top < b.bottom - 0.5 && r.right > b.left && r.left < b.right && r.bottom > 0 && r.top < innerHeight) overlaps.add(el);
      }
    }
    if (y >= end) break;
  }
  // 44px for the start button and whatever else the start bar holds (older controls keep their own sizes).
  const short = [start, ...(bar ? bar.querySelectorAll("button, select, input, a") : [])]
    .filter((el, index, all) => el && all.indexOf(el) === index && shown(el) && el.getBoundingClientRect().height < 44)
    .map((el) => `${Math.round(el.getBoundingClientRect().height)}px ${name(el)}`);
  const exit = document.querySelector(".td-exit-plan");
  return {
    targets: targets.length,
    hidden: targets.filter((el) => !seen.has(el)).map(name),
    exitSeen: exit ? [...exit.querySelectorAll("select, input, small")].filter(shown).every((el) => seen.has(el)) : null,
    overlaps: [...overlaps].map(name),
    opened: opened.length,
    short,
    overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  };
};

/** One person at every size and mode: the first screen, then the sweeps (closed, plan 看／改, picker 看／改). */
async function measure(page, who, { date, guest, classDay = false } = {}) {
  for (const size of SIZES)
    for (const mode of MODES) {
      const key = `${who}-${size.name}-${mode}`;
      await page.setViewportSize({ width: size.width, height: size.height });
      try {
        const layout = await openPlan(page, mode, date);
        const screen = await page.evaluate(firstScreen, { start: START, terms: TERMS });
        await page.screenshot({ path: `${out}${key}.png` });
        const row = { case: key, who, size: size.name, mode, layout, date: date ?? "newest", ...screen };
        const where = `${key}`;
        if (layout !== (mode === "senior" ? "senior" : "phone")) fail(`${where}: layout ${layout}`);
        if (classDay && !screen.classLine) fail(`${where}: no class line on the class day`);
        const base = baselineRow(key);
        const baseTerms = base?.terms ? (base.termsVisiblePx ?? Math.max(0, Math.round(Math.min(base.terms.bottom, base.dockTop) - Math.max(base.terms.top, 0)))) : null;
        row.baseline = base ? { button: base.button, buttonVisiblePx: base.buttonVisiblePx, terms: base.terms, termsVisiblePx: baseTerms, dockTop: base.dockTop } : null;
        if (!screen.button) fail(`${where}: no start button`);
        else if (screen.short) {
          // Too short for the whole bar: report what shows, never less than the live build.
          const live = base ? ` (live build: ${base.buttonVisiblePx}px${guest ? `, consent line ${baseTerms}px` : ""})` : " (no live-build run to compare)";
          note(`${where}: short screen, the bar rests on the first template: ${screen.buttonVisiblePx} of ${screen.button.height}px of the button show${guest ? `, ${screen.termsVisiblePx} of ${screen.terms?.height}px of the consent line` : ""}${live}`);
          if (base && screen.buttonVisiblePx < base.buttonVisiblePx) fail(`${where}: short screen: ${screen.buttonVisiblePx}px of the button show, less than the live build's ${base.buttonVisiblePx}px`);
          if (base && guest && screen.termsVisiblePx < baseTerms) fail(`${where}: short screen: ${screen.termsVisiblePx}px of the consent line show, less than the live build's ${baseTerms}px`);
          if (!base && screen.buttonVisiblePx === 0) fail(`${where}: short screen: none of the button shows`);
          if (screen.buttonVisiblePx >= 4 && !screen.shownPartClear) fail(`${where}: something lies on the part of the start button that shows`);
        } else {
          if (screen.button.top < 0 || screen.button.bottom > screen.dockTop + 0.5)
            fail(`${where}: the start button (${screen.button.top}–${screen.button.bottom}px) is not wholly above the dock (from ${screen.dockTop}px)`);
          if (!screen.buttonUncovered) fail(`${where}: something lies on the start button`);
        }
        if (screen.button && screen.button.height < (mode === "senior" ? 56 : 44)) fail(`${where}: the start button is ${screen.button.height}px tall`);
        if (guest) {
          if (!screen.terms) fail(`${where}: no consent sentence for the guest`);
          else if (!screen.short) {
            if (screen.terms.top < 0 || screen.terms.bottom > screen.dockTop + 0.5)
              fail(`${where}: the consent sentence (${screen.terms.top}–${screen.terms.bottom}px) is not wholly above the dock (from ${screen.dockTop}px)`);
            if (!screen.termsUncovered) fail(`${where}: something lies on the consent sentence`);
          }
        } else if (screen.terms) fail(`${where}: a consent sentence for a signed-in account`);

        row.closed = await page.evaluate(sweep, { panel: null });
        await page.screenshot({ path: `${out}${key}-end.png` });
        // The plan's own 看／改 (template, stock, direction, the three lines).
        await page.evaluate(() => document.querySelector(".td-plan")?.scrollIntoView({ block: "start", behavior: "instant" }));
        await page.locator("details.td-plan-details > summary").click();
        await page.waitForTimeout(300);
        row.planOpen = await page.evaluate(sweep, { panel: "details.td-plan-details[open] > div" });
        await page.evaluate(() => document.querySelector("details.td-plan-details")?.scrollIntoView({ block: "start", behavior: "instant" }));
        await page.waitForTimeout(200);
        await page.screenshot({ path: `${out}${key}-plan-open.png` });
        await page.locator("details.td-plan-details > summary").click();
        // The picker's 看／改 (the stocks).
        await page.evaluate(() => document.querySelector(".td-plan")?.scrollIntoView({ block: "start", behavior: "instant" }));
        await page.locator(".td-picker-toggle").first().click();
        await page.waitForTimeout(400);
        row.pickerOpen = await page.evaluate(sweep, { panel: ".td-picker-more:not([hidden])" });
        await page.locator(".td-picker-toggle").first().click();
        // 自己寫: the fields open and the button follows them, never pinned over them.
        await page.evaluate(() => document.querySelector(".td-plan")?.scrollIntoView({ block: "start", behavior: "instant" }));
        await page.getByRole("radio", { name: /自己寫/ }).click();
        await page.getByRole("button", { name: "保存計畫，進入 09:00 練習" }).waitFor({ timeout: 5000 });
        row.custom = await page.evaluate(sweep, { panel: "details.td-plan-details[open] > div" });
        row.custom.barPosition = await page.evaluate(() => {
          const bar = document.querySelector(".td-plan-start");
          return bar ? getComputedStyle(bar).position : null;
        });
        if (row.custom.barPosition === "sticky") fail(`${where} 自己寫: the start bar is pinned over the written plan`);
        await page.screenshot({ path: `${out}${key}-custom.png` });
        for (const [part, sweepRow] of [["closed", row.closed], ["plan 看／改", row.planOpen], ["picker 看／改", row.pickerOpen], ["自己寫", row.custom]]) {
          if (sweepRow.error) fail(`${where} ${part}: ${sweepRow.error}`);
          if (sweepRow.hidden?.length) fail(`${where} ${part}: never wholly in view: ${sweepRow.hidden.slice(0, 5).join(" | ")}`);
          if (sweepRow.exitSeen === false) fail(`${where} ${part}: 觸價單 never wholly in view`);
          if (sweepRow.overlaps?.length) fail(`${where} ${part}: the start bar lies on ${sweepRow.overlaps.slice(0, 4).join(" | ")}`);
          if (sweepRow.short?.length) fail(`${where} ${part}: controls below 44px: ${sweepRow.short.slice(0, 4).join(" | ")}`);
          if (sweepRow.overflowX > 0) fail(`${where} ${part}: scrolls sideways by ${sweepRow.overflowX}px`);
        }
        rows.push(row);
      } catch (error) {
        fail(`${key}: stopped: ${error.message.split("\n")[0]}`);
        await page.screenshot({ path: `${out}${key}-stopped.png` }).catch(() => {});
      }
    }
}

async function owner(action) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  try {
    await page.goto(`${proxy}/teacher`, { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: /上課行情/ }).first().waitFor({ timeout: 25000 });
    await page.waitForTimeout(1000);
    if (action === "set") {
      await page.locator('input[name="class-lesson-day"]').first().check();
      await page.locator('input[name="class-lesson-stock"]').nth(1).check();
      await page.getByRole("button", { name: /設為今天上課行情/ }).click();
      await page.getByText(/目前設定：/).waitFor({ timeout: 10000 });
      return (await page.getByText(/目前設定：/).first().textContent())?.trim();
    }
    const clear = page.getByRole("button", { name: "取消設定" });
    if (await clear.count()) {
      await clear.click();
      await page.getByText("目前沒有設定").waitFor({ timeout: 10000 });
    }
    return "cleared";
  } finally {
    await context.close();
  }
}

// Everyone at once (2026-12-22; one after another took ten minutes): each has a browser context of their own, and the
// class day, a setting they share, comes only after all of them are done.
const people = [];
// A guest and a plain student, on the newest day.
async function plainGuest() {
  const context = await phoneContext();
  const page = await context.newPage();
  await gate(page);
  await page.getByRole("link", { name: "開始今天的練習" }).click();
  await page.getByRole("button", { name: START }).waitFor({ timeout: 20000 });
  await measure(page, "guest", { guest: true });
  people.push({ who: "guest", context, page, guest: true });
}
async function plainStudent() {
  const context = await phoneContext();
  const page = await context.newPage();
  await gate(page);
  await signUp(page, "開始按鈕驗收");
  await measure(page, "student", { guest: false });
  people.push({ who: "student", context, page, guest: false });
}
// 真波 lists: a guest who came by the link, and a member who signed up after it; 10/22 counts, 10/21 not yet.
async function truewaveGuest() {
  const context = await phoneContext();
  const page = await context.newPage();
  await gate(page, LINK);
  await page.getByRole("link", { name: "開始今天的練習" }).click();
  await page.getByRole("button", { name: START }).waitFor({ timeout: 20000 });
  await page.waitForTimeout(1500);
  await measure(page, "tw-guest-due", { guest: true, date: "2026-10-22" });
  if (!(await page.locator(".td-picker-toggle").first().textContent())?.includes("・真波")) fail("tw-guest: the list is not in use on 10/22");
  await measure(page, "tw-guest-notdue", { guest: true, date: "2026-10-21" });
  await context.close();
}
async function truewaveMember() {
  const context = await phoneContext();
  const page = await context.newPage();
  await gate(page, LINK);
  await signUp(page, "真波開始按鈕驗收");
  await page.goto(state.appBase + "/", { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2500);
  await measure(page, "tw-member-due", { guest: false, date: "2026-10-22" });
  if (!(await page.locator(".td-picker-toggle").first().textContent())?.includes("・真波")) fail("tw-member: the list is not in use on 10/22");
  await measure(page, "tw-member-notdue", { guest: false, date: "2026-10-21" });
  if (!(await page.locator(".td-picker-truewave-short").count())) fail("tw-member: no short 真波 line on 10/21");
  await context.close();
}
await Promise.all([plainGuest(), plainStudent(), truewaveGuest(), truewaveMember()]);
people.sort((a, b) => a.who.localeCompare(b.who));
// A class day: the teacher's 主角股 set on the owner's /teacher, then the same guest and student.
const classSetting = await owner("set").catch((error) => (fail(`class day: not set (${error.message.split("\n")[0]})`), null));
if (classSetting) {
  await Promise.all(people.map((person) => measure(person.page, `class-${person.who}`, { guest: person.guest, classDay: true })));
  await owner("clear").catch((error) => fail(`class day: not cleared (${error.message.split("\n")[0]})`));
}
// Tablet and desktop (no dock): the start block is a plain block there, never pinned, and with --baseline the button
// and the plan measure exactly as on the live build.
const wide = [];
for (const person of people)
  for (const [width, height, expected] of [
    [820, 1100, "tablet"],
    [1366, 900, "desktop"],
  ]) {
    const { page, who } = person;
    const size = `${width}x${height}`;
    await page.setViewportSize({ width, height });
    try {
      const layout = await openPlan(page, "standard");
      const measured = await page.evaluate(
        ({ start }) => {
          const button = [...document.querySelectorAll("button")].find((el) => el.textContent.trim().startsWith(start));
          const r = button?.getBoundingClientRect();
          const plan = document.querySelector(".td-plan")?.getBoundingClientRect();
          const block = button?.closest(".td-plan-start");
          const style = block ? getComputedStyle(block) : null;
          return {
            button: r && { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), width: Math.round(r.width) },
            plan: plan && { top: Math.round(plan.top), height: Math.round(plan.height) },
            block: style && { position: style.position, marginLeft: style.marginLeft, borderTop: style.borderTopWidth, display: style.display },
            dock: Boolean(document.querySelector("nav.td-dock")),
          };
        },
        { start: START },
      );
      const row = { who, size, layout, ...measured };
      wide.push(row);
      const where = `${who}-${size}`;
      if (layout !== expected) fail(`${where}: layout ${layout}, not ${expected}`);
      if (measured.dock) fail(`${where}: a tab dock on the ${expected}`);
      if (!measured.block) {
        if (!reportOnly) fail(`${where}: the start button is not in .td-plan-start`);
      } else if (measured.block.position === "sticky" || measured.block.marginLeft !== "0px" || measured.block.borderTop !== "0px")
        fail(`${where}: the start block is pinned or restyled on the ${expected} (${JSON.stringify(measured.block)})`);
      const base = baseline?.wide?.find((item) => (item.who ?? "guest") === who && item.size === size);
      if (base) {
        row.baseline = { button: base.button, plan: base.plan };
        const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
        if (!same(base.button, measured.button) || base.plan?.height !== measured.plan?.height)
          fail(`${where}: differs from the live build (button ${JSON.stringify(base.button)} → ${JSON.stringify(measured.button)}, plan ${base.plan?.height} → ${measured.plan?.height}px)`);
      } else if (baseline) note(`${where}: no live-build measurement to compare`);
      await page.screenshot({ path: `${out}${who}-${size}.png` });
    } catch (error) {
      fail(`${who}-${size}: stopped: ${error.message.split("\n")[0]}`);
    }
  }
for (const person of people) await person.context.close().catch(() => {});
await browser.close();

rows.sort((a, b) => a.who.localeCompare(b.who));
writeFileSync(`${out}start-visible.json`, JSON.stringify({ classSetting, baseline: baselineLabel, rows, wide, notes, failures }, null, 1));
console.table(
  rows.map((row) => ({
    case: row.case,
    dockTop: row.dockTop,
    "btn top": row.button?.top,
    "btn bottom": row.button?.bottom,
    "btn visible": row.buttonVisiblePx,
    "live visible": row.baseline?.buttonVisiblePx ?? "",
    "btn clear": row.short ? `part ${row.shownPartClear}` : row.buttonUncovered,
    "terms top": row.terms?.top ?? "",
    "terms bottom": row.terms?.bottom ?? "",
    "terms clear": row.termsUncovered ?? "",
    bar: row.bar ? row.bar.position + (row.short ? " short" : "") : "",
  })),
);
console.table(wide.map((row) => ({ who: row.who, size: row.size, layout: row.layout, dock: row.dock, "btn top": row.button?.top, "btn bottom": row.button?.bottom, "btn width": row.button?.width, "plan h": row.plan?.height, block: row.block?.position ?? "", "live btn": row.baseline ? `${row.baseline.button?.top}–${row.baseline.button?.bottom}` : "" })));
for (const line of notes) console.log("note:", line);
if (failures.length) {
  console.log(`FAILURES (${failures.length}):\n` + failures.join("\n"));
  if (!reportOnly) process.exitCode = 1;
} else console.log("All start-button checks passed.");
