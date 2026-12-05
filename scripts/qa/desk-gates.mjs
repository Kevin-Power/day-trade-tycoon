// 三關價 on the desk's 江波圖 (2026-12-06), through a running desk-server and its owner session: the QA fixture (10/22,
// whose day before is 10/21) or real data (desk-server with MARKET_DATA_DIR, read only: this script only reads it).
// It starts a run on the lesson day with the focus stock and 自動出場 (停利 2 檔, 停損 5 檔), buys one lot (so 成本, 停利
// and 停損 crowd the gates, unless an exit sells it before 09:30), replays to 09:30 and checks:
//   1. the run's catalog carries the focus stock's gates, equal to a calculation made here and nowhere else: the day
//      before's file (the newest days/<date> before the lesson, symbols/<code>.json.gz) gunzipped, its highest h and
//      lowest l, the 1.382 formula and the TWSE ticks, all in this script's own code (none when the day before has no
//      file or no trade minute for the stock: then the catalog must have none either).
//   2. the 江波圖 draws them (the canvas's data-levels: 「上關 1250」…): 江波 (±10%), 放大 and K線 all leave out a gate
//      beyond ±10% of the previous close (rulings G1, G2 revised 2026-12-06); each view's scale (data-band) is its
//      own: 0.1 on 江波, none on K線, and on 放大 the smallest ±1/2/3/5/10% holding nine tenths of the revealed highs and lows, the holding's
//      levels and the gates it draws (so a gate left out does not widen it).
//   3. the gate colour is more than SAME_COLOUR apart on one channel from 前高's amber, 昨's gold, the up and down
//      colours, 成本's blue, 均 and both EMAs, and reads on the chart's ground (contrast at least 4.5:1).
//   4. the dash-dot lines are sharp: across the plot's empty future, every pixel of a row the gate colour runs along is
//      one of the chart's own colours (desk-sharpness's rule), at 2x and, in browsers at Chrome's genuine factor, 1.5x,
//      1.25x and 1x.
//   5. no page error. Screenshots of 1440×900, 390×844 and 320×640, each in the system's light and dark scheme, on
//      江波 and 放大 (and K線 at 1440 and 390), go to artifacts/trading-desk-qa/<label>/.
//   6. with another day (the fixture's 10/21, whose day before, 10/14, has only 12 stocks): in a run of its default
//      list exactly the stocks with a file on the day before carry gates; on the desk a stock without one draws no gate
//      on 江波, 放大 or K線 and its chart's name says none, with no page error.
// The runs it starts are given up at the end.
// Usage: node scripts/qa/desk-gates.mjs <label> <proxyPort> [lessonDate code [otherDay]]   (default 2026-10-22 2330)
import { chromium } from "playwright";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { FIXTURE } from "./make-market-fixture.mjs";

const [label = "gates", proxyPort = "18811", date = "2026-10-22", code = "2330", otherDate] = process.argv.slice(2);
const state = JSON.parse(readFileSync(fileURLToPath(new URL(`../../artifacts/trading-desk-qa/server-${proxyPort}.json`, import.meta.url)), "utf8"));
if (!state.appBase || !state.marketData) throw new Error("Restart desk-server.mjs: its state file has no appBase/marketData");
const base = `http://127.0.0.1:${proxyPort}`;
const out = fileURLToPath(new URL(`../../artifacts/trading-desk-qa/${label}/`, import.meta.url));
mkdirSync(out, { recursive: true });
const lesson = `fubon-${date.replaceAll("-", "")}-am`;
const CURSOR = 30;
const BAND = 0.1;
const ZOOM_STEPS = [0.01, 0.02, 0.03, 0.05, BAND];
const GATE_LABELS = ["上關", "中關", "下關"];
// The desk's pixel checks take a pixel within 40 of a colour on every channel as that colour (desk-jiangbo's
// colourCounts): the gate colour must be farther than that from each other line's, so no such check mistakes one for
// the other.
const SAME_COLOUR = 40;
const failures = [];
const results = { lesson, code, source: state.fixture ? "fixture" : "real" };
const fail = (name, message) => failures.push(`${name}: ${message}`);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

// ── This script's own prices: TWSE ticks, nearest tick (half up), the price as the desk prints it ───────────────────
const tickOf = (price) => (price < 10 ? 0.01 : price < 50 ? 0.05 : price < 100 ? 0.1 : price < 500 ? 0.5 : price < 1000 ? 1 : 5);
const toTick = (price) => {
  const tick = tickOf(price);
  return Number((Math.floor(price / tick + 0.5 + 1e-9) * tick).toFixed(2));
};
const printed = (price) => {
  const tick = tickOf(price);
  return price.toFixed(tick >= 1 ? 0 : tick >= 0.1 ? 1 : 2);
};

