import test from "node:test";
import assert from "node:assert/strict";
import {makeFixture, makeRealFixture} from "./sense-fixtures.mjs";
import {createSenseFactory} from "../adaptive-quiz.js";
import {analyzeSenses, selectSenses, recommendSenses, buildDaily} from "../sense-review.js";
import {
  buildSession, current, nextSession, summary,
  startSenseSession, currentSense, nextSenseSession, senseSummary,
} from "../review-session.js";
import {recordAnswer, randomId} from "../learning-record.js";
import {reconcileCatalog} from "../sense-model.js";
import {schedule} from "../review-scheduler.js";
import {DAY} from "../mastery.js";

const BASE_NOW = Date.parse("2026-12-26T05:00:00Z");

function makeState(senseId, overrides = {}) {
  const bySkill = Object.fromEntries(
    ["zh-en", "en-zh", "spelling", "context-sense", "cloze"].map(skill => [skill, {correct: 0, wrong: 0, hinted: 0}])
  );
  return {
    senseId,
    mastery: 0,
    history: [],
    correctCount: 0,
    wrongCount: 0,
    correctStreak: 0,
    wrongStreak: 0,
    lastAt: null,
    hintIds: [],
    bySkill,
    everWrong: false,
    unresolvedMistake: false,
    familiar: false,
    stage: {hits: 0, days: [], contextHits: 0, misses: 0},
    ...overrides,
  };
}

function makeSummarize(word, states) {
  if (!word.senses.length) return {level: null, mastered: 0, total: 0, category: null};
  const levels = word.senses.map(s => states.get(s.senseId)?.mastery ?? 0);
  const level = Math.min(...levels);
  const mastered = levels.filter(l => l === 3).length;
  const category = level === 3 ? "mastered" : level === 2 ? "consolidating" : "strengthen";
  return {level, mastered, total: word.senses.length, category};
}

function makeQuestion(sense, word, skill, generation = 1, distractors = []) {
  const id = randomId();
  const isSpelling = skill === "spelling";
  const opts = isSpelling ? [] : [
    {wordId: word.id, senseId: sense.senseId, text: skill === "zh-en" ? word.english : sense.meaningZh, isCorrect: true},
    ...distractors.slice(0, 3).map((d, i) => ({
      wordId: d.wordId ?? `d_${i}`,
      senseId: d.senseId ?? null,
      text: skill === "zh-en" ? (d.english ?? `dist_${i}`) : (d.meaningZh ?? `干擾_${i}`),
      isCorrect: false,
    })),
  ];
  return Object.freeze({
    id,
    rootId: id,
    wordId: word.id,
    senseId: sense.senseId,
    unitId: word.unitId,
    english: word.english,
    partOfSpeech: sense.pos,
    meaning: sense.meaningZh,
    skill,
    prompt: skill === "zh-en" ? sense.meaningZh : word.english,
    options: opts,
    exampleId: skill === "context-sense" ? "ex1" : null,
    range: skill === "context-sense" ? [0, word.english.length] : null,
    attempt: 0,
    generation,
    textbook: "B1",
    material: "fixture",
  });
}

function makeLargeBank(count = 30) {
  const units = [
    {id: "u1", name: "Unit 1", textbook: "B1"},
    {id: "u2", name: "Unit 2", textbook: "B2"},
  ];
  const words = Array.from({length: count}, (_, i) => ({
    id: `w${i}`,
    english: `word${i}`,
    unitId: i % 2 === 0 ? "u1" : "u2",
    partOfSpeech: "n.",
    chineseMeanings: [`釋義${i}`],
    source: {material: "test", page: null},
    verificationStatus: "unverified",
  }));
  const bank = {schemaVersion: 1, units, words, quizSettings: {wordSettings: {}, excludedPairs: []}};
  const source = {
    sourceKey: "large",
    complete: true,
    studyRows: new Map(),
    kinds: new Map(),
    aliases: new Map(words.map(w => [w.id, w.id])),
    content: {entries: {}},
    approved: [],
  };
  let seq = 0;
  const catalog = reconcileCatalog(bank, source, null, () => (++seq).toString(16).padStart(32, "0"));
  return {bank, catalog};
}

