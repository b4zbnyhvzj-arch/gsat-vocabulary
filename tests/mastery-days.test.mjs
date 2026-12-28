import test from "node:test";
import assert from "node:assert/strict";
import {DAY} from "../mastery.js";
import {analyze, reviewEngine} from "../review.js";
import {replaySenses, summarizeWord} from "../sense-mastery.js";
import {reconcileCatalog, resolveEvent, SENSE_RENAMES} from "../sense-model.js";
import {createQuiz} from "../quiz.js";
import {recordAnswer} from "../learning-record.js";
import {questionSource, summary} from "../review-session.js";
import {makeFixture, makeRealFixture, makeV017Catalog} from "./sense-fixtures.mjs";

const start = Date.parse("2026-01-01T02:00:00Z");
// Both views of the same answers: the word report behind unit progress and the sense states.
function views(bank, source, prior = null) {
  let n = 0;
  const catalog = reconcileCatalog(bank, source, prior, () => (++n).toString(16).padStart(32, "0"));
  return {catalog, read(events) {
    const bindings = events.map(e => resolveEvent(e, catalog)).filter(Boolean);
    const states = replaySenses({catalog, events, bindings, decisions: []});
    const report = analyze(bank, [], events, start + 400 * DAY, catalog);
    return {states, item: id => report.items.find(i => i.wordId === id),
      word: id => report.items.find(i => i.wordId === id).level,
      senses: id => summarizeWord(catalog.words.find(w => w.wordId === id), states).level};
  }};
}
let id = 0;
const answer = (wordId, partOfSpeech, meaning, day, extra = {}) => ({id: "a" + ++id, order: id, version: 2, wordId,
  partOfSpeech, meaning, skill: "zh-en", sessionId: "s" + id, mode: "基礎", first: true, attempt: 0, hinted: false,
  isCorrect: true, at: new Date(start + day * DAY).toISOString(), ...extra});
const smart = (sense, day, extra) => answer(sense.wordId, sense.pos, sense.meaningZh, day, {mode: "智慧", ...extra,
  evidence: {v: 1, senseId: sense.senseId, rootId: "a" + (id + 1), generation: 1, selectedSenseId: null, exampleId: null}});

test("a word is mastered after three right days in both views, in any mix of quizzes", () => {
  const {bank, source} = makeFixture(), {catalog, read} = views(bank, source);
  const apple = catalog.words.find(w => w.wordId === "apple").senses[0];
  const rows = [answer("apple", "n.", "蘋果", 0), answer("apple", "n.", "蘋果", 9, {skill: "spelling", mode: "拼字"}),
    smart(apple, 10, {skill: "en-zh"}), smart(apple, 11, {isCorrect: false}), answer("apple", "n.", "蘋果", 11), answer("apple", "n.", "蘋果", 30, {mode: "daily", skill: "en-zh"})];
  assert.deepEqual(rows.map((_, i) => read(rows.slice(0, i + 1)).word("apple")), [2, 2, 3, 2, 2, 3]);
  assert.deepEqual(rows.map((_, i) => read(rows.slice(0, i + 1)).senses("apple")), [1, 2, 3, 2, 2, 3]);
  const {item} = read(rows.slice(0, 3));
  assert.deepEqual(item("apple").abilities.map(a => a.mastery.level), [3, 3, 3], "no direction holds it back");
});

test("drills, retests, hints and cloze never count as a day", () => {
  const {bank, source} = makeFixture(), {read} = views(bank, source);
  for (const extra of [{mode: "drill"}, {first: false, attempt: 1}, {hinted: true}, {skill: "cloze", mode: "進階"}]) {
    const got = read([0, 1, 2, 3].map(day => answer("apple", "n.", "蘋果", day, extra)));
    assert.ok(got.word("apple") < 3 && got.senses("apple") === 0, JSON.stringify(extra));
    const lost = read([...[0, 1, 2].map(day => answer("apple", "n.", "蘋果", day)), answer("apple", "n.", "蘋果", 5, {...extra, isCorrect: false})]);
    assert.deepEqual([lost.word("apple"), lost.senses("apple")], [3, 3], "a miss there takes nothing: " + JSON.stringify(extra));
  }
});

test("a cell with several meanings: the whole cell counts for each, one meaning only for itself", () => {
  const {bank, source} = makeRealFixture(), {catalog, read} = views(bank, source);
  const cell = bank.words.find(w => w.id === "scheme").chineseMeanings[0];
  const senses = catalog.words.find(w => w.wordId === "scheme").senses;
  assert.equal(senses.length, 3);
  const whole = [0, 1].map(day => answer("scheme", "n.", cell, day));
  const two = read(whole);
  assert.deepEqual(senses.map(s => two.states.get(s.senseId).mastery), [2, 2, 2]);
  assert.ok(senses.every(s => !two.states.get(s.senseId).everWrong && !two.states.get(s.senseId).history.length), "no answer is assigned to one sense");
  const some = read([...whole, smart(senses[0], 2), smart(senses[1], 2)]);
  assert.deepEqual([some.word("scheme"), some.senses("scheme")], [2, 2], "one meaning is still missing");
  const all = [...whole, ...senses.map(s => smart(s, 2, {sessionId: "same"}))];
  assert.deepEqual([read(all).word("scheme"), read(all).senses("scheme")], [3, 3]);
  const missed = read([...all, answer("scheme", "n.", cell, 3, {isCorrect: false})]);
  assert.deepEqual([missed.word("scheme"), missed.senses("scheme")], [2, 2]);
  assert.ok(senses.every(s => !missed.states.get(s.senseId).everWrong), "a missed cell does not name the missed meaning");
});

