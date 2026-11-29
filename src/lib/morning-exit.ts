// 自動出場 (2026-11-02, 石大哥 via the owner): the plan sets 停利 and 停損 before the run starts; once a buy fills,
// the classroom sells the whole holding when a real trade reaches either price: 停損 at market, 停利 as a limit at the
// 停利 price (2026-11-29, class 12/1: a market 停利 of several lots filled under 最低獲利檔 and lost money). Pure: no
// I/O, no clock.
import type { MorningExitPlan, MorningFill, MorningOrder, MorningPositionExit } from "./morning.ts";
import { commission, DAYTRADE_TAX, formatPrice, LOT_SHARES, limitDown, limitUp, roundToTick, stepTick } from "./market/ticks.ts";
import { fillPriceText } from "./morning-ledger.ts";

/**
 * 停利 and 停損 in ticks (2026-11-09, the owner: 「停利上是可用"標準tick(保證可cover手續、證交稅)+幾個tick(行情好，使用者可多加
 * 幾個tick)，停損也用tick來計算只是ticks旁邊備注幾%」): 停利 is 最低獲利檔 (2026-11-08, 石大哥: 「請改最低的tick(可cover手續費和
 * 證交稅)」, coverPrice) moved up `takeProfitTicks`; 停損 is `stopLossTicks` under the cost. A tick's size depends on the
 * price band, so one percentage is a different number of ticks on every stock.
 */
export const TAKE_PROFIT_TICK_CHOICES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;
export const STOP_LOSS_TICK_CHOICES = [3, 4, 5, 6, 8, 10, 12, 15, 20] as const;
/** On by default: 停利 最低獲利檔, 停損 10 檔 (the owner, 2026-11-09: 「好，停損預設 10 檔」; −2% the day before). */
export const DEFAULT_EXIT: MorningExitPlan = { takeProfitTicks: 0, stopLossTicks: 10 };
export type ExitKind = "takeProfit" | "stopLoss";
export const EXIT_NAME = { takeProfit: "停利", stopLoss: "停損" } as const satisfies Record<ExitKind, string>;
/** A learner's waiting order of a stock gives way when the stock's exit fires. */
export const EXIT_CANCEL = "自動出場時取消這檔的委託";
/** A 停利 limit still waiting for its lots gives way to the 停損's market sell when a trade reaches the 停損. */
export const STOP_SWITCH_CANCEL = "觸到停損，改市價賣出";
/** A waiting 停利 limit gives way to the learner's own sell of the stock (2026-11-29). */
export const EXIT_REPLACED_CANCEL = "改用自己的賣單";

/**
 * A fired 觸價單's sell that the learner's own sell may replace (2026-11-29): a 停利 limit, which can wait long for
 * lots at its price. A 停損's market sell fills on the next trades, and so did a 停利 saved before limits; neither is.
 */
export function replaceableExit(order: Pick<MorningOrder, "auto" | "limitPrice">): boolean {
  return order.auto === "takeProfit" && order.limitPrice !== undefined;
}

/** How each 觸價單 sells once it fires: 停利 at its own price (never lower), 停損 at market. */
export const EXIT_SELL = { takeProfit: "限價", stopLoss: "市價" } as const satisfies Record<ExitKind, string>;

/** The run's waiting orders are cancelled when the learner sells everything at the 10:00 stop or the 10:30 end. */
export const SELL_ALL_CANCEL = "全部賣出時取消尚未成交委託";

/**
 * How the desk names a sell the classroom made, by what it was (2026-11-29): the 觸價單 that sent it, or 「觸價」 for a
 * 停利 that lost money all the same (a safety net: since 停利 sells at its own price it should not happen), so a loss
 * is never called 停利; or one stock's sale of the learner's 全部賣出. The learner's other sells have none.
 */
export type SellKind = ExitKind | "trigger" | "sellAll";
/** The fill notice's label. */
export const SELL_NOTICE = {
  takeProfit: "停利出場",
  stopLoss: "停損出場",
  trigger: "觸價出場",
  sellAll: "全部賣出",
} as const satisfies Record<SellKind, string>;
/** How 快訊 and the read-aloud begin. */
export const SELL_ALERT = {
  takeProfit: "自動停利成交",
  stopLoss: "自動停損成交",
  trigger: "觸價出場成交",
  sellAll: "全部賣出成交",
} as const satisfies Record<SellKind, string>;
/** A sell's kind from its order and its result (fees and tax included); null: the learner's own sell. */
export function sellKindOf(
  order: Pick<MorningOrder, "auto" | "sellAll"> | undefined,
  result: number | undefined,
): SellKind | null {
  if (order?.sellAll) return "sellAll";
  const auto = order?.auto;
  if (!auto) return null;
  return auto === "takeProfit" && result !== undefined && Math.round(result) < 0 ? "trigger" : auto;
}

