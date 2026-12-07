// 石大哥's 講師平台 on a disposable desk-server runtime (2026-11-29, 「也要提供石大哥專屬講師平台」 → 專屬講師連結):
// a fresh phone opens /coach/<token>, lands on /coach with the token gone from the address bar, and sees seven tabs
// (今晚上課, 全班成績, 部位風險, 學生復盤, 出席紀錄, 歷次上課, 上課工具) with numbers, nothing off the screen and no
// e-mail addresses. A closed link says so; without the link (or a teacher/owner account) the coach API refuses. Links
// come from scripts/hosting/teacher-pass.mjs. On a server started with QA_COACH_SEED=1 (coach-seed.mjs; 2026-12-04)
// the seeded class is checked too: 部位風險 of the second class day, and 出席紀錄 with 小安's notes and the copy button.
// 2026-12-07: a 真波 member practising through the partner link (class-pass.mjs --kind partner) never shows on the
// teacher's pages, while a student through a class link is counted (needs the fixture market data).
// Usage: node scripts/qa/desk-coach.mjs <label> <proxyPort>
import { chromium } from "playwright";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { closeTeacherPass, createTeacherPass } from "../hosting/teacher-pass.mjs";
import { createClassPass } from "../hosting/class-pass.mjs";

const [label = "coach", proxyPort = "18811"] = process.argv.slice(2);
const state = JSON.parse(
  readFileSync(fileURLToPath(new URL(`../../artifacts/trading-desk-qa/server-${proxyPort}.json`, import.meta.url)), "utf8"),
);
const out = fileURLToPath(new URL(`../../artifacts/trading-desk-qa/${label}/`, import.meta.url));
mkdirSync(out, { recursive: true });
const failures = [];
const notes = [];
const fail = (message) => failures.push(message);
const stamp = Date.now();
const until = new Date(stamp + 3_600_000).toISOString();
const open = createTeacherPass(state.runtime, { id: `qa-coach-${stamp}`, label: "石大哥 講師平台", until });
const closed = createTeacherPass(state.runtime, { id: `qa-coach-closed-${stamp}`, label: "QA 關閉", until });
closeTeacherPass(state.runtime, `qa-coach-closed-${stamp}`);

// No link, no account: the coach API refuses (the app port, so no owner session from the QA proxy).
for (const path of ["live", "history", "session", "students", "day?date=2026-12-01"]) {
  const response = await fetch(`${state.appBase}/api/coach/${path}`, { headers: { "sec-fetch-site": "same-origin" } });
  if (response.status < 400) fail(`/api/coach/${path} answers ${response.status} without the link`);
}

// 2026-12-07: teacher links (/coach/<token>) stay out of search engines; /coach itself is as before. The closed link's
// page is fetched, so the open one is not used up here.
for (const [path, tagged] of [[`/coach/${closed.token}`, true], ["/coach", false]]) {
  const response = await fetch(state.appBase + path, { redirect: "manual" });
  const robots = response.headers.get("x-robots-tag");
  if (tagged ? robots !== "noindex, nofollow" : robots !== null) fail(`${path.replace(/[A-Za-z0-9_-]{20,}/, "<token>")}: X-Robots-Tag is ${robots}`);
}

