import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { summarizeMorningClass } from "@/lib/morning-class-summary";

/**
 * Teacher-only: the class's completed daily-lesson rounds, summed per lesson day (2026-11-08, 本課總結). Guests are
 * not class members, so they never appear; abandoned rounds are left out, as the learner's own records leave them.
 * Rounds started under a partner's link (2026-12-07, 真波股研) are left out too, as on the coach pages. The query is
 * loadMorningClassRows (morning-teacher.server.ts), which runs in a test.
 */
export const loadMorningClassSummary = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const { getSql } = await import("@/lib/db");
    const { requireAuthenticatedUser } = await import("@/lib/auth/verify.server");
    const { classroomRole } = await import("@/lib/classroom-policy");
    const { loadMorningClassRows } = await import("@/lib/morning-teacher.server");
    const user = await requireAuthenticatedUser();
    if (
      classroomRole(user, {
        teacherIds: process.env.CLASSROOM_TEACHER_IDS,
        teacherEmails: process.env.TEACHER_EMAILS,
      }) !== "teacher"
    )
      return { ok: false as const, reason: "此帳號尚未由管理員授予講師權限" };
    const sql = await getSql();
    const me = await sql<{ class_code: string }>`SELECT class_code FROM classroom_profiles WHERE user_id = ${context.userId}`;
    if (!me[0]) return { ok: false as const, reason: "請先完成講師的班級資料" };
    return { ok: true as const, lessons: summarizeMorningClass(await loadMorningClassRows(sql, me[0].class_code)) };
  });
