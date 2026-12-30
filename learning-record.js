import {matchMeaning} from "./meaning-match.js";
// Only this boundary turns an actual response into evidence. UI supplies no score.
export const skills = ["en-zh", "zh-en", "spelling", "cloze", "context-sense"];
// Passed instead of an option index or a text when the learner is not sure. Only the
// button can pass it: no typed text is ever the same.
export const UNSURE = Symbol("unsure");
export const UNSURE_TEXT = "不確定";
export const senseKey = ({wordId, partOfSpeech, meaning}) =>
  JSON.stringify([wordId, partOfSpeech ?? null, meaning ?? null]);
export const skillKey = event => JSON.stringify([senseKey(event), event.skill]);
export const randomId = () => Array.from(crypto.getRandomValues(new Uint32Array(4)),
  n => n.toString(16).padStart(8, "0")).join("");
const text = value => typeof value === "string" && !!value.trim();
const normalize = value => value.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();

const validSense = id => typeof id === "string" && /^s_[0-9a-f]{32}$/.test(id);
export const senseSkillKey = (senseId,skill) => JSON.stringify([senseId,skill]);

function validEvidence(e, skill) {
  return e?.v === 1 && Object.keys(e).length === 6 && validSense(e.senseId) && text(e.rootId) &&
    Number.isSafeInteger(e.generation) && e.generation > 0 &&
    (text(e.exampleId) || (skill !== "context-sense" && e.exampleId === null)) &&
    (e.selectedSenseId === null || validSense(e.selectedSenseId));
}

// A result-screen drill has a separate score/session, but the answer has
// just been shown. Preserve its real first-attempt flag for round scoring.
export const independentRecall = e => e.hinted === false && firstEncounter(e);
// The same, whether or not a hint was used.
export function firstEncounter(e) {
  return e.version === 2 && text(e.sessionId) && e.mode !== "drill" && e.first === true &&
    (e.attempt == null || e.attempt === 0) && typeof e.isCorrect === "boolean";
}

// Typing the Chinese meaning. The answer belongs to the sense it fits, which can sit in
// another row with the same spelling. `claim` is the sense the learner says they meant
// after a miss. See question.missed for the sense that a miss or an unsure answer goes to.
function recordMeaning(question, response, {sessionId, mode, hinted = false, now = Date.now(), elapsedMs = 0, claim}) {
  const {id, english, targets, attempt} = question, unsure = response === UNSURE && claim === undefined;
  if (![id, sessionId, mode, english, unsure ? UNSURE_TEXT : response].every(text) || response.length > 200 || typeof hinted !== "boolean" ||
      !Number.isInteger(attempt) || attempt < 0 || !Number.isFinite(now) || !Number.isFinite(elapsedMs) || elapsedMs < 0 ||
      !Array.isArray(targets) || !targets[question.missed] || (claim !== undefined && !targets[claim]) ||
      !targets.every(t => [t.wordId, t.unitId, t.pos, t.meaning].every(text))) throw Error("作答資料不完整。");
  const hit = unsure ? -1 : claim ?? matchMeaning(response, targets);
  const {wordId, unitId, pos, meaning, textbook, material} = targets[hit < 0 ? question.missed : hit];
  return {...(unsure && {unsure: true}), ...(claim !== undefined && {claimed: true}), version: 2, id, sessionId, mode, wordId, unitId,
    textbook: textbook ?? null, material: material ?? null, skill: "meaning", meaning, partOfSpeech: pos,
    attempt, first: attempt === 0, hinted, isCorrect: hit >= 0, correctAnswer: meaning,
    userAnswer: unsure ? UNSURE_TEXT : response, selectedWordId: null, at: new Date(now).toISOString(),
    elapsedMs: Math.round(elapsedMs), position: null, correct: null, prompt: english, choices: []};
}

// Versions before 0.19.35 refuse the whole history if one answer has a skill they do not
// know, or a spelling answer marked unsure. So these answers are stored as spelling with a
// mark of their own, and as not the first try. Those versions list them under the same sense,
// but neither raise nor lower a level by them: a first try would lower the one of real spelling.
export function storedEvent(event) {
  if (event.skill !== "meaning") return event;
  const {unsure, ...rest} = event;
  return {...rest, skill: "spelling", first: false, input: unsure ? "meaning-unsure" : "meaning"};
}
function fromStored(event) {
  if (event.skill !== "spelling" || !["meaning", "meaning-unsure"].includes(event.input)) return event;
  const {input, ...rest} = event;
  return {...rest, skill: "meaning", first: rest.attempt === 0, ...(input === "meaning-unsure" && {unsure: true})};
}

