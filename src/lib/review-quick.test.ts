import assert from "node:assert/strict";
import { test } from "node:test";
import { PLAN_TEMPLATES } from "./plan-templates.ts";
import { getMorningExercise } from "./morning-exercises.ts";
import { addQuickReview, hasQuickReview, planTemplateOf, quickReviews, reviewQuestions } from "./review-quick.ts";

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

test("the 復盤 questions follow the plan's template, not the default 第 1 課 (2026-11-29)", () => {
  const firstLesson = getMorningExercise("first-order")!;
  const breakout = reviewQuestions(entryOf("breakout"), firstLesson);
  assert.deepEqual(breakout, {
    title: "突破前高",
    questions: ["前高確認在幾點、多少錢？", "過前高那一分鐘，你有照計畫買嗎？", "停利、停損有照設定走嗎？"],
  });
  assert.equal(reviewQuestions(` ${entryOf("pullback")}
`, firstLesson)?.title, "回測平盤");
  assert.equal(reviewQuestions(entryOf("observe"))?.title, "先看不做");
  // A plan written by hand keeps its lesson's questions; with no lesson either there are none.
  assert.deepEqual(reviewQuestions("看到爆量紅K再買", firstLesson), {
    title: firstLesson.title,
    questions: firstLesson.review,
  });
  assert.equal(reviewQuestions("看到爆量紅K再買"), null);
});

test("every template has 2-3 short questions of its own", () => {
  for (const template of PLAN_TEMPLATES) {
    assert.ok(template.review.length >= 2 && template.review.length <= 3, template.id);
    assert.equal(new Set(template.review).size, template.review.length, template.id);
    for (const question of template.review) {
      assert.ok(question.length <= 20, question);
      assert.match(question, /？$/, question);
    }
  }
});
