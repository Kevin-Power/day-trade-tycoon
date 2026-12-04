// 石大哥's 講師平台 (2026-11-29): the coach pages' answers. Reads the rounds (coach-runs.server.ts), works the numbers
// out (coach-stats.ts) and adds stock names and tonight's 上課行情. PGlite runs one query at a time for the whole
// site, so during class the live count reads only today's rounds, and past days are kept a while in memory.
// Totals and names only: no ids, e-mails or addresses ever go out.
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import type { Sql } from "./db.ts";
import {
  classDays,
  dayReflections,
  dayScores,
  DAY_MS,
  liveCounts,
  pastDaySummary,
  personNames,
  practiceDays,
  roundsByDay,
  taipeiDate,
  taipeiDayStart,
  COACH_ACTIVE_MS,
  COACH_CLASS_MIN_PEOPLE,
  COACH_FIRST_CLASS,
  type CoachPastDay,
  type CoachRun,
  type StockName,
} from "./coach-stats.ts";
import { loadCoachRuns, type CoachStaffConfig } from "./coach-runs.server.ts";
import { attendance, dayRisk, type CoachReference } from "./coach-records.ts";
import type { CoachDayView, CoachHistoryView, CoachLesson, CoachLiveView, CoachStudentsView } from "./coach-copy.ts";
import { readDaySymbols } from "./market-days.server.ts";
import { marketDataDir } from "./lessons/market-files.server.ts";
import { MorningMarket } from "./morning-data.server.ts";

export type CoachDeps = { sql: Sql; config: CoachStaffConfig; now: number; dir?: string; historyFile?: string | null };

/** The 全班成績 day picker: days with practice in the last 60 days. */
export const COACH_PICKER_DAYS = 60;
/** How far back 歷次上課 and a day's page may look. */
export const COACH_HISTORY_DAYS = 400;
const PAST_TTL_MS = 10 * 60_000;
const LESSON_TTL_MS = 60_000;
const LESSON_WAIT_MS = 4_000;

const todayOf = (now: number) => taipeiDate(now);

// ── Stock names ─────────────────────────────────────────────────────────────────────────────────────────────────

type DayStock = { name: string; reference: number };
const nameMaps = new Map<string, Promise<Map<string, DayStock>>>();

/**
 * Names and 參考價 of a lesson day's stocks, from its published day index (they never change; 64 days kept). The
 * 參考價 sets the day's 漲停／跌停, which 部位風險's planned 停損／停利 respect.
 */
function namesOf(dir: string, date: string): Promise<Map<string, DayStock>> {
  const key = `${dir}\n${date}`;
  let names = nameMaps.get(key);
  if (!names) {
    names = readDaySymbols(dir, date)
      .then((symbols) => new Map((symbols ?? []).map((symbol) => [symbol.code, { name: symbol.name, reference: symbol.referencePrice }])))
      .catch(() => new Map<string, DayStock>());
    nameMaps.set(key, names);
    for (const old of nameMaps.keys()) {
      if (nameMaps.size <= 64) break;
      nameMaps.delete(old);
    }
  }
  return names;
}

async function stockInfo(dir: string, runs: readonly CoachRun[]): Promise<{ name: StockName; reference: CoachReference }> {
  const dates = [...new Set(runs.flatMap((run) => (run.lessonDate ? [run.lessonDate] : [])))];
  const maps = new Map(dir ? await Promise.all(dates.map(async (date) => [date, await namesOf(dir, date)] as const)) : []);
  const of = (date: string | null, code: string) => (date ? maps.get(date)?.get(code) : undefined);
  return {
    name: (date, code) => of(date, code)?.name ?? code,
    reference: (date, code) => {
      const price = of(date, code)?.reference;
      return typeof price === "number" && price > 0 ? price : undefined;
    },
  };
}

async function stockNames(dir: string, runs: readonly CoachRun[]): Promise<StockName> {
  return (await stockInfo(dir, runs)).name;
}

