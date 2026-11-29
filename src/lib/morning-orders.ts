// Order rules and reports next to the ticket: what counts as a large order (it needs a second look before it is
// sent), and the run's latest order events — sent, filled, cancelled or turned down, and sends that failed in
// this visit. Reports come from the run's own records; nothing here changes an order.
import type { MorningState } from "./morning.ts";
import { commission, formatPrice } from "./market/ticks.ts";
import {
  EXIT_NAME,
  EXIT_REPLACED_CANCEL,
  exitSellText,
  firingExits,
  firingExitText,
  SELL_ALL_CANCEL,
  waitingTriggers,
  type SellKind,
} from "./morning-exit.ts";
import { fillPriceText, lotProgress } from "./morning-ledger.ts";
import { sellKinds } from "./morning-notices.ts";
import { formatTime } from "./utils.ts";

/** A buy is large from this share of the available cash: it needs an explicit confirmation. */
export const LARGE_ORDER_CASH_SHARE = 0.5;

/** Buys only: selling reduces a position, so it is never held back. */
export function isLargeOrder(input: {
  side: "buy" | "sell";
  amount: number | null;
  availableCash: number;
}): boolean {
  const { side, amount, availableCash } = input;
  return (
    side === "buy" &&
    amount !== null &&
    Number.isFinite(amount) &&
    availableCash > 0 &&
    amount >= LARGE_ORDER_CASH_SHARE * availableCash
  );
}

/**
 * A buy the simulated cash cannot pay for, its fee included: the classroom's own check, so the ticket can say so
 * and never send it. Sells and unknown amounts are left to the classroom.
 */
export function exceedsCash(input: {
  side: "buy" | "sell";
  amount: number | null;
  availableCash: number;
}): boolean {
  const { side, amount, availableCash } = input;
  return side === "buy" && amount !== null && Number.isFinite(amount) && amount + commission(amount) > availableCash;
}

/**
 * What is still held where the replay stops, `at` 10:00 or the 10:30 end (2026-11-29, class 12/1: 13 runs on 11/24
 * ended at 10:00 still holding): the banner's title, 「10:00 還有 3 張台達電沒賣」 or 「10:00 還有 2 檔共 7 張沒賣」,
 * and 全部賣出's question, 「以 10:00 的價格賣出全部 7 張？」. null with nothing held.
 */
export function holdingsLeft(
  positions: readonly { code: string; shares: number }[],
  names: Readonly<Record<string, string>>,
  at: string,
): { title: string; confirm: string; lots: number } | null {
  const held = positions.filter((position) => position.shares > 0);
  if (!held.length) return null;
  const lots = held.reduce((sum, position) => sum + position.shares / 1000, 0);
  return {
    title:
      held.length === 1
        ? `${at} 還有 ${lots} 張${names[held[0].code] ?? held[0].code}沒賣`
        : `${at} 還有 ${held.length} 檔共 ${lots} 張沒賣`,
    confirm: `以 ${at} 的價格賣出全部 ${lots} 張？`,
    lots,
  };
}

/** A send that failed in this visit (the server refused it or the connection dropped). Kept on screen only. */
export type LocalOrderFailure = {
  id: string;
  cursor: number;
  code: string;
  side: "buy" | "sell";
  lots: number;
  limitPrice?: number;
  message: string;
  /** The send's result is unclear (no reply, or a reply that could not be read): the server may have the order. */
  unknown?: boolean;
  /** The send's requestId. The classroom stores an order under it, so a failure whose order it shows drops out. */
  requestId?: string;
};

/** How one send to the classroom ended, as far as 委託回報 is concerned. Each send gets its own. */
export type SendOutcome =
  | { kind: "sent" }
  /** Another operation was still running, so this one was not sent at all. */
  | { kind: "busy" }
  /** 409: the run moved on (another tab) or a server rule refused it; `reason` is the server's text, if any. */
  | { kind: "conflict"; reason: string }
  | { kind: "error"; message: string }
  /** No reply in time, the connection dropped, or a 2xx reply could not be read: the server may have the order. */
  | { kind: "unknown"; message: string }
  /** A sign-in or entry-code problem: the access card explains it. */
  | { kind: "access" }
  /** A newer request replaced this one: the server may have the order, and the reload shows it. */
  | { kind: "stale" };

