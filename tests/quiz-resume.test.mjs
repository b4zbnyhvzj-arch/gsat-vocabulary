import test from "node:test";
import assert from "node:assert/strict";
import {createQuiz, createSpellingQuiz} from "../quiz.js";
import {questionSource, quizPlan, resumeQuiz, reviewStillFits, reviewEngine} from "../review.js";
import {recordAnswer} from "../learning-record.js";
import {buildSession} from "../review-session.js";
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

const gloss = (bank, meanings) => ({...bank, words: bank.words.map(w => meanings[w.id] ? {...w, chineseMeanings: meanings[w.id]} : w)});
const named = (names, glosses) => { const bank = makeBank();
  return {...bank, words: bank.words.slice(0, names.length).map((w, i) => ({...w, english: names[i], chineseMeanings: [glosses[i]]}))}; };

test("a question whose word gained a wrong option's meaning is not continued", () => {
  const bank = named(["bank", "shore", "apple", "dog"], ["銀行", "岸", "蘋果", "狗"]);
  const saved = round(bank, createQuiz(bank.words, "u", {reverse: true}), "en-zh");
  assert.ok(resumeQuiz(saved, bank, null));
  for (const meanings of [["岸", "銀行"], ["銀行", "岸"], ["銀行", "河邊、岸"]])
    assert.equal(resumeQuiz(saved, gloss(bank, {w0: meanings}), null), null, meanings.join());
  assert.ok(resumeQuiz(saved, gloss(bank, {w0: ["銀行", "一排"]}), null), "a meaning nobody offers");
  // The same headword in another row of the unit counts too, as when asking.
  const twin = {...bank.words[0], id: "w9", chineseMeanings: ["岸"]};
  assert.equal(resumeQuiz(saved, {...bank, words: [...bank.words, twin]}, null), null, "homograph");
  // Once that question is answered its result stands and the rest can go on.
  const own = saved.plan.questions.findIndex(q => q.wordId === "w0");
  const questions = [saved.plan.questions[own], ...saved.plan.questions.filter((_, i) => i !== own)];
  const plan = {...saved.plan, questions}, q = questions[0];
  const event = recordAnswer(q, q.options.findIndex(o => o.isCorrect), {sessionId: "r", mode: "基礎"});
  const next = resumeQuiz({plan, answers: [event]}, gloss(bank, {w0: ["一排", "銀行"]}), null);
  assert.equal(next.index, 1);
  assert.equal(next.correctCount, 1);
  assert.deepEqual(next.events, [event]);
});

test("a wrong option that gained the asked meaning inside a longer one is not continued", () => {
  const bank = named(["bank", "shore", "apple", "dog"], ["銀行", "岸", "蘋果", "狗"]);
  const saved = round(bank, createQuiz(bank.words, "u"), "zh-en");
  assert.ok(resumeQuiz(saved, bank, null));
  assert.equal(resumeQuiz(saved, gloss(bank, {w1: ["岸", "河岸、銀行"]}), null), null);
  // An overlap that is there from the start is never asked.
  const shared = named(["bank", "shore", "apple", "dog"], ["銀行", "岸、銀行", "蘋果", "狗"]);
  assert.ok(resumeQuiz(round(shared, createQuiz(shared.words, "u"), "zh-en"), shared, null));
});

test("a sense round is not continued once an option has two right answers", () => {
  const {bank, source} = makeFixture();
  let n = 0;
  const id = () => (++n).toString(16).padStart(32, "0");
  const catalog = reconcileCatalog(bank, source, null, id);
  const factory = createSenseFactory({bank, catalog});
  let checked = 0;
  for (const word of catalog.words) for (const {senseId, meaningZh} of word.senses) for (const skill of ["zh-en", "en-zh", "context-sense", "spelling"]) {
    const question = factory.build(senseId, skill, () => 0);
    if (!question) continue;
    checked++;
    const saved = {plan: quizPlan({id: "r", unitId: "u", advanced: false, adaptive: true, senseMode: true, mixed: null,
      mixLimit: null, reverse: false, questions: [question]}, {}), answers: []};
    assert.ok(resumeQuiz(saved, bank, catalog), skill + " unchanged " + word.english);
    const wrong = question.options.find(o => !o.isCorrect);
    const [target, extra] = skill === "zh-en" ? [wrong.wordId, meaningZh] : skill === "spelling"
      ? [bank.words.find(w => w.id !== word.wordId && w.partOfSpeech === question.partOfSpeech && !/\s/.test(w.english))?.id, meaningZh]
      : [word.wordId, wrong.text];
    if (!target) continue;
    const changed = edit(bank, target, w => ({chineseMeanings: [...w.chineseMeanings, extra], senses: undefined}));
    for (const current of [catalog, reconcileCatalog(changed, source, catalog.map, id)])
      assert.equal(resumeQuiz(saved, changed, current), null, skill + " " + word.english);
  }
  assert.ok(checked > 3);
});

