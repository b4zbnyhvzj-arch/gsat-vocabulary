import {previewSenseWord} from "./sense-model.js";
import {createSpellingCheck} from "./adaptive-quiz.js";
import {isBaseOnlyVerb} from "./verb-lexicon.js";

const verbParts = new Set(["v.", "vt.", "vi."]);

function shuffled(items, random) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function prepareWord(word, isAnswer, setting) {
  const parts = word.partOfSpeech?.trim().split(/\s*&\s*/) ?? [];
  const meanings = word.chineseMeanings ?? [];
  const headword = word.english.toLowerCase();
  const { partOfSpeech, meaning } = setting?.sense ?? {
    partOfSpeech: parts.length === 1 ? parts[0] : undefined,
    meaning: meanings[0],
  };
  if (isAnswer && (!partOfSpeech || !parts.includes(partOfSpeech) || !meaning || !meanings.includes(meaning))) {
    throw new Error(`無法出題：${word.english} 缺少已對應的詞義與詞性。`);
  }

  const verbForms = word.verbForms ?? setting?.supplementalVerbForms;
  const forms = verbForms ? [verbForms.base, verbForms.past, verbForms.pastParticiple] : [];
  const hasVerbForms = parts.some(part => verbParts.has(part)) &&
    forms[0] === word.english &&
    forms.every(form => typeof form === "string" && form.trim());

  return { word, headword, parts, partOfSpeech, meaning, verbText: hasVerbForms ? forms.join(" / ") : null };
}

export function meaningKeys(text) {
  return text.normalize("NFKC").toLowerCase().split(/[;、,／/]/u)
    .map(part=>part.replace(/\s+/g,"")).filter(Boolean);
}

// Every meaning the word is given anywhere in the bank, for the rows in this pool.
function meaningsByHeadword(pool, words) {
  const heads = new Map(pool.map(entry => [entry.headword, new Set()]));
  for (const word of words) {
    const keys = heads.get(word.english.toLowerCase());
    if (keys) for (const meaning of word.chineseMeanings ?? []) for (const key of meaningKeys(meaning)) keys.add(key);
  }
  for (const entry of pool) entry.same = heads.get(entry.headword);
  return heads;
}

const LABEL = /(?:^|[;；\s])[a-z]+\.(?=\s|\p{Script=Han})/u;
// Every meaning of a word in one line, with its part of speech wherever that changes.
function labelledMeanings(word) {
  let shown = null;
  return word.chineseMeanings.map(meaning => {
    if (LABEL.test(meaning) && /^[a-z]+\./.test(meaning)) { shown = null; return meaning; }
    const mapped = [...new Set((word.senses ?? []).filter(s => s.meaning === meaning).map(s => s.partOfSpeech))];
    const pos = mapped.join(" & ") || word.partOfSpeech, repeated = pos === shown;
    // A label inside the cell means that the next cell has to say its own again.
    shown = LABEL.test(meaning) ? null : pos;
    return repeated || !pos || pos === "未標示" ? meaning : pos + " " + meaning;
  }).join("；");
}

// The line under an option once the answer is shown: the other language. A sense
// question names the very sense it offered. Saved options carry only IDs or plain
// meanings, so the rest is looked up when the question is drawn.
export function optionNote(option, word, catalogWord, reverse) {
  if (reverse) return option.translation ?? word?.english ?? null;
  const sense = option.senseId && catalogWord?.senses.find(s => s.senseId === option.senseId);
  if (sense) return (sense.pos === "未標示" ? "" : sense.pos + " ") + sense.meaningZh;
  // The word can have changed since the question was made. Then keep what was asked.
  if (!word || (option.translation != null && option.translation !== word.chineseMeanings.join("；"))) return option.translation ?? null;
  return labelledMeanings(word);
}

