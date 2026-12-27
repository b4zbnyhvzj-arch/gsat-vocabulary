import test from "node:test";
import assert from "node:assert/strict";
import {createSpellingQuiz} from "../quiz.js";

const makeWord = (id, unitId, english, partOfSpeech, chineseMeanings) => ({
  id,
  unitId,
  english,
  partOfSpeech,
  chineseMeanings,
  source: {material: "sample", page: null},
  verificationStatus: "unverified",
});

test("createSpellingQuiz works for small units (<4 words) and skips ambiguous or missing-meaning words", () => {
  const words = [
    makeWord("w1", "u1", "apple", "n.", ["蘋果"]),
    makeWord("w2", "u1", "bike", "n.", ["腳踏車"]),
    makeWord("w3", "u2", "bicycle", "n.", ["腳踏車"]),
    makeWord("w4", "u1", "blank", "n.", [""]),
    makeWord("w5", "u1", "a".repeat(201), "n.", ["超長字"]),
  ];
  const {questions, skipped} = createSpellingQuiz(words, ["u1"], {random: () => 0.1});
  assert.equal(questions.length, 1);
  assert.equal(questions[0].wordId, "w1");
  assert.equal(questions[0].english, "apple");
  assert.deepEqual(questions[0].options, []);
  assert.equal(skipped, 3);
});

test("createSpellingQuiz supports multiple units and limit", () => {
  const words = [
    makeWord("w1", "u1", "apple", "n.", ["蘋果"]),
    makeWord("w2", "u1", "cat", "n.", ["貓"]),
    makeWord("w3", "u2", "desk", "n.", ["書桌"]),
  ];
  const {questions, skipped} = createSpellingQuiz(words, ["u1", "u2"], {limit: 2, random: () => 0.2});
  assert.equal(skipped, 0);
  assert.equal(questions.length, 2);
  assert.equal(new Set(questions.map(q => q.wordId)).size, 2);
});
