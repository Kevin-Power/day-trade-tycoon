// The phone's trade bar on 行情 (2026-11-04, the owner: 「江波圖、買進按鈕、買完馬上看到庫存，通通在一個手機畫面搞定」):
// what its 買進 and 賣出 say and whether they can be pressed, or the learner's waiting order in their place. The same
// rules as the ticket: one waiting order a run, no order of a stock while its 自動出場 sell waits, no buy the cash
// cannot pay for, a second look at a buy of half the cash or more. Pure; nothing here sends an order.
import type { MorningExitPlan, MorningState } from "./morning.ts";
import { formatPrice } from "./market/ticks.ts";
import { EXIT_NAME, exitMoney, exitMoneyParts, replaceableExit } from "./morning-exit.ts";
import { lotProgress } from "./morning-ledger.ts";
import { MAX_LOTS } from "./morning-lots.ts";
import { exceedsCash, isLargeOrder } from "./morning-orders.ts";

export type PhoneTradeInput = {
  session: Pick<MorningState, "cursor" | "completed" | "cash" | "orders" | "positions">;
  /** The stock on screen. */
  code: string;
  names: Readonly<Record<string, string>>;
  /** Lots a 買進 buys (賣出 sells the whole holding). */
  lots: number;
  /** The last trade shown, for the amount a market buy would cost; null before the stock's first trade. */
  reference: number | null;
  /**
   * The last trade of the newest minute the classroom revealed, which it prices a market buy at; mid-replay it is
   * ahead of the trade shown. The checks take the higher of the two, so a buy the classroom would refuse cannot be
   * pressed.
   */
  serverReference: number | null;
  atEnd: boolean;
  /**
   * The replay stopped at 10:00 and was not extended: no order can fill until the learner chooses 延伸觀察 (2026-11-15,
   * the 11/10 class's waiting buys were mostly sent there and never filled).
   */
  checkpoint?: boolean;
  /** The replay is playing; a waiting order fills only as minutes go on, so a paused desk says to press 播放. */
  playing?: boolean;
  /** A request is out, or an error or notice waits above the desk. */
  busy: boolean;
  /** Which button's order is being sent. */
  sending: "buy" | "sell" | null;
  /** Which button's last send the classroom did not take (refused, or the connection dropped). */
  missed: "buy" | "sell" | null;
  /** 買進 was tapped once for a large buy of these lots of this stock; the next tap sends it. */
  armed: boolean;
  /** The run's 自動出場 (none: turned off) and the stock's previous close, for the money at 停損／停利 (2026-11-29). */
  exit?: MorningExitPlan;
  previousClose?: number;
};

/** A tap this soon after the bar changed under the finger (a large buy armed, the waiting order gone) is ignored. */
export const TAP_GUARD_MS = 600;

/** Whether a tap at `now` counts, the bar having changed at `changedAt` (null: not lately). */
export function tapAllowed(changedAt: number | null, now: number): boolean {
  return changedAt === null || now - changedAt >= TAP_GUARD_MS;
}

export type PhoneTradeButton = { enabled: boolean; label: string; sub: string };
export type PhoneTradeView =
  | {
      kind: "waiting";
      orderId: string;
      text: string;
      progress: string;
      /** What it takes for the order to fill, when the replay is not going on (shown in the progress's place). */
      hint?: string;
    }
  | {
      kind: "ready";
      /** `arm`: the tap only asks for a second one (a large buy). */
      buy: PhoneTradeButton & { tap: "send" | "arm" };
      /** `lots`: what a 賣出 sells, the whole holding up to the 400 lots one order may have. */
      sell: PhoneTradeButton & { lots: number };
      /**
       * About what the buy makes or loses at its 停損 and 停利, said before it is sent (2026-11-29, class 12/1: the
       * worst 11/24 run lost 125,315 buying a pricey stock one lot at a time): 「停損 10 檔 ≈ -25,000」,
       * 「停利 ≈ +8,400」. Absent without a price or with 自動出場 off.
       */
      risk?: { stopLoss: string | null; takeProfit: string | null };
      /** In the line's place while a 停利 limit waits for lots: what 賣出 does to it (2026-11-29). */
      note?: string;
    }
  /**
   * The 10:00 stop with something held (2026-11-29): no order can be sent here, so instead of two buttons that say
   * 「10:00 暫停」 the row points at the banner's 全部賣出 above.
   */
  | { kind: "stopped"; text: string; hint: string };

/** The 10:00 stop's words on the trade bar with something held: the banner above has 全部賣出 (2026-11-29). */
export const STOP_SELL_HINT = "10:00 已停：可按上方「全部賣出」";