test("new Lv0 senses, untested senses, and confused distractors never enter mistake report or recommendations", () => {
  const {bank, input, ctx} = makeFixture();
  const [addressWord, appleWord, riverWord] = input.catalog.words;
  const [addrNoun, addrVerb, addrSpeech] = addressWord.senses;
  const [appleSense] = appleWord.senses;
  const [riverSense] = riverWord.senses;

  // Record a confusion event where user missed addrNoun and mistakenly clicked appleWord/appleSense.
  const confusionEvent = {
    ...recordAnswer(
      makeQuestion(addrNoun, bank.words[0], "zh-en", 1, [
        {wordId: appleWord.wordId, senseId: appleSense.senseId, english: "apple"},
        {wordId: "river", senseId: riverSense.senseId, english: "river"},
        {wordId: "bridge", senseId: null, english: "bridge"},
      ]),
      1, // picks apple (wrong!)
      {sessionId: "s_conf", mode: "基礎", now: BASE_NOW - 500}
    ),
    order: 3,
  };
  input.events.push(confusionEvent);
  input.bindings.push({eventId: confusionEvent.id, senseId: addrNoun.senseId, reason: "explicit"});

  // Ensure apple (confused distractor), addrVerb & addrSpeech (Lv0 never wrong), river (untested Lv0) all have everWrong: false.
  assert.equal(ctx.states.get(appleSense.senseId).everWrong, false);
  assert.equal(ctx.states.get(addrVerb.senseId).everWrong, false);
  assert.equal(ctx.states.get(addrSpeech.senseId).everWrong, false);
  assert.equal(ctx.states.get(riverSense.senseId).everWrong, false);
  assert.equal(ctx.states.get(addrNoun.senseId).everWrong, true);

  const probe = () => true;
  const report = analyzeSenses(input, ctx, probe, makeSummarize);

  // Only addrNoun is everWrong.
  assert.deepEqual(report.items.map(i => i.sense.senseId), [addrNoun.senseId]);
  assert.deepEqual(report.cards.map(c => c.wordId), ["address"]);
  assert.equal(report.cards[0].items.length, 1);

  // Legacy unresolvable mistake is preserved in report.legacy and never inflates sense items or recommendations.
  assert.equal(report.legacy.length, 1);
  assert.equal(report.legacy[0].wordId, "address");
  assert.deepEqual(report.legacy[0].eventIds, ["old"]);

  // Home recommendation and every review mode admit only addrNoun.
  assert.deepEqual(recommendSenses(report).map(p => p.sense.senseId), [addrNoun.senseId]);
  for (const mode of ["smart", "weak", "custom", "daily", "study"]) {
    const picks = selectSenses(report, {mode});
    assert.deepEqual(picks.map(p => p.sense.senseId), [addrNoun.senseId], `mode=${mode}`);
  }
  assert.deepEqual(
    selectSenses(report, {mode: "drill", wordIds: ["address", "apple", "river"]}).map(p => p.sense.senseId),
    [addrNoun.senseId]
  );
  // Requesting a non-mistake senseId explicitly returns empty.
  assert.deepEqual(selectSenses(report, {mode: "custom", senseIds: [appleSense.senseId, addrVerb.senseId]}), []);

  // Defense in depth: even a hand-crafted report containing everWrong:false is gated out.
  const forged = {
    ...report,
    items: [
      ...report.items,
      {
        word: bank.words[1],
        sense: appleSense,
        state: ctx.states.get(appleSense.senseId),
        dailyCompleted: false,
        schedules: {},
        available: ["zh-en", "en-zh"],
      },
    ],
  };
  assert.deepEqual(recommendSenses(forged).map(p => p.sense.senseId), [addrNoun.senseId]);
  assert.deepEqual(selectSenses(forged, {mode: "smart"}).map(p => p.sense.senseId), [addrNoun.senseId]);
});

