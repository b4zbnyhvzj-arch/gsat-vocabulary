import {senseSkillKey} from "./learning-record.js";
import {DAY, schoolDay} from "./mastery.js";
import {schedule} from "./review-scheduler.js";
import {confusions} from "./confusion.js";

const REVIEW = Object.freeze({
  limit: 20,
  cooldown: 600000,
  confusionDays: 30,
  shares: Object.freeze({strengthen: 0.60, consolidating: 0.30, mastered: 0.10}),
});
const MODES = ["smart", "weak", "custom", "daily", "study", "drill"];
const SKILLS = ["zh-en", "en-zh", "spelling", "context-sense"];
const DAILY_SKILLS = ["zh-en", "en-zh"];
const CATEGORIES = Object.keys(REVIEW.shares);

// Keep replay hints off the public Report/Item shapes so manual Reports still work.
const reportMeta = new WeakMap();

function categoryOf(level) {
  if (level === 3) return "mastered";
  if (level === 2) return "consolidating";
  if (level === 0 || level === 1) return "strengthen";
  return null;
}

function summarizeWrong(items) {
  if (!items.length) return {level: null, mastered: 0, total: 0, category: null};
  let level = 3;
  let mastered = 0;
  for (const item of items) {
    const m = item.state?.mastery ?? 0;
    if (m < level) level = m;
    if (m === 3) mastered++;
  }
  return {level, mastered, total: items.length, category: categoryOf(level)};
}

function sortEvents(events) {
  return [...(events ?? [])].sort((a, b) =>
    (a?.order ?? 0) - (b?.order ?? 0) ||
    (Date.parse(a?.at) || 0) - (Date.parse(b?.at) || 0) ||
    String(a?.id ?? "").localeCompare(String(b?.id ?? "")));
}

function latestDecisions(decisions) {
  const sorted = [...(decisions ?? [])].sort((a, b) =>
    (a.sequence ?? 0) - (b.sequence ?? 0) || (a.order ?? 0) - (b.order ?? 0));
  const map = new Map();
  for (const d of sorted) {
    if (d && typeof d.senseId === "string" && typeof d.familiar === "boolean") {
      map.set(d.senseId, d);
    }
  }
  return map;
}

