import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowRight, LoaderCircle } from "@/lib/icons";
import { AuthPasswordInput, ClassroomAuthLayout } from "@/components/classroom-auth-layout";
import { CONSENT, DISCLAIMER } from "@/lib/provenance";
import {
  CLASS_PASS_CHECKING,
  CLASS_PASS_CLOSED_TITLE,
  CLASS_PASS_INVALID_TITLE,
  CLASS_PASS_NEXT,
  CLASS_PASS_NOTE,
  CLASS_PASS_USE_CODE,
  PARTNER_PASS_CHECKING,
  PARTNER_PASS_CLOSED,
  PARTNER_PASS_CLOSED_TITLE,
  PARTNER_PASS_INVALID,
  PARTNER_PASS_INVALID_TITLE,
  PARTNER_PASS_NEXT,
  PARTNER_PASS_NOTE,
  classPassClosedLine,
  partnerPassClosedLine,
  partnerPassLine,
  type ClassPassStatus,
} from "@/lib/gate/class-pass-copy";
import { joinTarget } from "@/lib/truewave-intake";

type Props = {
  onOpen: () => void;
  /** `pass`: why a class link was refused ("invalid" or "expired"), so a partner's members get their own words. */
  submit: (password: string) => Promise<{ ok: boolean; reason?: string; pass?: "invalid" | "expired" }>;
  /** Opened from the teacher's class link (/join/…): no code to type, only the agreement; submit sends the pass. */
  classPass?: boolean;
  /**
   * The class link looked at before the form (2026-11-29): a closed or wrong link says so at once, with one way on.
   * Null from it (could not tell) shows the form, whose submit then answers as before. Keep it stable (useCallback).
   */
  checkPass?: () => Promise<ClassPassStatus | null>;
};

export function GateScreen({ onOpen, submit, classPass = false, checkPass }: Props) {
  const [password, setPassword] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const checking = classPass && !!checkPass;
  const [passStatus, setPassStatus] = useState<ClassPassStatus | null | "checking">(checking ? "checking" : null);
  useEffect(() => {
    if (!checking || !checkPass) return;
    let active = true;
    void checkPass().then(
      (status) => active && setPassStatus(status),
      () => active && setPassStatus(null),
    );
    return () => {
      active = false;
    };
  }, [checking, checkPass]);
  // A partner's link (2026-12-07) is worded without the teacher and the class day: known from the check, or, while the
  // kind is unknown (still checking, no answer, no such link), guessed from a partner list riding on the address.
  const listLink = classPass && codeEntryHref() !== "/";
  const partner =
    passStatus === "checking" || passStatus === null || passStatus.status === "invalid" ? listLink : passStatus.kind === "partner";

  if (passStatus === "checking")
    return (
      <ClassroomAuthLayout>
        <p role="status" className="flex items-center gap-2 text-base text-muted">
          <LoaderCircle className="animate-spin" aria-hidden="true" />
          {partner ? PARTNER_PASS_CHECKING : CLASS_PASS_CHECKING}
        </p>
      </ClassroomAuthLayout>
    );
  if (passStatus && passStatus.status !== "open") return <ClassPassClosed status={passStatus} partner={partner} />;
  const passLabel = passStatus?.status === "open" ? passStatus.label : "";
  const passCloses = passStatus?.status === "open" ? passStatus.closesAt : undefined;

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (busy || !agreed) return;
    setBusy(true);
    setError("");
    try {
      const result = await submit(password);
      if (result.ok) {
        onOpen();
        return;
      }
      // The server cannot tell a partner's wrong link from a teacher's; the screen can (the check, or the list).
      if (classPass && partner && result.pass) setError(result.pass === "expired" ? PARTNER_PASS_CLOSED : PARTNER_PASS_INVALID);
      else setError(result.reason || "密碼錯誤");
    } catch {
      setError("暫時無法核對入場碼，請稍後再試。");
    } finally {
      setBusy(false);
    }
  }

  return (
    <ClassroomAuthLayout>
      <div className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight text-fg">進入交易教室</h1>
        <p className="mt-2 text-base leading-7 text-muted">
          重播真實交易日 09:00–10:30 的行情，用 1,000 萬模擬資金練習當沖。委託不會送到券商。
        </p>
        {classPass ? (
          <div className="mt-3 rounded-lg border border-border bg-bg/50 p-3 text-base leading-7 text-fg">
            {partner ? (
              passLabel ? <p className="font-semibold">{partnerPassLine(passLabel, passCloses)}</p> : null
            ) : passLabel ? (
              <p className="font-semibold">{passLabel}</p>
            ) : null}
            <p>{partner ? PARTNER_PASS_NOTE : CLASS_PASS_NOTE}</p>
          </div>
        ) : null}
      </div>

      <form onSubmit={onSubmit} aria-busy={busy}>
        {classPass ? null : (
          <AuthPasswordInput
            id="classroom-gate"
            inputRef={inputRef}
            label="教室入場碼"
            name="password"
            autoComplete="off"
            required
            disabled={busy}
            value={password}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? "classroom-gate-error" : undefined}
            onChange={(event) => {
              setPassword(event.target.value);
              if (error) setError("");
            }}
            hint="入場碼由講師於課前提供，請勿公開分享。"
          />
        )}
        {error ? (
          <p id="classroom-gate-error" className="mt-3 text-sm leading-6 text-up" role="alert">
            {error}
            {classPass ? (
              <>
                {" "}
                <a href={codeEntryHref()} className="font-medium underline">
                  改用入場碼進入
                </a>
              </>
            ) : null}
          </p>
        ) : null}

        <div className="mt-6 rounded-lg border border-border bg-bg/50 p-4">
          <p className="text-xs font-medium text-fg">練習前，請先了解</p>
          <p id="classroom-disclaimer" className="mt-2 text-xs leading-6 text-muted">
            {DISCLAIMER}
          </p>
        </div>
        <label className="mt-4 flex cursor-pointer items-start gap-3 text-pretty text-xs leading-6 text-muted">
          <input
            type="checkbox"
            required
            checked={agreed}
            disabled={busy}
            onChange={(event) => setAgreed(event.target.checked)}
            aria-describedby="classroom-disclaimer"
            className="mt-1 size-4 shrink-0 accent-[var(--color-brand)]"
          />
          <span>{CONSENT}</span>
        </label>

        <button
          type="submit"
          className="academy-button-primary mt-6 w-full"
          disabled={busy || !agreed}
        >
          {busy ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : null}
          {busy ? (classPass ? (partner ? "正在核對連結…" : "正在核對課程連結…") : "正在核對入場碼…") : "進入教室"}
          {!busy ? <ArrowRight aria-hidden="true" /> : null}
        </button>
        <p className="mt-3 text-pretty text-sm leading-6 text-muted">
          進教室後請先登入，第一次來請申請帳號：練習紀錄才會保存，下次登入就能接著練。
        </p>
      </form>

      {/* Students bring the teacher's code, so the guest trial is the quieter way in, after the form. A class link
          needs no code, so it does not offer the trial. */}
      {classPass ? null : (
        <div className="access-trial mt-7 border-t border-border pt-6">
          <p className="text-base font-semibold text-fg">沒有入場碼？</p>
          <p className="mt-1 text-base leading-7 text-muted">
            不用帳號，跟著步驟試一次下單，看成交和成本怎麼算。
          </p>
          <Link to="/try" className="academy-button-secondary mt-4 !min-h-12 w-full !text-base">
            先體驗模擬操作
            <ArrowRight aria-hidden="true" />
          </Link>
        </div>
      )}
    </ClassroomAuthLayout>
  );
}