// ── 今晚上課 ────────────────────────────────────────────────────────────────────────────────────────────────────

let lessonCache: { dir: string; at: number; value: Promise<CoachLesson | null> } | null = null;

/** The day and 主角股 a guest opening practice gets now: what the class sees (the teacher's choice when set). */
async function readTonightLesson(dir: string): Promise<CoachLesson | null> {
  if (!dir) return null;
  const market = new MorningMarket(dir);
  const days = await market.days();
  if (!days.length) return null;
  const setting = await market.classLesson();
  const date = setting?.date ?? days[0];
  const picker = await market.picker(date, true);
  const focus = picker?.focus ?? null;
  const name = focus ? (picker?.symbols.find((symbol) => symbol.code === focus.code)?.name ?? focus.code) : "";
  return { date, code: focus?.code ?? null, name, by: focus?.by ?? null };
}

function tonightLesson(dir: string, now: number): Promise<CoachLesson | null> {
  if (!lessonCache || lessonCache.dir !== dir || now - lessonCache.at >= LESSON_TTL_MS || now < lessonCache.at) {
    const value = readTonightLesson(dir).catch(() => null);
    lessonCache = { dir, at: now, value };
  }
  return lessonCache.value;
}

/** After the teacher changes 上課行情 (class-lesson-teacher.ts): the next look reads it again. */
export function forgetCoachLesson(): void {
  lessonCache = null;
}

/** For tests. */
export function clearCoachCaches(): void {
  lessonCache = null;
  pastCache = null;
  studentsCache = null;
  dayCache.clear();
  nameMaps.clear();
}

export async function coachLive({ sql, config, now, dir = marketDataDir() }: CoachDeps): Promise<CoachLiveView> {
  const today = todayOf(now);
  const from = taipeiDayStart(today);
  const lesson = tonightLesson(dir, now);
  const runs = await loadCoachRuns(sql, { from, to: from + DAY_MS, savedSince: now - COACH_ACTIVE_MS }, config);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const waited = await Promise.race([
    lesson,
    new Promise<"pending">((resolve) => {
      timer = setTimeout(() => resolve("pending"), LESSON_WAIT_MS);
    }),
  ]);
  clearTimeout(timer);
  return { ok: true, at: now, date: today, lesson: waited, counts: liveCounts(runs, today, now) };
}

// ── 全班成績, 部位風險 and 學生復盤 of one day ───────────────────────────────────────────────────────────────────

const dayCache = new Map<string, { at: number; value: Promise<CoachDayView> }>();

/** A day the pages may ask for: a real date, not in the future, at most COACH_HISTORY_DAYS back. */
export function coachDayAllowed(date: unknown, now: number): date is string {
  if (typeof date !== "string") return false;
  const start = taipeiDayStart(date);
  const today = taipeiDayStart(todayOf(now));
  return Number.isFinite(start) && start <= today && start >= today - COACH_HISTORY_DAYS * DAY_MS;
}

async function readDay(deps: CoachDeps, date: string): Promise<CoachDayView> {
  const from = taipeiDayStart(date);
  const runs = await loadCoachRuns(deps.sql, { from, to: from + DAY_MS, withText: true }, deps.config);
  const names = personNames(runs);
  const stocks = await stockInfo(deps.dir ?? marketDataDir(), runs);
  return {
    ok: true,
    date,
    scores: dayScores(runs, names),
    risk: dayRisk(runs, deps.now, stocks.name, stocks.reference, names),
    reflections: dayReflections(runs, names, stocks.name),
  };
}

/** Today is read fresh each time; a past day is kept ten minutes (30 days at most). */
export function coachDay(deps: CoachDeps, date: string): Promise<CoachDayView> {
  if (date === todayOf(deps.now)) return readDay(deps, date);
  const cached = dayCache.get(date);
  if (cached && deps.now - cached.at < PAST_TTL_MS && deps.now >= cached.at) return cached.value;
  const value = readDay(deps, date);
  dayCache.delete(date);
  dayCache.set(date, { at: deps.now, value });
  value.catch(() => dayCache.get(date)?.value === value && dayCache.delete(date));
  for (const old of dayCache.keys()) {
    if (dayCache.size <= 30) break;
    dayCache.delete(old);
  }
  return value;
}

