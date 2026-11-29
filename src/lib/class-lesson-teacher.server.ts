// The teacher's 「上課行情」 card, server side (2026-11-29, class 12/1): the open days with how many of their default 20
// showed a 過前高 in class time, and the class lesson setting it saves. Open to a teacher (classroomRole) or the site
// owner (the classroom_admin_setup account), nobody else. Never imported by a page: the server functions in
// class-lesson-teacher.ts load it inside their handlers.
import { classroomRole, type ClassroomIdentity } from "./classroom-policy.ts";
import { classLessonCurrent, endOfTaipeiDay, type ClassLessonSetter, type ClassLessonSetting } from "./lessons/class-lesson.ts";
import { clearClassLesson, readClassLesson, writeClassLesson } from "./lessons/class-lesson.server.ts";
import { classFocusStock, lessonDayBreakouts, listLessonDays, type LessonDayBreakouts } from "./lessons/daily-lessons.server.ts";

/** How many open days the card lists, newest first. */
export const CLASS_LESSON_DAYS = 10;
export const CLASS_LESSON_NO_ACCESS = "只有講師或網站管理者可以設定上課行情";
const NO_DAILY_LESSONS = "這個教室沒有每日教材，不能設定上課行情";
const NOT_PRACTISABLE = "這天或這檔股票目前不能練習，請重新選擇";
const NOT_SAVED = "上課行情的設定檔還沒有位置，請聯絡網站管理者";

/** The setting as the card shows it; `active` false: in its time, but its day or stock cannot be practised now. */
export type ClassLessonCurrentView = {
  date: string;
  focusCode: string;
  name: string;
  until: number;
  setAt: number;
  setBy: ClassLessonSetter;
  active: boolean;
};
export type ClassLessonView =
  | { ok: true; days: LessonDayBreakouts[]; current: ClassLessonCurrentView | null }
  | { ok: false; reason: string };
export type ClassLessonSaved = { ok: true; current: ClassLessonCurrentView | null } | { ok: false; reason: string };

/**
 * Who may use the class tools: a teacher by the host's settings, else the site owner by the database, else no one.
 * `isOwner` is asked only for a user who is not a teacher.
 */
export async function classToolsAccess(
  user: ClassroomIdentity,
  isOwner: () => Promise<boolean>,
  config = { teacherIds: process.env.CLASSROOM_TEACHER_IDS, teacherEmails: process.env.TEACHER_EMAILS },
): Promise<"teacher" | "owner" | null> {
  if (classroomRole(user, config) === "teacher") return "teacher";
  return (await isOwner()) ? "owner" : null;
}

/** The setting while it is in its time (an expired one is shown as none), with whether students get it now. */
async function currentView(dir: string, setting: ClassLessonSetting | null, now: number, days: readonly string[]): Promise<ClassLessonCurrentView | null> {
  if (!classLessonCurrent(setting, now)) return null;
  const stock = dir && days.includes(setting.date) ? await classFocusStock(dir, setting.date, setting.focusCode) : null;
  return { ...setting, name: stock?.name ?? setting.focusCode, active: stock !== null };
}

/** The card's data: up to CLASS_LESSON_DAYS open days (newest first) with their stocks' live 過前高, and the setting. */
export async function classLessonView(dir: string, now: number, file?: string | null): Promise<ClassLessonView> {
  if (!dir) return { ok: false, reason: NO_DAILY_LESSONS };
  const open = await listLessonDays(dir);
  const days: LessonDayBreakouts[] = [];
  // One day at a time: a cold cache reads each day's twenty stocks, the same files a run of that day reads.
  for (const date of open.slice(0, CLASS_LESSON_DAYS)) {
    const day = await lessonDayBreakouts(dir, date).catch(() => null);
    if (day) days.push(day);
  }
  return { ok: true, days, current: await currentView(dir, readClassLesson(file), now, open) };
}

/** Saves the teacher's day and stock until 24:00 Taipei tonight; refused unless a run can start on them. */
export async function saveClassLessonChoice(
  dir: string,
  choice: { date: string; focusCode: string },
  setBy: ClassLessonSetter,
  now: number,
  file?: string | null,
): Promise<ClassLessonSaved> {
  if (!dir) return { ok: false, reason: NO_DAILY_LESSONS };
  const open = await listLessonDays(dir);
  if (!open.includes(choice.date) || !(await classFocusStock(dir, choice.date, choice.focusCode)))
    return { ok: false, reason: NOT_PRACTISABLE };
  const setting: ClassLessonSetting = { date: choice.date, focusCode: choice.focusCode, until: endOfTaipeiDay(now), setAt: now, setBy };
  try {
    writeClassLesson(setting, file);
  } catch {
    return { ok: false, reason: NOT_SAVED };
  }
  return { ok: true, current: await currentView(dir, setting, now, open) };
}

/** 取消設定. */
export function clearClassLessonChoice(file?: string | null): ClassLessonSaved {
  clearClassLesson(file);
  return { ok: true, current: null };
}
