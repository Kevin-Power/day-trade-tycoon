import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { RedirectToSignIn } from "@/lib/auth/gates";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { loadTeacherRoster } from "@/lib/classroom-db";
import { loadClassToolsAccess } from "@/lib/class-lesson-teacher";
import { TeacherWorkspaceView } from "@/components/teacher-workspace";
import { TeacherClassTools } from "@/components/class-lesson-card";
import { BrandMark } from "@/components/brand-mark";
import { DisplayControls } from "@/components/display-controls";
import { ArrowLeft, LoaderCircle, RefreshCw, ShieldCheck } from "@/lib/icons";

export const Route = createFileRoute("/teacher")({ component: TeacherPage });
type Roster = Awaited<ReturnType<typeof loadTeacherRoster>> | { ok: false; reason: string };

function TeacherPage() {
  const { user, isPending } = useCurrentUserState();
  const userId = user?.id;
  const [revision, setRevision] = useState(0);
  const requestKey = `${userId ?? "guest"}:${revision}`;
  const [loaded, setLoaded] = useState<{ key: string; data: Roster; tools?: boolean } | null>(null);
  useEffect(() => {
    if (!userId || isPending) return;
    let cancelled = false;
    void loadTeacherRoster()
      .then(async (data) => {
        // 2026-11-29 (class 12/1): the site owner who is not a teacher still gets the class-day tools (上課行情);
        // the class's records stay teacher-only.
        const tools = data.ok
          ? false
          : await loadClassToolsAccess().then(
              (result) => result.access !== null,
              () => false,
            );
        if (!cancelled) setLoaded({ key: requestKey, data, tools });
      })
      .catch(() => {
        if (!cancelled)
          setLoaded({
            key: requestKey,
            data: { ok: false, reason: "班級資料暫時未能載入，請確認連線後重試。" },
          });
      });
    return () => {
      cancelled = true;
    };
  }, [userId, isPending, requestKey]);

  if (isPending) return <TeacherLoading message="確認講師帳號…" />;
  if (!user) return <RedirectToSignIn />;
  if (loaded?.key !== requestKey) return <TeacherLoading message="正在整理班級紀錄…" />;
  if (!loaded.data.ok && loaded.tools) return <ClassToolsOnly reason={loaded.data.reason} />;
  if (!loaded.data.ok)
    return (
      <main className="academy-page flex items-center justify-center px-4 py-16">
        <div className="academy-card w-full max-w-lg p-7 sm:p-9">
          <ShieldCheck size={30} aria-hidden="true" className="mb-5 text-brand" />
          <p className="academy-eyebrow">講師專區</p>
          <h1 className="mt-2 text-2xl font-semibold">目前無法開啟班級資料</h1>
          <p className="mt-4 text-base leading-7 text-muted">{loaded.data.reason}</p>
          <p className="mt-2 text-base leading-7 text-muted">
            講師權限由主機管理員指定，班級代碼不能用來取得講師權限。
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <button
              type="button"
              className="academy-button-secondary min-h-12"
              onClick={() => setRevision((value) => value + 1)}
            >
              <RefreshCw aria-hidden="true" />
              重新載入
            </button>
            <Link to="/" className="academy-button-secondary min-h-12">
              <ArrowLeft aria-hidden="true" />
              回教室大廳
            </Link>
          </div>
        </div>
      </main>
    );
  return (
    <TeacherWorkspaceView
      key={requestKey}
      data={loaded.data}
      onRefresh={() => setRevision((value) => value + 1)}
    />
  );
}

/**
 * /teacher for the site owner who is not a teacher (or a teacher without a class profile yet): the class-day tools
 * only, with the reason the class's records are not shown.
 */
function ClassToolsOnly({ reason }: { reason: string }) {
  return (
    <main className="academy-page">
      <header className="academy-header">
        <div className="academy-container flex flex-wrap items-center justify-between gap-3 py-4">
          <span className="flex items-center gap-2 text-base font-medium">
            <BrandMark className="size-10" />
            當沖大富翁・講師工作區
          </span>
          <div className="flex flex-wrap items-center gap-3">
            <DisplayControls compact />
            <Link to="/" className="academy-nav-link min-h-12">
              <ArrowLeft aria-hidden="true" />
              教室大廳
            </Link>
          </div>
        </div>
      </header>
      <div className="academy-container py-8 sm:py-11">
        <p className="academy-eyebrow">講師專區</p>
        <h1 className="academy-title mt-2">上課前的設定</h1>
        <p className="mt-3 text-base leading-7 text-muted">班級紀錄只開放給講師帳號：{reason}</p>
        <TeacherClassTools />
      </div>
    </main>
  );
}

function TeacherLoading({ message }: { message: string }) {
  return (
    <main className="academy-page flex items-center justify-center px-4 py-20">
      <div role="status" className="academy-card flex items-center gap-3 p-6 text-base text-muted">
        <LoaderCircle aria-hidden="true" className="animate-spin text-brand" />
        {message}
      </div>
    </main>
  );
}