// ── 歷次上課 ────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Guests (most of the class) are deleted after 30 days with their rounds (guest-link.server.ts purgeStaleGuests), so
 * each past class day's summary, totals only, is kept in `coach-history.json` beside the database: 歷次上課 still
 * shows 11/10 after its guests are gone. No names, ids or 復盤 text are kept.
 */
export function coachHistoryFile(): string | null {
  const explicit = process.env.CLASSROOM_COACH_HISTORY_FILE?.trim();
  if (explicit) return isAbsolute(explicit) ? explicit : null;
  const data = process.env.PGLITE_DATA_DIR?.trim();
  return data && isAbsolute(data) ? join(dirname(data), "coach-history.json") : null;
}

const isPastDay = (value: unknown): value is CoachPastDay => {
  if (!value || typeof value !== "object") return false;
  const day = value as Record<string, unknown>;
  return (
    typeof day.date === "string" &&
    Number.isFinite(taipeiDayStart(day.date)) &&
    typeof day.people === "number" &&
    typeof day.rounds === "number" &&
    !!day.funnel &&
    typeof day.funnel === "object" &&
    Array.isArray(day.lessons)
  );
};

export function readHistoryFile(file: string | null | undefined): Map<string, CoachPastDay> {
  const days = new Map<string, CoachPastDay>();
  if (!file) return days;
  try {
    if (statSync(file).size > 1024 * 1024) return days;
    const doc = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, "")) as { days?: unknown };
    if (Array.isArray(doc.days)) for (const day of doc.days) if (isPastDay(day)) days.set(day.date, day);
  } catch {
    // No file yet, or not one of ours: nothing kept.
  }
  return days;
}

function writeHistoryFile(file: string, days: Map<string, CoachPastDay>): void {
  try {
    mkdirSync(dirname(file), { recursive: true });
    const sorted = [...days.values()].sort((a, b) => (a.date < b.date ? 1 : -1));
    const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(temporary, JSON.stringify({ schema: 1, days: sorted }, null, 1) + "\n", { flag: "wx" });
    renameSync(temporary, file);
  } catch {
    // Kept only to outlive the guest purge; the page works the same without it.
  }
}

/**
 * Past class days: what the rounds say now, or what was kept when more people were counted (before their guests were
 * deleted). Writes the file when a day was counted with more people than it keeps.
 */
export function mergePastDays(computed: readonly CoachPastDay[], kept: Map<string, CoachPastDay>): { days: CoachPastDay[]; changed: boolean } {
  const merged = new Map(kept);
  let changed = false;
  for (const day of computed) {
    const old = merged.get(day.date);
    if (!old || day.people > old.people || (day.people === old.people && JSON.stringify(day) !== JSON.stringify(old))) {
      merged.set(day.date, day);
      changed = true;
    }
  }
  return { days: [...merged.values()].sort((a, b) => (a.date < b.date ? 1 : -1)), changed };
}

let pastCache: { today: string; at: number; value: Promise<{ days: CoachPastDay[]; practice: string[] }> } | null = null;

/**
 * The last 60 days are counted from the rounds (the day picker needs them, and guests are gone after 30 anyway);
 * older class days come from the kept file only, so the query stays the same size as the classroom grows.
 */
