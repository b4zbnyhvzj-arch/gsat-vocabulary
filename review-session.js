import {reviewQuestions, createSpellingQuiz, meaningKeys, spellingCheck} from "./quiz.js";
import {createOptionCheck, createSpellingCheck, shownWords} from "./adaptive-quiz.js";
import {previewSenseWord, normalizeGloss} from "./sense-model.js";
import {splitGloss} from "./bank.js";
import {meaningQuestionCheck} from "./meaning-quiz.js";
import {randomId, skillKey, senseSkillKey, skills} from "./learning-record.js";
import {masteryIndex, mastery, dayCounter} from "./mastery.js";

export function questionSource(bank) {
  const words = new Map(bank.words.map(w => [w.id, w]));
  const units = new Map(bank.units.map(u => [u.id, u]));
  return (question, skill, attempt = 0) => {
    const word = words.get(question.wordId);
    const unit = units.get(word.unitId);
    return {...question, id: randomId(), skill, attempt, unitId: word.unitId,
      textbook: unit.textbook ?? null, material: word.source?.material ?? null, english: word.english,
      partOfSpeech: question.partOfSpeech ?? bank.quizSettings.wordSettings[word.id]?.sense?.partOfSpeech ?? word.partOfSpeech};
  };
}

export function buildSession(bank, picks, {mode = "smart", retries = 2, random = Math.random}) {
  if (!Number.isInteger(retries) || retries < 0 || retries > 3) throw Error("重測上限應為 0–3。");
  const source = questionSource(bank);
  const make = reviewQuestions(bank);
  const questions = [], skipped = [];
  for (const {word, target} of picks) {
    const q = make(word, target, random);
    if (q) questions.push(source(q, target.skill));
    else skipped.push({wordId: word.id, reason: "詞義或有效選項不足。"});
  }
  if (!questions.length) return {status: "empty", skipped};
  return {version: 1, id: randomId(), mode, status: "active", questions, skipped,
    retries, index: 0, answers: [], initial: questions.length};
}

export function current(session, token) {
  const q = session?.questions?.[session.index];
  if (session?.version !== 1 || session.status !== "active" || !q || q.id !== token ||
      session.index !== session.answers.length) throw Error("作答進度已變更，請重新開啟複習。");
  return q;
}

export function nextSession(session, event) {
  const q = current(session, event.id);
  if (event.sessionId !== session.id || event.wordId !== q.wordId) throw Error("工作階段不符。");
  const questions = [...session.questions];
  const index = session.index + 1;
  if (!event.isCorrect && q.attempt < session.retries) {
    // Reuse exactly the initial options. Leave up to two intervening cards.
    let insert = Math.min(index + 2, questions.length);
    if (session.mode === "daily") {
      while (insert > index && questions[insert - 1].skill !== q.skill) insert--;
    }
    questions.splice(insert, 0, {...q, attempt: q.attempt + 1, id: randomId()});
  }
  const answers = [...session.answers, event];
  return {...session, index, questions, answers, status: index === questions.length ? "completed" : "active"};
}

export function summary(session, events, catalog = null) {
  // Later ordinary quizzes cannot retroactively change a completed result.
  const end = events.findLastIndex(e => e.id === session.answers.at(-1).id);
  if (end < 0) throw Error("找不到本輪最後一筆作答。");
  const groups = masteryIndex(events.slice(0, end + 1), null, null, dayCounter(catalog));
  const first = session.answers.filter(e => e.first);
  const next = new Map();
  for (const e of events) if (e.sessionId === session.id) next.set(skillKey(e), e);
  const targets = [...next.values()].map(e => ({wordId: e.wordId, skill: e.skill,
    level: mastery(groups.get(skillKey(e))).level, due: e.schedule.due}));
  const unmastered = new Map();
  for (const target of targets) {
    if (target.level < (unmastered.get(target.wordId)?.level ?? 3)) unmastered.set(target.wordId, target);
  }
  return {firstAccuracy: first.filter(e => e.isCorrect).length / first.length,
    retests: session.answers.length - first.length, unmastered: [...unmastered.values()], targets};
}

