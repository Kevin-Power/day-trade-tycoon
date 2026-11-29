import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { classLessonView, classToolsAccess, clearClassLessonChoice, saveClassLessonChoice } from "./class-lesson-teacher.server.ts";
import type { ClassLessonSetting } from "./lessons/class-lesson.ts";
import { readClassLesson, writeClassLesson } from "./lessons/class-lesson.server.ts";
import type { MorningReply, MorningResponse } from "./morning.ts";
import { MorningMarket, resolveMorningSource } from "./morning-data.server.ts";
import { loadMorningSession, mutateMorningSession } from "./morning-session.server.ts";
import { SIX, SIX_ALL_MORNING, putRadar, withClassroom, withMarket, writeDay } from "./morning-fixtures.ts";

// 2026-11-29 (class 12/1): the teacher's class lesson, from the setting to what every student's practice opens.
const NOW = Date.parse("2026-12-01T19:30:00+08:00");
const UNTIL = Date.parse("2026-12-02T00:00:00+08:00");
const lessonOf = (date: string) => `fubon-${date.replaceAll("-", "")}-am`;
const setting = (date: string, focusCode: string, until = UNTIL): ClassLessonSetting =>
  ({ date, focusCode, until, setAt: NOW, setBy: "teacher" });
const market = (dir: string, lesson: ClassLessonSetting | null, now = NOW) => new MorningMarket(dir, { classLesson: () => lesson, now: () => now });
const openRuns = (ids: string[]) => ({ openLessonIds: async () => ids });

test("while it is in force the class day comes before the learner's open run, after a day asked for", () => withMarket(async (dir) => {
  await writeDay(dir, "2026-10-27", SIX);
  await writeDay(dir, "2026-10-28", SIX);
  const days = ["2026-10-28", "2026-10-27"];
  const target = (date: string, from: string) => ({ kind: "lesson", dir, days, lessonId: lessonOf(date), date, from });
  const params = new URLSearchParams();
  const run = openRuns([lessonOf("2026-10-28")]);
  assert.deepEqual(await resolveMorningSource(params, run, market(dir, setting("2026-10-27", "2454"))), target("2026-10-27", "class"));
  assert.deepEqual(await resolveMorningSource(new URLSearchParams({ lesson: lessonOf("2026-10-28") }), run, market(dir, setting("2026-10-27", "2454"))),
    target("2026-10-28", "query"));
  // Past its time, on a day that is not open, or on a stock no run can start on: as if there were none.
  for (const ignored of [
    setting("2026-10-27", "2454", NOW),
    setting("2026-10-26", "2454"),
    setting("2026-10-27", "9999"),
    setting("2026-10-27", "6488"),
  ])
    assert.deepEqual(await resolveMorningSource(params, run, market(dir, ignored)), target("2026-10-28", "open-run"), JSON.stringify(ignored));
  assert.deepEqual(await resolveMorningSource(params, openRuns([]), market(dir, null)), target("2026-10-28", "newest"));
}));

test("the class overlay is the class day's alone, and read once per request", () => withMarket(async (dir) => {
  await writeDay(dir, "2026-10-27", SIX);
  await writeDay(dir, "2026-10-28", SIX);
  let reads = 0;
  const data = new MorningMarket(dir, { classLesson: () => (reads++, setting("2026-10-27", "2454")), now: () => NOW });
  const classDay = (await data.picker("2026-10-27", false))!;
  assert.deepEqual(classDay.focus, { code: "2454", by: "teacher" });
  assert.equal(classDay.defaults[0], "2454");
  const other = (await data.picker("2026-10-28", false))!;
  assert.deepEqual(other.focus, { code: "2330", by: "recommended" }, "another day keeps its own 主角股");
  await data.picker("2026-10-27", true);
  assert.equal(reads, 1);
  // A new request without the setting: the day's own picker again (the class one is kept apart, not overwritten).
  assert.deepEqual((await market(dir, null).picker("2026-10-27", false))!.focus, { code: "2330", by: "recommended" });
  assert.deepEqual((await market(dir, setting("2026-10-27", "2317")).picker("2026-10-27", true))!.focus, { code: "2317", by: "teacher" },
    "a changed stock is seen at once");
}));

function served(reply: MorningReply): MorningResponse {
  assert.ok(!("unavailable" in reply), "the lesson is served");
  return reply as MorningResponse;
}

