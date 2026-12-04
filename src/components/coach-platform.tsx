import { Link } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { BrandMark } from "@/components/brand-mark";
import { TeacherClassTools } from "@/components/class-lesson-card";
import {
  Bar,
  CoachHistorySection,
  CoachReviewsSection,
  CoachScoresSection,
  Tile,
  type CoachDayState,
  type CoachHistoryState,
} from "@/components/coach-day";
import { CoachRiskSection, CoachStudentsSection } from "@/components/coach-records";
import { ArrowLeft, LoaderCircle, LogOut, RefreshCw } from "@/lib/icons";
import {
  coachDayText,
  coachRefusalText,
  percentText,
  taipeiClock,
  COACH_LINK_CLOSED,
  COACH_OFFLINE,
  type CoachFailure,
  type CoachLiveView,
  type CoachRefusal,
  type CoachSession,
} from "@/lib/coach-copy";
import {
  coachFailureText,
  leaveCoach,
  loadCoachDay,
  loadCoachHistory,
  loadCoachLive,
  loadCoachSession,
} from "@/lib/coach-client";
import { lessonDayText } from "@/lib/lessons/class-lesson";
import { cn } from "@/lib/utils";

/** The live count refreshes this often while the page is on screen. */
const LIVE_REFRESH_MS = 15_000;

/** A plain screen for the link's states: opening, closed, offline, signed out. */
export function CoachMessage({ title, text, children }: { title: string; text?: string; children?: ReactNode }) {
  return (
    <main className="coach-page flex min-h-dvh items-start justify-center px-4 py-16">
      <div className="coach-panel w-full max-w-md p-6">
        <div className="flex items-center gap-3">
          <BrandMark className="size-10" />
          <span className="text-base text-muted">當沖大富翁・講師平台</span>
        </div>
        <h1 className="mt-5 text-xl font-semibold">{title}</h1>
        {text && <p className="mt-3 text-base leading-7 text-muted">{text}</p>}
        {children && <div className="mt-5 flex flex-wrap gap-3">{children}</div>}
      </div>
    </main>
  );
}

type Tab = "live" | "scores" | "risk" | "reviews" | "students" | "history" | "tools";
const TABS: readonly { id: Tab; label: string }[] = [
  { id: "live", label: "今晚上課" },
  { id: "scores", label: "全班成績" },
  { id: "risk", label: "部位風險" },
  { id: "reviews", label: "學生復盤" },
  { id: "students", label: "出席紀錄" },
  { id: "history", label: "歷次上課" },
  { id: "tools", label: "上課工具" },
];

/**
 * /coach (2026-11-29, 石大哥 講師平台): asks who is looking, then shows the platform or why it cannot. `refused` is what
 * opening a link just answered (/coach?link=closed): shown unless this device is still signed in another way.
 */
export function CoachPage({ refused }: { refused?: CoachRefusal }) {
  const [revision, setRevision] = useState(0);
  const [session, setSession] = useState<{ key: number; value: CoachSession | null } | null>(null);
  const [left, setLeft] = useState(false);
  useEffect(() => {
    let active = true;
    void loadCoachSession().then((value) => active && setSession({ key: revision, value }));
    return () => {
      active = false;
    };
  }, [revision]);
  const recheck = useCallback(() => setRevision((value) => value + 1), []);
  if (left) return <CoachMessage title="已經登出" text="這台裝置已經離開講師平台。要再進來，請點講師連結。" />;
  const current = session?.key === revision ? session.value : undefined;
  if (current === undefined)
    return (
      <CoachMessage title="正在打開講師平台…">
        <LoaderCircle aria-hidden="true" className="animate-spin text-brand" />
      </CoachMessage>
    );
  if (current === null)
    return (
      <CoachMessage title="連不上網站" text={COACH_OFFLINE}>
        <button type="button" className="academy-button-secondary min-h-12" onClick={recheck}>
          <RefreshCw aria-hidden="true" />
          再試一次
        </button>
      </CoachMessage>
    );
  if (!current.ok) {
    const reason = refused && current.reason === "none" ? refused : current.reason;
    return (
      <CoachMessage title={reason === "closed" ? "講師連結已經關閉" : "打不開講師平台"} text={coachRefusalText(reason)}>
        {reason === "none" && (
          <Link to="/login" search={{ next: "/coach" }} className="academy-button-secondary min-h-12">
            用講師帳號登入
          </Link>
        )}
      </CoachMessage>
    );
  }
  return (
    <CoachPlatform
      session={current}
      notice={refused === "closed" ? COACH_LINK_CLOSED : null}
      onEnded={recheck}
      onLeft={() => setLeft(true)}
    />
  );
}

