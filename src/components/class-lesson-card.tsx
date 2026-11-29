import { useEffect, useMemo, useState, type ReactNode } from "react";
import { CalendarClock, RefreshCw } from "@/lib/icons";
import { clearClassLessonSetting, loadClassLesson, saveClassLesson } from "@/lib/class-lesson-teacher";
import { lessonDayText, taipeiTimeText } from "@/lib/lessons/class-lesson";
import { breakoutSummary, clockText, summaryText } from "@/lib/lessons/live-breakouts";
import { StudentPasswordCard } from "@/components/student-password-card";

type Loaded = Awaited<ReturnType<typeof loadClassLesson>>;
type View = Extract<Loaded, { ok: true }>;
type Day = View["days"][number];
type Current = View["current"];

/** Times shown per stock before 「等 N 次」. */
const TIMES_SHOWN = 4;

/**
 * The class-day tools on /teacher (2026-11-29, class 12/1), for teachers and for the site owner: 上課行情 and the
 * student-password reset. Other class-day cards mount here beside them, as `children`.
 */
export function TeacherClassTools({ children }: { children?: ReactNode }) {
  return (
    <div className="teacher-class-tools">
      <ClassLessonCard />
      {/* 2026-11-29: 忘記密碼 means 「找講師」 (the site sends no mail), so the reset sits next to 上課行情. */}
      <StudentPasswordCard />
      {children}
    </div>
  );
}

/** A day's stocks, earliest 過前高 first, the ones without one last (by code within each). */
function byFirstBreakout(stocks: Day["stocks"]): Day["stocks"] {
  return [...stocks].sort((a, b) => {
    const first = (stock: Day["stocks"][number]) => stock.times[0] ?? Infinity;
    return first(a) - first(b) || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0);
  });
}

function timesText(times: readonly number[]): string {
  if (!times.length) return "10:00 前沒有過前高";
  const shown = times.slice(0, TIMES_SHOWN).map(clockText).join("、");
  return times.length > TIMES_SHOWN ? `${shown} 等 ${times.length} 次` : shown;
}

/**
 * 「上課行情」 (2026-11-29, the owner: the teacher chooses the class's practice day and 主角股). On 11/17 and 11/24 the
 * plan's first stock never showed a 過前高 before 10:00; this card shows, per open day, how many of the default 20
 * did and when, and saves the day and stock everyone opens tonight (until 24:00).
 */