test("an older review is not continued once an option has two right answers", () => {
  const bank = named(["bank", "shore", "apple", "dog"], ["銀行", "岸", "蘋果", "狗"]);
  const session = buildSession(bank, [{word: bank.words[0], target: {skill: "en-zh", meaning: "銀行", partOfSpeech: "n."}}], {});
  assert.ok(reviewStillFits(session, bank));
  assert.ok(!reviewStillFits(session, gloss(bank, {w0: ["岸", "銀行"]})));
  assert.ok(reviewStillFits({...session, index: 1}, gloss(bank, {w0: ["岸", "銀行"]})), "already answered");
});

// One shared place for unfinished quizzes, as in the browser: answers come from history.
function sharedTabs() {
  const history = new Map();
  let slot = null;
  const store = {
    savedQuiz: async () => slot,
    attempt: async id => history.get(id) ?? null,
    saveQuiz: async plan => { slot = plan; },
    answersTo: async ids => ids.map(id => history.get(id)).filter(Boolean),
    loadQuiz: async () => {
      if (!slot) return null;
      const answers = [];
      for (const q of slot.questions) { if (!history.has(q.id)) break; answers.push(history.get(q.id)); }
      return {plan: slot, answers};
    },
    commit: async ({event}) => { history.set(event.id, event); },
  };
  let queue = Promise.resolve();
  const data = {withRecords: (_, action) => queue = queue.catch(() => {}).then(() => action(store))};
  const bank = makeBank();
  const open = (id, shared) => {
    const plan = shared ?? round(bank, createQuiz(bank.words, "u"), "zh-en", {id}).plan, engine = reviewEngine(data, null);
    let index = 0, held = false;
    return {plan, engine, reopen: at => { index = at; held = true; }, start: replacing => engine.saveQuiz(plan, replacing), answer: async () => {
      const {kept} = await engine.quiz(plan.questions[index], 0, {sessionId: id, mode: "基礎", keep: {plan, held, index: index++}}, {totalQuestions: 0, correctCount: 0});
      held ||= kept;
      return kept;
    }};
  };
  return {open, history, slot: () => slot?.id ?? null};
}

test("the tab that answers first keeps its place and the other one is told", async () => {
  const tabs = sharedTabs(), a = tabs.open("a"), b = tabs.open("b");
  assert.equal(await a.start(), true);
  assert.equal(await b.start(), true);
  assert.equal(await a.answer(), true, "takes its place back");
  assert.equal((await a.engine.loadQuiz()).answers.length, 1);
  assert.equal(await b.answer(), false, "told that it cannot be continued");
  assert.equal(tabs.slot(), "a");
  assert.equal(tabs.history.size, 2, "both answers are stored");
});

test("starting a quiz never overwrites answers given since the learner was asked", async () => {
  const tabs = sharedTabs(), a = tabs.open("a"), b = tabs.open("b"), c = tabs.open("c");
  await a.start(); await a.answer();
  assert.equal(await b.start(), false);
  assert.equal(await b.start("x"), false);
  assert.equal(tabs.slot(), "a");
  assert.equal(await c.start("a"), true, "the round the learner gave up");
  assert.equal(await a.answer(), false, "a round given up does not come back");
  assert.equal(tabs.slot(), "c");
});

test("ending a quiz ends only the round named, and an ended round stays ended", async () => {
  const tabs = sharedTabs(), a = tabs.open("a"), b = tabs.open("b");
  await a.start(); await a.answer(); await b.start("a"); await b.answer();
  assert.equal(await a.engine.abandonQuiz("a"), false);
  assert.equal(tabs.slot(), "b");
  assert.equal(await a.engine.abandonQuiz("b"), true);
  assert.equal(await b.answer(), false);
  assert.equal(tabs.slot(), null);
  assert.equal(tabs.history.size, 3);
});

test("a wrong option whose row was replaced under a new ID still counts as the word shown", () => {
  const bank = named(["bank", "shore", "apple", "dog"], ["銀行", "岸", "蘋果", "狗"]);
  const saved = round(bank, createQuiz(bank.words, "u"), "zh-en");
  const replaced = {...bank, words: bank.words.map(w => w.id === "w1" ? {...w, id: "new", chineseMeanings: ["銀行"]} : w)};
  const only = {...saved, plan: {...saved.plan, questions: saved.plan.questions.filter(q => q.wordId === "w0")}};
  assert.ok(resumeQuiz(only, bank, null));
  assert.equal(resumeQuiz(only, replaced, null), null);
  assert.ok(!reviewStillFits({...only.plan, index: 0}, replaced));
});

