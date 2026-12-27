import test from "node:test";
import assert from "node:assert/strict";
import {createQuiz, createSpellingQuiz} from "../quiz.js";
import {questionSource, quizPlan, resumeQuiz} from "../review.js";
import {reconcileCatalog} from "../sense-model.js";
import {createSenseFactory} from "../adaptive-quiz.js";
import {makeFixture} from "./sense-fixtures.mjs";

const makeBank = () => ({schemaVersion: 1, units: [{id: "u", name: "U"}],
  words: ["apple", "cat", "desk", "box", "pen"].map((english, i) => ({id: "w" + i, unitId: "u", english,
    partOfSpeech: "n.", chineseMeanings: ["義" + i], source: {material: "m", page: null}, verificationStatus: "unverified"})),
  quizSettings: {wordSettings: {}, excludedPairs: []}});
const round = (bank, questions, skill, extra = {}) => ({plan: quizPlan({id: "r", unitId: "u", advanced: false, mixed: null,
  mixLimit: null, reverse: skill === "en-zh", questions: questions.map(q => questionSource(bank)(q, skill)), ...extra}, {}), answers: []});
const edit = (bank, wordId, change) => ({...bank, words: bank.words.map(w => w.id === wordId ? {...w, ...change(w)} : w)});

test("a saved question continues only while the whole meaning is unchanged", () => {
  const bank = makeBank();
  for (const [skill, extra] of [["zh-en", {}], ["en-zh", {}], ["spelling", {spellingMode: true}]]) {
    const questions = skill === "spelling" ? createSpellingQuiz(bank.words, ["u"]).questions
      : createQuiz(bank.words, "u", {reverse: skill === "en-zh"});
    const saved = round(bank, questions, skill, extra);
    const same = resumeQuiz(saved, bank, null);
    assert.deepEqual(same.questions, saved.plan.questions);
    const resume = change => resumeQuiz(saved, edit(bank, "w0", change), null);
    for (const meaning of ["新義0", "義0的", "新義0的", "義"]) assert.equal(resume(() => ({chineseMeanings: [meaning]})), null, skill + meaning);
    assert.equal(resume(() => ({partOfSpeech: "v."})), null, skill + " part of speech");
    assert.equal(resume(() => ({english: "apples"})), null, skill + " spelling");
    // Another word now shares the meaning, so the question has two right answers.
    // Options are drawn at random, so take a word this question really offers.
    const other = saved.plan.questions.find(q => q.wordId === "w0").options?.find(o => !o.isCorrect)?.wordId ?? "w1";
    assert.equal(resumeQuiz(saved, edit(bank, other, w => ({chineseMeanings: [...w.chineseMeanings, "義0"]})), null), null, skill + " ambiguous");
    assert.ok(resume(w => ({chineseMeanings: [...w.chineseMeanings, "另一個意思"]})), skill + " extra meaning");
  }
});

test("a sense round is not continued from a catalog older than the edited word", () => {
  const {bank, source} = makeFixture();
  let n = 0;
  const catalog = reconcileCatalog(bank, source, null, () => (++n).toString(16).padStart(32, "0"));
  const {senseId} = catalog.words.find(w => w.wordId === "apple").senses[0];
  const question = createSenseFactory({bank, catalog}).build(senseId, "zh-en", () => 0);
  const saved = {plan: quizPlan({id: "r", unitId: "u", advanced: false, adaptive: true, senseMode: true, mixed: null,
    mixLimit: null, reverse: false, questions: [question]}, {}), answers: []};
  assert.ok(resumeQuiz(saved, bank, catalog));
  assert.equal(resumeQuiz(saved, edit(bank, "apple", () => ({chineseMeanings: ["新蘋果"]})), catalog), null);
  assert.ok(resumeQuiz(saved, edit(bank, "river", () => ({chineseMeanings: ["大河流"]})), catalog), "unrelated edit");
});
