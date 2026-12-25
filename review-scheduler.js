import {independentRecall} from "./learning-record.js";
import {DAY, schoolDay, spaced} from "./mastery.js";

// A replaceable conservative interval policy, not an FSRS fit or retention estimate.
export function grade(e) {
  if (!e.isCorrect) return "Again";
  if (!independentRecall(e)) return "Practice";
  return e.skill === "spelling" ? "Good" : "Hard";
}

export function schedule(previous, event) {
  const raw = Date.parse(event.at);
  if (!Number.isFinite(raw)) throw Error("作答日期無效。");
  const at = Math.max(raw, previous?.at ?? raw);
  const rating = grade(event);
  let {difficulty = 5, stability = 0, lastCredit = null, due = at} = previous ?? {};
  if (rating === "Again") {
    difficulty = Math.min(10, difficulty + (event.first ? 1 : .25));
    stability = Math.min(.5, stability * .35);
    due = at + 600000;
    lastCredit = at;
  } else if (rating === "Practice") {
    due = previous ? Math.min(due, at + 3600000) : at + 3600000;
  } else if (spaced(at, lastCredit)) {
    const strong = rating === "Good";
    difficulty = Math.max(1, difficulty - (strong ? .6 : .2));
    const elapsed = lastCredit == null ? 0 : (at - lastCredit) / DAY;
    const gain = Math.min(stability, elapsed) * (strong ? 1.6 : .85) * (11 - difficulty) / 6;
    stability = Math.min(180, Math.max(strong ? 2 : 1, stability + gain));
    due = at + Math.round(stability * DAY);
    lastCredit = at;
  } else if (due <= at && stability < 1 && at >= lastCredit + 600000) {
    // A successful later same-day check ends relearning without adding a day of evidence.
    due = at + DAY / 2;
  }
  return {policy: "interval-v1", rating, at, lastCredit, due, difficulty, stability};
}

export function dueStatus(state, now) {
  if (!state) return "new";
  if (now < state.at) return "due"; // device clock moved backwards
  if (now < state.due) return "future";
  return schoolDay(now) === schoolDay(state.due) ? "due" : "overdue";
}
