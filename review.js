import {buildSession, current, nextSession, summary} from "./review-session.js";
export {questionSource} from "./review-session.js";
import {recordAnswer, skillKey, senseKey, independentRecall} from "./learning-record.js";
import {masteryIndex, mastery, overall, masteryRatio, schoolDay, DAY, MASTERY} from "./mastery.js";
import {schedule} from "./review-scheduler.js";
import {confusions} from "./confusion.js";
import {reviewQuestions} from "./quiz.js";

export const REVIEW = Object.freeze({
  limit: 20, cooldown: 600000, confusionDays: 30,
  shares: Object.freeze({strengthen: .60, consolidating: .30, mastered: .10}),
});
const modes = ["smart", "weak", "study", "custom", "drill"];
const types = ["zh-en", "en-zh", "spelling"];
const categories = Object.keys(REVIEW.shares);

function historyIndex(events) {
  const counts = {answers: events.length, correct: 0, first: 0, retries: 0, unknown: 0};
  const states = new Map(), previous = new Map(), misses = new Map(), sessions = new Map();
  const wordLevels = new Map();
  const dailyDone = new Map();
  let lastReview;
  const groups = masteryIndex(events, (e, key) => {
    previous.set(e.wordId, e);
    if (e.isCorrect) counts.correct++;
    else if (e.isCorrect === false) misses.set(e.wordId, (misses.get(e.wordId) ?? 0) + 1);
    if (e.first == null) counts.unknown++;
    else if (e.first) counts.first++;
    else counts.retries++;
    if (e.version !== 2) return;
    if (e.sessionId && !sessions.has(e.sessionId)) sessions.set(e.sessionId, sessions.size);
    // Daily sessions always finish a word with the reverse direction.
    if (e.mode === "daily" && e.skill === "en-zh") dailyDone.set(e.wordId, schoolDay(Date.parse(e.at)));
    if (e.mode === "daily" || modes.includes(e.mode)) lastReview = e;
    states.set(key, e.schedule ?? schedule(states.get(key), e));
  }, wordLevels);
  const recentPairs = new Map();
  const pairs = confusions(events, (id, at) => {
    if (!recentPairs.has(id)) recentPairs.set(id, []);
    const times = recentPairs.get(id);
    times.push(at);
    if (times.length > 4) times.shift();
  });
  // Drop the per-answer windows and session IDs before caching. Only the
  // latest valid event per ability and the last encounter per word are needed.
  for (const [key, group] of groups) groups.set(key, mastery(group));
  const ages = new Map();
  for (const [id, e] of previous) {
    const n = sessions.get(e.sessionId);
    if (n != null) ages.set(id, sessions.size - 1 - n);
  }
  return {groups, wordLevels, states, previous, misses, counts, pairs, recentPairs, lastReview, ages, dailyDone};
}

function wordSenses(word, preferred) {
  const variants = new Map(), parts = word.partOfSpeech.trim().split(/\s*&\s*/);
  const add = ({partOfSpeech, meaning}) => {
    variants.set(senseKey({wordId: word.id, partOfSpeech, meaning}), {partOfSpeech, meaning});
  };
  if (preferred) add(preferred);
  for (const sense of word.senses ?? []) add(sense);
  const known = new Set([...variants.values()].map(s => s.meaning));
  for (const meaning of word.chineseMeanings) {
    if (!known.has(meaning)) add({meaning, partOfSpeech: parts.length === 1 ? parts[0] : null});
  }
  return variants.values();
}

function statistics(items) {
  const stats = {total: items.length, strengthen: 0, consolidating: 0, mastered: 0,
    untested: 0, masteryRatio: null, empty: !items.length};
  for (const item of items) {
    stats[item.category]++;
    if (item.untested) stats.untested++;
  }
  if (stats.total) stats.masteryRatio = masteryRatio(stats);
  return stats;
}

export function analyze(bank, mistakes, events, now = Date.now()) {
  return reportFor(bank, mistakes, historyIndex(events), now);
}

const validMistake = m => Number.isSafeInteger(m?.missCount) && m.missCount > 0 &&
  Number.isFinite(Date.parse(m.lastMissedAt));

function hasUnresolvedMistake(mistake, last, missCount) {
  if (!missCount) return false;
  if (!last) return Boolean(mistake && !mistake.familiar);
  const lastAt = Date.parse(last.at);
  const missedAt = mistake ? Date.parse(mistake.lastMissedAt) : Number.NEGATIVE_INFINITY;
  if (Number.isFinite(missedAt) && (!Number.isFinite(lastAt) || missedAt > lastAt)) {
    return !mistake.familiar;
  }
  return last.isCorrect === false;
}