function selectOptions(answer, candidates, exclusions, reverse, probe) {
  const selected = [answer];
  let bestSize = 1;

  function pick(start) {
    bestSize = Math.max(bestSize, selected.length);
    if (selected.length === 4) return true;
    for (let index = start; index < candidates.length; index++) {
      const candidate = candidates[index];
      if (probe && !probe(candidate)) continue;
      if (reverse && selected.some(option=>candidate.keys.some(k=>option.keys.includes(k)))) continue;
      if (selected.some(option => option.headword === candidate.headword ||
          exclusions.get(candidate.word.id)?.has(option.word.id))) continue;

      selected.push(candidate);
      if (pick(index + 1)) return true;
      selected.pop();
    }
    return false;
  }

  if (!pick(0)) {
    if (probe) return null;
    throw new Error(`無法出題：${answer.word.english} 只有 ${bestSize} 個有效選項，需要 4 個。`);
  }
  return selected;
}

// Null when no four options have exactly one right answer among them.
function createQuestion(answer, pool, random, exclusions, reverse, blockedKeys, allowAlsoRight = false) {
  const isVerb = !reverse && verbParts.has(answer.partOfSpeech) && !isBaseOnlyVerb(answer.word.english);
  if (isVerb && !answer.verbText) {
    if (!random) return null;
    throw new Error(`無法出題：${answer.word.english} 缺少完整動詞三態。`);
  }

  const blocked = reverse ? blockedKeys ?? new Set(pool.filter(c => c.headword === answer.headword)
    .flatMap(c => c.word.chineseMeanings.flatMap(meaningKeys))) : null;
  const eligible = c => c.headword !== answer.headword && !c.word.chineseMeanings.includes(answer.meaning) &&
    (!isVerb || c.verbText) && (!reverse || (c.keys.length && !c.keys.some(k => blocked.has(k))));
  // Any row spelling an option's word, or the asked word, can make that option a second
  // right answer. Those are never offered: only one answer is ever marked right.
  const asked = reverse ? null : meaningKeys(answer.meaning);
  const alsoRight = c => reverse ? c.keys.some(k => answer.same.has(k)) : asked.some(k => c.same.has(k));
  const safe = c => eligible(c) && !alsoRight(c);
  // Availability uses exactly the same four-option search, without shuffling
  // or materializing the entire distractor list for every word.
  if (!random) return selectOptions(answer, pool, exclusions, reverse, allowAlsoRight ? eligible : safe);
  const preferred = [], fallback = [];
  for (const candidate of pool) {
    if (!safe(candidate)) continue;
    const tier = candidate.parts.includes(answer.partOfSpeech) ? preferred : fallback;
    tier.push(candidate);
  }

  let selected;
  try {
    selected = selectOptions(answer, [...shuffled(preferred, random), ...shuffled(fallback, random)], exclusions, reverse);
  } catch (error) {
    // Too few options only because the others would also be right: leave this one out.
    if (selectOptions(answer, pool, exclusions, reverse, eligible)) return null;
    throw error;
  }
  const options = shuffled(selected, random).map(candidate => {
    // Source headwords provide the singular form for noun options.
    return Object.freeze({
      wordId: candidate.word.id,
      english: candidate.word.english,
      translation: reverse ? candidate.word.english : candidate.word.chineseMeanings.join("；"),
      text: reverse ? candidate.meaning : isVerb ? candidate.verbText : candidate.word.english,
      isCorrect: candidate === answer,
    });
  });

  return Object.freeze({
    wordId: answer.word.id,
    ...(reverse ? {prompt:answer.word.english} : {}),
    meaning: answer.meaning,
    partOfSpeech: answer.partOfSpeech,
    options: Object.freeze(options),
  });
}

function exclusionMap(pairs = []) {
  const exclusions = new Map();
  for (const [left, right] of pairs) {
    if (!exclusions.has(left)) exclusions.set(left, new Set());
    if (!exclusions.has(right)) exclusions.set(right, new Set());
    exclusions.get(left).add(right);
    exclusions.get(right).add(left);
  }

  return exclusions;
}

