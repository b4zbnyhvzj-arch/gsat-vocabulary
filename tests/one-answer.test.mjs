import test from "node:test";
import assert from "node:assert/strict";
import {createQuiz, createMixedQuiz, createSpellingQuiz, reviewQuestions} from "../quiz.js";
import {questionSource, reviewEngine} from "../review.js";
import {recordAnswer} from "../learning-record.js";
import {reconcileCatalog} from "../sense-model.js";
import {createSenseFactory} from "../adaptive-quiz.js";
import {validateBank} from "../bank.js";

const word = (id, unitId, english, meanings, partOfSpeech = "n.") => ({id, unitId, english, partOfSpeech,
  chineseMeanings: [].concat(meanings), source: {material: "m", page: null}, verificationStatus: "unverified"});
const makeBank = (words, units = ["u", "v"]) => ({schemaVersion: 1, units: units.map(id => ({id, name: id})), words,
  quizSettings: {wordSettings: {}, excludedPairs: []}});
const small = () => makeBank([word("shore", "u", "shore", "岸"), word("bank", "u", "bank", "銀行"),
  word("apple", "u", "apple", "蘋果"), word("dog", "u", "dog", "狗"), word("bank2", "v", "bank", "岸")]);

// Grades every option the way the app does, and compares with what the bank says.
const parts = text => text.normalize("NFKC").toLowerCase().split(/[\p{P}\p{S}\s]+/u).filter(Boolean);
function assertOneAnswer(bank, q) {
  const means = (english, meaning) => bank.words.some(w => w.english.toLowerCase() === english.toLowerCase() &&
    parts(w.chineseMeanings.join("；")).some(p => parts(meaning).includes(p)));
  if (q.skill === "spelling") {
    const others = bank.words.filter(w => w.partOfSpeech !== "phr." && w.english.toLowerCase() !== q.english.toLowerCase() &&
      (q.partOfSpeech === "未標示" || [q.partOfSpeech, "未標示"].includes(w.partOfSpeech)) &&
      parts(w.chineseMeanings.join("；")).some(p => parts(q.meaning).includes(p)));
    assert.deepEqual(others.map(w => w.english), [], "spelling " + q.meaning);
    return;
  }
  const right = q.options.filter(o => q.skill === "zh-en" ? means(o.text.split(" / ")[0], q.meaning) : means(q.english, o.text));
  assert.deepEqual(right.map(o => o.text), q.options.filter(o => o.isCorrect).map(o => o.text), q.skill + " " + q.english + " " + q.meaning);
}

test("a right answer is never recorded as wrong because another row spells the same word", async () => {
  const bank = small(), rows = [];
  const engine = reviewEngine({withRecords: (_, action) => action({commit: async entry => { rows.push(entry); }})}, null);
  for (const reverse of [false, true]) {
    const skill = reverse ? "en-zh" : "zh-en";
    const questions = createQuiz(bank.words, "u", {reverse}).map(q => questionSource(bank)(q, skill));
    // Only the question whose fourth option would also be right is left out.
    assert.deepEqual(questions.map(q => q.wordId).sort(), reverse ? ["apple", "dog", "shore"] : ["apple", "bank", "dog"]);
    for (const q of questions) {
      assertOneAnswer(bank, q);
      const right = q.options.findIndex(o => o.isCorrect);
      const {event} = await engine.quiz(q, right, {sessionId: "r", mode: "基礎", upload: true}, {totalQuestions: 0, correctCount: 0});
      assert.equal(event.isCorrect, true);
    }
    const make = reviewQuestions(bank), target = bank.words.find(w => w.id === (reverse ? "bank" : "shore"));
    const spec = {skill, meaning: target.chineseMeanings[0], partOfSpeech: "n."};
    assert.equal(make(target, spec, Math.random), null, "review " + skill);
    assert.equal(make(target, spec), null, "availability agrees");
    assert.ok(make(target, spec, null, true), "still counts for the mastery report");
  }
  assert.equal(rows.length, 6);
});

