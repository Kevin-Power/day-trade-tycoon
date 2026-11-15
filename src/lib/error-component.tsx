import { useEffect } from "react";
import type { ErrorComponentProps } from "@tanstack/react-router";
import { reportClientError } from "@/lib/client-errors";
import { TriangleAlert } from "@/lib/icons";

/**
 * A page that failed to draw (2026-11-15: it said "Something went wrong" in English): what to do, in Chinese, with
 * the two ways out. The error goes to the classroom's error log; its text is shown small, for the teacher.
 */
export function AppErrorComponent({ error }: ErrorComponentProps) {
  useEffect(() => reportClientError("render", error), [error]);
  return (
    <main
      className={
        "flex min-h-screen flex-col items-center justify-center gap-3 px-6 text-center " +
        "bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-50"
      }
    >
      <span className="text-red-500" aria-hidden="true">
        <TriangleAlert size={45} />
      </span>
      <h1 className="text-lg font-semibold">這個畫面出了點問題</h1>
      <p className="max-w-md text-sm text-zinc-600 dark:text-zinc-300">
        先按「重新整理」；練習進度存在教室裡，不會不見。還是不行，回大廳再進來一次。
      </p>
      <div className="mt-2 flex gap-3">
        <button
          type="button"
          className="min-h-11 rounded-lg bg-zinc-900 px-5 text-base font-semibold text-white dark:bg-zinc-50 dark:text-zinc-900"
          onClick={() => window.location.reload()}
        >
          重新整理
        </button>
        <a
          href="/"
          className="inline-flex min-h-11 items-center rounded-lg border border-zinc-300 px-5 text-base font-semibold dark:border-zinc-700"
        >
          回大廳
        </a>
      </div>
      {error.message && (
        <p className="mt-4 max-w-md text-xs break-words text-zinc-400 dark:text-zinc-500">{error.message}</p>
      )}
    </main>
  );
}
