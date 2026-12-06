// New-visitor onboarding on a disposable desk-server runtime: gate → lobby → two taps to 09:00 →
// coach marks → guest prompts → review → lobby shows today done. Fresh browser, no injected cookie.
// Usage: node scripts/qa/desk-guest.mjs [label] [proxyPort]
import { chromium } from "playwright";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const [label = "guest", proxyPort = "18811"] = process.argv.slice(2);
const state = JSON.parse(
  readFileSync(fileURLToPath(new URL(`../../artifacts/trading-desk-qa/server-${proxyPort}.json`, import.meta.url)), "utf8"),
);
if (!state.appBase || !state.gateCode) throw new Error("Restart desk-server.mjs: its state file has no appBase/gateCode");
const out = fileURLToPath(new URL(`../../artifacts/trading-desk-qa/${label}/`, import.meta.url));
mkdirSync(out, { recursive: true });

const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const cases = [
  { name: "375", width: 375, height: 812, senior: false, iphone: true },
  // The phone clock runs 500 ms fast here: the 09:00 reveal must not depend on it.
  { name: "320", width: 320, height: 700, senior: false, iphone: false, fastClock: true },
  // iPhone SE 2/3 and iPhone 8: the bottom tabs start at 606px (2026-12-06).
  { name: "375x667", width: 375, height: 667, senior: false, iphone: true },
  { name: "375-large", width: 375, height: 812, senior: true, iphone: true },
  { name: "820", width: 820, height: 1100, senior: false, iphone: false },
  { name: "1366", width: 1366, height: 900, senior: false, iphone: false },
];
const NEW_CONTROLS =
  '.today-card :is(a, button), .install-card button, :is(.td-guest, .td-guest-save) :is(a, button), .td-coach-dialog button, [role="radiogroup"] button, .td-template';
const LARGE_PRIMARY = ".today-primary, .td-coach-dialog button, :is(.td-guest, .td-guest-save) :is(a, button)";

// Same text rules as desk-layout.mjs, plus target sizes for the controls this work added.
const scan = ({ controls, large, scope }) => {
  const visible = (el) => {
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return rect.width > 0 && rect.height > 0 && style.visibility === "visible" && style.opacity !== "0";
  };
  const id = (el) => `${el.tagName.toLowerCase()}.${[...el.classList].slice(0, 2).join(".")}[${(el.textContent ?? "").trim().slice(0, 12)}]`;
  const small = [];
  const offscreen = [];
  // The lobby's older content keeps its own sizes; there only the new cards are checked.
  for (const el of document.body.querySelectorAll(scope ? `:is(${scope}) *` : "*")) {
    if (el.closest(".sr-only, [hidden]") || ["SCRIPT", "STYLE", "CANVAS"].includes(el.tagName) || !visible(el)) continue;
    if (![...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim())) continue;
    // 2026-11-29 (class 12/1): text on the phone desk is 12px at least, elsewhere 11px.
    if (parseFloat(getComputedStyle(el).fontSize) < (el.closest('.trading-desk[data-layout="phone"]') ? 12 : 11)) small.push(id(el));
    const rect = el.getBoundingClientRect();
    if (rect.right > innerWidth + 1 || rect.left < -1) offscreen.push(id(el));
  }
  const short = [];
  for (const el of document.querySelectorAll(controls))
    if (visible(el) && el.getBoundingClientRect().height < 44) short.push(`${Math.round(el.getBoundingClientRect().height)}px ${id(el)}`);
  const shortLarge = [];
  if (large)
    for (const el of document.querySelectorAll(large))
      if (visible(el) && el.getBoundingClientRect().height < 56) shortLarge.push(`${Math.round(el.getBoundingClientRect().height)}px ${id(el)}`);
  return { small, offscreen, short, shortLarge, overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth };
};

/**
 * The start button on the plan's first screen, wholly above the bottom tabs (nav.td-dock, phones and 大字) or the
 * screen's bottom when there are none, with nothing lying on it; the guest's consent line (recorded when the button is
 * pressed) likewise (2026-12-06: on 320×640 only 13px of the button showed above the tabs). The desk puts the plan at
 * the top when it opens, so the plan is put there again first (a size change moves the page).
 */
