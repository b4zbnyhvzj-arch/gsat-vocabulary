import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {matchMeaning, phrasingsFor, entryKey, acceptedKeys} from "../meaning-match.js";
import {createMeaningQuiz, meaningQuestionCheck, otherMeanings} from "../meaning-quiz.js";
import {recordAnswer, storedEvent, readEvent, exportRow, acceptedByService, acceptedWithBlanks, UNSURE} from "../learning-record.js";
import {quizPlan, resumeQuiz, quizInProgress} from "../review.js";
import {createStudyStorage, STORAGE_KEY} from "../storage.js";
import {reconcileCatalog, resolveEvent} from "../sense-model.js";
import {practiceLevels} from "../mastery.js";
import {replaySenses} from "../sense-mastery.js";
import {checkAnswers, simplified} from "../scripts/check-meaning-answers.mjs";

const word = (id, unitId, english, partOfSpeech, ...chineseMeanings) => ({id, unitId, english, partOfSpeech, chineseMeanings,
  source: {material: "s", page: null}, verificationStatus: "unverified"});
const makeBank = () => ({schemaVersion: 1, units: [{id: "u", name: "U", textbook: "B"}, {id: "v", name: "V", textbook: "B"}],
  words: [word("w1", "u", "address", "n.", "地址；v. 處理；v. 演講"), word("w2", "v", "address", "n.", "住址"),
    word("w3", "u", "harvest", "n.", "收穫"), word("w4", "u", "river", "n.", "河流")],
  quizSettings: {wordSettings: {}, excludedPairs: []}});
const listOf = rows => ({schemaVersion: 1, answers: Object.fromEntries(rows.map(([english, pos, meaning, text]) => [entryKey(english, {pos, meaning}), text]))});
const answers = listOf([["address", "v.", "處理", "應付/解決"], ["harvest", "n.", "收穫", "收成/採收"]]);
const quiz = (bank = makeBank(), units = ["u"], extra = {}) => createMeaningQuiz(bank, units, {answers, random: () => 0.99, ...extra}).questions;
const context = {sessionId: "r", mode: "填中文", now: Date.parse("2026-12-30T01:00:00.000Z"), elapsedMs: 900};
const ask = (english, bank, units) => quiz(bank, units).find(q => q.english === english);
const judge = (typed, senses) => matchMeaning(typed, senses.map(([pos, meaning, accepted = "", own]) => ({pos, meaning, accepted: accepted.split("/").filter(Boolean), own})));

test("the same meaning is right however it is written", () => {
  for (const [typed, pos, meaning, accepted] of [
    [" 地址 ", "n.", "地址"], ["地 址。", "n.", "地址"], ["（地址）", "n.", "地址"], ["地址(住家)", "n.", "地址"],
    ["處理", "v.", "處理；應對"], ["應對", "v.", "處理、應對"], ["處理、應對", "v.", "處理/應對"], ["美麗", "adj.", "美麗的"], ["美麗的", "adj.", "美麗"],
    ["快速", "adv.", "快速地"], ["改變", "v.", "（使）改變"], ["使改變", "v.", "改變"], ["現代", "v.", "現代化"], ["比作", "v.", "把…比作…"],
    ["把A比作B", "v.", "把…比作…"], ["臺灣", "n.", "台灣"], ["採收", "n.", "收穫", "收成/採收"]])
    assert.equal(judge(typed, [[pos, meaning, accepted]]), 0, `${typed} for ${meaning}`);
});

test("parts of a meaning, look-alikes, negation, function words and blanks are wrong", () => {
  for (const [typed, pos, meaning, accepted] of [["", "n.", "地址"], ["  ", "n.", "地址"], ["。？", "n.", "地址"], ["的", "adj.", "美麗的"], ["不", "adj.", "不可能的"],
    ["地", "n.", "地址"], ["地址簿", "n.", "地址"], ["網路地址", "n.", "地址"], ["不可能", "adj.", "可能的"], ["可能", "adj.", "不可能的"],
    ["美麗(不)", "adj.", "美麗的"], ["地趾", "n.", "地址"], ["被取代", "v.", "取代"], ["處理、放棄", "v.", "處理"], ["收", "n.", "收穫", "收成"],
    ["目", "n.", "目的"], ["變", "n.", "變化"], ["目的", "n.", "目的地"], ["在", "prep.", "在"]])
    assert.equal(judge(typed, [[pos, meaning, accepted]]), -1, `${typed} for ${meaning}`);
  assert.equal(matchMeaning(null, []), -1);
  assert.equal(judge("好".repeat(201), [["adj.", "好".repeat(201)]]), -1);
});