/** The seeded class (coach-seed.mjs): what 部位風險 and 出席紀錄 must say about it. */
async function checkSeed(page, name) {
  const { coachSeedDays } = await import("./coach-seed.mjs");
  const days = coachSeedDays();
  const panel = page.getByRole("tabpanel");
  await page.getByRole("tab", { name: "部位風險" }).click();
  await page.getByLabel("日期").selectOption(days.second);
  await page.getByText("訪客 3 號").first().waitFor({ timeout: 15000 });
  const risk = (await panel.textContent()) ?? "";
  for (const [what, pattern] of [
    ["the guest with 6 張 first, 部位很大", /訪客 3 號部位很大/],
    ["his 6 張 of 台積電", /最多同時 6 張 2330 台積電/],
    ["the calm ones in one table", /部位穩的人（10）/],
    ["left holding", /1 局結束時還抱著股票沒賣/],
    ["新同學 偏大", /新同學偏大/],
    ["the class's 停利 ratio", /大約要停利 \d+ 次才補得回來/],
  ])
    if (!pattern.test(risk)) fail(`${name} 部位風險: no ${what}`);
  if (risk.indexOf("訪客 3 號") > risk.indexOf("新同學")) fail(`${name} 部位風險: the biggest risk is not first`);
  await page.screenshot({ path: `${out}${name}-部位風險-seed.png`, fullPage: true });

  await page.getByRole("tab", { name: "出席紀錄" }).click();
  await page.getByText("小安").first().waitFor({ timeout: 15000 });
  const list = (await panel.textContent()) ?? "";
  for (const [what, pattern] of [
    ["two class days of 12 people", /全部有帳號訪客/],
    ["小安 first with 2 of 2", /小安上課 2\/2 堂/],
    ["阿明 missed the second class", /阿明上課 1\/2 堂/],
    ["新同學 never came back on another day", /沒有自己回來練/],
    ["a missed class chip", /沒來/],
  ])
    if (!pattern.test(list)) fail(`${name} 出席紀錄: no ${what}`);
  if (/qa-|example\.invalid|guest\.invalid/.test(list)) fail(`${name} 出席紀錄: an id or address shows`);
  await page.getByRole("button", { name: /^小安/ }).click();
  const detail = (await panel.textContent()) ?? "";
  for (const [what, pattern] of [
    ["the 停損 money coming down", /停損一次會賠的錢，從 \d+\/\d+ 的 [\d.]+ 萬元 降到/],
    ["every class with a 復盤", /每堂課都有寫復盤/],
    ["the practice day", /另外自己回來練了 1 天/],
    ["the days list", /每天的紀錄/],
  ])
    if (!pattern.test(detail)) fail(`${name} 出席紀錄 小安: no ${what}`);
  await page.getByRole("button", { name: "複製給學生（貼到 LINE）" }).click();
  const copied = await page
    .getByText("已複製")
    .waitFor({ timeout: 5000 })
    .then(() => page.evaluate(() => navigator.clipboard.readText()))
    .catch(async () => (await page.locator("textarea").inputValue().catch(() => "")) || "")
    .then((text) => text.replace(/\r\n/g, "\n")); // Windows' clipboard reads back CRLF
  if (!copied.startsWith("小安，這是你最近的練習紀錄：\n・")) fail(`${name} 出席紀錄: the copied message is 「${copied.slice(0, 40)}」`);
  await page.screenshot({ path: `${out}${name}-出席紀錄-seed.png`, fullPage: true });
  await page.getByRole("button", { name: /^阿明/ }).click();
  const ming = (await panel.textContent()) ?? "";
  if (!/沒開自動出場/.test(ming) || !/還抱著股票沒賣/.test(ming)) fail(`${name} 出席紀錄 阿明: the practice day's warnings are missing`);
  notes.push(`${name}: seeded class ok`);
}