test("multi-sense card aggregation, single-sense review, familiar/Lv3 history, decisions and empty state", () => {
  const {bank, input, ctx} = makeFixture();
  const [addressWord, appleWord] = input.catalog.words;
  const [addrNoun, addrVerb, addrSpeech] = addressWord.senses;
  const [appleSense] = appleWord.senses;

  // addrNoun: everWrong Lv1, familiar via decision at sequence 2 (no later wrong).
  // addrVerb: everWrong Lv2, not familiar, unresolvedMistake false.
  // addrSpeech: never wrong Lv0 (must stay out of card!).
  // appleSense: everWrong Lv3 (mastered historical mistake, stays in history!).
  ctx.states.set(addrNoun.senseId, makeState(addrNoun.senseId, {
    mastery: 1, wrongCount: 3, correctCount: 1, everWrong: true, unresolvedMistake: true, familiar: false,
    lastAt: new Date(BASE_NOW - 2 * DAY).toISOString(),
  }));
  ctx.states.set(addrVerb.senseId, makeState(addrVerb.senseId, {
    mastery: 2, wrongCount: 1, correctCount: 4, everWrong: true, unresolvedMistake: false, familiar: false,
    lastAt: new Date(BASE_NOW - DAY).toISOString(),
  }));
  ctx.states.set(addrSpeech.senseId, makeState(addrSpeech.senseId, {
    mastery: 0, wrongCount: 0, correctCount: 0, everWrong: false,
  }));
  ctx.states.set(appleSense.senseId, makeState(appleSense.senseId, {
    mastery: 3, wrongCount: 2, correctCount: 10, everWrong: true, unresolvedMistake: false, familiar: false,
    lastAt: new Date(BASE_NOW - 3 * DAY).toISOString(),
  }));

  // Apply confirmation decision ONLY to addrNoun; addrVerb remains unconfirmed.
  input.decisions = [
    {id: "d1", senseId: addrNoun.senseId, sequence: 2, order: 1, familiar: false},
    {id: "d2", senseId: addrNoun.senseId, sequence: 2, order: 2, familiar: true},
  ];

  const report = analyzeSenses(input, ctx, () => true, makeSummarize);
  assert.equal(report.items.length, 3);
  assert.equal(report.cards.length, 2);

  const addrCard = report.cards.find(c => c.wordId === "address");
  assert.deepEqual(addrCard.items.map(i => i.sense.senseId), [addrNoun.senseId, addrVerb.senseId]);
  // Card summary reflects the minimum mastery among the WRONG senses (min(1, 2) = 1), NOT addrSpeech(0).
  assert.deepEqual(addrCard.summary, {level: 1, mastered: 0, total: 2, category: "strengthen"});
  assert.equal(addrCard.items[0].state.familiar, true);
  assert.equal(addrCard.items[0].state.unresolvedMistake, true);
  assert.equal(addrCard.items[0].state.wrongCount, 3);
  assert.equal(addrCard.items[1].state.familiar, false);
  assert.equal(addrCard.items[1].state.unresolvedMistake, false);

  // Also works when summarize is omitted (fallback computes identical wrong-sense summary).
  const reportDefaultSummary = analyzeSenses(input, ctx, () => true);
  assert.deepEqual(reportDefaultSummary.cards.find(c => c.wordId === "address").summary, addrCard.summary);

  // Single-sense independent selection picks ONLY the requested sense.
  assert.deepEqual(
    selectSenses(report, {mode: "custom", senseIds: [addrVerb.senseId]}).map(p => p.sense.senseId),
    [addrVerb.senseId]
  );

  // weak excludes familiar (addrNoun) and Lv3 (appleSense) by default -> leaves only addrVerb.
  assert.deepEqual(selectSenses(report, {mode: "weak"}).map(p => p.sense.senseId), [addrVerb.senseId]);
  // weak with excludeFamiliar: false brings back addrNoun (still excludes Lv3 appleSense).
  assert.deepEqual(
    selectSenses(report, {mode: "weak", excludeFamiliar: false}).map(p => p.sense.senseId).sort(),
    [addrNoun.senseId, addrVerb.senseId].sort()
  );

  // Lv3 and familiar remain in history & selectable via smart/custom/study.
  assert.deepEqual(
    selectSenses(report, {mode: "custom", category: "mastered"}).map(p => p.sense.senseId),
    [appleSense.senseId]
  );
  assert.equal(selectSenses(report, {mode: "study"}).length, 3);

  // A wrong event AFTER decision.sequence (order 5 > sequence 2) cancels familiar on addrNoun!
  const laterMiss = {
    ...recordAnswer(makeQuestion(addrNoun, bank.words[0], "spelling", 1), "wrongspell", {
      sessionId: "s_after", mode: "smart", now: BASE_NOW - 100,
    }),
    order: 5,
  };
  const afterMissReport = analyzeSenses(
    {...input, events: [...input.events, laterMiss], bindings: [...input.bindings, {eventId: laterMiss.id, senseId: addrNoun.senseId, reason: "explicit"}]},
    ctx, () => true, makeSummarize
  );
  assert.equal(afterMissReport.items.find(i => i.sense.senseId === addrNoun.senseId).state.familiar, false);

  // Empty state: when no active sense has everWrong === true, returns empty report and empty picks.
  const emptyStates = new Map([...ctx.states.keys()].map(id => [id, makeState(id, {everWrong: false})]));
  const emptyReport = analyzeSenses(input, {...ctx, states: emptyStates}, () => true, makeSummarize);
  assert.deepEqual(emptyReport.items, []);
  assert.deepEqual(emptyReport.cards, []);
  assert.equal(emptyReport.legacy.length, 1); // legacy preserved even when active sense items are empty
  assert.deepEqual(recommendSenses(emptyReport), []);
  assert.deepEqual(selectSenses(emptyReport, {mode: "smart"}), []);
  assert.deepEqual(buildDaily([], () => null), {questions: [], skipped: [], status: "empty"});
});

