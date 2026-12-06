import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { gzipSync } from "node:zlib";
import type { MarketBarRow } from "../market-days.server.ts";
import { roundToTick } from "../market/ticks.ts";
import { MorningError } from "../morning-engine.ts";
import {
  FIRST_LESSON_DAY,
  NEGATIVE_RETRY_MS,
  TRADE_CACHE_LIMIT,
  buildRunSource,
  cachedTradeCount,
  classFocusStock,
  clearLessonCaches,
  lessonDayBreakouts,
  lessonIdFor,
  lessonPicker,
  listLessonDays,
  newestDayStocks,
  parseLessonId,
  runBookCell,
  setLessonClock,
  setTradeCacheLimit,
  truewaveChoice,
} from "./daily-lessons.server.ts";
import type { TradeRow } from "./trades.ts";

// A small market-data folder made in code: root index.json, days/ (index, 1-minute bars, manifest), ticks/
// (manifest, trades), taiex/, radar/ and books/, in the formats tools/fubon-daily writes.

async function fixture(run: (dir: string) => Promise<void>) {
  clearLessonCaches();
  const dir = await mkdtemp(join(tmpdir(), "daily-lessons-test-"));
  try {
    await run(dir);
  } finally {
    clearLessonCaches();
    await rm(dir, { recursive: true, force: true });
  }
}
const put = async (dir: string, path: string, content: string | Buffer) => {
  await mkdir(join(dir, path, ".."), { recursive: true });
  await writeFile(join(dir, path), content);
};
const putGz = (dir: string, path: string, value: unknown) => put(dir, path, gzipSync(JSON.stringify(value)));
const sha256 = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");

const NAMES: Record<string, string> = {
  "2330": "台積電", "2317": "鴻海", "2454": "聯發科", "2603": "長榮", "1101": "台泥", "2002": "中鋼", "2881": "富邦金",
  "2882": "國泰金", "2883": "凱基金", "2886": "兆豐金", "2891": "中信金", "6488": "環球晶", "00878": "國泰永續高股息",
};

type Stock = {
  code: string;
  name?: string;
  referencePrice?: number;
  close?: number;
  change?: number;
  tradeValue?: number;
  /** Lots traded that day (the day list's tradeVolume); 10 by default. */
  tradeVolume?: number;
  disposition?: boolean;
  /** Morning trades; by default two, in the first two minutes. */
  trades?: TradeRow[];
  /** The 1-minute bars; by default made from the trades, so the two agree. */
  bars?: MarketBarRow[];
  /** The ticks manifest's flag (the trades file is written either way). */
  complete?: boolean;
};

const defaultTrades = (price: number): TradeRow[] => [
  [1_000, price, 2, price - 0.5, price],
  [61_000, price + 0.5, 3, price, price + 0.5],
];

function barsFrom(trades: readonly TradeRow[]): MarketBarRow[] {
  const minutes = new Map<number, TradeRow[]>();
  for (const trade of trades) {
    const minute = Math.floor(trade[0] / 60_000);
    minutes.set(minute, [...(minutes.get(minute) ?? []), trade]);
  }
  return [...minutes.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([minute, rows]) => {
      const prices = rows.map((row) => row[1]);
      const volume = rows.reduce((sum, row) => sum + row[2], 0);
      const value = rows.reduce((sum, row) => sum + row[1] * row[2], 0);
      return [minute * 60, prices[0], Math.max(...prices), Math.min(...prices), prices[prices.length - 1], volume, value / volume];
    });
}

const taiexPoints = () => Array.from({ length: 1081 }, (_, step) => [step * 5, 20_000 + step]);

async function addToIndex(dir: string, entry: Record<string, unknown>) {
  let index: { schema: number; days: Record<string, unknown>[] } = { schema: 1, days: [] };
  try {
    index = JSON.parse(await readFile(join(dir, "index.json"), "utf8"));
  } catch {
    // first day of the folder
  }
  index.days = [...index.days.filter((day) => day.date !== entry.date), entry];
  await put(dir, "index.json", JSON.stringify(index));
}

async function writeDay(dir: string, date: string, stocks: Stock[], options: { coverage?: string; ticks?: boolean; taiex?: boolean } = {}) {
  const coverage = options.coverage ?? "full-market";
  const symbols = stocks.map((stock) => {
    const referencePrice = stock.referencePrice ?? 100;
    const close = stock.close ?? referencePrice + 1;
    return {
      code: stock.code,
      name: stock.name ?? NAMES[stock.code] ?? `股${stock.code}`,
      referencePrice,
      close,
      change: stock.change ?? close - referencePrice,
      tradeVolume: stock.tradeVolume ?? 10,
      tradeValue: stock.tradeValue ?? 1_000_000,
      disposition: stock.disposition ?? false,
      bars: 2,
    };
  });
  await put(dir, `days/${date}/index.json`, JSON.stringify({ schema: 1, date, coverage, volumeUnit: "lot", symbols }));
  for (const stock of stocks) {
    const trades = stock.trades ?? defaultTrades(stock.referencePrice ?? 100);
    const afternoonBar: MarketBarRow = [7_200, 1, 1, 1, 1, 1, 1];
    await putGz(dir, `days/${date}/symbols/${stock.code}.json.gz`, {
      schema: 1, code: stock.code, date, volumeUnit: "lot", bars: [...(stock.bars ?? barsFrom(trades)), afternoonBar],
    });
    if (options.ticks === false) continue;
    await putGz(dir, `ticks/${date}/symbols/${stock.code}.json.gz`, {
      schema: 1, code: stock.code, date, sizeUnit: "lot", fields: ["msAfter0900", "price", "size", "bid", "ask"],
      trades: [...trades, [7_200_000, 1, 1, null, null]], afterHours: [],
    });
  }
  if (options.ticks !== false) {
    await put(dir, `ticks/${date}/manifest.json`, JSON.stringify({
      schema: 1, date, sizeUnit: "lot", symbols: stocks.map((stock) => ({ code: stock.code, complete: stock.complete !== false })),
    }));
  }
  if (options.taiex) await put(dir, `taiex/${date}/points.json`, JSON.stringify({ schema: 1, date, previousClose: 20_000, points: taiexPoints() }));
  const manifest = JSON.stringify({ schema: 1, date, coverage, codes: stocks.map((stock) => stock.code) });
  await put(dir, `days/${date}/manifest.json`, manifest);
  await addToIndex(dir, { date, coverage, symbols: stocks.length, manifestSha256: sha256(manifest), publishedAt: `${date}T17:10:00+08:00` });
}