const browser = await chromium.launch().catch(() => chromium.launch({ channel: "chrome" }));
for (const viewport of [{ name: "390", width: 390, height: 844 }, { name: "320", width: 320, height: 640 }]) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: state.appBase }).catch(() => {});
  const page = await context.newPage();
  try {
    await page.goto(`${state.appBase}/coach/${open.token}?openExternalBrowser=1`, { waitUntil: "domcontentloaded" });
    await page.getByRole("tablist", { name: "講師平台" }).waitFor({ timeout: 25000 });
    const url = new URL(page.url());
    if (url.pathname !== "/coach") fail(`${viewport.name}: after the link the address is ${url.pathname}`);
    if (page.url().includes(open.token)) fail(`${viewport.name}: the token is still in the address bar`);
    if (!(await page.getByText("石大哥 講師平台").first().isVisible().catch(() => false))) fail(`${viewport.name}: no link label in the header`);
    for (const [tab, expect] of [
      ["今晚上課", /正在練習|走到哪一步/],
      ["全班成績", /損益分布|今天還沒有|還沒有人/],
      ["部位風險", /有成交|還沒有人/],
      ["學生復盤", /篇|還沒有/],
      ["出席紀錄", /只列有帳號的學生/],
      ["歷次上課", /上課日|局|還沒有/],
      ["上課工具", /上課行情/],
    ]) {
      await page.getByRole("tab", { name: tab }).click();
      await page.waitForTimeout(1500);
      const panel = page.getByRole("tabpanel");
      const text = (await panel.textContent().catch(() => "")) ?? "";
      if (!expect.test(text)) fail(`${viewport.name} ${tab}: panel says 「${text.slice(0, 80)}」`);
      if (/@[a-z0-9.-]+\.[a-z]{2,}/i.test(text)) fail(`${viewport.name} ${tab}: an e-mail address shows`);
      const report = await page.evaluate(() => ({
        overflowX: document.documentElement.scrollWidth - innerWidth,
        small: [...document.querySelectorAll("main *")].filter((el) => el.childElementCount === 0 && el.textContent?.trim() && parseFloat(getComputedStyle(el).fontSize) < 12).length,
      }));
      if (report.overflowX > 0) fail(`${viewport.name} ${tab}: scrolls sideways by ${report.overflowX}px`);
      if (report.small) fail(`${viewport.name} ${tab}: ${report.small} text items under 12px`);
      await page.screenshot({ path: `${out}${viewport.name}-${tab}.png`, fullPage: true });
    }
    if (state.coachSeed) await checkSeed(page, viewport.name);
    // The coach session survives a reload (cookie), without the token.
    await page.goto(`${state.appBase}/coach`, { waitUntil: "domcontentloaded" });
    await page.getByRole("tablist", { name: "講師平台" }).waitFor({ timeout: 15000 }).catch(() => fail(`${viewport.name}: /coach does not reopen from the cookie`));
    const live = await page.evaluate(async () => (await fetch("/api/coach/live")).status);
    if (live !== 200) fail(`${viewport.name}: /api/coach/live answers ${live} with the link cookie`);
    notes.push(`${viewport.name}: ok`);
  } catch (error) {
    fail(`${viewport.name}: ${error.message.split("\n")[0]}`);
    await page.screenshot({ path: `${out}${viewport.name}-error.png`, fullPage: true }).catch(() => {});
  }
  await context.close();

  // A closed link, in a fresh browser.
  const fresh = await browser.newContext({ viewport, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  const second = await fresh.newPage();
  await second.goto(`${state.appBase}/coach/${closed.token}`, { waitUntil: "domcontentloaded" });
  await second.getByText("這個講師連結已經關閉").first().waitFor({ timeout: 20000 })
    .catch(() => fail(`${viewport.name}: a closed teacher link does not say so`));
  if (second.url().includes(closed.token)) fail(`${viewport.name}: a closed token stays in the address bar`);
  await second.screenshot({ path: `${out}${viewport.name}-closed.png`, fullPage: true });
  await fresh.close();
}

// 2026-12-07: a 真波 member practises through the partner link on a class day, a student through the class link; the
// teacher's pages count the student and never the member (privacy by default). Counted as differences from before, so
// earlier rounds on the same runtime do not matter. Needs the fixture market data, as desk-truewave does.
{
  const where = "truewave-privacy";
  const passUntil = new Date(stamp + 30 * 86_400_000).toISOString();
  const partnerPass = createClassPass(state.runtime, { id: `qa-coach-truewave-${stamp}`, kind: "partner", label: "真波股研會員", until: passUntil });
  const classPass = createClassPass(state.runtime, { id: `qa-coach-class-${stamp}`, label: "QA 課程", until });
  const desktop = { viewport: { width: 1366, height: 900 } };
  const teacherContext = await browser.newContext(desktop);
  const teacher = await teacherContext.newPage();
  const coachView = async () => {
    const today = await teacher.evaluate(async () => (await (await fetch("/api/coach/session")).json()).today);
    const [live, day] = await teacher.evaluate(async (date) => Promise.all([
      fetch("/api/coach/live").then((response) => response.json()),
      fetch(`/api/coach/day?date=${date}`).then((response) => response.json()),
    ]), today);
    return { people: live.counts?.people, rounds: live.counts?.rounds, dayPeople: day.scores?.people, reviews: day.reflections?.length, day: JSON.stringify(day) };
  };
  /** One fresh phone through `link`: the classroom, a guest from 開始今天的練習, one round started from the plan. */
  const practise = async (link, who) => {
    const context = await browser.newContext(desktop);
    const page = await context.newPage();
    try {
      await page.goto(link, { waitUntil: "domcontentloaded" });
      await page.getByRole("heading", { name: "進入交易教室" }).waitFor({ timeout: 20000 });
      await page.getByRole("checkbox").check();
      await page.getByRole("button", { name: "進入教室" }).click();
      await page.getByRole("link", { name: "開始今天的練習" }).click({ timeout: 20000 });
      await page.locator(".td-picker").first().waitFor({ timeout: 20000 });
      await page.getByRole("button", { name: "用這個計畫開始" }).click();
      let run = null;
      for (let tries = 0; tries < 60 && !run?.id; tries++) {
        await page.waitForTimeout(250);
        run = await page.evaluate(async () => (await (await fetch("/api/morning", { cache: "no-store" })).json()).state).catch(() => null);
      }
      if (!run?.id) fail(`${where}: the ${who}'s round did not start`);
      return run;
    } finally {
      await context.close();
    }
  };
  try {
    await teacher.goto(`${state.appBase}/coach/${open.token}`, { waitUntil: "domcontentloaded" });
    await teacher.getByRole("tablist", { name: "講師平台" }).waitFor({ timeout: 25000 });
    const before = await coachView();
    const member = await practise(`${state.appBase}/join/${partnerPass.token}?from=truewave&watch=2330,3037`, "真波 member");
    if (member && member.via !== "partner") fail(`${where}: the 真波 member's round is not marked (via ${member.via})`);
    const afterMember = await coachView();
    const student = await practise(`${state.appBase}/join/${classPass.token}`, "student");
    if (student && "via" in student) fail(`${where}: the student's round carries a mark (via ${student.via})`);
    const afterStudent = await coachView();
    const delta = (after) => ({ people: after.people - before.people, rounds: after.rounds - before.rounds, dayPeople: after.dayPeople - before.dayPeople, reviews: after.reviews - before.reviews });
    const memberDelta = delta(afterMember);
    const studentDelta = delta(afterStudent);
    notes.push(`${where}: before ${JSON.stringify({ ...before, day: undefined })}, after the 真波 member ${JSON.stringify(memberDelta)}, after the student ${JSON.stringify(studentDelta)}`);
    if (memberDelta.people !== 0 || memberDelta.rounds !== 0 || memberDelta.dayPeople !== 0) fail(`${where}: /coach counts the 真波 member (${JSON.stringify(memberDelta)})`);
    if (studentDelta.people !== 1 || studentDelta.rounds !== 1 || studentDelta.dayPeople !== 1) fail(`${where}: /coach does not count the student once (${JSON.stringify(studentDelta)})`);
    // The teacher's screens: 今晚上課 and 全班成績 after both rounds.
    for (const tab of ["今晚上課", "全班成績"]) {
      await teacher.getByRole("tab", { name: tab }).click();
      await teacher.waitForTimeout(1500);
      await teacher.screenshot({ path: `${out}${where}-${tab}.png`, fullPage: true });
    }
  } catch (error) {
    fail(`${where}: ${error.message.split("\n")[0]}`);
  }
  await teacherContext.close();
}

await browser.close();
writeFileSync(`${out}coach.json`, JSON.stringify({ failures, notes }, null, 1));
for (const line of notes) console.log("note:", line);
if (failures.length) {
  console.log("FAILURES:\n" + failures.join("\n"));
  process.exit(1);
}
console.log("coach: all checks passed");