// Ordinary quizzes never repeat a question, so the saved questions and the
// answers so far describe the whole round.
// Version 2 has questions that versions before 0.19.35 cannot show. They leave it alone.
// Version 3 mixes them with questions about senses, which 0.19.35 cannot either.
const typedQuestion = q => q.skill === "meaning";
export const quizInProgress = saved => [1, 2, 3].includes(saved?.plan?.version) && saved.answers.length > 0 &&
  saved.answers.length < saved.plan.questions.length;

export function quizPlan(round, labels) {
  const {id, unitId, advanced, adaptive = false, spellingMode = false, meaningMode = false, senseMode = false, mixed, mixLimit,
    reverse, questions, insights, mix, beforeStates} = round;
  const levels = beforeStates && new Map(questions.map(q =>
    [q.senseId, {mastery: beforeStates.get(q.senseId)?.mastery ?? 0}]));
  return structuredClone({version: meaningMode ? 2 : questions.some(typedQuestion) ? 3 : 1, ...(meaningMode && {meaningMode}), id, unitId, advanced, adaptive, spellingMode, senseMode, mixed, mixLimit,
    reverse, questions, insights, mix, beforeStates: levels, labels});
}

export const missedQuestion = (question, event) => ({
  wordId: question.wordId,
  senseId: event.evidence?.senseId ?? question.senseId ?? null,
  event,
  unsure: event.unsure === true,
  english: question.english,
  meaning: question.skill === "meaning" ? event.meaning : question.meaning,
  partOfSpeech: (question.skill === "meaning" ? event : question).partOfSpeech ?? "",
});

export const scoreId = (round, unitId) => round.mixed ? round.id + ":" + round.mixed.indexOf(unitId) : round.id;

// Options are fixed when a round starts. Since then the asked word may have gained
// the meaning of a wrong option, or a wrong option the asked meaning. Either way a
// right answer would be marked wrong. Counts every row that spells the word shown,
// in any unit and under any ID. Returns whether a question still has one right answer.
function oneAnswerCheck(bank) {
  const rows = new Map(), heads = new Map();
  for (const {id, english, chineseMeanings} of bank.words) {
    const keys = chineseMeanings.flatMap(meaningKeys), name = english.toLowerCase();
    rows.set(id, keys);
    heads.set(name, (heads.get(name) ?? []).concat(keys));
  }
  const meaningsOf = text => heads.get(text.toLowerCase()) ?? [];
  return q => {
    const wrong = q.options.filter(o => !o.isCorrect);
    if (q.skill === "en-zh") {
      const keys = new Set([...meaningsOf(q.english), ...rows.get(q.wordId) ?? []]);
      return !wrong.some(o => meaningKeys(o.text).some(k => keys.has(k)));
    }
    const asked = new Set(meaningKeys(q.meaning));
    return !wrong.some(o => shownWords(o.text).flatMap(meaningsOf).some(k => asked.has(k)));
  };
}

// Why the bank no longer asks what was asked: the same spelling, part of speech and
// meaning, as a whole cell or as one sense inside a cell. Null while it still does.
// Choosing, answering, continuing and explaining a practice all go by this.
export function targetChange(word, {english, partOfSpeech, meaning}) {
  if (!word) return "gone";
  if (english !== undefined && word.english !== english) return "changed";
  const parts = word.partOfSpeech.trim().split(/\s*&\s*/), senses = word.senses ?? [];
  // A word with several parts of speech can be asked under all of them together.
  const samePart = pos => !partOfSpeech || partOfSpeech === pos || (parts.length > 1 && partOfSpeech === word.partOfSpeech);
  const cells = [...senses, ...word.chineseMeanings.filter(m => !senses.some(s => s.meaning === m))
    .flatMap(m => parts.map(pos => ({partOfSpeech: pos, meaning: m})))];
  const holds = cell => (cell.meaning === meaning && samePart(cell.partOfSpeech)) ||
    splitGloss(cell.meaning, cell.partOfSpeech).some(s => normalizeGloss(s.meaningZh) === normalizeGloss(meaning) && samePart(s.pos));
  if (!cells.some(holds)) return "changed";
  return word.pendingVerbForms ? "forms" : null;
}