async function startAboveDock(page, fail, where, resized = false) {
  if (resized) await page.waitForTimeout(400);
  await page.evaluate(() => document.querySelector(".td-plan")?.scrollIntoView({ block: "start", behavior: "instant" }));
  await page.waitForTimeout(250);
  const seen = await page.evaluate(() => {
    const dock = document.querySelector("nav.td-dock");
    const limit = dock ? dock.getBoundingClientRect().top : innerHeight;
    const shown = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { top: Math.round(r.top), bottom: Math.round(r.bottom), clear: Boolean(hit && (hit === el || el.contains(hit))) };
    };
    const button = [...document.querySelectorAll("button")].find((el) => el.textContent.trim().startsWith("用這個計畫開始"));
    const terms = [...document.querySelectorAll(".td-guest-terms")].find((el) => el.textContent.includes("按下開始，表示你了解"));
    return { limit: Math.round(limit), dock: Boolean(dock), button: shown(button), terms: shown(terms) };
  });
  const below = seen.dock ? `the tab dock (from ${seen.limit}px)` : `the screen (${seen.limit}px)`;
  for (const [what, box] of [
    ["start button", seen.button],
    ["guest statement", seen.terms],
  ]) {
    if (!box) fail(`${where}: no ${what} on the plan`);
    else if (box.top < 0 || box.bottom > seen.limit) fail(`${where}: the ${what} (${box.top}–${box.bottom}px) is not wholly above ${below}`);
    else if (!box.clear) fail(`${where}: something lies on the ${what}`);
  }
}

