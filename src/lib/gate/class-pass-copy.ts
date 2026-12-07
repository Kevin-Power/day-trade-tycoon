import { taipeiTimeText } from "../lessons/class-lesson.ts";

/** What a class-pass link says (shared by the server's answers and the entry screen). */
export const CLASS_PASS_CLOSED = "這個課程連結已經關閉（上課當天晚上 12:00 關閉）。請向講師索取入場碼。";
export const CLASS_PASS_INVALID = "課程連結無效。請確認是講師給的連結，或改用入場碼進入。";
export const CLASS_PASS_NOTE = "這是講師給的課程連結，不用輸入入場碼。連結只在上課當天有效，晚上 12:00 關閉。";

/**
 * A teacher's class link (the default), or a partner's (2026-12-07, 真波股研's members): a partner link lasts a season,
 * not a class day, and its screens name its label instead of the teacher and the class day.
 */
export type ClassPassKind = "class" | "partner";

/**
 * The class link checked before its form is shown (2026-11-29): a QR from an earlier week said 「不用輸入入場碼」 and
 * failed only after the box was ticked and 進入教室 pressed. POST /api/gate?check=pass `{ pass, check: true }` answers
 * this, without entering. `closedAt` and `closesAt` are ISO times; only a partner link carries `kind` and `closesAt`.
 */
export type ClassPassStatus =
  | { status: "open"; label: string; kind?: "partner"; closesAt?: string }
  | { status: "expired"; label: string; closedAt: string; kind?: "partner" }
  | { status: "invalid" };
export const CLASS_PASS_CHECKING = "確認課程連結…";
export const CLASS_PASS_CLOSED_TITLE = "這個課程連結已經關閉";
export const CLASS_PASS_INVALID_TITLE = "這個課程連結不正確";
export const CLASS_PASS_NEXT = "請跟講師拿今天的 QR，或用入場碼進入。";
export const CLASS_PASS_USE_CODE = "用入場碼進入";

// A partner's link (2026-12-07): no teacher, no class day; the label says whose members it is for.
export const PARTNER_PASS_NOTE = "這是專用連結，不用輸入入場碼。";
export const PARTNER_PASS_CHECKING = "確認連結…";
export const PARTNER_PASS_CLOSED_TITLE = "這個專用連結已經關閉";
export const PARTNER_PASS_INVALID_TITLE = "這個專用連結不正確";
export const PARTNER_PASS_NEXT = "請改用教室入場碼，或向提供這個連結的單位詢問新的連結。";
/** The gate's answer when a closed partner link is used to enter (its form shown because the check could not tell). */
export const PARTNER_PASS_CLOSED = `${PARTNER_PASS_CLOSED_TITLE}。${PARTNER_PASS_NEXT}`;
/** A link refused as no link at all, worded for a partner's members (the screen knows them by the check or the list). */
export const PARTNER_PASS_INVALID = `${PARTNER_PASS_INVALID_TITLE}。${PARTNER_PASS_NEXT}`;

/**
 * 「2027/02/28 24:00」 in Taipei, with the year (a partner link lasts a season). Midnight is written as 24:00 of the day
 * before, so a link closing at 2027-03-01 00:00 reads as lasting through 2/28, which is what it does.
 */
export function partnerTimeText(time: number): string {
  const local = time + 8 * 3_600_000;
  const midnight = local % 86_400_000 === 0;
  const shifted = new Date(local - (midnight ? 1 : 0));
  const pad = (value: number) => String(value).padStart(2, "0");
  const day = `${shifted.getUTCFullYear()}/${pad(shifted.getUTCMonth() + 1)}/${pad(shifted.getUTCDate())}`;
  return midnight ? `${day} 24:00` : `${day} ${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}`;
}

/** 「真波股研會員專用連結，有效到 2027/02/28 24:00 止」; without a closing time, only whose link it is. */
export function partnerPassLine(label: string, closesAt: string | undefined): string {
  const time = closesAt ? Date.parse(closesAt) : NaN;
  const name = `${label || "這個"}專用連結`;
  return Number.isFinite(time) ? `${name}，有效到 ${partnerTimeText(time)} 止` : name;
}

/** 「真波股研會員專用連結在 2027/02/28 24:00 關閉。」 */
export function partnerPassClosedLine(label: string, closedAt: string): string {
  const time = Date.parse(closedAt);
  const name = `${label || "這個"}專用連結`;
  return Number.isFinite(time) ? `${name}在 ${partnerTimeText(time)} 關閉。` : `${name}已經關閉。`;
}

/** 「11/24 週二課程的連結在 11/25 00:00 關閉。」 */
export function classPassClosedLine(label: string, closedAt: string): string {
  const time = Date.parse(closedAt);
  return Number.isFinite(time) ? `${label}的連結在 ${taipeiTimeText(time)} 關閉。` : `${label}的連結已經關閉。`;
}

/** A check reply as the screen uses it; anything else (an old server, a 429) is null: the form shows, as before. */
export function parseClassPassStatus(body: unknown): ClassPassStatus | null {
  if (!body || typeof body !== "object") return null;
  const { status, label, closedAt, closesAt, kind } = body as Record<string, unknown>;
  const name = typeof label === "string" && label.trim() ? label.trim().slice(0, 60) : "";
  const partner = kind === "partner";
  if (status === "open")
    return partner
      ? { status, label: name, kind: "partner", ...(typeof closesAt === "string" ? { closesAt } : {}) }
      : { status, label: name };
  if (status === "expired") {
    const closed = typeof closedAt === "string" ? closedAt : "";
    return partner ? { status, label: name, closedAt: closed, kind: "partner" } : { status, label: name || "這次課程", closedAt: closed };
  }
  if (status === "invalid") return { status };
  return null;
}

/** `/join/<token>` is a class-pass link; the token is checked by the server, here only its shape. */
export function classPassOf(pathname: string): string | null {
  const match = /^\/join\/([A-Za-z0-9_-]{20,64})\/?$/.exec(pathname);
  return match ? match[1] : null;
}
