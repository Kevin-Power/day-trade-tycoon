import { useId, useMemo, useState } from "react";
import type { LessonPicker as DayPicker, PickerSymbol } from "@/lib/lessons/types";
import {
  DISPOSITION_TEXT,
  FULL_LIST_TEXT,
  MAX_RUN_CODES,
  SEARCH_SHOWN,
  addCode,
  formatPreviousValue,
  removeCode,
  searchSymbols,
} from "@/lib/lesson-choice";
import { classLessonLine } from "@/lib/lessons/class-lesson";
import { formatPrice } from "@/lib/market/ticks";
import { cn } from "@/lib/utils";
import { CARD, INPUT } from "@/components/morning-styles";

/**
 * Before a run (③ §7, list design D–F): the day, then its stocks. The day's default list comes in chosen, under the
 * server's wording for it; stocks can be removed (one always stays) or found by code or name among the day's stocks
 * and added, up to 80. Only what is known before 09:00 is shown: code, name, reference price, the previous day's
 * turnover and the 處置 mark. Phones and large text fold it all into one row inside the plan's card (the day, and
 * the stocks behind one button that opens the wording and the list), so the start button stays on the plan's first
 * screen: one tap from the lobby to 09:00.
 */
export function LessonPicker({
  picker,
  dates,
  codes,
  busy,
  folded,
  onDate,
  onCodes,
  onSwap,
}: {
  picker: DayPicker;
  /** The open days as the menu shows them, newest first. */
  dates: { lessonId: string; label: string }[];
  /** The stocks chosen for the run, by code. */
  codes: string[];
  busy: boolean;
  folded: boolean;
  onDate: (lessonId: string) => void;
  onCodes: (codes: string[]) => void;
  /** Swap the shown list and the other one (the 真波股研 list and the day's usual default). */
  onSwap: () => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const bySymbol = useMemo(() => new Map(picker.symbols.map((symbol) => [symbol.code, symbol])), [picker.symbols]);
  const chosen = codes.flatMap((code) => {
    const symbol = bySymbol.get(code);
    return symbol ? [symbol] : [];
  });
  const dateMenu = (
    <select
      aria-label="練習日期"
      className="td-picker-date"
      value={picker.lessonId}
      disabled={busy}
      onChange={(event) => onDate(event.target.value)}
    >
      {dates.map((date) => (
        <option key={date.lessonId} value={date.lessonId}>
          {date.label}
        </option>
      ))}
    </select>
  );
  const note = (
    <div className="td-picker-note">
      <p className="td-picker-note-title">{picker.note.title}</p>
      {picker.note.detail && <p className="td-picker-note-detail">{picker.note.detail}</p>}
      {picker.truewaveLine && <p className="td-picker-truewave-line">{picker.truewaveLine}</p>}
    </div>
  );
  // 2026-12-06 (真波股研): folded, the reason the member's list is not used stays in view in one short line (B2); the
  // full line is in the note behind 看／改.
  const truewaveShort = picker.truewaveShort ? <p className="td-picker-truewave-short">{picker.truewaveShort}</p> : null;
  const swap = picker.alternative ? (
    <button type="button" className="td-button td-picker-swap" disabled={busy} onClick={onSwap}>
      {picker.alternative.kind === "standard" ? "改用平常預設" : "改用我的真波清單"}
    </button>
  ) : null;
  // 2026-11-29 (class 12/1): the teacher's day and 主角股, said in one line that stays in view, folded or not.
  const teacherFocus = picker.focus?.by === "teacher" ? picker.focus.code : null;
  const classLine = teacherFocus ? (
    <p className="td-picker-class">
      {classLessonLine(picker.date, bySymbol.get(teacherFocus)?.name ?? teacherFocus)}
    </p>
  ) : null;
  const editor = (
    <StockEditor
      picker={picker}
      chosen={chosen}
      codes={codes}
      busy={busy}
      onCodes={onCodes}
    />
  );
  return (
    <section
      className={cn(!folded && CARD, "td-picker")}
      aria-labelledby={`${id}-title`}
      data-folded={folded}
    >
      {/* Folded on phones and large text, where the day and the count already say it. */}
      <h2 id={`${id}-title`} className={folded ? "sr-only" : "td-picker-title"}>
        選日期與股票
      </h2>
      {folded ? (
        <>
          <div className="td-picker-bar">
            {dateMenu}
            <button
              type="button"
              className="td-button td-picker-toggle"
              aria-expanded={open}
              aria-controls={`${id}-stocks`}
              onClick={() => setOpen((value) => !value)}
            >
              <span>
                股票 {codes.length} 檔{picker.listKind === "truewave" ? "・真波" : ""}
              </span>{" "}
              <span>· {open ? "收起" : "看／改"}</span>
            </button>
          </div>
          {classLine}
          {!open && truewaveShort}
          {/* The swap waits behind 看／改 (the row already says 「・真波」), so small phones keep the start button on
              the plan's first screen (B1). */}
          <div id={`${id}-stocks`} className="td-picker-more" hidden={!open}>
            {open && (
              <>
                {note}
                {swap}
                {editor}
              </>
            )}
          </div>
        </>
      ) : (
        <>
          <label className="td-picker-field">
            <span>練習日期</span>
            {dateMenu}
          </label>
          {classLine}
          <div className="td-picker-head">
            <h3>股票 {codes.length} 檔</h3>
            {note}
          </div>
          {swap}
          {editor}
        </>
      )}
    </section>
  );
}

function StockEditor({
  picker,
  chosen,
  codes,
  busy,
  onCodes,
}: {
  picker: DayPicker;
  chosen: PickerSymbol[];
  codes: string[];
  busy: boolean;
  onCodes: (codes: string[]) => void;
}) {
  const id = useId();
  const [query, setQuery] = useState("");
  const full = codes.length >= MAX_RUN_CODES;
  const found = useMemo(() => searchSymbols(picker.symbols, query), [picker.symbols, query]);
  const taken = new Set(codes);
  return (
    <div className="td-picker-editor">
      <ul className="td-picker-list" aria-label="已選的股票">
        {chosen.map((symbol) => (
          <li key={symbol.code} className="td-picker-row" data-code={symbol.code}>
            <StockFacts symbol={symbol} />
            <button
              type="button"
              className="td-button td-picker-remove"
              disabled={busy || codes.length <= 1}
              aria-label={`移除 ${symbol.code} ${symbol.name}`}
              onClick={() => onCodes(removeCode(codes, symbol.code))}
            >
              移除
            </button>
          </li>
        ))}
      </ul>
      <p className="td-picker-count" aria-live="polite">
        已選 {codes.length} 檔
      </p>
      {full && (
        <p role="status" className="td-picker-full">
          {FULL_LIST_TEXT}
        </p>
      )}
      <label className="td-picker-field td-picker-search">
        <span>加入股票</span>
        <input
          type="search"
          className={INPUT}
          value={query}
          placeholder="搜尋代號或名稱"
          autoComplete="off"
          enterKeyHint="search"
          aria-controls={`${id}-found`}
          disabled={busy}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      {query.trim() && (
        <div id={`${id}-found`}>
          {found.total === 0 ? (
            <p className="td-picker-empty">找不到符合的股票</p>
          ) : (
            <>
              <ul className="td-picker-list td-picker-found" aria-label="搜尋結果">
                {found.shown.map((symbol) => {
                  const added = taken.has(symbol.code);
                  return (
                    <li key={symbol.code} className="td-picker-row" data-code={symbol.code}>
                      <StockFacts symbol={symbol} />
                      <button
                        type="button"
                        className="td-button td-picker-add"
                        disabled={busy || added || full}
                        aria-label={`${added ? "已加入" : "加入"} ${symbol.code} ${symbol.name}`}
                        onClick={() => onCodes(addCode(codes, symbol.code))}
                      >
                        {added ? "已加入" : "加入"}
                      </button>
                    </li>
                  );
                })}
              </ul>
              {found.total > found.shown.length && (
                <p className="td-picker-empty">
                  共 {found.total} 檔符合，只列出前 {SEARCH_SHOWN} 檔；輸入更多字可以縮小範圍。
                </p>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** One stock as the picker shows it: only what was known before 09:00 that day. */
function StockFacts({ symbol }: { symbol: PickerSymbol }) {
  return (
    <>
      <span className="td-picker-id">
        <b>{symbol.code}</b>
        <span>{symbol.name}</span>
        {symbol.disposition && <em className="td-picker-flag">{DISPOSITION_TEXT}</em>}
      </span>
      <span className="td-picker-facts">
        <span>
          參考價 <b>{formatPrice(symbol.referencePrice)}</b>
        </span>
        <span>
          前一交易日成交值 <b>{formatPreviousValue(symbol.previousValue)}</b>
        </span>
      </span>
    </>
  );
}