/** What a fired 觸價單 sells at: 「限價 1115 賣出」 (停利, at its price) or 「市價賣出」 (停損). */
export function exitSellText(kind: ExitKind, price: number | null | undefined): string {
  return kind === "takeProfit" && price != null ? `限價 ${formatPrice(price)} 賣出` : "市價賣出";
}

/**
 * The plan's exit as the ticks it takes: a plan saved with the percentages before 2026-11-09 (or anything off the
 * choices) counts as the default.
 */
export function exitPlanOf(exit: MorningExitPlan): MorningExitPlan {
  const { takeProfitTicks, stopLossTicks } = exit ?? {};
  return (TAKE_PROFIT_TICK_CHOICES as readonly unknown[]).includes(takeProfitTicks) &&
    (STOP_LOSS_TICK_CHOICES as readonly unknown[]).includes(stopLossTicks)
    ? { takeProfitTicks, stopLossTicks }
    : { ...DEFAULT_EXIT };
}

/** 「最低獲利檔」 or 「最低獲利檔 +2 檔」 */
export function takeProfitText(ticks: number): string {
  return ticks === 0 ? "最低獲利檔" : `最低獲利檔 +${ticks} 檔`;
}

/** 「停利 最低獲利檔／停損 -10 檔」, 「停利 最低獲利檔 +2 檔／停損 -6 檔」 */
export function exitPlanText(exit: MorningExitPlan): string {
  const plan = exitPlanOf(exit);
  return `停利 ${takeProfitText(plan.takeProfitTicks)}／停損 -${plan.stopLossTicks} 檔`;
}

/**
 * 最低獲利檔: the first price on the tick grid, from the average up, at which selling all `shares` (its fee and the
 * day-trade tax as the engine charges them) brings back more than the shares cost plus `buyFees`, the fees their
 * buys paid. Gains are strict, so it is never a break-even sale.
 */
export function coverPrice(averageCost: number, shares: number, buyFees: number): number {
  const paid = averageCost * shares + buyFees;
  let price = roundToTick(averageCost);
  if (price < averageCost - 1e-9) price = stepTick(price, 1);
  for (let step = 0; step < 1000; step++) {
    const notional = Math.round(price * shares * 100) / 100;
    if (notional - commission(notional) - Math.round(notional * DAYTRADE_TAX) - paid > 1e-6) return price;
    price = stepTick(price, 1);
  }
  return price;
}

/**
 * The buy fees a stock's current holding carries: its buys' since it was last flat, each sale taking its share of
 * them along with its shares. In fill order, as the engine records them.
 */
export function holdingBuyFees(fills: readonly MorningFill[], code: string): number {
  let shares = 0;
  let fees = 0;
  for (const fill of fills) {
    if (fill.code !== code) continue;
    if (fill.side === "buy") {
      shares += fill.shares;
      fees += fill.fee;
    } else if (shares > 0) {
      const left = Math.max(0, shares - fill.shares);
      fees = left === 0 ? 0 : (fees * left) / shares;
      shares = left;
    }
  }
  return Math.round(fees * 100) / 100;
}

/** A level drawn across a stock's chart: dashed in its tone, or solid. */
export type ChartLevel = { price: number; label: string; tone?: "up" | "down" | "accent"; solid?: boolean; priceText?: string };

/**
 * A held stock's levels on its chart (2026-11-04, the owner: 「買的庫存點位也要在江波圖上顯示」): 成本, the average
 * cost, as a solid accent line with its price as 庫存 says it (1462.50, not the tick-rounded 1463), then the 自動出場
 * 停利 (up colour) and 停損 (down colour) as dashed ones.
 */
export function holdingLevels(position: { averageCost: number; exit?: MorningPositionExit } | undefined): ChartLevel[] {
  if (!position) return [];
  const exit = position.exit;
  return [
    { price: position.averageCost, label: "成本", tone: "accent", solid: true, priceText: fillPriceText(position.averageCost) },
    ...(exit?.takeProfit == null ? [] : [{ price: exit.takeProfit, label: "停利觸價", tone: "up" as const }]),
    ...(exit?.stopLoss == null ? [] : [{ price: exit.stopLoss, label: "停損觸價", tone: "down" as const }]),
  ];
}