const putRadar = (dir: string, date: string, codes: string[]) =>
  put(dir, `radar/${date}.json`, JSON.stringify({
    schema: 1, date, kind: "當沖", fetchedAt: `${date}T19:00:00+08:00`, sha256: "x",
    symbols: codes.map((code) => ({ code, name: NAMES[code] ?? `股${code}` })),
  }));

async function putBooks(dir: string, date: string, sizeUnit: string, files: Record<string, { rows: unknown[]; gaps: unknown[] }>) {
  await put(dir, `books/${date}/manifest.json`, JSON.stringify({ schema: 1, date, sizeUnit, symbols: Object.keys(files).map((code) => ({ code })) }));
  for (const [code, file] of Object.entries(files)) {
    await putGz(dir, `books/${date}/symbols/${code}.json.gz`, { schema: 1, code, date, sizeUnit: "unverified", keyEvery: 60_000, ...file });
  }
}

const SIX: Stock[] = [
  { code: "2330", referencePrice: 1000, tradeValue: 9_000_000 },
  { code: "2317", referencePrice: 200, tradeValue: 8_000_000 },
  { code: "2454", referencePrice: 1200, tradeValue: 7_000_000 },
  { code: "2603", referencePrice: 180, tradeValue: 6_000_000 },
  { code: "1101", referencePrice: 30, tradeValue: 5_000_000 },
  { code: "2002", referencePrice: 20, tradeValue: 4_000_000 },
];
const NO_LIST = "前一交易日沒有熱門當沖名單，改用成交值前 20 名，先挑成交量 1 萬張以上、股價 2,000 元以下";
const isConflict = (code: string) => (error: unknown) =>
  error instanceof MorningError && error.status === 409 && error.message.includes(code);

test("lesson ids are fubon-YYYYMMDD-am and nothing else parses", () => {
  assert.equal(FIRST_LESSON_DAY, "2026-10-21");
  assert.equal(lessonIdFor("2026-10-27"), "fubon-20261027-am");
  assert.equal(parseLessonId("fubon-20261027-am"), "2026-10-27");
  for (const id of [
    "fubon-20261027-day", "fubon-2026102-am", "morning-20261006-v1-ce4a95ce69f1", "fubon-20261332-am", "fubon-20260230-am",
    " fubon-20261027-am", "fubon-20261027-am ", "", "fubon--am",
  ]) {
    assert.equal(parseLessonId(id), null, id);
  }
});

test("listLessonDays excludes days before 10/21, selected coverage, missing ticks, fewer than 5 stocks", () => fixture(async (dir) => {
  const five = SIX.slice(0, 5);
  await writeDay(dir, "2026-10-20", five); // before the first lesson day
  await writeDay(dir, "2026-10-21", five);
  await writeDay(dir, "2026-10-22", five, { coverage: "selected" });
  await writeDay(dir, "2026-10-26", five, { ticks: false });
  // Four practisable: each other stock fails one rule, so any rule left out would make it five.
  await writeDay(dir, "2026-10-27", [
    ...SIX.slice(0, 4),
    { ...SIX[4], complete: false },
    { code: "6488", tradeValue: 9_500_000 }, // 上櫃
    { code: "2002", trades: [] }, // no trade in the morning
    { code: "00878" }, // not a 4-digit code
  ]);
  await writeDay(dir, "2026-10-28", SIX);
  assert.deepEqual(await listLessonDays(dir), ["2026-10-28", "2026-10-21"]);
  assert.deepEqual(await listLessonDays(dir), ["2026-10-28", "2026-10-21"]); // cached answers are the same
  assert.deepEqual(await listLessonDays(""), []);
  for (const date of ["2026-10-20", "2026-10-22", "2026-10-26", "2026-10-27", "2026-10-29", "../2026-10-28"]) {
    assert.equal(await lessonPicker(dir, date, { guest: false }), null, date);
  }
  assert.equal(await lessonPicker("", "2026-10-28", { guest: false }), null);
  await assert.rejects(buildRunSource(dir, "2026-10-27", ["2330"]), (error) => error instanceof MorningError && error.status === 400);
}));

