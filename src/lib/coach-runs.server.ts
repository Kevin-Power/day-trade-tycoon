// 石大哥's 講師平台 (2026-11-29): the practice rounds the coach pages count, read from `morning_sessions`. Thin on
// purpose: every number is worked out in coach-stats.ts. Teachers and the site owner are left out here, in SQL, so
// their e-mail addresses and ids never leave the query; guests are always counted (a guest is never staff).
// Rounds started under a partner's link (2026-12-07, `via: "partner"`, 真波股研's members) are left out here too, so
// no coach view (live, day, history, and whatever else reads this) ever shows them: privacy by default.
import type { Sql } from "./db.ts";
import { coachLessonDate, type CoachExitPlan, type CoachFill, type CoachOrder, type CoachRun } from "./coach-stats.ts";

export type CoachStaffConfig = { teacherIds?: string; teacherEmails?: string };

export type CoachRunQuery = {
  /** Rounds started in [from, to) (epoch ms). */
  from: number;
  to: number;
  /** Also rounds of any day saved since this time (正在練習). */
  savedSince?: number;
  /** With the plan's 進場/停損 and the 復盤 text (學生復盤); without, only whether a 復盤 was written. */
  withText?: boolean;
  /** Accounts only, no guests (出席紀錄: a guest cannot be told apart from one week to the next). */
  accountsOnly?: boolean;
};

type Row = {
  id: string;
  user_id: string;
  lesson_id: string;
  completed: boolean;
  created_ms: number | string;
  updated_ms: number | string;
  guest: boolean;
  name: string | null;
  cursor: unknown;
  equity: unknown;
  starting: unknown;
  abandoned: boolean;
  focus_code: string | null;
  entry: string | null;
  stop: string | null;
  reflected: boolean;
  reflection: string | null;
  orders: unknown;
  fills: unknown;
  exit: unknown;
  positions: unknown;
};

const list = (value: string | undefined, lower = false) =>
  (value ?? "")
    .split(",")
    .map((item) => (lower ? item.trim().toLowerCase() : item.trim()))
    .filter(Boolean);

function records(value: unknown): Record<string, unknown>[] {
  let parsed: unknown = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value);
    } catch {
      return [];
    }
  }
  return Array.isArray(parsed)
    ? parsed.filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null)
    : [];
}

const number = (value: unknown, fallback = 0): number => {
  const parsed = typeof value === "string" ? Number(value) : value;
  return typeof parsed === "number" && Number.isFinite(parsed) ? parsed : fallback;
};

const text = (value: string | null, max: number): string => (value ?? "").slice(0, max);

/** The plan's 自動出場 as stored, or null (off, or a round from before it existed). */
function exitOf(value: unknown): CoachExitPlan | null {
  let parsed: unknown = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (!parsed || typeof parsed !== "object") return null;
  const exit = parsed as Record<string, unknown>;
  const takeProfitTicks = number(exit.takeProfitTicks, NaN);
  const stopLossTicks = number(exit.stopLossTicks, NaN);
  return Number.isFinite(takeProfitTicks) && Number.isFinite(stopLossTicks) ? { takeProfitTicks, stopLossTicks } : null;
}

function roundOf(row: Row): CoachRun {
  const starting = number(row.starting);
  return {
    id: row.id,
    person: row.user_id,
    guest: row.guest === true,
    name: row.guest ? "" : text(row.name, 80),
    createdAt: number(row.created_ms),
    updatedAt: number(row.updated_ms),
    lessonDate: coachLessonDate(row.lesson_id),
    cursor: number(row.cursor),
    completed: row.completed === true,
    abandoned: row.abandoned === true,
    startingCash: starting,
    equity: number(row.equity, starting),
    focusCode: /^\d{4,6}[A-Z]?$/.test(row.focus_code ?? "") ? (row.focus_code as string) : "",
    entry: text(row.entry, 600),
    stop: text(row.stop, 600),
    reflected: row.reflected === true,
    reflection: text(row.reflection, 2000),
    orders: records(row.orders).map(
      (order): CoachOrder => ({
        id: String(order.id ?? ""),
        auto: order.auto === "takeProfit" || order.auto === "stopLoss" ? order.auto : null,
        sellAll: order.sellAll === true,
      }),
    ),
    fills: records(row.fills).map(
      (fill): CoachFill => ({
        id: String(fill.id ?? ""),
        code: String(fill.code ?? ""),
        side: fill.side === "sell" ? "sell" : "buy",
        shares: Math.max(0, number(fill.shares)),
        price: Math.max(0, number(fill.price)),
        fee: Math.max(0, number(fill.fee)),
        tax: Math.max(0, number(fill.tax)),
      }),
    ),
    exit: exitOf(row.exit),
    open: records(row.positions)
      .map((position) => ({ code: String(position.code ?? ""), shares: Math.max(0, number(position.shares)) }))
      .filter((position) => position.code !== "" && position.shares > 0),
  };
}

