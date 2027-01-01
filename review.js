import {buildSession, current, quizInProgress, nextSession, summary,
  startSenseSession, currentSense, nextSenseSession, senseSummary, senseQuestionCheck,
  quizQuestionCheck, reviewQuestionCheck, targetChange, dropChanged, BANK_CHANGED} from "./review-session.js";
export {questionSource, quizInProgress, quizPlan, resumeQuiz, missedQuestion, scoreId, reviewStillFits, tally, BANK_CHANGED} from "./review-session.js";
import {recordAnswer, randomId, skillKey, senseKey, senseSkillKey, independentRecall} from "./learning-record.js";
import {masteryIndex, mastery, dayCounter, daysLevel, overall, masteryRatio, schoolDay, DAY, MASTERY} from "./mastery.js";
import {schedule} from "./review-scheduler.js";
import {confusions} from "./confusion.js";
import {reviewQuestions} from "./quiz.js";
import {SENSE_MASTERY_CONFIG, replaySenses, summarizeWord, adaptiveSummary} from "./sense-mastery.js";
export {senseView, adaptiveSummary} from "./sense-mastery.js";
import {createSenseFactory, planAdaptive, disambiguationMode, emptyMix} from "./adaptive-quiz.js";
import {analyzeSenses, selectSenses, buildDaily, legacyMistakes} from "./sense-review.js";
import {splitGloss} from "./bank.js";
import {normalizeGloss, cardCoverage} from "./sense-model.js";

export const REVIEW = Object.freeze({
  limit: 20, cooldown: 600000, confusionDays: 30,
  shares: Object.freeze({strengthen: .60, consolidating: .30, mastered: .10}),
});
const modes = ["smart", "weak", "study", "custom", "drill"];
const types = ["zh-en", "en-zh", "spelling"];
const categories = Object.keys(REVIEW.shares);

function historyIndex(events, catalog) {
  const counts = {answers: events.length, correct: 0, first: 0, retries: 0, unknown: 0};
  const states = new Map(), previous = new Map(), misses = new Map(), sessions = new Map();
  const wordLevels = new Map(), counter = dayCounter(catalog);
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
  }, wordLevels, counter);
  const recentPairs = new Map();
  const pairs = confusions(events, (id, at) => {
    if (!recentPairs.has(id)) recentPairs.set(id, []);
    const times = recentPairs.get(id);
    times.push(at);
    if (times.length > 4) times.shift();
  });
  // Drop the per-answer windows and session IDs before caching. Only the
  // latest valid event per ability and the last encounter per word are needed.
  for (const [key, group] of groups) groups.set(key, mastery(group, []));
  const ages = new Map();
  for (const [id, e] of previous) {
    const n = sessions.get(e.sessionId);
    if (n != null) ages.set(id, sessions.size - 1 - n);
  }
  return {groups, counter, bankToken: catalog?.bankToken, wordLevels, states, previous, misses, counts, pairs, recentPairs, lastReview, ages, dailyDone};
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

