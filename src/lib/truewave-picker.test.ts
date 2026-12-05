import assert from "node:assert/strict";
import test from "node:test";
import type { LessonPicker, PickerFocus } from "./lessons/types.ts";
import { overlayTruewave, swapList, type TruewaveOverlay } from "./truewave-picker.ts";

const STANDARD_NOTE = { title: "預設：前一交易日熱門當沖股（12/04 盤後）", detail: "名單 5 檔：上櫃 1 檔不在教材範圍" };
const TRUEWAVE_TITLE = "預設：你的真波觀察清單（12/05 收到，2 檔）";

function basePicker(focus: PickerFocus | null = { code: "2330", by: "recommended" }, date = "2026-12-07"): LessonPicker {
  return {
    lessonId: `fubon-${date.replaceAll("-", "")}-am`,
    date,
    symbols: ["1101", "2317", "2330", "2454", "3029"].map((code) => ({
      code, name: `股${code}`, referencePrice: 100, previousValue: 1_000, disposition: false,
    })),
    defaults: ["2330", "1101", "2317"],
    note: { ...STANDARD_NOTE },
    booksAvailable: true,
    taiexAvailable: false,
    focus,
  };
}

/** Two due codes, both practisable, 3029 the recommended 主角股; nothing later, nothing past the cap. */
const overlayOf = (changes: Partial<TruewaveOverlay> = {}): TruewaveOverlay => ({
  due: ["3029", "2454"],
  picked: ["2454", "3029"],
  over: 0,
  focus: "3029",
  total: 2,
  later: [],
  receivedDate: "2026-12-05",
  ...changes,
});

test("overlay makes the truewave list the default", () => {
  const base = basePicker();
  const picker = overlayTruewave(base, overlayOf());
  assert.deepEqual(picker, {
    ...base,
    defaults: ["3029", "2454"],
    note: { title: TRUEWAVE_TITLE, detail: null },
    focus: { code: "3029", by: "recommended" },
    listKind: "truewave",
    alternative: { kind: "standard", defaults: ["2330", "1101", "2317"], note: STANDARD_NOTE, focus: { code: "2330", by: "recommended" } },
  });
  // No 主角股 worked out in time: the list by code, as the plain default without one.
  const byCode = overlayTruewave(base, overlayOf({ focus: null }));
  assert.deepEqual([byCode.defaults, byCode.focus], [["2454", "3029"], null]);
  // A focus that is not one of the picked stocks is never used.
  assert.equal(overlayTruewave(base, overlayOf({ focus: "2330" })).focus, null);
});

test("the detail counts codes without data and codes not yet due", () => {
  const base = basePicker();
  const later = [{ code: "2603", fromDate: "2026-12-07" }];
  const both = overlayTruewave(base, overlayOf({ due: ["2454", "3029", "6488"], total: 4, later }));
  assert.deepEqual(both.note, { title: TRUEWAVE_TITLE, detail: "清單 4 檔：1 檔本站沒有行情，1 檔要到 12/08 的教材起才算" });
  // Only the counts that are not 0.
  assert.equal(overlayTruewave(base, overlayOf({ due: ["2454", "3029", "6488"], total: 3 })).note.detail, "清單 3 檔：1 檔本站沒有行情");
  assert.equal(overlayTruewave(base, overlayOf({ total: 3, later })).note.detail, "清單 3 檔：1 檔要到 12/08 的教材起才算");
  // Codes received on different days: the day from which all of them count.
  const mixed = [{ code: "2603", fromDate: "2026-12-11" }, { code: "2881", fromDate: "2026-12-07" }];
  assert.equal(overlayTruewave(base, overlayOf({ total: 4, later: mixed })).note.detail, "清單 4 檔：2 檔要到 12/14 的教材起才算");
});

test("codes past the 80-a-run cap are counted apart from codes without data (R9)", () => {
  const base = basePicker();
  // 100 due: 80 picked, 15 more practisable past the cap, 5 with no data; and one still to come.
  const due = Array.from({ length: 100 }, (_, index) => String(2301 + index));
  const picked = due.slice(0, 80);
  const later = [{ code: "2603", fromDate: "2026-12-07" }];
  const picker = overlayTruewave(base, overlayOf({ due, picked, over: 15, focus: "2301", total: 101, later }));
  assert.deepEqual(picker.note, {
    title: "預設：你的真波觀察清單（12/05 收到，80 檔）",
    detail: "清單 101 檔：5 檔本站沒有行情，15 檔超過一局 80 檔上限，1 檔要到 12/08 的教材起才算",
  });
  assert.deepEqual(picker.defaults, picked);
  // Every due code practisable: only the cap is named.
  const full = overlayTruewave(base, overlayOf({ due: due.slice(0, 95), picked, over: 15, focus: "2301", total: 95 }));
  assert.equal(full.note.detail, "清單 95 檔：15 檔超過一局 80 檔上限");
});