function CoachPlatform({
  session,
  notice,
  onEnded,
  onLeft,
}: {
  session: Extract<CoachSession, { ok: true }>;
  notice: string | null;
  onEnded: () => void;
  onLeft: () => void;
}) {
  const [tab, setTab] = useState<Tab>("live");
  const today = session.today;
  const [day, setDay] = useState(today);
  const [leaving, setLeaving] = useState(false);
  const [leaveError, setLeaveError] = useState(false);
  const dayTab = tab === "scores" || tab === "risk" || tab === "reviews";
  const days = useCoachDays(dayTab, day, today, onEnded);
  const history = useCoachHistory(dayTab || tab === "history", onEnded);

  function openDay(date: string) {
    setDay(date);
    setTab("scores");
    window.scrollTo({ top: 0 });
  }

  async function leave() {
    setLeaving(true);
    setLeaveError(false);
    if (await leaveCoach()) onLeft();
    else {
      setLeaving(false);
      setLeaveError(true);
    }
  }

  return (
    <main className="coach-page">
      <header className="coach-header">
        <div className="coach-container flex items-center justify-between gap-3 pt-3">
          <div className="flex min-w-0 items-center gap-3">
            <BrandMark className="size-9" />
            <div className="min-w-0">
              <p className="text-sm text-muted">當沖大富翁・講師平台</p>
              <h1 className="truncate text-lg font-semibold">{session.title}</h1>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Link to="/" className="academy-nav-link min-h-11 text-base">
              <ArrowLeft aria-hidden="true" />
              教室
            </Link>
            {session.via === "link" && (
              <button type="button" className="academy-nav-link min-h-11 text-base" disabled={leaving} onClick={() => void leave()}>
                <LogOut aria-hidden="true" />
                登出
              </button>
            )}
          </div>
        </div>
        <nav className="coach-container coach-tabs py-2" role="tablist" aria-label="講師平台">
          {TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              id={`coach-tab-${item.id}`}
              aria-selected={tab === item.id}
              aria-controls="coach-section"
              className="coach-tab"
              onClick={() => setTab(item.id)}
            >
              {item.label}
            </button>
          ))}
        </nav>
      </header>
      <div className="coach-container pt-4 pb-16" id="coach-section" role="tabpanel" aria-labelledby={`coach-tab-${tab}`}>
        {notice && <p className="coach-panel mb-4 p-3 text-base text-warn">{notice}（這台裝置之前已經進來過，所以還能用。）</p>}
        {leaveError && <p className="mb-4 text-base text-warn">沒有登出成功，請確認網路後再按一次。</p>}
        {tab === "live" && <CoachLiveSection today={today} onEnded={onEnded} />}
        {tab === "scores" && (
          <CoachScoresSection day={day} today={today} days={days} history={history} onDay={setDay} />
        )}
        {tab === "risk" && <CoachRiskSection day={day} today={today} days={days} history={history} onDay={setDay} />}
        {tab === "reviews" && (
          <CoachReviewsSection day={day} today={today} days={days} history={history} onDay={setDay} />
        )}
        {tab === "students" && <CoachStudentsSection today={today} onEnded={onEnded} />}
        {tab === "history" && <CoachHistorySection today={today} history={history} onOpen={openDay} />}
        {tab === "tools" && (
          <div className="-mt-7">
            {/* 上課行情 and 學生忘記密碼: the same cards as /teacher, open to the teacher link too (2026-11-29). */}
            <TeacherClassTools />
          </div>
        )}
      </div>
    </main>
  );
}

// ── Loading ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** Tonight's 全班成績 and 復盤 change during class: opened again after this long, they are read again. */
const TODAY_STALE_MS = 30_000;

/** A day's 全班成績, 部位風險 and 學生復盤, loaded while one is on screen; kept per day for this visit (today briefly). */
function useCoachDays(enabled: boolean, day: string, today: string, onEnded: () => void): CoachDayState {
  const [revision, setRevision] = useState(0);
  const [store, setStore] = useState<
    Record<string, { revision: number; at: number; result: Awaited<ReturnType<typeof loadCoachDay>> }>
  >({});
  const entry = store[day];
  const fresh = entry?.revision === revision && (day !== today || Date.now() - entry.at < TODAY_STALE_MS);
  useEffect(() => {
    if (!enabled || fresh) return;
    let active = true;
    void loadCoachDay(day).then((result) => {
      if (!active) return;
      if (!result.ok && result.status === 401) onEnded();
      setStore((old) => ({ ...old, [day]: { revision, at: Date.now(), result } }));
    });
    return () => {
      active = false;
    };
  }, [enabled, fresh, day, revision, onEnded]);
  const result = entry?.result;
  return {
    data: result?.ok ? result : null,
    failure: result && !result.ok ? result : null,
    loading: !fresh,
    reload: () => setRevision((value) => value + 1),
  };
}

