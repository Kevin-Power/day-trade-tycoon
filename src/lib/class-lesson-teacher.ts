import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { classToolsMiddleware } from "@/lib/class-tools-middleware";
import type { VerifiedUser } from "@/lib/auth/verify.server";

// The teacher's 「上課行情」 card (2026-11-29, class 12/1): choose the class's practice day and 主角股. A teacher
// (classroomRole) or the site owner may read and set it, and (2026-11-29, 石大哥 講師平台) a device holding an open
// teacher link; everyone else is refused. The work is in class-lesson-teacher.server.ts, loaded inside each handler
// so nothing of it reaches a page.

/** The site owner: the verified account of the one-time setup, checked against the database on every call. */
async function isSiteOwner(user: { id: string; emailVerified: boolean }): Promise<boolean> {
  const { withSqlTransaction } = await import("@/lib/db");
  const { CourseInquiryError, requireCourseInquiryOwner } = await import("@/lib/course-inquiries.server");
  try {
    await withSqlTransaction((sql) => requireCourseInquiryOwner(sql, user));
    return true;
  } catch (error) {
    if (error instanceof CourseInquiryError) return false;
    throw error;
  }
}

type ToolsContext = { user: VerifiedUser | null; link: { passId: string } | null };

/** "teacher" or "owner" by the signed-in account, else "link" for an open teacher link, else null. */
async function access(context: ToolsContext): Promise<"teacher" | "owner" | "link" | null> {
  const { classToolsAccess } = await import("@/lib/class-lesson-teacher.server");
  const user = context.user;
  const who = user ? await classToolsAccess(user, () => isSiteOwner(user)) : null;
  return who ?? (context.link ? "link" : null);
}

/** After 上課行情 changes, the 講師平台's 今晚上課 shows it at its next refresh, not a minute later. */
async function forgetCoachLesson() {
  const { forgetCoachLesson: forget } = await import("@/lib/coach-data.server");
  forget();
}

/** Who the class tools are open to: "teacher", "owner" (the site owner who is not a teacher), "link" or null. */
export const loadClassToolsAccess = createServerFn({ method: "GET" })
  .middleware([classToolsMiddleware])
  .handler(async ({ context }) => ({ access: await access(context) }));

export const loadClassLesson = createServerFn({ method: "GET" })
  .middleware([classToolsMiddleware])
  .handler(async ({ context }) => {
    const { CLASS_LESSON_NO_ACCESS, classLessonView } = await import("@/lib/class-lesson-teacher.server");
    const { marketDataDir } = await import("@/lib/lessons/market-files.server");
    if (!(await access(context))) return { ok: false as const, reason: CLASS_LESSON_NO_ACCESS };
    return classLessonView(marketDataDir(), Date.now());
  });

export const saveClassLesson = createServerFn({ method: "POST" })
  .middleware([classToolsMiddleware])
  .inputValidator(
    z.object({
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      focusCode: z.string().regex(/^\d{4}$/),
    }),
  )
  .handler(async ({ data, context }) => {
    const { CLASS_LESSON_NO_ACCESS, saveClassLessonChoice } = await import("@/lib/class-lesson-teacher.server");
    const { marketDataDir } = await import("@/lib/lessons/market-files.server");
    const who = await access(context);
    if (!who) return { ok: false as const, reason: CLASS_LESSON_NO_ACCESS };
    // The teacher's own link sets it as the teacher does (the setting file knows teacher, owner and cli).
    const saved = await saveClassLessonChoice(marketDataDir(), data, who === "link" ? "teacher" : who, Date.now());
    if (saved.ok) await forgetCoachLesson();
    return saved;
  });

export const clearClassLessonSetting = createServerFn({ method: "POST" })
  .middleware([classToolsMiddleware])
  .handler(async ({ context }) => {
    const { CLASS_LESSON_NO_ACCESS, clearClassLessonChoice } = await import("@/lib/class-lesson-teacher.server");
    if (!(await access(context))) return { ok: false as const, reason: CLASS_LESSON_NO_ACCESS };
    const cleared = clearClassLessonChoice();
    await forgetCoachLesson();
    return cleared;
  });