/**
 * How many ticks `price` is from `averageCost` (2026-11-08, 石大哥 counts exits in ticks: 「台泥 28.05 進，27.75 停損出，
 * 這樣是6個ticks」): steps on the tick grid, across price bands, from `price` toward the cost until it is reached or
 * passed, so an average off the grid counts the ticks to pass it.
 */
export function exitTicks(averageCost: number, price: number): number {
  const way = price > averageCost ? -1 : 1;
  let at = price;
  let ticks = 0;
  while (ticks < 10_000 && (way < 0 ? at > averageCost + 1e-9 : at < averageCost - 1e-9)) {
    at = stepTick(at, way);
    ticks++;
  }
  return ticks;
}

/** About how far `price` is from the cost, one decimal: 「約 -1.8%」, 「約 +0.5%」. */
export function exitPercentText(averageCost: number, price: number): string {
  const pct = ((price - averageCost) / averageCost) * 100;
  return `約 ${price > averageCost ? "+" : "-"}${Math.abs(pct).toFixed(1)}%`;
}

/**
 * What a 觸價單 says beside its price (2026-11-09, the owner: 「ticks旁邊備注幾%(例:6ticks=3%，讓使用者比較了解參數的
 * 實際效應)」): 停利 by the plan's ticks over 最低獲利檔, 「（最低獲利檔 +2 檔，約 +0.9%）」; 停損 by its ticks under the cost,
 * 「（-10 檔，約 -1.8%）」. A 停利 armed without the plan's ticks (before 2026-11-09) says its own ticks from the cost.
 */
export function exitNote(kind: ExitKind, averageCost: number, price: number, takeProfitTicks?: number): string {
  const ticks =
    kind === "takeProfit" && takeProfitTicks !== undefined
      ? takeProfitText(takeProfitTicks)
      : `${price > averageCost ? "+" : "-"}${exitTicks(averageCost, price)} 檔`;
  return `（${ticks}，${exitPercentText(averageCost, price)}）`;
}

/** Prices in three bands (0.05, 0.5 and 5 元 a tick) the plan card turns the chosen ticks into percentages at. */
const EXAMPLE_PRICES = [26.55, 224.5, 1055] as const;
const EXAMPLE_BUY = 224.5;

/** 「停損 10 檔約等於：26.55 元 -1.9%、224.5 元 -2.2%、1055 元 -4.7%（價位不同，每檔大小不同）。」 */
export function stopLossExampleText(ticks: number): string {
  const parts = EXAMPLE_PRICES.map((price) => `${formatPrice(price)} 元 ${exitPercentText(price, stepTick(price, -ticks)).slice(2)}`);
  return `停損 ${ticks} 檔約等於：${parts.join("、")}（價位不同，每檔大小不同）。`;
}

/** 「例：224.5 元買 1 張，停利 226.5（約 +0.9%）。」: 最低獲利檔 of one lot and its fee, moved up `ticks`. */
export function takeProfitExampleText(ticks: number): string {
  const price = exitPrices(EXAMPLE_BUY, { takeProfitTicks: ticks, stopLossTicks: DEFAULT_EXIT.stopLossTicks }, EXAMPLE_BUY).takeProfit!;
  return `例：${formatPrice(EXAMPLE_BUY)} 元買 1 張，停利 ${formatPrice(price)}（${exitPercentText(EXAMPLE_BUY, price)}）。`;
}

/**
 * A holding's waiting 觸價單: when a trade reaches `price`, the classroom sells the whole holding (exitSellText).
 * `note` is what is said beside its price (exitNote).
 */
export type TriggerOrder = {
  code: string;
  kind: ExitKind;
  name: string;
  price: number;
  note: string;
  shares: number;
  fromMs: number;
};

/**
 * The 自動出場 as the 觸價單 a real system would show (2026-11-06, 石大哥: 「下單後，直接會設觸價單來停損、停利嗎?」):
 * each holding's 停利觸價單 then 停損觸價單, set when its buy filled. The first one reached sells the whole holding and
 * the other goes with it. A side past 漲停／跌停 has no price (exitPrices), so no 觸價單.
 */
