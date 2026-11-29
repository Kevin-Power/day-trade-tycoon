import { createMiddleware } from "@tanstack/react-start";

/**
 * 2026-11-29 (石大哥 講師平台): the class-day tools (上課行情, 學生忘記密碼) open to a teacher or the site owner signed in,
 * and to a device holding an open teacher link (/coach), which has no account. Like authMiddleware: same-site
 * requests behind the classroom entry only. A request with neither an account nor an open teacher link is refused
 * here; each handler then decides who of the two may act.
 */
export const classToolsMiddleware = createMiddleware({ type: "function" }).server(async ({ next }) => {
  const { getRequest } = await import("@tanstack/react-start/server");
  const { assertSameSiteRequest } = await import("./auth/isolation.server");
  const { getSessionUser, UnauthorizedError } = await import("./auth/verify.server");
  const { requireGateSession } = await import("./gate/session.server");
  const { checkTeacherLink } = await import("./gate/teacher-pass.server");
  assertSameSiteRequest();
  const request = getRequest();
  requireGateSession(request.headers);
  const seen = checkTeacherLink(request.headers);
  const link = seen.state === "open" ? { passId: seen.pass.id } : null;
  const user = await getSessionUser();
  if (!user && !link) throw new UnauthorizedError();
  return next({ context: { user, link } });
});