// A review saved before sense tracking keeps its options too.
export function reviewQuestionCheck(bank) {
  const oneAnswer = oneAnswerCheck(bank), words = new Map(bank.words.map(w => [w.id, w]));
  const stillThere = q => !targetChange(words.get(q.wordId), q);
  let canSpell;
  return q => stillThere(q) && (q.skill === "spelling" ? (canSpell ??= spellingCheck(bank.words))(q.wordId, q) : oneAnswer(q));
}
export const reviewStillFits = (session, bank) => session.questions.slice(session.index).every(reviewQuestionCheck(bank));

// Spelling in a sense round. The catalog can be older than the bank, so words
// changed since then count with the meanings they have now.
function senseSpellingCheck(bank, catalog, unchanged, kinds) {
  const words = new Map(bank.words.map(w => [w.id, w])), known = new Map(catalog.words.map(w => [w.wordId, w]));
  const latest = bank.words.map(w => known.has(w.id) && unchanged(w) ? known.get(w.id) : previewSenseWord(w, {kinds}));
  const canSpell = createSpellingCheck(latest, words, catalog.conflicts);
  return (q, sense) => canSpell(known.get(q.wordId), sense);
}

// Would the current bank still ask exactly this sense question? The catalog can be
// older than the bank, because an unfinished review holds back the migration.
export function senseQuestionCheck(bank, catalog, kinds) {
  const words = new Map(bank.words.map(w => [w.id, w]));
  const senses = new Map((catalog?.words ?? []).flatMap(w => w.senses.map(s => [s.senseId, s])));
  const built = catalog?.bankToken && catalog.bankToken !== JSON.stringify(bank)
    ? new Map(JSON.parse(catalog.bankToken).words.map(w => [w.id, w])) : words;
  const cells = w => JSON.stringify([w?.partOfSpeech, w?.chineseMeanings, w?.senses]);
  const unchanged = w => cells(built.get(w.id)) === cells(w);
  // A word may gain other meanings, as long as exactly one is still the asked one.
  const stillAsked = (word, sense) => {
    if (unchanged(word)) return true;
    const now = previewSenseWord(word, {kinds});
    return now.kind === "word" && now.senses.filter(s => s.pos === sense.pos && s.meaningZh === sense.meaningZh).length === 1;
  };
  const oneAnswer = createOptionCheck(bank.words);
  let canSpell;
  return q => {
    const word = words.get(q.wordId), sense = senses.get(q.senseId);
    return Boolean(word && word.unitId === q.unitId && word.english === q.english &&
      sense && sense.pos === q.partOfSpeech && sense.meaningZh === q.meaning && stillAsked(word, sense) &&
      (q.skill === "spelling" ? (canSpell ??= senseSpellingCheck(bank, catalog, unchanged, kinds))(q, sense) : oneAnswer(q)) &&
      (q.skill !== "context-sense" || sense.examples.some(e => e.exampleId === q.exampleId &&
        e.quizAllowed && e.sentence === q.prompt)));
  };
}

export const BANK_CHANGED = "題庫已更新，這題已略過。";
// Leaves out the unanswered questions the bank no longer asks. Answers stay as they are.
export function dropChanged(session, fits) {
  const rest = session.questions.slice(session.index), dropped = rest.filter(q => !fits(q));
  if (!dropped.length) return {session, dropped};
  const questions = session.questions.slice(0, session.index).concat(rest.filter(q => !dropped.includes(q)));
  return {dropped, session: {...session, questions,
    initial: session.initial === undefined ? undefined : session.initial - dropped.filter(q => q.attempt === 0).length,
    skipped: [...session.skipped ?? [], ...dropped.map(q => ({wordId: q.wordId, senseId: q.senseId, reason: BANK_CHANGED}))],
    status: session.index === questions.length ? "completed" : "active"}};
}