async function readPast(deps: CoachDeps, today: string): Promise<{ days: CoachPastDay[]; practice: string[] }> {
  const to = taipeiDayStart(today);
  const from = to - COACH_PICKER_DAYS * DAY_MS;
  const runs = await loadCoachRuns(deps.sql, { from, to }, deps.config);
  const stockName = await stockNames(deps.dir ?? marketDataDir(), runs);
  const file = deps.historyFile === undefined ? coachHistoryFile() : deps.historyFile;
  const { days, changed } = mergePastDays(classDays(runs, stockName), readHistoryFile(file));
  if (changed && file) writeHistoryFile(file, new Map(days.map((day) => [day.date, day])));
  const oldest = taipeiDate(to - COACH_HISTORY_DAYS * DAY_MS);
  return { days: days.filter((day) => day.date >= oldest && day.date < today), practice: practiceDays(runs, taipeiDate(from)) };
}

function past(deps: CoachDeps, today: string): Promise<{ days: CoachPastDay[]; practice: string[] }> {
  if (!pastCache || pastCache.today !== today || deps.now - pastCache.at >= PAST_TTL_MS || deps.now < pastCache.at) {
    const value = readPast(deps, today);
    pastCache = { today, at: deps.now, value };
    value.catch(() => pastCache?.value === value && (pastCache = null));
  }
  return pastCache.value;
}

/**
 * Counts the past days now unless they were counted in the last ten minutes, without waiting: opening /coach keeps
 * the kept file current, so a class's summary is saved before its guests are deleted even if 歷次上課 is never opened.
 */
export function warmCoachHistory(deps: CoachDeps): void {
  past(deps, todayOf(deps.now)).catch(() => undefined);
}

/** 歷次上課 (past days kept ten minutes, today counted fresh) and the 全班成績 day picker. */
export async function coachHistory(deps: CoachDeps): Promise<CoachHistoryView> {
  const today = todayOf(deps.now);
  const from = taipeiDayStart(today);
  const [kept, todays] = await Promise.all([past(deps, today), loadCoachRuns(deps.sql, { from, to: from + DAY_MS }, deps.config)]);
  const people = roundsByDay(todays).get(today) ?? [];
  const tonight =
    today >= COACH_FIRST_CLASS && new Set(people.map((run) => run.person)).size >= COACH_CLASS_MIN_PEOPLE
      ? [pastDaySummary(today, people, await stockNames(deps.dir ?? marketDataDir(), people))]
      : [];
  return {
    ok: true,
    today,
    days: [...tonight, ...kept.days],
    practiceDays: [...(todays.length ? [today] : []), ...kept.practice],
  };
}

// ── 出席紀錄 ────────────────────────────────────────────────────────────────────────────────────────────────────

/** 出席紀錄 is read again after this long (during class it changes as students arrive). */
const STUDENTS_TTL_MS = 2 * 60_000;
let studentsCache: { today: string; at: number; value: Promise<CoachStudentsView> } | null = null;

async function readStudents(deps: CoachDeps, today: string): Promise<CoachStudentsView> {
  const history = await coachHistory(deps);
  const classes = history.days.filter((day) => day.classDay).map((day) => ({ date: day.date, people: day.people }));
  const end = taipeiDayStart(today) + DAY_MS;
  const from = Math.max(taipeiDayStart(COACH_FIRST_CLASS), end - (COACH_HISTORY_DAYS + 1) * DAY_MS);
  const runs = await loadCoachRuns(deps.sql, { from, to: end, accountsOnly: true }, deps.config);
  const stocks = await stockInfo(deps.dir ?? marketDataDir(), runs);
  return { ok: true, today, ...attendance(runs, classes, today, deps.now, stocks.name, stocks.reference) };
}

/** 出席紀錄: accounts since the first class (a guest cannot be followed from one week to the next). */
export function coachStudents(deps: CoachDeps): Promise<CoachStudentsView> {
  const today = todayOf(deps.now);
  if (studentsCache && studentsCache.today === today && deps.now - studentsCache.at < STUDENTS_TTL_MS && deps.now >= studentsCache.at)
    return studentsCache.value;
  const value = readStudents(deps, today);
  studentsCache = { today, at: deps.now, value };
  value.catch(() => studentsCache?.value === value && (studentsCache = null));
  return value;
}