/** What a round is counted from, whoever asks; the plan's and the 復盤's words only when they are shown. */
const roundColumns = (withText: boolean) => `s.id::text AS id, s.user_id, s.lesson_id, s.completed,
        (EXTRACT(EPOCH FROM s.created_at) * 1000)::float8 AS created_ms,
        (EXTRACT(EPOCH FROM s.updated_at) * 1000)::float8 AS updated_ms,
        s.state_json->'cursor' AS cursor, s.state_json->'equity' AS equity, s.state_json->'startingCash' AS starting,
        COALESCE(s.state_json->>'abandoned' = 'true', FALSE) AS abandoned,
        s.state_json->'plan'->>'focusCode' AS focus_code,
        ${withText ? `s.state_json->'plan'->>'entry'` : "NULL"} AS entry,
        ${withText ? `s.state_json->'plan'->>'stop'` : "NULL"} AS stop,
        COALESCE(btrim(s.state_json->>'reflection'), '') <> '' AS reflected,
        ${withText ? `s.state_json->>'reflection'` : "NULL"} AS reflection,
        s.state_json->'orders' AS orders, s.state_json->'fills' AS fills,
        s.state_json->'plan'->'exit' AS exit, s.state_json->'positions' AS positions`;

/**
 * One learner's own latest ended rounds of daily lessons, newest first, for 和上一局比 (my-rounds.ts): theirs only,
 * without names, and a partner member's too, since nobody but the learner is shown them.
 */
export async function loadOwnRounds(sql: Sql, userId: string, limit: number): Promise<CoachRun[]> {
  const rows = await sql.query<Row>(
    `SELECT ${roundColumns(false)}, FALSE AS guest, NULL AS name
      FROM morning_sessions s
      WHERE s.user_id = $1 AND s.completed AND s.lesson_id LIKE 'fubon-%'
      ORDER BY s.created_at DESC, s.id DESC LIMIT $2`,
    [userId, limit],
  );
  return rows.map(roundOf);
}

/** The rounds of a time range, staff left out; oldest first. */
export async function loadCoachRuns(sql: Sql, query: CoachRunQuery, config: CoachStaffConfig): Promise<CoachRun[]> {
  const withText = query.withText === true;
  const rows = await sql.query<Row>(
    `SELECT ${roundColumns(withText)},
        u."isAnonymous" AS guest,
        CASE WHEN u."isAnonymous" THEN '' ELSE COALESCE(NULLIF(btrim(p.display_name), ''), u.name, '') END AS name
      FROM morning_sessions s
      JOIN "user" u ON u.id = s.user_id
      LEFT JOIN classroom_profiles p ON p.user_id = s.user_id
      WHERE ((s.created_at >= $1::timestamptz AND s.created_at < $2::timestamptz)
          OR ($3::timestamptz IS NOT NULL AND s.updated_at >= $3::timestamptz))
        AND s.state_json->>'via' IS DISTINCT FROM 'partner'
        ${query.accountsOnly ? `AND NOT u."isAnonymous"` : ""}
        AND (u."isAnonymous" OR NOT (
          COALESCE(p.role = 'teacher', FALSE)
          OR u.id = ANY($4::text[])
          OR (u."emailVerified" AND lower(u.email) = ANY($5::text[]))
          OR EXISTS (SELECT 1 FROM classroom_admin_setup a WHERE a.user_id = u.id)))
      ORDER BY s.created_at, s.id`,
    [
      new Date(query.from).toISOString(),
      new Date(query.to).toISOString(),
      query.savedSince === undefined ? null : new Date(query.savedSince).toISOString(),
      list(config.teacherIds),
      list(config.teacherEmails, true),
    ],
  );
  return rows.map(roundOf);
}