// A single prepared pool per unit for both preview and session construction.
// The requested sense replaces only the answer, never another word's settings.
export function reviewQuestions(bank) {
  const pools = new Map(), blocked = new Map();
  const {wordSettings, excludedPairs} = bank.quizSettings;
  const exclusions = exclusionMap(excludedPairs);
  for (const word of bank.words) {
    if (word.pendingVerbForms) continue;
    const entry = prepareWord(word, false, wordSettings[word.id]);
    entry.keys = meaningKeys(entry.meaning);
    if (!pools.has(word.unitId)) pools.set(word.unitId, []);
    pools.get(word.unitId).push(entry);
    if (!blocked.has(word.unitId)) blocked.set(word.unitId, new Map());
    const unit = blocked.get(word.unitId);
    if (!unit.has(entry.headword)) unit.set(entry.headword, new Set());
    for (const meaning of word.chineseMeanings)
      for (const key of meaningKeys(meaning)) unit.get(entry.headword).add(key);
  }
  const heads = meaningsByHeadword([...pools.values()].flat(), bank.words);
  let canSpell;
  // `allowAlsoRight` only tells whether the bank has the data for a question. It is
  // for the mastery report, never for asking.
  return (word, {skill, meaning, partOfSpeech}, random, allowAlsoRight = false) => {
    if (!partOfSpeech || word.pendingVerbForms) return null;
    if (skill === "spelling") return (canSpell ??= spellingCheck(bank.words))(word.id, {meaning, partOfSpeech})
      ? {wordId: word.id, meaning, partOfSpeech} : null;
    const pool = pools.get(word.unitId);
    if (!pool || pool.length < 4) return null;
    const answer = prepareWord(word, true, {...wordSettings[word.id], sense: {meaning, partOfSpeech}});
    answer.keys = meaningKeys(meaning);
    answer.same = heads.get(answer.headword);
    return createQuestion(answer, pool, random, exclusions, skill === "en-zh",
      blocked.get(word.unitId).get(answer.headword), allowAlsoRight && !random);
  };
}

// Whether a word is the only one that a spelling prompt can mean.
export function spellingCheck(words) {
  const preview = words.map(word => previewSenseWord(word));
  const canSpell = createSpellingCheck(preview, new Map(words.map(w => [w.id, w])));
  const byId = new Map(preview.map(view => [view.wordId, view]));
  return (wordId, {meaning, partOfSpeech}) => byId.has(wordId) &&
    canSpell(byId.get(wordId), {pos: partOfSpeech, meaningZh: meaning});
}

export function createSpellingQuiz(words, unitIds, { kinds, random = Math.random, limit } = {}) {
  if (!Array.isArray(unitIds) || unitIds.length === 0) throw Error("請選擇至少一個單元。");
  if (limit !== undefined && limit !== null && (!Number.isInteger(limit) || limit < 1)) {
    throw Error("抽題數必須是正整數。");
  }
  const preview = words.map(word => previewSenseWord(word, {kinds}));
  const canSpell = createSpellingCheck(preview, new Map(words.map(w => [w.id, w])));
  const scope = new Set(unitIds);
  const buildable = [];
  let skipped = 0;
  for (const [i, word] of words.entries()) {
    if (!scope.has(word.unitId)) continue;
    const {english, senses} = preview[i];
    if (!senses.length) skipped++;
    for (const sense of senses) {
      const {pos:partOfSpeech, meaningZh:meaning} = sense;
      if (word.pendingVerbForms || !canSpell(preview[i], sense)) {
        skipped++;
        continue;
      }
      buildable.push(Object.freeze({
        wordId: word.id,
        unitId: word.unitId,
        english,
        partOfSpeech,
        meaning,
        options: Object.freeze([]),
      }));
    }
  }
  const mixed = shuffled(buildable, random);
  const selected = limit == null ? mixed : mixed.slice(0, limit);
  return { questions: Object.freeze(selected), skipped };
}

