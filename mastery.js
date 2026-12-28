import {skillKey, senseKey, independentRecall, firstEncounter} from "./learning-record.js";
import {senseMapping} from "./sense-model.js";
import {SENSE_MASTERY_CONFIG} from "./sense-mastery-config.js";

export const DAY = 86400000;
export const schoolDay = ms => Math.floor((ms + 8 * 3600000) / DAY);
export const spaced = (ms, prior) => prior == null ||
  (ms - prior >= DAY / 2 && schoolDay(ms) > schoolDay(prior));

// Engineering defaults, not a calibrated probability of retention.
export const MASTERY = Object.freeze({
  window: 20, minAssessment: 3, evidence: 5, days: SENSE_MASTERY_CONFIG.days,
  lapseWindow: 3, repeatedErrors: 2, consecutiveErrors: 3,
});

export function masteryRatio({total, mastered, consolidating}) {
  return total ? (mastered + consolidating / 2) / total : null;
}

// Answers can be stored later than they were given, or after the clock was put right.
// Days and "the last answer" follow the time of the answer. Equal times keep their order.
export function byTime(events) {
  const times = events.map(e => Date.parse(e.at) || 0);
  if (times.every((t, i) => !i || times[i - 1] <= t)) return events;
  return events.map((e, i) => i).sort((a, b) => times[a] - times[b] || a - b).map(i => events[i]);
}

// The one rule for "mastered", shared by words and senses: right on enough different
// Taiwan days, and right the last time that counted. Only the first answer of a day
// counts. A miss never takes a day away, so one more right day restores the level.
export const newProof = () => ({tried: new Set(), days: 0, right: false});
const settled = proof => proof.days >= MASTERY.days;
export const proven = proof => settled(proof) && proof.right;

// Feed it answers in the order of `byTime`.
export function dayCounter(catalog) {
  const {sensesOf, idsOf} = senseMapping(catalog);
  const proofs = new Map(), slots = new Set(), roots = new Set();
  const proofOf = id => {
    if (!proofs.has(id)) proofs.set(id, newProof());
    return proofs.get(id);
  };
  return {proofs, sensesOf, idsOf,
    // True when the answer is the first of its day for at least one of its senses.
    add(e, key) {
      const day = schoolDay(Date.parse(e.at)), root = e.evidence?.rootId;
      // The first encounter of a round takes its place there, even when hinted.
      if (!Number.isFinite(day) || e.skill === "cloze" || !firstEncounter(e) ||
          (root != null && roots.has(root))) return false;
      if (root != null) roots.add(root);
      let counted = false;
      for (const id of idsOf(e, key)) {
        const slot = `${e.sessionId}\n${id}\n${e.mode === "daily" ? e.skill : ""}`;
        if (slots.has(slot)) continue;
        slots.add(slot);
        const proof = proofOf(id);
        if (e.hinted !== false || proof.tried.has(day)) continue;
        proof.tried.add(day);
        proof.right = e.isCorrect;
        if (e.isCorrect) proof.days++;
        counted = true;
      }
      return counted;
    },
    proofsOf: ids => ids.map(id => proofs.get(id) ?? newProof())};
}
// Mastery belongs to the sense, so it overrides what one direction shows by itself.
export const levelOf = (proofs, practised = 0) => !proofs.length ? practised :
  proofs.every(proven) ? 3 : proofs.every(settled) ? 2 : practised;

function advance(g, e, counted, held) {
  const p = MASTERY, at = Date.parse(e.at);
  if (!Number.isFinite(at)) return;
  g.valid++;
  g.recent.push(e);
  if (g.recent.length > p.window) {
    const expired = g.recent.shift();
    if (!expired.isCorrect) g.recentErrors--;
  }
  if (e.isCorrect) {
    g.failures = 0;
    g.level = 2;
    return;
  }
  g.lastError = at;
  g.recentErrors++;
  g.failures++;
  // Later answers of a day do not count, and enough right days hold Lv2.
  if (!counted || held) return;
  if (g.level === 2 &&
      g.recent.slice(-p.lapseWindow).filter(x => !x.isCorrect).length >= p.repeatedErrors) g.level = 1;
  else if (g.level === 1 && g.failures >= p.consecutiveErrors) g.level = 0;
}