export function recordAnswer(question, response, {sessionId, mode, hinted = false,
  now = Date.now(), elapsedMs = 0, claim} = {}) {
  if (question.skill === "meaning")
    return recordMeaning(question, response, {sessionId, mode, hinted, now, elapsedMs, claim});
  const {id, wordId, unitId, skill, meaning, partOfSpeech, textbook, material, attempt, options} = question;
  if (![id, wordId, unitId, sessionId, mode, meaning].every(text) || !skills.includes(skill) ||
      !Number.isInteger(attempt) || attempt < 0 || typeof hinted !== "boolean" ||
      !Number.isFinite(now) || !Number.isFinite(elapsedMs) || elapsedMs < 0)
    throw Error("作答資料不完整。");
  const spelling = skill === "spelling";
  const unsure = !spelling && response === UNSURE;
  const correct = spelling ? null : options.findIndex(o => o.isCorrect);
  // Versions before 0.19.7 reject the whole history if an answer has no option
  // number. An unsure answer names a wrong option only so they read it as not
  // correct. It was never chosen: check `unsure` before using position/userAnswer.
  const position = spelling ? null : unsure ? options.findIndex(o => !o.isCorrect) : response;
  if (spelling ? (!text(response) || !text(question.english) || response.length > 200) :
      (!Number.isInteger(position) || !options[position] || options[correct]?.wordId !== wordId ||
       options.filter(o => o.isCorrect).length !== 1)) throw Error("無效的答案。");
  const userAnswer = spelling ? response : options[position].text;
  const correctAnswer = spelling ? question.english : options[correct].text;
  const isCorrect = spelling ? normalize(userAnswer) === normalize(correctAnswer) : position === correct;
  const extra = {};
  if (skill === "context-sense" || question.senseId !== undefined || question.evidence !== undefined) {
    const source = question.evidence ?? question;
    const evidence = {v:1,senseId:source.senseId,rootId:source.rootId,
      exampleId:source.exampleId ?? null,generation:source.generation,
      selectedSenseId:spelling || unsure ? null : options[position].senseId ?? null};
    if (!validEvidence(evidence,skill) || (question.evidence && question.evidence.v !== 1) ||
        (question.senseId && evidence.senseId !== question.senseId) ||
        ((attempt === 0) !== (evidence.rootId === id)) ||
        (!spelling && (options.length !== 4 || options[correct].senseId !== evidence.senseId ||
          !options.every(o=>text(o.wordId) && text(o.text) && typeof o.isCorrect === "boolean" &&
            (o.senseId === null || validSense(o.senseId)) &&
            (o.isCorrect || (o.senseId !== evidence.senseId && o.wordId !== wordId))))) ||
        (skill === "context-sense" && !text(question.prompt))) throw Error("題目詞義證據無效。");
    extra.evidence = evidence;
  }
  if (unsure) extra.unsure = true;
  return {...extra, version: 2, id, sessionId, mode, wordId, unitId, textbook: textbook ?? null,
    material: material ?? null, skill, meaning, partOfSpeech: partOfSpeech ?? null,
    attempt, first: attempt === 0, hinted, isCorrect, correctAnswer, userAnswer,
    selectedWordId: spelling || unsure || isCorrect ? null : options[position].wordId,
    at: new Date(now).toISOString(), elapsedMs: Math.round(elapsedMs), position, correct,
    prompt: question.prompt ?? meaning, choices: spelling ? [] : options.map(o => o.text)};
}

// The service refuses more than 50 rows or 1,500,000 characters, counting the
// whole request. Take what fits from the front. A row too long to go even alone is
// passed over, so it cannot hold up the rows behind it.
const EMPTY_REQUEST = JSON.stringify({key:"0".repeat(64), op:"append", events:[]}).length;
export function requestBatch(items, limit = 1500000) {
  const batch = [];
  let size = EMPTY_REQUEST;
  for (const item of items) {
    const length = JSON.stringify(item.row).length;
    if (EMPTY_REQUEST + length > limit) continue;
    size += length + (batch.length ? 1 : 0);
    if (size > limit) break;
    if (batch.push(item) === 50) break;
  }
  return batch;
}