// Would the current bank still ask exactly this? Meanings match as a whole,
// like the question builders, never as part of a longer one.
export function quizQuestionCheck(bank, kinds) {
  const words = new Map(bank.words.map(w => [w.id, w]));
  const senseKeyOf = q => JSON.stringify([q.wordId, q.partOfSpeech, q.meaning]);
  let askable, oneAnswer, sameMeanings;
  const matches = (q, word) => {
    if (q.skill === "meaning") return (sameMeanings ??= meaningQuestionCheck(bank, kinds))(q);
    if (q.skill === "spelling") {
      askable ??= new Set(createSpellingQuiz(bank.words, [...new Set(bank.words.map(w => w.unitId))], {kinds})
        .questions.map(senseKeyOf));
      return askable.has(senseKeyOf(q));
    }
    return word.chineseMeanings.includes(q.meaning) &&
      (q.partOfSpeech === word.partOfSpeech || word.partOfSpeech.split(/\s*&\s*/).includes(q.partOfSpeech)) &&
      // Another option may have gained this meaning, which would make two right answers.
      // Authored sentences decide their own options.
      (q.skill === "cloze" || ((oneAnswer ??= oneAnswerCheck(bank))(q) &&
        q.options.every(o => o.isCorrect || !words.get(o.wordId)?.chineseMeanings.includes(q.meaning))));
  };
  return q => {
    const word = words.get(q.wordId);
    return Boolean(word && word.unitId === q.unitId && (word.english === q.english || (q.skill === "meaning" && word.english.trim() === q.english)) && matches(q, word));
  };
}

// The score of a round follows from its stored answers alone.
export function tally(plan, answers) {
  const scores = new Map(), mistakes = [];
  answers.forEach((event, i) => {
    const {unitId} = plan.questions[i];
    const score = scores.get(unitId) ?? {id: scoreId(plan, unitId), unitId, totalQuestions: 0, correctCount: 0};
    scores.set(unitId, {...score, completedAt: event.at, totalQuestions: score.totalQuestions + 1,
      correctCount: score.correctCount + Number(event.isCorrect)});
    if (!event.isCorrect) mistakes.push(missedQuestion(plan.questions[i], event));
  });
  return {scores, mistakes, events: [...answers], correctCount: answers.length - mistakes.length};
}

// A sense round, or one that asks to type the meaning, leaves out the questions that no longer match the word bank. Its
// shorter `plan` has to be stored before the next answer. Any other round, or one
// with nothing left, returns null.
export function resumeQuiz({plan: saved, answers}, bank, catalog, kinds) {
  const index = answers.length, unanswered = saved.questions.slice(index);
  const bySense = saved.senseMode && senseQuestionCheck(bank, catalog, kinds), byWord = quizQuestionCheck(bank, kinds);
  const remaining = unanswered.filter(q => bySense && !typedQuestion(q) ? bySense(q) : byWord(q));
  const newSkips = unanswered.length - remaining.length;
  if (newSkips && (!(saved.senseMode || saved.meaningMode) || !remaining.length)) return null;
  const plan = newSkips ? {...saved, questions: saved.questions.slice(0, index).concat(remaining)} : saved;
  // Same sense after a sync: answer it against the current catalog.
  const questions = plan.questions.slice(0, index).concat(plan.senseMode
    ? remaining.map(q => typedQuestion(q) ? q : {...q, generation: catalog.map.generation}) : remaining);
  const {version, labels, ...round} = plan;
  return {...round, plan, newSkips, bankSkipped: newSkips, isReview: false, questions, index, ...tally(plan, answers),
    senseCatalog: catalog ?? null, answer: null, timer: null};
}

const senseText = value => typeof value === "string" && !!value.trim();
const validSenseId = id => typeof id === "string" && /^s_[0-9a-f]{32}$/.test(id);

function incompatibleError(message) {
  const error = Error(message);
  error.code = "incompatible";
  return error;
}