test("smart quotas respect 60/30/10 shares, never expand Lv3 cap, and apply cooldown & filters", () => {
  const {bank, catalog} = makeLargeBank(40);
  const states = new Map();
  const events = [];
  const bindings = [];

  catalog.words.forEach((cw, i) => {
    const s = cw.senses[0];
    // 0..19 -> Lv0/1 (strengthen), 20..29 -> Lv2 (consolidating), 30..39 -> Lv3 (mastered)
    const mastery = i < 10 ? 0 : i < 20 ? 1 : i < 30 ? 2 : 3;
    states.set(s.senseId, makeState(s.senseId, {
      mastery,
      wrongCount: 2,
      everWrong: true,
      unresolvedMistake: mastery < 2,
      lastAt: new Date(BASE_NOW - (i + 2) * DAY).toISOString(),
    }));
  });

  const input = {catalog, events, bindings, legacy: [], decisions: [], epoch: 1, sequence: 0};
  const ctx = {bank, catalog, states, now: BASE_NOW, approvedPairs: []};
  const report = analyzeSenses(input, ctx, () => true, makeSummarize);

  const smart20 = selectSenses(report, {mode: "smart", limit: 20});
  assert.equal(smart20.length, 20);
  const counts = {strengthen: 0, consolidating: 0, mastered: 0};
  for (const p of smart20) {
    const m = states.get(p.sense.senseId).mastery;
    counts[m === 3 ? "mastered" : m === 2 ? "consolidating" : "strengthen"]++;
  }
  assert.deepEqual(counts, {strengthen: 12, consolidating: 6, mastered: 2});

  // Only Lv3 mistakes exist -> smart quota caps mastered at 2 (10% of 20), never expands Lv3 to fill 20!
  const onlyMastered = new Map([...states.entries()].map(([id, st]) => [id, {...st, everWrong: st.mastery === 3}]));
  const masteredReport = analyzeSenses(input, {...ctx, states: onlyMastered}, () => true, makeSummarize);
  assert.equal(selectSenses(masteredReport, {mode: "smart", limit: 20}).length, 2);

  // Filters: unitIds, textbook, study with unavailable quiz, drill validation.
  const u1Picks = selectSenses(report, {mode: "custom", unitIds: ["u1"], limit: 50});
  assert.equal(u1Picks.length, 20);
  assert.ok(u1Picks.every(p => p.word.unitId === "u1"));
  assert.equal(selectSenses(report, {mode: "custom", textbook: "B2", limit: 50}).length, 20);
  assert.throws(() => selectSenses(report, {mode: "drill"}));
  assert.throws(() => selectSenses(report, {mode: "smart", limit: 0}));

  // Study mode works even when probe reports no buildable quiz skills.
  const noQuizReport = analyzeSenses(input, ctx, () => false, makeSummarize);
  assert.equal(selectSenses(noQuizReport, {mode: "smart"}).length, 0);
  assert.equal(selectSenses(noQuizReport, {mode: "study", limit: 5}).length, 5);

  // Cooldown: a freshly reviewed sense in the latest session drops below a peer.
  const s0 = catalog.words[0].senses[0];
  const s1 = catalog.words[1].senses[0];
  const freshEvt = {
    ...recordAnswer(makeQuestion(s0, bank.words[0], "zh-en", 1, [
      {wordId: "w2"}, {wordId: "w3"}, {wordId: "w4"},
    ]), 1, {sessionId: "recent_s", mode: "smart", now: BASE_NOW - 10_000}),
    order: 1,
  };
  const twoStates = new Map([
    [s0.senseId, makeState(s0.senseId, {mastery: 0, wrongCount: 2, everWrong: true, lastAt: freshEvt.at})],
    [s1.senseId, makeState(s1.senseId, {mastery: 0, wrongCount: 2, everWrong: true, lastAt: new Date(BASE_NOW - 2 * DAY).toISOString()})],
  ]);
  const coolReport = analyzeSenses(
    {...input, events: [freshEvt], bindings: [{eventId: freshEvt.id, senseId: s0.senseId, reason: "explicit"}]},
    {...ctx, states: twoStates}, () => true, makeSummarize
  );
  assert.equal(selectSenses(coolReport, {mode: "smart", limit: 1})[0].sense.senseId, s1.senseId);
});

test("daily recommends all eligible mistakes without 20-item cap, orders zh-en then en-zh, and skips failed pairs atomically", () => {
  const {bank, catalog} = makeLargeBank(28);
  const states = new Map();
  for (const cw of catalog.words) {
    const s = cw.senses[0];
    states.set(s.senseId, makeState(s.senseId, {
      mastery: 1,
      wrongCount: 1,
      everWrong: true,
      unresolvedMistake: true,
    }));
  }
  const input = {catalog, events: [], bindings: [], legacy: [], decisions: [], epoch: 1, sequence: 0};
  const ctx = {bank, catalog, states, now: BASE_NOW, approvedPairs: []};

  // Sense 27 only supports zh-en (en-zh unavailable) -> excluded from daily recommendation.
  const unplayableSenseId = catalog.words[27].senses[0].senseId;
  const probe = (senseId, skill) => !(senseId === unplayableSenseId && skill === "en-zh");
  const report = analyzeSenses(input, ctx, probe, makeSummarize);

  const recommended = recommendSenses(report);
  const dailySelected = selectSenses(report, {mode: "daily"});
  assert.equal(recommended.length, 27);
  assert.equal(dailySelected.length, 27);
  assert.ok(!recommended.some(p => p.sense.senseId === unplayableSenseId));

  // Build daily: fail zh-en on pick[2], fail en-zh on pick[5]; both entire pairs must be skipped!
  const failZhEn = recommended[2].sense.senseId;
  const failEnZh = recommended[5].sense.senseId;
  const wordBySense = new Map(catalog.words.map(cw => [cw.senses[0].senseId, {
    sense: cw.senses[0],
    word: bank.words.find(w => w.id === cw.wordId),
  }]));
  const build = (senseId, skill) => {
    if (senseId === failZhEn && skill === "zh-en") return null;
    if (senseId === failEnZh && skill === "en-zh") return null;
    const {sense, word} = wordBySense.get(senseId);
    return makeQuestion(sense, word, skill, 1, [{wordId: "dx1"}, {wordId: "dx2"}, {wordId: "dx3"}]);
  };

  const plan = buildDaily(recommended, build, () => 0.5);
  assert.equal(plan.status, "active");
  assert.equal(plan.skipped.length, 2);
  assert.deepEqual(plan.skipped.map(s => s.senseId), [failZhEn, failEnZh]);

  // 25 pairs -> 50 questions (NOT capped at 20!).
  assert.equal(plan.questions.length, 50);
  const firstHalf = plan.questions.slice(0, 25);
  const secondHalf = plan.questions.slice(25);
  assert.ok(firstHalf.every(q => q.skill === "zh-en"));
  assert.ok(secondHalf.every(q => q.skill === "en-zh"));
  assert.deepEqual(firstHalf.map(q => q.senseId), secondHalf.map(q => q.senseId));
  assert.ok(!plan.questions.some(q => q.senseId === failZhEn || q.senseId === failEnZh));
});