test("a phrasing that fits several senses goes by the fixed order", () => {
  // The bank's own words, then the row that was asked, then bank order.
  assert.equal(judge("停止", [["v.", "逮捕", "停止"], ["v.", "停止"]]), 1);
  assert.equal(judge("停止", [["v.", "中斷", "停止"], ["v.", "終止", "停止", true]]), 1);
  assert.equal(judge("停止", [["v.", "中斷", "停止"], ["v.", "終止", "停止"]]), 0);
});

test("the text as written is compared with every sense before endings are left out", () => {
  // 火星文 is a listed name of the language. Only without its ending does the adjective's 火星文的 look the same.
  assert.equal(judge("火星文", [["adj.", "火星的", "火星文的"], ["n.", "火星語", "火星文"]]), 1);
  assert.equal(judge("火星文", [["adj.", "火星的", "火星文的", true], ["n.", "火星語", "火星文"]]), 1);
  assert.equal(judge("安全", [["adj.", "安全的"], ["n.", "安全"]]), 1);
  assert.equal(judge("安全的", [["n.", "安全"], ["adj.", "安全的"]]), 1);
  // Without the text as written, the bank's words still come before listed ones.
  assert.equal(judge("安全地", [["adv.", "平安地", "安全"], ["adv.", "安全"]]), 1);
});

test("words that add nothing are left out, one way only", () => {
  for (const [typed, pos, meaning, accepted] of [["很有力量", "adj.", "強大的", "有力量的"], ["非常大", "adj.", "大的"], ["十分重要的", "adj.", "重要的"],
    ["進行調查", "v.", "調查"], ["一種植物", "n.", "植物"], ["跌至谷底", "phr.", "跌到谷底"], ["拳師狗", "n.", "拳師犬"], ["具有價值", "adj.", "有價值的"],
    ["展示才能舞台", "n.", "展示才能的舞台"], ["申請的人", "n.", "申請者"], ["清楚明白的", "adj.", "明確的", "清楚的/明白的"], ["快速又安全", "adj.", "快速的、安全的"],
    ["把兩者混合", "v.", "混合"], ["打擾別人", "v.", "打擾"], ["邀請某人去做", "phr.", "邀請…做某事"], ["提出抗議", "v.", "抗議"], ["極為重要的", "adj.", "重要的"], ["特別安靜", "adj.", "安靜的"],
    ["驚訝的", "adj.", "令人驚訝的"], ["讓人驚訝的", "adj.", "令人驚訝的"], ["使人驚訝", "v.", "使驚訝"]])
    assert.equal(judge(typed, [[pos, meaning, accepted]]), 0, `${typed} for ${meaning}`);
  for (const [typed, pos, meaning, accepted] of [["大", "adj.", "很大的"], ["重要", "adj.", "非常重要的"], ["很", "adj.", "大的"], ["不很大", "adj.", "大的"], ["很不安全", "adj.", "安全的"],
    ["清楚錯誤", "adj.", "清楚的"], ["清楚不明白", "adj.", "清楚的", "明白的"], ["目標", "n.", "目的"], ["一種", "n.", "植物"], ["進行", "v.", "調查"], ["十分鐘", "n.", "鐘"], ["令人羨慕的", "adj.", "羨慕的"], ["把兩者", "v.", "混合"], ["把兩者不混合", "v.", "混合"], ["提出", "v.", "抗議"],
    ["混合", "v.", "把兩者混合均勻"], ["極為", "adj.", "重要的"], ["相當於重要", "adj.", "重要的"]])
    assert.equal(judge(typed, [[pos, meaning, accepted]]), -1, `${typed} for ${meaning}`);
});

