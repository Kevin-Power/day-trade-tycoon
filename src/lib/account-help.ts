import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { classToolsMiddleware } from "@/lib/class-tools-middleware";

// POST keeps the email out of URLs and request logs; the handlers import their server code lazily.
const emailInput = z.object({ email: z.string().max(320) }).strict();

/**
 * 2026-11-29 (class 12/1): after Better Auth's single 401 the login page asks once whether a real (non-guest) account
 * exists for the email, so it can say 「還沒有註冊」 instead of 「密碼不對」. Needs the classroom entry cookie and this
 * site's Origin; answers only `exists`, and `ok: false` when it will not answer (the page then says both).
 */
export const checkAccountEmail = createServerFn({ method: "POST" })
  .inputValidator(emailInput)
  .handler(async ({ data }): Promise<{ ok: true; exists: boolean } | { ok: false }> => {
    const { getRequest } = await import("@tanstack/react-start/server");
    const { checkGateSession, isAllowedGateOrigin } = await import("@/lib/gate/session.server");
    const { accountCheckLimits, accountExists } = await import("@/lib/account-help.server");
    const request = getRequest();
    if (!request || !isAllowedGateOrigin(request) || !checkGateSession(request)) return { ok: false };
    if (!accountCheckLimits.take(request.headers)) return { ok: false };
    const { getSql } = await import("@/lib/db");
    return { ok: true, exists: await accountExists(await getSql(), data.email) };
  });

/**
 * 2026-11-29 (class 12/1): 忘記密碼 means 「找講師」 (the site sends no mail). A teacher or the site owner gives a learner
 * a new password, shown once; the learner's other sessions are signed out. Teachers and the owner cannot be reset here.
 * 2026-11-29 (石大哥 講師平台): a device holding an open teacher link (/coach, no account) may too.
 */
export const resetStudentPassword = createServerFn({ method: "POST" })
  .middleware([classToolsMiddleware])
  .inputValidator(emailInput)
  .handler(async ({ data, context }) => {
    const { getSql } = await import("@/lib/db");
    const { auth } = await import("@/lib/auth/server");
    const { betterAuthPasswordWriter, resetStudentPasswordWith, teacherConfig } = await import(
      "@/lib/account-help.server"
    );
    return resetStudentPasswordWith({
      sql: await getSql(),
      caller: context.user,
      link: context.link,
      email: data.email,
      config: teacherConfig(),
      writer: betterAuthPasswordWriter(await auth.$context),
    });
  });