/**
 * The code entry from a class link: `/`, with a 真波股研 link's from and watch kept (joinTarget, 2026-12-06), so a
 * member whose link is closed still has the list imported once the code opens the classroom.
 */
function codeEntryHref(): string {
  return typeof window === "undefined" ? "/" : joinTarget(window.location.search);
}

/**
 * A class link that is closed (a QR from an earlier week) or not a class link: said at once, with one way on, the
 * entry code (2026-11-29). No agreement box and no submit: there is nothing to enter with. A partner's link (2026-12-07)
 * says the same without the teacher and the class day.
 */
function ClassPassClosed({ status, partner }: { status: Exclude<ClassPassStatus, { status: "open" }>; partner: boolean }) {
  const expired = status.status === "expired";
  const title = expired
    ? partner ? PARTNER_PASS_CLOSED_TITLE : CLASS_PASS_CLOSED_TITLE
    : partner ? PARTNER_PASS_INVALID_TITLE : CLASS_PASS_INVALID_TITLE;
  return (
    <ClassroomAuthLayout>
      <h1 className="text-2xl font-semibold tracking-tight text-fg">{title}</h1>
      {status.status === "expired" ? (
        <p className="mt-3 text-base leading-7 text-fg">
          {partner ? partnerPassClosedLine(status.label, status.closedAt) : classPassClosedLine(status.label, status.closedAt)}
        </p>
      ) : null}
      <p className="mt-2 text-base leading-7 text-muted">{partner ? PARTNER_PASS_NEXT : CLASS_PASS_NEXT}</p>
      <a href={codeEntryHref()} className="academy-button-primary mt-6 !min-h-12 w-full !text-base">
        {CLASS_PASS_USE_CODE}
        <ArrowRight aria-hidden="true" />
      </a>
    </ClassroomAuthLayout>
  );
}