/** 1. The gates from the day before's file, computed here; none without a day before, a file or a trade minute in it. */
function ownGates() {
  const days = readdirSync(join(state.marketData, "days")).filter((day) => /^\d{4}-\d{2}-\d{2}$/.test(day) && day < date).sort();
  const before = days.at(-1);
  if (!before) return { before: null, gates: null, why: `no day before ${date}` };
  const file = join(state.marketData, "days", before, "symbols", `${code}.json.gz`);
  if (!existsSync(file)) return { before, file, gates: null, why: `${code} has no file on ${before}` };
  const rows = JSON.parse(gunzipSync(readFileSync(file)).toString("utf8")).bars ?? [];
  let high = -Infinity;
  let low = Infinity;
  // Rows [t, o, h, l, c, v, a]; a row without a positive high and low is not a trade minute.
  for (const row of rows) {
    if (!(row[2] > 0 && row[3] > 0)) continue;
    high = Math.max(high, row[2]);
    low = Math.min(low, row[3]);
  }
  if (high === -Infinity) return { before, file, minutes: rows.length, gates: null, why: `${code} has no trade minute on ${before}` };
  const range = high - low;
  return {
    before,
    file,
    minutes: rows.length,
    high,
    low,
    raw: { upper: low + range * 1.382, middle: (high + low) / 2, lower: high - range * 1.382 },
    gates: { upper: toTick(low + range * 1.382), middle: toTick((high + low) / 2), lower: toTick(high - range * 1.382) },
  };
}

// ── The classroom's API as the owner ────────────────────────────────────────────────────────────────────────────────
async function call(action, lessonId = lesson) {
  const response = await fetch(`${base}/api/morning?lesson=${encodeURIComponent(lessonId)}`, action
    ? { method: "POST", headers: { origin: state.appBase, "content-type": "application/json" }, body: JSON.stringify({ ...action, requestId: randomUUID() }) }
    : {});
  const text = await response.text();
  if (response.status !== 200) throw new Error(`/api/morning ${action?.action ?? "GET"}: HTTP ${response.status} ${text.slice(0, 200)}`);
  return JSON.parse(text);
}
async function abandonOpen(lessonId = lesson) {
  for (let round = 0; round < 10; round++) {
    const data = await call(undefined, lessonId);
    if (data.blockedRun)
      await call({ action: "abandon", id: data.blockedRun.id, expectedRevision: data.blockedRun.revision }, data.blockedRun.lessonId);
    else if (data.state && !data.state.completed)
      await call({ action: "abandon", id: data.state.id, expectedRevision: data.state.revision }, lessonId);
    else return data;
  }
  throw new Error("unfinished runs keep coming back");
}
async function advance(run, lessonId = lesson) {
  await sleep(Math.max(0, run.state.nextAdvanceAt - Date.now()) + 30);
  return call({ action: "advance", id: run.state.id, expectedRevision: run.state.revision, view: code }, lessonId);
}

const opened = await abandonOpen();
const offered = state.fixture ? [...FIXTURE.hot].sort() : (opened.picker?.defaults ?? []);
const codes = offered.includes(code) ? offered : [code];
let run = await call({
  action: "start",
  codes,
  plan: {
    exerciseId: "first-order",
    focusCode: code,
    bias: "observe",
    reason: "驗收三關價。",
    entry: "買一張看成本、停利、停損和三關價擠在一起。",
    stop: "檢查完成後放棄這局。",
    exit: { takeProfitTicks: 2, stopLossTicks: 5 },
  },
});
run = await advance(run);
run = await call({ action: "order", id: run.state.id, expectedRevision: run.state.revision, code, side: "buy", lots: 1 });
while (run.state.cursor < CURSOR) run = await advance(run);
const data = await call();
const symbol = data.catalog.symbols.find((item) => item.code === code);
const previous = symbol.previousClose;
const own = ownGates();
results.catalog = { previousClose: previous, gates: symbol.gates ?? null };
results.own = own;
// 1. The catalog's gates against this script's (both none when the day before has no file or trade for the stock).
if (JSON.stringify(symbol.gates ?? null) !== JSON.stringify(own.gates))
  fail("1-catalog", `the catalog says ${JSON.stringify(symbol.gates ?? null)}, the file ${JSON.stringify(own.gates)}${own.why ? ` (${own.why})` : ""}`);
