// A learner's 真波股研 (Truewave) watch list laid over a lesson day's picker (design §3): from the lesson after the
// list arrived it is the default 自選, with the day's usual list kept as the other choice; on the teacher's class day
// the usual list stays and the watch list is the other choice. Pure and browser-safe: the picker the server shares
// between requests goes in, a new one comes out with its own lists (`symbols` stays the shared array, as dayPicker's
// contract allows: nobody writes to it), and nothing of the one that went in is ever changed.
import { MAX_RUN_CODES } from "./lessons/default-codes.ts";
import type { LessonPicker, PickerFocus, PickerList } from "./lessons/types.ts";
import { monthDay, nextWeekday, weekdayMark, type TruewaveItem } from "./truewave.ts";

/**
 * What the server found of a learner's list for one lesson day `L`. `due`: the codes with fromDate < L. `picked`: those
 * of them practisable that day and through the strict check, by code, at most MAX_RUN_CODES. `over`: how many more
 * passed both but were cut by that cap. `focus`: the recommended 主角股 among `picked` (null when none could be had in
 * time). `total`: the codes on the list. `later`: the items not due yet. `receivedDate`: the Taipei date the list was
 * received ("YYYY-MM-DD"). The due codes with no data that day are `due − picked − over`.
 */
export type TruewaveOverlay = {
  due: string[];
  picked: string[];
  over: number;
  focus: string | null;
  total: number;
  later: TruewaveItem[];
  receivedDate: string;
};

const NONE_PRACTISABLE = "你的真波清單這天沒有本站有行情的股票";

const copyFocus = (focus: PickerFocus | null): PickerFocus | null => (focus ? { ...focus } : null);

function copyList(list: PickerList): PickerList {
  return { kind: list.kind, defaults: [...list.defaults], note: { ...list.note }, focus: copyFocus(list.focus) };
}

/** The list a picker shows now, as `kind`. */
const listShown = (picker: LessonPicker, kind: PickerList["kind"]): PickerList =>
  ({ kind, defaults: picker.defaults, note: picker.note, focus: picker.focus });

/** The picker showing `primary`, with `alternative` (when there is one) as the other choice; its lists are copies. */
function showing(picker: LessonPicker, primary: PickerList, alternative: PickerList | undefined): LessonPicker {
  const out: LessonPicker = { ...picker, defaults: [...primary.defaults], note: { ...primary.note }, focus: copyFocus(primary.focus) };
  delete out.listKind;
  delete out.alternative;
  if (alternative) {
    out.listKind = primary.kind;
    out.alternative = copyList(alternative);
  }
  return out;
}

/**
 * The picker as it was, its lists copied, with the line saying why the watch list is not used, and its one-line
 * form for folded phones (in view without 看／改, short enough to keep the start button on the first screen).
 */
function withLine(base: LessonPicker, line: string, short: string): LessonPicker {
  return { ...showing(base, listShown(base, "standard"), undefined), truewaveLine: line, truewaveShort: short };
}

const earliest = (dates: readonly string[]): string => dates.reduce((a, b) => (b < a ? b : a));
const latest = (dates: readonly string[]): string => dates.reduce((a, b) => (b > a ? b : a));

function truewaveList(overlay: TruewaveOverlay): PickerList {
  const focus = overlay.focus !== null && overlay.picked.includes(overlay.focus) ? overlay.focus : null;
  const byCode = [...overlay.picked].sort();
  const notHere = overlay.due.length - overlay.picked.length - overlay.over;
  const parts: string[] = [];
  if (notHere > 0) parts.push(`${notHere} 檔本站沒有行情`);
  if (overlay.over > 0) parts.push(`${overlay.over} 檔超過一局 ${MAX_RUN_CODES} 檔上限`);
  if (overlay.later.length > 0) {
    // Codes received on different days: the lesson from which every one of them counts.
    const from = nextWeekday(latest(overlay.later.map((item) => item.fromDate)));
    parts.push(`${overlay.later.length} 檔要到 ${monthDay(from)} 的教材起才算`);
  }
  return {
    kind: "truewave",
    defaults: focus === null ? byCode : [focus, ...byCode.filter((code) => code !== focus)],
    note: {
      title: `預設：你的真波觀察清單（${monthDay(overlay.receivedDate)} 收到，${overlay.picked.length} 檔）`,
      detail: parts.length ? `清單 ${overlay.total} 檔：${parts.join("，")}` : null,
    },
    focus: focus === null ? null : { code: focus, by: "recommended" },
  };
}

/**
 * The learner's picker for the day. None of the list usable that day (nothing due, or nothing due practisable): the
 * usual picker and a line, naming the first lesson the codes still to come count on when there are any (ruling R10),
 * else saying none of the due ones has data. Otherwise the watch list is the default and the usual list the other
 * choice, except on the teacher's class day, where it is the other way round.
 */
export function overlayTruewave(base: LessonPicker, overlay: TruewaveOverlay): LessonPicker {
  const standard = listShown(base, "standard");
  if (overlay.picked.length === 0) {
    if (overlay.later.length > 0) {
      const first = nextWeekday(earliest(overlay.later.map((item) => item.fromDate)));
      const day = `${monthDay(first)}${weekdayMark(first)}`;
      return withLine(base, `你的真波清單從 ${day}的教材起才會用（預計收盤後約 17:30 上架）`, `你的真波清單 ${day}起才會用`);
    }
    // An empty list has nothing to say.
    return overlay.due.length > 0 ? withLine(base, NONE_PRACTISABLE, NONE_PRACTISABLE) : showing(base, standard, undefined);
  }
  const truewave = truewaveList(overlay);
  return base.focus?.by === "teacher" ? showing(base, standard, truewave) : showing(base, truewave, standard);
}

/** The picker with its two lists swapped (「改用平常預設」／「改用我的真波清單」); unchanged when it has no other list. */
export function swapList(picker: LessonPicker): LessonPicker {
  const { alternative } = picker;
  if (!alternative) return picker;
  return showing(picker, alternative, listShown(picker, alternative.kind === "truewave" ? "standard" : "truewave"));
}