function replayHistory(input, senseWordId, now) {
  const bindingMap = new Map();
  for (const b of input?.bindings ?? []) {
    if (b?.eventId && b?.senseId) bindingMap.set(b.eventId, b.senseId);
  }
  const schedulesByKey = new Map();
  const senseSkills = new Map();
  const dailyPairs = new Map();
  const dailyDone = new Map();
  const lastEvent = new Map();
  const lastWrongOrder = new Map();
  const sessions = new Map();
  const seenEvents = new Set();
  let lastReview = null;

  for (const e of sortEvents(input?.events)) {
    if (!e?.id || seenEvents.has(e.id)) continue;
    seenEvents.add(e.id);
    const bound = bindingMap.get(e.id) ??
      (e.evidence?.senseId && senseWordId.get(e.evidence.senseId) === e.wordId ? e.evidence.senseId : null);
    if (!bound) continue;
    const at = Date.parse(e.at);
    lastEvent.set(bound, e);
    if (e.isCorrect === false) {
      const ord = e.order ?? 0;
      lastWrongOrder.set(bound, Math.max(lastWrongOrder.get(bound) ?? -Infinity, ord));
    }
    if (e.version !== 2) continue;
    if (e.sessionId && !sessions.has(e.sessionId)) sessions.set(e.sessionId, sessions.size);
    if (MODES.includes(e.mode)) lastReview = e;
    if (SKILLS.includes(e.skill) && Number.isFinite(at)) {
      const key = senseSkillKey(bound, e.skill);
      const nextSchedule = e.schedule ?? schedule(schedulesByKey.get(key), e);
      schedulesByKey.set(key, nextSchedule);
      if (!senseSkills.has(bound)) senseSkills.set(bound, new Set());
      senseSkills.get(bound).add(e.skill);
    }
    // Same session + same sense must submit both zh-en and en-zh; completion day is
    // the local Taipei schoolDay of the second direction submitted.
    if (e.mode === "daily" && e.sessionId && DAILY_SKILLS.includes(e.skill) && Number.isFinite(at)) {
      const pairKey = JSON.stringify([e.sessionId, bound]);
      const pair = dailyPairs.get(pairKey) ?? {zhEnAt: null, enZhAt: null};
      if (e.skill === "zh-en") pair.zhEnAt = at;
      else pair.enZhAt = at;
      dailyPairs.set(pairKey, pair);
      if (pair.zhEnAt !== null && pair.enZhAt !== null) {
        const doneDay = schoolDay(Math.max(pair.zhEnAt, pair.enZhAt));
        dailyDone.set(bound, Math.max(dailyDone.get(bound) ?? -Infinity, doneDay));
      }
    }
  }

  const recentConfusions = new Map();
  confusions(input?.events ?? [], (wordId, at) => {
    if (!Number.isFinite(at)) return;
    if (!recentConfusions.has(wordId)) recentConfusions.set(wordId, []);
    const list = recentConfusions.get(wordId);
    list.push(at);
    if (list.length > 4) list.shift();
  });
  const confusionCount = new Map();
  for (const [wordId, times] of recentConfusions) {
    confusionCount.set(wordId, times.filter(t => now - t <= REVIEW.confusionDays * DAY).length);
  }

  const sessionsSince = new Map();
  for (const [senseId, e] of lastEvent) {
    const idx = e.sessionId ? sessions.get(e.sessionId) : null;
    if (idx != null) sessionsSince.set(senseId, sessions.size - 1 - idx);
  }

  const cooldownSessionId = lastReview && Math.abs(now - Date.parse(lastReview.at)) < REVIEW.cooldown
    ? lastReview.sessionId : null;

  return {
    schedulesByKey, senseSkills, dailyDone, lastEvent, lastWrongOrder,
    confusionCount, sessionsSince, cooldownSessionId,
  };
}

export function legacyMistakes(input) {
  const wrong = new Map((input?.events ?? []).filter(e=>e.isCorrect===false).map(e=>[e.id,e.wordId]));
  return (input?.legacy ?? [])
    .filter(b=>b.missCount>0 || b.eventIds?.some(id=>wrong.get(id)===b.wordId))
    .map(b=>({...b,eventIds:[...(b.eventIds ?? [])]}));
}

