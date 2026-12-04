// 石大哥's 講師平台 (2026-11-29): the coach pages' requests to /api/coach (src/routes/api/coach/$.ts).
import type {
  CoachDayView,
  CoachFailure,
  CoachHistoryView,
  CoachLiveView,
  CoachRefusal,
  CoachSession,
  CoachStudentsView,
} from "./coach-copy.ts";

/** Opening a teacher link: "ok", refused ("closed"; "busy" after too many tries) or "offline" (try again). */
export async function enterCoach(token: string): Promise<"ok" | "closed" | "busy" | "offline"> {
  try {
    const response = await fetch("/api/coach/enter", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token }),
      cache: "no-store",
    });
    if (response.status === 429) return "busy";
    const body = (await response.json().catch(() => null)) as { ok?: boolean } | null;
    if (body?.ok) return "ok";
    return response.status >= 500 ? "offline" : "closed";
  } catch {
    return "offline";
  }
}

const REFUSALS: readonly CoachRefusal[] = ["closed", "expired", "none", "busy"];

/** Who is looking; null when the site cannot be reached. */
export async function loadCoachSession(): Promise<CoachSession | null> {
  try {
    const response = await fetch("/api/coach/session", { cache: "no-store" });
    const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (body?.ok === true && typeof body.title === "string")
      return {
        ok: true,
        title: body.title,
        via: body.via === "link" || body.via === "owner" ? body.via : "teacher",
        today: typeof body.today === "string" ? body.today : "",
      };
    if (response.status === 401 || response.status === 429) {
      const reason = REFUSALS.find((item) => item === body?.reason) ?? (response.status === 429 ? "busy" : "none");
      return { ok: false, reason };
    }
    return null;
  } catch {
    return null;
  }
}

export async function leaveCoach(): Promise<boolean> {
  try {
    return (await fetch("/api/coach/session", { method: "DELETE", cache: "no-store" })).ok;
  } catch {
    return false;
  }
}

async function load<T extends { ok: true }>(path: string): Promise<T | CoachFailure> {
  try {
    const response = await fetch(path, { cache: "no-store" });
    const body = (await response.json().catch(() => null)) as (T | CoachFailure) | null;
    if (body && body.ok === true && response.ok) return body;
    return { ok: false, reason: (body as CoachFailure | null)?.reason ?? "unavailable", status: response.status };
  } catch {
    return { ok: false, reason: "offline" };
  }
}

export const loadCoachLive = () => load<CoachLiveView>("/api/coach/live");
export const loadCoachHistory = () => load<CoachHistoryView>("/api/coach/history");
export const loadCoachDay = (date: string) => load<CoachDayView>(`/api/coach/day?date=${encodeURIComponent(date)}`);
export const loadCoachStudents = () => load<CoachStudentsView>("/api/coach/students");

/** What a failed load says on the page. */
export function coachFailureText(failure: CoachFailure): string {
  if (failure.status === 401) return "講師平台的登入已經結束，請重新打開講師連結。";
  if (failure.reason === "offline") return "連不上網站，請確認網路，稍後會再試。";
  if (failure.reason === "busy") return "更新太頻繁了，稍等一下會再試。";
  return "暫時讀不到資料，稍後會再試。";
}