test("daily replays per-sense schedules independently, enforces Taipei midnight and cross-day two-pass completion", () => {
  const {bank, input, ctx} = makeFixture();
  const [addressWord] = input.catalog.words;
  const [addrNoun, addrVerb] = addressWord.senses;
  const addrBankWord = bank.words[0];

  // Both noun and verb senses of "address" are everWrong.
  ctx.states.set(addrNoun.senseId, makeState(addrNoun.senseId, {mastery: 1, wrongCount: 1, everWrong: true}));
  ctx.states.set(addrVerb.senseId, makeState(addrVerb.senseId, {mastery: 1, wrongCount: 1, everWrong: true}));

  // Taipei midnight: 2026-01-01T16:00:00Z = 2026-01-02 00:00:00 +08:00.
  const midnight = Date.parse("2026-01-01T16:00:00Z");
  const day1Late = midnight - 5 * 60_000; // Day 1 23:55 UTC+8
  const day2Early = midnight + 5 * 60_000; // Day 2 00:05 UTC+8

  // 1. Schedule independence: noun zh-en has future due (midnight), en-zh unscheduled; verb has no schedule.
  const qNounZh = makeQuestion(addrNoun, addrBankWord, "zh-en", 1, [{wordId: "apple"}, {wordId: "river"}, {wordId: "bridge"}]);
  const eNounZh = {
    ...recordAnswer(qNounZh, 0, {sessionId: "prev_s", mode: "smart", now: day1Late - DAY}),
    order: 1,
  };
  eNounZh.schedule = {...schedule(null, eNounZh), due: midnight};

  const baseInput = {
    ...input,
    events: [eNounZh],
    bindings: [{eventId: eNounZh.id, senseId: addrNoun.senseId, reason: "explicit"}],
  };

  // 1 ms before Taipei midnight: noun is NOT due (unscheduled en-zh does NOT pull it in), but sibling verb IS due!
  const beforeMidnight = analyzeSenses(baseInput, {...ctx, now: midnight - 1}, () => true, makeSummarize);
  assert.deepEqual(recommendSenses(beforeMidnight).map(p => p.sense.senseId), [addrVerb.senseId]);
  assert.ok(beforeMidnight.items.find(i => i.sense.senseId === addrNoun.senseId).schedules["zh-en"]);
  assert.equal(beforeMidnight.items.find(i => i.sense.senseId === addrVerb.senseId).schedules["zh-en"], undefined);

  // At Taipei midnight: both noun and verb are due!
  const atMidnight = analyzeSenses(baseInput, {...ctx, now: midnight}, () => true, makeSummarize);
  assert.deepEqual(
    recommendSenses(atMidnight).map(p => p.sense.senseId).sort(),
    [addrNoun.senseId, addrVerb.senseId].sort()
  );

  // 2. Half-round (only zh-en submitted on Day 1) does NOT mark dailyCompleted.
  const dNounZh = {
    ...recordAnswer(makeQuestion(addrNoun, addrBankWord, "zh-en", 1, [{wordId: "apple"}, {wordId: "river"}, {wordId: "bridge"}]), 0, {
      sessionId: "daily_1", mode: "daily", now: day1Late,
    }),
    order: 2,
  };
  const halfInput = {
    ...baseInput,
    events: [eNounZh, dNounZh],
    bindings: [
      {eventId: eNounZh.id, senseId: addrNoun.senseId, reason: "explicit"},
      {eventId: dNounZh.id, senseId: addrNoun.senseId, reason: "explicit"},
    ],
  };
  const halfReport = analyzeSenses(halfInput, {...ctx, now: day1Late + 1000}, () => true, makeSummarize);
  assert.equal(halfReport.items.find(i => i.sense.senseId === addrNoun.senseId).dailyCompleted, false);

  // 3. Different session submitting en-zh must NOT combine with daily_1's zh-en.
  const otherSessionEn = {
    ...recordAnswer(makeQuestion(addrNoun, addrBankWord, "en-zh", 1, [{wordId: "apple"}, {wordId: "river"}, {wordId: "bridge"}]), 0, {
      sessionId: "daily_other", mode: "daily", now: day2Early,
    }),
    order: 3,
  };
  const splitSessionReport = analyzeSenses(
    {
      ...halfInput,
      events: [...halfInput.events, otherSessionEn],
      bindings: [...halfInput.bindings, {eventId: otherSessionEn.id, senseId: addrNoun.senseId, reason: "explicit"}],
    },
    {...ctx, now: day2Early + 1000}, () => true, makeSummarize
  );
  assert.equal(splitSessionReport.items.find(i => i.sense.senseId === addrNoun.senseId).dailyCompleted, false);

  // 4. Cross-day resume: same session daily_1 submits en-zh on Day 2 00:05 UTC+8 -> completed on Day 2!
  const dNounEn = {
    ...recordAnswer(makeQuestion(addrNoun, addrBankWord, "en-zh", 1, [{wordId: "apple"}, {wordId: "river"}, {wordId: "bridge"}]), 0, {
      sessionId: "daily_1", mode: "daily", now: day2Early,
    }),
    order: 3,
  };
  const completedInput = {
    ...halfInput,
    events: [...halfInput.events, dNounEn],
    bindings: [...halfInput.bindings, {eventId: dNounEn.id, senseId: addrNoun.senseId, reason: "explicit"}],
  };
  const onDay2 = analyzeSenses(completedInput, {...ctx, now: day2Early + 60_000}, () => true, makeSummarize);
  // Noun is completed on Day 2, so deduplicated from Day 2 recommendations.
  assert.equal(onDay2.items.find(i => i.sense.senseId === addrNoun.senseId).dailyCompleted, true);
  // Sibling verb sense of the SAME word is still NOT completed and stays recommended!
  assert.equal(onDay2.items.find(i => i.sense.senseId === addrVerb.senseId).dailyCompleted, false);
  assert.deepEqual(recommendSenses(onDay2).map(p => p.sense.senseId), [addrVerb.senseId]);

  // On Day 3 (next Taipei midnight): noun dailyCompleted resets to false and becomes eligible again.
  const onDay3 = analyzeSenses(completedInput, {...ctx, now: midnight + DAY}, () => true, makeSummarize);
  assert.equal(onDay3.items.find(i => i.sense.senseId === addrNoun.senseId).dailyCompleted, false);
  assert.ok(recommendSenses(onDay3).some(p => p.sense.senseId === addrNoun.senseId));
});

