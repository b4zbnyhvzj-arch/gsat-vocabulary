// Builds the questions that show an English word and ask for its Chinese meaning.
// One question for each spelling in a round: every sense of every bank row with that
// spelling is a right answer, so the same prompt never comes twice.
import {previewSenseWord, normalizeGloss} from "./sense-model.js";
import {splitGloss} from "./bank.js";
import {randomId} from "./learning-record.js";
import {acceptedKeys, phrasingsFor} from "./meaning-match.js";

const NO_POS = "未標示";
function sensesOf(word, kinds) {
  const {senses} = previewSenseWord(word, {kinds});
  // Senses the catalog holds back still have a meaning the learner can type.
  const list = senses.length ? senses.map(s => ({pos: s.pos, meaning: s.meaningZh})) :
    word.chineseMeanings.flatMap(cell => {
      const pieces = splitGloss(cell, word.partOfSpeech);
      return pieces.length ? pieces.map(p => ({pos: p.pos, meaning: p.meaningZh})) : [{pos: word.partOfSpeech, meaning: cell}];
    });
  const seen = new Set();
  return list.filter(({pos, meaning}) => {
    const key = JSON.stringify([pos, normalizeGloss(meaning ?? "")]);
    return typeof meaning === "string" && meaning.trim() && !seen.has(key) && seen.add(key);
  });
}

// Every sense that counts as right, by spelling, in bank order.
function sensesBySpelling(bank, kinds) {
  const heads = new Map();
  for (const word of bank.words) {
    const head = word.english.trim();
    if (!heads.has(head)) heads.set(head, []);
    heads.get(head).push(...sensesOf(word, kinds).map(sense => ({wordId: word.id, unitId: word.unitId, ...sense})));
  }
  return heads;
}
const indexes = new WeakMap();
function indexOf(bank, kinds) {
  let cached = indexes.get(bank);
  if (!cached || cached.kinds !== kinds) indexes.set(bank, cached = {kinds, heads: sensesBySpelling(bank, kinds)});
  return cached.heads;
}

// A miss says nothing about which sense was meant. Like the other quizzes on a whole word,
// it goes to the sense chosen in the word's settings, else to the first one of its row.
function missedTarget(targets, word, setting) {
  const own = targets.findIndex(t => t.wordId === word.id);
  if (!setting) return own;
  const glosses = [setting.meaning, ...splitGloss(setting.meaning, setting.partOfSpeech).map(p => p.meaningZh)].map(normalizeGloss);
  const chosen = targets.findIndex(t => t.wordId === word.id && glosses.includes(normalizeGloss(t.meaning)) &&
    (!setting.partOfSpeech || setting.partOfSpeech.split(/\s*&\s*/).includes(t.pos) || splitGloss(setting.meaning, setting.partOfSpeech).some(p => p.pos === t.pos)));
  return chosen < 0 ? own : chosen;
}

const answerable = t => [t.meaning, ...t.accepted].some(text => acceptedKeys(text, t.pos).size);
// `missOf` picks the sense that a miss goes to, or -1 when the word cannot be asked.
function questionMaker(bank, {answers, kinds}) {
  const heads = indexOf(bank, kinds);
  const units = new Map(bank.units.map(u => [u.id, u])), words = new Map(bank.words.map(w => [w.id, w]));
  return (word, missOf) => {
    const english = word.english.trim();
    const targets = heads.get(english).map(t => ({...t, own: t.wordId === word.id, accepted: phrasingsFor(answers, english, t),
      textbook: units.get(t.unitId)?.textbook ?? null, material: words.get(t.wordId).source?.material ?? null}));
    const missed = missOf(targets);
    if (missed < 0) return null;
    return {id: randomId(), skill: "meaning", attempt: 0, wordId: word.id, unitId: word.unitId, english,
      prompt: english, meaning: targets[missed].meaning, missed, targets, options: [],
      partOfSpeech: [...new Set(targets.map(t => t.pos))].filter(pos => pos !== NO_POS).join(" / ")};
  };
}

// For a round by sense: turns a question about one sense into one that is typed. Every
// meaning of the word is right as always, but a miss goes to the sense that was chosen.
// Null when that sense cannot be typed.
export function meaningForSense(bank, {answers = null, kinds} = {}) {
  const make = questionMaker(bank, {answers, kinds}), words = new Map(bank.words.map(w => [w.id, w]));
  return q => {
    const word = words.get(q.wordId);
    if (!word || word.pendingVerbForms) return null;
    const typed = make(word, targets => targets.findIndex(t => t.own && t.pos === q.partOfSpeech &&
      normalizeGloss(t.meaning) === normalizeGloss(q.meaning) && answerable(t)));
    return typed && {...typed, id: q.id, senseId: q.senseId};
  };
}

export function createMeaningQuiz(bank, unitIds, {answers = null, kinds, random = Math.random} = {}) {
  const make = questionMaker(bank, {answers, kinds}), scope = new Set(unitIds), asked = new Set();
  const questions = [];
  let skipped = 0;
  for (const word of bank.words) {
    const english = word.english.trim();
    if (!scope.has(word.unitId) || word.pendingVerbForms || asked.has(english)) continue;
    const question = make(word, targets => targets.some(t => t.own && answerable(t))
      ? missedTarget(targets, word, bank.quizSettings.wordSettings[word.id]?.sense) : -1);
    if (!question) { skipped++; continue; }
    asked.add(english);
    questions.push(question);
  }
  for (let i = questions.length - 1; i > 0; i--) {
    const j = Math.min(i, Math.floor(random() * (i + 1)));
    [questions[i], questions[j]] = [questions[j], questions[i]];
  }
  return {questions, skipped};
}

const same = targets => JSON.stringify(targets.map(t => [t.wordId, t.unitId, t.pos, t.meaning]));
// Would the current bank still accept exactly these meanings for this spelling?
export function meaningQuestionCheck(bank, kinds) {
  const heads = indexOf(bank, kinds);
  return q => heads.has(q.english) && same(heads.get(q.english)) === same(q.targets);
}

// The other meanings to show after an answer: every distinct gloss except the given sense.
export function otherMeanings(question, {wordId, partOfSpeech, meaning}) {
  const key = (pos, text) => JSON.stringify([pos, normalizeGloss(text)]);
  const seen = new Set([key(partOfSpeech, meaning)]);
  return question.targets.filter(t => {
    const own = key(t.pos, t.meaning);
    return !seen.has(own) && seen.add(own);
  });
}
export const shownPos = pos => pos === NO_POS ? "" : pos ?? "";
