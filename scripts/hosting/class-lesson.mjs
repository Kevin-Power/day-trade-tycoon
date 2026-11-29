// The class lesson (2026-11-29, class 12/1): the practice day and 主角股 the teacher picks for a class, the same file
// the teacher's 「上課行情」 card writes: <runtime>/data/class-lesson.json. While it is in force, every student (guest or
// member) opening the practice without naming a day gets that day, with the stock first. The app reads the file on
// each request, so setting or clearing it needs no restart; it also checks that the day is open and the stock can be
// practised that day, and ignores the file otherwise.
//
//   node scripts/hosting/class-lesson.mjs show  --runtime <dir>
//   node scripts/hosting/class-lesson.mjs set   --runtime <dir> --date 2026-11-27 --focus 2308 [--until 2026-12-02T00:00:00+08:00]
//   node scripts/hosting/class-lesson.mjs clear --runtime <dir>
//
// Without --until a setting ends at 24:00 Asia/Taipei of the day it is made.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const TAIPEI_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export function classLessonPath(runtime) {
  return join(resolve(runtime), 'data', 'class-lesson.json');
}

/** 24:00 Asia/Taipei of the day `now` falls on (the same rule as src/lib/lessons/class-lesson.ts). */
export function endOfTaipeiDay(now) {
  const day = new Date(now + TAIPEI_MS).toISOString().slice(0, 10);
  return Date.parse(`${day}T00:00:00Z`) - TAIPEI_MS + DAY_MS;
}

const taipeiText = (time) => new Date(time).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false });
const realDate = (date) =>
  /^\d{4}-\d{2}-\d{2}$/.test(date ?? '') && new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) === date;

function readDoc(file) {
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
}

function writeDoc(file, doc) {
  mkdirSync(resolve(file, '..'), { recursive: true });
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(temporary, JSON.stringify(doc, null, 2) + '\n', { flag: 'wx' });
  renameSync(temporary, file);
}

/** Writes the setting; returns what was written. */
export function setClassLesson(runtime, { date, focus, until, now = Date.now() }) {
  if (!realDate(date)) throw new Error('--date: a lesson day, e.g. 2026-11-27');
  if (!/^\d{4}$/.test(focus ?? '')) throw new Error('--focus: a 4-digit stock code, e.g. 2308');
  const ends = until === undefined ? endOfTaipeiDay(now) : Date.parse(until);
  if (!Number.isFinite(ends)) throw new Error('--until: a date and time, e.g. 2026-12-02T00:00:00+08:00');
  if (ends <= now) throw new Error('--until is already past');
  if (ends - now > 7 * DAY_MS) throw new Error('--until: at most 7 days ahead');
  const file = classLessonPath(runtime);
  const doc = { date, focusCode: focus, until: new Date(ends).toISOString(), setAt: new Date(now).toISOString(), setBy: 'cli' };
  writeDoc(file, doc);
  return { file, ...doc };
}

/** Removes the setting (nothing to remove is fine). */
export function clearClassLesson(runtime) {
  const file = classLessonPath(runtime);
  const existed = existsSync(file);
  rmSync(file, { force: true });
  return { file, cleared: existed };
}

/** What is set, and whether it is still in force by its time (the app checks the day and stock too). */
export function showClassLesson(runtime, now = Date.now()) {
  const file = classLessonPath(runtime);
  const doc = readDoc(file);
  if (!doc) return { file, set: false };
  const ends = Date.parse(doc.until);
  return { file, set: true, ...doc, ends: Number.isFinite(ends) ? taipeiText(ends) : null, inForce: Number.isFinite(ends) && ends > now };
}

function args(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) if (argv[i].startsWith('--')) out[argv[i].slice(2)] = argv[++i];
  return out;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, ...rest] = process.argv.slice(2);
  const options = args(rest);
  if (!options.runtime) throw new Error('--runtime <dir> is required');
  if (command === 'show') console.log(JSON.stringify(showClassLesson(options.runtime), null, 2));
  else if (command === 'set') {
    const written = setClassLesson(options.runtime, options);
    console.log(JSON.stringify({ ...written, ends: taipeiText(Date.parse(written.until)) }, null, 2));
  } else if (command === 'clear') console.log(JSON.stringify(clearClassLesson(options.runtime)));
  else throw new Error('usage: class-lesson.mjs show|set|clear --runtime <dir> [--date YYYY-MM-DD --focus CODE --until ISO]');
}