test("picker never includes close, change or tradeValue of the lesson day", () => fixture(async (dir) => {
  await writeDay(dir, "2026-10-27", SIX.map((stock, index) => ({ ...stock, tradeValue: 111_000_000 + index })));
  await writeDay(dir, "2026-10-28", [
    ...SIX.slice(1),
    { code: "2330", referencePrice: 1000, close: 1234.5, change: 234.5, tradeValue: 987_654_321 },
    { code: "2881", referencePrice: 60, close: 61.25, change: 1.25, tradeValue: 55_555_555 }, // not traded the day before
  ]);
  const picker = (await lessonPicker(dir, "2026-10-28", { guest: false }))!;
  const json = JSON.stringify(picker);
  for (const hidden of ["1234.5", "234.5", "987654321", "61.25", "55555555", '"close"', '"change"', '"tradeValue"', '"rank"']) {
    assert.equal(json.includes(hidden), false, hidden);
  }
  assert.deepEqual(Object.keys(picker).sort(), ["booksAvailable", "date", "defaults", "focus", "lessonId", "note", "symbols", "taiexAvailable"]);
  assert.equal(picker.lessonId, "fubon-20261028-am");
  assert.equal(picker.date, "2026-10-28");
  assert.deepEqual(picker.symbols.map((symbol) => symbol.code), ["1101", "2002", "2317", "2330", "2454", "2603", "2881"]);
  for (const symbol of picker.symbols) {
    assert.deepEqual(Object.keys(symbol).sort(), ["code", "disposition", "name", "previousValue", "referencePrice"]);
  }
  assert.deepEqual(picker.symbols.find((symbol) => symbol.code === "2330"), {
    code: "2330", name: "台積電", referencePrice: 1000, previousValue: 111_000_000, disposition: false,
  });
  assert.equal(picker.symbols.find((symbol) => symbol.code === "2881")!.previousValue, null);
  // The day's default (up to 20, here all seven) goes out as codes: no rank, no amount. The recommended 主角股 comes
  // first (2026-11-29; no 過前高 anywhere here, so the most traded), the rest in code order.
  assert.deepEqual(picker.defaults, ["2330", "1101", "2002", "2317", "2454", "2603", "2881"]);
  assert.deepEqual(picker.focus, { code: "2330", by: "recommended" });
  assert.deepEqual(picker.note, { title: NO_LIST, detail: null });
  assert.equal(picker.taiexAvailable, false);
  assert.equal(picker.booksAvailable, false);
  await put(dir, "taiex/2026-10-28/points.json", JSON.stringify({ schema: 1, date: "2026-10-28", previousClose: 20_000, points: taiexPoints() }));
  assert.equal((await lessonPicker(dir, "2026-10-28", { guest: false }))!.taiexAvailable, true);
}));

test("picker defaults: radar list, OTC counted, guest gets the top without radar fields", () => fixture(async (dir) => {
  await writeDay(dir, "2026-10-27", SIX);
  await writeDay(dir, "2026-10-28", [...SIX.slice(0, 5), { ...SIX[5], complete: false }]); // 2002 not practisable
  await putRadar(dir, "2026-10-22", ["1101"]); // older
  await putRadar(dir, "2026-10-27", ["2454", "6488", "2330", "2454", "2002", "9999"]);
  await putRadar(dir, "2026-10-28", ["2603"]); // the lesson day's own list is never used

  const member = (await lessonPicker(dir, "2026-10-28", { guest: false }))!;
  assert.deepEqual(member.defaults, ["2330", "2454"]);
  assert.deepEqual(member.note, {
    title: "預設：前一交易日熱門當沖股（10/27 盤後）",
    detail: "名單 5 檔：上櫃 1 檔不在教材範圍，另 2 檔這天沒有可練習的資料",
  });

  const guest = (await lessonPicker(dir, "2026-10-28", { guest: true }))!;
  assert.deepEqual(guest.defaults, ["2330", "1101", "2317", "2454", "2603"]);
  assert.deepEqual(guest.note, { title: "預設：成交值前 20 名，先挑成交量 1 萬張以上、股價 2,000 元以下", detail: null });
  assert.deepEqual(guest.symbols, member.symbols);
  const json = JSON.stringify(guest);
  for (const hidden of ["radar", "Radar", "2026-10-27", "10/27", "20261027", "名單", "當沖", "盤後", "檔", "6488", "9999"]) {
    assert.equal(json.includes(hidden), false, hidden);
  }

  // A list with another full-market day between it and the lesson is stale: the top again (all six here).
  await rm(join(dir, "radar/2026-10-28.json"));
  await writeDay(dir, "2026-10-29", SIX);
  const stale = (await lessonPicker(dir, "2026-10-29", { guest: false }))!;
  assert.deepEqual(stale.note, { title: NO_LIST, detail: null });
  assert.deepEqual(stale.defaults, ["2330", "1101", "2002", "2317", "2454", "2603"]);
}));

test("the default skips disposition and unpractisable", () => fixture(async (dir) => {
  const trades = defaultTrades(100);
  const wrongBars = barsFrom(trades).map((bar): MarketBarRow => [bar[0], bar[1], bar[2], bar[3], bar[4], bar[5] + 4, bar[6]]);
  await writeDay(dir, "2026-10-28", [
    { code: "2330", tradeValue: 90, disposition: true },
    { code: "2317", tradeValue: 80, complete: false },
    { code: "2454", tradeValue: 70, trades: [] }, // no trade in the morning
    { code: "2603", tradeValue: 65, trades, bars: wrongBars }, // bars and trades disagree
    { code: "6488", tradeValue: 60 }, // 上櫃
    { code: "1101", tradeValue: 50 },
    { code: "2002", tradeValue: 40 },
    { code: "2881", tradeValue: 30 },
    { code: "2882", tradeValue: 20 },
    { code: "2886", tradeValue: 15 },
    { code: "2891", tradeValue: 10 },
  ]);
  const picker = (await lessonPicker(dir, "2026-10-28", { guest: false }))!;
  assert.deepEqual(picker.defaults, ["1101", "2002", "2881", "2882", "2886", "2891"]);
  assert.deepEqual(picker.note, { title: NO_LIST, detail: null });
  // A 處置 stock can still be picked by hand; one whose data turned out not to agree is no longer offered.
  assert.deepEqual(picker.symbols.map((symbol) => symbol.code), ["1101", "2002", "2330", "2881", "2882", "2886", "2891"]);
  assert.equal(picker.symbols.find((symbol) => symbol.code === "2330")!.disposition, true);
}));

