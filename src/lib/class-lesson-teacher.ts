import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";

// The teacher's 「上課行情」 card (2026-11-29, class 12/1): choose the class's practice day and 主角股. A teacher
// (classroomRole) or the site owner may read and set it; everyone else is refused. The work is in
// class-lesson-teacher.server.ts, loaded inside each handler so nothing of it reaches a page.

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

async function access() {
  const { requireAuthenticatedUser } = await import("@/lib/auth/verify.server");
  const { classToolsAccess } = await import("@/lib/class-lesson-teacher.server");
  const user = await requireAuthenticatedUser();
  return classToolsAccess(user, () => isSiteOwner(user));
}

/** Who the class tools are open to: "teacher", "owner" (the site owner who is not a teacher) or null. */
export const loadClassToolsAccess = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => ({ access: await access() }));

export const loadClassLesson = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => {
    const { CLASS_LESSON_NO_ACCESS, classLessonView } = await import("@/lib/class-lesson-teacher.server");
    const { marketDataDir } = await import("@/lib/lessons/market-files.server");
    if (!(await access())) return { ok: false as const, reason: CLASS_LESSON_NO_ACCESS };
    return classLessonView(marketDataDir(), Date.now());
  });

export const saveClassLesson = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .inputValidator(
    z.object({
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      focusCode: z.string().regex(/^\d{4}$/),
    }),
  )
  .handler(async ({ data }) => {
    const { CLASS_LESSON_NO_ACCESS, saveClassLessonChoice } = await import("@/lib/class-lesson-teacher.server");
    const { marketDataDir } = await import("@/lib/lessons/market-files.server");
    const who = await access();
    if (!who) return { ok: false as const, reason: CLASS_LESSON_NO_ACCESS };
    return saveClassLessonChoice(marketDataDir(), data, who, Date.now());
  });

export const clearClassLessonSetting = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async () => {
    const { CLASS_LESSON_NO_ACCESS, clearClassLessonChoice } = await import("@/lib/class-lesson-teacher.server");
    if (!(await access())) return { ok: false as const, reason: CLASS_LESSON_NO_ACCESS };
    return clearClassLessonChoice();
  });