test("a changed gloss never uses the old list", () => {
  assert.deepEqual(phrasingsFor(answers, "harvest", {pos: "n.", meaning: "收穫"}), ["收成", "採收"]);
  assert.deepEqual(phrasingsFor(answers, " harvest ", {pos: "n.", meaning: "收穫"}), ["收成", "採收"]);
  for (const [english, pos, meaning] of [["harvest", "n.", "豐收"], ["harvest", "v.", "收穫"], ["harvests", "n.", "收穫"]])
    assert.deepEqual(phrasingsFor(answers, english, {pos, meaning}), []);
  for (const broken of [null, {}, {schemaVersion: 2, answers: {}}, {schemaVersion: 1}]) assert.deepEqual(phrasingsFor(broken, "harvest", {pos: "n.", meaning: "收穫"}), []);
  const bank = makeBank();
  bank.words[2].chineseMeanings = ["豐收"];
  const q = ask("harvest", bank);
  assert.equal(recordAnswer(q, "收成", context).isCorrect, false);
  assert.equal(recordAnswer(q, "豐收", context).isCorrect, true);
  const plain = createMeaningQuiz(makeBank(), ["u"], {answers: null}).questions.find(q => q.english === "harvest");
  assert.equal(recordAnswer(plain, "收穫", context).isCorrect, true);
  assert.equal(recordAnswer(plain, "收成", context).isCorrect, false);
});

test("one question for each spelling, and every meaning of it is right", () => {
  const {questions, skipped} = createMeaningQuiz(makeBank(), ["u", "v"], {answers});
  assert.equal(skipped, 0);
  assert.deepEqual(questions.map(q => q.prompt).sort(), ["address", "harvest", "river"]);
  const q = questions.find(q => q.english === "address");
  assert.equal(q.partOfSpeech, "n. / v.");
  for (const [typed, wordId, unitId, pos, meaning] of [["地址", "w1", "u", "n.", "地址"], ["演講", "w1", "u", "v.", "演講"],
    ["應付", "w1", "u", "v.", "處理"], ["住址", "w2", "v", "n.", "住址"]]) {
    const e = recordAnswer(q, typed, context);
    assert.deepEqual([e.isCorrect, e.wordId, e.unitId, e.partOfSpeech, e.meaning], [true, wordId, unitId, pos, meaning]);
    assert.equal(otherMeanings(q, e).length, 3);
    assert.ok(!otherMeanings(q, e).some(t => t.meaning === meaning));
  }
  assert.deepEqual(otherMeanings(ask("river"), recordAnswer(ask("river"), "河流", context)), []);
  // Drawn from the other unit, the same word is asked as that row.
  assert.equal(quiz(makeBank(), ["v"])[0].wordId, "w2");
});

test("a miss and an unsure answer go to the sense of the word's settings, else the first one", () => {
  const bank = makeBank();
  const of = (q, typed) => { const e = recordAnswer(q, typed, context); return [e.isCorrect, e.unsure, e.wordId, e.partOfSpeech, e.meaning]; };
  assert.deepEqual(of(ask("address", bank), "河流"), [false, undefined, "w1", "n.", "地址"]);
  assert.deepEqual(of(ask("address", bank), UNSURE), [false, true, "w1", "n.", "地址"]);
  const set = {...bank, quizSettings: {...bank.quizSettings, wordSettings: {w1: {sense: {partOfSpeech: "v.", meaning: "處理"}}}}};
  assert.deepEqual(of(ask("address", set), "河流"), [false, undefined, "w1", "v.", "處理"]);
});

test("words the catalog holds back or without a part of speech can still be asked", () => {
  const bank = makeBank();
  bank.words = [word("a", "u", "paint", "v.", "塗漆；v. 塗漆"), word("b", "u", "oops", "未標示", "糟糕"), word("c", "u", "blank", "n.", "。")];
  const {questions, skipped} = createMeaningQuiz(bank, ["u"], {});
  assert.equal(skipped, 1);
  const [paint, oops] = ["paint", "oops"].map(w => questions.find(q => q.english === w));
  assert.equal(recordAnswer(paint, "塗漆", context).isCorrect, true);
  assert.equal(paint.targets.length, 1);
  assert.equal(oops.partOfSpeech, "");
  assert.equal(recordAnswer(oops, "糟糕", context).isCorrect, true);
});