export function ClassLessonCard() {
  const [revision, setRevision] = useState(0);
  const [loaded, setLoaded] = useState<{ key: number; result?: Loaded; error?: string } | null>(null);
  const [current, setCurrent] = useState<{ key: number; value: Current } | null>(null);
  const [date, setDate] = useState<string | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; warn: boolean } | null>(null);
  useEffect(() => {
    let cancelled = false;
    void loadClassLesson()
      .then((result) => !cancelled && setLoaded({ key: revision, result }))
      .catch(() => !cancelled && setLoaded({ key: revision, error: "上課行情暫時無法讀取" }));
    return () => {
      cancelled = true;
    };
  }, [revision]);
  const shown = loaded?.key === revision ? loaded : null;
  const view = shown?.result?.ok ? shown.result : null;
  // What the server last said about the setting: the load's, until a save or 取消 replaces it.
  const setting = current?.key === revision ? current.value : (view?.current ?? null);
  const days = view?.days ?? [];
  const day = days.find((item) => item.date === date) ?? days.find((item) => item.date === setting?.date) ?? days[0] ?? null;
  const stocks = useMemo(() => (day ? byFirstBreakout(day.stocks) : []), [day]);
  const chosen =
    (code && stocks.some((stock) => stock.code === code) ? code : null) ??
    (setting && day && setting.date === day.date ? setting.focusCode : null) ??
    day?.recommended ??
    null;

  async function save() {
    if (!day || !chosen || busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const result = await saveClassLesson({ data: { date: day.date, focusCode: chosen } });
      if (!result.ok) {
        setMessage({ text: result.reason, warn: true });
        return;
      }
      setCurrent({ key: revision, value: result.current });
      setMessage({ text: "已設定。學員重新整理或打開練習，就會看到這一天。", warn: false });
    } catch {
      setMessage({ text: "沒有存到，請確認連線後再按一次。", warn: true });
    } finally {
      setBusy(false);
    }
  }

  async function clear() {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const result = await clearClassLessonSetting();
      if (!result.ok) {
        setMessage({ text: result.reason, warn: true });
        return;
      }
      setCurrent({ key: revision, value: null });
      setMessage({ text: "已取消。學員打開的是最新一天，主角股由系統推薦。", warn: false });
    } catch {
      setMessage({ text: "沒有取消成功，請確認連線後再按一次。", warn: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="academy-card class-lesson-card mt-7 p-5 sm:p-6" aria-labelledby="class-lesson-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="class-lesson-title" className="flex items-center gap-2 text-lg font-semibold">
          <CalendarClock aria-hidden="true" className="text-brand" />
          上課行情
        </h2>
        <button
          type="button"
          className="academy-button-secondary min-h-12"
          disabled={busy}
          onClick={() => {
            setMessage(null);
            setRevision((value) => value + 1);
          }}
        >
          <RefreshCw aria-hidden="true" />
          重新讀取
        </button>
      </div>
      <p className="mt-2 text-base leading-7 text-muted">
        選一天和主角股：今晚學員打開練習就是這一天，主角股排在第一檔。過前高的時間是學員當時在畫面上看得到的時間。
      </p>
      {!shown && (
        <p role="status" className="mt-3 text-base text-muted">
          正在整理每天的過前高…第一次可能要等幾秒。
        </p>
      )}
      {shown?.error && <p className="mt-3 text-base text-warn">{shown.error}</p>}
      {shown?.result && !shown.result.ok && <p className="mt-3 text-base text-warn">{shown.result.reason}</p>}
      {view && (
        <>
          <div className="mt-4 rounded-xl border border-border bg-bg/50 p-4" aria-live="polite">
            {setting ? (
              <>
                <p className="text-base font-semibold">
                  目前設定：{lessonDayText(setting.date)} {setting.focusCode} {setting.name}
                </p>
                <p className="mt-1 text-sm leading-6 text-muted">到 {taipeiTimeText(setting.until)} 為止。</p>
                {!setting.active && (
                  <p className="mt-1 text-sm leading-6 text-warn">這天或這檔股票目前不能練習，學員看不到這個設定。</p>
                )}
                <button type="button" className="academy-button-secondary mt-3 min-h-12" disabled={busy} onClick={() => void clear()}>
                  取消設定
                </button>
              </>
            ) : (
              <p className="text-base text-muted">目前沒有設定：學員打開的是最新一天，主角股由系統推薦。</p>
            )}
          </div>
          {days.length === 0 ? (
            <p className="mt-4 text-base text-muted">還沒有可以練習的日子。</p>
          ) : (
            <div className="mt-4 grid gap-4 lg:grid-cols-2">
              <fieldset className="min-w-0">
                <legend className="mb-2 text-base font-medium">練習日期</legend>
                <div className="grid gap-2">
                  {days.map((item) => (
                    <label
                      key={item.date}
                      className="flex min-h-12 cursor-pointer items-start gap-3 rounded-xl border border-border px-3 py-2"
                    >
                      <input
                        type="radio"
                        name="class-lesson-day"
                        className="mt-1 size-5 shrink-0"
                        checked={day?.date === item.date}
                        disabled={busy}
                        onChange={() => {
                          setDate(item.date);
                          setCode(null);
                        }}
                      />
                      <span className="min-w-0">
                        <strong>{lessonDayText(item.date)}</strong>
                        <span className="block text-sm leading-6 text-muted">{summaryText(breakoutSummary(item.stocks))}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
              {day && (
                <fieldset className="min-w-0">
                  <legend className="mb-2 text-base font-medium">{lessonDayText(day.date)} 的主角股</legend>
                  <div className="grid gap-2">
                    {stocks.map((stock) => (
                      <label
                        key={stock.code}
                        className="flex min-h-12 cursor-pointer items-start gap-3 rounded-xl border border-border px-3 py-2"
                      >
                        <input
                          type="radio"
                          name="class-lesson-stock"
                          className="mt-1 size-5 shrink-0"
                          checked={chosen === stock.code}
                          disabled={busy}
                          onChange={() => setCode(stock.code)}
                        />
                        <span className="min-w-0">
                          <strong className="font-mono">{stock.code}</strong> {stock.name}
                          {stock.code === day.recommended && (
                            <span className="ml-2 rounded-md border border-brand/30 bg-brand/10 px-1.5 py-0.5 text-sm text-brand">
                              系統推薦
                            </span>
                          )}
                          <span className="block text-sm leading-6 text-muted">{timesText(stock.times)}</span>
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}
            </div>
          )}
          {day && (
            <button
              type="button"
              className="academy-button-primary mt-4 min-h-12 w-full sm:w-auto"
              disabled={busy || !chosen}
              onClick={() => void save()}
            >
              {busy ? "正在儲存…" : "設為今天上課行情（到今晚 24:00）"}
            </button>
          )}
          {message && (
            <p role={message.warn ? "alert" : "status"} className={`mt-3 text-base ${message.warn ? "text-warn" : "text-muted"}`}>
              {message.text}
            </p>
          )}
        </>
      )}
    </section>
  );
}