const gates = own.gates;
const all = gates ? GATE_LABELS.map((name, at) => ({ name, price: [gates.upper, gates.middle, gates.lower][at] })).filter((gate) => gate.price > 0) : [];
const within = all.filter((gate) => gate.price <= previous * (1 + BAND) && gate.price >= previous * (1 - BAND));
// K線 too leaves out a gate beyond ±10% (ruling G2 revised 2026-12-06): it would stretch the price range past the day.
const expected = { 江波: within, 放大: within, K線: within };
results.expected = Object.fromEntries(Object.entries(expected).map(([mode, list]) => [mode, list.map((gate) => `${gate.name} ${printed(gate.price)}`)]));
results.beyondBand = all.filter((gate) => !within.includes(gate)).map((gate) => `${gate.name} ${printed(gate.price)}`);
// 放大's scale, this script's own rule: the revealed highs and lows, the holding's levels and the gates drawn.
const held = data.state.positions.find((position) => position.code === code && position.shares > 0);
const zoomOf = (gateList) => {
  const prices = [
    ...(data.state.bars[code] ?? []).flatMap((bar) => [bar.h, bar.l]),
    ...(held ? [held.averageCost, held.exit?.takeProfit, held.exit?.stopLoss] : []),
    ...gateList.map((gate) => gate.price),
  ].filter((price) => Number.isFinite(price) && price > 0);
  const reach = Math.max(0, ...prices.map((price) => Math.abs(price / previous - 1)));
  return ZOOM_STEPS.find((step) => reach <= step * 0.9 + 1e-9) ?? BAND;
};
results.zoomBand = zoomOf(within);
// What 放大 would be if it counted every gate (the brief's first wording, before G1): with a gate beyond ±10% it is ±10%.
results.zoomBandCountingAll = zoomOf(all);
results.holding = held ? { shares: held.shares, averageCost: held.averageCost, exit: held.exit ?? null } : null;

// ── The desk ────────────────────────────────────────────────────────────────────────────────────────────────────────
const browser = await chromium.launch().catch(() => chromium.launch({ channel: "chrome" }));
// The stock's chart (a day with TAIEX has the 大盤 pane's canvas too).
const chartOf = (page) => page.locator('.td-chart canvas[role="img"]').first();
const views = (page) => page.locator('nav[aria-label="看盤分頁"]').first();
async function rest(page) {
  await page
    .waitForFunction(() => {
      const clock = document.querySelector(".td-clock strong")?.textContent?.trim() ?? "";
      const stamp = document.querySelector(".td-hero-stamp")?.textContent ?? "";
      return clock.endsWith(":00") && !stamp.includes("成交 · 歷史重播");
    }, null, { timeout: 10000 })
    .catch(() => {});
  await page.waitForTimeout(600);
}
/**
 * The desk on a new page. `genuine`: a browser of its own at that device scale factor (Chrome's flag, as desk-sharpness):
 * the emulated factor of a context resamples screenshots at 1.25x and 1.5x, which blurs lines that are sharp on screen.
 */
