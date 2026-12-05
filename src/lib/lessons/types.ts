// Types shared by the lessons' server and browser code. Types only: nothing here may import runtime code.

/** The 當沖 list the fetcher stored for a day (radar/<date>.json): code and name per stock, as the sheet had them. */
export type RadarList = { date: string; symbols: { code: string; name: string }[] };

/** One stock in a lesson day's picker: only what is known before 09:00 that day (③ decision P). */
export type PickerSymbol = { code: string; name: string; referencePrice: number; previousValue: number | null; disposition: boolean };

/**
 * The 主角股 a new plan starts on (2026-11-29, class 12/1): the teacher's choice for the class day, else the stock of
 * the default list whose first 過前高 was seen earliest in class time. Always `defaults[0]`.
 */
export type PickerFocus = { code: string; by: "teacher" | "recommended" };

/**
 * One default list a picker can show (2026-12-06): the day's usual one ("standard": the 當沖 list or the top 20, or the
 * teacher's class list) or the learner's own 真波股研 watch list ("truewave"), with its wording and 主角股.
 */
export type PickerList = {
  kind: "standard" | "truewave";
  defaults: string[];
  note: { title: string; detail: string | null };
  focus: PickerFocus | null;
};

/** A lesson day's stock picker: its practisable stocks by code and the default 自選 with the desk wording for it. */
export type LessonPicker = {
  lessonId: string;
  date: string;
  symbols: PickerSymbol[];
  /** The default 自選: the focus first (when there is one), the rest by code. */
  defaults: string[];
  note: { title: string; detail: string | null };
  booksAvailable: boolean;
  taiexAvailable: boolean;
  focus: PickerFocus | null;
  /** Which list `defaults` is, when the learner has another one to switch to (`alternative`). */
  listKind?: "standard" | "truewave";
  /** The other list 「改用平常預設」／「改用我的真波清單」 switches to. */
  alternative?: PickerList;
  /** Why the learner's 真波 list is not used on this day (none of it due yet, or none of it practisable). */
  truewaveLine?: string;
  /** The same in one short line, for the folded picker on phones (「你的真波清單 12/07（一）起才會用」). */
  truewaveShort?: string;
};

/**
 * One run in the learner's records: `codes` is how many stocks it held, `pnl` its result from the saved equity,
 * `reflected` whether it has a reflection, `retired` whether its lesson is an old one that no longer opens.
 */
export type RunRecord = {
  id: string;
  lessonId: string;
  date: string;
  codes: number;
  pnl: number;
  reflected: boolean;
  abandoned: boolean;
  retired: boolean;
  completed: boolean;
};