export function triggerOrders(
  positions: readonly { code: string; shares: number; averageCost: number; exit?: MorningPositionExit }[],
): TriggerOrder[] {
  return positions.flatMap(({ code, shares, averageCost, exit }) =>
    exit && shares > 0
      ? (["takeProfit", "stopLoss"] as const).flatMap((kind) => {
          const price = exit[kind];
          return price === null
            ? []
            : [
                {
                  code,
                  kind,
                  name: `${EXIT_NAME[kind]}觸價單`,
                  price,
                  note: exitNote(kind, averageCost, price, exit.takeProfitTicks),
                  shares,
                  fromMs: exit.fromMs,
                },
              ];
        })
      : [],
  );
}

/**
 * The 觸價單 still waiting to fire in a run (2026-11-29): none once the run is over, and none of a holding whose
 * 停利 or 停損 has already fired and whose sell is waiting for its lots (that sell is listed instead, firingExits).
 */
export function waitingTriggers(session: {
  positions: Parameters<typeof triggerOrders>[0];
  orders: readonly Pick<MorningOrder, "status" | "auto" | "code">[];
  completed?: boolean;
}): TriggerOrder[] {
  if (session.completed) return [];
  const firing = new Set(firingExits(session.orders).map((order) => order.code));
  return triggerOrders(session.positions.filter((position) => !firing.has(position.code)));
}

/** The classroom's 自動出場 sells that fired and still wait for their lots (one at most per stock). */
export function firingExits<T extends Pick<MorningOrder, "status" | "auto" | "code">>(
  orders: readonly T[],
): (T & { auto: ExitKind })[] {
  return orders.filter((order): order is T & { auto: ExitKind } => order.status === "pending" && Boolean(order.auto));
}

/** A fired 觸價單's sell waiting for its lots: 「停利 限價 1115 賣出」, 「停損 市價賣出」. */
export function firingExitText(order: Pick<MorningOrder, "auto" | "limitPrice">): string {
  const kind = order.auto ?? "stopLoss";
  return `${EXIT_NAME[kind]} ${exitSellText(kind, order.limitPrice)}`;
}

/**
 * A holding's two prices from its average cost: 停利 is 最低獲利檔 (coverPrice of the holding's `shares` and paid
 * `buyFees`; without them, one lot and its own fee) moved up the plan's ticks; 停損 is the plan's ticks under the
 * first tick at or over the cost, so it is exactly that many ticks away (exitTicks). Both step across price bands.
 * One past the day's 漲停／跌停 cannot be reached, so there is none (null): pulled back to the limit it could be the
 * average itself, and sell at once at a loss.
 */
export function exitPrices(
  averageCost: number,
  exit: MorningExitPlan,
  previousClose: number,
  holding?: { shares: number; buyFees: number },
): { takeProfit: number | null; stopLoss: number | null } {
  const plan = exitPlanOf(exit);
  const shares = holding?.shares ?? LOT_SHARES;
  const cover = coverPrice(averageCost, shares, holding?.buyFees ?? commission(averageCost * shares));
  const takeProfit = plan.takeProfitTicks === 0 ? cover : stepTick(cover, plan.takeProfitTicks);
  let from = roundToTick(averageCost);
  if (from < averageCost - 1e-9) from = stepTick(from, 1);
  const stopLoss = stepTick(from, -plan.stopLossTicks);
  return {
    takeProfit: takeProfit > limitUp(previousClose) ? null : takeProfit,
    stopLoss: stopLoss < limitDown(previousClose) ? null : stopLoss,
  };
}

/** One side of exitMoney: the 觸價單's price, about what selling there makes or loses, and that as % of the buy. */
export type ExitMoneySide = { price: number; money: number; pct: number };

/**
 * About what a buy of `lots` at `price` makes or loses if its 停損 or 停利 sells it (2026-11-29, class 12/1: 停損 is a
 * number of ticks, so on a pricey stock 10 檔 is −4.5% and 5 張 about −250,000, and nothing said so before the buy):
 * the buy's fee, the sale's fee and the 當沖 tax included, the prices as the engine would arm them for this buy alone.
 * Approximate: 停損 sells at market and can fill lower. A side is null past the day's limit; all of it is null without
 * a price (no trade yet) or with 自動出場 off.
 */
