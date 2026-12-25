import {buildSession, current, nextSession, summary} from "./review-session.js";
export {questionSource} from "./review-session.js";
import {recordAnswer, skillKey, senseKey} from "./learning-record.js";
import {masteryIndex, mastery, DAY} from "./mastery.js";
import {schedule, dueStatus} from "./review-scheduler.js";
import {confusions} from "./confusion.js";

const modes = ["smart", "weak", "study", "custom"];
const types = ["zh-en", "en-zh", "spelling"];
const rank = {overdue: 4, due: 3, new: 2, future: 1};

function weakness(m, pairCount, misses) {
  // Smoothed recent error rate; cumulative errors cannot dominate a recovered word.
  return (m.recentErrors + 1) / (m.samples + 2) * 5 + (3 - m.level) +
    Math.min(2, pairCount * .6) + Math.min(1, Math.log2(1 + misses) / 4) * (3 - m.level) / 3;
}

export function analyze(bank, mistakes, events, now = Date.now()) {
  const groups = masteryIndex(events);
  const counts = {answers: events.length, correct: 0, first: 0, retries: 0, unknown: 0};
  let lastReview;
  const states = new Map(), previous = new Map(), senses = new Map();
  for (const e of events) {
    if (e.isCorrect) counts.correct++;
    if (e.first == null) counts.unknown++;
    else if (e.first) counts.first++;
    else counts.retries++;
    if (e.version !== 2) continue;
    if (modes.includes(e.mode)) lastReview = e;
    states.set(skillKey(e), e.schedule ?? schedule(states.get(skillKey(e)), e));
    previous.set(e.wordId, e);
    if (!e.isCorrect && e.partOfSpeech && e.meaning) {
      if (!senses.has(e.wordId)) senses.set(e.wordId, new Map());
      senses.get(e.wordId).set(senseKey(e), {meaning: e.meaning, partOfSpeech: e.partOfSpeech});
    }
  }
  const pairs = confusions(events);
  const confused = new Map();
  for (const p of pairs) {
    if (now - p.lastAt > 30 * DAY) continue;
    for (const id of [p.from, p.to]) confused.set(id, (confused.get(id) ?? 0) + p.count);
  }
  const errors = new Map(mistakes.map(m => [m.wordId, m]));
  const books = new Map(bank.units.map(u => [u.id, u.textbook]));
  const items = [];
  for (const word of bank.words) {
    const wordId = word.id;
    const mistake = errors.get(wordId);
    errors.delete(wordId);
    const primary = bank.quizSettings.wordSettings[wordId]?.sense ??
      {partOfSpeech: word.partOfSpeech, meaning: word.chineseMeanings[0]};
    const variants = new Map([[senseKey({...primary, wordId}), primary]]);
    for (const [key, s] of senses.get(wordId) ?? []) {
      if (word.chineseMeanings.includes(s.meaning) && word.partOfSpeech.split(/\s*&\s*/).includes(s.partOfSpeech) &&
          (!word.senses?.length || word.senses.some(x => x.meaning === s.meaning && x.partOfSpeech === s.partOfSpeech)))
        variants.set(key, s);
    }
    const pairCount = confused.get(wordId) ?? 0;
    const abilities = [];
    for (const sense of variants.values()) {
      for (const skill of types) {
        const key = skillKey({wordId, ...sense, skill});
        const state = states.get(key);
        const m = mastery(groups.get(key), now);
        abilities.push({skill, ...sense, mastery: m, schedule: state ?? null, status: dueStatus(state, now),
          weakness: weakness(m, pairCount, mistake?.missCount ?? 0)});
      }
    }
    items.push({word, wordId, textbook: books.get(word.unitId), mistake, abilities, pairCount,
      last: previous.get(wordId) ?? null});
  }
  const cooldown = lastReview && Math.abs(now - Date.parse(lastReview.at)) < 600000 ? lastReview.sessionId : null;
  return {items, pairs, counts, cooldown, missing: [...errors.values()]};
}

