import test from "node:test";
import assert from "node:assert/strict";
import {createMixedQuiz} from "../quiz.js";

const unitA = ["book", "pen", "bag", "desk", "chair"].map((english, i) => ({
  english, id: `a-${english}`, unitId: "unit-a", partOfSpeech: "n.",
  chineseMeanings: [["書"], ["筆"], ["袋子"], ["書桌"], ["椅子"]][i],
}));
const unitB = ["apple", "pear", "peach", "grape", "mango"].map((english, i) => ({
  english, id: `b-${english}`, unitId: "unit-b", partOfSpeech: "n.",
  chineseMeanings: [["蘋果"], ["梨子"], ["桃子"], ["葡萄"], ["芒果"]][i],
}));
const words = [...unitA, ...unitB];

test("createMixedQuiz defaults to all questions across selected units", () => {
  const questions = createMixedQuiz(words, ["unit-a", "unit-b"], {random: () => 0.3});
  assert.equal(questions.length, words.length);
  assert.equal(new Set(questions.map(q => q.wordId)).size, words.length);
});

test("createMixedQuiz randomly draws up to limit questions without duplicates", () => {
  let seed = 1;
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  const questions = createMixedQuiz(words, ["unit-a", "unit-b"], {limit: 4, random});
  assert.equal(questions.length, 4);
  assert.equal(new Set(questions.map(q => q.wordId)).size, 4);
  for (const question of questions) {
    assert.ok(question.unitId === "unit-a" || question.unitId === "unit-b");
    assert.equal(question.options.length, 4);
  }
});

test("createMixedQuiz returns all questions when limit exceeds total", () => {
  const questions = createMixedQuiz(words, ["unit-a", "unit-b"], {limit: 50, random: () => 0.5});
  assert.equal(questions.length, words.length);
});

test("createMixedQuiz rejects invalid limit values", () => {
  for (const bad of [0, -3, 2.5, Number.NaN, "5"]) {
    assert.throws(() => createMixedQuiz(words, ["unit-a", "unit-b"], {limit: bad}), /抽題數必須是正整數/);
  }
});
