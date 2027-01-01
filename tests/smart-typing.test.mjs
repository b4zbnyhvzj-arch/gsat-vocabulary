import test from "node:test";
import assert from "node:assert/strict";
import {planAdaptive, createSenseFactory} from "../adaptive-quiz.js";
import {meaningForSense} from "../meaning-quiz.js";
import {recordAnswer, storedEvent, readEvent, UNSURE} from "../learning-record.js";
import {reconcileCatalog, resolveEvent} from "../sense-model.js";
import {replaySenses, initialState} from "../sense-mastery.js";
import {quizPlan, resumeQuiz, quizInProgress, missedQuestion, reviewEngine, tally} from "../review.js";
import {DAY, schoolDay} from "../mastery.js";

// Typing the meaning inside 智慧測驗. Invented words, none from the real bank.
const rng = seed => () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
const NOW = Date.parse("2026-12-26T05:00:00Z"), KINDS = new Map();
const name = i => "zo" + String.fromCharCode(97 + i % 26, 97 + Math.floor(i / 26)) + "ka";
const digits = "甲乙丙丁戊己庚辛壬癸", gloss = i => "物" + [...String(i)].map(d => digits[d]).join("");
function setup(size, {context = i => i % 2 === 0, cells = i => [gloss(i)], english = name} = {}) {
  const words = Array.from({length: size}, (_, i) => ({id: "w" + i, unitId: "u", english: english(i), partOfSpeech: "n.",
    chineseMeanings: cells(i), source: {material: "m", page: null}, verificationStatus: "unverified"}));
  const bank = {schemaVersion: 1, units: [{id: "u", name: "U", textbook: "B"}], words, quizSettings: {wordSettings: {}, excludedPairs: []}};
  let n = 0;
  const catalog = reconcileCatalog(bank, {sourceKey: "s", complete: true, studyRows: new Map(), kinds: KINDS,
    aliases: new Map(words.map(w => [w.id, w.id])), content: {}, approved: []}, null, () => (++n).toString(16).padStart(32, "0"));
  for (const [i, w] of catalog.words.entries()) if (context(i)) for (const s of w.senses)
    s.examples = [{sentence: "Look at the " + w.english + " now.", exampleId: "e" + i, quizAllowed: true, translation: null}];
  const states = new Map(catalog.words.flatMap(w => w.senses.map(s => [s.senseId, initialState(s.senseId)])));
  return {bank, ctx: {bank, catalog, states, now: NOW}, typed: meaningForSense(bank, {kinds: KINDS})};
}
// Levels and days in every mixture, as a learner has them after some weeks.
function learned(ctx, random, levels) {
  for (const state of ctx.states.values()) {
    const mastery = levels[Math.floor(random() * levels.length)], days = mastery === 3 ? 3 : mastery === 2 ? Math.floor(random() * 3) : 0;
    const tried = new Set(Array.from({length: days}, (_, i) => schoolDay(NOW) - i - (random() < .7 ? 1 : 0)));
    Object.assign(state, {mastery, lastAt: mastery ? new Date(NOW - DAY * random() * 20).toISOString() : null, proof: {tried, days, right: mastery === 3}});
  }
}
const isTyped = q => q.skill === "meaning";
const pairs = questions => questions.filter((q, i) => isTyped(q) && questions[i + 1] && isTyped(questions[i + 1])).length;

// Most senses familiar, then a unit that is half new. New and weak senses are asked first, as
// before, which leaves fewer places there.
for (const [label, levels, low, high] of [["familiar", [1, 2, 2, 2, 3, 3], .2, .3], ["half new", [0, 1, 2, 2, 3, 3], .1, .25]])
test("200 rounds of 20: about a quarter is typed, never two in a row, never an unfamiliar sense, same senses as without, " + label, t => {
  const {ctx, typed} = setup(80), counts = [], kinds = {};
  for (let seed = 1; seed <= 200; seed++) {
    learned(ctx, rng(seed * 7919), levels);
    const ask = extra => planAdaptive(ctx, {unitIds: ["u"], limit: 20, random: rng(seed), ...extra});
    const plain = ask(), plan = ask({typed});
    assert.deepEqual(plan.questions.map(q => q.senseId), plain.questions.map(q => q.senseId));
    assert.deepEqual([plan.mix, plan.drawnWordIds], [plain.mix, plain.drawnWordIds]);
    plan.questions.forEach((q, i) => {
      assert.ok(plan.insights[q.id]);
      const was = plain.questions[i].skill;
      if (!isTyped(q)) return assert.equal(q.skill, was);
      const {mastery, proof} = ctx.states.get(q.senseId);
      assert.ok(mastery >= 2);
      if (mastery === 2 && !["zh-en", "en-zh"].includes(was)) assert.ok(proof.days === 2 && !proof.tried.has(schoolDay(NOW)));
      kinds[was] = (kinds[was] ?? 0) + 1;
    });
    for (const skill of ["spelling", "context-sense"]) {
      const before = plain.questions.filter(q => q.skill === skill).length;
      assert.ok(plan.questions.filter(q => q.skill === skill).length >= Math.ceil(before / 2), skill + " stays");
    }
    assert.equal(pairs(plan.questions), 0);
    assert.equal(new Set(plan.questions.map(q => q.id)).size, 20);
    counts.push(plan.questions.filter(isTyped).length);
  }
  const share = counts.reduce((a, b) => a + b) / 4000;
  t.diagnostic(JSON.stringify({rounds: counts.length, share, fewest: Math.min(...counts), most: Math.max(...counts), replaced: kinds}));
  assert.ok(share >= low && share <= high, "share " + share);
});