// 2026-11-02, the owner: no thin, dear stock such as 川湖 among the defaults; beginners trade stocks of about 1,000 元
// with tens of thousands of lots (欣興、臻鼎), and twenty of them, not five.
test("the default without a list: 20 stocks, 10,000 lots or more at 2,000 元 or less first, then by turnover", () => fixture(async (dir) => {
  // Twenty-one easy stocks (2301–2321) and three the turnover ranks higher: dear, thin, and one just over each line.
  const easy = (count: number): Stock[] => Array.from({ length: count }, (_, index) => ({
    code: String(2301 + index), referencePrice: 1_000, tradeVolume: 30_000, tradeValue: 50_000_000 - index,
  }));
  const hard: Stock[] = [
    { code: "2059", referencePrice: 9_400, tradeVolume: 1_500, tradeValue: 90_000_000 }, // 川湖: dear and thin
    { code: "3008", referencePrice: 2_005, tradeVolume: 40_000, tradeValue: 80_000_000 }, // 5 元 too dear
    { code: "3034", referencePrice: 2_000, tradeVolume: 9_999, tradeValue: 70_000_000 }, // 1 lot too thin
  ];
  await writeDay(dir, "2026-10-28", [...hard, ...easy(21)]);
  const full = (await lessonPicker(dir, "2026-10-28", { guest: true }))!;
  assert.deepEqual(full.defaults, easy(20).map((stock) => stock.code));
  // Exactly on the lines counts as easy: 10,000 lots, 2,000 元.
  await writeDay(dir, "2026-10-29", [...hard, { code: "2330", referencePrice: 2_000, tradeVolume: 10_000, tradeValue: 1 }, ...easy(18)]);
  const onTheLines = (await lessonPicker(dir, "2026-10-29", { guest: true }))!;
  assert.equal(onTheLines.defaults.includes("2330"), true);
  // Fewer than twenty easy ones: the rest by turnover fill the twenty (川湖 first, it has the most turnover). The
  // most traded easy one opens the list as the 主角股 (no 過前高 in these two-trade mornings).
  assert.deepEqual(onTheLines.defaults, ["2301", ...[...easy(18).map((stock) => stock.code), "2059", "2330"].sort().filter((code) => code !== "2301")]);
}));

test("buildRunSource rejects a code whose ticks disagree with bars", () => fixture(async (dir) => {
  const trades = defaultTrades(50);
  const wrongVolume = barsFrom(trades).map((bar, index): MarketBarRow => (index === 1 ? [bar[0], bar[1], bar[2], bar[3], bar[4], bar[5] + 1, bar[6]] : bar));
  const wrongPrice = barsFrom(trades).map((bar, index): MarketBarRow => (index === 0 ? [bar[0], bar[1], bar[2] + 0.5, bar[3], bar[4], bar[5], bar[6]] : bar));
  await writeDay(dir, "2026-10-28", [
    ...SIX,
    // Twenty-one stocks with more turnover fill the default, so the picker never strict-checks the two below.
    ...Array.from({ length: 15 }, (_, index): Stock => ({ code: String(2301 + index), tradeValue: 100 + index })),
    { code: "2882", referencePrice: 50, tradeValue: 2, trades, bars: wrongVolume },
    { code: "2883", referencePrice: 50, tradeValue: 1, trades, bars: wrongPrice },
    { code: "6488", tradeValue: 3 },
  ]);
  // The picker's quick check (bars with volume in the morning) offers them; the strict one at the start does not.
  const before = (await lessonPicker(dir, "2026-10-28", { guest: false }))!;
  assert.ok(before.symbols.some((symbol) => symbol.code === "2882"));
  await assert.rejects(buildRunSource(dir, "2026-10-28", ["2330", "2882"]), (error: unknown) => {
    assert.ok(error instanceof MorningError);
    assert.equal(error.status, 409);
    assert.equal(error.message, "這幾檔這天的資料對不起來：2882，請改選其他股票");
    return true;
  });
  await assert.rejects(buildRunSource(dir, "2026-10-28", ["2883", "2330", "2882"]), (error: unknown) => {
    assert.ok(error instanceof MorningError);
    assert.equal(error.message, "這幾檔這天的資料對不起來：2883、2882，請改選其他股票");
    return true;
  });
  await assert.rejects(buildRunSource(dir, "2026-10-28", ["6488"]), isConflict("6488")); // 上櫃 is never practisable
  const after = (await lessonPicker(dir, "2026-10-28", { guest: false }))!;
  assert.equal(after.symbols.some((symbol) => symbol.code === "2882" || symbol.code === "2883"), false);
  // The code list itself: 1 to 80 distinct 4-digit codes.
  for (const codes of [[], ["2330", "2330"], Array.from({ length: 81 }, (_, index) => String(1000 + index)), ["../2330"]]) {
    await assert.rejects(buildRunSource(dir, "2026-10-28", codes), (error) => error instanceof MorningError && error.status === 400);
  }
}));