export function exitMoney(input: {
  price: number | null;
  lots: number;
  previousClose: number;
  exit: MorningExitPlan | undefined;
}): { stopLoss: (ExitMoneySide & { ticks: number }) | null; takeProfit: ExitMoneySide | null } | null {
  const { price, lots, previousClose, exit } = input;
  if (price === null || !exit || !Number.isFinite(price) || price <= 0 || !(lots >= 1)) return null;
  const plan = exitPlanOf(exit);
  const shares = lots * LOT_SHARES;
  const paid = Math.round(price * shares * 100) / 100;
  const buyFee = commission(paid);
  const prices = exitPrices(price, plan, previousClose, { shares, buyFees: buyFee });
  const side = (at: number | null): ExitMoneySide | null => {
    if (at === null) return null;
    const sale = Math.round(at * shares * 100) / 100;
    const result = sale - commission(sale) - Math.round(sale * DAYTRADE_TAX) - paid - buyFee;
    return { price: at, money: Math.round(result), pct: (result / paid) * 100 };
  };
  const stopLoss = side(prices.stopLoss);
  return { stopLoss: stopLoss && { ...stopLoss, ticks: plan.stopLossTicks }, takeProfit: side(prices.takeProfit) };
}

/** Whole dollars with their sign: 「-25,000」, 「+8,400」. */
function signedDollars(value: number): string {
  const whole = Math.round(value);
  return `${whole > 0 ? "+" : whole < 0 ? "-" : ""}${Math.abs(whole).toLocaleString("zh-TW")}`;
}

/**
 * The phone trade bar's line (2026-11-29): 「停損 10 檔 ≈ -25,000」 and 「停利 ≈ +8,400」, each null when that side
 * has none.
 */
export function exitMoneyParts(money: ReturnType<typeof exitMoney>): { stopLoss: string | null; takeProfit: string | null } {
  return {
    stopLoss: money?.stopLoss ? `停損 ${money.stopLoss.ticks} 檔 ≈ ${signedDollars(money.stopLoss.money)}` : null,
    takeProfit: money?.takeProfit ? `停利 ≈ ${signedDollars(money.takeProfit.money)}` : null,
  };
}

/**
 * The confirm card's rows: 「若停損出場」 「約 -25,000 元（-2.5%）」 and 「若停利出場」 「約 +8,400 元」, the sides there are.
 */
export function exitMoneyRows(
  money: ReturnType<typeof exitMoney>,
): { label: string; value: string; tone: "down" | "up" }[] {
  return [
    ...(money?.stopLoss
      ? [
          {
            label: "若停損出場",
            value: `約 ${signedDollars(money.stopLoss.money)} 元（${money.stopLoss.pct < 0 ? "-" : "+"}${Math.abs(money.stopLoss.pct).toFixed(1)}%）`,
            tone: "down" as const,
          },
        ]
      : []),
    ...(money?.takeProfit
      ? [{ label: "若停利出場", value: `約 ${signedDollars(money.takeProfit.money)} 元`, tone: "up" as const }]
      : []),
  ];
}

/** The same in one line: 「若停損出場：約 -25,000 元（-2.5%）；若停利出場：約 +8,400 元」; "" with neither side. */
export function exitMoneyText(money: ReturnType<typeof exitMoney>): string {
  return exitMoneyRows(money)
    .map((row) => `${row.label}：${row.value}`)
    .join("；");
}

/** Which exit a trade at `price` fires, if any. */
export function exitTrigger(
  exit: { takeProfit: number | null; stopLoss: number | null },
  price: number,
): ExitKind | null {
  if (exit.takeProfit !== null && price >= exit.takeProfit) return "takeProfit";
  if (exit.stopLoss !== null && price <= exit.stopLoss) return "stopLoss";
  return null;
}

/**
 * The 行情 stamp's line under a holding's 成本 (2026-11-08, the owner: the phone's one screen should say where the
 * system sells): the waiting 觸價單 as 「停利 1485」「停損 1448」, or, while one has fired and its sell waits for
 * volume, 「停利觸發 · 限價賣出中」 (at the 停利 price since 2026-11-29) or 「停損觸發 · 市價賣出中」. Nothing without an
 * exit.
 */
export function exitStampParts(
  exit: MorningPositionExit | undefined,
  firing: ExitKind | null | undefined,
): { kind: ExitKind; text: string }[] {
  if (firing) return [{ kind: firing, text: `${EXIT_NAME[firing]}觸發 · ${EXIT_SELL[firing]}賣出中` }];
  if (!exit) return [];
  return [
    ...(exit.takeProfit == null ? [] : [{ kind: "takeProfit" as const, text: `停利 ${formatPrice(exit.takeProfit)}` }]),
    ...(exit.stopLoss == null ? [] : [{ kind: "stopLoss" as const, text: `停損 ${formatPrice(exit.stopLoss)}` }]),
  ];
}
