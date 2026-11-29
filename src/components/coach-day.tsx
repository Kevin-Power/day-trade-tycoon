import { useState } from "react";
import { ChevronRight, RefreshCw } from "@/lib/icons";
import {
  coachDayText,
  daysBetween,
  pnlText,
  percentText,
  taipeiClock,
  COACH_GUEST_RETENTION_DAYS,
  COACH_GUEST_RETENTION_NOTE,
  type CoachDayView,
  type CoachFailure,
  type CoachHistoryView,
} from "@/lib/coach-copy";
import { coachFailureText } from "@/lib/coach-client";
import { lessonDayText } from "@/lib/lessons/class-lesson";
import { cn } from "@/lib/utils";

// 石大哥's 講師平台 (2026-11-29): 全班成績, 學生復盤 and 歷次上課. Names come from the server already safe to show (an
// account's display name or 「訪客 N 號」); 復盤 text is shown as text, never as HTML.

export type CoachDayState = { data: CoachDayView | null; failure: CoachFailure | null; loading: boolean; reload: () => void };
export type CoachHistoryState = {
  data: CoachHistoryView | null;
  failure: CoachFailure | null;
  loading: boolean;
  reload: () => void;
};

const pnlTone = (pnl: number) => (pnl > 0 ? "text-up" : pnl < 0 ? "text-down" : "text-muted");

/** A thin bar: `part` of `whole`. */
export function Bar({ part, whole }: { part: number; whole: number }) {
  const width = whole > 0 ? Math.min(100, Math.round((part / whole) * 100)) : 0;
  return (
    <div className="coach-bar mt-1" aria-hidden="true">
      <span style={{ width: `${width}%` }} />
    </div>
  );
}

/** A number with its label; 紅漲綠跌: up is red, down is green. */
export function Tile({
  label,
  value,
  unit,
  strong,
  tone,
}: {
  label: string;
  value: number | string;
  unit?: string;
  strong?: boolean;
  tone?: "up" | "down";
}) {
  return (
    <div className={cn("coach-tile", strong && "border-brand/60")}>
      <p className="text-sm text-muted">{label}</p>
      <p
        className={cn(
          "mt-1 font-mono text-2xl font-semibold",
          tone === "up" && "text-up",
          tone === "down" && "text-down",
          strong && "text-brand",
        )}
      >
        {value}
        {unit && <span className="ml-1 font-sans text-base font-normal text-muted">{unit}</span>}
      </p>
    </div>
  );
}
const isTuesday = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay() === 2;

/** The day picker shared by 全班成績 and 學生復盤: days with practice in the last 60 days (and the one open). */
function DayPicker({
  day,
  today,
  history,
  onDay,
  id,
}: {
  day: string;
  today: string;
  history: CoachHistoryState;
  onDay: (date: string) => void;
  id: string;
}) {
  const listed = history.data?.practiceDays ?? [];
  const dates = [...new Set([day, today, ...listed])].sort((a, b) => (a < b ? 1 : -1));
  return (
    <label htmlFor={id} className="flex flex-wrap items-center gap-2 text-base">
      <span className="text-muted">日期</span>
      <select id={id} className="coach-select" value={day} onChange={(event) => onDay(event.target.value)}>
        {dates.map((date) => (
          <option key={date} value={date}>
            {coachDayText(date, today)}
            {isTuesday(date) ? " 上課日" : ""}
          </option>
        ))}
      </select>
    </label>
  );
}

function SectionHead({
  title,
  id,
  day,
  today,
  history,
  onDay,
  state,
}: {
  title: string;
  id: string;
  day: string;
  today: string;
  history: CoachHistoryState;
  onDay: (date: string) => void;
  state: CoachDayState;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 id={id} className="text-xl font-semibold">
        {title}
      </h2>
      <div className="flex flex-wrap items-center gap-2">
        <DayPicker id={`${id}-day`} day={day} today={today} history={history} onDay={onDay} />
        <button type="button" className="academy-button-secondary min-h-11" disabled={state.loading} onClick={state.reload}>
          <RefreshCw aria-hidden="true" className={cn(state.loading && "animate-spin")} />
          重新整理
        </button>
      </div>
    </div>
  );
}

function DayStatus({ day, today, state }: { day: string; today: string; state: CoachDayState }) {
  return (
    <>
      {state.failure && <p className="mt-3 text-base text-warn">{coachFailureText(state.failure)}</p>}
      {state.loading && !state.data && <p className="mt-4 text-base text-muted">正在整理 {coachDayText(day, today)} 的紀錄…</p>}
      {daysBetween(day, today) > COACH_GUEST_RETENTION_DAYS && (
        <p className="mt-3 text-sm leading-6 text-muted">{COACH_GUEST_RETENTION_NOTE}</p>
      )}
    </>
  );
}