test("a class day keeps the teacher's list and offers truewave as the alternative", () => {
  const base = basePicker({ code: "2317", by: "teacher" });
  const picker = overlayTruewave(base, overlayOf());
  assert.deepEqual(picker, {
    ...base,
    listKind: "standard",
    alternative: {
      kind: "truewave",
      defaults: ["3029", "2454"],
      note: { title: TRUEWAVE_TITLE, detail: null },
      focus: { code: "3029", by: "recommended" },
    },
  });
});

test("nothing due adds only the line", () => {
  const base = basePicker(undefined, "2026-12-04");
  const line = "你的真波清單從 12/07（一）的教材起才會用（預計收盤後約 17:30 上架）";
  // Folded phones show one short line in place of the long one (B2), so the start button keeps its place (B1).
  const short = "你的真波清單 12/07（一）起才會用";
  const one = { due: [], picked: [], focus: null, total: 1, later: [{ code: "2454", fromDate: "2026-12-05" }] };
  assert.deepEqual(overlayTruewave(base, overlayOf(one)), { ...base, truewaveLine: line, truewaveShort: short });
  // Codes received on different days: the list starts to count with the earliest of them.
  const two = { ...one, total: 2, later: [{ code: "3029", fromDate: "2026-12-09" }, { code: "2454", fromDate: "2026-12-05" }] };
  assert.equal(overlayTruewave(base, overlayOf(two)).truewaveLine, line);
  assert.equal(overlayTruewave(base, overlayOf(two)).truewaveShort, short);
});

test("due but none practisable", () => {
  const base = basePicker();
  const picker = overlayTruewave(base, overlayOf({ due: ["6488", "00878"], picked: [], focus: null, total: 2 }));
  const none = "你的真波清單這天沒有本站有行情的股票";
  assert.deepEqual(picker, { ...base, truewaveLine: none, truewaveShort: none });
  // The same on a class day.
  const teacher = basePicker({ code: "2317", by: "teacher" });
  assert.deepEqual(overlayTruewave(teacher, overlayOf({ due: ["6488"], picked: [], focus: null, total: 1 })),
    { ...teacher, truewaveLine: none, truewaveShort: none });
  // Some codes still to come (R10): the line names the first lesson they count on, the earliest of them.
  const later = [{ code: "2881", fromDate: "2026-12-09" }, { code: "2603", fromDate: "2026-12-07" }];
  const toCome = "你的真波清單從 12/08（二）的教材起才會用（預計收盤後約 17:30 上架）";
  const toComeShort = "你的真波清單 12/08（二）起才會用";
  assert.deepEqual(overlayTruewave(base, overlayOf({ due: ["6488"], picked: [], focus: null, total: 3, later })),
    { ...base, truewaveLine: toCome, truewaveShort: toComeShort });
  assert.deepEqual(overlayTruewave(teacher, overlayOf({ due: ["6488"], picked: [], focus: null, total: 3, later })),
    { ...teacher, truewaveLine: toCome, truewaveShort: toComeShort });
});

test("overlay never changes the shared picker", () => {
  for (const base of [basePicker(), basePicker({ code: "2317", by: "teacher" }), basePicker(null)]) {
    const clone = structuredClone(base);
    const results = [
      overlayTruewave(base, overlayOf()),
      overlayTruewave(base, overlayOf({ due: [], picked: [], focus: null, later: [{ code: "2454", fromDate: "2026-12-08" }] })),
      overlayTruewave(base, overlayOf({ picked: [], focus: null })),
    ];
    results.push(swapList(results[0]), swapList(swapList(results[0])));
    // A request may change its picker's lists (defaults, note, focus, alternative): they are its own copies and never
    // reach the shared one. `symbols` stays the shared array by reference, as dayPicker's contract allows (nobody
    // writes to it), so it is left alone here.
    for (const picker of results) {
      assert.notEqual(picker, base);
      picker.defaults.push("9999");
      picker.note.title = "changed";
      if (picker.focus) picker.focus.code = "9999";
      if (picker.alternative) {
        picker.alternative.defaults.push("9999");
        picker.alternative.note.title = "changed";
        if (picker.alternative.focus) picker.alternative.focus.code = "9999";
      }
    }
    assert.deepEqual(base, clone);
  }
});

test("swapList swaps twice back to the same picker", () => {
  const base = basePicker();
  const picker = overlayTruewave(base, overlayOf());
  const swapped = swapList(picker);
  assert.deepEqual(swapped, {
    ...base,
    listKind: "standard",
    alternative: { kind: "truewave", defaults: ["3029", "2454"], note: { title: TRUEWAVE_TITLE, detail: null }, focus: { code: "3029", by: "recommended" } },
  });
  assert.deepEqual(swapList(swapped), picker);
  // A class day's picker swaps the same way, to the truewave list and back.
  const classDay = overlayTruewave(basePicker({ code: "2317", by: "teacher" }), overlayOf());
  assert.equal(swapList(classDay).listKind, "truewave");
  assert.deepEqual(swapList(swapList(classDay)), classDay);
  // Nothing to swap to: unchanged.
  assert.deepEqual(swapList(base), base);
  const lineOnly = overlayTruewave(base, overlayOf({ picked: [], focus: null }));
  assert.deepEqual(swapList(lineOnly), lineOnly);
});
