import test from "node:test";
import assert from "node:assert/strict";
import {createQuiz, createMixedQuiz, createSpellingQuiz, reviewQuestions} from "../quiz.js";
import {questionSource, reviewEngine, quizPlan, resumeQuiz, reviewStillFits} from "../review.js";
import {buildSession} from "../review-session.js";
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

// Same steps as the app: another tab changes the stored bank after the question is shown.
function openRound(bank) {
  const rows = new Map();
  let stored = JSON.stringify(bank), reads = 0, slot = null, review = null;
  const store = {
    bankToken: () => stored, bank: () => { reads++; return JSON.parse(stored); },
    savedQuiz: async () => slot, saveQuiz: async plan => { slot = plan; }, attempt: async id => rows.get(id)?.event ?? null,
    answersTo: async ids => ids.map(id => rows.get(id)?.event).filter(Boolean),
    loadQuiz: async () => slot && {plan: slot, answers: slot.questions.map(q => rows.get(q.id)?.event).filter(Boolean)},
    load: async () => review, save: async session => { review = session; },
    mistakes: () => bank.words.map(w => ({wordId: w.id, missCount: 1, lastMissedAt: "2026-01-01T00:00:00.000Z"})), history: async () => [...rows.values()].map(r => r.event),
    commit: async entry => { rows.set(entry.event.id, entry); if (entry.session) review = entry.session; },
  };
  const engine = reviewEngine({withRecords: async (_, action) => action(store)}, null);
  return {rows, engine, setBank: next => { stored = JSON.stringify(next); }, reads: () => reads,
    slot: () => slot, review: () => review, setReview: session => { review = session; },
    answer: (q, pick, plan, index) => engine.quiz(q, pick, {sessionId: "r", mode: "基礎", upload: true,
      ...(plan ? {keep: {plan, held: index > 0, index}} : {})}, {totalQuestions: 0, correctCount: 0})};
}
const before = () => { const bank = small(); return {...bank, words: bank.words.slice(0, 4)}; };
const planOf = questions => quizPlan({id: "r", unitId: "u", advanced: false, mixed: null, mixLimit: null, reverse: false, questions}, {});

test("an answer that became right in another tab while its question was shown is not recorded as wrong", async () => {
  for (const reverse of [false, true]) for (const keep of [false, true]) {
    const bank = before(), skill = reverse ? "en-zh" : "zh-en", tab = openRound(bank);
    const all = createQuiz(bank.words, "u", {reverse}).map(q => questionSource(bank)(q, skill));
    const hit = all.find(q => q.wordId === (reverse ? "bank" : "shore")), rest = all.filter(q => q !== hit);
    const plan = planOf([rest[0], hit, ...rest.slice(1)]), right = q => q.options.findIndex(o => o.isCorrect);
    await tab.engine.saveQuiz(plan);
    await tab.answer(rest[0], right(rest[0]), plan, 0);
    tab.setBank(small());
    assert.equal(reviewStillFits({index: 0, questions: [hit]}, small()), false, skill);
    const alsoRight = hit.options.findIndex(o => !o.isCorrect && (reverse ? o.text === "岸" : o.text === "bank"));
    // Neither the option that became right nor the old right one is stored or sent.
    for (const pick of [alsoRight, right(hit)]) await assert.rejects(tab.answer(hit, pick, keep && plan, 1),
      error => { assert.equal(error.code, "bank-changed"); assert.deepEqual(error.dropped, [hit.id]); return true; });
    assert.equal(tab.rows.size, 1, skill + " nothing recorded");
    // The rest goes on, and can be continued after leaving.
    const shorter = planOf([rest[0], ...rest.slice(1)]);
    assert.equal(await tab.engine.trimQuiz(shorter, {answered: 1, dropped: [hit.id]}), "saved");
    const next = resumeQuiz(await tab.engine.loadQuiz(), small(), null);
    assert.deepEqual([next.index, next.questions.length, next.newSkips], [1, 3, 0]);
    assert.equal((await tab.answer(next.questions[1], right(next.questions[1]), shorter, 1)).event.isCorrect, true);
    assert.equal(tab.rows.size, 2);
  }
});

test("all questions the new bank no longer asks are named at once, so the rest can be continued", async () => {
  const bank = before(), tab = openRound(bank);
  const questions = createQuiz(bank.words, "u").map(q => questionSource(bank)(q, "zh-en")), plan = planOf(questions);
  const changed = {...bank, words: bank.words.map(w => [questions[0], questions[2]].some(q => q.wordId === w.id) ? {...w, chineseMeanings: ["新" + w.id]} : w)};
  await tab.engine.saveQuiz(plan); tab.setBank(changed);
  await assert.rejects(tab.answer(questions[0], 0, plan, 0), {dropped: [questions[0].id, questions[2].id]});
  assert.ok(resumeQuiz({plan: planOf([questions[1], questions[3]]), answers: []}, changed, null));
});

test("unrelated bank changes still record the answer, and an unchanged bank is read once", async () => {
  const bank = before(), tab = openRound(bank);
  const questions = createQuiz(bank.words, "u").map(q => questionSource(bank)(q, "zh-en"));
  for (const q of questions.slice(0, 3)) await tab.answer(q, 0);
  assert.equal(tab.reads(), 1);
  tab.setBank({...bank, words: [...bank.words, word("new", "v", "zebra", "斑馬")]});
  await tab.answer(questions[3], 0);
  assert.deepEqual([tab.rows.size, tab.reads()], [4, 2]);
});

test("a spelling answer is not recorded once another word fits the prompt too", async () => {
  const bank = before(), tab = openRound(bank);
  const questions = createSpellingQuiz(bank.words, ["u"]).questions.map(q => questionSource(bank)(q, "spelling"));
  const q = questions.find(x => x.wordId === "shore"), other = questions.find(x => x.wordId === "dog");
  tab.setBank(small());
  await assert.rejects(tab.answer(q, "bank"), {code: "bank-changed"});
  assert.equal((await tab.answer(other, "dog")).event.isCorrect, true);
  assert.equal(tab.rows.size, 1);
});

test("an older review leaves out a question that gained a second right answer while shown", async () => {
  for (const skill of ["zh-en", "en-zh"]) {
    const bank = before(), tab = openRound(bank), reverse = skill === "en-zh";
    const pick = id => ({word: bank.words.find(w => w.id === id), target: {skill, meaning: bank.words.find(w => w.id === id).chineseMeanings[0], partOfSpeech: "n."}});
    const session = buildSession(bank, [pick(reverse ? "bank" : "shore"), pick("dog")], {});
    tab.setReview(session); tab.setBank(small());
    const [q, rest] = session.questions, wrong = q.options.findIndex(o => o.text === (reverse ? "岸" : "bank"));
    const next = await tab.engine.submit(q.id, wrong);
    assert.deepEqual([tab.rows.size, next.answers.length, next.questions.map(x => x.id), next.initial, next.skipped.length], [0, 0, [rest.id], 1, 1]);
    assert.equal(tab.review(), next);
    assert.equal((await tab.engine.submit(rest.id, rest.options.findIndex(o => o.isCorrect))).status, "completed");
    tab.setReview({...session, questions: [q], initial: 1});
    assert.equal(await tab.engine.submit(q.id, wrong), null);
    assert.equal(tab.review(), null);
  }
});