test("Sense Session v2 freezes snapshots, resumes half-rounds, keeps retries inside daily phase, and excludes retries from firstAccuracy", () => {
  const {bank, input, ctx} = makeFixture();
  const [addressWord, appleWord] = input.catalog.words;
  const [addrNoun, addrVerb] = addressWord.senses;
  const [appleSense] = appleWord.senses;
  const addrBankWord = bank.words[0];
  const appleBankWord = bank.words[1];

  const picks = [
    {word: addrBankWord, sense: addrNoun, skill: "zh-en", score: 10},
    {word: addrBankWord, sense: addrVerb, skill: "zh-en", score: 9},
    {word: appleBankWord, sense: appleSense, skill: "zh-en", score: 8},
  ];
  const distractorsFor = wordId => bank.words
    .filter(w => w.id !== wordId)
    .slice(0, 3)
    .map(w => ({wordId: w.id, senseId: null, english: w.english, meaningZh: w.chineseMeanings[0]}));
  const lookup = new Map(picks.map(p => [p.sense.senseId, p]));
  const plan = buildDaily(picks, (senseId, skill) => {
    const {word, sense} = lookup.get(senseId);
    return makeQuestion(sense, word, skill, 1, distractorsFor(word.id));
  });

  const guard = {revision: null, epoch: 3, sequence: 2, bankToken: input.catalog.bankToken};
  let session = startSenseSession(plan, "daily", 2, guard, 1);
  assert.equal(session.version, 2);
  assert.equal(session.status, "active");
  assert.equal(session.initial, 6);
  assert.equal(session.epoch, 3);
  assert.equal(session.generation, 1);
  assert.ok(Object.isFrozen(session.questions));
  assert.ok(Object.isFrozen(session.questions[0]));
  assert.ok(Object.isFrozen(session.questions[0].options));

  // Answer Q0 (addrNoun zh-en) WRONG -> retry must stay in zh-en phase (before en-zh!).
  const q0 = currentSense(session, session.questions[0].id);
  const bad0 = q0.options.findIndex(o => !o.isCorrect);
  const e0 = recordAnswer(q0, bad0, {sessionId: session.id, mode: "daily", now: BASE_NOW});
  session = nextSenseSession(session, e0);

  // Inserted after Q1 and Q2 (at index 3), right before Q0(en-zh) at index 4.
  assert.equal(session.questions[3].senseId, addrNoun.senseId);
  assert.equal(session.questions[3].skill, "zh-en");
  assert.equal(session.questions[3].attempt, 1);
  assert.equal(session.questions[3].rootId, q0.rootId);
  assert.notEqual(session.questions[3].id, q0.id);
  assert.deepEqual(session.questions[3].options, q0.options);
  assert.equal(session.questions[4].skill, "en-zh");

  // Simulate persistence & half-round reload via JSON round-trip!
  session = JSON.parse(JSON.stringify(session));
  const q1 = currentSense(session, session.questions[1].id);
  assert.ok(Object.isFrozen(q1));
  assert.equal(q1.senseId, addrVerb.senseId);

  // Stale token, index mismatch, tampered senseId, or v1 session must throw incompatible.
  assert.throws(() => currentSense(session, q0.id), err => err.code === "incompatible");
  assert.throws(() => currentSense({...session, index: 0}, q0.id), err => err.code === "incompatible");
  const badSenseSession = structuredClone(session);
  badSenseSession.questions[1].senseId = "invalid-id";
  assert.throws(() => currentSense(badSenseSession, q1.id), err => err.code === "incompatible");

  // Answer Q1 (addrVerb zh-en) right, Q2 (apple zh-en) WRONG -> retry stays in zh-en phase before en-zh!
  const e1 = recordAnswer(q1, q1.options.findIndex(o => o.isCorrect), {sessionId: session.id, mode: "daily", now: BASE_NOW + 1000});
  session = nextSenseSession(session, e1);

  const q2 = currentSense(session, session.questions[2].id);
  const e2 = recordAnswer(q2, q2.options.findIndex(o => !o.isCorrect), {sessionId: session.id, mode: "daily", now: BASE_NOW + 2000});
  session = nextSenseSession(session, e2);

  // Check phase boundary: ALL remaining zh-en retries come strictly before the first en-zh!
  const firstEnZh = session.questions.findIndex(q => q.skill === "en-zh");
  assert.ok(session.questions.slice(0, firstEnZh).every(q => q.skill === "zh-en"));
  assert.ok(session.questions.slice(firstEnZh).every(q => q.skill === "en-zh"));

  // Complete the rest of the session correctly (including all retries).
  let step = 3;
  while (session.status === "active") {
    const q = currentSense(session, session.questions[session.index].id);
    const ev = recordAnswer(q, q.options.findIndex(o => o.isCorrect), {
      sessionId: session.id, mode: "daily", now: BASE_NOW + step * 1000,
    });
    session = nextSenseSession(session, ev);
    step++;
  }
  assert.equal(session.status, "completed");

  // Summary at end of session: 6 first attempts (4 correct, 2 wrong) + 2 retries.
  const statesAtEnd = new Map([
    [addrNoun.senseId, makeState(addrNoun.senseId, {mastery: 1})],
    [addrVerb.senseId, makeState(addrVerb.senseId, {mastery: 2})],
    [appleSense.senseId, makeState(appleSense.senseId, {mastery: 0})],
  ]);
  const result = senseSummary(session, statesAtEnd);
  assert.equal(result.firstAccuracy, 4 / 6);
  assert.equal(result.retests, 2);
  assert.equal(result.targets.length, 6);
  assert.deepEqual(
    result.targets.find(t => t.senseId === addrVerb.senseId && t.skill === "en-zh"),
    {wordId: "address", senseId: addrVerb.senseId, skill: "en-zh", level: 2}
  );
  assert.deepEqual(
    result.targets.find(t => t.senseId === addrNoun.senseId && t.skill === "zh-en"),
    {wordId: "address", senseId: addrNoun.senseId, skill: "zh-en", level: 1}
  );
});