async function open({ width, height, scheme, dpr, phone, lessonId = lesson, focus = code, genuine = false }) {
  let own;
  if (genuine) {
    const args = [`--force-device-scale-factor=${dpr}`, `--window-size=${width},${height}`];
    own = await chromium.launch({ args }).catch(() => chromium.launch({ channel: "chrome", args }));
  }
  const context = genuine
    ? await own.newContext({ viewport: null, colorScheme: scheme })
    : await browser.newContext({ viewport: { width, height }, deviceScaleFactor: dpr, colorScheme: scheme, isMobile: phone, hasTouch: phone });
  if (own) context.close = () => own.close();
  await context.addInitScript(() => localStorage.setItem("day-tycoon-coach-v1", "seen"));
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${base}/morning?lesson=${lessonId}`, { waitUntil: "domcontentloaded" });
  await chartOf(page).waitFor({ timeout: 20000 });
  await page.locator(".td-notice").getByRole("button", { name: "知道了" }).click({ timeout: 3000 }).catch(() => {});
  if (phone) await page.getByRole("navigation", { name: "主要分頁" }).getByRole("button", { name: /行情/ }).first().click({ timeout: 4000 });
  await rest(page);
  const name = (await chartOf(page).getAttribute("aria-label")) ?? "";
  if (!name.includes(` ${focus} `)) {
    await page.locator(`.td-watch-row[data-code="${focus}"]`).first().click({ timeout: 6000 });
    await page.waitForTimeout(500);
  }
  return { context, page, errors };
}
/**
 * Shows a view (江波, 放大 or K線) and waits until the chart is that view (its name: 「江波圖（昨收上下 10%）」,
 * 「…，放大）」 or 「一分鐘K線」) and has painted a scale (data-band); throws when it does not within 5 s.
 */
async function show(page, mode) {
  const button = views(page).getByRole("button", { name: mode, exact: true });
  if ((await button.getAttribute("aria-pressed")) !== "true") await button.click({ timeout: 4000 });
  try {
    await page.waitForFunction(
      (mode) => {
        const canvas = document.querySelector('.td-chart canvas[role="img"]');
        const name = canvas?.getAttribute("aria-label") ?? "";
        const band = canvas?.dataset.band;
        if (mode === "K線") return name.includes("一分鐘K線") && band === "";
        if (mode === "放大") return name.includes("，放大）") && band !== undefined && band !== "";
        return name.includes("江波圖（昨收上下 10%）") && band === "0.1";
      },
      mode,
      { timeout: 5000 },
    );
  } catch {
    const canvas = chartOf(page);
    const name = ((await canvas.getAttribute("aria-label")) ?? "").slice(0, 60);
    throw new Error(`${mode} was not drawn within 5 s (data-band 「${await canvas.getAttribute("data-band")}」, name 「${name}」)`);
  }
  // data-band is written by the paint that follows the view's render.
  await page.waitForTimeout(400);
  const canvas = chartOf(page);
  return {
    band: await canvas.getAttribute("data-band"),
    levels: ((await canvas.getAttribute("data-levels")) ?? "").split("|").filter(Boolean),
    name: (await canvas.getAttribute("aria-label")) ?? "",
  };
}
/** 2. A view's gates, its name and its scale: ±10% on 江波, this script's 放大 step on 放大, none (price range) on K線. */
function compare(tag, mode, drawn) {
  const gatesDrawn = drawn.levels.filter((level) => GATE_LABELS.some((name) => level.startsWith(`${name} `)));
  const want = expected[mode].map((gate) => `${gate.name} ${printed(gate.price)}`);
  if (JSON.stringify(gatesDrawn) !== JSON.stringify(want)) fail(`2-${tag}-${mode}`, `drawn ${gatesDrawn.join(", ") || "no gate"}, expected ${want.join(", ") || "none"}`);
  if (want.length ? !drawn.name.includes(`三關價：${want.join("、")}。`) : drawn.name.includes("三關價"))
    fail(`2-${tag}-${mode}`, `the chart's name does not say its 三關價 (${want.join("、") || "none"})`);
  const wantBand = mode === "K線" ? "" : mode === "江波" ? String(BAND) : String(results.zoomBand);
  if (drawn.band !== wantBand) fail(`2-${tag}-${mode}`, `the scale is 「${drawn.band}」, expected 「${wantBand}」`);
  return { band: drawn.band, levels: drawn.levels };
}

// 3. The colours.
async function colours(page) {
  return chartOf(page).evaluate((element) => {
    const style = getComputedStyle(element);
    const read = (name) => style.getPropertyValue(name).trim();
    return {
      bg: read("--color-bg"),
      gate: read("--color-gate"),
      warn: read("--color-warn"),
      tape: read("--color-tape"),
      up: read("--color-up"),
      down: read("--color-down"),
      accent: read("--td-accent"),
      vwap: read("--color-vwap"),
      emaFast: read("--color-ema-fast"),
      emaSlow: read("--color-ema-slow"),
      grid: read("--color-border"),
      muted: read("--color-muted"),
    };
  });
}
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const apart = (a, b) => Math.max(...rgb(a).map((value, i) => Math.abs(value - rgb(b)[i])));
const luminance = (hex) =>
  rgb(hex)
    .map((value) => value / 255)
    .map((value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4))
    .reduce((sum, value, i) => sum + value * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a, b) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