export function createMixedQuiz(words, unitIds, {quizSettings, wordIds, limit, reverse=false, random=Math.random, allWords=words}={}) {
  if (!Array.isArray(unitIds) || unitIds.length<2 || new Set(unitIds).size!==unitIds.length)
    throw Error("請勾選至少兩個不同單元。");
  if (limit !== undefined && limit !== null && (!Number.isInteger(limit) || limit < 1))
    throw Error("抽題數必須是正整數。");
  const requested=wordIds && new Set(wordIds);
  if (requested && words.filter(w=>unitIds.includes(w.unitId) && requested.has(w.id)).length!==wordIds.length)
    throw Error("錯題單字與所選單元不符。");
  const questions=unitIds.flatMap(unitId=>{
    const ids=requested ? words.filter(w=>w.unitId===unitId && requested.has(w.id)).map(w=>w.id) : undefined;
    return createQuiz(words,unitId,{quizSettings,random,reverse,wordIds:ids,allWords}).map(q=>Object.freeze({...q,unitId}));
  });
  const mixed = shuffled(questions,random);
  return Object.freeze(limit == null ? mixed : mixed.slice(0, limit));
}

function getRequestedIds(wordIds, words, unitWordIds) {
  if (!Array.isArray(wordIds) || wordIds.length === 0) {
    throw new Error("無法出題：指定的單字 ID 清單必須是非空陣列。");
  }

  const requested = new Set();
  for (const id of wordIds) {
    if (typeof id !== "string" || !id.trim()) {
      throw new Error("無法出題：單字 ID 格式不正確。");
    }
    if (requested.has(id)) throw new Error(`無法出題：指定的單字 ID 重複（${id}）。`);
    if (!unitWordIds.has(id)) {
      const reason = words.some(word => word.id === id) ? "單字 ID 不屬於所選單元" : "找不到單字 ID";
      throw new Error(`無法出題：${reason}（${id}）。`);
    }
    requested.add(id);
  }
  return requested;
}

/** Creates an immutable round, without the words that have no question with a single right
 * answer. allWords is every row whose meanings count. wordIds limits answers only. random returns a number in [0, 1). */
export function createQuiz(words, unitId, { random = Math.random, wordIds, quizSettings, reverse=false, allWords=words } = {}) {
  const unitWords = words.filter(word => word.unitId === unitId);
  const unitWordIds = new Set(unitWords.map(word => word.id));
  const requested = wordIds === undefined ? null : getRequestedIds(wordIds, words, unitWordIds);
  if (unitWords.length === 0) throw new Error("無法出題：所選單元沒有單字。");
  if (unitWords.length < 4) throw new Error("無法出題：所選單元不足 4 個單字。");
  if (unitWordIds.size !== unitWords.length) {
    throw new Error("無法出題：所選單元含有重複的單字 ID。");
  }

  const settings = quizSettings?.wordSettings ?? {};
  const exclusions = exclusionMap(quizSettings?.excludedPairs);
  const pool = unitWords.map(word => prepareWord(word, !requested || requested.has(word.id),
    Object.hasOwn(settings, word.id) ? settings[word.id] : undefined));
  meaningsByHeadword(pool, allWords);
  if (reverse) for (const entry of pool) entry.keys=meaningKeys(entry.meaning??"");
  const answers = requested ? pool.filter(candidate => requested.has(candidate.word.id)) : pool;
  const questions = shuffled(answers, random).map(answer => createQuestion(answer, pool, random, exclusions, reverse)).filter(Boolean);
  if (!questions.length) throw Object.assign(new Error(
    "無法出題：這個單元的題目都會有兩個以上的正確答案。請增加單字，或修改重複的中文意思。"), {code: "no-single-answer"});
  return Object.freeze(questions);
}

export const ADVANCED_QUESTION_TYPE = "authored-cloze:v1";

const blank = "{{blank}}";
const normalizedText = text => text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();