function reportFor(bank, mistakes, index, now = Date.now()) {
  const {groups, wordLevels, states, previous, misses, counts, pairs, recentPairs, lastReview, ages, dailyDone} = index;
  const errors = new Map(mistakes.filter(validMistake).map(m => [m.wordId, m]));
  const books = new Map(bank.units.map(u => [u.id, u.textbook]));
  const playable = reviewQuestions(bank);
  const items = [];
  const cooldown = lastReview && Math.abs(now - Date.parse(lastReview.at)) < REVIEW.cooldown
    ? lastReview.sessionId : null;
  for (const word of bank.words) {
    const wordId = word.id, mistake = errors.get(wordId), last = previous.get(wordId) ?? null;
    errors.delete(wordId);
    const missCount = Math.max(mistake?.missCount ?? 0, misses.get(wordId) ?? 0);
    const pairCount = recentPairs.get(wordId)?.filter(t => now - t <= REVIEW.confusionDays * DAY).length ?? 0;
    const abilities = [];
    for (const sense of wordSenses(word, bank.quizSettings.wordSettings[wordId]?.sense)) {
      for (const skill of types) {
        const spec = {wordId, ...sense, skill};
        const key = skillKey(spec), m = groups.get(key) ?? mastery();
        const available = !!playable(word, spec);
        const assessment = !available ? "unavailable" : !m.total ? "untested" :
          m.assessed ? "assessed" : "insufficient";
        abilities.push({skill, ...sense, mastery: m, available, assessment, schedule: states.get(key) ?? null});
      }
    }
    const untested = !last && !missCount;
    const aggregate = overall(abilities, wordLevels.get(wordId));
    const assessment = untested ? "untested" : !aggregate.complete ? "unavailable" :
      aggregate.assessed ? "assessed" : "insufficient";
    items.push({word, wordId, textbook: books.get(word.unitId), mistake, missCount,
      unresolvedMistake: hasUnresolvedMistake(mistake, last, missCount),
      dailyCompleted: dailyDone.get(wordId) === schoolDay(now),
      untested, everWrong: missCount > 0, neverWrong: !untested && missCount === 0,
      ...aggregate, assessment, abilities, pairCount, last,
      sessionsSince: ages.get(wordId) ?? null});
  }
  return {items, stats: statistics(items), pairs, counts, cooldown, now, missing: [...errors.values()]};
}

// All filters are intersections. Listing retains unavailable words; only practice
// needs a buildable question. A selected category always refers to the whole word.
function matches(report, {mode = "smart", skill = "auto", unitId, unitIds, wordIds, textbook,
  category, history, level, minErrors = 0, minErrorRate = 0, includePairs = true, fallback = "zh-en"} = {}, view = "mistakes") {
  if (!modes.includes(mode) || ![...types, "auto"].includes(skill) || !types.includes(fallback) ||
      (category && !categories.includes(category)) || (history && !["mistakes", "untested"].includes(history)) ||
      !Number.isFinite(minErrorRate) || minErrorRate < 0 || minErrorRate > 1 ||
      level != null && ![0,1,2,3].includes(level) || unitIds != null && !Array.isArray(unitIds) ||
      wordIds != null && !Array.isArray(wordIds) || !Number.isInteger(minErrors) || minErrors < 0)
    throw Error("請檢查複習條件。");
  if (mode === "drill" && !wordIds?.length) throw Error("請指定本次答錯的單字。");
  const units = unitIds?.length ? new Set(unitIds) : null;
  const words = wordIds && new Set(wordIds);
  const selected = [];
  for (const item of report.items) {
    if (view === "mistakes" && !item.everWrong) continue;
    if (view === "untested" && !item.untested) continue;
    const {word, mistake, abilities, pairCount} = item;
    if ((unitId && unitId !== word.unitId) || (units && !units.has(word.unitId)) ||
        (words && !words.has(word.id)) || (textbook && textbook !== item.textbook) ||
        (category && category !== item.category) || item.missCount < minErrors ||
        (history === "mistakes" && !item.everWrong) || (history === "untested" && !item.untested)) continue;
    if (mode === "study" && !item.everWrong) continue;
    if (mode === "weak" && !(item.everWrong && !mistake?.familiar) && !(includePairs && pairCount)) continue;
    const targets = abilities.filter(a => {
      if (skill !== "auto" && skill !== a.skill) return false;
      if (mode !== "study" && skill === "auto" && a.skill === "spelling" && fallback !== "spelling") return false;
      if (level != null && level !== a.mastery.level) return false;
      if (minErrorRate && (!a.mastery.assessed ||
          a.mastery.recentErrors / a.mastery.samples < minErrorRate)) return false;
      if (mode === "weak" && !pairCount && (a.mastery.level === 3 ||
          (!a.mastery.total && abilities.some(b => b.mastery.total)))) return false;
      return true;
    });
    if (targets.length) selected.push({item, targets});
  }
  return selected;
}