const browser = await chromium.launch().catch(() => chromium.launch({ channel: "chrome" }));
const failures = [];
const rows = [];
for (const item of cases) {
  const context = await browser.newContext({
    viewport: { width: item.width, height: item.height },
    ...(item.iphone ? { userAgent: IPHONE_UA } : {}),
  });
  if (item.senior) await context.addInitScript(() => localStorage.setItem("day-tycoon-display-v1", "senior"));
  if (item.fastClock)
    await context.addInitScript(() => {
      const realNow = Date.now.bind(Date);
      Date.now = () => realNow() + 500;
    });
  const page = await context.newPage();
  const fail = (message) => failures.push(`${item.name}: ${message}`);
  // A guest is never the Fubon owner: its desk must not touch the broker route at all (2026-10-27).
  const broker = [];
  page.on("request", (request) => /\/api\/broker/.test(request.url()) && broker.push(request.url()));
  const check = async (screen, scope = null) => {
    const report = await page.evaluate(scan, { controls: NEW_CONTROLS, large: item.senior ? LARGE_PRIMARY : null, scope });
    rows.push({ case: item.name, screen, ...report });
    if (report.small.length) fail(`${screen}: ${report.small.length} texts below the floor (12px on the phone desk, else 11px) (${report.small.slice(0, 3).join(" | ")})`);
    if (report.offscreen.length || report.overflowX > 0) fail(`${screen}: horizontal overflow (${report.offscreen.slice(0, 3).join(" | ")})`);
    // Phones and tablets are touch screens; the desktop desk bar keeps its compact 28px controls.
    if (item.width < 1200 && report.short.length) fail(`${screen}: controls below 44px (${report.short.slice(0, 4).join(" | ")})`);
    if (report.shortLarge.length) fail(`${screen}: large-text primary controls below 56px (${report.shortLarge.slice(0, 4).join(" | ")})`);
    await page.screenshot({ path: `${out}${item.name}-${screen}.png` });
  };
  const morning = () => page.evaluate(async () => (await (await fetch("/api/morning", { cache: "no-store" })).json()).state);
  try {
    await page.goto(state.appBase + "/", { waitUntil: "domcontentloaded" });
    await page.getByLabel("教室入場碼", { exact: true }).fill(state.gateCode);
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "進入教室" }).click();
    const startLink = page.getByRole("link", { name: "開始今天的練習" });
    await startLink.waitFor({ timeout: 20000 });
    if (item.iphone && !(await page.locator(".install-card").isVisible())) fail("iPhone install guide missing");
    await check("lobby", ".today-card, .install-card");

    let taps = 0;
    await startLink.click();
    taps++;
    const breakout = page.getByRole("radio", { name: /突破前高/ });
    await breakout.waitFor({ timeout: 20000 });
    if ((await breakout.getAttribute("aria-checked")) !== "true") fail("突破前高 is not preselected");
    if (!(await page.getByText("按下開始，表示你了解").isVisible())) fail("guest statement not visible above start");
    const startButton = page.getByRole("button", { name: "用這個計畫開始" });
    if (item.width < 768 || item.senior) {
      await startAboveDock(page, fail, item.name);
      // 大字 on the smallest phones too (2026-12-06), measured on the same page and put back.
      if (item.senior)
        for (const [width, height] of [
          [320, 640],
          [375, 667],
        ]) {
          await page.setViewportSize({ width, height });
          await startAboveDock(page, fail, `${item.name} at ${width}x${height}`, true);
        }
      await page.setViewportSize({ width: item.width, height: item.height });
      await page.waitForTimeout(300);
    }
    await check("plan");
    if (item.name === "320") {
      await page.locator("nav.td-dock").getByRole("button", { name: /^自選/ }).click();
      await page.locator('.td-watch-row[data-code="TAIEX"]').click();
      await page.locator(".td-index-panel").first().waitFor({ timeout: 4000 });
    }
    await startButton.click();
    taps++;
    const deadline = Date.now() + 15000;
    let run = null;
    while (Date.now() < deadline && !(run && run.cursor >= 1)) {
      await page.waitForTimeout(300);
      run = await morning().catch(() => null);
    }
    if (!(run && run.cursor >= 1)) fail(`09:00 not revealed after start (cursor ${run?.cursor})`);
    await page.locator('main canvas[role="img"]').first().waitFor({ timeout: 10000 });
    if (taps !== 2) fail(`taps from lobby to 09:00 = ${taps}`);
    if (await page.getByText("請稍候一秒").count()) fail("the 09:00 reveal was refused as too early");
    if (item.name === "320" && !(await page.locator('.td-chart canvas[role="img"]').isVisible()))
      fail("the run opened on the 大盤 view picked before it started (no stock chart for the coach)");

    const coach = page.getByRole("dialog");
    await coach.waitFor({ timeout: 10000 });
    if ((await page.locator("#td-coach-title").textContent()) !== "看走勢圖") fail("coach does not start at 看走勢圖");
    // The dialog must never sit on top of what the step is pointing at.
    const coversRing = () =>
      page.evaluate(() => {
        const dialog = document.querySelector(".td-coach-dialog")?.getBoundingClientRect();
        return [...document.querySelectorAll(".td-coach-ring")].some((ring) => {
          const box = ring.getBoundingClientRect();
          const x = box.left + box.width / 2;
          const y = box.top + box.height / 2;
          return dialog && x >= dialog.left && x <= dialog.right && y >= dialog.top && y <= dialog.bottom;
        });
      });
    for (let step = 1; step <= 3; step++) {
      await page.waitForTimeout(400);
      if (await coversRing()) fail(`coach step ${step} dialog covers its target`);
      if (step === 1) await check("coach");
      await coach.getByRole("button", { name: step === 3 ? "完成" : "下一步" }).click();
    }
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.locator(".td-workbench").waitFor({ timeout: 15000 });
    await page.waitForTimeout(1500);
    if (await page.locator(".td-coach").count()) fail("coach shows again after it was finished");
    if (!(await page.getByText("目前是訪客").isVisible())) fail("guest banner missing");
    if (!(await page.getByRole("radiogroup", { name: "文字大小" }).first().isVisible())) fail("text size switch missing on the desk");
    // 2026-11-14: learners used 換人練習 to start over, which threw their practice away. 重來一局 sits beside it, and
    // 換人練習 asks first and says the practice on this phone is lost.
    const banner = page.locator(".td-guest");
    if (!(await banner.getByRole("button", { name: "重來一局" }).isVisible())) fail("重來一局 missing from the guest banner");
    else {
      // 2026-11-22: 重來一局 first asks whether to write the 復盤 (先寫復盤／直接重來／取消); 取消 keeps the round.
      await banner.getByRole("button", { name: "重來一局" }).click();
      const restart = banner.getByRole("alertdialog").filter({ hasText: "要不要先寫復盤？" });
      if (!(await restart.isVisible())) fail("the guest banner's 重來一局 does not ask about 復盤 first");
      else if (!(await restart.getByRole("button", { name: "先寫復盤" }).isVisible())) fail("重來一局's question has no 先寫復盤");
      // 申請帳號 and 換人練習 keep their width while it asks (on a 320 phone they stood one character a line).
      const narrow = await page.evaluate(() => {
        const guest = document.querySelector(".td-guest");
        const box = guest?.querySelector('[role="alertdialog"]');
        return guest ? [...guest.querySelectorAll("a.td-button, button")].filter((b) => !box?.contains(b) && b.getBoundingClientRect().width < 72).map((b) => b.textContent.trim()) : [];
      });
      // Desktops keep the one-line banner's small mouse buttons (換人練習 is about 70px there).
      if (item.width < 1200 && narrow.length) fail(`${item.name}: guest choices squeezed while 重來一局 asks: ${narrow.join(" | ")}`);
      await page.screenshot({ path: `${out}${item.name}-restart-ask.png` });
      await banner.getByRole("button", { name: "取消" }).click();
      if (!(await banner.getByRole("button", { name: "重來一局" }).isVisible())) fail("取消 did not bring 重來一局 back");
    }
    await banner.getByRole("button", { name: "換人練習" }).click();
    const ask = banner.getByRole("alertdialog", { name: "確定換人練習" });
    if (!(await ask.isVisible())) fail("換人練習 does not ask first");
    else if (!(await ask.getByText("這支手機上目前的練習都不會保存").isVisible())) fail("換人練習's question does not say the practice is lost");
    await page.screenshot({ path: `${out}${item.name}-switch-ask.png` });
    await banner.getByRole("button", { name: "取消" }).click();
    if (!(await banner.getByRole("button", { name: "換人練習" }).isVisible())) fail("取消 did not bring 換人練習 back");
    await check("desk");
    // The guest reminder must not push the chart below its floors or make a desktop page scroll (spec 4.1).
    if (item.width >= 1200) {
      for (const [width, height, floor] of [
        [1920, 1080, 600],
        [1440, 900, 420],
        [1366, 900, 420],
        [1366, 768, 300],
        [1280, 800, 360],
        [1200, 800, 340],
      ]) {
        await page.setViewportSize({ width, height });
        await page.waitForTimeout(700);
        const measured = await page.evaluate(() => ({
          chart: Math.round(document.querySelector('.td-chart canvas[role="img"]')?.getBoundingClientRect().height ?? 0),
          scroll: document.documentElement.scrollHeight - innerHeight,
          main: (() => {
            const main = document.querySelector("main");
            return main ? main.scrollHeight - main.clientHeight : 0;
          })(),
        }));
        if (measured.chart < floor) fail(`desk ${width}x${height}: guest chart ${measured.chart}px, needs ${floor}px`);
        if (measured.scroll > 1 || measured.main > 1) fail(`desk ${width}x${height}: the guest desk scrolls`);
        await page.screenshot({ path: `${out}${item.name}-desk-${width}x${height}.png` });
      }
      await page.setViewportSize({ width: item.width, height: item.height });
      await page.waitForTimeout(400);
    }

    await page.getByRole("button", { name: "復盤", exact: true }).click();
    // One-tap 復盤 (2026-11-14): a 突破前高 round offers 突破前高 sentences; two taps write both, once each.
    const quick = page.getByRole("group", { name: "點一句帶入，可以再自己改：" });
    await quick.getByRole("button", { name: "有等到過前高才買" }).click();
    await quick.getByRole("button", { name: "過前高時有看內外盤和五檔" }).click();
    await quick.getByRole("button", { name: "有等到過前高才買" }).click();
    const written = await page.locator("textarea").last().inputValue();
    if (written !== "有等到過前高才買；過前高時有看內外盤和五檔") fail(`one-tap 復盤 wrote 「${written}」`);
    if ((await quick.getByRole("button", { name: "有等到過前高才買" }).getAttribute("aria-pressed")) !== "true")
      fail("a tapped 復盤 sentence does not read as chosen");
    const tooSmall = await quick.getByRole("button").evaluateAll((buttons) =>
      buttons.filter((button) => button.getBoundingClientRect().height < 44).map((button) => button.textContent),
    );
    if (tooSmall.length) fail(`one-tap 復盤 sentences below 44px: ${tooSmall.join(" | ")}`);
    await page.screenshot({ path: `${out}${item.name}-quick-review.png` });
    await page.getByRole("button", { name: "保存復盤，完成這一輪" }).click();
    const save = page.getByRole("heading", { name: "申請帳號，保存這次的練習" });
    await save.waitFor({ timeout: 15000 });
    await save.scrollIntoViewIfNeeded();
    await check("saved");

    await page.goto(state.appBase + "/", { waitUntil: "domcontentloaded" });
    await page.getByRole("link", { name: "再練一輪" }).waitFor({ timeout: 15000 });
    if (!(await page.getByText("今天完成了，明天再來").isVisible())) fail("lobby does not say today is done");
    await check("lobby-done", ".today-card, .install-card");
    await page.getByRole("link", { name: "再練一輪" }).click();
    await page
      .getByRole("radio", { name: /突破前高/ })
      .waitFor({ timeout: 15000 })
      .catch(() => fail("再練一輪 does not open a new plan"));
  } catch (error) {
    fail(`flow stopped: ${error.message.split("\n")[0]}`);
    await page.screenshot({ path: `${out}${item.name}-stopped.png` }).catch(() => {});
  }
  if (broker.length) fail(`broker requests sent by a guest: ${broker.join(", ")}`);
  await context.close();
}
await browser.close();
writeFileSync(`${out}guest.json`, JSON.stringify(rows, null, 2));
console.table(rows.map((row) => ({ case: row.case, screen: row.screen, "small text": row.small.length, overflowX: row.overflowX, "<44": row.short.length, "<56": row.shortLarge.length })));
if (failures.length) {
  console.log("FAILURES:\n" + failures.join("\n"));
  process.exitCode = 1;
} else console.log("All guest onboarding checks passed.");
