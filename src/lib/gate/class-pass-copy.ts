import { taipeiTimeText } from "../lessons/class-lesson.ts";

/** What a class-pass link says (shared by the server's answers and the entry screen). */
export const CLASS_PASS_CLOSED = "這個課程連結已經關閉（上課當天晚上 12:00 關閉）。請向講師索取入場碼。";
export const CLASS_PASS_INVALID = "課程連結無效。請確認是講師給的連結，或改用入場碼進入。";
export const CLASS_PASS_NOTE = "這是講師給的課程連結，不用輸入入場碼。連結只在上課當天有效，晚上 12:00 關閉。";

/**
 * The class link checked before its form is shown (2026-11-29): a QR from an earlier week said 「不用輸入入場碼」 and
 * failed only after the box was ticked and 進入教室 pressed. POST /api/gate?check=pass `{ pass, check: true }` answers
 * this, without entering. `closedAt` is an ISO time.
 */
export type ClassPassStatus =
  | { status: "open"; label: string }
  | { status: "expired"; label: string; closedAt: string }
  | { status: "invalid" };
export const CLASS_PASS_CHECKING = "確認課程連結…";
export const CLASS_PASS_CLOSED_TITLE = "這個課程連結已經關閉";
export const CLASS_PASS_INVALID_TITLE = "這個課程連結不正確";
export const CLASS_PASS_NEXT = "請跟講師拿今天的 QR，或用入場碼進入。";
export const CLASS_PASS_USE_CODE = "用入場碼進入";

/** 「11/24 週二課程的連結在 11/25 00:00 關閉。」 */
export function classPassClosedLine(label: string, closedAt: string): string {
  const time = Date.parse(closedAt);
  return Number.isFinite(time) ? `${label}的連結在 ${taipeiTimeText(time)} 關閉。` : `${label}的連結已經關閉。`;
}

/** A check reply as the screen uses it; anything else (an old server, a 429) is null: the form shows, as before. */
export function parseClassPassStatus(body: unknown): ClassPassStatus | null {
  if (!body || typeof body !== "object") return null;
  const { status, label, closedAt } = body as Record<string, unknown>;
  const name = typeof label === "string" && label.trim() ? label.trim().slice(0, 60) : "";
  if (status === "open") return { status, label: name };
  if (status === "expired") return { status, label: name || "這次課程", closedAt: typeof closedAt === "string" ? closedAt : "" };
  if (status === "invalid") return { status };
  return null;
}

/** `/join/<token>` is a class-pass link; the token is checked by the server, here only its shape. */
export function classPassOf(pathname: string): string | null {
  const match = /^\/join\/([A-Za-z0-9_-]{20,64})\/?$/.exec(pathname);
  return match ? match[1] : null;
}