/** 4. Soft pixels in the rows the gate colour runs along, across the empty future of the plot. */
async function gateRowsSoft(page, png, palette, gate, x0f, x1f) {
  return page.evaluate(
    async ({ b64, palette, gate, x0f, x1f }) => {
      const image = new Image();
      image.src = "data:image/png;base64," + b64;
      await image.decode();
      const surface = document.createElement("canvas");
      surface.width = image.width;
      surface.height = image.height;
      const ctx = surface.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(image, 0, 0);
      const data = ctx.getImageData(0, 0, image.width, image.height).data;
      const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
      const colours = palette.map(rgb);
      const line = rgb(gate);
      const at = (x, y) => data.slice((y * image.width + x) * 4, (y * image.width + x) * 4 + 3);
      const distance = (p, c) => Math.max(Math.abs(c[0] - p[0]), Math.abs(c[1] - p[1]), Math.abs(c[2] - p[2]));
      const x0 = Math.round(image.width * x0f);
      const x1 = Math.round(image.width * x1f);
      let rows = 0;
      let soft = 0;
      for (let y = 0; y < image.height; y++) {
        let onLine = 0;
        for (let x = x0; x < x1; x++) if (distance(at(x, y), line) <= 6) onLine++;
        if (onLine < 3) continue;
        rows++;
        for (let x = x0; x < x1; x++) if (Math.min(...colours.map((c) => distance(at(x, y), c))) > 6) soft++;
      }
      return { rows, soft };
    },
    { b64: png.toString("base64"), palette, gate, x0f, x1f },
  );
}

