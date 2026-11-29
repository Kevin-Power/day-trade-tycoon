import type { MorningPlan } from "./morning.ts";

export type PlanTemplateId = "breakout" | "pullback" | "observe";
export type PlanTemplate = {
  id: PlanTemplateId;
  title: string;
  summary: string;
  bias: MorningPlan["bias"];
  reason: string;
  entry: string;
  stop: string;
  /**
   * The 復盤 questions of a round started from this template (2026-11-29, class 12/1): the review used to ask the
   * lesson's questions (第 1 課 by default) even when the plan was 突破前高. Plain and short, 2-3 each.
   */
  review: readonly string[];
};

/** One-tap starting plans. Each still passes the same three-field plan check and stays editable. */
export const PLAN_TEMPLATES: readonly PlanTemplate[] = [
  {
    id: "breakout",
    title: "突破前高",
    summary: "等價格站上前高再買，跌回就走",
    bias: "bullish",
    reason: "開盤後走強，想等它站上前高",
    entry: "價格站上前高（圖上標「前高」的虛線）再買",
    stop: "跌回前高下方就賣出",
    review: ["前高確認在幾點、多少錢？", "過前高那一分鐘，你有照計畫買嗎？", "停利、停損有照設定走嗎？"],
  },
  {
    id: "pullback",
    title: "回測平盤",
    summary: "回到昨收附近守住再買",
    bias: "bullish",
    reason: "回檔到昨收附近有撐",
    entry: "回到昨收附近、沒有跌破再買",
    stop: "跌破昨收就賣出",
    review: ["回到昨收附近是幾點？有守住嗎？", "守住昨收時，你有照計畫買嗎？", "停利、停損有照設定走嗎？"],
  },
  {
    id: "observe",
    title: "先看不做",
    summary: "第一次先看開盤，不下單",
    bias: "observe",
    reason: "第一次練習，先看開盤怎麼走",
    entry: "今天只觀察，不下單",
    stop: "沒有部位，不適用",
    review: ["開盤後先往上，還是先往下？", "前高出現在幾點、多少錢？", "下次想照哪個計畫試一張？"],
  },
];
export const DEFAULT_PLAN_TEMPLATE: PlanTemplateId = "breakout";

export function applyPlanTemplate(template: PlanTemplate, plan: MorningPlan): MorningPlan {
  return { ...plan, bias: template.bias, reason: template.reason, entry: template.entry, stop: template.stop };
}

export function isBlankPlan(plan: Pick<MorningPlan, "reason" | "entry" | "stop">): boolean {
  return !plan.reason.trim() && !plan.entry.trim() && !plan.stop.trim();
}
