import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";
import {analyze, selectReview} from "../review.js";

// The page's own code that turns its settings into what a review may ask.
const src = readFileSync(new URL("../app.js", import.meta.url), "utf8");
const code = src.slice(src.indexOf("function reviewOptions("), src.indexOf("function reviewFailure("));
function settings(values = {}, reverseMode = false) {
  const all = {mode: "smart", book: "", skill: "auto", level: "", category: "", limit: "20", errors: "0", rate: "0", ...values};
  const control = key => ({value: all[key], valueAsNumber: all[key] === "" ? NaN : Number(all[key])});
  const {plain, sense} = runInNewContext(code + "\n({plain: reviewOptions, sense: senseReviewOptions})",
    {control, reverseMode, selectedReviewUnits: new Set(values.units)});
  // Objects from another realm never compare equal.
  return {plain: () => ({...plain()}), sense: () => ({...sense()})};
}

test("every mode passes the chosen question type and conditions on unchanged", () => {
  for (const mode of ["smart", "weak", "study", "custom"]) for (const reverse of [false, true]) {
    const fallback = reverse ? "en-zh" : "zh-en";
    for (const [skill, expected] of [["auto", "auto"], ["direction", fallback], ["spelling", "spelling"]]) {
      const s = settings({mode, skill, level: "2", category: "mastered", limit: "7", errors: "3", rate: "0.5", book: "B"}, reverse);
      const want = {mode, unitIds: undefined, textbook: "B", skill: expected, fallback, level: 2,
        category: "mastered", limit: 7, minErrors: 3, minErrorRate: 0.5};
      assert.deepEqual(s.plain(), want, `${mode} ${skill}`);
      assert.deepEqual(s.sense(), want, `${mode} ${skill}`);
    }
  }
});

test("study keeps a level bound to the chosen question type", () => {
  const now = Date.parse("2026-01-10T02:00:00Z");
  const bank = {schemaVersion: 1, units: [{id: "u", name: "U", textbook: "B"}],
    words: ["apple", "cat"].map((english, i) => ({id: "w" + i, unitId: "u", english, partOfSpeech: "n.",
      chineseMeanings: ["義" + i], source: {material: "t", page: null}, verificationStatus: "unverified"})),
    quizSettings: {excludedPairs: [], wordSettings: {}}};
  const event = (i, skill) => ({id: "e" + i + skill, order: i + 1, version: 2, sessionId: "s" + i, at: new Date(now - 86400000).toISOString(),
    wordId: "w" + i, skill, meaning: "義" + i, partOfSpeech: "n.", first: true, hinted: false, isCorrect: true});
  // w0 is Lv2 in choosing only, w1 in spelling only.
  const report = analyze(bank, bank.words.map(w => ({wordId: w.id, unitId: "u", lastMissedAt: "2026-01-01T00:00:00.000Z",
    familiar: false, missCount: 1})), [event(0, "zh-en"), event(1, "spelling")], now);
  const pick = skill => selectReview(report, settings({mode: "study", skill, level: "2"}).plain()).map(p => p.wordId).sort();
  assert.deepEqual(pick("spelling"), ["w1"]);
  assert.deepEqual(pick("direction"), ["w0"]);
  assert.deepEqual(pick("auto"), ["w0", "w1"]);
});

test("a round is 1 to 200 questions with either kind of record", () => {
  for (const limit of ["0", "-1", "1.5", "", "201"]) {
    assert.throws(settings({limit}).sense, /1–200/, `sense ${limit}`);
    assert.throws(() => selectReview({items: []}, settings({limit}).plain()), /1–200/, `word ${limit}`);
  }
  for (const limit of ["1", "200"]) assert.equal(settings({limit}).sense().limit, Number(limit));
});