test("too few familiar senses, short rounds and a word spelled twice", () => {
  const {ctx, typed} = setup(40);
  const typedIn = (limit, seed = 5) => planAdaptive(ctx, {unitIds: ["u"], limit, typed, random: rng(seed)}).questions.filter(isTyped);
  const set = (mastery, ids) => { for (const id of ids) Object.assign(ctx.states.get(id), {mastery, proof: {tried: new Set(), days: mastery, right: true}}); };
  const ids = [...ctx.states.keys()];
  for (let seed = 1; seed < 20; seed++) assert.equal(typedIn(40, seed).length, 0, "none is familiar");
  set(3, [ids[1]]);
  for (let seed = 1; seed < 20; seed++) assert.deepEqual(typedIn(40, seed).length <= 1, true);
  // One sentence question alone stays one. A choice question may be typed.
  assert.equal(typedIn(40).filter(q => q.senseId !== ids[1]).length, 0);
  set(3, ids);
  const most = size => Math.max(...Array.from({length: 40}, (_, seed) => typedIn(size, seed + 1).length));
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 40].map(most), [0, 0, 1, 1, 1, 1, 2, 2, 2, 3, 10]);
  // Two rows with one spelling: the same prompt must not come twice, nor give away the other.
  const twins = setup(8, {english: i => name(Math.floor(i / 2)), context: () => false});
  for (const state of twins.ctx.states.values()) Object.assign(state, {mastery: 3});
  for (let seed = 1; seed < 20; seed++) assert.equal(planAdaptive(twins.ctx, {unitIds: ["u"], typed: twins.typed, random: rng(seed)}).questions.filter(isTyped).length, 0);
});

test("a right typed answer takes a sense as far as the question it stands for", () => {
  const {ctx, typed} = setup(30), {catalog, bank} = ctx, factory = createSenseFactory({...ctx, strict: false});
  let compared = 0, mastered = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const random = rng(seed * 31), events = [];
    // Histories with many answers on few days too, where only spelling or a sentence raises early.
    for (const word of catalog.words) for (let day = 3, last = Math.floor(random() * 4); day > 3 - last; day--)
      for (let n = Math.ceil(random() * 4); n; n--) {
        const q = factory.build(word.senses[0].senseId, ["zh-en", "en-zh", "spelling"][Math.floor(random() * 3)], random), correct = random() < .9;
        const response = q.skill === "spelling" ? correct ? q.english : "no" : q.options.findIndex(o => o.isCorrect === correct);
        events.push({...recordAnswer(q, response, {sessionId: q.id, mode: "自適應", now: NOW - day * DAY + events.length * 1000}), order: events.length + 1});
      }
    const replay = extra => { const all = extra ? [...events, {...extra, order: events.length + 1}] : events;
      return replaySenses({catalog, events: all, decisions: [], bindings: all.map(e => resolveEvent(e, catalog)).filter(Boolean)}); };
    const ask = more => planAdaptive({...ctx, states: replay()}, {unitIds: ["u"], limit: 20, random: rng(seed), ...more}).questions;
    const plain = ask(), plan = ask({typed});
    for (const [i, q] of plan.entries()) {
      if (!isTyped(q)) continue;
      const was = plain[i], at = {sessionId: "now", mode: "自適應", now: NOW};
      const level = e => replay(e).get(q.senseId).mastery;
      const old = level(recordAnswer(was, was.skill === "spelling" ? was.english : was.options.findIndex(o => o.isCorrect), at)), now = level(recordAnswer(q, q.meaning, at));
      assert.ok(now >= old, `${was.skill} gives ${old}, typing ${now}`);
      compared++; mastered += Number(now === 3);
    }
  }
  assert.ok(compared > 100 && mastered > 20, `${compared} ${mastered}`);
  assert.ok(bank);
});

// One word with three meanings. The round asks for the second one.
function poly() {
  const made = setup(12, {context: () => false, cells: i => i ? [gloss(i)] : ["木屋；v. 奔跑；v. 歌唱"]}), {ctx, typed} = made;
  for (const state of ctx.states.values()) Object.assign(state, {mastery: 2, proof: {tried: new Set(), days: 1, right: true}});
  const [house, run, sing] = ctx.catalog.words[0].senses, build = createSenseFactory({...ctx, strict: false}).build;
  const choice = build(run.senseId, "en-zh", rng(3)), other = build(ctx.catalog.words[1].senses[0].senseId, "zh-en", rng(4));
  return {...made, house, run, sing, choice, other, question: typed(choice)};
}
const CONTEXT = {sessionId: "r", mode: "自適應", now: NOW, elapsedMs: 10};

