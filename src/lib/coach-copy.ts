// 石大哥's 講師平台 (2026-11-29): what the coach pages and their server answers share. Types and words only, safe for
// the browser.
import type { CoachClassCount, CoachRisk, CoachStudent } from "./coach-records.ts";
import type { CoachLiveCounts, CoachPastDay, CoachReflection, CoachScores } from "./coach-stats.ts";
import { lessonDayText } from "./lessons/class-lesson.ts";

export const COACH_TITLE = "講師平台";
export const COACH_LINK_CLOSED = "這個講師連結已經關閉，請跟管理者拿新的連結。";
export const COACH_LINK_EXPIRED = "這台裝置的講師平台登入已超過 30 天，請再點一次講師連結。";
export const COACH_LINK_NONE = "請用講師專屬連結打開這一頁，或先用講師帳號登入。";
export const COACH_BUSY = "嘗試太多次了，請過幾分鐘再點一次講師連結。";
export const COACH_OFFLINE = "連不上網站，請確認網路後再試一次。";
export const COACH_NO_ACCESS = "請重新打開講師連結。";

/** Why /coach is not open: the link's state, or that it was refused just now (`?link=` after /coach/<token>). */
export type CoachRefusal = "closed" | "expired" | "none" | "busy";
export function coachRefusalText(reason: CoachRefusal): string {
  if (reason === "closed") return COACH_LINK_CLOSED;
  if (reason === "expired") return COACH_LINK_EXPIRED;
  if (reason === "busy") return COACH_BUSY;
  return COACH_LINK_NONE;
}

/** `/coach/<token>` is a teacher link; the token is checked by the server, here only its shape. */
export function coachTokenOf(pathname: string): string | null {
  const match = /^\/coach\/([A-Za-z0-9_-]{32,64})\/?$/.exec(pathname);
  return match ? match[1] : null;
}

/** /coach and /coach/<anything>: pages that check their own access (the classroom entry screen never covers them). */
export function isCoachPath(pathname: string): boolean {
  return /^\/coach(\/[^/]*)?\/?$/.test(pathname);
}

export type CoachSession =
  | { ok: true; title: string; via: "link" | "teacher" | "owner"; today: string }
  | { ok: false; reason: CoachRefusal };

/** 上課行情 as students get it tonight: the teacher's choice, else the day's recommended 主角股 (null: none). */
export type CoachLesson = { date: string; code: string | null; name: string; by: "teacher" | "recommended" | null };

export type CoachLiveView = {
  ok: true;
  at: number;
  date: string;
  /** "pending": still being worked out (the first look at a day reads its stocks). */
  lesson: CoachLesson | null | "pending";
  counts: CoachLiveCounts;
};

export type CoachDayView = { ok: true; date: string; scores: CoachScores; risk: CoachRisk; reflections: CoachReflection[] };

/** 出席紀錄 (2026-12-04): the class days with their head counts, and every account's record. */
export type CoachStudentsView = { ok: true; today: string; classes: CoachClassCount[]; students: CoachStudent[] };

export type CoachHistoryView = { ok: true; today: string; days: CoachPastDay[]; practiceDays: string[] };

export type CoachFailure = { ok: false; reason: string; status?: number };

/** Guests' practice records are deleted after 30 days (guest-link.server.ts), so older days keep only accounts. */
export const COACH_GUEST_RETENTION_NOTE = "訪客的練習紀錄 30 天後會自動刪除，這一天的排行和復盤只剩有帳號的學員。";
export const COACH_GUEST_RETENTION_DAYS = 30;

const TAIPEI_MS = 8 * 60 * 60 * 1000;

/** "20:15:03" in Taipei. */
export function taipeiClock(ms: number): string {
  return new Date(ms + TAIPEI_MS).toISOString().slice(11, 19);
}

/** 「今天 12/1（二）」 or 「11/24（二）」. */
export function coachDayText(date: string, today: string): string {
  return date === today ? `今天 ${lessonDayText(date)}` : lessonDayText(date);
}

/** Whole days from `date` to `today` (both YYYY-MM-DD). */
export function daysBetween(date: string, today: string): number {
  return Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) / 86_400_000);
}

/** 「+12,000」, 「−800」, 「0」: a result in 元, signed. */
export function pnlText(pnl: number): string {
  const abs = Math.abs(Math.round(pnl)).toLocaleString("zh-TW");
  return pnl > 0 ? `+${abs}` : pnl < 0 ? `−${abs}` : "0";
}

/** 紅漲綠跌: a result's colour class (up red, down green). */
export const pnlTone = (pnl: number) => (pnl > 0 ? "text-up" : pnl < 0 ? "text-down" : "text-muted");

/** 「45%」, or 「—」 with nothing to divide by. */
export function percentText(part: number, whole: number): string {
  return whole > 0 ? `${Math.round((part / whole) * 100)}%` : "—";
}
