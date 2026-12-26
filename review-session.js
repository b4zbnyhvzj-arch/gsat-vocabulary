import {reviewQuestions} from "./quiz.js";
import {randomId, skillKey} from "./learning-record.js";
import {masteryIndex, mastery} from "./mastery.js";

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

export function summary(session, events) {
  // Later ordinary quizzes cannot retroactively change a completed result.
  const end = events.findLastIndex(e => e.id === session.answers.at(-1).id);
  if (end < 0) throw Error("找不到本輪最後一筆作答。");
  const groups = masteryIndex(events.slice(0, end + 1));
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
