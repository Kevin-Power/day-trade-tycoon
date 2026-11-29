import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { classLessonPath, clearClassLesson, endOfTaipeiDay, setClassLesson, showClassLesson } from './class-lesson.mjs';
import { endOfTaipeiDay as appEndOfDay } from '../../src/lib/lessons/class-lesson.ts';
import { readClassLesson } from '../../src/lib/lessons/class-lesson.server.ts';

// 2026-11-29 (class 12/1): the CLI writes the file the teacher's 上課行情 card writes, and the app reads it.
const NOW = Date.parse('2026-12-01T19:30:00+08:00');
const MIDNIGHT = Date.parse('2026-12-02T00:00:00+08:00');

test('set writes what the app reads, until 24:00 Taipei of the day by default', () => {
  const runtime = mkdtempSync(join(tmpdir(), 'class-lesson-runtime-'));
  const written = setClassLesson(runtime, { date: '2026-11-27', focus: '2308', now: NOW });
  assert.equal(written.file, classLessonPath(runtime));
  assert.equal(written.file, join(runtime, 'data', 'class-lesson.json'), 'beside class-passes.json');
  assert.equal(endOfTaipeiDay(NOW), MIDNIGHT);
  assert.equal(endOfTaipeiDay(NOW), appEndOfDay(NOW), 'the CLI and the app end a day alike');
  assert.deepEqual(readClassLesson(written.file), { date: '2026-11-27', focusCode: '2308', until: MIDNIGHT, setAt: NOW, setBy: 'cli' });
  assert.deepEqual(JSON.parse(readFileSync(written.file, 'utf8')), {
    date: '2026-11-27', focusCode: '2308', until: '2026-12-01T16:00:00.000Z', setAt: '2026-12-01T11:30:00.000Z', setBy: 'cli',
  });
});

test('show says whether it is still in force; clear removes it and the app sees none', () => {
  const runtime = mkdtempSync(join(tmpdir(), 'class-lesson-runtime-'));
  assert.deepEqual(showClassLesson(runtime, NOW), { file: classLessonPath(runtime), set: false });
  setClassLesson(runtime, { date: '2026-11-27', focus: '2308', until: '2026-12-01T21:00:00+08:00', now: NOW });
  assert.equal(showClassLesson(runtime, NOW).inForce, true);
  assert.equal(showClassLesson(runtime, Date.parse('2026-12-01T21:00:00+08:00')).inForce, false);
  assert.deepEqual(clearClassLesson(runtime), { file: classLessonPath(runtime), cleared: true });
  assert.equal(existsSync(classLessonPath(runtime)), false);
  assert.equal(readClassLesson(classLessonPath(runtime)), null);
  assert.deepEqual(clearClassLesson(runtime), { file: classLessonPath(runtime), cleared: false }, 'clearing twice is fine');
});

test('set refuses a bad day, code or closing time', () => {
  const runtime = mkdtempSync(join(tmpdir(), 'class-lesson-runtime-'));
  assert.throws(() => setClassLesson(runtime, { date: '2026-11-31', focus: '2308', now: NOW }), /--date/);
  assert.throws(() => setClassLesson(runtime, { date: '11/27', focus: '2308', now: NOW }), /--date/);
  assert.throws(() => setClassLesson(runtime, { date: '2026-11-27', focus: '00878', now: NOW }), /--focus/);
  assert.throws(() => setClassLesson(runtime, { date: '2026-11-27', now: NOW }), /--focus/);
  assert.throws(() => setClassLesson(runtime, { date: '2026-11-27', focus: '2308', until: 'tonight', now: NOW }), /--until/);
  assert.throws(() => setClassLesson(runtime, { date: '2026-11-27', focus: '2308', until: '2026-12-01T19:00:00+08:00', now: NOW }), /already past/);
  assert.throws(() => setClassLesson(runtime, { date: '2026-11-27', focus: '2308', until: '2026-12-31T00:00:00+08:00', now: NOW }), /7 days/);
  assert.equal(existsSync(classLessonPath(runtime)), false, 'nothing written');
});