function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

function validateSenseQuestion(q, expectedGeneration, {initial = false} = {}) {
  if (!q || typeof q !== "object") throw incompatibleError("題目快照格式無效。");
  if (![q.id, q.rootId, q.wordId, q.unitId, q.english, q.partOfSpeech, q.meaning, q.prompt].every(senseText) ||
      !validSenseId(q.senseId) || !skills.includes(q.skill) ||
      !Number.isSafeInteger(q.attempt) || q.attempt < 0 ||
      (initial && q.attempt !== 0) ||
      (q.attempt === 0) !== (q.rootId === q.id) ||
      !Number.isSafeInteger(q.generation) || q.generation <= 0 ||
      (expectedGeneration != null && q.generation !== expectedGeneration)) {
    throw incompatibleError("題目詞義身分或世代不符。");
  }
  const exampleId = q.exampleId ?? null;
  if (q.skill === "context-sense" ? !senseText(exampleId) : (exampleId !== null && !senseText(exampleId))) {
    throw incompatibleError("題目例句資訊無效。");
  }
  const range = q.range ?? null;
  if (range !== null && (!Array.isArray(range) || range.length !== 2 ||
      !Number.isInteger(range[0]) || !Number.isInteger(range[1]) || range[0] < 0 || range[0] >= range[1])) {
    throw incompatibleError("題目高亮範圍無效。");
  }
  if (!Array.isArray(q.options)) throw incompatibleError("題目選項無效。");
  if (q.skill === "spelling") {
    if (q.options.length !== 0) throw incompatibleError("拼寫題不應包含選項。");
    return;
  }
  if (q.options.length !== 4) throw incompatibleError("選擇題必須恰有四個選項。");
  let correctCount = 0;
  for (const o of q.options) {
    if (!o || typeof o !== "object" || !senseText(o.wordId) || !senseText(o.text) ||
        typeof o.isCorrect !== "boolean" || (o.senseId !== null && !validSenseId(o.senseId))) {
      throw incompatibleError("題目選項格式無效。");
    }
    if (o.isCorrect) {
      correctCount++;
      if (o.wordId !== q.wordId || o.senseId !== q.senseId) {
        throw incompatibleError("正解選項與目標詞義不符。");
      }
    } else if (o.senseId === q.senseId || o.wordId === q.wordId) {
      throw incompatibleError("干擾選項不可與目標單字或詞義相同。");
    }
  }
  if (correctCount !== 1) throw incompatibleError("選擇題必須恰有一個正解。");
}

export function startSenseSession(plan, mode, retries, guard, generation) {
  if (!plan || !Array.isArray(plan.questions)) throw Error("複習計畫格式無效。");
  if (!senseText(mode)) throw Error("複習模式無效。");
  if (!Number.isInteger(retries) || retries < 0 || retries > 3) throw Error("重測上限應為 0–3。");
  if (!guard || typeof guard !== "object" || !Number.isSafeInteger(guard.epoch) || guard.epoch < 0) {
    throw Error("版本保護資訊無效。");
  }
  if (!Number.isSafeInteger(generation) || generation <= 0) throw Error("詞義世代無效。");

  const seenIds = new Set();
  const questions = plan.questions.map(q => {
    const copy = structuredClone(q);
    validateSenseQuestion(copy, generation, {initial: true});
    if (seenIds.has(copy.id)) throw Error("複習計畫包含重複題目識別碼。");
    seenIds.add(copy.id);
    return deepFreeze(copy);
  });
  const skipped = deepFreeze(structuredClone(plan.skipped ?? []));

  return {
    version: 2,
    id: randomId(),
    mode,
    status: questions.length ? "active" : "completed",
    questions: Object.freeze(questions),
    skipped,
    retries,
    index: 0,
    answers: Object.freeze([]),
    initial: questions.length,
    epoch: guard.epoch,
    generation,
  };
}