test("buildRunSource bars start at first trade; previous5CloseMean null with <5 days", () => fixture(async (dir) => {
  const lateTrades: TradeRow[] = [[750_000, 60.5, 4, 60, 60.5], [751_000, 60.6, 1, 60.5, 60.6], [2_000_000, 61, 2, 60.9, 61]];
  const late: Stock = { code: "2881", referencePrice: 60, tradeValue: 1, trades: lateTrades };
  for (const [date, close] of [["2026-10-16", 10], ["2026-10-19", 20], ["2026-10-20", 30]] as const) {
    await writeDay(dir, date, SIX.map((stock) => ({ ...stock, close })));
  }
  await writeDay(dir, "2026-10-21", [...SIX.map((stock) => ({ ...stock, close: 40 })), late], { taiex: true });

  const source = await buildRunSource(dir, "2026-10-21", ["2881", "2330"]);
  assert.deepEqual(source.catalog, {
    lessonId: "fubon-20261021-am",
    title: "10/21 早盤",
    date: "2026-10-21",
    start: "09:00",
    end: "10:30",
    maxCursor: 90,
    symbols: [
      { code: "2881", name: "富邦金", previousClose: 60, previous5CloseMean: null, gates: null },
      // 10/20 is a full-market day with 2330 (bars 1000–1000.5 plus the fixture's 1-yuan afternoon bar), not with 2881.
      { code: "2330", name: "台積電", previousClose: 1000, previous5CloseMean: null, gates: { upper: 1380, middle: 501, lower: 0 } },
    ],
    context: [],
    strategy: [],
    notices: [],
    videoUrl: null,
    volumeUnit: "lot",
    booksAvailable: false,
  });
  // Nothing before the first trade (09:12:30); a quiet minute after it is flat at the last price with volume 0.
  const bars = source.bars["2881"];
  const average = barsFrom(lateTrades)[0][6];
  assert.equal(bars.length, 90 - 12);
  assert.deepEqual(bars[0], { t: 720, o: 60.5, h: 60.6, l: 60.5, c: 60.6, v: 5, a: average });
  assert.deepEqual(bars[1], { t: 780, o: 60.6, h: 60.6, l: 60.6, c: 60.6, v: 0, a: average });
  assert.equal(bars.at(-1)!.t, 89 * 60);
  assert.deepEqual(source.trades["2881"], lateTrades); // the morning only
  assert.equal(source.bars["2330"][0].t, 0);
  assert.equal(source.booksAvailable, false);
  assert.match(source.sourceHash, /^[0-9a-f]{64}$/);
  assert.equal(source.index!.bars.length, 90);
  assert.equal(source.index!.previousClose, 20_000);

  // 10/22 is a selected day, so 10/27 has four full-market days before it: still no mean.
  await writeDay(dir, "2026-10-22", SIX, { coverage: "selected" });
  await writeDay(dir, "2026-10-27", [...SIX, late]);
  let later = await buildRunSource(dir, "2026-10-27", ["2330", "2881"]);
  assert.deepEqual(later.catalog.symbols.map((symbol) => symbol.previous5CloseMean), [null, null]);
  assert.equal("index" in later, false); // no TAIEX that day
  // A fifth earlier full-market day: the mean of the five closes; 2881 was not in all five, so none.
  await writeDay(dir, "2026-10-15", SIX.map((stock) => ({ ...stock, close: 50 })));
  later = await buildRunSource(dir, "2026-10-27", ["2330", "2881"]);
  assert.deepEqual(later.catalog.symbols.map((symbol) => symbol.previous5CloseMean), [30, null]);
  assert.equal(later.catalog.title, "10/27 早盤");
}));

test("buildRunSource gives gates from the previous day", () => fixture(async (dir) => {
  await writeDay(dir, "2026-10-26", SIX);
  await writeDay(dir, "2026-10-27", SIX);
  // The previous day's whole day: high 1100 and low 900 (afternoon included), 2317 has no bars worth reading.
  const day = (rows: MarketBarRow[]) => ({ schema: 1, code: "2330", date: "2026-10-26", volumeUnit: "lot", bars: rows });
  await putGz(dir, "days/2026-10-26/symbols/2330.json.gz", day([[0, 1000, 1050, 950, 1000, 5, 1000], [7_200, 1000, 1100, 900, 1000, 5, 1000]]));
  await putGz(dir, "days/2026-10-26/symbols/2317.json.gz", day([[0, 0, 0, 0, 0, 0, 0]]));
  const source = await buildRunSource(dir, "2026-10-27", ["2330", "2317", "2454"]);
  // low + range × 1.382, midpoint, high − range × 1.382, each to the tick (1 from 500 to 1,000, 5 above)
  assert.deepEqual(source.catalog.symbols[0].gates, { upper: roundToTick(900 + 200 * 1.382), middle: 1000, lower: roundToTick(1100 - 200 * 1.382) });
  assert.deepEqual(source.catalog.symbols[0].gates, { upper: 1175, middle: 1000, lower: 824 });
  assert.equal(source.catalog.symbols[1].gates, null); // nothing to read in the previous day
  assert.ok(source.catalog.symbols[2].gates); // the default bars of 2454 give some gates
  // Asked again (cached) the same.
  assert.deepEqual((await buildRunSource(dir, "2026-10-27", ["2330"])).catalog.symbols[0].gates, { upper: 1175, middle: 1000, lower: 824 });
}));

test("no previous day, no gates", () => fixture(async (dir) => {
  await writeDay(dir, "2026-10-21", SIX);
  const source = await buildRunSource(dir, "2026-10-21", ["2330", "2317"]);
  assert.deepEqual(source.catalog.symbols.map((symbol) => symbol.gates), [null, null]);
  // A stock the previous day did not list has none either.
  await writeDay(dir, "2026-10-22", [...SIX, { code: "2881", referencePrice: 60, tradeValue: 3_000_000 }]);
  assert.equal((await buildRunSource(dir, "2026-10-22", ["2881"])).catalog.symbols[0].gates, null);
}));

test("gates the day before's file could not give are read again after the retry window; gates found are kept", () => fixture(async (dir) => {
  let now = 1_000_000;
  setLessonClock(() => now);
  await writeDay(dir, "2026-10-26", SIX);
  await writeDay(dir, "2026-10-27", SIX);
  const file = join(dir, "days/2026-10-26/symbols/2330.json.gz");
  const gatesOf = async () => (await buildRunSource(dir, "2026-10-27", ["2330"])).catalog.symbols[0].gates;
  // The day before's file of 2330 cannot be read for a moment (it comes back the same, so the day's version is too).
  await rename(file, file + ".away");
  assert.equal(await gatesOf(), null);
  await rename(file + ".away", file);
  now += NEGATIVE_RETRY_MS - 1;
  assert.equal(await gatesOf(), null, "none is kept for the retry window");
  now += 1;
  const found = await gatesOf();
  assert.ok(found, "read again after the retry window");
  // Gates found are kept for the version: the file going away later does not take them, however long after.
  await rename(file, file + ".away");
  now += 10 * NEGATIVE_RETRY_MS;
  assert.deepEqual(await gatesOf(), found);
  await rename(file + ".away", file);
}));