test("the practice opens the class day for members and guests alike, and a member's class run keeps the day's wording", () =>
  withMarket(async (dir) => {
    await writeDay(dir, "2026-10-20", SIX);
    await writeDay(dir, "2026-10-21", SIX_ALL_MORNING);
    await writeDay(dir, "2026-10-22", SIX_ALL_MORNING);
    await putRadar(dir, "2026-10-20", ["2454", "2330"]);
    const file = join(mkdtempSync(join(tmpdir(), "class-lesson-flow-")), "class-lesson.json");
    const saved = process.env.CLASSROOM_CLASS_LESSON_FILE;
    process.env.CLASSROOM_CLASS_LESSON_FILE = file;
    try {
      await withClassroom(async (classroom) => {
        const get = (user: string) => classroom.tx((sql) => loadMorningSession(sql, user, { dir }));
        const before = served(await get("alice"));
        assert.equal(before.picker!.date, "2026-10-22", "no class: the newest day");
        writeClassLesson({ ...setting("2026-10-21", "2603"), until: Date.now() + 3_600_000 });
        const member = served(await get("alice"));
        const guest = served(await get("guest"));
        assert.equal(member.picker!.date, "2026-10-21");
        assert.deepEqual(member.picker!.focus, { code: "2603", by: "teacher" });
        assert.deepEqual(member.picker!.defaults, guest.picker!.defaults, "the same list for everyone");
        assert.equal(member.picker!.defaults[0], "2603");
        assert.deepEqual(member.catalog.symbols.map((symbol) => symbol.code), member.picker!.defaults, "the desk shows the 主角股 first");
        const plan = { bias: "observe", focusCode: "2603", reason: "等前高確認", entry: "過前高再買", stop: "跌回前高下方就賣出" };
        const started = served(await classroom.tx((sql) => mutateMorningSession(sql, "alice",
          { action: "start", requestId: randomUUID(), plan, codes: member.picker!.defaults }, { dir, params: new URLSearchParams({ lesson: lessonOf("2026-10-21") }), clock: 0 })));
        assert.deepEqual(started.catalog.note, member.picker!.note, "a run of the class list carries its wording");
        assert.equal(served(await get("alice")).state!.id, started.state!.id, "the class day's open run comes back");
        // 取消設定: the newest day again for a learner without an open run.
        clearClassLessonChoice(file);
        assert.equal(served(await get("guest")).picker!.date, "2026-10-22");
      });
    } finally {
      if (saved === undefined) delete process.env.CLASSROOM_CLASS_LESSON_FILE;
      else process.env.CLASSROOM_CLASS_LESSON_FILE = saved;
    }
  }));

test("the teacher card: open days with their live 過前高, and a setting saved only for a stock a run can start on", () =>
  withMarket(async (dir) => {
    await writeDay(dir, "2026-10-27", SIX);
    await writeDay(dir, "2026-10-28", SIX);
    const file = join(mkdtempSync(join(tmpdir(), "class-lesson-card-")), "data", "class-lesson.json");
    const view = await classLessonView(dir, NOW, file);
    assert.ok(view.ok);
    assert.deepEqual(view.days.map((day) => day.date), ["2026-10-28", "2026-10-27"]);
    assert.equal(view.days[0].stocks.length, 6);
    assert.equal(view.days[0].recommended, "2330");
    assert.equal(view.current, null);
    assert.deepEqual(await saveClassLessonChoice(dir, { date: "2026-10-27", focusCode: "9999" }, "teacher", NOW, file),
      { ok: false, reason: "這天或這檔股票目前不能練習，請重新選擇" });
    assert.deepEqual(await saveClassLessonChoice(dir, { date: "2026-10-26", focusCode: "2330" }, "teacher", NOW, file),
      { ok: false, reason: "這天或這檔股票目前不能練習，請重新選擇" });
    assert.equal(readClassLesson(file), null, "nothing written for a refused choice");
    const saved = await saveClassLessonChoice(dir, { date: "2026-10-27", focusCode: "2454" }, "owner", NOW, file);
    const current = { date: "2026-10-27", focusCode: "2454", name: "聯發科", until: UNTIL, setAt: NOW, setBy: "owner", active: true };
    assert.deepEqual(saved, { ok: true, current });
    assert.deepEqual(readClassLesson(file), { date: "2026-10-27", focusCode: "2454", until: UNTIL, setAt: NOW, setBy: "owner" });
    const again = await classLessonView(dir, NOW, file);
    assert.ok(again.ok);
    assert.deepEqual(again.current, current);
    const after = await classLessonView(dir, UNTIL, file);
    assert.ok(after.ok);
    assert.equal(after.current, null, "past 24:00 it is shown as none");
    assert.deepEqual(clearClassLessonChoice(file), { ok: true, current: null });
    assert.equal(readClassLesson(file), null);
    assert.deepEqual(await classLessonView("", NOW, file), { ok: false, reason: "這個教室沒有每日教材，不能設定上課行情" });
  }));

test("the class tools are a teacher's or the site owner's, nobody else's", async () => {
  const config = { teacherIds: "t1", teacherEmails: "teacher@example.com" };
  let asked = 0;
  const owner = (answer: boolean) => async () => (asked++, answer);
  assert.equal(await classToolsAccess({ id: "t1", email: null }, owner(false), config), "teacher");
  assert.equal(await classToolsAccess({ id: "x", email: "teacher@example.com", emailVerified: true }, owner(false), config), "teacher");
  assert.equal(asked, 0, "a teacher is never looked up as the owner");
  assert.equal(await classToolsAccess({ id: "o1", email: "owner@example.com", emailVerified: true }, owner(true), config), "owner");
  assert.equal(await classToolsAccess({ id: "s1", email: "teacher@example.com", emailVerified: false }, owner(false), config), null);
  assert.equal(await classToolsAccess({ id: "s2", email: null }, owner(false), config), null);
});
