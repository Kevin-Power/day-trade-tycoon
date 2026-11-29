// The class lesson file (2026-11-29, class 12/1): `class-lesson.json` beside class-passes.json, i.e. beside the PGlite
// folder in the runtime's `data/` (or CLASSROOM_CLASS_LESSON_FILE, absolute). Read on every practice request through
// a stat cache, so a teacher's choice (or `取消設定`) takes effect within a request, without a restart; written whole
// through a temporary file and a rename, so a reader never meets half a file. Never imported by a page.
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { CLASS_LESSON_MAX_BYTES, classLessonText, parseClassLesson, type ClassLessonSetting } from "./class-lesson.ts";

/** `CLASSROOM_CLASS_LESSON_FILE` (absolute only), else `class-lesson.json` beside the PGlite folder; null: none. */
export function classLessonFile(): string | null {
  const explicit = process.env.CLASSROOM_CLASS_LESSON_FILE?.trim();
  if (explicit) return isAbsolute(explicit) ? explicit : null;
  const data = process.env.PGLITE_DATA_DIR?.trim();
  return data && isAbsolute(data) ? join(dirname(data), "class-lesson.json") : null;
}

let cache: { file: string; mtimeMs: number; size: number; setting: ClassLessonSetting | null } | null = null;

/** The setting in the file, whether or not it is still in force; a missing, oversized or broken file means none. */
export function readClassLesson(file = classLessonFile()): ClassLessonSetting | null {
  if (!file) return null;
  try {
    const info = statSync(file);
    if (cache && cache.file === file && cache.mtimeMs === info.mtimeMs && cache.size === info.size) return cache.setting;
    const setting = info.isFile() && info.size <= CLASS_LESSON_MAX_BYTES ? parseClassLesson(readFileSync(file, "utf8")) : null;
    cache = { file, mtimeMs: info.mtimeMs, size: info.size, setting };
    return setting;
  } catch {
    return null;
  }
}

/** Replaces the file whole (temporary file, then rename). Throws when there is no file to write to. */
export function writeClassLesson(setting: ClassLessonSetting, file = classLessonFile()): void {
  if (!file) throw new Error("class lesson file is not configured");
  mkdirSync(dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
  try {
    writeFileSync(temporary, classLessonText(setting), { flag: "wx" });
    renameSync(temporary, file);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
  // Seen at once by this process even if the rename kept a time and size the cache already knew.
  try {
    const info = statSync(file);
    cache = { file, mtimeMs: info.mtimeMs, size: info.size, setting };
  } catch {
    cache = null;
  }
}

/** 取消設定: the file goes, so every lesson opens as it would without a class. */
export function clearClassLesson(file = classLessonFile()): void {
  if (!file) return;
  rmSync(file, { force: true });
  cache = null;
}
