export const STORAGE_KEY = "gsat-vocabulary:v1";

const mistakeFields = ["wordId", "unitId", "missCount", "lastMissedAt", "familiar"];
const resultFields = ["id", "unitId", "completedAt", "totalQuestions", "correctCount", "accuracy"];

function hasFields(value, fields) {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === fields.length && fields.every(field => Object.hasOwn(value, field));
}

function isId(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function isTimestamp(value) {
  if (typeof value !== "string") return false;

  const millis = Date.parse(value);
  return Number.isFinite(millis) && new Date(millis).toISOString() === value;
}

function validCounts(totalQuestions, correctCount) {
  return Number.isSafeInteger(totalQuestions) && totalQuestions > 0 &&
    Number.isSafeInteger(correctCount) && correctCount >= 0 && correctCount <= totalQuestions;
}

function isMistake(entry) {
  return hasFields(entry, mistakeFields) && isId(entry.wordId) && isId(entry.unitId) &&
    Number.isSafeInteger(entry.missCount) && entry.missCount > 0 &&
    isTimestamp(entry.lastMissedAt) && typeof entry.familiar === "boolean";
}

function isDraw(entry) {
  return hasFields(entry, ["unitId", "wordIds"]) && isId(entry.unitId) &&
    Array.isArray(entry.wordIds) && entry.wordIds.every(isId) &&
    new Set(entry.wordIds).size === entry.wordIds.length;
}

function isQuizResult(entry) {
  return hasFields(entry, resultFields) && isId(entry.id) && isId(entry.unitId) &&
    isTimestamp(entry.completedAt) && validCounts(entry.totalQuestions, entry.correctCount) &&
    entry.accuracy === entry.correctCount / entry.totalQuestions;
}

function hasValidRecords(entries, isRecord, idField) {
  return Array.isArray(entries) && entries.every(isRecord) &&
    new Set(entries.map(entry => entry[idField])).size === entries.length;
}

/** Uses browser localStorage by default. Tests can pass a Storage-compatible object. */
export function createStudyStorage(storage) {
  try {
    if (storage === undefined) storage = globalThis.localStorage;
  } catch (cause) {
    throw new Error("無法存取本機儲存。", { cause });
  }
  if (typeof storage?.getItem !== "function" || typeof storage?.setItem !== "function") {
    throw new Error("本機儲存不可用。");
  }

  function readState() {
    let raw;
    try {
      raw = storage.getItem(STORAGE_KEY);
    } catch (cause) {
      throw new Error("讀取本機儲存失敗。", { cause });
    }
    if (raw === null) return { mistakes: [], quizResults: [] };

    let state;
    try {
      state = JSON.parse(raw);
    } catch (cause) {
      throw new Error("本機儲存資料已損毀，無法解析 JSON。", { cause });
    }
    const legacy = hasFields(state, ["mistakes", "quizResults"]);
    if ((!legacy && !(hasFields(state, ["mistakes", "quizResults", "draws"]) &&
          hasValidRecords(state.draws, isDraw, "unitId"))) ||
        !hasValidRecords(state.mistakes, isMistake, "wordId") ||
        !hasValidRecords(state.quizResults, isQuizResult, "id")) {
      throw new Error("本機儲存資料已損毀，紀錄格式或 ID 不正確。");
    }
    return state;
  }

  function writeState(state) {
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (cause) {
      throw new Error("寫入本機儲存失敗。", { cause });
    }
  }

  function recordMistake({ wordId, unitId, lastMissedAt = new Date().toISOString() } = {}, relocated = false) {
    if (!isId(wordId) || !isId(unitId) || !isTimestamp(lastMissedAt)) {
      throw new Error("新增錯題需要有效的單字 ID、單元 ID 與 UTC 時間。");
    }
    const state = readState();
    const existing = state.mistakes.find(entry => entry.wordId === wordId);
    if (existing && existing.unitId !== unitId && !relocated) {
      throw new Error("此單字 ID 已屬於其他單元。");
    }
    if (existing?.missCount === Number.MAX_SAFE_INTEGER) {
      throw new Error("答錯次數已達可儲存上限。");
    }

    const entry = existing ?? { wordId, unitId, missCount: 0, lastMissedAt, familiar: false };
    entry.unitId = unitId;
    entry.missCount++;
    if (Date.parse(lastMissedAt) > Date.parse(entry.lastMissedAt)) entry.lastMissedAt = lastMissedAt;
    entry.familiar = false;
    if (!existing) state.mistakes.push(entry);
    writeState(state);
    return entry;
  }

  // Takes back the miss just recorded for a word, and gives its round one more right answer.
  function withdrawMistake({wordId, prior, resultId}) {
    const state = readState(), at = state.mistakes.findIndex(entry => entry.wordId === wordId);
    const entry = state.mistakes[at], result = state.quizResults.find(row => row.id === resultId);
    if (!entry || !result || result.correctCount >= result.totalQuestions) throw new Error("找不到這一題的錯題紀錄。");
    if (entry.missCount === (prior?.missCount ?? 0) + 1) {
      if (prior) state.mistakes[at] = {...prior, familiar: prior.familiar || entry.familiar};
      else state.mistakes.splice(at, 1);
    } else if (--entry.missCount === 0) state.mistakes.splice(at, 1);
    result.correctCount++;
    result.accuracy = result.correctCount / result.totalQuestions;
    writeState(state);
  }

  function getMistakes(unitId) {
    const { mistakes } = readState();
    return unitId === undefined ? mistakes : mistakes.filter(entry => entry.unitId === unitId);
  }

  function markFamiliar(wordId) {
    const state = readState();
    const entry = state.mistakes.find(mistake => mistake.wordId === wordId);
    if (!entry) throw new Error("找不到指定的錯題紀錄。");

    if (!entry.familiar) {
      entry.familiar = true;
      writeState(state);
    }
    return entry;
  }

  // The caller supplies a stable ID for the round so a retry can reuse it.
  // Accuracy is stored as an unrounded fraction from 0 to 1.
  function addResult(state, { id, unitId, completedAt, totalQuestions, correctCount } = {}) {
    if (!isId(id) || !isId(unitId) || !validCounts(totalQuestions, correctCount) ||
        (completedAt !== undefined && !isTimestamp(completedAt))) {
      throw new Error("測驗紀錄的 ID、完成時間或題數不正確。");
    }

    const existing = state.quizResults.find(result => result.id === id);
    if (existing) {
      if (existing.unitId !== unitId || existing.totalQuestions !== totalQuestions ||
          existing.correctCount !== correctCount ||
          (completedAt !== undefined && existing.completedAt !== completedAt)) {
        throw new Error("此測驗 ID 已存在，且紀錄內容不同。");
      }
      return existing;
    }

    const result = {
      id, unitId, completedAt: completedAt ?? new Date().toISOString(),
      totalQuestions, correctCount, accuracy: correctCount / totalQuestions,
    };
    state.quizResults.push(result);
    return result;
  }

  function saveQuizResults(entries) {
    const state=readState();
    const before=state.quizResults.length;
    const results=entries.map(entry=>addResult(state,entry));
    if (before!==state.quizResults.length) writeState(state);
    return results;
  }

  // Update only the same round and unit. A late callback must never roll back a score.
  function saveQuizProgress(entry) {
    const state = readState();
    const result = addResult({quizResults: []}, entry);
    const prior = state.quizResults.find(row => row.id === result.id);
    if (prior) {
      if (prior.unitId !== result.unitId) throw new Error("測驗單元不符。");
      const delta = result.totalQuestions - prior.totalQuestions;
      if (delta < 0) return prior;
      const gained = result.correctCount - prior.correctCount;
      if (gained < 0 || gained > delta) throw new Error("測驗答對題數不符。");
      if (!delta) return prior;
      Object.assign(prior, result);
    } else {
      state.quizResults.push(result);
    }
    writeState(state);
    return result;
  }

  function saveQuizResult(entry) {
    return saveQuizResults([entry])[0];
  }

  function getQuizResults() {
    return readState().quizResults;
  }

  function updateDraws(draw) {
    const state = readState();
    const {selected, history} = draw(state.draws);
    if (!hasValidRecords(history, isDraw, "unitId")) throw Error("抽題紀錄格式不正確。");
    writeState({...state, draws: history});
    return selected;
  }

  return { readState, updateDraws, recordMistake, withdrawMistake, getMistakes, markFamiliar, saveQuizProgress, saveQuizResults, saveQuizResult, getQuizResults };
}