export function currentSense(session, token) {
  if (!session || typeof session !== "object" || session.version !== 2) {
    throw incompatibleError("複習工作階段版本不符，已保留原始資料。");
  }
  if (session.status !== "active" || !senseText(session.id) ||
      !Number.isSafeInteger(session.generation) || session.generation <= 0 ||
      !Number.isSafeInteger(session.epoch) || session.epoch < 0 ||
      !Number.isInteger(session.retries) || session.retries < 0 || session.retries > 3 ||
      !Array.isArray(session.questions) || !Array.isArray(session.answers) ||
      !Number.isInteger(session.index) || session.index < 0 ||
      session.index !== session.answers.length || session.index >= session.questions.length) {
    throw incompatibleError("作答進度或工作階段已變更，已保留原始資料。");
  }
  for (let i = 0; i < session.index; i++) {
    const prevQ = session.questions[i];
    const prevA = session.answers[i];
    if (!prevQ || !prevA || prevA.id !== prevQ.id || prevA.sessionId !== session.id ||
        prevA.wordId !== prevQ.wordId || prevA.evidence?.senseId !== prevQ.senseId ||
        prevA.evidence?.rootId !== prevQ.rootId || prevA.evidence?.generation !== session.generation) {
      throw incompatibleError("歷史作答與題目快照不符，已保留原始資料。");
    }
  }
  const q = session.questions[session.index];
  if (!q || !senseText(token) || q.id !== token) {
    throw incompatibleError("作答進度已變更，請重新開啟複習。");
  }
  validateSenseQuestion(q, session.generation);
  return deepFreeze(q);
}

export function nextSenseSession(session, event) {
  const q = currentSense(session, event?.id);
  if (!event || event.version !== 2 || event.sessionId !== session.id ||
      event.wordId !== q.wordId || event.skill !== q.skill ||
      event.attempt !== q.attempt || event.first !== (q.attempt === 0) ||
      typeof event.isCorrect !== "boolean" || event.evidence?.v !== 1 ||
      event.evidence.senseId !== q.senseId || event.evidence.rootId !== q.rootId ||
      event.evidence.generation !== session.generation) {
    throw incompatibleError("工作階段或詞義證據不符。");
  }
  const questions = [...session.questions];
  const index = session.index + 1;
  if (!event.isCorrect && q.attempt < session.retries) {
    // Reuse the frozen options and rootId; keep up to two intervening cards
    // and never cross daily's zh-en -> en-zh phase boundary.
    let insert = Math.min(index + 2, questions.length);
    if (session.mode === "daily") {
      while (insert > index && questions[insert - 1].skill !== q.skill) insert--;
    }
    questions.splice(insert, 0, deepFreeze({...q, attempt: q.attempt + 1, id: randomId()}));
  }
  const answers = Object.freeze([...session.answers, event]);
  return {
    ...session,
    index,
    questions: Object.freeze(questions),
    answers,
    status: index === questions.length ? "completed" : "active",
  };
}

export function senseSummary(session, statesAtEnd) {
  if (!session || session.version !== 2 || session.status !== "completed" ||
      !Array.isArray(session.answers) || session.index !== session.answers.length) {
    throw Error("工作階段未完成或已變更。");
  }
  if (!(statesAtEnd instanceof Map)) throw Error("缺少結算時的詞義掌握狀態。");

  const first = session.answers.filter(e => e.first === true);
  const firstAccuracy = first.length ? first.filter(e => e.isCorrect).length / first.length : 0;
  const retests = session.answers.length - first.length;

  const seen = new Map();
  for (const e of session.answers) {
    const senseId = e?.evidence?.senseId;
    if (!validSenseId(senseId)) throw Error("作答缺少有效詞義證據。");
    seen.set(senseSkillKey(senseId, e.skill), {wordId: e.wordId, senseId, skill: e.skill});
  }
  const targets = [...seen.values()].map(({wordId, senseId, skill}) => ({
    wordId,
    senseId,
    skill,
    level: statesAtEnd.get(senseId)?.mastery ?? 0,
  }));

  return {firstAccuracy, retests, targets};
}