export function analyzeSenses(input, ctx, probe, summarize) {
  const catalog = input?.catalog ?? ctx?.catalog;
  const bank = ctx?.bank;
  const states = ctx?.states ?? new Map();
  const now = ctx?.now ?? Date.now();
  const today = schoolDay(now);

  const bankWords = new Map((bank?.words ?? []).map(w => [w.id, w]));
  const textbooks = new Map((bank?.units ?? []).map(u => [u.id, u.textbook ?? null]));
  const entryStates = new Map((catalog?.map?.entries ?? []).map(e => [e.senseId, e.state]));
  const senseWordId = new Map();
  for (const cw of catalog?.words ?? []) {
    for (const s of cw.senses ?? []) senseWordId.set(s.senseId, cw.wordId);
  }

  const history = replayHistory(input, senseWordId, now);
  const decisions = latestDecisions(input?.decisions);

  const items = [];
  const cards = [];

  for (const catalogWord of catalog?.words ?? []) {
    const bankWord = bankWords.get(catalogWord.wordId);
    if (!bankWord) continue;
    const cardItems = [];

    for (const sense of catalogWord.senses ?? []) {
      if (entryStates.size && entryStates.get(sense.senseId) !== "active") continue;
      const rawState = states.get(sense.senseId);
      // Strict gate: never admit untested, Lv0 never-wrong, or confused distractors.
      if (!rawState || rawState.everWrong !== true) continue;

      let state = rawState;
      const decision = decisions.get(sense.senseId);
      if (decision) {
        const wrongOrd = history.lastWrongOrder.get(sense.senseId) ?? -Infinity;
        const familiar = wrongOrd > decision.sequence ? false : decision.familiar;
        if (state.familiar !== familiar) state = {...state, familiar};
      }

      const schedules = {};
      for (const skill of history.senseSkills.get(sense.senseId) ?? []) {
        const sched = history.schedulesByKey.get(senseSkillKey(sense.senseId, skill));
        if (sched) schedules[skill] = sched;
      }

      const available = typeof probe === "function"
        ? SKILLS.filter(skill => Boolean(probe(sense.senseId, skill)))
        : [];

      const item = {
        word: bankWord,
        sense,
        state,
        dailyCompleted: history.dailyDone.get(sense.senseId) === today,
        schedules,
        available,
      };
      items.push(item);
      cardItems.push(item);
    }

    if (cardItems.length) {
      const wrongWord = {...catalogWord, senses: cardItems.map(it => it.sense)};
      const cardStates = new Map(cardItems.map(it => [it.sense.senseId, it.state]));
      const summary = typeof summarize === "function"
        ? summarize(wrongWord, cardStates)
        : summarizeWrong(cardItems);
      cards.push({wordId: catalogWord.wordId, items: cardItems, summary});
    }
  }

  const legacy = legacyMistakes(input);
  const report = {items, cards, legacy, now};
  reportMeta.set(report, {
    textbooks,
    lastEvent: history.lastEvent,
    confusionCount: history.confusionCount,
    sessionsSince: history.sessionsSince,
    cooldownSessionId: history.cooldownSessionId,
  });
  return report;
}

function validateOptions(options) {
  const {
    mode = "smart",
    skill = "auto",
    fallback = "zh-en",
    unitId,
    unitIds,
    wordIds,
    senseIds,
    textbook,
    category,
    level,
    minErrors = 0,
    excludeFamiliar,
    limit,
  } = options;

  if (!MODES.includes(mode) ||
      (skill !== "auto" && !SKILLS.includes(skill)) ||
      !SKILLS.includes(fallback) ||
      (category != null && !CATEGORIES.includes(category)) ||
      (level != null && ![0, 1, 2, 3].includes(level)) ||
      (unitIds != null && !Array.isArray(unitIds)) ||
      (wordIds != null && !Array.isArray(wordIds)) ||
      (senseIds != null && !Array.isArray(senseIds)) ||
      (excludeFamiliar != null && typeof excludeFamiliar !== "boolean") ||
      !Number.isInteger(minErrors) || minErrors < 0) {
    throw Error("請檢查複習條件。");
  }
  if (mode === "drill" && !wordIds?.length && !senseIds?.length) {
    throw Error("請指定本次答錯的單字或詞義。");
  }
  if (mode !== "daily" && limit != null && (!Number.isInteger(limit) || limit < 1)) {
    throw Error("請檢查複習條件，題數應為正整數。");
  }
  return {
    mode, skill, fallback, unitId, unitIds, wordIds, senseIds, textbook,
    category, level, minErrors,
    skipFamiliar: excludeFamiliar ?? (mode === "weak"),
    limit: mode === "daily" ? Infinity : (limit ?? REVIEW.limit),
  };
}

