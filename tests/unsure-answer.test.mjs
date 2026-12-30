import test from "node:test";
import assert from "node:assert/strict";
import {UNSURE, UNSURE_TEXT, recordAnswer, readEvent, exportRow, acceptedByService, acceptedWithBlanks, requestBatch} from "../learning-record.js";
import {masteryIndex, mastery, DAY} from "../mastery.js";
import {schedule} from "../review-scheduler.js";
import {confusions} from "../confusion.js";
import {replaySenses} from "../sense-mastery.js";
import {nextSession} from "../review-session.js";
import {makeFixture} from "./sense-fixtures.mjs";

const now = Date.parse("2026-12-20T02:00:00Z");
const sid = n => "s_" + String(n).padStart(32, "0");
const options = ["a", "b", "c", "d"].map((id, i) => ({wordId: id, senseId: sid(i), text: "text " + id, isCorrect: i === 0}));
const question = (id = "q", extra = {}) => ({id, wordId: "a", unitId: "u", skill: "zh-en", meaning: "義", prompt: "義",
  partOfSpeech: "n.", english: "a", attempt: 0, options, ...extra});
const answer = (q, response, extra = {}) => recordAnswer(q, response, {sessionId: q.id, mode: "基礎", now, ...extra});

test("an unsure answer is never correct and is never recorded as a chosen option", () => {
  for (const q of [question(), question("q", {senseId: sid(0), rootId: "q", generation: 1}),
    question("q", {options: [options[1], options[0], options[2], options[3]]})]) {
    const e = answer(q, UNSURE);
    assert.equal(e.isCorrect, false);
    assert.equal(e.unsure, true);
    assert.equal(e.selectedWordId, null);
    assert.equal(e.correctAnswer, "text a");
    if (e.evidence) assert.equal(e.evidence.selectedSenseId, null);
    assert.deepEqual(readEvent({id: e.id, event: e}), e);
    // A rolled-back version ignores the flag. It must still read a wrong answer.
    const {unsure, ...old} = e;
    assert.equal(readEvent({id: e.id, event: old}).isCorrect, false);
    assert.notEqual(old.position, old.correct);
    assert.equal(old.choices[old.position], old.userAnswer);
    assert.deepEqual(confusions([e], () => assert.fail("unsure is not a confusion")), []);
    for (const forged of [{isCorrect: true}, {unsure: false}, {selectedWordId: "b"}])
      assert.equal(readEvent({id: e.id, event: {...e, ...forged}}), null);
  }
  assert.equal("unsure" in answer(question(), 1), false);
});

test("typing the word unsure in a spelling question stays an ordinary answer", () => {
  const q = question("q", {skill: "spelling", options: [], english: "unsure"});
  const e = answer(q, "unsure");
  assert.equal(e.isCorrect, true);
  assert.equal(e.unsure, undefined);
});

test("the exported row names no option, so only the newer sync service receives it", () => {
  const row = exportRow(answer(question(), UNSURE), "alias");
  assert.equal(row.length, 15);
  assert.deepEqual([row[8], row[9], row[10], row[12]], [null, UNSURE_TEXT, 1, false]);
  assert.equal(acceptedByService(row), false);
  assert.equal(acceptedWithBlanks(Object.assign([...row], {0:"b".repeat(32)})), true);
  assert.equal(acceptedByService(exportRow(answer(question(), 1))), true);
});