export function analyze(bank, mistakes, events, now = Date.now(), catalog = null) {
  return reportFor(bank, mistakes, historyIndex(events, catalog), now);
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
  const {groups, counter, bankToken, wordLevels, states, previous, misses, counts, pairs, recentPairs, lastReview, ages, dailyDone} = index;
  const errors = new Map(mistakes.filter(validMistake).map(m => [m.wordId, m]));
  const books = new Map(bank.units.map(u => [u.id, u.textbook]));
  const playable = reviewQuestions(bank);
  // An older catalog can lack a meaning the bank has now. Then every present cell decides.
  const matching = bankToken !== undefined && bankToken === JSON.stringify(bank);
  const items = [];
  const cooldown = lastReview && Math.abs(now - Date.parse(lastReview.at)) < REVIEW.cooldown
    ? lastReview.sessionId : null;
  for (const word of bank.words) {
    const wordId = word.id, mistake = errors.get(wordId), last = previous.get(wordId) ?? null;
    errors.delete(wordId);
    const missCount = Math.max(mistake?.missCount ?? 0, misses.get(wordId) ?? 0);
    const pairCount = recentPairs.get(wordId)?.filter(t => now - t <= REVIEW.confusionDays * DAY).length ?? 0;
    const abilities = [], cells = [];
    for (const sense of wordSenses(word, bank.quizSettings.wordSettings[wordId]?.sense)) {
      const known = counter.proofsOf(counter.idsOf({wordId, ...sense}));
      cells.push(...known);
      for (const skill of types) {
        const spec = {wordId, ...sense, skill};
        const key = skillKey(spec), practised = groups.get(key) ?? mastery();
        const m = {...practised, level: Math.max(practised.level, daysLevel(known))};
        const available = !!playable(word, spec);
        const assessment = !available ? "unavailable" : !m.total ? "untested" :
          m.assessed ? "assessed" : "insufficient";
        // Mastery already earned stays when a question is no longer asked because its
        // options would have two right answers.
        const supported = available || !!playable(word, spec, null, true);
        abilities.push({skill, ...sense, mastery: m, available, supported, assessment, schedule: states.get(key) ?? null});
      }
    }
    const untested = !last && !missCount;
    const own = matching ? counter.sensesOf(wordId) : null;
    const aggregate = overall(abilities.map(a => ({...a, available: a.supported})), wordLevels.get(wordId),
      daysLevel(own ? counter.proofsOf(own) : cells));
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

// The words whose every meaning the word card shows as mastered. `snap` is what the card reads.
// A word stays out when the bank has a meaning that its card does not show.
export function masteredOnCard(bank, snap) {
  const ids = new Set(), {catalog, states} = snap ?? {};
  if (!catalog || !states) return ids;
  for (const word of catalog.words) if (summarizeWord(word, states).level === 3) ids.add(word.wordId);
  if (!ids.size) return ids;
  const covered = cardCoverage(catalog);
  return new Set(bank.words.filter(word => ids.has(word.id) && covered(word)).map(word => word.id));
}

// Those words are mastered everywhere, like after three right days: in every direction too,
// so that the level filter finds them. Only ever raises, and changes nothing it is given.
export function raiseReport(report, mastered) {
  const raised = item => mastered.has(item.wordId) &&
    (item.level < 3 || item.abilities.some(a => a.mastery.level < 3));
  if (!report.items.some(raised)) return report;
  const items = report.items.map(item => !raised(item) ? item : {...item, level: 3, category: "mastered", stable: true,
    abilities: item.abilities.map(a => ({...a, mastery: {...a.mastery, level: 3}}))});
  return {...report, items, stats: statistics(items)};
}

export const raiseSummary = (summary, mastered) => ({...summary,
  targets: summary.targets.map(t => mastered.has(t.wordId) ? {...t, level: 3} : t),
  unmastered: summary.unmastered.filter(t => !mastered.has(t.wordId))});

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

// Practice of the answers just missed. Each target names the word, part of speech and
// meaning that was missed. Asks exactly that, or the whole cell that holds the meaning,
// and tells for every target left out why. `covered` counts what fits without the limit.
function pickTargets(report, {targets, fallback = "zh-en", limit = REVIEW.limit}) {
  const items = new Map(report.items.map(item => [item.wordId, item]));
  const picks = new Map(), leftOut = [];
  const holds = (a, t) => a.partOfSpeech && splitGloss(a.meaning, a.partOfSpeech).some(s =>
    normalizeGloss(s.meaningZh) === normalizeGloss(t.meaning) && (!t.partOfSpeech || s.pos === t.partOfSpeech));
  targets.forEach((t, index) => {
    const item = items.get(t.wordId);
    const reason = targetChange(item?.word, t);
    if (reason) return leftOut.push({index, reason});
    const same = item.abilities.filter(a => a.meaning === t.meaning), exact = same.filter(a => a.partOfSpeech === t.partOfSpeech);
    // Only a target that names no single part of speech is asked under any of them.
    const loose = !t.partOfSpeech || t.partOfSpeech.includes("&") ? same : [];
    const asked = exact.length ? exact : loose.length ? loose : item.abilities.filter(a => holds(a, t));
    const choices = asked.filter(a => a.available && item.everWrong && (a.skill !== "spelling" || fallback === "spelling"));
    if (!choices.length) return leftOut.push({index, reason: "options"});
    let best;
    for (const a of choices) {
      const value = priority(item, a, report, choices.length > 1);
      if (!best || value.score > best.score || (value.score === best.score && a.skill === fallback && best.target.skill !== fallback))
        best = {...item, target: a, ...value};
    }
    // Two missed senses can share one cell. That is one question.
    const key = senseKey({wordId: t.wordId, ...best.target});
    if (picks.has(key)) picks.get(key).indexes.push(index);
    else picks.set(key, {...best, indexes: [index]});
  });
  const ranked = [...picks.values()].sort((a, b) => b.score - a.score || a.wordId.localeCompare(b.wordId));
  for (const {indexes} of ranked.slice(limit)) for (const index of indexes) leftOut.push({index, reason: "limit"});
  return {picks: ranked.slice(0, limit), leftOut, covered: ranked.flatMap(p => p.indexes)};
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

// Only one unfinished quiz can be continued later, and every tab shares its place.
// Runs in the same lock as the answer. A round that lost the place before its first
// answer takes it back, unless another round has answers of its own. `held` means
// this round had the place after an answer, so losing it was the learner's choice.
async function keepQuiz(store, keep) {
  if (!keep) return undefined;
  try {
    if ((await store.savedQuiz())?.id === keep.plan.id) return true;
    if (keep.held || quizInProgress(await store.loadQuiz())) return false;
    await store.saveQuiz(keep.plan);
    return true;
  } catch (error) {
    // The answer itself is already stored.
    console.warn("無法保存測驗進度：", error);
    return false;
  }
}

// The same round can be open in two tabs. When the other one has left out questions,
// an answer from this one may no longer belong to the stored round. Checked before
// anything is written. A question already answered is refused by the commit itself.
async function checkPlace(store, keep) {
  if (!keep) return;
  const saved = await store.savedQuiz(), {plan, index} = keep;
  if (saved?.id === plan.id && !samePrefix(saved, plan, index + 1))
    throw Object.assign(Error("這一輪已在其他分頁往下作答。"), {code: "quiz-moved"});
}
const samePrefix = (a, b, length) =>
  a.questions.length >= length && b.questions.slice(0, length).every((q, i) => q.id === a.questions[i].id);

// Another tab can have corrected an earlier answer of this round. So the score comes
// from the stored answers, not from what the page remembers.
async function scoreSoFar(store, keep, q, progress) {
  const answers = keep ? await store.answersTo(keep.plan.questions.slice(0, keep.index).map(q => q.id)) : [];
  const inUnit = new Set(keep?.plan.questions.filter(x => x.unitId === q.unitId).map(x => x.id));
  const own = answers.filter(e => inUnit.has(e.id));
  return {answers, known: keep ? {...progress, totalQuestions: own.length, correctCount: own.filter(e => e.isCorrect).length} : progress};
}
const typedQuestion = q => q.skill === "meaning";

// Another tab can change the bank while a question is on screen. Read under the lock
// that stores the answer, and built again only when the stored bank differs.
const bankChecks = new WeakMap(), pageChecks = new WeakMap();
function storedBankCheck(data, store, build, kinds) {
  const token = store.bankToken?.() ?? null;
  if (token === null) return null;
  // Each kind of check keeps its own, so that a review read in between costs no answer a second reading.
  if (!bankChecks.has(data)) bankChecks.set(data, new Map());
  const kept = bankChecks.get(data);
  let cached = kept.get(build);
  if (cached?.token !== token || cached.kinds !== kinds)
    kept.set(build, cached = {token, kinds, fits: build(store.bank(), kinds)});
  return cached.fits;
}

// Refuses to start while a review is unfinished, unless it is the one the learner chose
// to stop. The error names it, so that the page can ask about exactly that review.
function refuseUnfinished(sessions, replacing) {
  const other = sessions.find(s => s?.status === "active" && (s.id ?? "unknown") !== replacing);
  if (other) throw Object.assign(Error("請先繼續未完成的複習。"), {code: "review-active", session: {
    id: other.id ?? "unknown", mode: other.mode, index: other.index, total: other.questions?.length}});
}

// App constructs short-lived engines. Share only the replay index, keyed by
// the locked data owner, restore revision and atomic IndexedDB sequence.
const indexes = new WeakMap();
export function reviewEngine(data, revision, policy = schedule) {
  const locked = action => data.withRecords(revision, action);
  async function replay(store) {
    const sequence = await store.sequence?.(), edits = await store.edits?.(), senses = await catalogOf(store);
    let cached = indexes.get(data);
    if (sequence == null || senses.failed || !cached || cached.revision !== revision ||
        cached.sequence !== sequence || cached.edits !== edits || cached.generation !== senses.generation) {
      cached = {revision, sequence, edits, ...senses, index: historyIndex(await store.history(), senses.catalog)};
      if (sequence != null && !senses.failed) indexes.set(data, cached);
    }
    return cached.index;
  }
  // The senses the learner sees now. A stored generation never changes. The sense view tells
  // about records it cannot read. The word view then goes on by the text of each cell.
  async function catalogOf(store) {
    try {
      const generation = await store.senseGeneration?.() ?? null, cached = indexes.get(data);
      if (generation === null) return {generation, catalog: null};
      const known = cached?.revision === revision && cached.generation === generation;
      return {generation, catalog: known ? cached.catalog : await store.senseCatalog(generation)};
    } catch {
      return {generation: null, catalog: null, failed: true};
    }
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
  // The page can be older than the stored bank. Questions come from what is stored now.
  const latestBank = (store, bank) => {
    const token = store.bankToken?.() ?? null;
    return token === null || token === JSON.stringify(bank) ? bank : store.bank();
  };
  // The bank that ships with the app is not stored. Then the page's own is the latest.
  const reviewFits = (store, bank) => {
    const fits = storedBankCheck(data, store, reviewQuestionCheck);
    if (fits || !bank) return fits;
    if (!pageChecks.has(bank)) pageChecks.set(bank, reviewQuestionCheck(bank));
    return pageChecks.get(bank);
  };
  // Questions the bank has changed since are left out. Nothing is written here.
  const resume = ({bank} = {}) => locked(async store => {
    const session = await store.load();
    if (session && (session.version !== 1 || !Array.isArray(session.questions) || !Array.isArray(session.answers) ||
        session.index !== session.answers.length || !["active","completed"].includes(session.status) ||
        (session.status === "active" && !session.questions[session.index]?.id)))
      throw Error("複習進度格式不符，已保留原始資料。");
    if (session?.status === "active" && !await compatible(store, session))
      return {id: session.id, status: "incompatible"};
    const fits = session?.status === "active" ? reviewFits(store, bank) : null;
    if (!fits) return session;
    const rest = dropChanged(session, fits).session;
    return rest.status === "active" ? rest : {id: session.id, status: "incompatible", bankChanged: true};
  });
  return {
    history: () => locked(store => store.history()),
    query: (bank, now) => locked(store => inspect(store, bank, now)),
    // Which of the missed answers `start` can ask about. Writes nothing.
    askable: (bank, options) => locked(async store => {
      const {covered, leftOut} = pickTargets(await inspect(store, latestBank(store, bank), options.now), options);
      return {covered, leftOut};
    }),
    resume,
    // Every transition is already durable. Pausing just releases the UI.
    pause: () => resume(),
    abandon: id => locked(async store => {
      const session = await store.load();
      if (!session || session.status !== "active") return null;
      if (id && session.id !== id) throw Error("工作階段已變更，請重新確認。");
      await store.save(null);
      return session;
    }),
    start: (bank, options = {}) => locked(async store => {
      bank = latestBank(store, bank);
      const report = await inspect(store, bank, options.now);
      const missed = options.targets ? pickTargets(report, options) : null;
      const picks = missed ? missed.picks : options.mode === "daily"
        ? dailyQuestions(recommendReview(report, options.fallback).picks)
        : selectReview(report, options);
      if (options.mode === "study") return {status: picks.length ? "study" : "empty", words: picks.map(p => p.word)};
      const sense = await store.senseSession?.();
      refuseUnfinished([await store.load(), sense], options.replacing);
      if (!picks.length) return {status:"empty", skipped:[], reason:"no-eligible-mistakes", leftOut: missed?.leftOut};
      const session = buildSession(bank, picks, options);
      // One write starts this review and ends the replaced one. Nothing to ask leaves it alone.
      if (session.status === "active") await store.save(session, sense?.status === "active");
      return missed ? {...session, leftOut: missed.leftOut} : session;
    }),
    // Without a new answer in the returned session, the question was left out
    // because the bank has changed it. Null when nothing at all is left.
    submit: (token, response, {hinted = false, now, elapsedMs, alias, keepSpelling, bank} = {}) => locked(async store => {
      let session = await store.load();
      const fits = session?.version === 1 && session.status === "active" ? reviewFits(store, bank) : null;
      if (fits) {
        const rest = dropChanged(session, fits);
        if (rest.dropped.some(q => q.id === token)) {
          const left = rest.session.questions.length ? rest.session : null;
          await store.save(left);
          return left;
        }
        session = rest.session;
      }
      const q = current(session, token);
      if (!await compatible(store, session)) throw Error("請先結束舊版混合複習。");
      const event = recordAnswer(q, response, {sessionId: session.id, mode: session.mode, hinted, now, elapsedMs});
      const next = nextSession(session, event);
      await store.commit({event, session: next, schedule: policy, alias,
        upload: Boolean(keepSpelling) && event.skill === "spelling"});
      return next;
    }),
    finish: id => locked(async store => {
      const session = await store.load();
      if (session?.id !== id || session.status !== "completed") throw Error("工作階段未完成或已變更。");
      const {catalog} = await catalogOf(store);
      return summary(session, await store.history(), catalog);
    }),
    // Never overwrites answered progress unless it is the round the learner gave up.
    saveQuiz: (plan, replacing = null, kinds) => locked(async store => {
      // Built before the first answer, so that no answer waits for it.
      const first = plan.senseMode ? plan.questions.find(typedQuestion) : plan.questions[0];
      if (first) storedBankCheck(data, store, quizQuestionCheck, kinds)?.(first);
      const saved = await store.loadQuiz();
      if (quizInProgress(saved) && ![plan.id, replacing].includes(saved.plan.id)) return false;
      await store.saveQuiz(plan);
      return true;
    }),
    // Leaves `dropped` out of a round with `answered` answers. "stale" when another tab
    // has gone further, so this one must read the round again. "gone" when the round was
    // ended or replaced elsewhere: it may be finished here, but is not brought back.
    trimQuiz: (plan, {answered, dropped}) => locked(async store => {
      for (const id of dropped) if (await store.attempt(id)) return "stale";
      const saved = await store.loadQuiz();
      if (saved?.plan.id !== plan.id) return "gone";
      const left = new Set(dropped), rest = saved.plan.questions.filter(q => !left.has(q.id));
      if (saved.answers.length !== answered || rest.length !== plan.questions.length ||
          !samePrefix({questions: rest}, plan, rest.length)) return "stale";
      await store.saveQuiz(plan);
      return "saved";
    }),
    loadQuiz: () => locked(store => store.loadQuiz()),
    abandonQuiz: id => locked(async store => {
      if ((await store.loadQuiz())?.plan.id !== id) return false;
      await store.saveQuiz(null);
      return true;
    }),
    // Ordinary and authored quizzes share exactly the same scoring/journal boundary.
    quiz: (q, response, context, progress) => {
      const event = recordAnswer(q, response, context);
      return locked(async store => {
        const {keep} = context;
        await checkPlace(store, keep);
        const fits = storedBankCheck(data, store, quizQuestionCheck, context.kinds);
        // Names every question left that changed, so that the rest can be continued later.
        // In a round by sense, this check knows only the typed ones.
        if (fits && !fits(q)) throw Object.assign(Error(BANK_CHANGED), {code: "bank-changed",
          dropped: keep ? keep.plan.questions.slice(keep.index).filter(q => (!keep.plan.senseMode || typedQuestion(q)) && !fits(q)).map(q => q.id) : [q.id]});
        const {answers, known} = await scoreSoFar(store, keep, q, progress);
        const snapshot = {...known, completedAt: event.at, totalQuestions: known.totalQuestions + 1,
          correctCount: known.correctCount + Number(event.isCorrect)};
        await store.commit({event, snapshot, alias: context.aliasOf?.(event.wordId) ?? context.alias, upload: context.upload, schedule: policy});
        return {event, snapshot, answers, kept: await keepQuiz(store, keep)};
      });
    },
    // 「我其實答對了」: the miss just stored becomes a right answer for sense `claim`.
    // Asking again changes nothing, so that repeated taps leave one result.
    claimMeaning: (q, claim, {sessionId, resultId, aliasOf}) => locked(async store => {
      const old = await store.attempt(q.id);
      if (old?.skill !== "meaning" || old.unsure || old.sessionId !== sessionId) throw Error("找不到這一題的作答。");
      if (old.isCorrect) return old;
      const event = recordAnswer(q, old.userAnswer, {sessionId, mode: old.mode, hinted: old.hinted,
        now: Date.parse(old.at), elapsedMs: old.elapsedMs, claim});
      await store.revise({event, resultId, alias: aliasOf?.(event.wordId), schedule: policy});
      return event;
    }),
  };
}

const findMeta = (rows, kind, id = "current") =>
  rows.find(r => r.id[0] === "sense-v1" && r.id[2] === kind && r.id[3] === String(id))?.value;
const metaRow = (revision, kind, id, value) => ({id: ["sense-v1", revision ?? "", kind, String(id)], value});

export function senseReviewEngine(data, revision, policy = schedule) {
  let cached = null;
  const invalidate = () => { cached = null; };

  function checkRevision(tx) {
    if (tx.guard.revision !== revision) throw Error("其他分頁已還原備份。請重新開啟 App 以載入最新資料。");
  }

  const get = async (tx,kind,id) => tx.getMeta ? tx.getMeta(kind,id) : findMeta(await tx.metadata(),kind,id);
  async function loadEvidence(tx) {
    checkRevision(tx);
    const decisions = tx.decisionCount ? await tx.decisionCount() :
      (await tx.metadata()).filter(r=>r.id[2]==="decision").length;
    const key = JSON.stringify([decisions,tx.bindingPending,tx.guard.revision, tx.guard.epoch, tx.guard.sequence, await tx.edits?.(),
      tx.guard.bankToken, SENSE_MASTERY_CONFIG.version]);
    if (cached && cached.key === key) return cached;
    const evidence = await tx.read();
    const states = evidence.catalog ? replaySenses(evidence) : new Map();
    cached = {key, evidence, states};
    return cached;
  }

  // The bank can move on while an unfinished review holds back the migration. Null
  // when it has not. Otherwise tells which questions it still asks the same way.
  let changedBank = null;
  async function bankCheck(tx, head, kinds) {
    const {bankToken} = tx.guard;
    if (!head?.enabled || !head.bankToken || head.bankToken === bankToken || bankToken === "null") return null;
    const key = JSON.stringify([bankToken, head.generation, head.epoch]);
    if (changedBank?.key !== key || changedBank.kinds !== kinds)
      changedBank = {key, kinds, fits: senseQuestionCheck(JSON.parse(bankToken), await get(tx,"generation",head.generation), kinds)};
    return changedBank.fits;
  }
  // Lets the commit accept the older catalog for a question that passed the check.
  const commitGuard = (tx, head, fits) => fits ? {...tx.guard, previousBankToken: head.bankToken} : tx.guard;

  function makeContext(bank, evidence, states, now, extra = {}) {
    return {
      bank,
      catalog: evidence.catalog,
      states,
      now,
      events: evidence.events,
      source: extra.source,
      synonyms: extra.synonyms,
      ...(extra.approvedPairs !== undefined ? {approvedPairs: extra.approvedPairs} : {}),
      ...(extra.strict !== undefined ? {strict: extra.strict} : {}),
    };
  }

  async function choose(tx, bank, evidence, states, options) {
    const {bankToken} = tx.guard, {targets} = options;
    // The page can be older than the stored bank.
    if (bankToken !== "null" && bankToken !== JSON.stringify(bank)) bank = JSON.parse(bankToken);
    if (targets) options = {...options, senseIds: targets.map(t => t.senseId).filter(Boolean)};
    const ctx = makeContext(bank, evidence, states, options.now ?? Date.now(), options);
    const {probe, build: make} = createSenseFactory(ctx);
    // The replaced review may have held back the migration, so the catalog can be older.
    const fits = await bankCheck(tx, await get(tx,"head"), options.kinds);
    const build = (...args) => { const q = make(...args); return q && fits && !fits(q) ? null : q; };
    const pick = limit => selectSenses(analyzeSenses(evidence, ctx, probe, summarizeWord), {...options, limit});
    if (!targets) return {build, picks: pick(options.limit)};
    // Built here, so that one that cannot be asked neither takes a place nor goes unexplained.
    const built = new Map();
    if (options.senseIds.length) for (const p of pick(options.senseIds.length)) {
      const q = build(p.sense.senseId, p.skill, options.random ?? Math.random);
      if (q) built.set(p.sense.senseId, {...p, q});
    }
    const picks = [...built.values()].slice(0, options.limit), chosen = new Set(picks.map(p => p.sense.senseId));
    const words = new Map(bank.words.map(w => [w.id, w])), leftOut = [], covered = [];
    const active = new Set(evidence.catalog.map.entries.filter(e => e.state === "active").map(e => e.senseId));
    targets.forEach((t, index) => {
      const {wordId, senseId} = t;
      if (built.has(senseId)) covered.push(index);
      if (chosen.has(senseId)) return;
      leftOut.push({index, reason: built.has(senseId) ? "limit" : targetChange(words.get(wordId), t) ??
        (senseId && (!active.has(senseId) || fits && probe(senseId, "zh-en")) ? "changed" : "options")});
    });
    return {picks, leftOut, covered, build: senseId => built.get(senseId)?.q ?? null};
  }

  return {
    // Which of the missed answers `start` can ask about. Writes nothing.
    askable: (bank, options) => data.withSense(null, async tx => {
      const {evidence, states} = await loadEvidence(tx);
      if (!evidence.catalog) return {covered: [], leftOut: options.targets.map((_, index) => ({index, reason: "options"}))};
      const {covered, leftOut} = await choose(tx, bank, evidence, states, options);
      return {covered, leftOut};
    }),

    // Dispatch resume, abandon and finish to the owning engine by version.
    activeSession: () => data.withSense(null,async tx=>{
      checkRevision(tx);
      const legacy = await tx.load();
      if (legacy?.status==="active") return legacy;
      const session = await get(tx,"session");
      return session?.status==="active" ? session : null;
    }),

    query: (bank, now = Date.now(), options = {}) => data.withSense(null, async tx => {
      const {evidence, states} = await loadEvidence(tx);
      if (!evidence.catalog) return {items: [], cards: [], legacy: legacyMistakes(evidence), now};
      const ctx = makeContext(bank, evidence, states, now, options);
      const {probe} = createSenseFactory(ctx);
      return analyzeSenses(evidence, ctx, probe, summarizeWord);
    }),

    snapshot: () => data.withSense(null, async tx => {
      const {evidence, states} = await loadEvidence(tx);
      return {catalog: evidence.catalog, states, legacy: legacyMistakes(evidence), guard: tx.guard};
    }),

    plan: (bank, scope = {}) => data.withSense(null, async tx => {
      const {evidence, states} = await loadEvidence(tx);
      if (!evidence.catalog) return {questions: [], insights: {}, mix: emptyMix(), skipped: [],
        beforeStates: states, status: "empty", disambiguationMode:disambiguationMode(scope)};
      const ctx = makeContext(bank, evidence, states, scope.now ?? Date.now(), scope);
      return {...planAdaptive(ctx, scope), beforeStates: states};
    }),

    // Result screen only. This replays history twice, so never call it per answer. The levels
    // before are worked out again without the answers of the round: those kept with an
    // unfinished round can come from a version with other rules.
    adaptiveSummary: answers => data.withSense(null, async tx => {
      const {evidence, states} = await loadEvidence(tx);
      if (!evidence.catalog) return adaptiveSummary(states, states, answers);
      const own = new Set((answers ?? []).map(e => e.id));
      const before = replaySenses({...evidence, events: evidence.events.filter(e => !own.has(e.id))});
      // A typed answer names no sense. It counts for the one it was matched to.
      const bound = new Map(evidence.bindings.map(b => [b.eventId, b.senseId]));
      return adaptiveSummary(before, states, answers?.map(e => e.evidence ? e : {...e, senseId: bound.get(e.id)}));
    }),

    start: (bank, options = {}) => data.withSense(null, async tx => {
      checkRevision(tx);
      const legacy = options.mode === "study" ? null : await tx.load();
      if (options.mode !== "study") refuseUnfinished([legacy, await get(tx,"session")], options.replacing);
      const {evidence, states} = await loadEvidence(tx);
      if (!evidence.catalog) return {status: "empty", skipped: []};
      const {picks, build, leftOut} = await choose(tx, bank, evidence, states, options);
      const mode = options.mode ?? "smart";
      if (mode === "study") {
        return {
          status: picks.length ? "study" : "empty",
          words: picks.map(p => p.word),
          senseIds: picks.map(p => p.sense.senseId),
          skipped: [],
        };
      }
      if (!picks.length) return {status: "empty", skipped: [], leftOut};
      const random = options.random ?? Math.random;
      let plan;
      if (mode === "daily") {
        plan = buildDaily(picks, build, random);
      } else {
        const questions = [], skipped = [];
        for (const pick of picks) {
          const q = build(pick.sense.senseId, pick.skill, random);
          if (q) questions.push(q);
          else skipped.push({wordId: pick.word.id, senseId: pick.sense.senseId, reason: "unavailable"});
        }
        plan = {questions, skipped, status: questions.length ? "active" : "empty"};
      }
      if (!plan.questions.length) return {status: "empty", skipped: plan.skipped};
      const retries = options.retries ?? 2;
      const session = startSenseSession(plan, mode, retries, tx.guard, evidence.catalog.map.generation);
      // Save references, not a trusted eligibility flag. Recheck each wrong event
      // by primary key on submit; older sessions and legacy bindings use replay.
      const wanted = new Set(session.questions.map(q=>q.senseId));
      session.wrongIds = {};
      for (const event of evidence.events) {
        const id = event.evidence?.senseId;
        if (wanted.has(id) && event.isCorrect===false) session.wrongIds[id]=event.id;
      }
      await tx.put([metaRow(tx.guard.revision, "session", "current", session)], legacy?.status === "active");
      return leftOut ? {...session, leftOut} : session;
    }),

    // Questions the bank has changed since are left out. Nothing is written here.
    resume: ({kinds} = {}) => data.withSense(null, async tx => {
      checkRevision(tx);
      let session = await get(tx, "session");
      if (!session) return null;
      if (session.status === "completed") return session;
      const head = await get(tx, "head");
      const catalog = head?.enabled ? await get(tx, "generation", head.generation) : null;
      if (!catalog || session.version !== 2 || session.generation !== head.generation) {
        return {id: session.id ?? "unknown", status: "incompatible"};
      }
      try {
        currentSense(session, session.questions?.[session.index]?.id);
      } catch {
        return {id: session.id ?? "unknown", status: "incompatible"};
      }
      const activeIds = new Set(catalog.map.entries.filter(e => e.state === "active").map(e => e.senseId));
      if (session.questions.slice(session.index).some(q => !activeIds.has(q.senseId))) {
        return {id: session.id, status: "incompatible"};
      }
      const fits = await bankCheck(tx, head, kinds);
      if (fits) ({session} = dropChanged(session, fits));
      return session.status === "active" ? session : {id: session.id, status: "incompatible", bankChanged: true};
    }),

    // Without a new answer in the returned session, the question was left out
    // because the bank has changed it. Null when nothing at all is left.
    submit: (token, response, options = {}) => data.withSense(null, async tx => {
      checkRevision(tx);
      const head = await get(tx, "head");
      let session = await get(tx, "session");
      if (!head?.enabled || !session || session.generation !== head.generation) {
        throw Error("請先結束舊版詞義複習。");
      }
      const fits = session.status === "active" ? await bankCheck(tx, head, options.kinds) : null;
      if (fits) {
        const rest = dropChanged(session, fits);
        if (rest.dropped.some(q => q.id === token)) {
          const left = rest.session.questions.length ? rest.session : null;
          await tx.put([metaRow(tx.guard.revision, "session", "current", left)]);
          invalidate();
          return left;
        }
        session = rest.session;
      }
      const q = currentSense(session, token);
      const wrongId = session.wrongIds?.[q.senseId];
      if (wrongId && tx.attempt) {
        const wrong = await tx.attempt(wrongId);
        if (wrong?.wordId!==q.wordId || wrong.evidence?.senseId!==q.senseId || wrong.isCorrect!==false)
          throw Error("此詞義沒有答錯紀錄。");
      } else if (!(await loadEvidence(tx)).states.get(q.senseId)?.everWrong) {
        throw Error("此詞義沒有答錯紀錄。");
      }
      const event = recordAnswer(q, response, {
        sessionId: session.id,
        mode: session.mode,
        hinted: options.hinted,
        now: options.now,
        elapsedMs: options.elapsedMs,
      });
      const next = nextSenseSession(session, event);
      const prior = await get(tx, "schedule", senseSkillKey(q.senseId, q.skill)) ?? null;
      await tx.commit({
        event,
        // Reviews are not uploaded, but spelling is kept for a later upload.
        alias: options.alias,
        upload: Boolean(options.keepSpelling) && event.skill === "spelling",
        schedule: policy,
        sense: {guard: commitGuard(tx, head, fits), session: next, prior},
      });
      invalidate();
      return next;
    }),

    quiz: (q, response, context, progress) => {
      const event = recordAnswer(q, response, context);
      return data.withSense(null, async tx => {
        checkRevision(tx);
        const head = await get(tx, "head"), fits = await bankCheck(tx, head, context.kinds);
        await checkPlace(tx, context.keep);
        if (fits && !fits(q)) throw Object.assign(Error(BANK_CHANGED), {code: "bank-changed"});
        const prior = await get(tx, "schedule", senseSkillKey(q.senseId, q.skill)) ?? null;
        // Only a typed answer can be corrected, so other rounds need not read theirs again.
        const typed = context.keep?.plan.questions.some(typedQuestion);
        const {answers, known} = typed ? await scoreSoFar(tx, context.keep, q, progress) : {known: progress};
        const snapshot = {
          ...known,
          completedAt: event.at,
          totalQuestions: known.totalQuestions + 1,
          correctCount: known.correctCount + Number(event.isCorrect),
        };
        await tx.commit({
          event,
          snapshot,
          alias: context.alias,
          upload: Boolean(context.upload) && event.skill !== "context-sense",
          schedule: policy,
          sense: {guard: commitGuard(tx, head, fits), prior},
        });
        invalidate();
        return {event, snapshot, answers, kept: await keepQuiz(tx, context.keep)};
      });
    },

    confirm: (senseId, familiar) => data.withSense(null, async tx => {
      checkRevision(tx);
      if (typeof familiar !== "boolean" || typeof senseId !== "string" || !senseId.trim()) {
        throw Error("無效的詞義確認參數。");
      }
      const rows = tx.decisions ? await tx.decisions() : await tx.metadata();
      const head = await get(tx,"head");
      const catalog = head?.enabled ? await get(tx,"generation",head.generation) : null;
      if (!catalog || !catalog.map.entries.some(e => e.senseId === senseId)) {
        throw Error("找不到指定的詞義紀錄。");
      }
      const order = rows
        .filter(r => r.id[0] === "sense-v1" && r.id[2] === "decision")
        .reduce((max, r) => Math.max(max, r.value?.order ?? 0), 0) + 1;
      const id = randomId();
      await tx.put([metaRow(tx.guard.revision, "decision", id, {
        id, senseId, sequence: tx.guard.sequence, order, familiar,
      })]);
      invalidate();
    }),

    abandon: id => data.withSense(null, async tx => {
      checkRevision(tx);
      const session = await get(tx,"session");
      if (!session || session.status !== "active") return null;
      if (id && (session.id ?? "unknown") !== id) throw Error("工作階段已變更，請重新確認。");
      await tx.put([metaRow(tx.guard.revision, "session", "current", null)]);
      invalidate();
      return session;
    }),

    finish: id => data.withSense(null, async tx => {
      checkRevision(tx);
      const session = await get(tx,"session");
      if (!session || session.id !== id || session.status !== "completed") {
        throw Error("工作階段未完成或已變更。");
      }
      const {evidence} = await loadEvidence(tx);
      if (!evidence.catalog) throw Error("詞義資料未啟用。");
      const lastId = session.answers.at(-1)?.id;
      const end = lastId ? evidence.events.findLastIndex(e => e.id === lastId) : -1;
      const sliced = end >= 0 ? evidence.events.slice(0, end + 1) : evidence.events;
      const statesAtEnd = replaySenses({...evidence, events: sliced});
      return senseSummary(session, statesAtEnd);
    }),
  };
}