function rankReview(report, {mode = "smart", skill = "auto", unitId, unitIds, wordIds, textbook,
  level, minErrors = 0, minErrorRate = 0, status, statuses, includePairs = true, fallback = "zh-en"} = {}) {
  if (!modes.includes(mode) || ![...types, "auto"].includes(skill) || !types.includes(fallback) ||
      !Number.isFinite(minErrorRate) || minErrorRate < 0 || minErrorRate > 1 ||
      level != null && ![0,1,2,3].includes(level) || status && !Object.hasOwn(rank,status) ||
      statuses != null && (!Array.isArray(statuses) || statuses.some(s => !Object.hasOwn(rank, s))) ||
      unitIds != null && !Array.isArray(unitIds) ||
      wordIds != null && !Array.isArray(wordIds) ||
      !Number.isInteger(minErrors) || minErrors < 0)
    throw Error("請檢查複習條件，題數範圍為 1–200。");
  const unitFilter = unitIds?.length ? new Set(unitIds) : unitId ? new Set([unitId]) : null;
  const wordFilter = wordIds?.length ? new Set(wordIds) : null;
  const statusFilter = statuses?.length ? new Set(statuses) : status ? new Set([status]) : null;
  const selected = [];
  for (const item of report.items) {
    const {word, mistake, abilities, pairCount} = item;
    if ((unitFilter && !unitFilter.has(word.unitId)) ||
        (wordFilter && !wordFilter.has(word.id)) ||
        (textbook && textbook !== item.textbook) ||
        (mistake?.missCount ?? 0) < minErrors) continue;
    const pending = mistake && !mistake.familiar;
    if (mode === "study" && !mistake) continue;
    if (mode === "weak" && !pending && !(includePairs && pairCount)) continue;
    let best;
    for (const a of abilities) {
      if (skill !== "auto" && skill !== a.skill) continue;
      if ((statusFilter && !statusFilter.has(a.status)) || level != null && level !== a.mastery.level) continue;
      if (minErrorRate && (!a.mastery.assessed ||
          a.mastery.recentErrors / a.mastery.samples < minErrorRate)) continue;
      const due = rank[a.status] >= 3;
      if (mode === "smart" && !due && (!pending || a.mastery.level === 3)) continue;
      if (mode === "weak" && a.mastery.level === 3 && !pairCount) continue;
      // A never-tested ability only substitutes for a known one when requested.
      if (skill === "auto" && !a.schedule &&
          (a.skill !== fallback || abilities.some(other => other.schedule))) continue;
      const score = (mode === "smart" ? rank[a.status] * 10 : 0) + a.weakness +
        (pending ? 1 : 0) + (a.schedule ? 1 : 0);
      if (!best || score > best.score) best = {...item, target: a, score};
    }
    if (best) {
      // Rotate recently drilled words behind peers, even for a one-item round.
      if (mode === "smart" && report.cooldown && item.last?.sessionId === report.cooldown)
        best.score -= 12;
      selected.push(best);
    }
  }
  return selected.sort((a,b) => b.score - a.score || (a.last?.order ?? 0) - (b.last?.order ?? 0) ||
    a.wordId.localeCompare(b.wordId));
}

export function selectReview(report, options = {}) {
  const {limit = 20} = options;
  if (!Number.isInteger(limit) || limit < 1 || limit > 200)
    throw Error("請檢查複習條件，題數範圍為 1–200。");
  return rankReview(report, options).slice(0, limit);
}

export function summarizeDue(bank, report, {fallback = "zh-en", limit = 20} = {}) {
  const picks = rankReview(report, {mode: "smart", statuses: ["due", "overdue"], fallback});
  const playableIds = new Set();
  if (picks.length) {
    const check = buildSession(bank, picks, {mode: "smart", retries: 0, random: () => 0.5});
    for (const q of check.questions ?? []) playableIds.add(q.wordId);
  }
  let dueTotal = 0;
  let overdueCount = 0;
  for (const pick of picks) {
    if (!playableIds.has(pick.wordId)) continue;
    dueTotal++;
    if (pick.target.status === "overdue") overdueCount++;
  }
  let nextDueAt = null;
  for (const item of report.items) {
    for (const a of item.abilities) {
      if (a.status === "future" && Number.isFinite(a.schedule?.due)) {
        if (nextDueAt === null || a.schedule.due < nextDueAt) nextDueAt = a.schedule.due;
      }
    }
  }
  return {dueTotal, overdueCount, roundCount: Math.min(limit, dueTotal), nextDueAt};
}

export function reviewEngine(data, revision, policy = schedule) {
  const locked = action => data.withRecords(revision, action);
  const inspect = async (store, bank, now) => analyze(bank, store.mistakes(), await store.history(), now);
  const resume = () => locked(async store => {
    const session = await store.load();
    if (session && (session.version !== 1 || !Array.isArray(session.questions) || !Array.isArray(session.answers) ||
        session.index !== session.answers.length || !["active","completed"].includes(session.status) ||
        (session.status === "active" && !session.questions[session.index]?.id)))
      throw Error("複習進度格式不符，已保留原始資料。");
    return session;
  });
  return {
    history: () => locked(store => store.history()),
    query: (bank, now) => locked(store => inspect(store, bank, now)),
    resume,
    // Every transition is already durable. Pausing just releases the UI.
    pause: resume,
    start: (bank, options = {}) => locked(async store => {
      const picks = selectReview(await inspect(store, bank, options.now), options);
      if (options.mode === "study") return {status: picks.length ? "study" : "empty", words: picks.map(p => p.word)};
      if ((await store.load())?.status === "active") throw Error("請先繼續未完成的複習。");
      const session = buildSession(bank, picks, options);
      if (session.status === "active") await store.save(session);
      return session;
    }),
    submit: (token, response, {hinted = false, now, elapsedMs} = {}) => locked(async store => {
      const session = await store.load();
      const q = current(session, token);
      const event = recordAnswer(q, response, {sessionId: session.id, mode: session.mode, hinted, now, elapsedMs});
      const next = nextSession(session, event);
      await store.commit({event, session: next, schedule: policy});
      return next;
    }),
    finish: id => locked(async store => {
      const session = await store.load();
      if (session?.id !== id || session.status !== "completed") throw Error("工作階段未完成或已變更。");
      return summary(session, await store.history());
    }),
    // Ordinary and authored quizzes share exactly the same scoring/journal boundary.
    quiz: (q, response, context, progress) => {
      const event = recordAnswer(q, response, context);
      return locked(async store => {
        const snapshot = {...progress, completedAt: event.at, totalQuestions: progress.totalQuestions + 1,
          correctCount: progress.correctCount + Number(event.isCorrect)};
        await store.commit({event, snapshot, alias: context.alias, upload: context.upload, schedule: policy});
        return {event, snapshot};
      });
    },
  };
}
