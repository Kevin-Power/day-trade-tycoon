import { useCallback, useEffect, useRef, useState } from "react";
import { Bar, DayStatus, SectionHead, Tile, type DayProps } from "@/components/coach-day";
import { Check, ChevronDown, RefreshCw, TriangleAlert } from "@/lib/icons";
import { coachFailureText, loadCoachStudents } from "@/lib/coach-client";
import { coachDayText, pnlText, pnlTone, type CoachFailure, type CoachStudentsView } from "@/lib/coach-copy";
import {
  moneyWords,
  shortDate,
  RISK_HIGH_PCT,
  RISK_WATCH_PCT,
  type CoachRiskFigures,
  type CoachRiskLevel,
  type CoachRiskLine,
  type CoachStudent,
} from "@/lib/coach-records";
import { cn } from "@/lib/utils";

// 石大哥's 講師平台: 部位風險 and 出席紀錄 (2026-12-04). The owner: 「這平台就是不斷讓學生越來越厲害，透過我們抓到他步驟，
// 讓他知道我們一直在幫助他們」. So each student's steps are laid out class by class, with what went well and what to
// watch in plain sentences the teacher can copy into LINE. Names come from the server already safe to show.

const LEVEL_TEXT: Record<CoachRiskLevel, string> = { high: "部位很大", watch: "偏大", ok: "穩", none: "沒成交" };

function LevelBadge({ level }: { level: CoachRiskLevel }) {
  return (
    <span className="coach-level" data-level={level}>
      {LEVEL_TEXT[level]}
    </span>
  );
}

const lots = (value: number) => `${Number.isInteger(value) ? value : value.toFixed(1)} 張`;
const pct = (value: number | null) => (value === null ? "" : `${value.toFixed(1)}%`);
const stockText = (peak: { code: string; name: string }) => (peak.name && peak.name !== peak.code ? `${peak.code} ${peak.name}` : peak.code);
const CASH = 10_000_000;

/** One person's figures for a day: what they held, what one 停損 would cost, and what really happened. */
function RiskFigures({ figures }: { figures: CoachRiskFigures }) {
  if (!figures.peak) return <p className="mt-1 text-base text-muted">沒有成交</p>;
  return (
    <>
      <p className="mt-1 text-base leading-7">
        最多同時 <strong>{lots(figures.peak.lots)}</strong> {stockText(figures.peak)}（約 {moneyWords(figures.peak.value)}）
        {figures.maxOrderLots !== figures.peak.lots && `・單筆最多 ${lots(figures.maxOrderLots)}`}
      </p>
      {figures.stop !== null && (
        <p className="text-base leading-7">
          停損一次約 <span className={cn("font-mono", pnlTone(figures.stop))}>{pnlText(figures.stop)}</span>
          <span className="text-muted">（{pct(figures.stopPct)}）</span>
          {figures.take !== null && (
            <>
              ・停利一次約 <span className={cn("font-mono", pnlTone(figures.take))}>{pnlText(figures.take)}</span>
            </>
          )}
          {figures.cover !== null && <>・要停利 {figures.cover} 次才補得回來</>}
        </p>
      )}
      {figures.noExit > 0 && <p className="text-base leading-7 text-warn">{figures.noExit} 局沒開自動出場（停利停損）</p>}
      {figures.leftHolding > 0 && <p className="text-base leading-7 text-warn">{figures.leftHolding} 局結束時還抱著股票沒賣</p>}
      <p className="mt-1 text-sm leading-6 text-muted">
        實際：最大虧損 {figures.worst === null || figures.worst >= 0 ? "—" : pnlText(figures.worst)}・最大獲利{" "}
        {figures.best === null || figures.best <= 0 ? "—" : pnlText(figures.best)}・停利 {figures.takeProfit}・停損 {figures.stopLoss}
        {figures.sellAll > 0 && `・全部賣出 ${figures.sellAll}`}・手續費＋稅 {figures.costs.toLocaleString("zh-TW")}
        {figures.rounds > 1 && `・${figures.rounds} 局`}
      </p>
    </>
  );
}

// ── 部位風險 ────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * 部位風險: everyone's biggest holding of the day and what one 停損 would cost them. The ones to talk to (很大, 偏大)
 * get a card each, biggest risk first; everyone else fits one short table, so a class of 160 is not a long scroll.
 */
