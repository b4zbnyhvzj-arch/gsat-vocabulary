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
const on = day => ({at: new Date(Date.parse(after) + day * 86400000).toISOString()});

test("fixture bindings isolate legacy ambiguity and initialize every active sense", () => {
  assert.ok(Object.isFrozen(config));
  const states = replaySenses(input);
  assert.equal(states.size, ctx.states.size);
  for (const [id, expected] of ctx.states) {
    const actual = states.get(id);
    assert.deepEqual(actual.history, expected.history);
    assert.equal(actual.mastery, expected.mastery);
    assert.deepEqual(actual.proof, expected.proof);
    if (!expected.history.length) assert.deepEqual(actual, initialState(id));
  }
  assert.equal(states.get(a).unresolvedMistake, true);
  assert.equal(states.get(b).everWrong, false);
});

test("three right Taiwan days in any kind of question, whatever the gaps between them", () => {
  const events = series({}, {at: after}, {...on(40), ...context}, {...on(41), ...miss}, {...on(42), ...miss}, {...on(43), skill: "spelling"});
  const other = answer(20, {senseId: b, at: after});
  [0, 1, 2, 3, 2, 2, 3].forEach((level, i) => {
    const states = replay([other, ...events.slice(0, i).reverse()]);
    assert.equal(states.get(a).mastery, level, "after "+i);
    assert.deepEqual(states.get(b), replay([other]).get(b));
  });
  for (const skill of ["zh-en", "en-zh", "spelling", "context-sense"])
    assert.equal(state(series({...on(0), skill}, {...on(1), skill}, {...on(2), skill})).mastery, 3, skill);
});

test("only the first valid answer of a day counts, right or wrong", () => {
  assert.equal(state(series({}, {}, {}, {})).mastery, 1, "one day");
  assert.equal(state(series(miss, {}, {})).mastery, 0, "a miss first uses up the day");
  const ready = [on(0), on(1), on(2)];
  assert.equal(state(series(...ready, {...on(2), ...miss})).mastery, 3, "a later miss that day");
  assert.equal(state(series(...ready, {...on(3), ...miss}, on(3))).mastery, 2, "right again the same day");
  assert.equal(state(series(...ready, {...on(3), ...miss}, on(3), on(4))).mastery, 3, "right on another day");
  assert.equal(state(series({...on(0), ...hint}, on(0), on(1), {...on(2), ...hint, ...miss}, on(2))).mastery, 3, "hinted answers use no day");
});

test("a miss before Lv3 keeps the days already earned", () => {
  const rows = [on(0), {...on(1), ...miss}, on(2), {...on(3), ...miss}, {...on(4), ...miss}, on(5)];
  assert.deepEqual(rows.map((_, i) => state(series(...rows.slice(0, i + 1))).mastery), [1, 1, 2, 2, 2, 3]);
});

test("retries correct the mistake without grading twice, duplicates count once", () => {
  const events = series({}, {}, miss, {...miss, attempt: 1}, {...hint, first: false});
  const current = state([...events, events[2]]);
  assert.equal(current.mastery, 1);
  assert.equal(current.everWrong, true);
  assert.equal(current.unresolvedMistake, false);
  assert.deepEqual(current.history, events.map(e => e.id));
  assert.deepEqual(current.hintIds, ["e5"]);
  assert.deepEqual(current.bySkill["zh-en"], {correct: 3, wrong: 2, hinted: 1});
  assert.equal(current.lastAt, before);
  assert.equal(state(series({}, {attempt: 1}, {first: false})).mastery, 1);
});

test("root and session limits, on separate days, include hinted first answers and daily directions", () => {
  const round = {sessionId: "same"}, reverse = {...round, skill: "en-zh"};
  assert.equal(state(series({...round, ...hint}, {...reverse, ...on(1)})).mastery, 0);
  assert.equal(state(series({}, {rootId: "r1", ...on(1)})).mastery, 1);
  const daily = series(round, {...round, ...on(1)}, {...reverse, ...on(2)}, {...reverse, ...on(3)}).map(e => ({...e, mode: "daily"}));
  assert.equal(state(daily).mastery, 2);
  assert.equal(state(daily).correctCount, 4);
  assert.equal(replay(series(round, {...round, senseId: b})).get(b).mastery, 1);
});

test("legacy tie order, invalid bindings, drill and cloze", () => {
  const events = series({mode: "drill"}, {skill: "cloze"}, {sessionId: " "},
    {senseId: "unknown"}, {wordId: "apple"});
  const old = ["z", "a"].map(id => ({...input.events[0], id}));
  const current = replaySenses({...input, events: [...events, ...old],
    bindings: old.map(e => ({eventId: e.id, senseId: a, reason: "exact"}))}).get(a);
  assert.deepEqual(current.history, ["a", "z", "e1", "e2", "e3"]);
  assert.deepEqual(current.proof, initialState(a).proof);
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

test("senseView numbers senses and separates untested from Lv0", () => {
  const states = replay(series({}, {}, {senseId: b, ...miss}));
  const view = senseView(word, states);
  assert.deepEqual({...view, senses: view.senses.map(s => [s.senseId, s.index, s.level, s.tested])},
    {isPolysemous: true, total: 3, mastered: 0, level: 0, senses: [[a, 1, 1, true], [b, 2, 0, true], [c, 3, 0, false]]});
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