test("sourceHash changes when the ticks manifest changes", () => fixture(async (dir) => {
  await writeDay(dir, "2026-10-28", SIX);
  const manifestPath = join(dir, "ticks/2026-10-28/manifest.json");
  const daySha = JSON.parse(await readFile(join(dir, "index.json"), "utf8")).days[0].manifestSha256 as string;
  const before = await buildRunSource(dir, "2026-10-28", ["2330"]);
  assert.equal(before.sourceHash, sha256(`${daySha}\n${sha256(await readFile(manifestPath))}`));
  assert.equal((await buildRunSource(dir, "2026-10-28", ["2330"])).sourceHash, before.sourceHash);

  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  manifest.symbols.push({ code: "2881", complete: false });
  await writeFile(manifestPath, JSON.stringify(manifest));
  const after = await buildRunSource(dir, "2026-10-28", ["2330"]);
  assert.notEqual(after.sourceHash, before.sourceHash);
  assert.equal(after.sourceHash, sha256(`${daySha}\n${sha256(await readFile(manifestPath))}`));
}));

test("a day that failed to read is tried again after the retry window; an open day stays open", () => fixture(async (dir) => {
  assert.equal(NEGATIVE_RETRY_MS, 60_000);
  let now = 1_000_000;
  setLessonClock(() => now);
  await writeDay(dir, "2026-10-28", SIX);
  const list = join(dir, "days/2026-10-28/index.json");
  const bars = join(dir, "days/2026-10-28/symbols");
  // The day's stock list cannot be read for a moment (the same bytes come back, so the day's version is the same).
  await rename(list, list + ".away");
  assert.deepEqual(await listLessonDays(dir), []);
  await rename(list + ".away", list);
  now += NEGATIVE_RETRY_MS - 1;
  assert.deepEqual(await listLessonDays(dir), [], "a failure is kept for the retry window");
  assert.equal(await lessonPicker(dir, "2026-10-28", { guest: false }), null);
  now += 1;
  assert.deepEqual(await listLessonDays(dir), ["2026-10-28"], "read again after the retry window");
  assert.notEqual(await lessonPicker(dir, "2026-10-28", { guest: false }), null);
  // An open day is kept for its version: the list going away later does not close it, however long after.
  await rename(list, list + ".away");
  now += 10 * NEGATIVE_RETRY_MS;
  assert.deepEqual(await listLessonDays(dir), ["2026-10-28"]);
  await rename(list + ".away", list);

  // The list is there but the stocks' 1-minute bars are not (the day reads as fewer than five stocks): the same.
  clearLessonCaches();
  setLessonClock(() => now);
  await rename(bars, bars + ".away");
  assert.deepEqual(await listLessonDays(dir), []);
  await rename(bars + ".away", bars);
  assert.deepEqual(await listLessonDays(dir), []);
  now += NEGATIVE_RETRY_MS;
  assert.deepEqual(await listLessonDays(dir), ["2026-10-28"]);
}));

test("trade cache stays under limit", () => fixture(async (dir) => {
  assert.equal(TRADE_CACHE_LIMIT, 3_000_000);
  const four = (price: number): TradeRow[] => [[1_000, price, 1, null, null], [2_000, price, 1, null, null], [61_000, price, 1, null, null], [62_000, price, 1, null, null]];
  await writeDay(dir, "2026-10-28", SIX.map((stock) => ({ ...stock, trades: four(stock.referencePrice!) })));
  setTradeCacheLimit(10);
  try {
    await buildRunSource(dir, "2026-10-28", ["2330", "2317"]);
    assert.equal(cachedTradeCount(), 8);
    // Cached trades are not read again: the files can go and the run still has them.
    for (const code of ["2330", "2317"]) await rm(join(dir, `ticks/2026-10-28/symbols/${code}.json.gz`));
    const again = await buildRunSource(dir, "2026-10-28", ["2330", "2317"]);
    assert.equal(again.trades["2330"].length, 4);
    // Over the limit, the least recently used go first.
    await buildRunSource(dir, "2026-10-28", ["2454", "2603"]);
    assert.ok(cachedTradeCount() <= 10, String(cachedTradeCount()));
    await assert.rejects(buildRunSource(dir, "2026-10-28", ["2330"]), isConflict("2330")); // read again: gone
    const all = await buildRunSource(dir, "2026-10-28", ["2454", "2603", "1101", "2002"]);
    assert.equal(Object.keys(all.trades).length, 4);
    assert.ok(cachedTradeCount() <= 10, String(cachedTradeCount()));
    setTradeCacheLimit(3); // one stock is more than the whole cache: used, never kept
    assert.equal((await buildRunSource(dir, "2026-10-28", ["1101"])).trades["1101"].length, 4);
    assert.ok(cachedTradeCount() <= 3, String(cachedTradeCount()));
  } finally {
    setTradeCacheLimit(TRADE_CACHE_LIMIT);
  }
}));

test("runBookCell: null without books, sizes only when the books manifest says lot, gaps passed through", () => fixture(async (dir) => {
  await writeDay(dir, "2026-10-28", SIX);
  assert.equal(await runBookCell(dir, "2026-10-28", "2330", 0), null);
  assert.equal(await runBookCell("", "2026-10-28", "2330", 0), null);
  const rows = [[1000, 4, [[[100, 10]], [[101, 5]]]], [1500, 8, [[0, 100, 11]]], [61_000, 8, [[5, 101, 7]]]];
  await putBooks(dir, "2026-10-28", "unverified", { "2330": { rows, gaps: [[30_000, 40_000]] } });
  assert.deepEqual(await runBookCell(dir, "2026-10-28", "2330", 0), {
    start: null,
    frames: [
      [1000, { bids: [[100, 10]], asks: [[101, 5]] }],
      [2500, { bids: [[100, 11]], asks: [[101, 5]] }],
    ],
    gaps: [[30_000, 40_000]],
    sizes: false,
  });
  // The gap began after the last book before 09:01, so the book at 09:01 is unknown.
  assert.deepEqual(await runBookCell(dir, "2026-10-28", "2330", 1), {
    start: null,
    frames: [[63_500, { bids: [[100, 11]], asks: [[101, 7]] }]],
    gaps: [],
    sizes: false,
  });
  assert.equal(await runBookCell(dir, "2026-10-28", "2317", 0), null); // no books for that stock
  assert.equal((await lessonPicker(dir, "2026-10-28", { guest: false }))!.booksAvailable, true);
  assert.equal((await buildRunSource(dir, "2026-10-28", ["2330"])).booksAvailable, true);
  await putBooks(dir, "2026-10-28", "lot", { "2330": { rows, gaps: [] } });
  const lot = (await runBookCell(dir, "2026-10-28", "2330", 1))!;
  assert.equal(lot.sizes, true);
  assert.deepEqual(lot.start, { bids: [[100, 11]], asks: [[101, 5]] }); // the new file, not the cached one
}));

