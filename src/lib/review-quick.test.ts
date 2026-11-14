import assert from "node:assert/strict";
import { test } from "node:test";
import { PLAN_TEMPLATES } from "./plan-templates.ts";
import { addQuickReview, hasQuickReview, planTemplateOf, quickReviews } from "./review-quick.ts";

const entryOf = (id: string) => PLAN_TEMPLATES.find((template) => template.id === id)!.entry;

test("a round from the 突破前高 template gets 突破前高 sentences, with 內外盤和五檔 among them", () => {
  assert.equal(planTemplateOf(entryOf("breakout")), "breakout");
  const sentences = quickReviews(entryOf("breakout"));
  assert.ok(sentences.includes("有等到過前高才買"));
  assert.ok(sentences.some((sentence) => sentence.includes("內外盤和五檔")));
});

test("each template has its own sentences, and a plan written by hand gets general ones", () => {
  assert.equal(planTemplateOf(entryOf("pullback")), "pullback");
  assert.equal(planTemplateOf(entryOf("observe")), "observe");
  assert.equal(planTemplateOf("看到爆量紅K再買"), "custom");
  assert.ok(quickReviews("看到爆量紅K再買").includes("有照計畫做"));
  assert.ok(quickReviews(`  ${entryOf("breakout")} `).includes("有等到過前高才買"));
});

test("every sentence fits the 600-character review many times over and none repeats within a template", () => {
  for (const id of ["breakout", "pullback", "observe"]) {
    const sentences = quickReviews(entryOf(id));
    assert.equal(new Set(sentences).size, sentences.length);
    assert.ok(sentences.join("；").length < 120);
  }
});

test("a tapped sentence fills an empty box, follows what is written, and is added only once", () => {
  assert.equal(addQuickReview("", "有等到過前高才買"), "有等到過前高才買");
  assert.equal(addQuickReview("  ", "有等到過前高才買"), "有等到過前高才買");
  const two = addQuickReview("有等到過前高才買", "過前高時有看內外盤和五檔");
  assert.equal(two, "有等到過前高才買；過前高時有看內外盤和五檔");
  assert.equal(addQuickReview(two, "有等到過前高才買"), two);
  assert.equal(addQuickReview("下次早點停損。", "有照計畫做"), "下次早點停損。有照計畫做");
  assert.ok(hasQuickReview(two, "過前高時有看內外盤和五檔"));
  assert.ok(!hasQuickReview(two, "今天沒有出手"));
});
