import { useState, type ReactNode } from "react";
import { UserPlus } from "@/lib/icons";
import { authClient } from "@/lib/auth/client";
import { PRACTICE_PATH } from "@/lib/morning-access";
import { loginHref } from "@/lib/safe-next";
import type { LinkNotice } from "@/lib/guest-link";

const SIGN_UP = loginHref({ next: PRACTICE_PATH, mode: "up" });

/** What 換人練習 asks first: it is for handing the phone to someone else, not for starting over (2026-11-14). */
export const SWITCH_CONFIRM_TEXT = "換人會改用新的訪客身分，這支手機上目前的練習都不會保存。只是想重來，請按「重來一局」。";

/**
 * Non-blocking reminder shown above the desk while practising as a guest; one line on desktops. `restart` is the
 * desk's 重來一局 (asked first), shown beside 換人練習 while a round is open: on the 11/10 class learners used
 * 換人練習 to start over, which threw their practice away with the guest.
 */
export function GuestBanner({ compact = false, restart }: { compact?: boolean; restart?: ReactNode }) {
  const [switching, setSwitching] = useState(false);
  const [asking, setAsking] = useState(false);
  async function switchLearner() {
    setSwitching(true);
    try {
      await authClient.signOut();
    } finally {
      window.location.assign(PRACTICE_PATH);
    }
  }
  return (
    <div role="status" className="td-banner td-guest" data-compact={compact}>
      <p>{compact ? "目前是訪客，申請帳號才會保存練習" : "目前是訪客，練習不會保存；申請帳號後，下次登入就能接著練"}</p>
      {asking ? (
        <div role="alertdialog" aria-label="確定換人練習" className="td-abandon-confirm">
          <p>{SWITCH_CONFIRM_TEXT}</p>
          <div className="td-banner-actions">
            <button type="button" className="td-button" disabled={switching} onClick={() => void switchLearner()}>
              {switching ? "正在換人…" : "確定換人"}
            </button>
            <button type="button" className="td-button" disabled={switching} onClick={() => setAsking(false)}>
              取消
            </button>
          </div>
        </div>
      ) : (
        <div className="td-banner-actions">
          <a className="td-button" data-variant="primary" href={SIGN_UP}>
            <UserPlus aria-hidden />
            申請帳號
          </a>
          {restart}
          <button type="button" className="td-button" onClick={() => setAsking(true)}>
            換人練習
          </button>
        </div>
      )}
    </div>
  );
}

/** Large invitation after a guest finishes a round; "later" only hides it for this page. */
export function GuestSaveCard() {
  const [hidden, setHidden] = useState(false);
  if (hidden) return null;
  return (
    <section className="td-guest-save" aria-labelledby="guest-save-title">
      <h2 id="guest-save-title">申請帳號，保存這次的練習</h2>
      <p>現在申請帳號，這一輪的計畫、操作與復盤都會搬進你的帳號，下次登入就能接著練。</p>
      <div className="td-banner-actions">
        <a className="td-button" data-variant="primary" href={SIGN_UP}>
          申請帳號
        </a>
        <button type="button" className="td-button" onClick={() => setHidden(true)}>
          之後再說
        </button>
      </div>
    </section>
  );
}

const LINK_NOTICE_TEXT: Record<LinkNotice, string> = {
  skipped: "你的帳號在這一天已有練習，訪客那一輪沒有保存。",
  failed: "訪客的練習這次沒有搬進帳號，請告訴講師。",
};

export function LinkNoticeBanner({ notice, onDismiss }: { notice: LinkNotice; onDismiss: () => void }) {
  return (
    <div role="status" className="td-banner td-guest">
      <p>{LINK_NOTICE_TEXT[notice]}</p>
      <div className="td-banner-actions">
        <button type="button" className="td-button" onClick={onDismiss}>
          知道了
        </button>
      </div>
    </div>
  );
}