// ── 2026-11-29 (class 12/1): the 主角股 and the teacher's class lesson ──────────────────────────────────────────────

/** One trade a minute through the morning: flat at `price`, then a 前高 at `at` and a close above it four minutes on. */
const climbTrades = (price: number, at: number): TradeRow[] =>
  Array.from({ length: 90 }, (_, minute) => {
    const traded = minute < at ? price : [price + 3, price + 2, price + 1, price + 2][minute - at] ?? price + 4;
    return [minute * 60_000 + 1_000, traded, 1, traded - 0.5, traded] as TradeRow;
  });
const flatTrades = (price: number): TradeRow[] =>
  Array.from({ length: 90 }, (_, minute) => [minute * 60_000 + 1_000, price, 1, price - 0.5, price] as TradeRow);

test("the default list opens on the stock whose 過前高 showed first from 09:10, even the least traded", () => fixture(async (dir) => {
  await writeDay(dir, "2026-10-28", [
    ...SIX.slice(0, 4).map((stock) => ({ ...stock, trades: flatTrades(stock.referencePrice!) })),
    { ...SIX[4], trades: climbTrades(30, 2) }, // 1101: 過前高 seen at 09:07, before the window
    { ...SIX[5], trades: climbTrades(20, 12) }, // 2002, the least traded: seen at 09:17
  ]);
  const guest = (await lessonPicker(dir, "2026-10-28", { guest: true }))!;
  assert.deepEqual(guest.focus, { code: "2002", by: "recommended" });
  assert.deepEqual(guest.defaults, ["2002", "1101", "2317", "2330", "2454", "2603"]);
  const member = (await lessonPicker(dir, "2026-10-28", { guest: false }))!;
  assert.deepEqual(member.focus, guest.focus, "no list: the same default, the same 主角股");
  assert.deepEqual(member.defaults, guest.defaults);
  // The teacher card sees the same: each stock's live 過前高 by code, and the recommendation.
  assert.deepEqual(await lessonDayBreakouts(dir, "2026-10-28"), {
    date: "2026-10-28",
    stocks: [
      { code: "1101", name: "台泥", times: [7 * 60] },
      { code: "2002", name: "中鋼", times: [17 * 60] },
      { code: "2317", name: "鴻海", times: [] },
      { code: "2330", name: "台積電", times: [] },
      { code: "2454", name: "聯發科", times: [] },
      { code: "2603", name: "長榮", times: [] },
    ],
    recommended: "2002",
  });
  assert.equal(await lessonDayBreakouts(dir, "2026-10-29"), null);
  // Nothing in the window: the earliest 過前高 before 10:00 (1101's at 09:07).
  await writeDay(dir, "2026-10-29", [
    ...SIX.slice(0, 5).map((stock) => (stock.code === "1101" ? { ...stock, trades: climbTrades(30, 2) } : stock)),
    SIX[5],
  ]);
  assert.deepEqual((await lessonPicker(dir, "2026-10-29", { guest: true }))!.focus, { code: "1101", by: "recommended" });
}));

test("a class lesson gives members and guests the guests' top with the teacher's stock first", () => fixture(async (dir) => {
  await writeDay(dir, "2026-10-27", SIX);
  await writeDay(dir, "2026-10-28", [...SIX.slice(0, 5), { ...SIX[5], trades: climbTrades(20, 12) }]);
  await putRadar(dir, "2026-10-27", ["2454", "2330"]); // members would get this list without a class
  const member = (await lessonPicker(dir, "2026-10-28", { guest: false, classFocus: "2454" }))!;
  const guest = (await lessonPicker(dir, "2026-10-28", { guest: true, classFocus: "2454" }))!;
  assert.deepEqual(member, guest, "one screen for the whole class");
  assert.deepEqual(member.focus, { code: "2454", by: "teacher" });
  assert.deepEqual(member.defaults, ["2454", "1101", "2002", "2317", "2330", "2603"]);
  assert.deepEqual(member.note, { title: "預設：成交值前 20 名，先挑成交量 1 萬張以上、股價 2,000 元以下", detail: null });
  // A stock no run can start on (not that day's, 上櫃, not traded) is no class lesson: each audience as usual.
  for (const code of ["9999", "6488", "00878"]) {
    const plain = (await lessonPicker(dir, "2026-10-28", { guest: false, classFocus: code }))!;
    assert.deepEqual(plain.defaults, ["2330", "2454"], code);
    assert.equal(plain.focus?.by, "recommended", code);
  }
}));

test("a class stock outside the top takes the place of the least traded of them", () => fixture(async (dir) => {
  const easy = Array.from({ length: 21 }, (_, index): Stock => ({
    code: String(2301 + index), referencePrice: 100, tradeVolume: 30_000, tradeValue: 50_000_000 - index,
  }));
  await writeDay(dir, "2026-10-28", [...easy, { code: "2002", name: "中鋼", referencePrice: 20, tradeValue: 1 }]);
  const plain = (await lessonPicker(dir, "2026-10-28", { guest: true }))!;
  assert.equal(plain.defaults.length, 20);
  assert.equal(plain.defaults.includes("2320"), true, "the twentieth by turnover");
  const picker = (await lessonPicker(dir, "2026-10-28", { guest: true, classFocus: "2002" }))!;
  assert.deepEqual(picker.focus, { code: "2002", by: "teacher" });
  assert.equal(picker.defaults.length, 20);
  assert.deepEqual(picker.defaults, ["2002", ...easy.slice(0, 19).map((stock) => stock.code)]);
  assert.deepEqual(picker.note, { title: "預設：成交值前 20 名，先挑成交量 1 萬張以上、股價 2,000 元以下", detail: "另加講師指定：2002 中鋼" });
  assert.deepEqual(await classFocusStock(dir, "2026-10-28", "2002"), { code: "2002", name: "中鋼" });
  assert.deepEqual(await classFocusStock(dir, "2026-10-28", "2321"), { code: "2321", name: "股2321" });
  assert.equal(await classFocusStock(dir, "2026-10-28", "9999"), null);
  assert.equal(await classFocusStock(dir, "2026-10-29", "2002"), null, "not an open day");
}));