function scoreCandidate(item, skill, report, meta, rotate) {
  const state = item.state;
  const skStats = state.bySkill?.[skill] ?? {correct: 0, wrong: 0, hinted: 0};
  const skTotal = (skStats.correct ?? 0) + (skStats.wrong ?? 0);
  const sched = item.schedules?.[skill];
  const lastMs = sched?.at ?? (state.lastAt ? Date.parse(state.lastAt) : NaN);
  const days = Number.isFinite(lastMs) ? Math.max(0, report.now - lastMs) / DAY : 0;
  const interval = Math.max(1, sched?.stability ?? 1);
  const lastEvt = meta?.lastEvent?.get(item.sense.senseId) ?? null;
  const lastEvtMs = lastEvt ? Date.parse(lastEvt.at) : (state.lastAt ? Date.parse(state.lastAt) : NaN);
  const recent = Number.isFinite(lastEvtMs) && Math.abs(report.now - lastEvtMs) < REVIEW.cooldown;
  const inCooldownSession = recent && meta?.cooldownSessionId && lastEvt?.sessionId === meta.cooldownSessionId;

  const level = 3 - (state.mastery ?? 0);
  const errorRate = 5 * (1 + (skStats.wrong ?? 0)) / (2 + skTotal);
  const errors = Math.min(2, (state.wrongCount ?? 0) * 0.4);
  const unresolved = state.unresolvedMistake ? 1.5 : 0;
  const evidence = skTotal === 0 ? 0.5 : 0;
  const spacing = Math.min(4, Math.log2(1 + days / interval));
  const confusion = Math.min(2, (meta?.confusionCount?.get(item.word.id) ?? 0) * 0.6);
  const rotation = Math.log2(1 + (meta?.sessionsSince?.get(item.sense.senseId) ?? 0));
  const cooldown = inCooldownSession ? -12 : recent ? -3 : 0;
  const direction = rotate && lastEvt?.skill === skill ? (skStats.correct > 1 ? -5 : -1) : 0;
  const lapse = lastEvt?.isCorrect === false ? 1 : 0;

  return level + errorRate + errors + unresolved + evidence + spacing + confusion + rotation + cooldown + direction + lapse;
}

function quotas(size) {
  const raw = CATEGORIES.map(key => size * REVIEW.shares[key]);
  const slots = raw.map(Math.floor);
  const order = CATEGORIES.map((_, i) => i).sort((a, b) => (raw[b] - slots[b]) - (raw[a] - slots[a]));
  const spare = size - slots.reduce((sum, n) => sum + n, 0);
  for (const i of order.slice(0, spare)) slots[i]++;
  return Object.fromEntries(CATEGORIES.map((key, i) => [key, slots[i]]));
}

function dailyEligibleSkills(item, today) {
  if (item.dailyCompleted) return [];
  const available = item.available ?? [];
  if (!DAILY_SKILLS.every(sk => available.includes(sk))) return [];
  const scheduled = DAILY_SKILLS.filter(sk => item.schedules?.[sk]);
  // If any daily direction is already scheduled, only due scheduled directions qualify;
  // an unscheduled reverse direction must not pull a future sense into today.
  return scheduled.length
    ? scheduled.filter(sk => schoolDay(item.schedules[sk].due) <= today)
    : DAILY_SKILLS;
}

