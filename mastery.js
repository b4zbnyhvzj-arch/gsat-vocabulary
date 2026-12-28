import {skillKey, senseKey, independentRecall, firstEncounter} from "./learning-record.js";
import {senseMapping} from "./sense-model.js";
import {SENSE_MASTERY_CONFIG} from "./sense-mastery-config.js";

export const DAY = 86400000;
export const schoolDay = ms => Math.floor((ms + 8 * 3600000) / DAY);
export const spaced = (ms, prior) => prior == null ||
  (ms - prior >= DAY / 2 && schoolDay(ms) > schoolDay(prior));

// Engineering defaults, not a calibrated probability of retention.
export const MASTERY = Object.freeze({
  window: 20, minAssessment: 3,
  master: Object.freeze({count: 5, days: 4, accuracy: .85, streak: 5}),
  frequentErrors: 3, extraDays: 1, recoveryDays: 3,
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

// The easy way to "mastered", shared by words and senses: right on enough different
// Taiwan days, and right the last time that counted. Only the first answer of a day
// counts. A miss never takes a day away, so one more right day restores the level.
// It only ever adds to the older rules (v0.19.27), which still run unchanged beside it.
export const newProof = () => ({tried: new Set(), days: 0, right: false});
const settled = proof => proof.days >= SENSE_MASTERY_CONFIG.days;
const proven = proof => settled(proof) && proof.right;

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
// What the days alone give: Lv3, Lv2 while the last answer that counted was a miss, or nothing.
export const daysLevel = proofs => !proofs.length || !proofs.every(settled) ? 0 : proofs.every(proven) ? 3 : 2;

// Up to 鞏固中 (Lv2) a sense follows what `masteryIndex` has always done for a word: any right
// answer without a hint gives it, also a retest or a drill after a miss, on the same day too.
// Two misses in the last three answers of one direction take it away. Like there, a cell and
// one of its meanings are counted apart. Feed it commit order.
const corrects = e => e.mode === "drill" ||
  (!e.first && e.attempt > 0 && ["smart", "weak", "custom", "daily"].includes(e.mode));
export function practiceLevels() {
  const levels = new Map(), senses = new Map();
  return {levels, add(e, ids) {
    if (e.version === 1) {
      if (e.skill && e.isCorrect && !e.hinted) for (const id of ids) levels.set(id, 2);
      return;
    }
    if (e.first == null || typeof e.sessionId !== "string" || !e.sessionId.trim()) return;
    const key = `${e.skill}\n${e.partOfSpeech}\n${e.meaning}`;
    const slot = e.mode === "daily" ? `${e.sessionId}\n${e.skill}` : e.sessionId;
    for (const id of ids) {
      if (!senses.has(id)) senses.set(id, {directions: new Map(), slots: new Set()});
      const {directions, slots} = senses.get(id);
      if (!directions.has(key)) directions.set(key, {level: 0, failures: 0, recent: []});
      const own = directions.get(key), independent = !slots.has(slot) && independentRecall(e);
      slots.add(slot);
      if (e.isCorrect) {
        if (!independent && !(e.hinted === false && corrects(e))) continue;
        levels.set(id, 2);
        if (independent && e.skill === "cloze") continue;
        own.level = 2;
        if (independent) { own.failures = 0; own.recent = [...own.recent, true].slice(-MASTERY.lapseWindow); }
      } else if (independent && e.skill !== "cloze" && Number.isFinite(Date.parse(e.at))) {
        const before = own.level;
        own.failures++;
        own.recent = [...own.recent, false].slice(-MASTERY.lapseWindow);
        if (own.level === 2 && own.recent.filter(right => !right).length >= MASTERY.repeatedErrors) own.level = 1;
        else if (own.level === 1 && own.failures >= MASTERY.consecutiveErrors) own.level = 0;
        if (own.level < before && own.level < (levels.get(id) ?? 0)) levels.set(id, own.level);
      }
    }
  }};
}

function advance(g, e) {
  const p = MASTERY, at = Date.parse(e.at);
  if (!Number.isFinite(at)) return;
  g.valid++;
  g.recent.push(e);
  if (g.recent.length > p.window) {
    const expired = g.recent.shift();
    if (!expired.isCorrect) g.recentErrors--;
  }
  if (!e.isCorrect) {
    g.lastError = at;
    g.recentErrors++;
    g.failures++;
    g.days = g.streak = 0;
    g.lastDay = null;
    if (g.level === 3) g.level = 2;
    else if (g.level === 2 &&
        g.recent.slice(-p.lapseWindow).filter(x => !x.isCorrect).length >= p.repeatedErrors) g.level = 1;
    else if (g.level === 1 && g.failures >= p.consecutiveErrors) g.level = 0;
    return;
  }
  g.failures = 0;
  g.streak++;
  if (spaced(at, g.lastDay)) { g.days++; g.lastDay = at; }
  const rate = (g.recent.length - g.recentErrors) / g.recent.length;
  const meets = (rule, extra = 0) => g.valid >= rule.count && g.days >= rule.days + extra &&
    g.streak >= rule.streak && rate >= rule.accuracy;
  g.level = Math.max(2, g.level);
  if (meets(p.master, g.recentErrors >= p.frequentErrors ? p.extraDays : 0) &&
      (g.lastError === null || at - g.lastError >= p.recoveryDays * DAY)) g.level = 3;
}

// Replay in commit order. The first encounter consumes the session slot even
// when hinted. Legacy rows can affect the word label but never supply independent evidence.
export function masteryIndex(events, observe, words, counter = dayCounter()) {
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
      valid: 0, recentErrors: 0, level: 0, days: 0, streak: 0, failures: 0, lastDay: null, ids: counter.idsOf(e)});
    const group = groups.get(key);
    group.total++;
    if (!e.isCorrect) group.errors++;
    if (typeof e.sessionId !== "string" || !e.sessionId.trim()) continue;
    if (!sessions.has(e.wordId)) sessions.set(e.wordId, new Set());
    const seen = sessions.get(e.wordId);
    // Daily runs two distinct passes. Each direction gets one first attempt.
    const slot = e.mode === "daily" ? JSON.stringify([e.sessionId, e.skill]) : e.sessionId;
    const independent = !seen.has(slot) && independentRecall(e);
    seen.add(slot);
    if (independent) {
      const before = group.level;
      if (e.skill !== "cloze") advance(group, e);
      // Keep demotion windows separate by sense and direction. Only a real
      // downgrade may undo consolidation earned by a previous answer.
      if (e.isCorrect) words?.set(e.wordId, 2);
      else if (group.level < before && group.level < words?.get(e.wordId)) {
        words.set(e.wordId, group.level);
      }
    } else if (e.isCorrect && e.hinted === false && corrects(e)) {
      // Correcting a mistake earns Lv2, never spaced evidence toward Lv3.
      words?.set(e.wordId, 2);
      group.level = Math.max(2, group.level);
    }
  }
  for (const e of byTime(events)) counter.add(e);
  for (const group of groups.values()) group.proofs = counter.proofsOf(group.ids);
  return groups;
}

export function mastery(group, proofs = group?.proofs ?? []) {
  const {level = 0, total = 0, valid = 0, errors = 0, lastError = null, recent = [],
    streak = 0, days = 0, recentErrors = 0} = group ?? {};
  const samples = recent.length, assessed = samples >= MASTERY.minAssessment;
  const accuracy = assessed ? (samples - recentErrors) / samples : null;
  return {level: Math.max(level, daysLevel(proofs)), assessed, accuracy, samples, valid, streak, days, total, errors, lastError,
    recentErrors, last: recent.at(-1) ?? null};
}

// `byDays` is what the days give the whole word. It needs neither direction.
export function overall(abilities, wordLevel = 0, byDays = 0) {
  const core = abilities.filter(a => a.skill !== "spelling");
  const complete = core.length > 0 && core.every(a => a.available);
  const level = core.length > 0 && core.every(a => a.mastery.level === 3) ? 3 : Math.max(wordLevel, byDays);
  return {level, category: level === 3 ? "mastered" : level === 2 ? "consolidating" : "strengthen",
    complete, assessed: complete && core.every(a => a.mastery.assessed), stable: level === 3};
}