export function filterReview(report, options = {}) {
  const {view = "mistakes"} = options;
  if (!["mistakes", "all", "untested"].includes(view)) throw Error("無效的檢視範圍。");
  const items = matches(report, options, view).map(x => x.item);
  return {items, stats: statistics(items)};
}

function priority(item, a, report, rotate) {
  const m = a.mastery;
  const days = m.last ? Math.max(0, report.now - Date.parse(m.last.at)) / DAY : 0;
  const interval = Math.max(1, a.schedule?.stability ?? 1);
  const recent = item.last && Math.abs(report.now - Date.parse(item.last.at)) < REVIEW.cooldown;
  const components = {
    level: 3 - m.level,
    errorRate: 5 * (1 + m.recentErrors) / (2 + m.samples),
    errors: Math.min(2, m.recentErrors * .6),
    confusion: Math.min(2, item.pairCount * .6),
    evidence: Math.max(0, 1 - m.valid / MASTERY.master.count),
    spacing: Math.min(4, Math.log2(1 + days / interval)),
    rotation: Math.log2(1 + (item.sessionsSince ?? 0)),
    cooldown: recent ? (report.cooldown && item.last.sessionId === report.cooldown ? -12 : -3) : 0,
    direction: rotate && m.last && item.last?.id === m.last.id ? (m.valid > 1 ? -5 : -1) : 0,
    lapse: item.last && independentRecall(item.last) && !item.last.isCorrect ? 1 : 0,
  };
  return {components, score: Object.values(components).reduce((sum, v) => sum + v, 0)};
}

function rankReview(report, options) {
  const {fallback = "zh-en", mode = "smart"} = options;
  const ranked = [];
  // The display view never enters the practice query.
  for (const {item, targets} of matches(report, options, "mistakes")) {
    let best;
    const rotate = targets.filter(a => a.available).length > 1;
    for (const a of targets) {
      if (mode !== "study" && !a.available) continue;
      const value = priority(item, a, report, rotate);
      if (!best || value.score > best.score ||
          (value.score === best.score && a.skill === fallback && best.target.skill !== fallback))
        best = {...item, target: a, ...value};
    }
    if (best) ranked.push(best);
  }
  return ranked.sort((a,b) => b.score - a.score || (a.last?.order ?? 0) - (b.last?.order ?? 0) ||
    a.wordId.localeCompare(b.wordId));
}

// Largest remainders keep the total exact even for short rounds.
function quotas(size) {
  const raw = categories.map(key => size * REVIEW.shares[key]);
  const slots = raw.map(Math.floor);
  const order = categories.map((_, i) => i).sort((a,b) => (raw[b]-slots[b]) - (raw[a]-slots[a]));
  const spare = size - slots.reduce((sum,n) => sum + n, 0);
  for (const i of order.slice(0, spare)) slots[i]++;
  return Object.fromEntries(categories.map((key,i) => [key,slots[i]]));
}

export function selectReview(report, options = {}) {
  const {limit = REVIEW.limit, mode = "smart"} = options;
  if (!Number.isInteger(limit) || limit < 1 || limit > 200)
    throw Error("請檢查複習條件，題數範圍為 1–200。");
  const ranked = rankReview(report, options);
  if (mode !== "smart" || options.category) return ranked.slice(0, limit);
  const slots = quotas(limit);
  const buckets = Object.fromEntries(categories.map(key => [key, ranked.filter(p => p.category === key)]));
  // Fill shortages with weaker mistakes first. Never expand the Lv3 quota
  // merely to reach the requested size.
  const spare = limit - categories.reduce((n,key) => n + Math.min(slots[key], buckets[key].length), 0);
  const weak = buckets.strengthen.slice(0, slots.strengthen + spare);
  const extra = spare - Math.max(0, weak.length - slots.strengthen);
  return weak.concat(buckets.consolidating.slice(0, slots.consolidating + extra),
    buckets.mastered.slice(0, slots.mastered));
}

