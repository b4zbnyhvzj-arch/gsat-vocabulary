import test from "node:test";
import assert from "node:assert/strict";
import {makeFixture} from "./sense-fixtures.mjs";
import {initialState, replaySenses, summarizeWord, senseView, adaptiveSummary, SENSE_MASTERY_CONFIG as config} from "../sense-mastery.js";

const {input, ctx} = makeFixture();
const word = input.catalog.words.find(w => w.wordId === "address");
const [a, b, c] = word.senses.map(s => s.senseId);
const before = "2026-12-26T15:59:59.999Z", after = "2026-12-26T16:00:00.000Z";
function answer(order, {senseId = a, rootId = "r"+order, skill = "zh-en", ...extra} = {}) {
  return {id: "e"+order, order, version: 2, wordId: word.wordId, skill, at: before,
    sessionId: "s"+order, mode: "quiz", first: true, attempt: 0, hinted: false, isCorrect: true,
    evidence: {v: 1, senseId, rootId, generation: 1, selectedSenseId: null,
      exampleId: skill === "context-sense" ? "home" : null}, ...extra};
}
const series = (...options) => options.map((opt, i) => answer(i+1, opt));
const replay = (events, decisions = []) => replaySenses({...input, bindings: [], events, decisions});
const state = events => replay(events).get(a);
const miss = {isCorrect: false}, hint = {hinted: true}, context = {skill: "context-sense"};
const five = [{}, {}, {}, {}, {}];
const eight = [...five, {}, context, {at: after}];

test("fixture bindings isolate legacy ambiguity and initialize every active sense", () => {
  assert.ok([config, config.up, config.down].every(Object.isFrozen));
  const states = replaySenses(input);
  assert.equal(states.size, ctx.states.size);
  for (const [id, expected] of ctx.states) {
    const actual = states.get(id);
    assert.deepEqual(actual.history, expected.history);
    assert.equal(actual.wrongStreak, expected.wrongStreak);
    assert.equal(actual.correctStreak, expected.correctStreak);
    if (!expected.history.length) assert.deepEqual(actual, initialState(id));
  }
  assert.equal(states.get(a).unresolvedMistake, true);
  assert.equal(states.get(b).everWrong, false);
});

test("all thresholds, Taiwan midnight and independent demotions", () => {
  const events = series(...eight, miss, miss, miss, miss, miss);
  // The older steps still run and show in the stage. One right answer already gives Lv2.
  const steps = [0, 0, 1, 1, 1, 2, 2, 2, 3, 2, 2, 1, 1, 0];
  const expected = [0, 2, 2, 2, 2, 2, 2, 2, 3, 2, 2, 1, 1, 0];
  const other = answer(20, {senseId: b, at: after});
  expected.forEach((level, i) => {
    const states = replay([other, ...events.slice(0, i).reverse()]);
    const current = states.get(a);
    assert.equal(current.mastery, level, "after "+i);
    assert.deepEqual(states.get(b), replay([other]).get(b));
    if (steps[i] !== steps[i-1]) {
      assert.deepEqual(current.stage, initialState(a).stage);
      assert.equal(current.correctStreak + current.wrongStreak, 0);
    }
  });
});

test("Lv2 needs both dates and unhinted context within this stage", () => {
  assert.equal(state(series(...five, {}, context, {}, {})).mastery, 2);
  const events = series(context, {}, {}, {}, {}, {}, {}, {at: after}, {...hint, ...context});
  assert.equal(state(events).mastery, 2);
  assert.equal(state([...events, answer(10, context)]).mastery, 3);
  assert.equal(replay(events.map(e => answer(e.order, {senseId: c, at: e.at}))).get(c).mastery, 2);
});

test("Lv0 accumulates, Lv1 needs consecutive hits, hinted hits break both streaks", () => {
  for (const interruption of [miss, hint]) {
    const base = [{}, miss, {}, {}, {}, interruption, {}, {}];
    assert.equal(state(series(...base)).correctStreak, 2);
    assert.equal(state(series(...base, {})).stage.hits, 0, "a step up starts over");
    assert.equal(state(series(...base, {})).mastery, 2);
  }
  const current = state(series({}, {}, miss, hint, {...hint, ...miss}));
  assert.equal(current.mastery, 2);
  assert.equal(current.stage.misses, 1);
  assert.equal(current.stage.hits, 0);
});

test("retries correct the mistake without grading twice, duplicates count once", () => {
  const events = series({}, {}, miss, {...miss, attempt: 1}, {...hint, first: false});
  const current = state([...events, events[2]]);
  assert.equal(current.mastery, 2);
  assert.equal(current.wrongStreak, 1);
  assert.equal(current.everWrong, true);
  assert.equal(current.unresolvedMistake, false);
  assert.deepEqual(current.history, events.map(e => e.id));
  assert.deepEqual(current.hintIds, ["e5"]);
  assert.deepEqual(current.bySkill["zh-en"], {correct: 3, wrong: 2, hinted: 1});
  assert.equal(current.lastAt, before);
  assert.equal(state(series({}, {attempt: 1}, {first: false})).stage.hits, 1);
});