/** The 送出失敗 text for an order that did not go through, or "" when 委託回報 should stay quiet. */
export function sendFailureMessage(outcome: SendOutcome): string {
  switch (outcome.kind) {
    case "busy":
      return "另一個操作還在處理，這筆委託沒有送出。";
    case "conflict":
      return outcome.reason || "進度已更新，這次操作沒有送出。";
    case "error":
    case "unknown":
      return outcome.message;
    default:
      return "";
  }
}

/** What a failed send learned before it threw, for classifySendFailure. */
export type SendFailureFacts = {
  /** The 20 s deadline aborted it. */
  timedOut: boolean;
  /** fetch threw a TypeError: the connection dropped or never opened. */
  networkError: boolean;
  /** The status of the action's own reply, once one arrived. */
  status?: number;
  /** The reason of a 409 whose reload then failed. */
  conflictReason?: string;
  message: string;
};

/**
 * How a send that threw ended:
 * - a 409 keeps the server's reason, even when the reload after it failed;
 * - a 2xx reply that could not be read, or no reply at all (timeout, dropped connection), is unknown: the
 *   classroom may have the order;
 * - any other reply is a refusal (error), even when reading its body then timed out or dropped.
 */
export function classifySendFailure(facts: SendFailureFacts): SendOutcome {
  if (facts.conflictReason !== undefined) return { kind: "conflict", reason: facts.conflictReason };
  const { message } = facts;
  if (facts.status !== undefined)
    return facts.status >= 200 && facts.status < 300 ? { kind: "unknown", message } : { kind: "error", message };
  return facts.timedOut || facts.networkError ? { kind: "unknown", message } : { kind: "error", message };
}

/**
 * The banner and 委託回報 text for a send that threw. A refusal whose reason could not be read (its body timed out
 * or dropped) says so; a 409's reload that failed is described like any other failed request.
 */
export function sendFailureText(
  facts: Omit<SendFailureFacts, "message"> & { errorMessage?: string },
): string {
  const refused =
    facts.conflictReason === undefined && facts.status !== undefined && (facts.status < 200 || facts.status >= 300);
  if (refused && (facts.timedOut || facts.networkError)) return "教室拒絕了這次操作，但沒有讀到原因。請重新載入進度核對。";
  if (facts.timedOut) return "教室回應超過 20 秒，已停止等待。請核對進度，或重試同一筆操作。";
  if (facts.networkError) return "暫時連不上教室，請重試同一筆操作或重新載入進度。";
  return facts.errorMessage || "暫時連不上教室，請重試。";
}

export type OrderReport = {
  key: string;
  /** HH:MM, or null when the run did not record when it happened (a cancel or a turned-down order). */
  time: string | null;
  /** armed: a holding's 觸價單 waiting for its price, or a fired one's sell waiting for its lots. */
  tone: "armed" | "sent" | "filled" | "closed" | "failed" | "unknown";
  text: string;
};

const clock = (seconds: number) => formatTime(seconds).slice(0, 5);
const LEARNER_CANCEL = "由學員取消";
const LEARNER_ENDINGS = new Set([LEARNER_CANCEL, SELL_ALL_CANCEL, EXIT_REPLACED_CANCEL]);

/**
 * The fired 觸價單 sells still waiting for their lots and the holdings' waiting 觸價單 first (2026-11-06: so the
 * 自動出場 a buy set is seen as two orders), then the run's order events and this visit's failed sends, newest first,
 * at most `limit` of them.
 */
