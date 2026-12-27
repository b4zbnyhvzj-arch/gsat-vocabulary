import test from "node:test";
import assert from "node:assert/strict";
import {createSpellingQuiz} from "../quiz.js";
import {readEvent} from "../learning-record.js";
import {createSenseFactory} from "../adaptive-quiz.js";
import {makeFixture} from "./sense-fixtures.mjs";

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

test("createSpellingQuiz keeps non-colliding secondary senses when first sense collides", () => {
  const words = [
    makeWord("w1", "u1", "address", "n.", ["地址；v. 演講；v. 處理"]),
    makeWord("w2", "u2", "location", "n.", ["地址"]),
  ];
  const {questions, skipped} = createSpellingQuiz(words, ["u1"], {random: () => 0.1});
  assert.equal(skipped, 1);
  assert.equal(questions.length, 2);
  assert.deepEqual(questions.map(q => q.meaning).sort(), ["演講", "處理"]);
});

test("readEvent recovers spelling skill from 15-column legacy rows for permanent spelling modes", () => {
  for (const mode of ["拼字", "多單元 · 拼字"]) {
    const row = ["id-1", "2026-12-27T00:00:00.000Z", 1200, mode, "u1", "w1", "蘋果", "[]", null, "apple", null, "apple", true, false, "w1"];
    const ev = readEvent({row});
    assert.equal(ev?.skill, "spelling");
    assert.equal(ev?.mode, mode);
  }
});

test("createSpellingQuiz disambiguation indexes unmapped chineseMeanings even when word.senses is non-empty (single & mixed)", () => {
  const bike = makeWord("w-bike", "uA", "bike", "n.", ["腳踏車"]);
  const bicycle = {
    ...makeWord("w-bicycle", "uB", "bicycle", "n.", ["自行車", "腳踏車"]),
    senses: [{partOfSpeech: "n.", meaning: "自行車"}],
  };
  const words = [bike, bicycle];
  // Single unit A: bike's 「腳踏車」 collides with bicycle's unmapped chineseMeanings -> 0 questions
  const singleA = createSpellingQuiz(words, ["uA"], {random: () => 0.1});
  assert.equal(singleA.questions.length, 0);
  assert.equal(singleA.skipped, 1);
  // Mixed units A+B: only bicycle's unique 「自行車」 is buildable -> 1 question (consistent with A=0, B=1)
  const mixedAB = createSpellingQuiz(words, ["uA", "uB"], {random: () => 0.1});
  assert.equal(mixedAB.questions.length, 1);
  assert.equal(mixedAB.questions[0].wordId, "w-bicycle");
  assert.equal(mixedAB.questions[0].meaning, "自行車");
});

test("createSpellingQuiz without catalog matches createSenseFactory with catalog on multi-POS fixture", () => {
  const {bank, ctx: {catalog}} = makeFixture();
  const withoutCatalog = createSpellingQuiz(bank.words, ["u"], {quizSettings: bank.quizSettings, random: () => 0.1});
  const factory = createSenseFactory({bank, catalog});
  const withCatalog = [];
  for (const cw of catalog.words) {
    for (const s of cw.senses) {
      const q = factory.build(s.senseId, "spelling", () => 0.1);
      if (q) withCatalog.push(q);
    }
  }
  assert.equal(withoutCatalog.questions.length, withCatalog.length);
  const addrNoCat = withoutCatalog.questions.filter(q => q.wordId === "address").map(q => `${q.partOfSpeech} ${q.meaning}`).sort();
  const addrWithCat = withCatalog.filter(q => q.wordId === "address").map(q => `${q.partOfSpeech} ${q.meaning}`).sort();
  assert.deepEqual(addrNoCat, addrWithCat);
  assert.equal(addrNoCat.length, 3);
});