/** 歷次上課 and the day picker, loaded the first time a section needs them. */
function useCoachHistory(enabled: boolean, onEnded: () => void): CoachHistoryState {
  const [revision, setRevision] = useState(0);
  const [loaded, setLoaded] = useState<{ revision: number; result: Awaited<ReturnType<typeof loadCoachHistory>> } | null>(null);
  const fresh = loaded?.revision === revision;
  useEffect(() => {
    if (!enabled || fresh) return;
    let active = true;
    void loadCoachHistory().then((result) => {
      if (!active) return;
      if (!result.ok && result.status === 401) onEnded();
      setLoaded({ revision, result });
    });
    return () => {
      active = false;
    };
  }, [enabled, fresh, revision, onEnded]);
  const result = loaded?.result;
  return {
    data: result?.ok ? result : null,
    failure: result && !result.ok ? result : null,
    loading: !fresh,
    reload: () => setRevision((value) => value + 1),
  };
}

// ── 今晚上課 ────────────────────────────────────────────────────────────────────────────────────────────────────

/** 今晚上課: counts of tonight's class, refreshed every 15 seconds while the page is on screen. */
function CoachLiveSection({ today, onEnded }: { today: string; onEnded: () => void }) {
  const [live, setLive] = useState<CoachLiveView | null>(null);
  const [failure, setFailure] = useState<CoachFailure | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const refresh = useCallback(async () => {
    if (inFlight.current || document.visibilityState === "hidden") return;
    inFlight.current = true;
    setBusy(true);
    try {
      const result = await loadCoachLive();
      if (result.ok) {
        setLive(result);
        setFailure(null);
      } else {
        setFailure(result);
        if (result.status === 401) onEnded();
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }, [onEnded]);
  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), LIVE_REFRESH_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh]);

  const counts = live?.counts;
  const funnel = counts
    ? [
        { label: "按了播放", value: counts.played },
        { label: "下過單", value: counts.ordered },
        { label: "有成交", value: counts.filled },
        { label: "播到 10:00", value: counts.reached },
        { label: "寫完復盤", value: counts.reviewed },
      ]
    : [];
  return (
    <section aria-labelledby="coach-live-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="coach-live-title" className="text-xl font-semibold">
            今晚上課
          </h2>
          <p className="text-base text-muted">{coachDayText(live?.date ?? today, today)}</p>
        </div>
        <div className="flex items-center gap-3">
          {live && <span className="font-mono text-sm text-muted">更新於 {taipeiClock(live.at)}</span>}
          <button type="button" className="academy-button-secondary min-h-11" disabled={busy} onClick={() => void refresh()}>
            <RefreshCw aria-hidden="true" className={cn(busy && "animate-spin")} />
            重新整理
          </button>
        </div>
      </div>
      {failure && <p className="mt-3 text-base text-warn">{coachFailureText(failure)}</p>}
      {!live && !failure && <p className="mt-4 text-base text-muted">正在整理今晚的人數…</p>}
      {live && counts && (
        <>
          <div className="coach-panel mt-4 p-4">
            <p className="text-sm text-muted">上課行情（學員打開練習看到的）</p>
            <p className="mt-1 text-lg font-semibold">{lessonText(live.lesson)}</p>
          </div>
          <div className="mt-4 grid grid-cols-3 gap-2">
            <Tile label="正在練習" value={counts.active} strong />
            <Tile label="今天進來" value={counts.people} />
            <Tile label="開局數" value={counts.rounds} />
          </div>
          <div className="coach-panel mt-4 p-4">
            <h3 className="text-base font-semibold">走到哪一步（人數）</h3>
            <ul className="mt-3 grid gap-3">
              {funnel.map((step) => (
                <li key={step.label}>
                  <div className="flex items-baseline justify-between gap-3">
                    <span>{step.label}</span>
                    <span>
                      <strong className="font-mono text-lg">{step.value}</strong>
                      <span className="ml-2 text-sm text-muted">{percentText(step.value, counts.people)}</span>
                    </span>
                  </div>
                  <Bar part={step.value} whole={counts.people} />
                </li>
              ))}
            </ul>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-2">
            <Tile label="目前賺錢" value={counts.up} unit="人" tone="up" />
            <Tile label="目前賠錢" value={counts.down} unit="人" tone="down" />
          </div>
          <p className="mt-3 text-sm leading-6 text-muted">
            人數不算講師和管理者，訪客也算。今天進來＝今天開過局的人；正在練習＝2 分鐘內有動作的人；賺賠看每個人今天最好的一局（含還沒結束的局）。
          </p>
        </>
      )}
    </section>
  );
}

function lessonText(lesson: CoachLiveView["lesson"]): string {
  if (lesson === "pending") return "正在整理上課行情…";
  if (!lesson) return "目前沒有可以練習的日子";
  const day = lessonDayText(lesson.date);
  if (!lesson.code) return `${day}・主角股照代號排`;
  return `${day} ${lesson.code} ${lesson.name}・${lesson.by === "teacher" ? "講師指定" : "系統推薦"}`;
}