test("the stored answer reads as spelling in older versions and as itself here", () => {
  const q = ask("address");
  for (const [typed, input] of [["處理", "meaning"], ["河流", "meaning"], [UNSURE, "meaning-unsure"]]) {
    const event = recordAnswer(q, typed, context), stored = storedEvent({...event, order: 1});
    assert.equal(stored.skill, "spelling");
    assert.equal(stored.input, input);
    assert.ok(!("unsure" in stored));
    assert.deepEqual(readEvent({id: q.id, event: structuredClone(stored)}), {...event, order: 1});
    // Older versions must not take it for a first try at spelling.
    assert.equal(stored.first, false);
    // What a version without this quiz requires of a spelling answer.
    assert.ok(stored.choices.length === 0 && stored.position === null && stored.correct === null && stored.evidence === undefined);
  }
  assert.equal(readEvent({id: q.id, event: storedEvent({...recordAnswer(q, "處理", context), version: 3})}), null);
  const spelled = {...recordAnswer(q, "處理", context), skill: "spelling"};
  assert.equal(readEvent({id: q.id, event: spelled}).skill, "spelling");
});

test("older versions keep the answer under the same sense, and their levels are what they are without it", () => {
  const bank = makeBank(), catalog = reconcileCatalog(bank, {sourceKey: "fixture", kinds: new Map()});
  for (const [typed, meaning] of [["處理", "處理"], ["演講", "演講"], ["河流", "地址"]]) {
    const event = recordAnswer(ask("address", bank), typed, context), old = storedEvent(event);
    const now = resolveEvent(event, catalog);
    assert.equal(now.reason, "exact");
    assert.equal(now.senseId, catalog.words[0].senses.find(s => s.meaningZh === meaning).senseId);
    assert.deepEqual(resolveEvent(old, catalog), now);
    const level = e => { const p = practiceLevels(); p.add(e, [now.senseId]); return p.levels.get(now.senseId); };
    assert.equal(level(event), event.isCorrect ? 2 : undefined);
    assert.equal(level(old), undefined);
  }
  // Right at spelling, then two misses here: the reader without this quiz sees the first alone.
  const states = events => replaySenses({catalog, events, bindings: events.map(e => resolveEvent(e, catalog)), decisions: []});
  const day = n => ({...context, sessionId: "s" + n, now: context.now + n * 86400000});
  const spelled = {...recordAnswer({...ask("harvest", bank), skill: "spelling"}, "harvest", {...day(0), mode: "拼字"}), order: 1};
  const missed = [1, 2].map(n => ({...recordAnswer(ask("harvest", bank), "錯", day(n)), order: n + 1}));
  const id = resolveEvent(spelled, catalog).senseId, level = events => states(events).get(id).mastery;
  assert.deepEqual([level([spelled]), level([spelled, ...missed.map(storedEvent)]), level([spelled, ...missed])], [2, 2, 2]);
});

test("only the button says unsure: the typed word is an answer", () => {
  const typed = recordAnswer(ask("address"), "unsure", context), pressed = recordAnswer(ask("address"), UNSURE, context);
  assert.deepEqual([typed.userAnswer, typed.unsure, typed.isCorrect], ["unsure", undefined, false]);
  assert.deepEqual([pressed.userAnswer, pressed.unsure, pressed.isCorrect], ["不確定", true, false]);
  assert.equal(readEvent({id: typed.id, event: storedEvent(typed)}).userAnswer, "unsure");
});

test("the uploaded row has the form the deployed service takes for spelling", () => {
  const q = ask("address");
  for (const [typed, shown, right, meaning] of [["應付", "應付", true, "處理"], ["河流", "河流", false, "地址"], [UNSURE, "不確定", false, "地址"]]) {
    const row = exportRow({...recordAnswer(q, typed, context), id: "0".repeat(32)});
    assert.deepEqual([row[3], row[6], row[7], row[8], row[9], row[10], row[11], row[12]], ["填中文", "address", "[]", null, shown, null, meaning, right]);
    assert.equal(acceptedByService(row), false);
    assert.equal(acceptedWithBlanks(row), true);
  }
});

test("a claimed answer keeps its identity and only a real sense can be claimed", () => {
  const q = ask("address"), missed = recordAnswer(q, "寫地方", context);
  const at = q.targets.findIndex(t => t.meaning === "演講");
  const claimed = recordAnswer(q, missed.userAnswer, {...context, claim: at});
  assert.deepEqual([claimed.id, claimed.at, claimed.elapsedMs, claimed.isCorrect, claimed.claimed, claimed.meaning, claimed.userAnswer],
    [missed.id, missed.at, missed.elapsedMs, true, true, "演講", "寫地方"]);
  for (const claim of [-1, 9, null, "0x"]) assert.throws(() => recordAnswer(q, "寫地方", {...context, claim}));
  assert.throws(() => recordAnswer(q, "   ", context));
});

