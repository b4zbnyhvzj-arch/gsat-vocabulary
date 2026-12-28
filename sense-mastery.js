import {SENSE_MASTERY_CONFIG as config} from "./sense-mastery-config.js";
import {newProof, dayCounter, daysLevel, practiceLevels, byTime} from "./mastery.js";
export {config as SENSE_MASTERY_CONFIG};

const emptyStage = () => ({hits: 0, days: [], contextHits: 0, spellingHits: 0, misses: 0});
const schoolDay = at => Math.floor((Date.parse(at) + config.offsetHours * 3600000) / 86400000);

export function initialState(senseId) {
  return {
    senseId, mastery: 0, history: [], correctCount: 0, wrongCount: 0,
    correctStreak: 0, wrongStreak: 0, lastAt: null, hintIds: [], bySkill: {},
    everWrong: false, unresolvedMistake: false, familiar: false, stage: emptyStage(), proof: newProof()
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

// The log lists generations where a context sentence appeared, then vanished.
// Answers without a generation predate sense records. A v0.17.0 catalog has no
// log, so it keeps the old context rule until migration writes one.
function needsContext(log, event) {
  if (!log) return true;
  const generation = event.evidence?.generation ?? 0;
  return log.filter(start => start <= generation).length % 2 === 1;
}

function grade(state, event, contextLog) {
  const {mastery, stage} = state;
  if (!event.isCorrect) {
    state.correctStreak = 0;
    stage.misses = ++state.wrongStreak;
    if (!mastery || stage.misses < config.down[mastery]) return;
    state.mastery--;
  } else {
    state.wrongStreak = stage.misses = 0;
    if (event.hinted) {
      state.correctStreak = 0;
      return;
    }
    state.correctStreak++;
    stage.hits++;
    const day = schoolDay(event.at);
    if (!stage.days.includes(day)) stage.days.push(day);
    if (event.skill === "context-sense") stage.contextHits++;
    // Spelling is proof only while the sense had no usable context sentence.
    if (event.skill === "spelling" && !needsContext(contextLog, event)) stage.spellingHits++;
    const hits = mastery === 1 ? state.correctStreak : stage.hits;
    if (mastery === 3 || hits < config.up[mastery]) return;
    if (mastery === 2 && (stage.days.length < config.stageDays ||
        (stage.contextHits < config.context && stage.spellingHits < config.spelling))) return;
    state.mastery++;
  }
  state.stage = emptyStage();
  state.correctStreak = state.wrongStreak = 0;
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
  const contextLogs = new Map((catalog.map?.entries ?? []).map(e => [e.senseId, e.contextGenerations]));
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
  const committed = [...events].sort(eventOrder);
  for (const event of committed) {
    applyBefore(event.order ?? 0);
    const id = event.evidence?.senseId ?? bound.get(event.id);
    const state = states.get(id);
    if (!state || owners.get(id) !== event.wordId || seen.has(event.id)) continue;
    seen.add(event.id);
    record(state, event);
    if (takeSlot(event, id, roots, slots)) grade(state, event, contextLogs.get(id));
  }
  applyBefore(Infinity);
  // Separate from the bindings above: an ordinary question on a cell with several senses
  // is bound to none of them, and a miss names none, but its day counts for each.
  const counter = dayCounter(catalog), practice = practiceLevels(), once = new Set();
  for (const event of committed) {
    if (once.has(event.id)) continue;
    once.add(event.id);
    // Rows from before v0.16 carry no meaning of their own, only a binding.
    practice.add(event, event.version === 1 ? [bound.get(event.id)].filter(Boolean) : counter.idsOf(event));
  }
  for (const event of byTime(committed)) counter.add(event);
  // The highest of three: the rules up to v0.19.27, one right answer, three right days.
  for (const [id, state] of states) {
    state.proof = counter.proofs.get(id) ?? state.proof;
    state.mastery = Math.max(state.mastery, practice.levels.get(id) ?? 0, daysLevel([state.proof]));
  }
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
