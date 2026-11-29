import { useRef, useState, type FormEvent } from "react";
import { Check, ClipboardList, KeyRound, LoaderCircle } from "@/lib/icons";
import { resetStudentPassword } from "@/lib/account-help";
import { cn } from "@/lib/utils";

type Done = { email: string; name: string; password: string };

/**
 * Teacher workspace card (2026-11-29, class 12/1): a learner who forgot the password asks the teacher, who types the
 * learner's email here and reads out or sends the new password. It is shown once; 「完成」 hides it again, so it does
 * not stay on a projected screen. Teachers and the site owner cannot be reset here.
 */
export function StudentPasswordCard({ className }: { className?: string }) {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<Done | null>(null);
  const [copied, setCopied] = useState<"" | "yes" | "no">("");
  const inFlight = useRef(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const target = email.trim();
    if (!target || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    setDone(null);
    setCopied("");
    try {
      const result = await resetStudentPassword({ data: { email: target } });
      if (result.ok) {
        setDone({ email: target, name: result.name, password: result.password });
        setEmail("");
      } else setError(result.message);
    } catch {
      setError("重設沒有成功，請確認連線後再試一次。");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  async function copy(password: string) {
    try {
      await navigator.clipboard.writeText(password);
      setCopied("yes");
    } catch {
      setCopied("no");
    }
  }

  return (
    <section className={cn("academy-card mt-7 p-5 sm:p-6", className)} aria-labelledby="student-password-title">
      <h2 id="student-password-title" className="flex items-center gap-2 text-lg font-semibold">
        <KeyRound aria-hidden="true" className="text-brand" />
        學生忘記密碼
      </h2>
      <p className="mt-2 text-base leading-7 text-muted">
        輸入學生註冊時用的信箱，按「重設密碼」會產生一組新密碼，舊密碼就不能再用。
      </p>
      <form onSubmit={submit} className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end" aria-busy={busy}>
        <div className="min-w-0 flex-1">
          <label htmlFor="student-password-email" className="block text-base font-medium text-fg">
            學生的信箱
          </label>
          <input
            id="student-password-email"
            name="email"
            type="email"
            required
            maxLength={254}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            disabled={busy}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="student@example.com"
            className="academy-input mt-2 w-full"
          />
        </div>
        <button
          type="submit"
          disabled={busy || !email.trim()}
          className="academy-button-primary min-h-12 whitespace-nowrap text-base"
        >
          {busy ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : <KeyRound aria-hidden="true" />}
          {busy ? "重設中…" : "重設密碼"}
        </button>
      </form>
      {error && (
        <p role="alert" className="mt-3 text-base leading-7 text-warn">
          {error}
        </p>
      )}
      {done && (
        <div role="status" className="mt-4 rounded-xl border border-border bg-bg/50 p-4">
          <p className="break-all text-base text-muted">
            已重設：{done.name ? `${done.name}（${done.email}）` : done.email}
          </p>
          <p className="mt-1 text-sm text-muted">新密碼</p>
          <p className="mt-1 select-all break-all font-mono text-3xl font-semibold tracking-wider text-fg">
            {done.password}
          </p>
          <p className="mt-3 text-base leading-7">請學生用這組密碼登入，登入後可以繼續原本的紀錄。</p>
          <div className="mt-3 flex flex-wrap gap-3">
            <button
              type="button"
              className="academy-button-secondary min-h-12"
              onClick={() => void copy(done.password)}
            >
              {copied === "yes" ? <Check aria-hidden="true" /> : <ClipboardList aria-hidden="true" />}
              {copied === "yes" ? "已複製" : "複製密碼"}
            </button>
            <button
              type="button"
              className="academy-button-secondary min-h-12"
              onClick={() => {
                setDone(null);
                setCopied("");
              }}
            >
              完成，隱藏密碼
            </button>
          </div>
          {copied === "no" && (
            <p className="mt-2 text-sm text-warn">這台裝置不能自動複製，請直接選取密碼。</p>
          )}
        </div>
      )}
    </section>
  );
}