test("the answer counts for the meaning that was typed, a miss for the one that was chosen", () => {
  const {ctx, question, house, run, sing, choice} = poly();
  assert.deepEqual([question.id, question.senseId, question.prompt], [choice.id, run.senseId, name(0)]);
  const sense = (typed, extra) => { const e = recordAnswer(question, typed, {...CONTEXT, ...extra}); return [e.isCorrect, resolveEvent(readEvent({id: e.id, event: storedEvent(e)}), ctx.catalog).senseId]; };
  assert.deepEqual(sense("木屋"), [true, house.senseId]);
  assert.deepEqual(sense("唱歌", {claim: question.targets.findIndex(t => t.meaning === "歌唱")}), [true, sing.senseId]);
  assert.deepEqual(sense("奔跑"), [true, run.senseId]);
  for (const typed of ["錯的", UNSURE]) assert.deepEqual(sense(typed), [false, run.senseId]);
  // The chosen sense neither rises nor falls.
  const event = {...recordAnswer(question, "木屋", CONTEXT), order: 1};
  const states = replaySenses({catalog: ctx.catalog, events: [event], bindings: [resolveEvent(event, ctx.catalog)], decisions: []});
  assert.deepEqual([house, run, sing].map(s => [states.get(s.senseId).mastery, states.get(s.senseId).proof.days]), [[2, 1], [0, 0], [0, 0]]);
  assert.equal(missedQuestion(question, recordAnswer(question, "錯的", CONTEXT)).senseId, run.senseId, "the practice after the round asks the sense that was missed");
});

test("a mixed round continues with the same kinds of questions, an older one as it was", () => {
  const {bank, ctx, question, other, choice} = poly(), {catalog} = ctx, labels = {mode: "智慧測驗"};
  const make = questions => quizPlan({id: "r", unitId: "u", adaptive: true, senseMode: true, mixed: null, questions, insights: {}, mix: null}, labels);
  const plan = make([other, question]);
  assert.equal(plan.version, 3, "0.19.35 must leave it alone");
  const first = recordAnswer(other, other.options.findIndex(o => o.isCorrect), CONTEXT), saved = {plan: structuredClone(plan), answers: [first]};
  assert.ok(quizInProgress(saved));
  const next = resumeQuiz(saved, structuredClone(bank), catalog, KINDS);
  assert.deepEqual([next.index, next.correctCount, next.adaptive, next.questions[1]], [1, 1, true, structuredClone(question)]);
  const edited = structuredClone(bank);
  edited.words[0].chineseMeanings = ["別的意思"];
  assert.equal(resumeQuiz(saved, edited, catalog, KINDS), null);
  // Saved before this version: nothing is turned into typing.
  const old = make([other, choice]);
  assert.equal(old.version, 1);
  assert.deepEqual(resumeQuiz({plan: old, answers: [first]}, bank, catalog, KINDS).questions.map(q => q.skill), ["zh-en", "en-zh"]);
});

test("in a mixed round only typed questions are named as changed, and the score comes from the stored answers", async () => {
  const {bank, question, other} = poly(), plan = quizPlan({id: "r", unitId: "u", adaptive: true, senseMode: true, questions: [other, question]}, {});
  const rows = new Map(), edited = structuredClone(bank);
  let current = bank;
  const store = {savedQuiz: async () => plan, attempt: async id => rows.get(id), saveQuiz: async () => {}, loadQuiz: async () => null,
    bank: () => current, bankToken: () => JSON.stringify(current), answersTo: async ids => ids.map(id => rows.get(id)).filter(Boolean),
    commit: async ({event}) => { rows.set(event.id, event); }};
  const engine = reviewEngine({withRecords: (_, action) => action(store)}, null);
  await engine.saveQuiz(plan, null, KINDS);
  rows.set(other.id, recordAnswer(other, other.options.findIndex(o => o.isCorrect), CONTEXT));
  const answer = () => engine.quiz(question, "木屋", {...CONTEXT, kinds: KINDS, keep: {plan, held: true, index: 1}}, {id: "r", unitId: "u", totalQuestions: 9, correctCount: 9});
  edited.words[0].chineseMeanings = ["別的意思"];
  current = edited;
  await assert.rejects(answer, e => e.code === "bank-changed" && e.dropped.join() === question.id);
  current = bank;
  const {snapshot, answers} = await answer();
  assert.deepEqual([snapshot.totalQuestions, snapshot.correctCount, answers.length], [2, 2, 1]);
  assert.equal(tally(plan, [...rows.values()]).correctCount, 2);
});
