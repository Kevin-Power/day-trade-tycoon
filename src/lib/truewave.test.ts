import assert from "node:assert/strict";
import test from "node:test";
import {
  importNotice,
  mergeFromDates,
  monthDay,
  nextWeekday,
  normalizeKey,
  parseTruewaveLink,
  parseTruewaveResponse,
  sameListContent,
  splitForLesson,
  taipeiDate,
  taipeiFromDate,
  weekdayMark,
} from "./truewave.ts";

test("parseTruewaveLink reads only from=truewave and watch", () => {
  assert.equal(parseTruewaveLink("?watch=2330"), null);
  assert.equal(parseTruewaveLink("?from=other&watch=2330"), null);
  assert.equal(parseTruewaveLink("?from=truewave"), null);
  assert.deepEqual(parseTruewaveLink("?from=truewave&watch=2330, 3029 ,00878,2330,abc,00631l&x=1"), {
    codes: ["2330", "3029", "00878", "00631L"],
    badFormat: 1,
    full: false,
  });
});

test("parseTruewaveLink keeps the first 50 and marks a full link", () => {
  const codes = Array.from({ length: 52 }, (_, i) => String(1000 + i));
  const parsed = parseTruewaveLink("?from=truewave&watch=" + codes.join(","))!;
  assert.equal(parsed.codes.length, 50);
  assert.equal(parsed.full, true);
  assert.equal(parseTruewaveLink("?from=truewave&watch=" + codes.slice(0, 50).join(","))!.full, true);
  assert.equal(parseTruewaveLink("?from=truewave&watch=" + codes.slice(0, 49).join(","))!.full, false);
});

test("fromDate uses Taipei time in any TZ", () => {
  assert.equal(taipeiFromDate(Date.parse("2026-12-07T00:59:59Z")), "2026-12-06");
  assert.equal(taipeiFromDate(Date.parse("2026-12-07T01:00:00Z")), "2026-12-07");
  assert.equal(taipeiFromDate(Date.parse("2026-12-05T06:00:00Z")), "2026-12-05"); // Sat 14:00
  assert.equal(taipeiDate(Date.parse("2026-12-06T16:00:00Z")), "2026-12-07"); // Mon 00:00 Taipei
  assert.equal(taipeiDate(Date.parse("2026-12-06T15:59:59Z")), "2026-12-06");
});

test("nextWeekday skips the weekend", () => {
  assert.equal(nextWeekday("2026-12-05"), "2026-12-07");
  assert.equal(nextWeekday("2026-12-07"), "2026-12-08");
  assert.equal(nextWeekday("2026-12-04"), "2026-12-07");
  assert.equal(monthDay("2026-12-07") + weekdayMark("2026-12-07"), "12/07（一）");
  assert.equal(weekdayMark("2026-12-06"), "（日）");
});

test("mergeFromDates keeps the earlier date of a code already listed", () => {
  const merged = mergeFromDates(
    [
      { code: "2330", fromDate: "2026-12-01" },
      { code: "2317", fromDate: "2026-12-01" },
    ],
    [{ code: "2330" }, { code: "3037" }],
    "2026-12-05",
  );
  assert.deepEqual(
    merged.map((i) => [i.code, i.fromDate]),
    [
      ["2330", "2026-12-01"],
      ["3037", "2026-12-05"],
    ],
  );
});

test("splitForLesson counts a code only on lessons after its fromDate", () => {
  const items = [
    { code: "2330", fromDate: "2026-12-05" },
    { code: "3037", fromDate: "2026-12-08" },
  ];
  assert.deepEqual(splitForLesson(items, "2026-12-08").due, ["2330"]);
  assert.deepEqual(splitForLesson(items, "2026-12-05").due, []);
  assert.deepEqual(
    splitForLesson(items, "2026-12-08").later.map((i) => i.code),
    ["3037"],
  );
});

test("parseTruewaveResponse keeps nulls, drops bad items and the user field", () => {
  const parsed = parseTruewaveResponse({
    user: "line:U123",
    updatedAt: "2026-12-05T14:30:51.131Z",
    count: 2,
    max: 200,
    items: [
      {
        code: "2330",
        name: "台積電",
        market: "TWSE",
        note: null,
        addedAt: "2026-12-05T06:00:00.000Z",
        addedDataDate: "2026-12-04",
        addedClose: 1000,
        latest: { date: "2026-12-04", close: 1010, changePct: 1, volumeLots: 12.5, isLimitUp: false, streak: null },
        sinceAddedPctRaw: 1,
        tradable: { daytradable: null, disposalActive: false, disposalUpcoming: null, hasStockFutures: true },
      },
      { code: "bad!" },
    ],
  })!;
  assert.equal(parsed.items.length, 1);
  assert.equal(parsed.items[0].tradable!.daytradable, null);
  assert.equal(parsed.items[0].latest!.volumeLots, 12.5);
  assert.equal(JSON.stringify(parsed).includes("U123"), false);
  assert.equal(parseTruewaveResponse("<html>"), null);
  assert.equal(parseTruewaveResponse({ items: "x" }), null);
});

