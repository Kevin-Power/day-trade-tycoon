import { PLAN_TEMPLATES, type PlanTemplateId } from "./plan-templates.ts";

/**
 * One-tap 復盤 sentences, by the plan the round started from (2026-11-14). On the 11/10 class only 7 of 168 rounds
 * were finished, and 石大哥 asked to keep to 突破前高 with 內外盤／五檔 first: a sentence fills the box in one tap,
 * and the learner can still change it.
 */
const QUICK_REVIEWS: Record<PlanTemplateId | "custom", readonly string[]> = {
  breakout: [
    "有等到過前高才買",
    "還沒過前高就先買了",
    "過前高時有看內外盤和五檔",
    "今天沒等到過前高，沒有出手",
    "出場有照停利、停損觸價單",
  ],
  pullback: [
    "有等回到昨收附近才買",
    "還沒回到昨收就先買了",
    "買之前有看內外盤和五檔",
    "跌破昨收有照計畫賣出",
    "今天沒等到，沒有出手",
  ],
  observe: ["今天只觀察，沒有下單", "過前高時有看內外盤和五檔", "下次想照計畫試一張"],
  custom: ["有照計畫做", "沒照計畫做", "有看內外盤和五檔", "今天沒有出手", "出場有照停利、停損觸價單"],
};

/** The template a plan came from: its entry is a template's entry, unchanged; anything else was written by hand. */
export function planTemplateOf(entry: string): PlanTemplateId | "custom" {
  return PLAN_TEMPLATES.find((template) => template.entry === entry.trim())?.id ?? "custom";
}

export function quickReviews(entry: string): readonly string[] {
  return QUICK_REVIEWS[planTemplateOf(entry)];
}

/** The sentences already in the text (split at 。；; or a new line). */
function sentencesOf(text: string): string[] {
  return text
    .split(/[。；;\n]/)
    .map((part) => part.trim())
    .filter(Boolean);
}

export function hasQuickReview(text: string, sentence: string): boolean {
  return sentencesOf(text).includes(sentence);
}

/** Adds a tapped sentence once, after what is already written; tapping it again leaves the text as it is. */
export function addQuickReview(text: string, sentence: string): string {
  const current = text.trim();
  if (!current) return sentence;
  if (hasQuickReview(current, sentence)) return text;
  return `${current}${/[。；;！!？?]$/.test(current) ? "" : "；"}${sentence}`;
}