test("a labelled cell, asked by an ordinary quiz, counts in both views", () => {
  const {bank, source} = makeFixture();
  bank.words.find(w => w.id === "apple").chineseMeanings = ["n. 蘋果"];
  const {read} = views(bank, source), ask = questionSource(bank);
  const events = [0, 1, 2].map(day => {
    const q = ask(createQuiz(bank.words, "u", {quizSettings: bank.quizSettings}).find(q => q.wordId === "apple"), "zh-en");
    return {...recordAnswer(q, q.options.findIndex(o => o.isCorrect), {sessionId: "q" + day, mode: "基礎", now: start + day * DAY}), order: day + 1};
  });
  assert.equal(events[0].meaning, "n. 蘋果");
  assert.deepEqual([read(events).word("apple"), read(events).senses("apple")], [3, 3]);
  assert.equal(analyze(bank, [], events).items.find(i => i.wordId === "apple").level, 3, "and before there is a catalog");
});

test("answers on a merged sense count for the senses it was split into, in both views", () => {
  const {bank, source} = makeRealFixture(), old = makeV017Catalog(bank, source);
  const merged = old.words.find(w => w.wordId === "entry").senses[0];
  const rows = [0, 1, 2].map(day => smart(merged, day));
  const {catalog, read} = views(bank, source, old.map), {length} = catalog.words.find(w => w.wordId === "entry").senses;
  assert.equal(length, 3);
  assert.deepEqual([read(rows).word("entry"), read(rows).senses("entry")], [3, 3]);
  const lost = read([...rows, smart(merged, 3, {isCorrect: false})]);
  assert.deepEqual([lost.word("entry"), lost.senses("entry")], [2, 2]);
});

test("a reworded sense and a phrase with several cells count alike in both views", () => {
  const {bank, source} = makeFixture(), apple = bank.words.find(w => w.id === "apple");
  const [, pos, before, , after] = SENSE_RENAMES.find(([english]) => english === "facility");
  Object.assign(apple, {english: "facility", partOfSpeech: pos, chineseMeanings: [before]});
  bank.words.find(w => w.id === "look up").chineseMeanings = ["查閱", "好轉；拜訪"];
  const old = reconcileCatalog(bank, source, null);
  apple.chineseMeanings = [after];
  const {read} = views(bank, source, old.map);
  const got = read([0, 1, 2].flatMap(day => [answer("apple", pos, before, day), answer("look up", "phr.", "查閱", day)]));
  for (const id of ["apple", "look up"]) assert.deepEqual([got.word(id), got.senses(id)], [3, 3], id);
});

test("days and the last answer follow the time of the answers, not the order they were stored", () => {
  const {bank, source} = makeFixture(), {read} = views(bank, source);
  const at = (day, extra) => answer("apple", "n.", "蘋果", day, extra), miss = {isCorrect: false};
  const levels = rows => [read(rows).word("apple"), read(rows).senses("apple")];
  assert.deepEqual(levels([at(0), at(1), at(2), at(5, miss), at(4)]), [2, 2], "day 4 stored after the miss of day 5");
  assert.deepEqual(levels([at(0), at(1), at(2), at(5.2), at(5.1, miss)]), [2, 2], "an earlier miss stored later that day");
  assert.deepEqual(levels([at(0), at(1), at(2), at(5.2, miss), at(5.1)]), [3, 3], "an earlier right answer stored later");
  const rows = [at(2), at(0), at(1)];
  assert.deepEqual(levels(rows), [3, 3]);
});

test("the result of a review reads the same senses", () => {
  const {bank, source} = makeRealFixture(), {catalog} = views(bank, source);
  const {senses} = catalog.words.find(w => w.wordId === "scheme");
  const rows = [0, 1, 2].flatMap(day => senses.map(s => smart(s, day)));
  const last = {...answer("scheme", "n.", bank.words.find(w => w.id === "scheme").chineseMeanings[0], 3), schedule: {due: 0}};
  const done = summary({id: last.sessionId, answers: [last]}, [...rows, last], catalog);
  assert.deepEqual([done.targets[0].level, done.unmastered.length], [3, 0]);
});

