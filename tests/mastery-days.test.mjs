import test from "node:test";
import assert from "node:assert/strict";
import {DAY} from "../mastery.js";
import {analyze, reviewEngine, filterReview, masteredOnCard, raiseReport, raiseSummary} from "../review.js";
import {replaySenses, summarizeWord} from "../sense-mastery.js";
import {reconcileCatalog, resolveEvent, SENSE_RENAMES} from "../sense-model.js";
import {createQuiz} from "../quiz.js";
import {recordAnswer, skillKey} from "../learning-record.js";
import * as old from "./v01927/sense-mastery.mjs";
import * as oldWords from "./v01927/mastery.mjs";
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
  assert.deepEqual(rows.map((_, i) => read(rows.slice(0, i + 1)).senses("apple")), [2, 2, 3, 2, 2, 3]);
  const {item} = read(rows.slice(0, 3));
  assert.deepEqual(item("apple").abilities.map(a => a.mastery.level), [3, 3, 3], "no direction holds it back");
});

test("drills, retests, hints and cloze never count as a day", () => {
  const {bank, source} = makeFixture(), {read} = views(bank, source);
  for (const extra of [{mode: "drill"}, {first: false, attempt: 1}, {hinted: true}, {skill: "cloze", mode: "進階"}]) {
    const got = read([0, 1, 2, 3].map(day => answer("apple", "n.", "蘋果", day, extra)));
    assert.ok(got.word("apple") < 3 && got.senses("apple") === got.word("apple"), JSON.stringify(extra));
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

const labelled = () => {
  const f = makeFixture();
  for (const [id, cell] of [["apple", "n. 蘋果"], ["river", "河流；n. 江"]]) f.bank.words.find(w => w.id === id).chineseMeanings = [cell];
  return f;
};
// Every kind of answer the app can store, some of it in rounds, some stored out of order.
// `cramming` is much practice, mostly right, within three days.
function* histories(rounds, cramming = false) {
  let seed = 7;
  const random = n => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) % n;
  for (const fixture of [makeFixture, makeRealFixture, labelled]) {
    const {bank, source} = fixture(), view = views(bank, source);
    const words = bank.words.filter(w => w.partOfSpeech !== "phr.");
    for (let round = 0; round < rounds; round++) {
      // From mostly right to mostly wrong, over a few days or many, with much or little of it.
      const events = [], days = 1 + random(cramming ? 3 : 12), luck = cramming ? 8 + random(3) : 1 + random(9), busy = cramming ? 24 : 1 + random(4), hints = random(3) ? 40 : 4;
      for (let day = 0; day < days; day++) for (const word of words) for (let k = random(busy + 1); k; k--) {
        const {senses} = view.catalog.words.find(w => w.wordId === word.id);
        const mode = ["基礎", "智慧", "smart", "weak", "custom", "daily", "drill"][random(7)], attempt = random(5) ? 0 : 1;
        const extra = {isCorrect: random(10) < luck, hinted: random(hints) === 0, mode, attempt, first: !attempt,
          sessionId: random(3) ? "s" + (id + 1) : "shared" + day + random(3), at: new Date(start + (day + random(20) / 24) * DAY).toISOString()};
        const skill = ["zh-en", "en-zh", "spelling"][random(3)];
        if (random(2)) {
          const sense = senses[random(senses.length)];
          events.push(smart(sense, day, {...extra, skill: random(4) ? skill : "context-sense"}));
        } else {
          const sense = word.senses?.[random(word.senses.length)] ?? {partOfSpeech: word.partOfSpeech, meaning: word.chineseMeanings[0]};
          events.push(answer(word.id, sense.partOfSpeech, sense.meaning, day, {...extra, skill: random(9) ? skill : "cloze"}));
        }
      }
      if (round % 2) for (let i = events.length - 1; i > 0; i--) {
        const j = random(i + 1);
        [events[i], events[j]] = [events[j], events[i]];
      }
      events.forEach((e, i) => { e.order = i + 1; });
      yield {bank, words, events, ...view, name: fixture.name + " " + round};
    }
  }
}

test("no history gives a sense or a word a lower level than v0.19.27 did", () => {
  let same = 0, higher = 0;
  for (const {bank, words, events, catalog, read, name} of histories(250)) {
    const got = read(events), cold = analyze(bank, [], events);
    const input = {catalog, events, bindings: events.map(e => resolveEvent(e, catalog)).filter(Boolean), decisions: []};
    for (const [senseId, {mastery, ...rest}] of old.replaySenses(input)) {
      const {mastery: now, proof, ...same27} = got.states.get(senseId);
      assert.deepEqual(same27, rest, name + ": the older steps run unchanged");
      assert.ok(now >= mastery, `${name}: sense ${now} < ${mastery}`);
      now > mastery ? higher++ : same++;
    }
    const wordLevels = new Map(), groups = oldWords.masteryIndex(events, null, wordLevels);
    for (const report of [got, {item: id => cold.items.find(i => i.wordId === id)}]) for (const {id} of words) {
      const item = report.item(id);
      const abilities = item.abilities.map(a => ({skill: a.skill, available: a.supported, level: a.mastery.level,
        mastery: oldWords.mastery(groups.get(skillKey({wordId: id, ...a})))}));
      for (const a of abilities) assert.ok(a.level >= a.mastery.level, `${name}: ${id} ${a.skill}`);
      const {level} = oldWords.overall(abilities, wordLevels.get(id));
      assert.ok(item.level >= level, `${name}: ${id} ${item.level} < ${level}`);
      item.level > level ? higher++ : same++;
    }
  }
  assert.ok(same > 1000 && higher > 1000, `both happen: ${same} the same, ${higher} higher`);
});

test("the two views agree on a word with one sense, and three right days master any word in both", () => {
  let single = 0, mastered = 0;
  for (const {words, events, catalog, read, name} of histories(120)) {
    const got = read(events);
    const before = old.replaySenses({catalog, events, bindings: events.map(e => resolveEvent(e, catalog)).filter(Boolean), decisions: []});
    for (const {id} of words) {
      const {senses} = catalog.words.find(w => w.wordId === id), proofs = senses.map(s => got.states.get(s.senseId).proof);
      if (proofs.every(p => p.days >= 3 && p.right)) {
        mastered++;
        assert.deepEqual([got.word(id), got.senses(id)], [3, 3], name + ": " + id);
      }
      // Only a higher level by the v0.19.27 sense rules, which must be kept, may set them apart.
      if (senses.length > 1 || got.word(id) === 3) continue;
      single++;
      assert.equal(got.senses(id), Math.max(got.word(id), before.get(senses[0].senseId).mastery), name + ": " + id);
    }
  }
  assert.ok(single > 300 && mastered > 100, `${single} with one sense, ${mastered} mastered`);
});

test("one right answer is Lv2 in both views, and so is any correction after a miss", () => {
  const {bank, source} = makeFixture(), {catalog, read} = views(bank, source);
  const apple = catalog.words.find(w => w.wordId === "apple").senses[0], miss = {isCorrect: false};
  const levels = rows => [read(rows).word("apple"), read(rows).senses("apple")];
  const word = (day, extra) => answer("apple", "n.", "蘋果", day, extra);
  for (const make of [word, (day, extra) => smart(apple, day, extra)]) {
    assert.deepEqual(levels([make(0)]), [2, 2]);
    assert.deepEqual(levels([make(0, {hinted: true})]), [0, 0]);
    assert.deepEqual(levels([make(0, miss)]), [0, 0]);
    for (const mode of ["smart", "weak", "custom", "daily", "drill"]) {
      const fixed = [make(0, miss), make(0.1, {mode})];
      assert.deepEqual(levels(fixed), [2, 2], mode + " on the same day");
      assert.equal(read(fixed).states.get(apple.senseId).proof.days, 0, "a day already used by the miss");
      assert.deepEqual(levels([make(0, miss), make(0.1, {mode, hinted: true})]), [0, 0], mode + " with a hint");
    }
    assert.deepEqual(levels([make(0, {...miss, mode: "smart"}), make(0.1, {mode: "smart", attempt: 1, first: false})]), [2, 2], "retest");
    const down = [make(0), make(1, miss), make(2, miss), make(3, miss)];
    assert.deepEqual([1, 2, 3, 4].map(n => levels(down.slice(0, n))), [[2, 2], [2, 2], [1, 1], [0, 0]]);
    assert.deepEqual(levels([...down, make(3.1, {mode: "drill"})]), [2, 2]);
    // Drills never add a day: two right days and any number of drills stay at Lv2.
    assert.deepEqual(levels([make(0), make(1), ...[2, 3, 4].map(day => make(day, {mode: "drill"}))]), [2, 2]);
  }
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

// Seven right answers in one day, the last one spelled, and one on the next: mastered early.
const early = (make, day = 0) => [...Array.from({length: 6}, () => make(day)), make(day, {skill: "spelling"}), make(day + 1)];

test("a word mastered on its card is mastered in every number, and nothing ever gets lower", () => {
  let raised = 0, kept = 0, wordOnly = 0;
  for (const {bank, words, events, catalog, read, name} of [...histories(100), ...histories(40, true)]) {
    const {states} = read(events), before = analyze(bank, [], events, start + 400 * DAY, catalog);
    const frozen = JSON.stringify([before, [...states]]);
    const mastered = masteredOnCard(bank, {catalog, states}), after = raiseReport(before, mastered);
    assert.equal(JSON.stringify([before, [...states]]), frozen, name + ": what was read is not changed");
    after.items.forEach((item, i) => {
      const was = before.items[i], card = summarizeWord(catalog.words.find(w => w.wordId === item.wordId), states);
      assert.equal(mastered.has(item.wordId), card.level === 3, name);
      assert.ok(item.level >= was.level && item.abilities.every((a, k) => a.mastery.level >= was.abilities[k].mastery.level), name);
      if (card.level === 3) {
        assert.deepEqual([item.level, item.category, item.stable], [3, "mastered", true], name + ": " + item.wordId);
        assert.ok(item.abilities.every(a => a.mastery.level === 3), name + ": the level filter finds it");
        was.level < 3 ? raised++ : kept++;
      } else {
        assert.equal(item, was, name + ": only the card raises a word");
        if (was.level === 3) wordOnly++;
      }
    });
    // The home page and 錯題本 count the words once missed, a unit counts all of its words.
    for (const options of [{}, {view: "all"}, ...bank.units.map(u => ({view: "all", unitId: u.id})), ...words.map(w => ({view: "all", wordIds: [w.id]}))]) {
      const [was, now] = [before, after].map(r => filterReview(r, options).stats);
      assert.equal(now.total, was.total);
      assert.ok(now.mastered >= was.mastered && now.masteryRatio >= was.masteryRatio, name);
      assert.equal(now.strengthen + now.consolidating + now.mastered, now.total);
    }
    assert.deepEqual(after.stats, filterReview(after, {view: "all"}).stats);
  }
  assert.ok(raised > 20 && kept > 100, `${raised} raised, ${kept} already mastered, ${wordOnly} only by the word`);
});

test("mastered early: one meaning, several, and a review result agree with the card", () => {
  const {bank, source} = makeRealFixture(), {catalog, read} = views(bank, source);
  const {senses} = catalog.words.find(w => w.wordId === "scheme");
  const look = events => {
    const {states} = read(events), mastered = masteredOnCard(bank, {catalog, states});
    return {mastered, item: raiseReport(analyze(bank, [], events, start, catalog), mastered).items.find(i => i.wordId === "scheme")};
  };
  const some = senses.slice(1).flatMap(s => early((day, extra) => smart(s, day, extra)));
  assert.equal(look(some).item.level < 3, true, "one meaning is still missing");
  const all = [...some, ...early((day, extra) => smart(senses[0], day, extra))];
  assert.equal(read(all).word("scheme"), 2, "the word alone does not see it");
  const {item, mastered} = look(all);
  assert.deepEqual([item.level, item.category], [3, "mastered"]);
  const last = {...all.at(-1), schedule: {due: 0}}, result = summary({id: last.sessionId, answers: [last]}, [...all.slice(0, -1), last], catalog);
  assert.deepEqual([result.targets[0].level, result.unmastered.length], [2, 1]);
  const shown = raiseSummary(result, mastered);
  assert.deepEqual([shown.targets[0].level, shown.unmastered.length, shown.retests], [3, 0, result.retests]);
  assert.deepEqual(raiseSummary(result, new Set()), result);
  assert.equal(look([...all, smart(senses[0], 1, {isCorrect: false})]).item.category, "consolidating", "it falls together with the card");
});

test("while a migration waits, a card that lacks a new meaning raises nothing, and other words still count", () => {
  const {bank, source} = makeFixture(), {catalog, read} = views(bank, source);
  const make = (wordId, meaning) => early((day, extra) => answer(wordId, "n.", meaning, day, extra));
  const {states} = read([...make("apple", "蘋果"), ...make("river", bank.words.find(w => w.id === "river").chineseMeanings[0])]);
  const snap = {catalog, states};
  assert.deepEqual([...masteredOnCard(bank, snap)].sort(), ["apple", "river"]);
  const newer = structuredClone(bank), cells = newer.words.find(w => w.id === "apple");
  cells.chineseMeanings = ["n. 蘋果"];
  assert.deepEqual([...masteredOnCard(newer, snap)].sort(), ["apple", "river"], "a label only");
  cells.chineseMeanings = ["蘋果", "蘋果樹"];
  assert.deepEqual([...masteredOnCard(newer, snap)], ["river"]);
  for (const none of [null, undefined, {}, {catalog: null, states}]) assert.equal(masteredOnCard(bank, none).size, 0);
});

test("a new meaning that the migration left unmatched keeps the word from being raised", () => {
  const {bank, source} = makeFixture();
  source.complete = false;
  const first = reconcileCatalog(bank, source, null), address = bank.words[0];
  const complete = structuredClone(bank);
  address.chineseMeanings[2] = address.senses[2].meaning = "在信封上寫地址";
  address.chineseMeanings.push("稱呼");
  address.senses.push({meaning: "稱呼", partOfSpeech: "v."});
  const {catalog, read} = views(bank, source, first.map), {senses} = catalog.words[0];
  assert.equal(catalog.bankToken, JSON.stringify(bank), "the migration is done");
  assert.deepEqual([catalog.conflicts.length, senses.length], [2, 2]);
  const cram = s => early((day, extra) => smart(s, day, extra)).map((e, i) => i === 5 ? {...e, skill: "context-sense"} : e);
  const events = [...senses.flatMap(cram), ...early((day, extra) => answer("apple", "n.", "蘋果", day, extra))];
  const {states, word, senses: card} = read(events), mastered = masteredOnCard(bank, {catalog, states});
  assert.deepEqual([word("address"), card("address")], [2, 3]);
  assert.deepEqual([...mastered], ["apple"], "other words still count");
  const report = raiseReport(analyze(bank, [], events, start, catalog), mastered);
  assert.deepEqual(["address", "apple"].map(id => report.items.find(i => i.wordId === id).level), [2, 3]);
  // The same without the record of what is unmatched: the meanings themselves are missing.
  assert.deepEqual([...masteredOnCard(bank, {catalog: {...catalog, conflicts: []}, states})], ["apple"]);
  // Once every meaning has its own sense, the word is raised.
  const whole = views(complete, source, first.map), all = whole.catalog.words[0].senses.flatMap(cram);
  assert.deepEqual([...masteredOnCard(complete, {catalog: whole.catalog, states: whole.read(all).states})], ["address"]);
});

test("two meanings that claim one sense, before or after the migration, raise nothing", () => {
  const [, pos, before, , after] = SENSE_RENAMES.find(([english]) => english === "facility");
  const {bank, source} = makeFixture(), word = bank.words[1];
  Object.assign(word, {english: "facility", partOfSpeech: pos, chineseMeanings: [after]});
  const {catalog, read} = views(bank, source);
  const events = early((day, extra) => smart(catalog.words[1].senses[0], day, extra));
  const snap = {catalog, states: read(events).states}, has = () => masteredOnCard(bank, snap).has(word.id);
  assert.ok(has());
  word.chineseMeanings = [before];
  assert.ok(has(), "only the earlier wording");
  word.chineseMeanings = [`${pos} ${after}`];
  assert.ok(has(), "only a label");
  for (const cells of [[after, before], [before, after], [`${after}；${before}`]]) {
    word.chineseMeanings = cells;
    assert.ok(!has(), cells.join("|"));
    const next = views(bank, source, catalog.map);
    assert.ok(!masteredOnCard(bank, {catalog: next.catalog, states: next.read(events).states}).has(word.id), "migrated: " + cells.join("|"));
  }
  word.chineseMeanings = [after];
  word.english = "faculty";
  assert.ok(!has(), "another word under the same ID");
});

// Known and kept: the word's own older rule ignores spelling, the card does not. Neither is lowered.
test("the other way round: a word can be mastered while its card is not", () => {
  const {bank, source} = makeFixture(), {catalog, read} = views(bank, source);
  const rows = [0, 1, 2, 3, 4].flatMap(day => ["zh-en", "en-zh"].map(skill => answer("apple", "n.", "蘋果", day, {skill})));
  const levels = events => [read(events).word("apple"), read(events).senses("apple")];
  assert.deepEqual(levels(rows), [3, 3]);
  rows.push(answer("apple", "n.", "蘋果", 5, {skill: "spelling", isCorrect: false}));
  assert.deepEqual(levels(rows), [3, 2]);
  const {states} = read(rows), before = analyze(bank, [], rows, start, catalog);
  assert.equal(raiseReport(before, masteredOnCard(bank, {catalog, states})), before);
});
