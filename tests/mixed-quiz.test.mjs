import test from "node:test";
import assert from "node:assert/strict";
import {createStudyStorage} from "../storage.js";
import {createMixedQuiz, createQuiz, drawQuestions} from "../quiz.js";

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

test("single unit persists unseen words across directions, cycles and bank changes", () => {
  let raw = JSON.stringify({mistakes: [], quizResults: []});
  const storage = {getItem: () => raw, setItem: (_, value) => { raw = value; }};
  const draw = (n, pool = words, reverse = false) => createStudyStorage(storage).updateDraws(
    history => drawQuestions(createQuiz(pool, "unit-a", {reverse}), "unit-a", n, history)
  ).map(q => q.wordId);
  const first = draw(4);
  const next = draw(3, words, true);
  assert.equal(new Set([...first, next[0]]).size, 5);
  assert.equal(new Set(next).size, 3);
  assert.deepEqual(JSON.parse(raw).draws[0].wordIds, next.slice(1));
  const rest = draw(3);
  assert.equal(new Set([...rest, ...next.slice(1)]).size, 5);
  const changed = [...unitA.slice(1), {...unitB[0], unitId: "unit-a"}];
  const all = draw(50, changed);
  assert.equal(all[0], unitB[0].id);
  assert.equal(new Set(all).size, 5);
  assert.ok(!JSON.stringify(JSON.parse(raw).draws).includes(unitA[0].id));
  assert.throws(() => draw(0), /正整數/);
});

test("mixed draws share cycles with individual units and preserve unrelated history", () => {
  const a = drawQuestions(createQuiz(words, "unit-a"), "unit-a", 5);
  const b = drawQuestions(createMixedQuiz(words, ["unit-a", "unit-b"]), null, 5, a.history);
  assert.ok(b.selected.every(q => q.unitId === "unit-b"));
  assert.deepEqual(b.history[0], a.history[0]);
  assert.equal(b.history[1].wordIds.length, 5);
});
