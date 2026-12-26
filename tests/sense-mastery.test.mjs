import test from "node:test";
import assert from "node:assert/strict";
import {makeFixture} from "./sense-fixtures.mjs";
import {initialState, replaySenses, summarizeWord, SENSE_MASTERY_CONFIG as config} from "../sense-mastery.js";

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
  const expected = [0, 0, 1, 1, 1, 2, 2, 2, 3, 2, 2, 1, 1, 0];
  const other = answer(20, {senseId: b, at: after});
  expected.forEach((level, i) => {
    const states = replay([other, ...events.slice(0, i).reverse()]);
    const current = states.get(a);
    assert.equal(current.mastery, level, "after "+i);
    assert.deepEqual(states.get(b), replay([other]).get(b));
    if (level !== expected[i-1]) {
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
    assert.equal(state(series(...base)).mastery, 1);
    assert.equal(state(series(...base, {})).mastery, 2);
  }
  const current = state(series({}, {}, miss, hint, {...hint, ...miss}));
  assert.equal(current.mastery, 1);
  assert.equal(current.stage.misses, 1);
  assert.equal(current.stage.hits, 0);
});

test("retries correct the mistake without grading twice, duplicates count once", () => {
  const events = series({}, {}, miss, {...miss, attempt: 1}, {...hint, first: false});
  const current = state([...events, events[2]]);
  assert.equal(current.mastery, 1);
  assert.equal(current.wrongStreak, 1);
  assert.equal(current.everWrong, true);
  assert.equal(current.unresolvedMistake, false);
  assert.deepEqual(current.history, events.map(e => e.id));
  assert.deepEqual(current.hintIds, ["e5"]);
  assert.deepEqual(current.bySkill["zh-en"], {correct: 3, wrong: 2, hinted: 1});
  assert.equal(current.lastAt, before);
  assert.equal(state(series({}, {attempt: 1}, {first: false})).mastery, 0);
});

test("root and session limits include hinted first answers and daily directions", () => {
  const round = {sessionId: "same"}, reverse = {...round, skill: "en-zh"};
  assert.equal(state(series({...round, ...hint}, reverse, {})).mastery, 0);
  assert.equal(state(series({}, {rootId: "r1"})).mastery, 0);
  const daily = series(round, round, reverse, reverse).map(e => ({...e, mode: "daily"}));
  assert.equal(state(daily).mastery, 1);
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