test("unsure moves mastery and the schedule exactly like a wrong answer, one step at most", () => {
  const rights = n => Array.from({length: n}, (_, i) => answer(question("r" + i), 0, {now: now - (n - i) * DAY}));
  for (const [n, from, to] of [[0, 0, 0], [1, 2, 2], [6, 3, 2]]) {
    const before = rights(n).map((e, i) => ({...e, order: i + 1}));
    const level = events => mastery([...masteryIndex(events).values()][0]).level;
    assert.equal(before.length ? level(before) : 0, from);
    const unsure = {...answer(question(), UNSURE), order: n + 1}, wrong = {...answer(question(), 1), order: n + 1};
    assert.equal(level([...before, unsure]), to);
    assert.equal(level([...before, wrong]), to);
  }
  assert.deepEqual(schedule(undefined, answer(question(), UNSURE)), schedule(undefined, answer(question(), 1)));

  const {input} = makeFixture(), word = input.catalog.words.find(w => w.wordId === "apple"), {senseId} = word.senses[0];
  const run = (rightCount, response) => {
    const opts = options.map((o, i) => i ? o : {...o, wordId: "apple", senseId});
    const make = (id, r, i) => ({...answer(question(id, {wordId: "apple", senseId, rootId: id, generation: 1, options: opts}), r,
      {now: now + i * DAY}), order: i + 1});
    const events = Array.from({length: rightCount}, (_, i) => make("r" + i, 0, i));
    events.push(make("last", response, rightCount));
    return replaySenses({catalog: input.catalog, events, bindings: [], decisions: []}).get(senseId);
  };
  for (const n of [0, 1, 2, 5]) {
    const unsure = run(n, UNSURE);
    assert.deepEqual(unsure, run(n, 1));
    assert.ok(unsure.unresolvedMistake && unsure.everWrong);
    assert.ok(unsure.mastery <= run(n, 0).mastery);
  }
});

test("a review asks an unsure question again and refuses a second answer to the same one", () => {
  const session = {version: 1, id: "s", mode: "smart", status: "active", retries: 1, index: 0, answers: [], initial: 1,
    questions: [question()]};
  const e = answer(session.questions[0], UNSURE, {sessionId: "s", mode: "smart"});
  const next = nextSession(session, e);
  assert.equal(next.questions.length, 2);
  assert.equal(next.questions[1].attempt, 1);
  assert.equal(next.status, "active");
  assert.throws(() => nextSession(next, e), /作答進度已變更/);
  // Reloading a saved session restores the same record.
  assert.deepEqual(JSON.parse(JSON.stringify(next)).answers[0], e);
});

test("a backfill batch stays within the service's request limit and skips a row that never fits", () => {
  const LIMIT = 1500000, body = batch => JSON.stringify({key:"a".repeat(64), op:"append", events:batch.map(x => x.row)}).length;
  const item = (i, answer) => ({id:i, row:[i.toString(16).padStart(32,"0"),"2026-12-26T01:02:03.000Z",900,"基礎","u","w","題",
    JSON.stringify(["a","b",answer,"d"]),null,UNSURE_TEXT,3,answer,false,false,"w"]});
  const long = Array.from({length:60}, (_, i) => item(i, "長".repeat(16000)));
  assert.ok(long.every(x => acceptedWithBlanks(x.row)) && body(long.slice(0,50)) > LIMIT);
  let rest = long; const sent = [];
  while (rest.length) {
    const batch = requestBatch(rest);
    assert.ok(batch.length && batch.length <= 50 && body(batch) <= LIMIT);
    assert.deepEqual(batch, rest.slice(0, batch.length));
    if (batch.length < rest.length && batch.length < 50) assert.ok(body(rest.slice(0, batch.length + 1)) > LIMIT);
    sent.push(...batch); rest = rest.slice(batch.length);
  }
  assert.deepEqual(sent, long);
  // The limit itself is allowed, one character less is not.
  const three = [item(1,"c"), item(2,'c"\n'), item(3,"c")];
  assert.equal(requestBatch(three, body(three)).length, 3);
  assert.equal(requestBatch(three, body(three) - 1).length, 2);
  // A row that cannot go even alone is passed over wherever it stands.
  const limit = body(three), huge = item(9, "x".repeat(2000));
  assert.deepEqual(requestBatch([huge, ...three], limit), three);
  assert.deepEqual(requestBatch([three[0], huge, three[1]], limit), three.slice(0,2));
  assert.deepEqual(requestBatch([huge], limit), []);
  assert.equal(requestBatch(Array.from({length:60}, (_, i) => item(i,"c"))).length, 50);
});
