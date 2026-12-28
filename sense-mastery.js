import {SENSE_MASTERY_CONFIG as config} from "./sense-mastery-config.js";
import {newProof, countDay, proven, glossesOf} from "./mastery.js";
import {independentRecall} from "./learning-record.js";
import {normalizeGloss} from "./sense-model.js";
export {config as SENSE_MASTERY_CONFIG};

export function initialState(senseId) {
  return {
    senseId, mastery: 0, history: [], correctCount: 0, wrongCount: 0,
    lastAt: null, hintIds: [], bySkill: {},
    everWrong: false, unresolvedMistake: false, familiar: false, proof: newProof()
  };
}

function record(state, event) {
  state.history.push(event.id);
  state.lastAt = event.at;
  if (event.hinted) state.hintIds.push(event.id);
  if (event.skill) {
    const stats = state.bySkill[event.skill] ??= {correct: 0, wrong: 0, hinted: 0};
    stats[event.isCorrect ? "correct" : "wrong"]++;
    if (event.hinted) stats.hinted++;
  }
  state.unresolvedMistake = !event.isCorrect;
  if (event.isCorrect) state.correctCount++;
  else {
    state.wrongCount++;
    state.everWrong = true;
    state.familiar = false;
  }
}

function takeSlot(event, senseId, roots, slots) {
  if (event.first !== true || event.attempt !== 0 || typeof event.sessionId !== "string" ||
      !event.sessionId.trim() || event.mode === "drill" || event.skill === "cloze") return false;
  // Legacy events have no shared root. Their retries are excluded by first/attempt.
  const root = event.evidence?.rootId;
  if (root != null) {
    if (roots.has(root)) return false;
    roots.add(root);
  }
  const key = [event.sessionId, senseId];
  if (event.mode === "daily") key.push(event.skill);
  const slot = JSON.stringify(key);
  if (slots.has(slot)) return false;
  slots.add(slot);
  return true;
}

// Lv1, 2 and 3 are one, two and three right days, in any kind of question. Before the
// third a miss changes nothing. After it a miss costs Lv3 until the next right day.
function grade(state, event) {
  if (event.hinted || !countDay(state.proof, event)) return;
  state.mastery = proven(state.proof) ? 3 : Math.min(state.proof.days, 2);
}

// An ordinary question can show a whole cell, "a；b". It is bound to no single sense, and
// a miss names none of them, but its day counts for each one, as it does for the word.
function sensesInCell(event, word) {
  if (!word || !independentRecall(event) || event.evidence) return [];
  const parts = glossesOf(event);
  if (parts.length < 2) return [];
  return word.senses.filter(s => parts.some(p => p.partOfSpeech === s.pos && p.meaning === normalizeGloss(s.meaningZh)));
}

function eventOrder(a, b) {
  return (a.order ?? 0) - (b.order ?? 0) || Date.parse(a.at) - Date.parse(b.at) ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

export function replaySenses({catalog, events, bindings, decisions}) {
  const states = new Map(), owners = new Map();
  for (const word of catalog.words) {
    for (const {senseId} of word.senses) {
      states.set(senseId, initialState(senseId));
      owners.set(senseId, word.wordId);
    }
  }
  const words = new Map(catalog.words.map(w => [w.wordId, w]));
  const bound = new Map(bindings.map(b => [b.eventId, b.senseId]));
  const seen = new Set(), roots = new Set(), slots = new Set();
  const ordered = [...decisions].sort((a, b) => a.sequence - b.sequence || a.order - b.order);
  let next = 0;
  // A decision at sequence N follows answer N and precedes every later answer.
  function applyBefore(order) {
    while (next < ordered.length && ordered[next].sequence < order) {
      const decision = ordered[next++];
      const state = states.get(decision.senseId);
      if (state) state.familiar = decision.familiar;
    }
  }
  for (const event of [...events].sort(eventOrder)) {
    applyBefore(event.order ?? 0);
    const id = event.evidence?.senseId ?? bound.get(event.id);
    const state = states.get(id);
    if (seen.has(event.id)) continue;
    if (!id) {
      seen.add(event.id);
      for (const {senseId} of sensesInCell(event, words.get(event.wordId)))
        if (takeSlot(event, senseId, roots, slots)) grade(states.get(senseId), event);
      continue;
    }
    if (!state || owners.get(id) !== event.wordId) continue;
    seen.add(event.id);
    record(state, event);
    if (takeSlot(event, id, roots, slots)) grade(state, event);
  }
  applyBefore(Infinity);
  return states;
}

export function summarizeWord(word, states) {
  const total = word.senses.length;
  if (!total) return {level: null, mastered: 0, total, category: null};
  let level = 3, mastered = 0;
  for (const {senseId} of word.senses) {
    const value = states.get(senseId)?.mastery ?? 0;
    level = Math.min(level, value);
    if (value === 3) mastered++;
  }
  const category = level === 3 ? "mastered" : level === 2 ? "consolidating" : "strengthen";
  return {level, mastered, total, category};
}

// Display data shared by the word list, study cards, mistakes and results.
export function senseView(catalogWord, states) {
  const {total, mastered, level} = summarizeWord(catalogWord, states ?? new Map());
  return {
    isPolysemous: catalogWord.kind === "word" && total > 1, total, mastered, level,
    senses: catalogWord.senses.map(({senseId, pos, meaningZh}, i) => {
      const state = states?.get(senseId);
      return {senseId, index: i + 1, pos, meaningZh, level: state?.mastery ?? 0,
        tested: Boolean(state?.history?.length || state?.proof?.tried.size)};
    })
  };
}

// Run once on the result screen. Answers are the events returned by quiz().
export function adaptiveSummary(beforeStates, afterStates, answers) {
  const result = {up: [], down: [], same: []}, seen = new Set();
  for (const answer of answers ?? []) {
    const senseId = answer?.evidence?.senseId ?? answer?.senseId;
    if (!senseId || seen.has(senseId)) continue;
    seen.add(senseId);
    const from = beforeStates?.get(senseId)?.mastery ?? 0, to = afterStates?.get(senseId)?.mastery ?? 0;
    result[to > from ? "up" : to < from ? "down" : "same"].push({wordId: answer.wordId, senseId, from, to});
  }
  return result;
}