test("a unit without any safe question says so, and other shortages keep their message", () => {
  const twins = ["岸", "銀行", "蘋果", "狗"], names = ["shore", "bank", "apple", "dog"];
  const words = names.map((n, i) => word(n, "u", n, twins[i]))
    .concat(names.flatMap((n, i) => twins.map((m, j) => word(n + j, "v", n, m))));
  for (const reverse of [false, true]) assert.throws(() => createQuiz(words, "u", {reverse}), {code: "no-single-answer"});
  const pairs = [["shore", "bank"]];
  assert.throws(() => createQuiz(small().words.slice(0, 4), "u", {quizSettings: {excludedPairs: pairs}}), /有效選項/);
});

test("rows still waiting for verb forms count as meanings", () => {
  const bank = small(), extra = {...word("apple2", "v", "apple", "狗"), pendingVerbForms: true};
  const all = [...bank.words, extra];
  assert.ok(createQuiz(bank.words, "u").some(q => q.wordId === "dog"));
  assert.ok(!createQuiz(bank.words, "u", {allWords: all}).some(q => q.wordId === "dog"));
});

test("mastery already earned is unchanged when a direction can no longer be asked", async () => {
  const report = async bank => (await reviewEngine({withRecords: (_, action) => action({mistakes: () => [], history: async () => []})}, null).query(bank))
    .items.find(i => i.wordId === "shore");
  const before = await report(makeBank(small().words.slice(0, 4))), after = await report(small());
  assert.deepEqual([after.level, after.complete, after.category], [before.level, before.complete, before.category]);
  assert.equal(before.abilities.find(a => a.skill === "zh-en").available, true);
  assert.equal(after.abilities.find(a => a.skill === "zh-en").available, false);
});

test("every kind of question has exactly one right answer in a bank full of repeated words", () => {
  let seed = 11;
  const random = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const pick = list => list[Math.floor(random() * list.length)];
  const letters = [..."abcdefgh"], glosses = Array.from({length: 60}, (_, i) => String.fromCharCode(0x4e00 + i * 37, 0x6e00 + i * 11));
  const count = {};
  for (let round = 0; round < 12; round++) {
    const words = Array.from({length: 90}, (_, i) => word("w" + i, pick(["u", "v", "x"]), "wor" + pick(letters) + pick(letters),
      [...new Set(Array.from({length: 1 + Math.floor(random() * 2)}, () => random() < .3 ? pick(glosses) + pick(["、", "；", "，"]) + pick(glosses) : pick(glosses)))],
      pick(["n.", "n.", "adj.", "未標示"])));
    const bank = makeBank(words, ["u", "v", "x"]);
    validateBank(structuredClone(bank));
    const source = questionSource(bank), asked = [];
    const attempt = action => { try { asked.push(...action()); } catch (error) { if (!/無法出題/.test(error.message)) throw error; } };
    for (const reverse of [false, true]) {
      const skill = reverse ? "en-zh" : "zh-en";
      for (const {id} of bank.units) attempt(() => createQuiz(words, id, {reverse, random}).map(q => source(q, skill)));
      attempt(() => createMixedQuiz(words, ["u", "v"], {reverse, random}).map(q => source(q, skill)));
    }
    asked.push(...createSpellingQuiz(words, ["u", "v", "x"], {random}).questions.map(q => source(q, "spelling")));
    const make = reviewQuestions(bank);
    for (const w of words) for (const meaning of w.chineseMeanings) for (const skill of ["zh-en", "en-zh", "spelling"]) {
      const spec = {skill, meaning, partOfSpeech: w.partOfSpeech}, q = make(w, spec, random);
      assert.equal(Boolean(q), Boolean(make(w, spec)), "availability agrees");
      if (q) asked.push(source({options: [], ...q}, skill));
    }
    const catalog = reconcileCatalog(bank, {sourceKey: "x", content: {schemaVersion: 1, entries: Object.fromEntries(words.map(w => [w.id, {}]))}}, null);
    const factory = createSenseFactory({bank, catalog});
    for (const w of catalog.words) for (const s of w.senses) for (const skill of ["zh-en", "en-zh", "context-sense", "spelling"]) {
      const q = factory.build(s.senseId, skill, random);
      if (q) asked.push(q);
    }
    for (const q of asked) {
      assertOneAnswer(bank, q);
      count[q.skill] = (count[q.skill] ?? 0) + 1;
      if (q.options.length) recordAnswer(q, q.options.findIndex(o => o.isCorrect), {sessionId: "s", mode: "m"});
    }
  }
  for (const skill of ["zh-en", "en-zh", "spelling"]) assert.ok(count[skill] > 100, skill + " " + count[skill]);
});
