// Only this boundary turns an actual response into evidence. UI supplies no score.
export const skills = ["en-zh", "zh-en", "spelling", "cloze"];
export const senseKey = ({wordId, partOfSpeech, meaning}) =>
  JSON.stringify([wordId, partOfSpeech ?? null, meaning ?? null]);
export const skillKey = event => JSON.stringify([senseKey(event), event.skill]);
export const randomId = () => Array.from(crypto.getRandomValues(new Uint32Array(4)),
  n => n.toString(16).padStart(8, "0")).join("");
const text = value => typeof value === "string" && !!value.trim();
const normalize = value => value.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();

// A result-screen drill has a separate score/session, but the answer has
// just been shown. Preserve its real first-attempt flag for round scoring.
export function independentRecall(e) {
  return e.version === 2 && text(e.sessionId) && e.mode !== "drill" && e.first === true &&
    (e.attempt == null || e.attempt === 0) && e.hinted === false && typeof e.isCorrect === "boolean";
}

export function recordAnswer(question, response, {sessionId, mode, hinted = false,
  now = Date.now(), elapsedMs = 0} = {}) {
  const {id, wordId, unitId, skill, meaning, partOfSpeech, textbook, material, attempt, options} = question;
  if (![id, wordId, unitId, sessionId, mode, meaning].every(text) || !skills.includes(skill) ||
      !Number.isInteger(attempt) || attempt < 0 || typeof hinted !== "boolean" ||
      !Number.isFinite(now) || !Number.isFinite(elapsedMs) || elapsedMs < 0)
    throw Error("作答資料不完整。");
  const spelling = skill === "spelling";
  const position = spelling ? null : response;
  const correct = spelling ? null : options.findIndex(o => o.isCorrect);
  if (spelling ? (!text(response) || !text(question.english) || response.length > 200) :
      (!Number.isInteger(position) || !options[position] || options[correct]?.wordId !== wordId ||
       options.filter(o => o.isCorrect).length !== 1)) throw Error("無效的答案。");
  const userAnswer = spelling ? response : options[position].text;
  const correctAnswer = spelling ? question.english : options[correct].text;
  const isCorrect = spelling ? normalize(userAnswer) === normalize(correctAnswer) : position === correct;
  return {version: 2, id, sessionId, mode, wordId, unitId, textbook: textbook ?? null,
    material: material ?? null, skill, meaning, partOfSpeech: partOfSpeech ?? null,
    attempt, first: attempt === 0, hinted, isCorrect, correctAnswer, userAnswer,
    selectedWordId: spelling || isCorrect ? null : options[position].wordId,
    at: new Date(now).toISOString(), elapsedMs: Math.round(elapsedMs), position, correct,
    prompt: question.prompt ?? meaning, choices: spelling ? [] : options.map(o => o.text)};
}

// Preserve the existing 15-column export. Never infer an option ID from text.
export function exportRow(e, alias) {
  return [e.id, e.at, e.elapsedMs, e.mode, e.unitId, alias ?? e.wordId, e.prompt,
    JSON.stringify(e.choices), e.position === null ? null : e.position + 1, e.userAnswer,
    e.correct === null ? null : e.correct + 1, e.correctAnswer, e.isCorrect, e.hinted, e.wordId];
}

export function readEvent(entry) {
  if (entry?.event) {
    const e = entry.event;
    if (e.version !== 2 || !text(e.id) || e.id !== entry.id || !text(e.wordId) ||
        !skills.includes(e.skill) || !Number.isFinite(Date.parse(e.at)) ||
        ![e.first, e.hinted, e.isCorrect].every(v => typeof v === "boolean")) return null;
    return e;
  }
  const r = entry?.row;
  if (!Array.isArray(r) || !text(r[0]) || !text(r[14]) || typeof r[12] !== "boolean" ||
      !Number.isFinite(Date.parse(r[1]))) return null;
  const mode = r[3];
  const skill = mode === "進階" ? "cloze" : /^(基礎|錯題|多單元|多單元錯題)( · 英選中)?$/.test(mode)
    ? (mode.endsWith("英選中") ? "en-zh" : "zh-en") : null;
  return {version: 1, id: r[0], at: r[1], elapsedMs: r[2] ?? null, mode, skill, unitId: r[4],
    wordId: r[14], prompt: r[6], userAnswer: r[9], correctAnswer: r[11], isCorrect: r[12],
    hinted: typeof r[13] === "boolean" ? r[13] : null, first: null, attempt: null, sessionId: null,
    selectedWordId: null, partOfSpeech: null, meaning: null, textbook: null, material: null};
}