// ── 2026-12-06: the 真波股研 watch list as a learner's default ─────────────────────────────────────────────────────

test("truewaveChoice drops OTC, unknown and failing codes", () => fixture(async (dir) => {
  const trades = defaultTrades(50);
  const wrongVolume = barsFrom(trades).map((bar, index): MarketBarRow => (index === 1 ? [bar[0], bar[1], bar[2], bar[3], bar[4], bar[5] + 1, bar[6]] : bar));
  await writeDay(dir, "2026-10-28", [
    ...SIX.slice(0, 5),
    { ...SIX[5], trades: climbTrades(20, 12) }, // 2002: 過前高 seen at 09:17
    { code: "2882", referencePrice: 50, tradeValue: 2, trades, bars: wrongVolume }, // bars and trades disagree
    { code: "2883", tradeValue: 2, complete: false },
    { code: "2886", tradeValue: 2, trades: [] }, // no trade in the morning
    { code: "6488", tradeValue: 3 }, // 上櫃
    { code: "00878", tradeValue: 3 }, // not a 4-digit code
  ]);
  const asked = ["2882", "6488", "9999", "2454", "00878", "2883", "2886", "2330", "1101"];
  // By code; the 主角股 by the stocks' own 過前高 (none here, so the most traded of them).
  assert.deepEqual(await truewaveChoice(dir, "2026-10-28", asked), { codes: ["1101", "2330", "2454"], focus: "2330", over: 0 });
  assert.deepEqual(await truewaveChoice(dir, "2026-10-28", [...asked, "2002"]), { codes: ["1101", "2002", "2330", "2454"], focus: "2002", over: 0 });
  assert.deepEqual(await truewaveChoice(dir, "2026-10-28", ["6488", "9999"]), { codes: [], focus: null, over: 0 });
  assert.deepEqual(await truewaveChoice(dir, "2026-10-29", ["2330"]), { codes: [], focus: null, over: 0 }, "not an open day");
  assert.deepEqual(await truewaveChoice("", "2026-10-28", ["2330"]), { codes: [], focus: null, over: 0 });
}));

test("truewaveChoice keeps the first 80 by code and counts the practisable ones past them", () => fixture(async (dir) => {
  // 2301–2382: all 上市 (some 12xx codes are 上櫃 in the catalogue).
  const many = Array.from({ length: 82 }, (_, index): Stock => ({ code: String(2301 + index), tradeValue: 1_000 + index }));
  const trades = defaultTrades(100);
  const wrongVolume = barsFrom(trades).map((bar, index): MarketBarRow => (index === 1 ? [bar[0], bar[1], bar[2], bar[3], bar[4], bar[5] + 1, bar[6]] : bar));
  await writeDay(dir, "2026-10-28", [
    ...many,
    { code: "2383", tradeValue: 1, trades, bars: wrongVolume }, // past the 80, but its data does not agree
    { code: "2384", tradeValue: 1, complete: false }, // past the 80, not practisable
  ]);
  const asked = [...many.map((stock) => stock.code), "2383", "2384", "9999"].reverse();
  const choice = await truewaveChoice(dir, "2026-10-28", asked);
  assert.deepEqual(choice.codes, many.slice(0, 80).map((stock) => stock.code));
  assert.equal(choice.focus, "2380", "the most traded of the 80");
  assert.equal(choice.over, 2, "2381 and 2382: practisable, through the strict check, past the cap");
}));

test("truewaveChoice past 80 keeps the highest previous-day turnover, in code order", () => fixture(async (dir) => {
  const codes = Array.from({ length: 82 }, (_, index) => String(2301 + index));
  // The previous day: 2310 and 2350 traded least; every other code more (higher codes more), so the two highest codes are not the ones left out.
  await writeDay(dir, "2026-10-27", codes.map((code, index): Stock => ({ code, tradeValue: code === "2310" ? 10 : code === "2350" ? 20 : 1_000 + index })));
  await writeDay(dir, "2026-10-28", codes.map((code): Stock => ({ code })));
  const choice = await truewaveChoice(dir, "2026-10-28", [...codes].reverse());
  assert.deepEqual(choice.codes, codes.filter((code) => code !== "2310" && code !== "2350"));
  assert.equal(choice.over, 2);
}));

test("newestDayStocks lists the newest open day's listed stocks", () => fixture(async (dir) => {
  assert.deepEqual(await newestDayStocks(dir), new Map(), "no open day");
  assert.deepEqual(await newestDayStocks(""), new Map());
  await writeDay(dir, "2026-10-27", SIX);
  await writeDay(dir, "2026-10-28", [
    ...SIX.slice(0, 5),
    { ...SIX[5], complete: false },
    { code: "6488" }, // 上櫃
    { code: "00878" }, // not a 4-digit code
    { code: "2881" },
  ]);
  await writeDay(dir, "2026-10-29", SIX.slice(0, 4)); // fewer than five stocks: not open
  await writeDay(dir, "2026-10-30", SIX, { coverage: "selected" });
  assert.deepEqual(await newestDayStocks(dir), new Map([
    ["2330", "台積電"], ["2317", "鴻海"], ["2454", "聯發科"], ["2603", "長榮"], ["1101", "台泥"], ["2881", "富邦金"],
  ]));
}));