test("review-session v1 and v2 coexist without interfering", () => {
  const {bank, input} = makeFixture();
  const [addressWord] = input.catalog.words;
  const [addrNoun] = addressWord.senses;

  // Build v1 session
  const v1 = buildSession(bank, [{
    word: bank.words[0],
    target: {skill: "spelling", meaning: "地址", partOfSpeech: "n."},
  }], {mode: "smart", retries: 1});
  assert.equal(v1.version, 1);
  assert.equal(current(v1, v1.questions[0].id).wordId, "address");

  // Build v2 session
  const qv2 = makeQuestion(addrNoun, bank.words[0], "spelling", 1);
  const v2 = startSenseSession(
    {questions: [qv2], skipped: [], status: "active"},
    "smart", 1, {revision: null, epoch: 1, sequence: 0, bankToken: input.catalog.bankToken}, 1
  );
  assert.equal(v2.version, 2);
  assert.equal(currentSense(v2, qv2.id).senseId, addrNoun.senseId);

  // Cross-version calls are rejected!
  assert.throws(() => currentSense(v1, v1.questions[0].id), err => err.code === "incompatible");
  assert.throws(() => current(v2, qv2.id));

  // Complete both independently
  const ev1 = {
    ...recordAnswer(v1.questions[0], "address", {sessionId: v1.id, mode: "smart", now: BASE_NOW}),
    schedule: {due: BASE_NOW + DAY},
  };
  const v1Done = nextSession(v1, ev1);
  assert.equal(v1Done.status, "completed");
  assert.equal(summary(v1Done, [ev1]).firstAccuracy, 1);

  const ev2 = recordAnswer(qv2, "address", {sessionId: v2.id, mode: "smart", now: BASE_NOW});
  const v2Done = nextSenseSession(v2, ev2);
  assert.equal(v2Done.status, "completed");
  assert.equal(senseSummary(v2Done, new Map([[addrNoun.senseId, makeState(addrNoun.senseId, {mastery: 1})]])).firstAccuracy, 1);
});

