// 石大哥's 講師平台 (2026-11-29): who may open /coach and its data. Every /api/coach request asks again, so closing a
// teacher link (scripts/hosting/teacher-pass.mjs close) ends every device's access on its next request.
import { checkGateSession, gateConfigured, issueGateCookie } from "./gate/session.server.ts";
import { checkTeacherLink, type TeacherLinkState } from "./gate/teacher-pass.server.ts";

export type CoachViewer = { via: "link"; passId: string; label: string } | { via: "teacher" | "owner" };
export type CoachAccess = {
  viewer: CoachViewer | null;
  /** The teacher-link cookie's state, so a refusal can say whether the link was closed. */
  link: TeacherLinkState["state"];
  /** Set-Cookie values to send back: a renewed classroom entry for a teacher-link device. */
  cookies: string[];
};

/**
 * A device holding an open teacher link may, and its classroom entry (8 hours) is renewed while the link is open, so
 * 上課行情 and 學生忘記密碼 (server functions behind the entry) keep working on a page left open for days. Otherwise
 * a teacher or the site owner signed in behind the classroom entry may; `staff` is asked only then.
 */
export async function coachAccess(
  request: Request,
  staff: () => Promise<"teacher" | "owner" | null>,
  now = Date.now(),
): Promise<CoachAccess> {
  const link = checkTeacherLink(request.headers, now);
  if (link.state === "open") {
    const renew = gateConfigured() && !checkGateSession(request, now);
    return {
      viewer: { via: "link", passId: link.pass.id, label: link.pass.label },
      link: link.state,
      cookies: renew ? [issueGateCookie(now, link.pass.expiresAt)] : [],
    };
  }
  if (!checkGateSession(request, now)) return { viewer: null, link: link.state, cookies: [] };
  const who = await staff();
  return { viewer: who ? { via: who } : null, link: link.state, cookies: [] };
}
