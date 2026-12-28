// Frozen copy of the mastery rules of v0.19.27 (e1b6b7e). The baseline no level may fall below. Never edit.
import {skillKey, independentRecall} from "../../learning-record.js";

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
export function masteryIndex(events, observe, words) {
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
      valid: 0, recentErrors: 0, level: 0, days: 0, streak: 0, failures: 0, lastDay: null});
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
    } else if (e.isCorrect && e.hinted === false && (e.mode === "drill" ||
        (!e.first && e.attempt > 0 && ["smart","weak","custom","daily"].includes(e.mode)))) {
      // Correcting a mistake earns Lv2, never spaced evidence toward Lv3.
      words?.set(e.wordId, 2);
      group.level = Math.max(2, group.level);
    }
  }
  return groups;
}

export function mastery(group) {
  const {level = 0, total = 0, valid = 0, errors = 0, lastError = null, recent = [],
    streak = 0, days = 0, recentErrors = 0} = group ?? {};
  const samples = recent.length, assessed = samples >= MASTERY.minAssessment;
  const accuracy = assessed ? (samples - recentErrors) / samples : null;
  return {level, assessed, accuracy, samples, valid, streak, days, total, errors, lastError,
    recentErrors, last: recent.at(-1) ?? null};
}

export function overall(abilities, wordLevel = 0) {
  const core = abilities.filter(a => a.skill !== "spelling");
  const complete = core.length > 0 && core.every(a => a.available);
  const allAt = level => complete && core.every(a => a.mastery.level >= level);
  const level = allAt(3) ? 3 : wordLevel;
  return {level, category: level === 3 ? "mastered" : level === 2 ? "consolidating" : "strengthen",
    complete, assessed: complete && core.every(a => a.mastery.assessed), stable: level === 3};
}
