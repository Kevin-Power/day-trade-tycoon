// The class lesson (2026-11-29, class 12/1): the practice day and 主角股 the teacher picks for the class, so everyone in
// the room opens the same day on a stock that gives the 前高確認 → 過前高 rule a chance (on 11/24, 72 runs had 台塑
// as focus, which never showed a 過前高 before 10:00, and only 34 ordered). Kept in `class-lesson.json` beside the
// database (src/lib/lessons/class-lesson.server.ts, scripts/hosting/class-lesson.mjs). Pure: shared by the server,
// the CLI's test and the pages.

export type ClassLessonSetter = "teacher" | "owner" | "cli";
/** Times are epoch milliseconds; the file holds them as ISO strings. */
export type ClassLessonSetting = { date: string; focusCode: string; until: number; setAt: number; setBy: ClassLessonSetter };

/** A class lesson file is a few hundred bytes; anything bigger is not one. */
export const CLASS_LESSON_MAX_BYTES = 4 * 1024;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const LISTED_CODE = /^\d{4}$/;
const SETTERS: readonly ClassLessonSetter[] = ["teacher", "owner", "cli"];
const TAIPEI_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const realDate = (date: string): boolean =>
  DATE.test(date) && new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) === date;

/** The file's text as a setting; null for anything that is not a whole, well-formed one. */
export function parseClassLesson(text: string): ClassLessonSetting | null {
  let doc: unknown;
  try {
    doc = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    return null;
  }
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return null;
  const { date, focusCode, until, setAt, setBy } = doc as Record<string, unknown>;
  const untilMs = typeof until === "string" ? Date.parse(until) : NaN;
  const setAtMs = typeof setAt === "string" ? Date.parse(setAt) : NaN;
  if (typeof date !== "string" || !realDate(date)) return null;
  if (typeof focusCode !== "string" || !LISTED_CODE.test(focusCode)) return null;
  if (!Number.isFinite(untilMs)) return null;
  return {
    date,
    focusCode,
    until: untilMs,
    setAt: Number.isFinite(setAtMs) ? setAtMs : untilMs,
    setBy: SETTERS.includes(setBy as ClassLessonSetter) ? (setBy as ClassLessonSetter) : "cli",
  };
}

/** The file's content for a setting (the same shape scripts/hosting/class-lesson.mjs writes). */
export function classLessonText(setting: ClassLessonSetting): string {
  const doc = {
    date: setting.date,
    focusCode: setting.focusCode,
    until: new Date(setting.until).toISOString(),
    setAt: new Date(setting.setAt).toISOString(),
    setBy: setting.setBy,
  };
  return JSON.stringify(doc, null, 2) + "\n";
}

/** Whether a setting is still in force by its time (the day and stock are checked against the market elsewhere). */
export const classLessonCurrent = (setting: ClassLessonSetting | null, now: number): setting is ClassLessonSetting =>
  !!setting && now < setting.until;

/** 24:00 Asia/Taipei (no daylight saving) of the day `now` falls on: when a setting made in class ends. */
export function endOfTaipeiDay(now: number): number {
  const day = new Date(now + TAIPEI_MS).toISOString().slice(0, 10);
  return Date.parse(`${day}T00:00:00Z`) - TAIPEI_MS + DAY_MS;
}

const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];

/** "2026-11-27" → "11/27（五）". */
export function lessonDayText(date: string): string {
  if (!realDate(date)) return date;
  const [, month, day] = date.split("-");
  return `${Number(month)}/${Number(day)}（${WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()]}）`;
}

/** The plan's line for the teacher's choice: 「講師指定：11/27（五）台達電」. */
export function classLessonLine(date: string, name: string): string {
  return `講師指定：${lessonDayText(date)}${name}`;
}

/** An epoch time in Taipei as "11/25 00:00" (the teacher card and the closed class link). */
export function taipeiTimeText(time: number): string {
  const shifted = new Date(time + TAIPEI_MS);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${shifted.getUTCMonth() + 1}/${shifted.getUTCDate()} ${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}`;
}