export function selectSenses(report, options = {}) {
  const cfg = validateOptions(options);
  const meta = reportMeta.get(report);
  const today = schoolDay(report?.now ?? Date.now());
  const units = cfg.unitIds?.length ? new Set(cfg.unitIds) : null;
  const words = cfg.wordIds ? new Set(cfg.wordIds) : null;
  const senses = cfg.senseIds ? new Set(cfg.senseIds) : null;

  const ranked = [];
  for (const item of report?.items ?? []) {
    // Defense in depth: every review mode requires everWrong === true.
    if (item?.state?.everWrong !== true) continue;

    const {word, sense, state} = item;
    const itemCategory = categoryOf(state.mastery ?? 0);
    const itemTextbook = meta?.textbooks?.get(word.unitId) ?? word.textbook ?? null;

    if (cfg.unitId && cfg.unitId !== word.unitId) continue;
    if (units && !units.has(word.unitId)) continue;
    if (words && !words.has(word.id)) continue;
    if (senses && !senses.has(sense.senseId)) continue;
    if (cfg.textbook && cfg.textbook !== itemTextbook) continue;
    if (cfg.category && cfg.category !== itemCategory) continue;
    if (cfg.level != null && cfg.level !== state.mastery) continue;
    if ((state.wrongCount ?? 0) < cfg.minErrors) continue;
    if (cfg.skipFamiliar && state.familiar === true) continue;
    if (cfg.mode === "weak" && state.mastery === 3) continue;

    let candidates;
    if (cfg.mode === "daily") {
      candidates = dailyEligibleSkills(item, today);
      if (cfg.skill !== "auto") candidates = candidates.filter(sk => sk === cfg.skill);
    } else if (cfg.mode === "study") {
      if (cfg.skill !== "auto") candidates = [cfg.skill];
      else candidates = item.available?.length ? [...item.available] : [cfg.fallback];
    } else {
      const avail = item.available ?? [];
      if (cfg.skill !== "auto") {
        candidates = avail.includes(cfg.skill) ? [cfg.skill] : [];
      } else {
        candidates = avail.filter(sk => sk !== "spelling" || cfg.fallback === "spelling");
      }
    }
    if (!candidates.length) continue;

    let bestSkill = null;
    let bestScore = -Infinity;
    const rotate = candidates.length > 1;
    for (const sk of candidates) {
      const score = scoreCandidate(item, sk, report, meta, rotate);
      if (bestSkill === null || score > bestScore ||
          (score === bestScore && sk === cfg.fallback && bestSkill !== cfg.fallback)) {
        bestSkill = sk;
        bestScore = score;
      }
    }

    const lastAt = state.lastAt ? Date.parse(state.lastAt) : 0;
    ranked.push({
      pick: {word, sense, skill: bestSkill, score: bestScore},
      category: itemCategory,
      lastAt: Number.isFinite(lastAt) ? lastAt : 0,
    });
  }

  ranked.sort((a, b) =>
    b.pick.score - a.pick.score ||
    a.lastAt - b.lastAt ||
    a.pick.word.id.localeCompare(b.pick.word.id) ||
    a.pick.sense.senseId.localeCompare(b.pick.sense.senseId));

  if (cfg.mode === "daily") {
    return CATEGORIES.flatMap(key => ranked.filter(r => r.category === key).map(r => r.pick));
  }

  if (cfg.mode !== "smart" || cfg.category || cfg.level != null) {
    return ranked.slice(0, cfg.limit).map(r => r.pick);
  }

  const slots = quotas(cfg.limit);
  const buckets = Object.fromEntries(CATEGORIES.map(key => [key, ranked.filter(r => r.category === key)]));
  // Fill shortages with weaker mistakes first; never expand the Lv3 quota.
  const spare = cfg.limit - CATEGORIES.reduce((sum, key) => sum + Math.min(slots[key], buckets[key].length), 0);
  const weak = buckets.strengthen.slice(0, slots.strengthen + spare);
  const extra = spare - Math.max(0, weak.length - slots.strengthen);
  return weak
    .concat(buckets.consolidating.slice(0, slots.consolidating + extra), buckets.mastered.slice(0, slots.mastered))
    .map(r => r.pick);
}

export function recommendSenses(report) {
  return selectSenses(report, {mode: "daily"});
}

export function buildDaily(picks, build, random = Math.random) {
  if (typeof build !== "function") throw Error("缺少題目建構函式。");
  const firstPass = [];
  const secondPass = [];
  const skipped = [];
  const seen = new Set();

  for (const pick of picks ?? []) {
    const senseId = pick?.sense?.senseId;
    const wordId = pick?.word?.id ?? pick?.sense?.wordId;
    if (!senseId || seen.has(senseId)) continue;
    seen.add(senseId);

    const zhEn = build(senseId, "zh-en", random);
    if (!zhEn || zhEn.skill !== "zh-en" || zhEn.senseId !== senseId) {
      skipped.push({wordId, senseId, reason: "daily-zh-en-unavailable"});
      continue;
    }
    const enZh = build(senseId, "en-zh", random);
    if (!enZh || enZh.skill !== "en-zh" || enZh.senseId !== senseId) {
      skipped.push({wordId, senseId, reason: "daily-en-zh-unavailable"});
      continue;
    }
    firstPass.push(zhEn);
    secondPass.push(enZh);
  }

  const questions = [...firstPass, ...secondPass];
  return {
    questions,
    skipped,
    status: questions.length ? "active" : "empty",
  };
}