// `observe` sees commit order, levels follow the time of the answers. The first encounter
// consumes the session slot even when hinted. Legacy rows can affect the word label but never supply independent evidence.
export function masteryIndex(events, observe, words, counter = dayCounter()) {
  const groups = new Map(), sessions = new Map(), keys = new Map();
  for (const e of events) {
    // Share the stable composite key with the schedule index on full replay.
    keys.set(e, e.version === 2 ? skillKey(e) : null);
    observe?.(e, keys.get(e));
  }
  for (const e of byTime(events)) {
    const key = keys.get(e);
    if (key === null) {
      if (e.version === 1 && e.skill && e.isCorrect && !e.hinted) words?.set(e.wordId, 2);
      continue;
    }
    if (e.first == null) continue;
    if (!groups.has(key)) groups.set(key, {total: 0, errors: 0, lastError: null, recent: [],
      valid: 0, recentErrors: 0, level: 0, failures: 0, sense: senseKey(e), ids: counter.idsOf(e), proofs: []});
    const group = groups.get(key);
    group.total++;
    if (!e.isCorrect) group.errors++;
    const counted = counter.add(e, group.sense);
    if (typeof e.sessionId !== "string" || !e.sessionId.trim()) continue;
    if (!sessions.has(group.sense)) sessions.set(group.sense, new Set());
    const seen = sessions.get(group.sense);
    // Daily runs two distinct passes. Each direction gets one first attempt.
    const slot = e.mode === "daily" ? JSON.stringify([e.sessionId, e.skill]) : e.sessionId;
    const independent = !seen.has(slot) && independentRecall(e);
    seen.add(slot);
    if (independent) {
      const before = group.level;
      if (e.skill !== "cloze") advance(group, e, counted, levelOf(counter.proofsOf(group.ids)) >= 2);
      // Keep demotion windows separate by sense and direction. Only a real
      // downgrade may undo consolidation earned by a previous answer.
      if (e.isCorrect) words?.set(e.wordId, 2);
      else if (group.level < before && group.level < words?.get(e.wordId)) {
        words.set(e.wordId, group.level);
      }
    } else if (e.isCorrect && e.hinted === false && (e.mode === "drill" ||
        (!e.first && e.attempt > 0 && ["smart","weak","custom","daily"].includes(e.mode)))) {
      // Correcting a mistake earns Lv2, never a day toward Lv3.
      words?.set(e.wordId, 2);
      group.level = Math.max(2, group.level);
    }
  }
  for (const group of groups.values()) group.proofs = counter.proofsOf(group.ids);
  return groups;
}

export function mastery(group, proofs = group?.proofs ?? []) {
  const {level: practised = 0, total = 0, valid = 0, errors = 0, lastError = null, recent = [],
    recentErrors = 0} = group ?? {};
  const samples = recent.length, assessed = samples >= MASTERY.minAssessment;
  const accuracy = assessed ? (samples - recentErrors) / samples : null;
  return {level: levelOf(proofs, practised), assessed, accuracy, samples, valid,
    days: proofs.length ? Math.min(...proofs.map(p => p.days)) : 0,
    total, errors, lastError, recentErrors, last: recent.at(-1) ?? null};
}

// `mastered` is known from the catalog senses. Without them every cell has to be mastered.
export function overall(abilities, wordLevel = 0, mastered = null) {
  const core = abilities.filter(a => a.skill !== "spelling");
  const complete = core.length > 0 && core.every(a => a.available);
  const level = (mastered ?? (core.length > 0 && core.every(a => a.mastery.level === 3))) ? 3 : wordLevel;
  return {level, category: level === 3 ? "mastered" : level === 2 ? "consolidating" : "strengthen",
    complete, assessed: complete && core.every(a => a.mastery.assessed), stable: level === 3};
}