export function phoneTrade(input: PhoneTradeInput): PhoneTradeView {
  const { session, code, names, lots, reference, serverReference, atEnd, busy, sending, missed, armed } = input;
  const checkpoint = Boolean(input.checkpoint) && !atEnd && !session.completed;
  const holdsAny = session.positions.some((position) => position.shares > 0);
  const waiting = session.orders.find((order) => order.status === "pending" && !order.auto);
  if (waiting) {
    const hint = checkpoint
      ? holdsAny
        ? STOP_SELL_HINT
        : "10:00 已停，延伸觀察才會再成交"
      : input.playing === false && !atEnd && !session.completed
        ? `按「播放」，下一分鐘有成交才會${waiting.side === "buy" ? "買到" : "賣出"}`
        : undefined;
    return {
      kind: "waiting",
      orderId: waiting.id,
      text: `委託中 · ${waiting.side === "buy" ? "買進" : "賣出"} ${names[waiting.code] ?? waiting.code} ${waiting.shares / 1000} 張 ${
        waiting.limitPrice === undefined ? "市價" : `限價 ${formatPrice(waiting.limitPrice)}`
      }`,
      progress: lotProgress(waiting),
      ...(hint ? { hint } : {}),
    };
  }
  if (checkpoint && holdsAny) return { kind: "stopped", text: STOP_SELL_HINT, hint: "要再下單，先按「延伸觀察至 10:30」" };
  const holdingLots = (session.positions.find((position) => position.code === code)?.shares ?? 0) / 1000;
  const exiting = session.orders.find((order) => order.status === "pending" && order.auto && order.code === code);
  // A 停利 limit waiting for lots: 賣出 replaces it with the learner's own market sell (2026-11-29); 買進 waits.
  const replaceable = exiting !== undefined && replaceableExit(exiting);
  const closed = atEnd || session.completed;
  const open = !closed && !checkpoint && session.cursor >= 1;
  const price =
    reference === null ? serverReference : serverReference === null ? reference : Math.max(reference, serverReference);
  const amount = price === null ? null : price * lots * 1000;
  const sellLots = Math.min(holdingLots, MAX_LOTS);
  const short = exceedsCash({ side: "buy", amount, availableCash: session.cash });
  const large = isLargeOrder({ side: "buy", amount, availableCash: session.cash });
  const shut = closed ? "已收盤" : checkpoint ? "10:00 暫停" : !open ? "第一分鐘後" : null;

  const buy: PhoneTradeButton & { tap: "send" | "arm" } = {
    enabled: open && !busy && !exiting && !short,
    label: large && armed && !short ? "確認買進" : "買進",
    sub:
      shut ??
      (sending === "buy"
        ? "送出中…"
        : exiting
          ? replaceable
            ? "停利等成交"
            : "觸價賣出中"
          : short
            ? "資金不足"
            : large && armed && amount !== null
              ? `大額 ${Math.round((amount / session.cash) * 100)}%`
              : missed === "buy"
                ? "未送出"
                : "市價"),
    tap: large && !short && !armed ? "arm" : "send",
  };
  const sell: PhoneTradeButton & { lots: number } = {
    enabled: open && !busy && (!exiting || replaceable) && holdingLots > 0,
    label: "賣出",
    sub:
      shut ??
      (sending === "sell"
        ? "送出中…"
        : replaceable
          ? missed === "sell"
            ? "未送出"
            : "取代停利"
          : exiting?.auto
          ? `${EXIT_NAME[exiting.auto]}觸發中`
          : holdingLots === 0
            ? "沒有庫存"
            : missed === "sell"
              ? "未送出"
              : holdingLots > MAX_LOTS
                ? `${MAX_LOTS} 張（共 ${holdingLots}）`
                : `全部 ${holdingLots} 張`),
    lots: sellLots,
  };
  // A waiting 停利 limit is said over the buttons instead, with what 賣出 does to it.
  if (open && replaceable && exiting?.limitPrice !== undefined)
    return { kind: "ready", buy, sell, note: `停利單限價 ${formatPrice(exiting.limitPrice)} 等成交，按「賣出」改市價賣` };
  // While the bar can buy: what that buy would make or lose at its 停損 and 停利, at the price the amount uses.
  const money =
    open && !exiting && input.previousClose !== undefined
      ? exitMoney({ price, lots, previousClose: input.previousClose, exit: input.exit })
      : null;
  const risk = exitMoneyParts(money);
  return { kind: "ready", buy, sell, ...(risk.stopLoss || risk.takeProfit ? { risk } : {}) };
}