test("taking a miss back restores the mistake book and the score of the round", () => {
  const old = {wordId: "w1", unitId: "u", missCount: 2, lastMissedAt: "2026-12-01T00:00:00.000Z", familiar: true};
  for (const prior of [null, old]) {
    let raw = JSON.stringify({mistakes: prior ? [prior] : [], quizResults: []});
    const study = createStudyStorage({getItem: () => raw, setItem: (key, value) => { assert.equal(key, STORAGE_KEY); raw = value; }});
    study.saveQuizProgress({id: "r", unitId: "u", completedAt: "2026-12-30T01:00:00.000Z", totalQuestions: 2, correctCount: 1});
    study.recordMistake({wordId: "w1", unitId: "u", lastMissedAt: "2026-12-30T01:00:00.000Z"});
    study.withdrawMistake({wordId: "w1", prior, resultId: "r"});
    assert.deepEqual(study.getMistakes(), prior ? [prior] : []);
    assert.deepEqual([study.getQuizResults()[0].correctCount, study.getQuizResults()[0].accuracy], [2, 1]);
    assert.throws(() => study.withdrawMistake({wordId: "w1", prior, resultId: "r"}));
  }
});

test("an unfinished round continues, leaves out changed words and stays hidden from older versions", () => {
  const bank = makeBank(), questions = quiz(bank);
  const plan = quizPlan({id: "r", unitId: "u", advanced: false, meaningMode: true, mixed: null, mixLimit: null, reverse: true, questions}, {mode: "填中文"});
  assert.equal(plan.version, 2);
  const first = recordAnswer(questions[0], UNSURE, context), saved = {plan, answers: [first]};
  assert.ok(quizInProgress(saved));
  const next = resumeQuiz(saved, structuredClone(bank), null);
  assert.deepEqual([next.index, next.correctCount, next.meaningMode, next.mistakes[0].unsure], [1, 0, true, true]);
  assert.deepEqual(next.questions, plan.questions);
  const edited = structuredClone(bank), gone = questions[1];
  edited.words.find(w => w.id === gone.wordId).chineseMeanings = ["別的意思"];
  const shorter = resumeQuiz(saved, edited, null);
  assert.deepEqual([shorter.newSkips, shorter.questions.map(q => q.id)], [1, [questions[0].id, questions[2].id]]);
  assert.equal(meaningQuestionCheck(edited)(gone), false);
  // A new row with the same spelling brings a meaning the question does not accept.
  const twin = {...bank, words: [...bank.words, word("w9", "v", "river", "n.", "江")]};
  assert.equal(meaningQuestionCheck(twin)(questions.find(q => q.english === "river")), false);
  // An older round keeps its version, so older versions still continue it.
  assert.equal(quizPlan({id: "r", unitId: "u", questions: []}, {}).version, 1);
});

test("the shipped list is well formed, and the check finds what is wrong with one", () => {
  const list = JSON.parse(readFileSync(new URL("../data/meaning-answers.json", import.meta.url), "utf8"));
  assert.equal(list.schemaVersion, 1);
  const entries = Object.entries(list.answers);
  assert.ok(entries.length > 2000);
  for (const [key, text] of entries) {
    assert.match(key, /^[0-9a-z]{6,12}$/);
    const phrasings = text.split("/");
    assert.equal(new Set(phrasings).size, phrasings.length, key);
    for (const phrasing of phrasings) assert.ok(acceptedKeys(phrasing, "v.").size && !simplified(phrasing).length, `${key} ${phrasing}`);
  }
  const senses = [["harvest", "n.", "收穫"], ["river", "n.", "河流"], ["address", "n.", "地址"], ["address", "n.", "住處"]].map(([english, pos, meaning]) => ({english, pos, meaning}));
  const report = checkAnswers(listOf([["harvest", "n.", "收穫", "收成/收 成/丰收/收获"], ["address", "n.", "地址", "住所"], ["address", "n.", "住處", "住所"], ["cat", "n.", "貓", "貓咪"]]), senses);
  assert.deepEqual([report.senses, report.missing.length, report.repeated.length, report.simplified.length, report.shared.length, report.unused.length], [4, 1, 1, 2, 1, 1]);
});
