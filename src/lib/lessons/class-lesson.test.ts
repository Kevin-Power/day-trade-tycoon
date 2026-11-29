import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  classLessonCurrent,
  classLessonLine,
  classLessonText,
  endOfTaipeiDay,
  lessonDayText,
  parseClassLesson,
  taipeiTimeText,
  type ClassLessonSetting,
} from "./class-lesson.ts";
import { classLessonFile, clearClassLesson, readClassLesson, writeClassLesson } from "./class-lesson.server.ts";

// 2026-11-29 (class 12/1): the teacher's practice day and 主角股 for the class, in a file beside the database.
const SET_AT = Date.parse("2026-12-01T19:05:00+08:00");
const MIDNIGHT = Date.parse("2026-12-02T00:00:00+08:00");
const SETTING: ClassLessonSetting = { date: "2026-11-27", focusCode: "2308", until: MIDNIGHT, setAt: SET_AT, setBy: "teacher" };

test("the file's text round-trips; anything else is no setting", () => {
  assert.deepEqual(parseClassLesson(classLessonText(SETTING)), SETTING);
  assert.deepEqual(parseClassLesson("\uFEFF" + classLessonText(SETTING)), SETTING, "a byte order mark is fine");
  const doc = JSON.parse(classLessonText(SETTING));
  assert.deepEqual(doc, { date: "2026-11-27", focusCode: "2308", until: "2026-12-01T16:00:00.000Z", setAt: "2026-12-01T11:05:00.000Z", setBy: "teacher" });
  for (const broken of [
    "", "{", "[]", "null", JSON.stringify({ ...doc, date: "2026-11-31" }), JSON.stringify({ ...doc, date: "11/27" }),
    JSON.stringify({ ...doc, focusCode: "00878" }), JSON.stringify({ ...doc, focusCode: 2308 }), JSON.stringify({ ...doc, until: "tonight" }),
    JSON.stringify({ ...doc, until: undefined }),
  ])
    assert.equal(parseClassLesson(broken), null, broken);
  // A setter the app does not know is the CLI's; a missing setAt is its closing time.
  assert.equal(parseClassLesson(JSON.stringify({ ...doc, setBy: "someone" }))!.setBy, "cli");
  assert.equal(parseClassLesson(JSON.stringify({ ...doc, setAt: undefined }))!.setAt, MIDNIGHT);
});

test("a setting is in force until its time; a day set in class ends at 24:00 Taipei", () => {
  assert.equal(classLessonCurrent(SETTING, MIDNIGHT - 1), true);
  assert.equal(classLessonCurrent(SETTING, MIDNIGHT), false);
  assert.equal(classLessonCurrent(null, SET_AT), false);
  assert.equal(endOfTaipeiDay(SET_AT), MIDNIGHT);
  assert.equal(endOfTaipeiDay(Date.parse("2026-12-01T00:00:00+08:00")), MIDNIGHT, "just after midnight: that day");
  assert.equal(endOfTaipeiDay(Date.parse("2026-12-01T23:59:59+08:00")), MIDNIGHT);
  assert.equal(endOfTaipeiDay(Date.parse("2026-12-01T07:30:00Z")), MIDNIGHT, "15:30 Taipei, still 12/1");
  assert.equal(endOfTaipeiDay(Date.parse("2026-12-01T16:00:00Z")), Date.parse("2026-12-03T00:00:00+08:00"), "00:00 Taipei 12/2");
});

test("the words for the plan and the teacher card", () => {
  assert.equal(lessonDayText("2026-11-27"), "11/27（五）");
  assert.equal(lessonDayText("2026-12-01"), "12/1（二）");
  assert.equal(lessonDayText("2026-11-29"), "11/29（日）");
  assert.equal(classLessonLine("2026-11-27", "台達電"), "講師指定：11/27（五）台達電");
  assert.equal(taipeiTimeText(MIDNIGHT), "12/2 00:00");
  assert.equal(taipeiTimeText(SET_AT), "12/1 19:05");
});

test("the app reads the file through a stat cache and writes it whole; a missing, big or broken file is none", () => {
  const dir = mkdtempSync(join(tmpdir(), "class-lesson-"));
  const file = join(dir, "data", "class-lesson.json");
  assert.equal(readClassLesson(file), null);
  writeClassLesson(SETTING, file);
  assert.deepEqual(readClassLesson(file), SETTING);
  assert.deepEqual(readdirSync(join(dir, "data")), ["class-lesson.json"], "no temporary file left");
  // Another writer (the CLI) replaces it: seen at the next read.
  writeFileSync(file, classLessonText({ ...SETTING, focusCode: "2330", setBy: "cli" }));
  assert.equal(readClassLesson(file)!.focusCode, "2330");
  writeFileSync(file, classLessonText(SETTING) + " ".repeat(5000));
  assert.equal(readClassLesson(file), null, "over 4 KB");
  writeFileSync(file, "{ not json");
  assert.equal(readClassLesson(file), null);
  writeClassLesson({ ...SETTING, focusCode: "2454" }, file);
  assert.equal(readClassLesson(file)!.focusCode, "2454");
  clearClassLesson(file);
  assert.equal(readClassLesson(file), null);
  clearClassLesson(file); // nothing to clear is fine
  assert.equal(readClassLesson(null), null);
  assert.throws(() => writeClassLesson(SETTING, null), /not configured/);
});

test("the file sits beside class-passes.json unless set explicitly (absolute only)", () => {
  const saved = { data: process.env.PGLITE_DATA_DIR, file: process.env.CLASSROOM_CLASS_LESSON_FILE };
  try {
    delete process.env.CLASSROOM_CLASS_LESSON_FILE;
    process.env.PGLITE_DATA_DIR = join(tmpdir(), "runtime", "data", "pglite");
    assert.equal(classLessonFile(), join(tmpdir(), "runtime", "data", "class-lesson.json"));
    process.env.CLASSROOM_CLASS_LESSON_FILE = join(tmpdir(), "elsewhere.json");
    assert.equal(classLessonFile(), join(tmpdir(), "elsewhere.json"));
    process.env.CLASSROOM_CLASS_LESSON_FILE = "relative.json";
    assert.equal(classLessonFile(), null);
    delete process.env.PGLITE_DATA_DIR;
    delete process.env.CLASSROOM_CLASS_LESSON_FILE;
    assert.equal(classLessonFile(), null);
  } finally {
    if (saved.data === undefined) delete process.env.PGLITE_DATA_DIR;
    else process.env.PGLITE_DATA_DIR = saved.data;
    if (saved.file === undefined) delete process.env.CLASSROOM_CLASS_LESSON_FILE;
    else process.env.CLASSROOM_CLASS_LESSON_FILE = saved.file;
  }
});
