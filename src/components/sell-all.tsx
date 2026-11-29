import { useEffect, useId, useRef, useState } from "react";

/**
 * 全部賣出 where the replay stops, at 10:00 or the 10:30 end (2026-11-29, class 12/1: on 11/24, 13 runs ended still
 * holding at 10:00 with no way to sell there). One question first, which says the price it sells at
 * (「以 10:00 的價格賣出全部 7 張？」); 取消 has the focus, so a stray Enter sells nothing. Styled like 重來一局's question.
 */
export function SellAllButton({
  question,
  busy,
  disabled = false,
  onConfirm,
}: {
  question: string;
  busy: boolean;
  /** The last minute is still playing: the price it would sell at is not on screen yet. */
  disabled?: boolean;
  onConfirm: () => void;
}) {
  const id = useId();
  const [asking, setAsking] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const asked = useRef(false);
  useEffect(() => {
    if (asking) {
      box.current?.scrollIntoView({ block: "nearest" });
      cancel.current?.focus({ preventScroll: true });
    } else if (asked.current) opener.current?.focus();
    asked.current = asking;
  }, [asking]);
  if (!asking)
    return (
      <button
        ref={opener}
        type="button"
        className="td-button"
        data-variant="primary"
        disabled={busy || disabled}
        onClick={() => setAsking(true)}
      >
        全部賣出
      </button>
    );
  return (
    <div
      ref={box}
      role="alertdialog"
      aria-labelledby={`${id}-ask`}
      className="td-abandon-confirm"
      onKeyDown={(event) => {
        if (event.key === "Escape") setAsking(false);
      }}
    >
      <p id={`${id}-ask`}>{question}</p>
      <div className="td-banner-actions">
        <button
          type="button"
          className="td-button"
          data-variant="primary"
          disabled={busy || disabled}
          onClick={() => {
            asked.current = false;
            setAsking(false);
            onConfirm();
          }}
        >
          確定賣出
        </button>
        <button ref={cancel} type="button" className="td-button" onClick={() => setAsking(false)}>
          取消
        </button>
      </div>
    </div>
  );
}