// Preserve the existing 15-column export. Never infer an option ID from text.
// Every version of the sync service accepts answers with both option numbers.
export const acceptedByService = row => row[8] !== null && row[10] !== null;
// A typed answer has no option numbers and an unsure answer has no selected one. Only
// a newer service takes them, and one bad row refuses its whole batch, so this
// repeats that service's complete rule for them.
export function acceptedWithBlanks(row) {
  const option = n => Number.isInteger(n) && n >= 1 && n <= 4;
  if (!Array.isArray(row) || row.length !== 15 || row[8] !== null) return false;
  const spelling = row[10] === null && row[7] === "[]" && text(row[9]) && text(row[11]);
  const unsure = option(row[10]) && row[9] === UNSURE_TEXT && row[12] === false;
  return (spelling || unsure) && row.every((x, i) => i === 8 || (i === 10 && spelling) ||
      (["string", "number", "boolean"].includes(typeof x) && String(x).length < 20000)) &&
    /^[a-f0-9]{32}$/.test(row[0]) && Number.isFinite(Date.parse(row[1])) &&
    Number.isInteger(row[2]) && row[2] >= 0 && typeof row[12] === "boolean" && typeof row[13] === "boolean";
}
export function exportRow(e, alias) {
  return [e.id, e.at, e.elapsedMs, e.mode, e.unitId, alias ?? e.wordId, e.prompt,
    JSON.stringify(e.choices), e.position === null || e.unsure ? null : e.position + 1,
    e.unsure ? UNSURE_TEXT : e.userAnswer,
    e.correct === null ? null : e.correct + 1, e.correctAnswer, e.isCorrect, e.hinted, e.wordId];
}

function validSenseEvent(e) {
  if (!validEvidence(e.evidence,e.skill) || !text(e.sessionId) || !text(e.meaning) ||
      !Number.isSafeInteger(e.attempt) || e.attempt<0 || e.first!==(e.attempt===0) ||
      e.first!==(e.evidence.rootId===e.id) || !Array.isArray(e.choices)) return false;
  if (e.skill==="spelling") return e.evidence.selectedSenseId===null && !e.choices.length &&
    e.correct===null && e.position===null;
  return e.choices.length===4 && e.choices.every(text) && [e.correct,e.position].every(i=>
    Number.isInteger(i) && i>=0 && i<4) && e.isCorrect===(e.correct===e.position) &&
    e.choices[e.position]===e.userAnswer && e.choices[e.correct]===e.correctAnswer &&
    (e.evidence.selectedSenseId===e.evidence.senseId)===e.isCorrect;
}

export function readEvent(entry) {
  if (entry?.event) {
    const e = fromStored(entry.event);
    if (e.version !== 2 || !text(e.id) || e.id !== entry.id || !text(e.wordId) ||
        !(skills.includes(e.skill) || e.skill === "meaning") ||
        (e.unsure !== undefined && (e.unsure !== true || e.isCorrect !== false ||
          e.skill === "spelling" || e.selectedWordId !== null || (e.evidence?.selectedSenseId ?? null) !== null)) ||
        ((e.evidence !== undefined || e.skill === "context-sense") && !validSenseEvent(e)) ||
        !Number.isFinite(Date.parse(e.at)) ||
        ![e.first, e.hinted, e.isCorrect].every(v => typeof v === "boolean")) return null;
    return e;
  }
  const r = entry?.row;
  if (!Array.isArray(r) || !text(r[0]) || !text(r[14]) || typeof r[12] !== "boolean" ||
      !Number.isFinite(Date.parse(r[1]))) return null;
  const mode = r[3];
  const skill = mode === "進階" ? "cloze"
    : (mode === "拼字" || mode === "多單元 · 拼字") ? "spelling"
    : /^(基礎|錯題|多單元|多單元錯題)( · 英選中)?$/.test(mode)
    ? (mode.endsWith("英選中") ? "en-zh" : "zh-en") : null;
  return {version: 1, id: r[0], at: r[1], elapsedMs: r[2] ?? null, mode, skill, unitId: r[4],
    wordId: r[14], prompt: r[6], userAnswer: r[9], correctAnswer: r[11], isCorrect: r[12],
    hinted: typeof r[13] === "boolean" ? r[13] : null, first: null, attempt: null, sessionId: null,
    selectedWordId: null, partOfSpeech: null, meaning: null, textbook: null, material: null};
}
