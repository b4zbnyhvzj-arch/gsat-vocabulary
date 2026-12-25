import {skillKey} from "./learning-record.js";

export const DAY = 86400000;
// A stable Taipei calendar even while travelling. Also require 12h separation
// so a pair of answers across midnight cannot count as two retrieval days.
export const schoolDay = ms => Math.floor((ms + 8 * 3600000) / DAY);
export const spaced = (ms, prior) => prior == null ||
  (ms - prior >= DAY / 2 && schoolDay(ms) > schoolDay(prior));

export function masteryIndex(events) {
  const groups = new Map();
  for (const e of events) {
    if (e.first == null) continue; // no independent-recall evidence in v1
    const key = skillKey(e);
    if (!groups.has(key)) groups.set(key, {total: 0, errors: 0, lastError: null, recent: []});
    const group = groups.get(key);
    group.total++;
    if (!e.isCorrect) {
      group.errors++;
      group.lastError = Date.parse(e.at);
    }
    if (e.first && !e.hinted) {
      group.recent.push(e);
      if (group.recent.length > 20) group.recent.shift();
    }
  }
  return groups;
}

export function mastery(group, now = Date.now()) {
  const {total = 0, errors = 0, lastError = null, recent = []} = group ?? {};
  let streak = 0, days = 0, right = 0, lastDay;
  for (const e of recent) {
    const at = Date.parse(e.at);
    if (!e.isCorrect) { streak = days = 0; lastDay = undefined; continue; }
    right++;
    if (lastError !== null && at <= lastError) continue;
    streak++;
    if (spaced(at, lastDay)) { days++; lastDay = at; }
  }
  const samples = recent.length;
  const assessed = samples >= 3;
  const accuracy = assessed ? right / samples : null;
  const frequent = errors / (total + 2) >= .35;
  let level = streak ? 1 : 0;
  if (assessed && days >= 2 && streak >= 2 && accuracy >= .65) level = 2;
  if (level === 2 && days >= (frequent ? 5 : 4) && streak >= 5 && accuracy >= .85 &&
      (lastError == null || now - lastError >= 3 * DAY)) level = 3;
  return {level, assessed, accuracy, samples, streak, days, total, errors, lastError,
    recentErrors: samples - right, last: recent.at(-1) ?? null};
}