test("parseTruewaveResponse checks each field strictly", () => {
  const parsed = parseTruewaveResponse({
    items: [
      {
        code: "00631l",
        name: "x".repeat(41),
        market: "TSE",
        note: "n".repeat(250),
        addedAt: "not a date",
        addedDataDate: "2026/12/04",
        addedClose: Number.POSITIVE_INFINITY,
        latest: { date: "2026-12-04", close: "9", changePct: 1.234, volumeLots: null, isLimitUp: "yes", streak: 0 },
        sinceAddedPctRaw: null,
        tradable: { daytradable: "true", disposalActive: true },
      },
      { code: "2330", latest: { streak: 3 } },
      { code: "2330" },
    ],
  })!;
  assert.equal(parsed.items.length, 2); // duplicate dropped
  const first = parsed.items[0];
  assert.equal(first.code, "00631L");
  assert.equal(first.name, null);
  assert.equal(first.market, null);
  assert.equal(first.note!.length, 200);
  assert.equal(first.addedAt, null);
  assert.equal(first.addedDataDate, null);
  assert.equal(first.addedClose, null);
  assert.equal(first.latest!.close, null);
  assert.equal(first.latest!.changePct, 1.234);
  assert.equal(first.latest!.isLimitUp, null);
  assert.equal(first.latest!.streak, null);
  assert.deepEqual(first.tradable, { daytradable: null, disposalActive: true, disposalUpcoming: null, hasStockFutures: null });
  assert.equal(parsed.items[1].latest!.streak, 3);
});

test("parseTruewaveResponse keeps at most 200 items", () => {
  const items = Array.from({ length: 230 }, (_, i) => ({ code: String(1000 + i) }));
  assert.equal(parseTruewaveResponse({ items })!.items.length, 200);
});

test("sameListContent compares code set and notes, not order", () => {
  assert.equal(sameListContent([{ code: "2330" }, { code: "2317", note: "a" }], [{ code: "2317", note: "a" }, { code: "2330", note: null }]), true);
  assert.equal(sameListContent([{ code: "2330", note: "a" }], [{ code: "2330", note: "b" }]), false);
  assert.equal(sameListContent([{ code: "2330" }], [{ code: "2330" }, { code: "2317" }]), false);
});

test("normalizeKey strips a pasted Bearer prefix and spaces", () => {
  assert.equal(normalizeKey("  Bearer wl_" + "a".repeat(32) + " "), "wl_" + "a".repeat(32));
  assert.equal(normalizeKey("wl_" + "a".repeat(32)), "wl_" + "a".repeat(32));
});

test("importNotice says what was kept and when it can be practised", () => {
  assert.equal(
    importNotice({ at: 0, saved: 2, badFormat: 0, notHere: 1, full: false }, "2026-12-05"),
    "已收到真波觀察清單 2 檔（略過 1 檔：本站沒有行情）。預計 12/07（一）收盤後約 17:30 教材上架，開局就會預設用這份清單。",
  );
  // The skipped count is notHere + badFormat (ruling R3).
  assert.ok(importNotice({ at: 0, saved: 2, badFormat: 2, notHere: 1, full: false }, "2026-12-05").includes("（略過 3 檔：本站沒有行情）"));
  assert.equal(
    importNotice({ at: 0, saved: 5, badFormat: 0, notHere: 0, full: false }, "2026-12-05"),
    "已收到真波觀察清單 5 檔。預計 12/07（一）收盤後約 17:30 教材上架，開局就會預設用這份清單。",
  );
  const full = importNotice({ at: 0, saved: 50, badFormat: 0, notHere: 0, full: true }, "2026-12-05");
  assert.ok(full.endsWith("真波清單超過 50 檔時，連結只帶最近加入的 50 檔；要完整清單，請到這裡貼上真波金鑰"));
});

test("importNotice promises no default when nothing could be kept", () => {
  assert.equal(
    importNotice({ at: 0, saved: 0, badFormat: 1, notHere: 2, full: false }, "2026-12-05"),
    "本站目前只有上市股票，這份清單沒有可練的股票（略過 3 檔：本站沒有行情）",
  );
  assert.equal(importNotice({ at: 0, saved: 0, badFormat: 0, notHere: 0, full: false }, "2026-12-05"), "本站目前只有上市股票，這份清單沒有可練的股票");
  // A cut-off link of 50 OTC/ETF codes: the full list (by key) may still hold some listed stocks.
  assert.equal(
    importNotice({ at: 0, saved: 0, badFormat: 0, notHere: 50, full: true }, "2026-12-05"),
    "本站目前只有上市股票，這份清單沒有可練的股票（略過 50 檔：本站沒有行情）。真波清單超過 50 檔時，連結只帶最近加入的 50 檔；要完整清單，請到這裡貼上真波金鑰",
  );
});