export function orderReports(
  state: MorningState | null,
  names: Record<string, string>,
  failures: readonly LocalOrderFailure[],
  limit = 5,
): OrderReport[] {
  const what = (side: "buy" | "sell", code: string, lots: number) =>
    `${side === "buy" ? "買進" : "賣出"} ${names[code] ?? code} ${lots} 張`;
  const how = (limitPrice: number | undefined) =>
    limitPrice === undefined ? "市價" : `限價 ${formatPrice(limitPrice)}`;
  // Server events in the order they happened: each order's send, then its result. Only one order waits at a time.
  const events: { cursor: number; report: OrderReport }[] = [];
  const kinds = state ? sellKinds(state) : new Map<string, SellKind>();
  for (const order of state?.orders ?? []) {
    const lots = order.shares / 1000;
    // The classroom's 自動出場 sell is the 觸價單 that fired: it names itself in each of its lines, never as 停利 when
    // it lost money (2026-11-29).
    const trigger = order.auto ? (kinds.get(order.id) === "trigger" ? "觸價單" : `${EXIT_NAME[order.auto]}觸價單`) : "";
    // 全部賣出 at the 10:00 stop or the 10:30 end (2026-11-29): one sale per stock, at the price on screen then.
    const label = order.sellAll ? "全部賣出" : trigger;
    const subject = `${label ? `${label} · ` : ""}${what(order.side, order.code, lots)}`;
    events.push({
      cursor: order.submittedCursor,
      report: {
        key: `${order.id}:sent`,
        time: clock(order.submittedCursor * 60),
        tone: "sent",
        text: order.sellAll
          ? `${subject} · 以 ${clock(order.submittedCursor * 60)} 的價格`
          : order.auto
          ? `${trigger}觸發 · 成交價到 ${formatPrice(order.triggerPrice ?? 0)} · ${exitSellText(order.auto, order.limitPrice)} ${names[order.code] ?? order.code} ${lots} 張`
          : `委託成功 · ${order.entryMode === "lightning" ? "閃電 · " : ""}${subject} ${how(order.limitPrice)}${
              order.limitPrice === undefined ? "（量夠才成交，用平均價）" : ""
            }`,
      },
    });
    if (order.status === "filled") {
      const fill = state?.fills.find((item) => item.id === order.id);
      const t = fill?.t ?? order.submittedCursor * 60;
      events.push({
        cursor: t / 60,
        report: {
          key: `${order.id}:filled`,
          time: clock(t),
          tone: "filled",
          text: `成交 · ${subject} @ ${fillPriceText(fill?.price ?? order.price ?? 0)}`,
        },
      });
    } else if (order.status === "cancelled" || order.status === "rejected") {
      // Withdrawn by the learner: by hand, by 全部賣出, or a 停利 limit replaced by their own sell (2026-11-29).
      const ended =
        order.status === "cancelled" && LEARNER_ENDINGS.has(order.reason ?? "") ? "已撤回" : "未成交";
      events.push({
        cursor: order.submittedCursor,
        report: {
          key: `${order.id}:${order.status}`,
          time: null,
          tone: "closed",
          text: `${ended} · ${subject} ${how(order.limitPrice)}${order.reason ? ` · ${order.reason}` : ""}`,
        },
      });
    }
  }
  // A failed or unclear send whose order the classroom has (e.g. its reply was lost) was not a failure.
  const stored = new Set((state?.orders ?? []).map((order) => order.id));
  const failed = failures
    .filter((failure) => failure.requestId === undefined || !stored.has(failure.requestId))
    .map((failure) => ({
      cursor: failure.cursor,
      report: {
        key: `failed:${failure.id}`,
        time: clock(failure.cursor * 60),
        tone: failure.unknown ? ("unknown" as const) : ("failed" as const),
        text: `${failure.unknown ? "回覆不明" : "送出失敗"} · ${what(failure.side, failure.code, failure.lots)}${
          failure.limitPrice === undefined ? "" : ` 限價 ${formatPrice(failure.limitPrice)}`
        } · ${failure.message}`,
      },
    }));
  // A failed send goes after the run's events of the same or an earlier minute.
  const merged: OrderReport[] = [];
  let next = 0;
  for (const event of events) {
    while (next < failed.length && failed[next].cursor < event.cursor) merged.push(failed[next++].report);
    merged.push(event.report);
  }
  while (next < failed.length) merged.push(failed[next++].report);
  // A fired 觸價單 whose sell waits for its lots is listed once, as that sell, not as two 觸價單 still waiting; a run
  // that is over has none waiting (2026-11-29).
  const firing: OrderReport[] = state?.completed
    ? []
    : firingExits(state?.orders ?? []).map((order) => ({
        key: `firing:${order.id}`,
        time: clock(order.submittedCursor * 60),
        tone: "armed",
        text: `${firingExitText(order)} ${names[order.code] ?? order.code} ${order.shares / 1000} 張 · 等成交量（${lotProgress(order)}）`,
      }));
  const armed: OrderReport[] = (state ? waitingTriggers(state) : []).map((trigger) => ({
    key: `trigger:${trigger.code}:${trigger.kind}`,
    time: clock(Math.floor(trigger.fromMs / 1000)),
    tone: "armed",
    text: `${trigger.name} · 成交價 ${trigger.kind === "takeProfit" ? "≥" : "≤"} ${formatPrice(trigger.price)}${trigger.note}${exitSellText(
      trigger.kind,
      trigger.price,
    )} ${names[trigger.code] ?? trigger.code} ${trigger.shares / 1000} 張 · 等待觸發`,
  }));
  return [...firing, ...armed, ...merged.reverse().slice(0, limit)];
}