test("both views agree on mastered for random histories", () => {
  let seed = 7;
  const random = n => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) % n;
  let mastered = 0;
  const labelled = () => {
    const f = makeFixture();
    for (const [id, cell] of [["apple", "n. 蘋果"], ["river", "河流；n. 江"]]) f.bank.words.find(w => w.id === id).chineseMeanings = [cell];
    return f;
  };
  for (const fixture of [makeFixture, makeRealFixture, labelled]) {
    const {bank, source} = fixture(), {catalog, read} = views(bank, source);
    const words = bank.words.filter(w => w.partOfSpeech !== "phr.");
    for (let round = 0; round < 60; round++) {
      const events = [];
      for (let day = 0; day < 9; day++) for (const word of words) for (let k = random(3); k; k--) {
        const {senses} = catalog.words.find(w => w.wordId === word.id);
        const extra = {isCorrect: random(4) > 0, hinted: random(9) === 0, skill: ["zh-en", "en-zh", "spelling"][random(3)]};
        if (random(2)) events.push(smart(senses[random(senses.length)], day, extra));
        else {
          const sense = word.senses?.[random(word.senses.length)] ?? {partOfSpeech: word.partOfSpeech, meaning: word.chineseMeanings[0]};
          events.push(answer(word.id, sense.partOfSpeech, sense.meaning, day, extra));
        }
      }
      // Half of the rounds are stored out of order.
      if (round % 2) for (let i = events.length - 1; i; i--) {
        const j = random(i + 1);
        [events[i], events[j]] = [events[j], events[i]];
      }
      events.forEach((e, i) => { e.order = i + 1; });
      const got = read(events), cold = analyze(bank, [], events);
      for (const {id} of words) {
        assert.equal(cold.items.find(i => i.wordId === id).level === 3, got.word(id) === 3, "without a catalog: " + id);
        assert.equal(got.word(id) === 3, got.senses(id) === 3, id + " in round " + round);
        mastered += got.word(id) === 3;
      }
    }
  }
  assert.ok(mastered > 50, "enough mastered words to mean something: " + mastered);
});

test("the word engine follows the stored catalog, and goes on without it when it cannot be read", async () => {
  const {bank, source} = makeRealFixture(), old = makeV017Catalog(bank, source), {catalog} = views(bank, source, old.map);
  const merged = old.words.find(w => w.wordId === "entry").senses[0];
  const rows = [0, 1, 2].map(day => smart(merged, day));
  let generation = null, broken = false, reads = 0;
  const store = {mistakes: () => [], history: async () => rows, sequence: async () => 3,
    senseGeneration: async () => { if (broken) throw Error("unreadable"); return generation; },
    senseCatalog: async g => { reads++; return g === 1 ? old : catalog; }};
  const engine = reviewEngine({withRecords: (_, action) => action(store)}, null);
  const level = async () => (await engine.query(bank)).items.find(i => i.wordId === "entry").level;
  assert.equal(await level(), 3);
  for (generation of [1, 2, 2]) assert.equal(await level(), 3);
  assert.equal(reads, 2, "each generation is read once");
  broken = true;
  assert.equal(await level(), 3);
  broken = false;
  assert.equal(await level(), 3);
  assert.equal(reads, 2, "the unreadable moment is not remembered");
});

test("a meaning added or removed while the migration waits already counts for the whole word", async () => {
  const miss = {isCorrect: false};
  for (const [name, cells, stale, migrated] of [
    ["another cell", ["蘋果", "蘋果樹"], 2, 2], ["the same cell", ["蘋果；蘋果樹"], 2, 2],
    ["a label only", ["n. 蘋果"], 3, 3], ["unchanged", ["蘋果"], 3, 3]]) {
    const {bank, source} = makeFixture(), old = reconcileCatalog(bank, source, null);
    const rows = [0, 1, 2].map(day => answer("apple", "n.", "蘋果", day));
    bank.words.find(w => w.id === "apple").chineseMeanings = cells;
    const next = reconcileCatalog(bank, source, old.map);
    let generation = 1, sequence = 0;
    const engine = reviewEngine({withRecords: (_, action) => action({mistakes: () => [], history: async () => rows,
      sequence: async () => ++sequence, senseGeneration: async () => generation, senseCatalog: async g => g === 1 ? old : next})}, null);
    const item = async () => (await engine.query(bank)).items.find(i => i.wordId === "apple");
    assert.equal((await item()).level, stale, name + ", old catalog");
    generation = 2;
    assert.equal((await item()).level, migrated, name + ", new catalog");
    if (stale === 3) continue;
    // The new meaning can be learned before and after the migration alike.
    rows.push(...[3, 4, 5].map(day => answer("apple", "n.", cells.at(-1), day)));
    for (generation of [1, 2]) assert.deepEqual([(await item()).level, (await item()).category], [3, "mastered"], name);
    rows.push(answer("apple", "n.", cells.at(-1), 6, miss));
    for (generation of [1, 2]) assert.equal((await item()).level, 2, name + ", missed");
  }
  // A meaning that is gone from the bank holds nothing back.
  const {bank, source} = makeFixture(), address = bank.words[0], {sense} = bank.quizSettings.wordSettings.address;
  const old = reconcileCatalog(bank, source, null);
  Object.assign(address, {chineseMeanings: [sense.meaning], senses: [sense], partOfSpeech: "n."});
  delete address.verbForms;
  const rows = [0, 1, 2].map(day => answer("address", "n.", sense.meaning, day));
  assert.equal(analyze(bank, [], rows, start, old).items[0].level, 3);
});