const sizes = [
  { tag: "1440", width: 1440, height: 900, dpr: 2, phone: false, modes: ["江波", "放大", "K線"] },
  { tag: "390", width: 390, height: 844, dpr: 3, phone: true, modes: ["放大", "江波", "K線"] },
  { tag: "320", width: 320, height: 640, dpr: 2, phone: true, modes: ["放大", "江波"] },
];
results.views = {};
for (const scheme of ["light", "dark"]) {
  for (const size of sizes) {
    const tag = `${size.tag}-${scheme}`;
    const session = await open({ ...size, scheme });
    try {
      const view = {};
      for (const mode of size.modes) {
        const drawn = await show(session.page, mode);
        view[mode] = compare(tag, mode, drawn);
        await session.page.screenshot({ path: `${out}${tag}-${mode}.png` });
        // The chart as drawn, at device pixels: on a short phone part of it is below the fold, under the trade bar.
        const drawnPng = await chartOf(session.page).evaluate((canvas) => canvas.toDataURL("image/png"));
        writeFileSync(`${out}${tag}-${mode}-chart.png`, Buffer.from(drawnPng.split(",")[1], "base64"));
      }
      if (size.tag === "1440") {
        const palette = await colours(session.page);
        view.palette = palette;
        if (scheme === "light") {
          const others = { 前高: palette.warn, 昨: palette.tape, up: palette.up, down: palette.down, 成本: palette.accent, 均: palette.vwap, EMA11: palette.emaFast, EMA24: palette.emaSlow };
          results.colour = {
            gate: palette.gate,
            apart: Object.fromEntries(Object.entries(others).map(([name, hex]) => [name, apart(palette.gate, hex)])),
            contrast: Number(contrast(palette.gate, palette.bg).toFixed(2)),
          };
          for (const [name, distance] of Object.entries(results.colour.apart))
            if (distance <= SAME_COLOUR) fail("3-colour", `the gate colour ${palette.gate} is ${distance} from ${name}'s`);
          if (results.colour.contrast < 4.5) fail("3-colour", `the gate colour reads ${results.colour.contrast}:1 on the chart`);
        } else if (palette.gate !== results.views["1440-light"]?.palette?.gate || palette.bg !== results.views["1440-light"]?.palette?.bg)
          fail("3-colour", "the desk's chart colours differ between the light and dark system schemes");
        // 4. Sharp dashes on 江波 at 2x (this page) and at 1.5x, 1.25x and 1x (a browser each at that factor).
        await show(session.page, "江波");
        const sharp = [];
        for (const ratio of [2, 1.5, 1.25, 1]) {
          let page = session.page;
          let extra;
          if (ratio !== size.dpr) {
            extra = await open({ ...size, scheme, dpr: ratio, genuine: true });
            page = extra.page;
            await show(page, "江波");
          }
          const png = await chartOf(page).screenshot();
          if (ratio !== size.dpr) writeFileSync(`${out}${tag}-江波-chart-${ratio}x.png`, png);
          // From after the line's 09:30 to before the right-edge labels (from about 0.77 of the width at 1440): a label's
          // anti-aliased text is not a dash, and at ±10% a crowded 停損 label can sit on its own row (real 12/04 2330 at
          // 1.25x and 1.5x, where 中關 shares that row).
          const rows = await gateRowsSoft(page, png, [palette.bg, palette.grid, palette.gate, palette.up, palette.down, palette.tape, palette.warn, palette.muted, palette.accent], palette.gate, 0.45, 0.72);
          sharp.push({ ratio, ...rows });
          // No gate within ±10% (all beyond it): no gate row to look at, and none may appear.
          if ((expected.江波.length ? rows.rows === 0 : rows.rows > 0) || rows.soft > 0) fail("4-sharp", `${tag} at ${ratio}x: ${JSON.stringify(rows)}`);
          if (extra) {
            if (extra.errors.length) fail("5-errors", `${tag} ${ratio}x: ${extra.errors.join("; ")}`);
            await extra.context.close();
          }
        }
        view.sharp = sharp;
      }
      results.views[tag] = view;
      if (session.errors.length) fail("5-errors", `${tag}: ${session.errors.join("; ")}`);
    } catch (error) {
      fail(`desk-${tag}`, error.message.split("\n")[0]);
    } finally {
      await session.context.close();
    }
  }
}
// 6. Another day: exactly its stocks with a file on the day before carry gates; one without draws none, with no error.
if (otherDate) {
  const other = `fubon-${otherDate.replaceAll("-", "")}-am`;
  try {
    const before = readdirSync(join(state.marketData, "days")).filter((day) => /^\d{4}-\d{2}-\d{2}$/.test(day) && day < otherDate).sort().at(-1);
    const onDayBefore = (stock) => Boolean(before) && existsSync(join(state.marketData, "days", before, "symbols", `${stock}.json.gz`));
    const codes = (await abandonOpen(other)).picker?.defaults ?? [];
    const missing = codes.find((stock) => !onDayBefore(stock));
    const focus = missing ?? codes[0];
    let otherRun = await call({
      action: "start",
      codes,
      plan: { exerciseId: "first-order", focusCode: focus, bias: "observe", reason: "驗收前一天沒有這檔的三關價。", entry: "不下單。", stop: "檢查完成後放棄這局。" },
    }, other);
    while (otherRun.state.cursor < 5) otherRun = await advance(otherRun, other);
    const catalog = (await call(undefined, other)).catalog;
    const wrong = catalog.symbols.filter((symbol) => Boolean(symbol.gates) !== onDayBefore(symbol.code)).map((symbol) => symbol.code);
    results.otherDay = {
      lesson: other,
      before,
      stocks: catalog.symbols.length,
      withGates: catalog.symbols.filter((symbol) => symbol.gates).length,
      withoutDayBefore: catalog.symbols.filter((symbol) => !onDayBefore(symbol.code)).map((symbol) => symbol.code),
      focus,
    };
    if (wrong.length) fail("6-other-day", `gates do not follow the day before's files for ${wrong.join(", ")}`);
    if (!missing) results.otherDay.desk = "skipped: every stock of the day is on the day before";
    else {
      const session = await open({ width: 1440, height: 900, scheme: "dark", dpr: 1, phone: false, lessonId: other, focus });
      try {
        for (const mode of ["江波", "放大", "K線"]) {
          const drawn = await show(session.page, mode);
          results.otherDay[mode] = drawn.levels;
          if (!drawn.name.includes(` ${focus} `)) fail("6-other-day", `the chart shows 「${drawn.name.slice(0, 40)}」, not ${focus}`);
          if (drawn.levels.some((level) => GATE_LABELS.some((name) => level.startsWith(`${name} `))) || drawn.name.includes("三關價"))
            fail("6-other-day", `${focus} (not on ${before}) draws ${drawn.levels.join(", ")} on ${mode}`);
          await session.page.screenshot({ path: `${out}no-day-before-${focus}-${mode}.png` });
        }
        if (session.errors.length) fail("6-other-day", `page errors: ${session.errors.join("; ")}`);
      } finally {
        await session.context.close();
      }
    }
    await abandonOpen(other);
  } catch (error) {
    fail("6-other-day", error.message.split("\n")[0]);
  }
}
await browser.close();
await abandonOpen().catch((error) => fail("cleanup", error.message));
writeFileSync(`${out}gates.json`, JSON.stringify({ results, failures }, null, 2));
console.log(JSON.stringify({ lesson, code, catalog: results.catalog, own: { before: own.before, high: own.high, low: own.low, raw: own.raw, gates: own.gates }, expected: results.expected, zoomBand: results.zoomBand, zoomBandCountingAll: results.zoomBandCountingAll, beyondBand: results.beyondBand, colour: results.colour }, null, 1));
if (failures.length) {
  console.log(`FAILURES:\n${failures.join("\n")}`);
  process.exitCode = 1;
} else console.log("All 三關價 checks passed.");