test("retired/pending senses are excluded and Sense Session v2 enforces retry bounds (0-3) and completion guard", () => {
  const {bank, input, ctx} = makeFixture();
  const [addressWord] = input.catalog.words;
  const [addrNoun, addrVerb] = addressWord.senses;

  // Mark addrVerb as everWrong in state, but retired in catalog.map.entries -> must be excluded.
  ctx.states.set(addrVerb.senseId, makeState(addrVerb.senseId, {everWrong: true, wrongCount: 2}));
  const retiredCatalog = structuredClone(input.catalog);
  retiredCatalog.map.entries.find(e => e.senseId === addrVerb.senseId).state = "retired";
  const report = analyzeSenses({...input, catalog: retiredCatalog}, {...ctx, catalog: retiredCatalog}, () => true, makeSummarize);
  assert.deepEqual(report.items.map(i => i.sense.senseId), [addrNoun.senseId]);

  const guard = {revision: null, epoch: 1, sequence: 0, bankToken: input.catalog.bankToken};
  const q = makeQuestion(addrNoun, bank.words[0], "spelling", 1);

  // Invalid retry counts rejected
  assert.throws(() => startSenseSession({questions: [q], skipped: [], status: "active"}, "smart", -1, guard, 1));
  assert.throws(() => startSenseSession({questions: [q], skipped: [], status: "active"}, "smart", 4, guard, 1));

  // Empty plan produces completed empty session
  const emptySession = startSenseSession({questions: [], skipped: [{wordId: "address", senseId: addrNoun.senseId, reason: "none"}], status: "empty"}, "daily", 2, guard, 1);
  assert.equal(emptySession.version, 2);
  assert.equal(emptySession.status, "completed");
  assert.equal(emptySession.initial, 0);
  assert.equal(emptySession.skipped.length, 1);

  // retries = 0: wrong answer finishes immediately without retest; active session rejects senseSummary
  const s0 = startSenseSession({questions: [q], skipped: [], status: "active"}, "smart", 0, guard, 1);
  assert.throws(() => senseSummary(s0, new Map()));
  const wrong0 = recordAnswer(q, "wrong", {sessionId: s0.id, mode: "smart", now: BASE_NOW});
  const s0Done = nextSenseSession(s0, wrong0);
  assert.equal(s0Done.status, "completed");
  assert.equal(s0Done.questions.length, 1);
  assert.deepEqual(senseSummary(s0Done, new Map([[addrNoun.senseId, makeState(addrNoun.senseId, {mastery: 0})]])), {
    firstAccuracy: 0,
    retests: 0,
    targets: [{wordId: "address", senseId: addrNoun.senseId, skill: "spelling", level: 0}],
  });

  // retries = 3: 1 first attempt + 3 retries = 4 total attempts, capped at 3 retests
  let s3 = startSenseSession({questions: [makeQuestion(addrNoun, bank.words[0], "spelling", 1)], skipped: [], status: "active"}, "smart", 3, guard, 1);
  for (let i = 0; i < 4; i++) {
    const cur = currentSense(s3, s3.questions[s3.index].id);
    const ev = recordAnswer(cur, "wrong", {sessionId: s3.id, mode: "smart", now: BASE_NOW + i * 1000});
    s3 = nextSenseSession(s3, ev);
  }
  assert.equal(s3.status, "completed");
  assert.equal(s3.answers.length, 4);
  const sum3 = senseSummary(s3, new Map([[addrNoun.senseId, makeState(addrNoun.senseId, {mastery: 0})]]));
  assert.equal(sum3.firstAccuracy, 0);
  assert.equal(sum3.retests, 3);
});

test("legacy report hides correct-only buckets but retains unmatched errors with absent counts",()=>{
  const {ctx,input}=makeFixture();
  const right={...input.events[0],id:"right",wordId:"apple",isCorrect:true};
  input.events=[right,input.events[0]];
  input.legacy=[
    {wordId:"apple",eventIds:["right"],missCount:0},
    {wordId:"address",eventIds:["old"],missCount:0},
    {wordId:"river",eventIds:[],missCount:1},
    {wordId:"garden",eventIds:[],missCount:0}
  ];
  const report=analyzeSenses(input,{...ctx,states:new Map()},()=>true,makeSummarize);
  assert.deepEqual(report.legacy.map(b=>b.wordId),["address","river"]);
  assert.deepEqual(recommendSenses(report),[]);
  assert.equal(input.legacy.length,4);
});

test("split senses keep both daily directions, and only the sense answered wrong is recommended", () => {
  const {bank, source} = makeRealFixture();
  const catalog = reconcileCatalog(bank, source, null);
  const {probe, build} = createSenseFactory({bank, catalog, source});
  const senses = catalog.words.slice(0, 5).flatMap(w => w.senses);
  assert.equal(senses.length, 14);
  const picksFor = wrong => {
    const states = new Map(senses.map(s => [s.senseId, makeState(s.senseId,
      wrong.includes(s) ? {everWrong: true, wrongCount: 1, history: ["e"]} : {})]));
    const ctx = {bank, catalog, states, now: BASE_NOW};
    return recommendSenses(analyzeSenses({catalog, events: [], bindings: [], decisions: [], legacy: []}, ctx, probe, makeSummarize));
  };
  assert.equal(picksFor(senses).length, 14);
  const daily = buildDaily(picksFor(senses), build);
  assert.equal(daily.questions.length, 28);
  assert.deepEqual(daily.skipped, []);
  assert.deepEqual(picksFor([senses[9]]).map(p => p.sense.senseId), [senses[9].senseId]);
});