test("leaving out a changed question never brings back a round ended in another tab", async () => {
  const tabs = sharedTabs(), a = tabs.open("a"), b = tabs.open("b");
  const shorter = {...a.plan, questions: a.plan.questions.filter((_, i) => i !== 1)};
  const trim = () => a.engine.trimQuiz(shorter, {answered: 1, dropped: [a.plan.questions[1].id]});
  await a.start(); await a.answer();
  assert.equal(await trim(), "saved");
  assert.equal((await a.engine.loadQuiz()).plan.questions.length, 4);
  assert.equal(await b.engine.abandonQuiz("a"), true);
  assert.equal(await trim(), "gone");
  assert.equal(tabs.slot(), null);
  await b.start();
  assert.equal(await trim(), "gone");
  assert.equal(tabs.slot(), "b");
});

test("a tab that fell behind in the same round cannot leave out a question answered elsewhere", async () => {
  const tabs = sharedTabs(), a = tabs.open("r"), b = tabs.open("r", a.plan), [, second] = a.plan.questions;
  const shorter = {...a.plan, questions: a.plan.questions.filter(q => q !== second)};
  const trim = () => b.engine.trimQuiz(shorter, {answered: 1, dropped: [second.id]});
  await a.start(); await a.answer(); b.reopen(1); await a.answer();
  assert.equal(await trim(), "stale");
  const saved = await b.engine.loadQuiz();
  assert.deepEqual([saved.plan.questions.length, saved.answers.length, tabs.history.size], [5, 2, 2]);
  // Also when the round has lost its place since, or was finished.
  await a.answer(); await a.answer(); await a.answer();
  assert.equal(await trim(), "stale");
  assert.equal((await b.engine.loadQuiz()).answers.length, 5, "a finished round stays finished");
  await b.engine.abandonQuiz("r");
  assert.equal(await trim(), "stale");
  assert.equal(tabs.slot(), null);
});

test("an answer from a tab whose questions no longer match the stored round is not recorded", async () => {
  const tabs = sharedTabs(), a = tabs.open("r"), b = tabs.open("r", a.plan), [first, second, ...rest] = a.plan.questions;
  await a.start(); await a.answer(); b.reopen(1);
  assert.equal(await a.engine.trimQuiz({...a.plan, questions: [first, ...rest]}, {answered: 1, dropped: [second.id]}), "saved");
  await assert.rejects(b.answer(), {code: "quiz-moved"});
  assert.equal(tabs.history.size, 1);
});

test("another row spelling a wrong option with the asked meaning stops the question", () => {
  const bank = named(["bank", "shore", "apple", "dog"], ["銀行", "岸", "蘋果", "狗"]);
  const twin = (english, meaning, unitId) => ({...bank, words: [...bank.words, {...bank.words[1], id: "twin", unitId, english, chineseMeanings: [meaning]}]});
  for (const unitId of ["u", "v"]) {
    const zh = round(bank, createQuiz(bank.words, "u"), "zh-en"), en = round(bank, createQuiz(bank.words, "u", {reverse: true}), "en-zh");
    const only = saved => ({...saved, plan: {...saved.plan, questions: saved.plan.questions.filter(q => q.wordId === "w0")}});
    assert.equal(resumeQuiz(only(zh), twin("Shore", "銀行", unitId), null), null, "zh-en " + unitId);
    assert.equal(resumeQuiz(only(en), twin("bank", "岸", unitId), null), null, "en-zh " + unitId);
    assert.ok(resumeQuiz(only(zh), twin("shore", "撐住", unitId), null), "unrelated row " + unitId);
    assert.ok(!reviewStillFits({...only(zh).plan, index: 0}, twin("shore", "銀行", unitId)));
  }
});

test("a question is left out when only options that are also right remain", () => {
  const bank = named(["bank", "shore", "apple", "dog", "cat"], ["銀行", "岸", "蘋果", "狗", "貓"]);
  const words = [...bank.words, {...bank.words[1], id: "twin", unitId: "v", chineseMeanings: ["銀行"]}];
  const wide = {...bank, words};
  for (const reverse of [false, true]) for (let i = 0; i < 20; i++) {
    const saved = round(wide, createQuiz(words, "u", {reverse}), reverse ? "en-zh" : "zh-en");
    if (!reverse) assert.ok(saved.plan.questions.find(q => q.wordId === "w0").options.every(o => o.wordId !== "w1"));
    assert.ok(resumeQuiz(saved, wide, null), "an unchanged bank goes on");
  }
  const small = words.filter(w => w.id !== "w4");
  assert.deepEqual(createQuiz(small, "u").map(q => q.wordId).sort(), ["w1", "w2", "w3"]);
});