// ── 全班成績 ────────────────────────────────────────────────────────────────────────────────────────────────────

type DayProps = {
  day: string;
  today: string;
  days: CoachDayState;
  history: CoachHistoryState;
  onDay: (date: string) => void;
};

/** 全班成績: everyone's best round of the day, the bands, the exits, and the top 10. */
export function CoachScoresSection({ day, today, days, history, onDay }: DayProps) {
  const view = days.data?.date === day ? days.data : null;
  const scores = view?.scores;
  return (
    <section aria-labelledby="coach-scores-title">
      <SectionHead title="全班成績" id="coach-scores-title" day={day} today={today} history={history} onDay={onDay} state={days} />
      <DayStatus day={day} today={today} state={days} />
      {scores && scores.people === 0 && <p className="mt-4 text-base text-muted">這天還沒有人練習。</p>}
      {scores && scores.people > 0 && (
        <>
          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Tile label="人數" value={scores.people} />
            <Tile label="賺錢" value={scores.up} unit="人" tone="up" />
            <Tile label="打平" value={scores.flat} unit="人" />
            <Tile label="賠錢" value={scores.down} unit="人" tone="down" />
          </div>
          <div className="coach-panel mt-4 p-4">
            <h3 className="text-base font-semibold">損益分布（每人當天最好的一局，元）</h3>
            <ul className="mt-3 grid gap-3">
              {scores.bands.map((band) => (
                <li key={band.label}>
                  <div className="flex items-baseline justify-between gap-3">
                    <span>{band.label}</span>
                    <strong className="font-mono">{band.count}</strong>
                  </div>
                  <Bar part={band.count} whole={scores.people} />
                </li>
              ))}
            </ul>
          </div>
          <div className="mt-4 grid grid-cols-3 gap-2">
            <Tile label="停利出場" value={scores.exits.takeProfit} />
            <Tile label="停損出場" value={scores.exits.stopLoss} />
            <Tile label="全部賣出" value={scores.exits.sellAll} />
          </div>
          <p className="coach-panel mt-4 p-4 text-base leading-7">
            {scores.focus.traded > 0
              ? `有成交的 ${scores.focus.traded} 局，${scores.focus.onFocus} 局做的是計畫的主角股（${percentText(scores.focus.onFocus, scores.focus.traded)}）。`
              : "這天還沒有人成交。"}
          </p>
          <div className="coach-panel mt-4 p-4">
            <h3 className="text-base font-semibold">前 10 名</h3>
            <table className="coach-table mt-2">
              <thead>
                <tr>
                  <th scope="col">名次</th>
                  <th scope="col">名字</th>
                  <th scope="col" className="text-right">
                    損益
                  </th>
                  <th scope="col" className="text-right">
                    成交
                  </th>
                  <th scope="col">復盤</th>
                </tr>
              </thead>
              <tbody>
                {scores.top.map((line, index) => (
                  <tr key={index}>
                    <td className="font-mono">{line.rank}</td>
                    <td className="break-all">{line.name}</td>
                    <td className={cn("text-right font-mono", pnlTone(line.pnl))}>{pnlText(line.pnl)}</td>
                    <td className="text-right font-mono">{line.fills}</td>
                    <td>{line.reviewed ? "有" : <span className="text-muted">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-sm text-muted">成交＝那一局的成交筆數；復盤＝這天有沒有寫完復盤。</p>
          </div>
        </>
      )}
    </section>
  );
}

// ── 學生復盤 ────────────────────────────────────────────────────────────────────────────────────────────────────

type Filter = "all" | "up" | "down";
const FILTERS: readonly { id: Filter; label: string }[] = [
  { id: "all", label: "全部" },
  { id: "up", label: "有賺" },
  { id: "down", label: "有賠" },
];

/** 學生復盤: the day's written reflections, newest first, to pick a few to talk about in class. */
export function CoachReviewsSection({ day, today, days, history, onDay }: DayProps) {
  const [filter, setFilter] = useState<Filter>("all");
  const view = days.data?.date === day ? days.data : null;
  const all = view?.reflections ?? [];
  const shown = all.filter((item) => (filter === "up" ? item.pnl > 0 : filter === "down" ? item.pnl < 0 : true));
  return (
    <section aria-labelledby="coach-reviews-title">
      <SectionHead title="學生復盤" id="coach-reviews-title" day={day} today={today} history={history} onDay={onDay} state={days} />
      <DayStatus day={day} today={today} state={days} />
      {view && (
        <>
          <div className="mt-4 flex flex-wrap items-center gap-2" role="group" aria-label="篩選復盤">
            {FILTERS.map((item) => (
              <button
                key={item.id}
                type="button"
                className="coach-tab"
                aria-pressed={filter === item.id}
                onClick={() => setFilter(item.id)}
              >
                {item.label}
              </button>
            ))}
            <span className="ml-auto text-base text-muted">
              {shown.length} 篇{filter !== "all" ? `（共 ${all.length} 篇）` : ""}
            </span>
          </div>
          {shown.length === 0 && (
            <p className="mt-4 text-base text-muted">{all.length ? "這個篩選沒有復盤。" : "這天還沒有人寫完復盤。"}</p>
          )}
          <ul className="mt-3 grid gap-3">
            {shown.map((item, index) => (
              <li key={index} className="coach-panel p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <strong className="break-all text-lg">{item.name}</strong>
                  <span>
                    <span className={cn("font-mono text-lg font-semibold", pnlTone(item.pnl))}>{pnlText(item.pnl)}</span>
                    <span className="ml-2 font-mono text-sm text-muted">{taipeiClock(item.at).slice(0, 5)}</span>
                  </span>
                </div>
                <p className="mt-1 text-sm text-muted">
                  計畫：{item.template}
                  {item.focusCode && `・主角股 ${item.focusCode} ${item.focusName !== item.focusCode ? item.focusName : ""}`}
                </p>
                {item.entry && <p className="mt-2 text-sm leading-6 text-muted">進場：{item.entry}</p>}
                {item.stop && <p className="text-sm leading-6 text-muted">停損：{item.stop}</p>}
                <p className="mt-3 whitespace-pre-wrap break-words text-base leading-7">{item.text}</p>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

// ── 歷次上課 ────────────────────────────────────────────────────────────────────────────────────────────────────

/** 歷次上課: one card per day at least ten people practised on (11/10 on); tap one for its 全班成績 and 復盤. */
export function CoachHistorySection({
  today,
  history,
  onOpen,
}: {
  today: string;
  history: CoachHistoryState;
  onOpen: (date: string) => void;
}) {
  const days = history.data?.days ?? [];
  return (
    <section aria-labelledby="coach-history-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="coach-history-title" className="text-xl font-semibold">
          歷次上課
        </h2>
        <button type="button" className="academy-button-secondary min-h-11" disabled={history.loading} onClick={history.reload}>
          <RefreshCw aria-hidden="true" className={cn(history.loading && "animate-spin")} />
          重新整理
        </button>
      </div>
      <p className="mt-1 text-sm leading-6 text-muted">11/10 起，有 10 人以上練習的日子。人數不算講師和管理者，訪客也算。</p>
      {history.failure && <p className="mt-3 text-base text-warn">{coachFailureText(history.failure)}</p>}
      {history.loading && !history.data && <p className="mt-4 text-base text-muted">正在整理歷次上課…</p>}
      {history.data && days.length === 0 && <p className="mt-4 text-base text-muted">還沒有 10 人以上練習的日子。</p>}
      <ul className="mt-3 grid gap-3">
        {days.map((day) => (
          <li key={day.date}>
            <button
              type="button"
              className="coach-panel block w-full p-4 text-left hover:border-brand/60"
              onClick={() => onOpen(day.date)}
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <strong className="text-lg">
                  {coachDayText(day.date, today)}
                  {day.classDay && (
                    <span className="ml-2 rounded-md border border-brand/40 px-1.5 py-0.5 text-sm font-normal text-brand">上課日</span>
                  )}
                </strong>
                <span className="text-base">
                  <strong className="font-mono">{day.people}</strong> 人・<strong className="font-mono">{day.rounds}</strong> 局
                </span>
              </div>
              <p className="mt-2 text-base leading-7">
                按播放 {day.funnel.played} → 下單 {day.funnel.ordered} → 成交 {day.funnel.filled} → 到 10:00 {day.funnel.reached} →
                完成 {day.funnel.finished}
              </p>
              <p className="text-base leading-7">
                損益中位數{" "}
                <span className={cn("font-mono", pnlTone(day.medianPnl ?? 0))}>
                  {day.medianPnl === null ? "—" : pnlText(day.medianPnl)}
                </span>
                ・賺錢的人 {day.upShare === null ? "—" : `${Math.round(day.upShare * 100)}%`}
              </p>
              <p className="text-base leading-7">
                停利 {day.takeProfit}・停損 {day.stopLoss}・復盤 {day.reviews} 篇
              </p>
              <p className="mt-1 text-sm leading-6 text-muted">
                練習日：{day.lessons.length ? day.lessons.map((lesson) => `${lessonDayText(lesson.date)} ${lesson.rounds} 局`).join("、") : "—"}
                {day.focus && `・主角股最多 ${day.focus.code} ${day.focus.name !== day.focus.code ? day.focus.name : ""}（${day.focus.rounds} 局）`}
              </p>
              <span className="mt-2 inline-flex items-center gap-1 text-base text-brand">
                看全班成績和復盤
                <ChevronRight aria-hidden="true" />
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