export function CoachRiskSection({ day, today, days, history, onDay }: DayProps) {
  const view = days.data?.date === day ? days.data : null;
  const risk = view?.risk;
  const summary = risk?.summary;
  const flagged = (risk?.lines ?? []).filter((line) => line.level === "high" || line.level === "watch");
  const calm = (risk?.lines ?? []).filter((line) => line.level === "ok" || line.level === "none");
  const orders = summary?.orderSizes.reduce((total, size) => total + size.count, 0) ?? 0;
  return (
    <section aria-labelledby="coach-risk-title">
      <SectionHead title="部位風險" id="coach-risk-title" day={day} today={today} history={history} onDay={onDay} state={days} />
      <DayStatus day={day} today={today} state={days} />
      {summary && summary.people === 0 && <p className="mt-4 text-base text-muted">這天還沒有人練習。</p>}
      {risk && summary && summary.people > 0 && (
        <>
          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Tile label="有成交" value={summary.traded} unit="人" />
            <Tile label="部位很大" value={summary.levels.high} unit="人" strong={summary.levels.high > 0} />
            <Tile label="偏大" value={summary.levels.watch} unit="人" />
            <Tile label="穩" value={summary.levels.ok} unit="人" />
          </div>
          <div className="coach-panel mt-4 p-4">
            <h3 className="text-base font-semibold">每張買單買幾張（共 {orders} 張買單）</h3>
            <ul className="mt-3 grid gap-3">
              {summary.orderSizes.map((size) => (
                <li key={size.label}>
                  <div className="flex items-baseline justify-between gap-3">
                    <span>{size.label}</span>
                    <strong className="font-mono">{size.count}</strong>
                  </div>
                  <Bar part={size.count} whole={orders} />
                </li>
              ))}
            </ul>
          </div>
          <div className="mt-4 grid grid-cols-3 gap-2">
            <Tile label="費稅（每局中位數）" value={summary.medianCosts === null ? "—" : summary.medianCosts.toLocaleString("zh-TW")} />
            <Tile label="結束還抱著" value={summary.leftHolding} unit="局" />
            <Tile label="停利／停損" value={`${summary.exits.takeProfit}／${summary.exits.stopLoss}`} />
          </div>
          {summary.medianCover !== null && (
            <p className="coach-panel mt-4 p-4 text-base leading-7">
              停利設在最低獲利檔，一次只賺一點點：全班來看，碰一次停損，大約要停利 <strong>{summary.medianCover}</strong>{" "}
              次才補得回來。張數越多，一次停損賠得越多，這個比例不會變。
            </p>
          )}
          <h3 className="mt-5 text-lg font-semibold">要提醒的人（{flagged.length}）</h3>
          {flagged.length === 0 && <p className="mt-2 text-base text-muted">這天沒有部位偏大的人。</p>}
          <ul className="mt-3 grid gap-3">
            {flagged.map((line: CoachRiskLine, index) => (
              <li key={index} className="coach-panel p-4" data-level={line.level}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-2">
                    <strong className="break-all text-lg">{line.name}</strong>
                    <LevelBadge level={line.level} />
                  </span>
                  {line.pnl !== null && (
                    <span className="text-sm text-muted">
                      當天最好{" "}
                      <span className={cn("font-mono text-lg font-semibold", pnlTone(line.pnl))}>{pnlText(line.pnl)}</span>
                    </span>
                  )}
                </div>
                <RiskFigures figures={line} />
              </li>
            ))}
          </ul>
          {calm.length > 0 && (
            <div className="coach-panel mt-4 p-4">
              <h3 className="text-base font-semibold">部位穩的人（{calm.length}）</h3>
              <table className="coach-table mt-2">
                <thead>
                  <tr>
                    <th scope="col">名字</th>
                    <th scope="col" className="text-right">
                      最多
                    </th>
                    <th scope="col" className="text-right">
                      停損一次
                    </th>
                    <th scope="col" className="text-right">
                      當天最好
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {calm.map((line, index) => (
                    <tr key={index}>
                      <td className="break-all">{line.name}</td>
                      <td className="text-right font-mono whitespace-nowrap">{line.peak ? lots(line.peak.lots) : "沒成交"}</td>
                      <td className={cn("text-right font-mono", line.stop !== null && pnlTone(line.stop))}>
                        {line.stop === null ? "—" : pnlText(line.stop)}
                      </td>
                      <td className={cn("text-right font-mono", line.pnl !== null && pnlTone(line.pnl))}>
                        {line.pnl === null ? "—" : pnlText(line.pnl)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="mt-3 text-sm leading-6 text-muted">
            部位很大＝停損一次（或實際最大一筆虧損）達本金的 {RISK_HIGH_PCT}%（{moneyWords((CASH * RISK_HIGH_PCT) / 100)}）以上；偏大＝
            {RISK_WATCH_PCT}%（{moneyWords((CASH * RISK_WATCH_PCT) / 100)}）以上，或有局沒開自動出場。停損一次＝用他當天最大的部位和計畫的停損檔數試算，
            含手續費和稅。訪客和重來一局的局也算。
          </p>
        </>
      )}
    </section>
  );
}

// ── 出席紀錄 ────────────────────────────────────────────────────────────────────────────────────────────────────

/** 出席紀錄 is loaded when the tab opens and again on 重新整理. */
function useCoachStudents(onEnded: () => void) {
  const [revision, setRevision] = useState(0);
  const [loaded, setLoaded] = useState<{ revision: number; result: Awaited<ReturnType<typeof loadCoachStudents>> } | null>(null);
  const fresh = loaded?.revision === revision;
  useEffect(() => {
    if (fresh) return;
    let active = true;
    void loadCoachStudents().then((result) => {
      if (!active) return;
      if (!result.ok && result.status === 401) onEnded();
      setLoaded({ revision, result });
    });
    return () => {
      active = false;
    };
  }, [fresh, revision, onEnded]);
  const result = loaded?.result;
  return {
    data: result?.ok ? result : null,
    failure: result && !result.ok ? (result as CoachFailure) : null,
    loading: !fresh,
    reload: () => setRevision((value) => value + 1),
  };
}

/** 出席紀錄: the class days' head counts, then every student with an account, the most classes first. */
export function CoachStudentsSection({ today, onEnded }: { today: string; onEnded: () => void }) {
  const state = useCoachStudents(onEnded);
  const view = state.data;
  return (
    <section aria-labelledby="coach-students-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="coach-students-title" className="text-xl font-semibold">
          出席紀錄
        </h2>
        <button type="button" className="academy-button-secondary min-h-11" disabled={state.loading} onClick={state.reload}>
          <RefreshCw aria-hidden="true" className={cn(state.loading && "animate-spin")} />
          重新整理
        </button>
      </div>
      <p className="mt-1 text-sm leading-6 text-muted">11/10 起。上課日當天有練習就算有來；人數不算講師和管理者。</p>
      {state.failure && <p className="mt-3 text-base text-warn">{coachFailureText(state.failure)}</p>}
      {state.loading && !view && <p className="mt-4 text-base text-muted">正在整理出席紀錄…</p>}
      {view && <StudentsBody view={view} today={today} />}
    </section>
  );
}

function StudentsBody({ view, today }: { view: CoachStudentsView; today: string }) {
  const [open, setOpen] = useState<number | null>(null);
  const classDates = view.classes.map((day) => day.date).sort();
  return (
    <>
      {view.classes.length > 0 && (
        <div className="coach-panel mt-4 p-4">
          <h3 className="text-base font-semibold">上課日人數</h3>
          <table className="coach-table mt-2">
            <thead>
              <tr>
                <th scope="col">日期</th>
                <th scope="col" className="text-right">
                  全部
                </th>
                <th scope="col" className="text-right">
                  有帳號
                </th>
                <th scope="col" className="text-right">
                  訪客
                </th>
              </tr>
            </thead>
            <tbody>
              {view.classes.map((day) => (
                <tr key={day.date}>
                  <td>{coachDayText(day.date, today)}</td>
                  <td className="text-right font-mono">{day.people}</td>
                  <td className="text-right font-mono">{day.accounts}</td>
                  <td className="text-right font-mono">{day.guests}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="coach-panel mt-4 p-4 text-base leading-7">
        訪客每次進來都是新的號碼，換一週就認不出是同一個人，所以下面只列<strong>有帳號的學生</strong>。想讓老師一路看到自己的進步，
        請學生在大廳按「申請帳號」。
      </p>
      {view.students.length === 0 && <p className="mt-4 text-base text-muted">還沒有用帳號練習的學生。</p>}
      <ul className="mt-3 grid gap-3">
        {view.students.map((student, index) => (
          <StudentCard
            key={index}
            student={student}
            classDates={classDates.filter((date) => date >= student.first)}
            today={today}
            open={open === index}
            onToggle={() => setOpen((value) => (value === index ? null : index))}
          />
        ))}
      </ul>
    </>
  );
}

function StudentCard({
  student,
  classDates,
  today,
  open,
  onToggle,
}: {
  student: CoachStudent;
  classDates: string[];
  today: string;
  open: boolean;
  onToggle: () => void;
}) {
  const watch = student.notes.filter((note) => note.tone === "watch").length;
  const attended = new Set(student.attended);
  return (
    <li className="coach-panel">
      <button type="button" className="block w-full p-4 text-left" aria-expanded={open} onClick={onToggle}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <strong className="break-all text-lg">{student.name}</strong>
          <span className="flex items-center gap-2 text-base">
            <span>
              上課 <strong className="font-mono">{student.attended.length}</strong>
              {classDates.length > 0 && <span className="text-muted">/{classDates.length}</span>} 堂
            </span>
            {watch > 0 && <span className="coach-level" data-level="watch">要注意 {watch}</span>}
            <ChevronDown aria-hidden="true" className={cn("transition-transform", open && "rotate-180")} />
          </span>
        </div>
        {classDates.length > 0 && (
          <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="上課日">
            {classDates.map((date) => (
              <li key={date} className="coach-day-chip" data-here={attended.has(date) ? "yes" : date < today ? "no" : "later"}>
                {shortDate(date)} {attended.has(date) ? "有來" : date < today ? "沒來" : "還沒來"}
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-sm text-muted">
          {student.practice.length ? `自己回來練 ${student.practice.length} 天` : "沒有自己回來練"}・最近一次 {coachDayText(student.last, today)}
        </p>
      </button>
      {open && <StudentDetail student={student} today={today} />}
    </li>
  );
}

function StudentDetail({ student, today }: { student: CoachStudent; today: string }) {
  const [copied, setCopied] = useState<"idle" | "done" | "manual">("idle");
  const box = useRef<HTMLTextAreaElement>(null);
  const copy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(student.message);
      setCopied("done");
    } catch {
      // LINE's own browser may refuse: the text is shown selected instead.
      setCopied("manual");
    }
  }, [student.message]);
  useEffect(() => {
    if (copied === "manual") box.current?.select();
  }, [copied]);
  return (
    <div className="border-t border-border px-4 pt-3 pb-4">
      {student.notes.length > 0 && (
        <>
          <h3 className="text-base font-semibold">老師看到的重點</h3>
          <ul className="mt-2 grid gap-2">
            {student.notes.map((note, index) => (
              <li key={index} className="flex gap-2 text-base leading-7">
                {note.tone === "good" ? (
                  <Check aria-hidden="true" className="mt-1.5 shrink-0 text-brand" />
                ) : (
                  <TriangleAlert aria-hidden="true" className="mt-1.5 shrink-0 text-warn" />
                )}
                <span>
                  <span className="sr-only">{note.tone === "good" ? "做得好：" : "要注意："}</span>
                  {note.text}
                </span>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button type="button" className="academy-button-secondary min-h-11" onClick={() => void copy()}>
              複製給學生（貼到 LINE）
            </button>
            {copied === "done" && <span className="text-base text-brand">已複製</span>}
          </div>
          {copied === "manual" && (
            <label className="mt-3 block text-sm text-muted">
              這個瀏覽器不能直接複製，請長按下面的文字全選複製：
              <textarea ref={box} readOnly className="academy-input mt-1 min-h-40 w-full p-2" value={student.message} />
            </label>
          )}
        </>
      )}
      <h3 className="mt-4 text-base font-semibold">每天的紀錄</h3>
      <ul className="mt-2 grid gap-3">
        {student.days.map((day) => (
          <li key={day.date} className="coach-tile">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-2">
                <strong>{coachDayText(day.date, today)}</strong>
                {day.classDay ? (
                  <span className="coach-day-chip" data-here="yes">
                    上課日
                  </span>
                ) : (
                  <span className="text-sm text-muted">自己練</span>
                )}
                {day.peak && <LevelBadge level={day.level} />}
              </span>
              <span className="text-sm text-muted">
                {day.pnl !== null && (
                  <>
                    最好 <span className={cn("font-mono text-base font-semibold", pnlTone(day.pnl))}>{pnlText(day.pnl)}</span>・
                  </>
                )}
                復盤 {day.reviewed ? "有" : "沒有"}
              </span>
            </div>
            <RiskFigures figures={day} />
          </li>
        ))}
      </ul>
    </div>
  );
}