test("root and session limits include hinted first answers and daily directions", () => {
  const round = {sessionId: "same"}, reverse = {...round, skill: "en-zh"};
  assert.equal(state(series({...round, ...hint}, reverse)).mastery, 0);
  assert.equal(state(series({...round, ...hint}, reverse, {})).stage.hits, 1);
  assert.equal(state(series({}, {rootId: "r1"})).stage.hits, 1);
  const daily = series(round, round, reverse, reverse).map(e => ({...e, mode: "daily"}));
  assert.equal(state(daily).mastery, 2);
  assert.equal(state(daily).stage.hits, 0);
  assert.equal(state(daily).correctCount, 4);
  assert.equal(replay(series(round, {...round, senseId: b})).get(b).stage.hits, 1);
});

test("legacy tie order, invalid bindings, drill and cloze", () => {
  const events = series({mode: "drill"}, {skill: "cloze"}, {sessionId: " "},
    {senseId: "unknown"}, {wordId: "apple"});
  const old = ["z", "a"].map(id => ({...input.events[0], id}));
  const current = replaySenses({...input, events: [...events, ...old],
    bindings: old.map(e => ({eventId: e.id, senseId: a, reason: "exact"}))}).get(a);
  assert.deepEqual(current.history, ["a", "z", "e1", "e2", "e3"]);
  assert.equal(current.stage.hits, 0);
  assert.equal(current.stage.misses, 0);
});

test("confirmation follows its sequence, later wrong answers revoke it only for that sense", () => {
  const decisions = [
    {sequence: 1, order: 2, familiar: true, senseId: a},
    {sequence: 1, order: 1, familiar: false, senseId: a},
    {sequence: 0, order: 1, familiar: true, senseId: b}
  ];
  assert.equal(replay(series(miss), decisions).get(a).familiar, true);
  const states = replay(series(miss, miss, {}), decisions);
  assert.equal(states.get(a).familiar, false);
  assert.equal(states.get(b).familiar, true);
});

test("word summary uses weakest active sense, including missing states", () => {
  const states = new Map([[a, {mastery: 3}], [b, {mastery: 3}]]);
  for (const [level, category] of ["strengthen", "strengthen", "consolidating", "mastered"].entries()) {
    if (level) states.set(c, {mastery: level});
    assert.deepEqual(summarizeWord(word, states), {level, category, total: 3, mastered: level === 3 ? 3 : 2});
  }
  assert.deepEqual(summarizeWord({senses: []}, states), {level: null, category: null, total: 0, mastered: 0});
});

test("without a context sentence, unhinted spelling closes Lv3, and later examples never undo it", () => {
  const spelling = {skill: "spelling"};
  const run = (log, ...options) => {
    const catalog = structuredClone(input.catalog);
    catalog.map.entries.find(e => e.senseId === c).contextGenerations = log;
    return replaySenses({...input, catalog, bindings: [], decisions: [],
      events: series(...options.map(o => ({...o, senseId: c})))}).get(c);
  };
  const promoted = [...five, {}, spelling, {at: after}];
  assert.equal(run([], ...promoted).mastery, 3);
  assert.equal(run([], ...five, {}, {}, {at: after}).mastery, 2);
  assert.equal(run([], ...five, {}, {...spelling, ...hint}, {at: after}, {at: after}).mastery, 2);
  assert.equal(run([], ...five, {}, spelling, {}).mastery, 2, "one day is not enough");
  // The answers above belong to generation 1.
  assert.equal(run(undefined, ...promoted).mastery, 2, "v0.17.0 catalog without a log keeps the old rule");
  assert.equal(run([2], ...promoted).mastery, 3, "example added later");
  assert.equal(run([0], ...promoted).mastery, 2, "example existed at the time");
  assert.equal(run([0, 1], ...promoted).mastery, 3, "example removed before");
  const late = {at: after, evidence: {v: 1, senseId: c, rootId: "late", generation: 2, selectedSenseId: null, exampleId: null}};
  assert.equal(run([2], ...five, {}, {}, {...spelling, ...late}).mastery, 2, "new rule from generation 2");
});

test("senseView numbers senses and separates untested from Lv0", () => {
  const states = replay(series({}, {}, {senseId: b, ...miss}));
  const view = senseView(word, states);
  assert.deepEqual({...view, senses: view.senses.map(s => [s.senseId, s.index, s.level, s.tested])},
    {isPolysemous: true, total: 3, mastered: 0, level: 0, senses: [[a, 1, 2, true], [b, 2, 0, true], [c, 3, 0, false]]});
  assert.deepEqual(view.senses[1], {senseId: b, index: 2, pos: "v.", meaningZh: "處理、應對", level: 0, tested: true});
  assert.equal(senseView(input.catalog.words[1], undefined).isPolysemous, false);
  assert.deepEqual(senseView({kind: "legacy", senses: []}), {isPolysemous: false, total: 0, mastered: 0, level: null, senses: []});
});

test("adaptiveSummary reports each answered sense once by direction", () => {
  const map = levels => new Map([a, b, c].map((id, i) => [id, {mastery: levels[i]}]));
  const answers = [a, b, a, c].map((senseId, i) => answer(i+1, {senseId}));
  const row = (senseId, from, to) => ({wordId: word.wordId, senseId, from, to});
  assert.deepEqual(adaptiveSummary(map([0, 2, 1]), map([1, 1, 1]), answers),
    {up: [row(a, 0, 1)], down: [row(b, 2, 1)], same: [row(c, 1, 1)]});
  assert.deepEqual(adaptiveSummary(new Map(), new Map(), []), {up: [], down: [], same: []});
});
