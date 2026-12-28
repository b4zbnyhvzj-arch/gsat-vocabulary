import {skillKey, senseKey, independentRecall} from "./learning-record.js";
import {splitGloss} from "./bank.js";
import {normalizeGloss} from "./sense-model.js";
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

// The one rule for "mastered", shared by words and senses: right on enough different
// Taiwan days, and right the last time that counted. Only the first answer of a day
// counts. A miss never takes a day away, so one more right day restores the level.
export const newProof = () => ({tried: new Set(), days: 0, right: false});
export function countDay(proof, event) {
  const day = schoolDay(Date.parse(event.at));
  if (!Number.isFinite(day) || proof.tried.has(day)) return false;
  proof.tried.add(day);
  proof.right = event.isCorrect;
  if (event.isCorrect) proof.days++;
  return true;
}
const settled = proof => proof.days >= MASTERY.days;
export const proven = proof => settled(proof) && proof.right;

// One cell can hold several meanings. A question on the whole cell shows them all, and
// a smart quiz asks one of them, so days are kept for each meaning by itself.
export function glossesOf({partOfSpeech, meaning}) {
  // Most cells hold one meaning and no label. Those need no parsing.
  const parts = typeof meaning === "string" && /[;；\r\n.]/.test(meaning) ? splitGloss(meaning, partOfSpeech) : [];
  return parts.length ? parts.map(p => ({partOfSpeech: p.pos, meaning: normalizeGloss(p.meaningZh)}))
    : [{partOfSpeech, meaning: typeof meaning === "string" ? normalizeGloss(meaning) : meaning}];
}
export const proofKeys = spec => glossesOf(spec).map(g => senseKey({wordId: spec.wordId, ...g}));

function advance(g, e, counted) {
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
  if (!counted || g.proofs.every(settled)) return;
  if (g.level === 2 &&
      g.recent.slice(-p.lapseWindow).filter(x => !x.isCorrect).length >= p.repeatedErrors) g.level = 1;
  else if (g.level === 1 && g.failures >= p.consecutiveErrors) g.level = 0;
}

// Replay in commit order. The first encounter consumes the session slot even
// when hinted. Legacy rows can affect the word label but never supply independent evidence.
export function masteryIndex(events, observe, words, proofs = new Map()) {
  const groups = new Map(), sessions = new Map();
  for (const e of events) {
    // Share the stable composite key with the schedule index on full replay.
    const key = e.version === 2 ? skillKey(e) : null;
    observe?.(e, key);
    if (key === null) {
      if (e.version === 1 && e.skill && e.isCorrect && !e.hinted) words?.set(e.wordId, 2);
      continue;
    }
    if (e.first == null) continue;
    if (!groups.has(key)) groups.set(key, {total: 0, errors: 0, lastError: null, recent: [],
      valid: 0, recentErrors: 0, level: 0, failures: 0, sense: senseKey(e), proofs: proofKeys(e).map(id => {
        if (!proofs.has(id)) proofs.set(id, newProof());
        return proofs.get(id);
      })});
    const group = groups.get(key);
    group.total++;
    if (!e.isCorrect) group.errors++;
    if (typeof e.sessionId !== "string" || !e.sessionId.trim()) continue;
    if (!sessions.has(group.sense)) sessions.set(group.sense, new Set());
    const seen = sessions.get(group.sense);
    // Daily runs two distinct passes. Each direction gets one first attempt.
    const slot = e.mode === "daily" ? JSON.stringify([e.sessionId, e.skill]) : e.sessionId;
    const independent = !seen.has(slot) && independentRecall(e);
    seen.add(slot);
    if (independent) {
      const before = group.level;
      if (e.skill !== "cloze") {
        const counted = group.proofs.map(proof => countDay(proof, e)).some(Boolean);
        advance(group, e, counted);
      }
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
  return groups;
}

// `proofs` stands in for a direction never asked: mastery belongs to the sense.
export function mastery(group, proofs = group?.proofs ?? []) {
  const {level: practised = 0, total = 0, valid = 0, errors = 0, lastError = null, recent = [],
    recentErrors = 0} = group ?? {};
  const samples = recent.length, assessed = samples >= MASTERY.minAssessment;
  const accuracy = assessed ? (samples - recentErrors) / samples : null;
  const known = proofs.length > 0;
  const level = known && proofs.every(proven) ? 3 : known && proofs.every(settled) ? 2 : practised;
  return {level, assessed, accuracy, samples, valid, days: known ? Math.min(...proofs.map(p => p.days)) : 0,
    total, errors, lastError, recentErrors, last: recent.at(-1) ?? null};
}

export function overall(abilities, wordLevel = 0) {
  const core = abilities.filter(a => a.skill !== "spelling");
  const complete = core.length > 0 && core.every(a => a.available);
  // Every sense has to be mastered, in whichever direction it was asked.
  const level = core.length > 0 && core.every(a => a.mastery.level === 3) ? 3 : wordLevel;
  return {level, category: level === 3 ? "mastered" : level === 2 ? "consolidating" : "strengthen",
    complete, assessed: complete && core.every(a => a.mastery.assessed), stable: level === 3};
}