export function validateAdvancedExamples(source) {
  if (source?.schemaVersion !== 1 || !Array.isArray(source.questions)) {
    throw new Error("已發布例句格式不正確，需使用 schemaVersion 1。");
  }
  const isId = id => typeof id === "string" && id.trim() && id === id.trim();
  const questionIds = new Set();
  for (const [index, example] of source.questions.entries()) {
    const { id, unitId, sentence, wordId, distractorIds, choices } = example ?? {};
    const prefix = "例句第 " + (index + 1) + " 題：";
    if (!isId(id) || questionIds.has(id)) {
      throw new Error(prefix + "題目 ID 缺漏或重複。");
    }
    questionIds.add(id);
    if (typeof sentence !== "string" || sentence.split(blank).length !== 2 ||
        !/[a-z]/i.test(sentence.replace(blank, ""))) {
      throw new Error(prefix + "請提供英文例句，並以一個 {{blank}} 標記挖空位置。");
    }
    if (!isId(unitId) || !isId(wordId) || !Array.isArray(distractorIds) || distractorIds.length !== 3 ||
        !distractorIds.every(isId) || new Set([wordId, ...distractorIds]).size !== 4) {
      throw new Error(prefix + "請指定單元 ID 與四個不同的單字 ID。");
    }
    if (!Array.isArray(choices) || choices.length !== 4 || choices.some(choice => typeof choice !== "string" || !choice.trim()) ||
        new Set(choices.map(normalizedText)).size !== 4) throw new Error(prefix + "請提供四個不同的選項文字。");
  }
  return source;
}

export function createAdvancedQuiz(words, unitId, { examples, random = Math.random, quizSettings } = {}) {
  const source = validateAdvancedExamples(examples);
  const pool = new Map(words.filter(word => word.unitId === unitId).map(word => [word.id, word]));
  const exclusions = quizSettings?.excludedPairs ?? [];
  const settings = quizSettings?.wordSettings ?? {};
  const questions = [];
  for (const { id, sentence, wordId, distractorIds, choices } of source.questions.filter(row => row.unitId === unitId)) {
    const ids = [wordId, ...distractorIds];
    const selected = ids.map(id => pool.get(id));
    if (selected.some(word => !word) || exclusions.some(pair => pair.every(id => ids.includes(id)))) continue;
    const [answer] = selected;
    const { meaning } = prepareWord(answer, true, Object.hasOwn(settings, wordId) ? settings[wordId] : undefined);
    const options = shuffled(ids.map((id, index) => Object.freeze({
      translation: selected[index].chineseMeanings.join("；"),
      wordId: id, english: choices[index], text: choices[index], isCorrect: index === 0,
    })), random);
    questions.push(Object.freeze({ type: ADVANCED_QUESTION_TYPE,
      questionId: ADVANCED_QUESTION_TYPE + ":" + id, wordId, meaning,
      prompt: sentence.trim().replace(blank, "＿＿＿"), options: Object.freeze(options) }));
  }
  if (!questions.length) throw new Error("此單元目前沒有可使用的已發布例句。");
  return Object.freeze(shuffled(questions, random));
}

export function scoreAdvancedAnswer(question, position) {
  if (question.type !== ADVANCED_QUESTION_TYPE) throw new Error("不支援此進階題型。");
  if (!Number.isInteger(position) || position < 0 || position >= question.options.length) {
    throw new RangeError("無效的作答位置。");
  }
  const correctPosition = question.options.findIndex(option => option.isCorrect);
  return { correctPosition, isCorrect: position === correctPosition };
}

// Input is already shuffled. Finish unseen words before crossing a cycle
// boundary, without ever selecting a word twice in the same quiz.
export function drawQuestions(questions, unitId, limit, history = []) {
  if (!Number.isSafeInteger(limit) || limit < 1) throw Error("抽題數必須是正整數。");
  const units = new Map(history.map(row => [row.unitId, new Set(row.wordIds)]));
  const available = new Map();
  for (const q of questions) {
    const id = q.unitId ?? unitId;
    if (!available.has(id)) available.set(id, new Set());
    available.get(id).add(q.wordId);
  }
  for (const [id, ids] of available) {
    units.set(id, new Set([...units.get(id) ?? []].filter(key => ids.has(key))));
  }
  const fresh = [], repeats = [];
  for (const q of questions) {
    (units.get(q.unitId ?? unitId).has(q.wordId) ? repeats : fresh).push(q);
  }
  const selected = fresh.concat(repeats).slice(0, limit);
  for (const q of selected) {
    const id = q.unitId ?? unitId;
    const seen = units.get(id);
    if (seen.size === available.get(id).size) seen.clear();
    seen.add(q.wordId);
  }
  return {selected, history: Array.from(units, ([unitId, ids]) => ({unitId, wordIds: [...ids]}))};
}