export function recommendReview(report, fallback = "zh-en") {
  const today = schoolDay(report.now);
  const eligible = [];
  for (const item of report.items) {
    if (!item.everWrong || item.dailyCompleted) continue;
    const choices = item.abilities.filter(a => a.available && a.skill !== "spelling");
    const scheduled = choices.filter(a => a.schedule);
    // An untested reverse direction must not pull a future word into today.
    const due = scheduled.length ? scheduled.filter(a => schoolDay(a.schedule.due) <= today) : choices;
    const abilities = due.filter(a => choices.some(b => b.skill !== a.skill &&
      b.meaning === a.meaning && b.partOfSpeech === a.partOfSpeech));
    if (abilities.length) eligible.push({...item, abilities});
  }
  const ranked = rankReview({...report, items: eligible}, {fallback});
  const picks = categories.flatMap(key => ranked.filter(p => p.category === key));
  const stats = filterReview(report).stats;
  return {picks, stats, roundCount: picks.length, empty: !picks.length};
}

function dailyQuestions(picks) {
  return ["zh-en", "en-zh"].flatMap(skill => picks.map(({word, target}) => ({
    word, target: {...target, skill},
  })));
}

// App constructs short-lived engines. Share only the replay index, keyed by
// the locked data owner, restore revision and atomic IndexedDB sequence.
const indexes = new WeakMap();
export function reviewEngine(data, revision, policy = schedule) {
  const locked = action => data.withRecords(revision, action);
  async function replay(store) {
    const sequence = await store.sequence?.();
    let cached = indexes.get(data);
    if (sequence == null || !cached || cached.revision !== revision || cached.sequence !== sequence) {
      cached = {revision, sequence, index: historyIndex(await store.history())};
      if (sequence != null) indexes.set(data, cached);
    }
    return cached.index;
  }
  async function inspect(store, bank, now) {
    return reportFor(bank, store.mistakes(), await replay(store), now);
  }
  async function compatible(store, session) {
    const known = new Set(store.mistakes().filter(validMistake).map(m => m.wordId));
    const remaining = session.questions.slice(session.index).filter(q => !known.has(q.wordId));
    if (!remaining.length) return true;
    const {misses} = await replay(store);
    return remaining.every(q => misses.has(q.wordId));
  }
  const resume = () => locked(async store => {
    const session = await store.load();
    if (session && (session.version !== 1 || !Array.isArray(session.questions) || !Array.isArray(session.answers) ||
        session.index !== session.answers.length || !["active","completed"].includes(session.status) ||
        (session.status === "active" && !session.questions[session.index]?.id)))
      throw Error("複習進度格式不符，已保留原始資料。");
    if (session?.status === "active" && !await compatible(store, session))
      return {id: session.id, status: "incompatible"};
    return session;
  });
  return {
    history: () => locked(store => store.history()),
    query: (bank, now) => locked(store => inspect(store, bank, now)),
    resume,
    // Every transition is already durable. Pausing just releases the UI.
    pause: resume,
    abandon: id => locked(async store => {
      const session = await store.load();
      if (!session || session.status !== "active") return null;
      if (id && session.id !== id) throw Error("工作階段已變更，請重新確認。");
      await store.save(null);
      return session;
    }),
    start: (bank, options = {}) => locked(async store => {
      const report = await inspect(store, bank, options.now);
      const picks = options.mode === "daily"
        ? dailyQuestions(recommendReview(report, options.fallback).picks)
        : selectReview(report, options);
      if (options.mode === "study") return {status: picks.length ? "study" : "empty", words: picks.map(p => p.word)};
      if ((await store.load())?.status === "active") throw Error("請先繼續未完成的複習。");
      if (!picks.length) return {status:"empty", skipped:[], reason:"no-eligible-mistakes"};
      const session = buildSession(bank, picks, options);
      if (session.status === "active") await store.save(session);
      return session;
    }),
    submit: (token, response, {hinted = false, now, elapsedMs} = {}) => locked(async store => {
      const session = await store.load();
      const q = current(session, token);
      if (!await compatible(store, session)) throw Error("請先結束舊版混合複習。");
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
