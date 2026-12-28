import test from "node:test";
import assert from "node:assert/strict";
import {makeFixture,makeRealFixture,makeV017Catalog} from "./sense-fixtures.mjs";
import {BANK_STORAGE_KEY} from "../bank.js";
import {STORAGE_KEY, createStudyStorage} from "../storage.js";
import {RESTORE_REVISION} from "../learning-data.js";
import {UNSURE, exportRow, recordAnswer, senseSkillKey} from "../learning-record.js";
import {migrateSenses, readProjection, rollbackSenseMigration, parseSenseBackup} from "../sense-migration.js";
import {reviewEngine,senseReviewEngine,senseView,adaptiveSummary,quizPlan,resumeQuiz,quizInProgress} from "../review.js";
import {writeSyncStorageAtomically} from "../sheets.js";

function addressFixture() {
  const {bank, source} = makeFixture();
  // Add a second noun sense on "address" so multi-sense card aggregation is testable with noun distractors.
  const addr = bank.words.find(w => w.id === "address");
  addr.chineseMeanings = [...addr.chineseMeanings, "演說"];
  addr.senses = [...(addr.senses ?? []), {partOfSpeech: "n.", meaning: "演說"}];
  return {bank, source};
}

function createMockSenseData({bank, source} = addressFixture()) {
  const scope = {environment: "DEV", sourceKey: "fixture", origin: "local"};
  const meta = [];
  const rows = [];
  let studyRaw = null;
  let bankRaw = JSON.stringify(bank);
  let sequence = 0;
  let epoch = 0;

  function makeGuard() {
    return Object.freeze({revision: null, sequence, epoch, bankToken: bankRaw});
  }

  function buildBackup() {
    const raw = {[BANK_STORAGE_KEY]: bankRaw, [STORAGE_KEY]: studyRaw, [RESTORE_REVISION]: null};
    const head = meta.find(r => r.id[2] === "head")?.value;
    const map = meta.find(r => r.id[2] === "generation" && r.id[3] === String(head?.generation))?.value.map ?? null;
    return structuredClone({
      schemaVersion: 1,
      format: "gsat-sense-private",
      scope,
      revision: null,
      createdAt: new Date().toISOString(),
      sequence,
      epoch,
      raw,
      rows,
      meta: [{id: ["review-v1", "", "sequence"], value: sequence}, ...meta.filter(r => r.id[2] !== "backup")],
      map,
    });
  }

  let legacy=null;
  const data = {
    withRecords:(_,action)=>action({
      history:async()=>rows.map(r=>r.event),mistakes:()=>[],
      load:async()=>legacy,save:async (s,endOther)=>{legacy=s;if(endOther)meta.find(r=>r.id[2]==="session").value=null;},
      senseSession:async()=>meta.find(r=>r.id[2]==="session")?.value
    }),
    async withSense(expected, action) {
      const guard = makeGuard();
      if (expected !== null && Object.keys(guard).some(k => guard[k] !== expected[k])) {
        throw Error("guard mismatch");
      }
      const tx = {
        scope,
        guard,
        load: async () => legacy,
        attempt: async id=>rows.find(r=>r.id===id)?.event,
        metadata: async () => structuredClone(meta),
        capture: async () => buildBackup(),
        read: async () => readProjection(buildBackup()),
        put: async (entries, endOther) => {
          if (endOther) legacy = null;
          for (const r of entries) {
            const idx = meta.findIndex(m => JSON.stringify(m.id) === JSON.stringify(r.id));
            if (idx >= 0) meta.splice(idx, 1);
            meta.push(structuredClone(r));
            if (r.id[2] === "head") epoch = r.value.epoch;
          }
        },
        commit: async ({event, snapshot, alias, upload, schedule, sense}) => {
          assert.ok(sense && sense.guard.sequence === sequence);
          // The same rule as guarded() in attempts.js.
          if (meta.find(m => m.id[2] === "head")?.value.bankToken !== (sense.guard.previousBankToken ?? sense.guard.bankToken))
            throw Error("作答紀錄未保存");
          const order = ++sequence;
          const schedKey = senseSkillKey(event.evidence.senseId, event.skill);
          const state = schedule(sense.prior ?? null, event);
          const persisted = {...event, order, schedule: state};
          const row = exportRow(event, alias);
          rows.push({
            id: event.id,
            revision: null,
            pending: upload && event.skill !== "context-sense" ? 1 : 0,
            row,
            event: persisted,
          });
          const draft = createStudyStorage({getItem: () => studyRaw, setItem: (_, v) => { studyRaw = v; }});
          if (snapshot) draft.saveQuizProgress(snapshot);
          if (!event.isCorrect) draft.recordMistake({wordId: event.wordId, unitId: event.unitId, lastMissedAt: event.at}, true);
          const headIdx = meta.findIndex(m => m.id[2] === "head");
          if (headIdx >= 0) {
            // As in attempts.js: an ordinary answer in between still has to be bound.
            const {needsBinding, sequence: seen} = meta[headIdx].value;
            meta[headIdx].value = {...meta[headIdx].value, sequence: order, needsBinding: needsBinding || seen !== order - 1};
          }
          const schedId = ["sense-v1", "", "schedule", schedKey];
          const sIdx = meta.findIndex(m => JSON.stringify(m.id) === JSON.stringify(schedId));
          if (sIdx >= 0) meta.splice(sIdx, 1);
          meta.push({id: schedId, value: state});
          if (sense.session !== undefined) {
            const sesId = ["sense-v1", "", "session", "current"];
            const sesIdx = meta.findIndex(m => JSON.stringify(m.id) === JSON.stringify(sesId));
            if (sesIdx >= 0) meta.splice(sesIdx, 1);
            meta.push({id: sesId, value: structuredClone(sense.session)});
          }
          return state;
        },
      };
      return action(tx);
    },
  };
  // Ordinary answers never touch the sense records, so the catalog does not know them yet.
  const ordinary = event => rows.push({id: event.id, revision: null, pending: 0, row: exportRow(event), event: {...event, order: ++sequence}});
  return {data, bank, source, rows, scope, meta, ordinary, setBank: next => { bankRaw = JSON.stringify(next); }};
}

test("senseReviewEngine closed loop: migration, non-strict adaptive quiz, mistake aggregation, daily, confirm, rollback and backup", async () => {
  const {data, bank, source, rows, scope} = createMockSenseData();
  const engine = senseReviewEngine(data, null);

  // 1. Migrate senses idempotently
  const mig = await data.withSense(null, tx => migrateSenses(tx, bank, source));
  assert.equal(mig.changed, true);
  assert.equal(mig.generation, 1);

  // 2. Untested / Lv0 senses must NEVER enter mistake report
  const emptyReport = await engine.query(bank);
  assert.equal(emptyReport.items.length, 0);
  assert.equal(emptyReport.cards.length, 0);

  // 3. Adaptive plan works without manual approvedPairs (non-strict auto-disambiguation)
  const plan = await engine.plan(bank, {unitIds: ["u"], limit: 4, random: () => 0.25});
  assert.equal(plan.status, "active");
  assert.equal(plan.questions.length, 4);
  for (const q of plan.questions) {
    assert.ok(Object.isFrozen(q));
    assert.ok(q.senseId.startsWith("s_"));
  }

  // 4. Answer both senses of polysemous word "address" wrong -> aggregated into 1 card with 2 wrong senses
  const snap = await engine.snapshot();
  const addressWord = snap.catalog.words.find(w => w.wordId === "address");
  const nounSenses = addressWord.senses.filter(s => s.pos === "n.");
  assert.equal(nounSenses.length, 2);
  const t0 = Date.parse("2026-04-01T02:00:00Z");

  for (const [idx, sense] of nounSenses.entries()) {
    const p = await engine.plan(bank, {unitIds: ["u"], senseIds: [sense.senseId], limit: 1, random: () => 0.1});
    assert.equal(p.questions.length, 1);
    const q = p.questions[0];
    const wrongPos = q.options.findIndex(o => !o.isCorrect);
    await engine.quiz(q, wrongPos, {
      sessionId: "quiz-1", mode: "自適應", now: t0 + idx * 1000, upload: true,
    }, {id: "quiz-1", unitId: "u", totalQuestions: idx, correctCount: 0});
  }

  const report = await engine.query(bank, t0 + 10_000);
  assert.equal(report.items.length, 2);
  assert.equal(report.cards.length, 1);
  assert.equal(report.cards[0].wordId, "address");
  assert.equal(report.cards[0].items.length, 2);
  assert.equal(report.cards[0].summary.level, 0);

  // 5. Confirm one sense familiar without affecting the other sense
  await engine.confirm(nounSenses[0].senseId, true);
  const afterConfirm = await engine.query(bank, t0 + 20_000);
  const s0 = afterConfirm.items.find(i => i.sense.senseId === nounSenses[0].senseId);
  const s1 = afterConfirm.items.find(i => i.sense.senseId === nounSenses[1].senseId);
  assert.equal(s0.state.familiar, true);
  assert.equal(s1.state.familiar, false);

  // 6. Start daily two-pass review, resume mid-session, finish, and verify summary
  const daily = await engine.start(bank, {mode: "daily", now: t0 + 30_000, random: () => 0.2});
  assert.equal(daily.status, "active");
  assert.equal(daily.version, 2);
  assert.ok(daily.questions.length >= 2);
  const resumed = await engine.resume();
  assert.equal(resumed.id, daily.id);

  let cur = daily;
  while (cur.status === "active") {
    const q = cur.questions[cur.index];
    const okPos = q.options.findIndex(o => o.isCorrect);
    cur = await engine.submit(q.id, okPos, {now: t0 + 40_000 + cur.index * 1000});
  }
  assert.equal(cur.status, "completed");
  const summary = await engine.finish(cur.id);
  assert.equal(summary.firstAccuracy, 1);
  assert.equal(summary.retests, 0);
  assert.ok(summary.targets.every(t => typeof t.senseId === "string"));

  // 7. context-sense answers must NEVER enter PROD upload outbox (pending === 0)
  const ctxPlan = await engine.plan(bank, {unitIds: ["u"], senseIds: [addressWord.senses[0].senseId], limit: 1, random: () => 0.9});
  assert.equal(ctxPlan.status, "active");
  const ctxRowCountBefore = rows.length;
  const ctxQ = {
    ...ctxPlan.questions[0],
    id: "ctx-test-q", rootId: "ctx-test-q", skill: "context-sense",
    prompt: addressWord.senses[0].examples[0].sentence,
    exampleId: addressWord.senses[0].examples[0].exampleId,
    range: [11, 18],
    options: [
      {wordId: "address", senseId: addressWord.senses[0].senseId, text: addressWord.senses[0].meaningZh, isCorrect: true},
      {wordId: "apple", senseId: snap.catalog.words[1].senses[0].senseId, text: "蘋果", isCorrect: false},
      {wordId: "river", senseId: snap.catalog.words[2].senses[0].senseId, text: "河流", isCorrect: false},
      {wordId: "bridge", senseId: snap.catalog.words[3].senses[0].senseId, text: "橋樑", isCorrect: false},
    ],
  };
  await engine.quiz(ctxQ, 0, {
    sessionId: "quiz-ctx", mode: "自適應", now: t0 + 90_000, upload: true,
  }, {id: "quiz-ctx", unitId: "u", totalQuestions: 0, correctCount: 0});
  assert.equal(rows.length, ctxRowCountBefore + 1);
  assert.equal(rows.at(-1).pending, 0);
  assert.equal(rows.at(-1).row.length, 15);

  // 8. Private backup validates cleanly and rollback preserves all recorded answers
  const captured = await data.withSense(null, tx => tx.capture());
  const parsed = parseSenseBackup(JSON.stringify(captured), scope);
  assert.equal(parsed.format, "gsat-sense-private");
  assert.equal(parsed.rows.length, rows.length);

  const rolled = await data.withSense(null, tx => rollbackSenseMigration(tx, mig.backupId));
  assert.equal(rolled.changed, true);
  assert.equal((await engine.snapshot()).catalog, null);
  assert.equal(rows.length, parsed.rows.length);
});

test("two clients share eligibility, daily passes, decisions and mutually exclusive review sessions",async()=>{
  const {bank,source,data,meta,rows}=createMockSenseData();
  source.content.entries.address.examples.speech={sentence:"He gave an address.",quizAllowed:true};
  source.approved.push({wordId:"address",pos:"n.",meaningZh:"演說",exampleIds:["speech"],source:"fixture"});
  const migrate=()=>data.withSense(null,tx=>migrateSenses(tx,bank,source));
  const first=await migrate();
  const a=senseReviewEngine(data,null), b=senseReviewEngine(data,null), v1=reviewEngine(data,null);
  const ids=(await a.snapshot()).catalog.words[0].senses.filter(s=>s.pos==="n.").map(s=>s.senseId);
  const now=Date.parse("2026-04-01T02:00:00Z");
  const questions=await Promise.all(ids.map(async id=>(await a.plan(bank,{
    unitIds:["u"],senseIds:[id],limit:1,random:()=>0})).questions[0]));
  const miss=async i=>{
    const q=questions[i];
    await a.quiz(q,q.options.findIndex(o=>!o.isCorrect),{sessionId:"s"+i,mode:"quiz",now},
      {id:"s"+i,unitId:"u",totalQuestions:0,correctCount:0});
    assert.deepEqual(await migrate(),{...first,changed:false});
  };
  await miss(0);
  for(const mode of ["smart","weak","custom","daily","study","drill"]){
    assert.equal((await b.start(bank,{mode,senseIds:[ids[1]],now})).status,"empty");
    const s=await b.start(bank,{mode,senseIds:ids,now});
    if(mode==="study"){assert.deepEqual(s.senseIds,[ids[0]]);continue;}
    assert.equal(s.initial,mode==="daily"?2:1);
    assert.ok(s.questions.every(q=>q.senseId===ids[0]));
    await b.abandon(s.id);
  }
  const legacy=await v1.start(bank,{skill:"spelling",limit:1});
  assert.equal((await a.activeSession()).version,1);
  await assert.rejects(a.start(bank,{mode:"daily"}),/未完成/);
  await v1.abandon(legacy.id);
  await miss(1);
  await a.query(bank,now);
  await b.confirm(ids[0],true);
  assert.equal((await a.query(bank,now)).items.find(i=>i.sense.senseId===ids[0]).state.familiar,true);
  const s=await a.start(bank,{now,mode:"daily"});
  assert.deepEqual(s.questions.map(q=>q.skill),["zh-en","zh-en","en-zh","en-zh"]);
  assert.deepEqual(s.questions.slice(0,2).map(q=>q.senseId),s.questions.slice(2).map(q=>q.senseId));
  assert.equal((await b.activeSession()).version,2);
  await assert.rejects(v1.start(bank),/未完成/);
  assert.equal((await migrate()).changed,false);
  const q=s.questions[0];
  const proof=rows.find(r=>r.id===s.wrongIds[q.senseId]);
  proof.event.isCorrect=true;
  await assert.rejects(b.submit(q.id,0),/沒有答錯/);
  proof.event.isCorrect=false;
  await b.submit(q.id,q.options.findIndex(o=>o.isCorrect),{now});
  assert.equal((await migrate()).generation,first.generation);
  const reopened=senseReviewEngine(data,null);
  assert.equal((await reopened.resume()).index,1);
  await reopened.abandon(s.id);
  assert.equal(await a.activeSession(),null);
  assert.equal(meta.filter(r=>r.id[2]==="backup").length,1);
});

test("authorized static single-sense context closes Lv0 to Lv3 over separate days",async()=>{
  const {bank,source,data,meta}=createMockSenseData();
  source.content={schemaVersion:1,entries:{apple:{examples:{one:{sentence:"Eat an apple.",quizAllowed:true}}}}};
  source.approved=[];
  const engine=senseReviewEngine(data,null);
  const migrate=()=>data.withSense(null,tx=>migrateSenses(tx,bank,source));
  const first=await migrate();
  const id=(await engine.snapshot()).catalog.words[1].senses[0].senseId;
  const levels=[0];
  for(let i=0;i<8;i++){
    const now=Date.UTC(2026,0,i+1);
    const [q]=(await engine.plan(bank,{unitIds:["u"],senseIds:[id],limit:1,now,random:()=>0})).questions;
    if(i===5) assert.equal(q.skill,"context-sense");
    await engine.quiz(q,q.skill==="spelling"?"apple":q.options.findIndex(o=>o.isCorrect),
      {mode:"quiz",sessionId:"r"+i,now},{id:"r"+i,unitId:"u",totalQuestions:0,correctCount:0});
    assert.deepEqual(await migrate(),{...first,changed:false});
    levels.push((await engine.snapshot()).states.get(id).mastery);
  }
  assert.deepEqual(levels,[0,2,2,3,3,3,3,3,3]);
  assert.equal(meta.filter(r=>r.id[2]==="backup").length,1);
});

test("review options forward live N-column and synonym overrides to query, plan and start",async()=>{
  const {bank,source,data}=createMockSenseData();
  const engine=senseReviewEngine(data,null);
  await data.withSense(null,tx=>migrateSenses(tx,bank,source));
  const id=(await engine.snapshot()).catalog.words[1].senses[0].senseId;
  const scope={unitIds:["u"],senseIds:[id],random:()=>0};
  const [q]=(await engine.plan(bank,scope)).questions;
  await engine.quiz(q,q.options.findIndex(o=>!o.isCorrect),{sessionId:"s",mode:"quiz"},
    {id:"s",unitId:"u",totalQuestions:0,correctCount:0});
  const terms="address、river、bridge、garden、pencil";
  for(const opt of [{source:{studyRows:new Map([["apple",["apple","","",terms]]])}},
      {synonyms:new Map([["apple",terms]])}]){
    assert.equal((await engine.plan(bank,{...scope,...opt})).status,"empty");
    const report=await engine.query(bank,Date.now(),opt);
    assert.ok(!report.items[0].available.includes("zh-en"));
    assert.equal((await engine.start(bank,{...opt,mode:"custom",skill:"zh-en",senseIds:[id]})).status,"empty");
  }
});

test("reviewed polysemy mappings unlock Lv3 only for the intended sense",async()=>{
  for(const nested of [true,false]){
    const {bank,source,data}=createMockSenseData();
    if(nested){
      source.content.approved=source.approved;
      source.approved=[];
    }
    source.studyRows.set("address",["address","Never use this private address."]);
    const engine=senseReviewEngine(data,null);
    await data.withSense(null,tx=>migrateSenses(tx,bank,source));
    const senses=(await engine.snapshot()).catalog.words[0].senses;
    assert.deepEqual(senses.map(s=>s.examples.filter(e=>e.quizAllowed).map(e=>e.exampleId)),[["home"],["issue"],[],[]]);
    const id=senses[0].senseId, levels=[0];
    for(let i=0;i<8;i++){
      const now=Date.UTC(2026,0,i+1);
      const [q]=(await engine.plan(bank,{unitIds:["u"],senseIds:[id],limit:1,now,random:()=>0})).questions;
      if(i===5){
        assert.equal(q.skill,"context-sense");
        assert.equal(q.exampleId,"home");
        assert.equal(q.prompt,"Write your address here.");
      }
      await engine.quiz(q,q.skill==="spelling"?q.english:q.options.findIndex(o=>o.isCorrect),
        {mode:"quiz",sessionId:"r"+i,now},{id:"r"+i,unitId:"u",totalQuestions:0,correctCount:0});
      const {states}=await engine.snapshot();
      levels.push(states.get(id).mastery);
      assert.ok(senses.slice(1).every(s=>states.get(s.senseId).mastery===0));
    }
    assert.deepEqual(levels,[0,2,2,3,3,3,3,3,3]);
  }
});

test("writeSyncStorageAtomically rolls back cleanly at every failure point including size-inversion quota", () => {
  function makeQuotaStorage(initial, maxChars, failKey = null) {
    const map = new Map(Object.entries(initial).filter(([, v]) => v !== null));
    const total = () => [...map.values()].reduce((s, v) => s + v.length, 0);
    return {
      map,
      getItem: k => map.has(k) ? map.get(k) : null,
      removeItem: k => { map.delete(k); },
      setItem: (k, v) => {
        if (k === failKey) throw Object.assign(new Error("Injected failure on " + k), {name: "QuotaExceededError"});
        const nextTotal = total() - (map.get(k)?.length ?? 0) + v.length;
        if (nextTotal > maxChars) throw Object.assign(new Error("QuotaExceeded"), {name: "QuotaExceededError"});
        map.set(k, v);
      },
    };
  }

  // 1. Failure at each index 0..4 restores exact prior state (including removing previously-absent keys)
  const keys = ["k0", "k1", "k2", "k3", "k4"];
  const initial = {k0: "old0", k1: "old1", k2: null, k3: "old3", k4: null};
  const nextEntries = keys.map((k, i) => [k, "new" + i]);
  for (let failIdx = 0; failIdx < keys.length; failIdx++) {
    const store = makeQuotaStorage(initial, 1000, keys[failIdx]);
    assert.throws(() => writeSyncStorageAtomically(store, nextEntries), /Injected failure/);
    for (const k of keys) assert.equal(store.getItem(k), initial[k], `failIdx=${failIdx} key=${k}`);
  }

  // 2. Exact size-inversion quota case: quota 220, [200,2,2,2,2] -> [100,89,2,2,34] fails on key 4
  const invInit = {k0: "a".repeat(200), k1: "bb", k2: "cc", k3: "dd", k4: "ee"};
  const invNext = [
    ["k0", "x".repeat(100)],
    ["k1", "y".repeat(89)],
    ["k2", "zz"],
    ["k3", "ww"],
    ["k4", "q".repeat(34)],
  ];
  const invStore = makeQuotaStorage(invInit, 220);
  assert.throws(() => writeSyncStorageAtomically(invStore, invNext), /QuotaExceeded/);
  for (const k of keys) assert.equal(invStore.getItem(k), invInit[k], `size-inversion key=${k}`);

  // 3. Secondary rollback error on one key does not prevent restoring other keys and attaches rollbackErrors
  const baseStore = makeQuotaStorage({k0: "old0", k1: "old1", k2: "old2"}, 1000);
  const flakyStore = {
    getItem: k => baseStore.getItem(k),
    removeItem: k => baseStore.removeItem(k),
    setItem: (k, v) => {
      if (k === "k2" && v === "new2") throw new Error("write fail");
      if (k === "k1" && v === "old1") throw new Error("secondary rollback fail");
      baseStore.setItem(k, v);
    },
  };
  let caught = null;
  try {
    writeSyncStorageAtomically(flakyStore, [["k0", "new0"], ["k1", "new1"], ["k2", "new2"]]);
  } catch (err) { caught = err; }
  assert.ok(caught && caught.message === "write fail");
  assert.equal(caught.rollbackErrors?.length, 1);
  assert.equal(caught.rollbackErrors[0].key, "k1");
  assert.equal(baseStore.getItem("k0"), "old0");
});

const progress = i => ({id: "p" + i, unitId: "u", totalQuestions: 0, correctCount: 0});
const respond = (q, ok) => q.skill === "spelling" ? (ok ? q.english : "wrong") : q.options.findIndex(o => o.isCorrect === ok);

test("a v0.17.0 device upgrades once: merged answers stay as unassigned history, yet count for the level of each child", async () => {
  const {bank, source, data, meta, rows, scope} = createMockSenseData(makeRealFixture());
  const old = makeV017Catalog(bank, source);
  const engine = senseReviewEngine(data, null);
  const migrate = () => data.withSense(null, tx => migrateSenses(tx, bank, source));
  const row = (kind, id, value) => ({id: ["sense-v1", "", kind, String(id)], value});
  await data.withSense(null, tx => tx.put([row("generation", 1, old), row("binding", 1, []),
    row("head", "current", {enabled: true, generation: 1, epoch: 1, sequence: 0, bankToken: tx.guard.bankToken,
      backupId: "x", migrationKey: [null, 2, tx.guard.bankToken, "digest"]})]));
  const parent = old.words.find(w => w.wordId === "entry").senses[0].senseId;
  const kept = old.words.find(w => w.wordId === "scheme").senses[1].senseId;
  const answer = async (senseId, ok, i) => {
    const {questions: [q]} = await engine.plan(bank, {unitIds: ["u"], senseIds: [senseId], limit: 1, random: () => 0});
    await engine.quiz(q, respond(q, ok), {sessionId: "s" + i, mode: "quiz"}, progress(i));
  };
  await answer(parent, true, 1);
  await answer(parent, true, 2);
  await answer(parent, false, 3);
  await answer(kept, false, 4);
  assert.equal((await engine.snapshot()).states.get(parent).mastery, 2);
  const saved = structuredClone(rows);

  const upgrade = await migrate();
  assert.equal(upgrade.changed, true);
  assert.equal(upgrade.generation, 2);
  assert.deepEqual(await migrate(), {...upgrade, changed: false});
  assert.deepEqual(rows, saved);
  const {catalog, states, legacy} = await engine.snapshot();
  assert.equal(catalog.conflicts.length, 0);
  assert.deepEqual(legacy.map(l => [l.wordId, l.missCount, l.eventIds.length]), [["entry", 1, 3]]);
  const children = catalog.words.find(w => w.wordId === "entry").senses;
  assert.equal(children.length, 3);
  assert.ok(children.every(s => states.get(s.senseId).history.length === 0));
  assert.deepEqual(children.map(s => states.get(s.senseId).mastery), [2, 2, 2]);
  assert.equal(states.has(parent), false);
  assert.equal(states.get(kept).wrongCount, 1);
  const report = await engine.query(bank);
  assert.deepEqual(report.items.map(i => i.sense.senseId), [kept]);
  assert.deepEqual(report.legacy.map(l => l.wordId), ["entry"]);

  // A same-part sense stays eligible for the two-way daily review.
  await answer(children[1].senseId, false, 5);
  const daily = await engine.start(bank, {mode: "daily", now: Date.now() + 3 * 86400000});
  assert.deepEqual(daily.questions.filter(q => q.senseId === children[1].senseId).map(q => q.skill), ["zh-en", "en-zh"]);
  await engine.abandon(daily.id);

  const backup = await data.withSense(null, tx => tx.capture());
  const restored = readProjection(parseSenseBackup(JSON.stringify(backup), scope));
  assert.deepEqual(restored.legacy.map(l => l.wordId), ["entry"]);
  await data.withSense(null, tx => rollbackSenseMigration(tx, upgrade.backupId));
  const before = await engine.snapshot();
  assert.deepEqual(before.catalog.words, old.words);
  assert.equal(before.states.get(parent).wrongCount, 1);
  await data.withSense(null, tx => migrateSenses(tx, bank, source, {forceEnable: true}));
  assert.deepEqual((await engine.snapshot()).catalog.words, catalog.words);
});

test("a sense without sentences reaches Lv3 in three days and keeps it after a sentence is added", async () => {
  const {bank, source, data} = createMockSenseData(makeRealFixture());
  const engine = senseReviewEngine(data, null);
  const migrate = () => data.withSense(null, tx => migrateSenses(tx, bank, source));
  await migrate();
  const word = (await engine.snapshot()).catalog.words.find(w => w.wordId === "apple");
  const id = word.senses[0].senseId;
  const first = await engine.plan(bank, {unitIds: ["u"], senseIds: [id], random: () => 0});
  assert.deepEqual(first.insights[first.questions[0].id], {level: 0, reason: "new", senseIndex: 1, senseTotal: 1});
  assert.deepEqual(first.mix, {new: 1, strengthen: 0, consolidate: 0, check: 0});
  const events = [], levels = [];
  for (let i = 0; i < 8; i++) {
    const now = Date.UTC(2026, 0, i + 1);
    const {questions: [q]} = await engine.plan(bank, {unitIds: ["u"], senseIds: [id], limit: 1, now, random: () => .5});
    events.push((await engine.quiz(q, respond(q, true), {sessionId: "r" + i, mode: "quiz", now}, progress(i))).event);
    levels.push((await engine.snapshot()).states.get(id).mastery);
  }
  assert.deepEqual(levels, [2, 2, 3, 3, 3, 3, 3, 3]);
  assert.deepEqual(events.slice(0, 3).map(e => e.skill), ["zh-en", "en-zh", "spelling"], "recognition until a second right day");
  const summary = await engine.adaptiveSummary(events);
  // Whatever levels an older version left in the unfinished round, only its own answers matter.
  assert.deepEqual((await engine.adaptiveSummary(events.slice(2))).up, [{wordId: "apple", senseId: id, from: 2, to: 3}]);
  assert.deepEqual(summary, {up: [{wordId: "apple", senseId: id, from: 0, to: 3}], down: [], same: []});
  assert.deepEqual(adaptiveSummary(first.beforeStates, (await engine.snapshot()).states, events), summary);
  assert.equal(senseView(word, (await engine.snapshot()).states).mastered, 1);

  source.content = {entries: {apple: {examples: {one: {sentence: "Eat an apple.", quizAllowed: true}}}}};
  assert.equal((await migrate()).changed, true);
  assert.equal((await engine.snapshot()).states.get(id).mastery, 3);
  // The sentence now exists, so it can be asked too, but one right day of any kind is enough.
  const now = Date.UTC(2026, 1, 1);
  const [q] = (await engine.plan(bank, {unitIds: ["u"], senseIds: [id], now, random: () => 0})).questions;
  await engine.quiz(q, respond(q, false), {sessionId: "miss", mode: "quiz", now}, progress(9));
  assert.equal((await engine.snapshot()).states.get(id).mastery, 2);
  assert.equal((await engine.plan(bank, {unitIds: ["u"], senseIds: [id], now, random: () => .99})).questions[0].skill, "context-sense");
  await engine.quiz({...q, id: "again", rootId: "again"}, respond(q, true), {sessionId: "again", mode: "quiz", now: now + 86400000}, progress(10));
  assert.equal((await engine.snapshot()).states.get(id).mastery, 3);
});

test("a paused v0.17.0 catalog keeps the same level after re-enabling", async () => {
  for (const quizAllowed of [true, false]) {
    const {bank, source, data, meta} = createMockSenseData();
    const engine = senseReviewEngine(data, null);
    const migrate = options => data.withSense(null, tx => migrateSenses(tx, bank, source, options));
    if (!quizAllowed) { source.approved = []; source.content = {}; }
    await migrate();
    for (const entry of meta.find(r => r.id[2] === "generation").value.map.entries) delete entry.contextGenerations;
    meta.find(r => r.id[2] === "head").value.autoMigrationPaused = true;
    const sense = (await engine.snapshot()).catalog.words[0].senses[1];
    assert.equal(sense.examples.some(e => e.quizAllowed), quizAllowed);
    const level = async () => (await engine.snapshot()).states.get(sense.senseId).mastery;
    const {questions: [template]} = await engine.plan(bank, {unitIds: ["u"], senseIds: [sense.senseId], limit: 1, random: () => 0});
    for (let i = 0; i < 8; i++) {
      const skill = i === 6 ? "spelling" : "zh-en";
      const q = {...template, id: "old" + i, rootId: "old" + i, skill, ...(skill === "spelling" ? {options: []} : {})};
      await engine.quiz(q, respond(q, true), {sessionId: "o" + i, mode: "quiz", now: Date.UTC(2026, 0, i + 1)}, progress(i));
    }
    assert.equal(await level(), 3);
    assert.equal((await migrate()).paused, true);
    assert.equal((await migrate({forceEnable: true})).changed, true);
    assert.equal(await level(), 3);
  }
});

test("an unsure answer enters sense review, survives migration and backup, and never raises mastery", async () => {
  const {bank, source, data, rows} = createMockSenseData();
  const migrate = () => data.withSense(null, tx => migrateSenses(tx, bank, source));
  await migrate();
  const engine = senseReviewEngine(data, null), now = Date.parse("2026-04-01T02:00:00Z");
  const senseId = (await engine.snapshot()).catalog.words.find(w => w.wordId === "apple").senses[0].senseId;
  const {questions: [q]} = await engine.plan(bank, {unitIds: ["u"], senseIds: [senseId], limit: 1, random: () => 0});
  const {event, snapshot} = await engine.quiz(q, UNSURE, {sessionId: "s", mode: "自適應", now},
    {id: "s", unitId: "u", totalQuestions: 0, correctCount: 0});
  assert.deepEqual([snapshot.totalQuestions, snapshot.correctCount], [1, 0]);
  assert.equal(rows.at(-1).event.unsure, true);
  assert.deepEqual((await engine.adaptiveSummary([event])).up, []);
  const {state} = (await engine.query(bank, now)).items.find(i => i.sense.senseId === senseId);
  assert.ok(state.unresolvedMistake && state.mastery === 0 && state.wrongCount === 1);

  const session = await engine.start(bank, {mode: "daily", now});
  assert.equal(session.questions[0].senseId, senseId);
  const next = await engine.submit(session.questions[0].id, UNSURE, {now});
  await assert.rejects(engine.submit(session.questions[0].id, 0, {now}));
  const reopened = await senseReviewEngine(data, null).resume();
  assert.deepEqual(reopened.answers, next.answers);
  assert.equal(reopened.answers[0].unsure, true);
  assert.equal(reopened.questions[reopened.index].attempt, 1);
  await engine.abandon(session.id);
  assert.equal((await migrate()).changed, false);
  await data.withSense(null, async tx => {
    const backup = await tx.capture();
    const restored = parseSenseBackup(JSON.stringify(backup), tx.scope);
    assert.equal(readProjection(restored).events.filter(e => e.unsure).length, 2);
  });
});

test("a saved quiz rebuilds its score from the answers and follows an unchanged sense to a new catalog", async () => {
  const {bank, source, data} = createMockSenseData();
  await data.withSense(null, tx => migrateSenses(tx, bank, source));
  const engine = senseReviewEngine(data, null);
  const {questions, insights, mix, beforeStates} = await engine.plan(bank, {unitIds: ["u"], limit: 4, random: () => 0});
  const round = {id: "r", unitId: null, advanced: false, adaptive: true, senseMode: true, mixed: ["x", "u"], mixLimit: 4,
    reverse: false, questions, insights, mix, beforeStates};
  const plan = quizPlan(round, {title: "t"}), answers = [];
  assert.equal(plan.beforeStates.size, new Set(questions.map(q => q.senseId)).size);
  assert.equal(quizInProgress({plan, answers}), false);
  let score = {id: "r:1", unitId: "u", totalQuestions: 0, correctCount: 0};
  for (const [i, pick] of [o => !o.isCorrect, null, o => o.isCorrect].entries()) {
    const q = questions[i];
    const result = await engine.quiz(q, pick ? q.options.findIndex(pick) : UNSURE, {sessionId: "r", mode: "自適應"}, score);
    answers.push(result.event); score = result.snapshot;
  }
  assert.ok(quizInProgress({plan, answers}));
  const {catalog} = await engine.snapshot();
  const newer = {...catalog, map: {...catalog.map, generation: catalog.map.generation + 1}};
  const next = resumeQuiz({plan, answers}, bank, newer);
  assert.deepEqual([next.index, next.correctCount, next.mistakes.map(m => m.unsure)], [3, 1, [false, true]]);
  assert.deepEqual(next.scores.get("u"), score);
  assert.equal(next.questions[3].generation, newer.map.generation);
  assert.deepEqual({...next.questions[3], generation: 0}, {...questions[3], generation: 0});
  assert.deepEqual(next.events, answers);
  const wordId = questions[3].wordId;
  const without = words => ({...bank, words: words(bank.words)});
  assert.equal(resumeQuiz({plan, answers}, without(w => w.filter(x => x.id !== wordId)), catalog), null);
  assert.equal(resumeQuiz({plan, answers}, without(w => w.map(x => x.id === wordId ? {...x, unitId: "v"} : x)), catalog), null);
  const gone = {...catalog, words: catalog.words.map(w => ({...w, senses: w.senses.filter(s => s.senseId !== questions[3].senseId)}))};
  assert.equal(resumeQuiz({plan, answers}, bank, gone), null);
  // Changes to questions already answered do not matter.
  if (questions[0].wordId !== wordId) assert.ok(resumeQuiz({plan, answers}, without(w => w.filter(x => x.id !== questions[0].wordId)), catalog));
  assert.equal(quizInProgress({plan, answers: [...answers, answers[0]]}), false);
});

// A review of several senses that were answered wrong, then a changed bank.
async function reviewInProgress({answered = 1} = {}) {
  const mock = createMockSenseData(makeFixture());
  const {data, bank, source, rows, meta} = mock;
  await data.withSense(null, tx => migrateSenses(tx, bank, source));
  const engine = senseReviewEngine(data, null);
  const plan = await engine.plan(bank, {unitIds: ["u"], limit: 5, random: () => 0.3});
  for (const q of plan.questions)
    await engine.quiz(q, q.skill === "spelling" ? "zzz" : q.options.findIndex(o => !o.isCorrect), {sessionId: "seed", mode: "自適應"}, {id: "seed", unitId: "u", totalQuestions: 0, correctCount: 0});
  let session = await engine.start(bank, {mode: "smart", random: () => 0.3, retries: 0});
  assert.ok(session.questions.length >= 3);
  const right = q => q.skill === "spelling" ? q.english : q.options.findIndex(o => o.isCorrect);
  for (let i = 0; i < answered; i++) session = await engine.submit(session.questions[session.index].id, right(session.questions[session.index]));
  return {...mock, engine, session, right, stored: () => meta.find(r => r.id[2] === "session").value,
    edit: (wordId, change) => ({...bank, words: bank.words.map(w => w.id === wordId ? {...w, ...change(w)} : w)})};
}

test("an unfinished sense review goes on after unrelated bank changes", async () => {
  const {data, bank, source, rows, engine, session, right, setBank} = await reviewInProgress();
  const changed = {...bank, units: bank.units.map(u => ({...u, name: u.name + "新"})),
    words: [...bank.words, {id: "added", unitId: "u", english: "zebra", partOfSpeech: "n.", chineseMeanings: ["斑馬"], source: {material: "m", page: null}, verificationStatus: "unverified"}]};
  setBank(changed);
  let next = await engine.resume();
  assert.deepEqual(next.questions.map(q => q.id), session.questions.map(q => q.id));
  assert.equal(next.skipped.length, 0);
  const before = structuredClone(rows);
  while (next.status === "active") next = await engine.submit(next.questions[next.index].id, right(next.questions[next.index]));
  assert.deepEqual(rows.slice(0, before.length), before, "earlier answers are untouched");
  assert.equal(rows.length - before.length, session.questions.length - 1);
  assert.ok(rows.slice(before.length).every(r => r.event.isCorrect));
  assert.equal((await engine.finish(next.id)).firstAccuracy, 1);
  // The held migration still runs afterwards and keeps every answer bound.
  assert.equal((await data.withSense(null, tx => migrateSenses(tx, changed, source))).changed, true);
  assert.equal((await data.withSense(null, tx => tx.read())).bindings.filter(b => rows.some(r => r.id === b.eventId)).length, rows.length);
});

test("a changed question is left out of a sense review and the rest goes on", async () => {
  const {rows, engine, session, right, setBank, edit, stored} = await reviewInProgress();
  const target = session.questions[1], count = rows.length;
  const gone = session.questions.slice(1).filter(q => q.wordId === target.wordId).length;
  const states = (await engine.snapshot()).states;
  setBank(edit(target.wordId, () => ({chineseMeanings: ["完全不同"], senses: undefined})));
  // On screen when the bank changed: nothing is recorded for it.
  let next = await engine.submit(target.id, right(target));
  assert.equal(next.answers.length, 1);
  assert.equal(rows.length, count);
  assert.deepEqual((await engine.snapshot()).states.get(target.senseId), states.get(target.senseId));
  assert.equal(next.questions.length, session.questions.length - gone);
  assert.equal(next.initial, session.initial - gone);
  assert.deepEqual(next.skipped.map(s => s.senseId), session.questions.slice(1).filter(q => q.wordId === target.wordId).map(q => q.senseId));
  assert.deepEqual(stored(), next);
  assert.deepEqual(await engine.resume(), next);
  while (next.status === "active") next = await engine.submit(next.questions[next.index].id, right(next.questions[next.index]));
  assert.equal(rows.length, count + next.questions.length - 1);
  assert.ok(await engine.finish(next.id));
});

test("reopening a review leaves changed questions out without writing", async () => {
  const {rows, engine, session, setBank, edit, stored, bank, right} = await reviewInProgress({answered: 0});
  const [first] = session.questions, count = rows.length;
  setBank(edit(first.wordId, () => ({chineseMeanings: ["完全不同"], senses: undefined})));
  const opened = await engine.resume();
  assert.ok(opened.questions.every(q => q.wordId !== first.wordId));
  assert.deepEqual(stored(), session);
  const next = await engine.submit(opened.questions[0].id, right(opened.questions[0]));
  assert.equal(next.answers.length, 1);
  assert.equal(rows.length, count + 1);
  setBank(bank);
  assert.equal((await engine.resume()).answers.length, 1);
});

test("a review whose questions all changed can only be ended, and records nothing", async () => {
  const {rows, engine, session, setBank, bank, stored, right} = await reviewInProgress({answered: 0});
  const count = rows.length;
  setBank({...bank, words: bank.words.map(w => ({...w, chineseMeanings: ["新" + w.id], senses: undefined}))});
  assert.deepEqual(await engine.resume(), {id: session.id, status: "incompatible", bankChanged: true});
  assert.equal(await engine.submit(session.questions[0].id, right(session.questions[0])), null);
  assert.equal(stored(), null);
  assert.equal(rows.length, count);
});

test("a sense quiz during an unfinished review is recorded unless its question changed", async () => {
  const {rows, engine, setBank, bank, edit, right} = await reviewInProgress();
  const renamed = {...bank, units: bank.units.map(u => ({...u, name: "改名"}))};
  setBank(renamed);
  const {questions} = await engine.plan(renamed, {unitIds: ["u"], limit: 3, random: () => 0.6});
  const count = rows.length, [a, b] = questions;
  const score = {id: "q", unitId: "u", totalQuestions: 0, correctCount: 0};
  assert.equal((await engine.quiz(a, right(a), {sessionId: "q", mode: "自適應"}, score)).event.isCorrect, true);
  setBank(edit(b.wordId, () => ({chineseMeanings: ["完全不同"], senses: undefined})));
  await assert.rejects(engine.quiz(b, right(b), {sessionId: "q", mode: "自適應"}, score), {code: "bank-changed"});
  assert.equal(rows.length, count + 1);
});

test("choosing a word that is right by now is never recorded as wrong, even under a new ID", async () => {
  const {rows, engine, setBank, bank, stored} = await reviewInProgress({answered: 0});
  await engine.abandon();
  const daily = await engine.start(bank, {mode: "daily", random: () => 0.3});
  const q = daily.questions[0], wrong = q.options.findIndex(o => !o.isCorrect), option = q.options[wrong];
  assert.equal(q.skill, "zh-en");
  setBank({...bank, words: bank.words.map(w => w.id !== option.wordId ? w :
    {...w, id: "replaced", partOfSpeech: q.partOfSpeech, chineseMeanings: [q.meaning], senses: undefined})});
  const before = structuredClone(rows);
  await assert.rejects(engine.quiz(q, wrong, {sessionId: "q", mode: "自適應", upload: true}, {id: "q", unitId: "u", totalQuestions: 0, correctCount: 0}), {code: "bank-changed"});
  const next = await engine.submit(q.id, wrong);
  assert.deepEqual(rows, before);
  assert.equal(next.answers.length, 0);
  assert.ok(stored().questions.every(x => x.id !== q.id));
});

test("a word may gain an unrelated meaning while its question waits", async () => {
  const {data, source, rows, engine, session, right, setBank, edit} = await reviewInProgress();
  const target = session.questions[1];
  const changed = edit(target.wordId, w => ({chineseMeanings: [...w.chineseMeanings, "毫不相干"]}));
  setBank(changed);
  assert.deepEqual((await engine.resume()).questions, session.questions);
  const next = await engine.submit(target.id, right(target)), last = rows.at(-1);
  assert.equal(next.answers.length, 2);
  assert.ok(last.event.isCorrect);
  await engine.abandon(session.id);
  await data.withSense(null, tx => migrateSenses(tx, changed, source));
  const {bindings} = await data.withSense(null, tx => tx.read());
  assert.equal(bindings.find(b => b.eventId === last.id)?.senseId, target.senseId);
  // Not when the added meaning is one of the wrong options, or the asked one is no longer clear.
  const choice = session.questions.find(q => q.skill === "zh-en") ?? session.questions.find(q => q.options.length);
  const {senseQuestionCheck} = await import("../review-session.js");
  const {catalog} = await engine.snapshot();
  const reworded = edit(choice.wordId, w => ({chineseMeanings: w.chineseMeanings.map(m => m + "、毫不相干"), senses: undefined}));
  assert.ok(!senseQuestionCheck(reworded, catalog)(choice));
});

test("a saved sense quiz goes on without the questions that changed", async () => {
  const {engine, rows, bank, right, edit} = await reviewInProgress({answered: 0});
  const {questions} = await engine.plan(bank, {unitIds: ["u"], limit: 3, random: () => 0.6});
  const plan = quizPlan({id: "q", unitId: "u", advanced: false, adaptive: true, senseMode: true, mixed: null, mixLimit: null,
    reverse: false, questions}, {title: "t"});
  const {event} = await engine.quiz(questions[0], right(questions[0]), {sessionId: "q", mode: "自適應"}, {id: "q", unitId: "u", totalQuestions: 0, correctCount: 0});
  const {catalog} = await engine.snapshot(), changed = edit(questions[1].wordId, () => ({chineseMeanings: ["完全不同"], senses: undefined}));
  const next = resumeQuiz({plan, answers: [event]}, changed, catalog);
  assert.deepEqual(next.questions.map(q => q.id), [questions[0].id, questions[2].id]);
  assert.deepEqual([next.index, next.correctCount, next.newSkips, next.bankSkipped], [1, 1, 1, 1]);
  assert.deepEqual(next.plan, {...plan, questions: [plan.questions[0], plan.questions[2]]});
  assert.ok(quizInProgress({plan: next.plan, answers: [event]}));
  assert.equal(rows.at(-1).id, event.id);
});

test("a new review replaces only the unfinished one that was named", async () => {
  const {rows, engine, session, bank, stored, right} = await reviewInProgress();
  const count = rows.length, senseIds = [session.questions[0].senseId];
  const start = replacing => engine.start(bank, {mode: "drill", senseIds, replacing});
  const named = {code: "review-active", session: {id: session.id, mode: "smart", index: 1, total: session.questions.length}};
  await assert.rejects(start(), named);
  await assert.rejects(start("another"), named);
  assert.deepEqual(stored(), session);
  const next = await start(session.id);
  assert.equal(stored().id, next.id);
  assert.deepEqual([next.mode, next.index, rows.length], ["drill", 0, count], "earlier answers are kept");
  // A page still showing the old one can neither answer it nor end the new one.
  await assert.rejects(engine.submit(session.questions[1].id, right(session.questions[1])));
  await assert.rejects(engine.abandon(session.id));
  await assert.rejects(start(session.id), {session: {id: next.id, mode: "drill", index: 0, total: 1}});
  assert.equal(stored().id, next.id);
  // Ended elsewhere while the question was open: there is nothing left to end.
  await engine.abandon(next.id);
  assert.equal((await start(next.id)).status, "active");
});

test("the unfinished review stays when the new one cannot be made or saved", async () => {
  const {data, engine, session, bank, stored} = await reviewInProgress();
  assert.equal((await engine.start(bank, {mode: "drill", senseIds: ["s_" + "0".repeat(32)], replacing: session.id})).status, "empty");
  assert.deepEqual(stored(), session);
  const failing = senseReviewEngine({withSense: (e, action) => data.withSense(e, tx => action({...tx, put: async () => { throw Error("quota"); }}))}, null);
  await assert.rejects(failing.start(bank, {mode: "drill", senseIds: [session.questions[0].senseId], replacing: session.id}), /quota/);
  assert.deepEqual(stored(), session);
  assert.deepEqual((await engine.resume()).questions, session.questions);
});

test("reviews of either format replace each other in one write", async () => {
  const {data, engine, session, bank, stored} = await reviewInProgress();
  const old = reviewEngine({withRecords: (r, action) => data.withRecords(r, store => action({...store,
    mistakes: () => bank.words.map(w => ({wordId: w.id, missCount: 1, lastMissedAt: "2026-01-01T00:00:00.000Z"}))}))}, null);
  const legacy = replacing => old.start(bank, {mode: "drill", wordIds: [bank.words[0].id], fallback: "en-zh", replacing});
  await assert.rejects(legacy(), {code: "review-active", session: {id: session.id, mode: "smart", index: 1, total: session.questions.length}});
  const v1 = await legacy(session.id);
  assert.deepEqual([v1.version, v1.status, stored()], [1, "active", null]);
  assert.equal((await engine.activeSession()).id, v1.id);
  const start = replacing => engine.start(bank, {mode: "drill", senseIds: [session.questions[0].senseId], replacing});
  await assert.rejects(start(session.id), {session: {id: v1.id, mode: "drill", index: 0, total: v1.questions.length}});
  const v2 = await start(v1.id);
  assert.deepEqual([(await engine.activeSession()).id, await old.resume()], [v2.id, null]);
});

test("a review that replaces one from an older bank only asks what the bank still says", async () => {
  const {engine, session, setBank, edit} = await reviewInProgress();
  const [changedOne, kept] = [session.questions[1], session.questions.find(q => q.wordId !== session.questions[1].wordId)];
  const bank = edit(changedOne.wordId, () => ({chineseMeanings: ["完全不同"], senses: undefined}));
  setBank(bank);
  const next = await engine.start(bank, {mode: "drill", senseIds: [changedOne.senseId, kept.senseId], replacing: session.id});
  assert.deepEqual(next.questions.map(q => q.senseId), [kept.senseId]);
});

test("a word just missed in an ordinary quiz can be practised while an older review is unfinished", async () => {
  const {data, ordinary, meta, engine, session, bank, stored} = await reviewInProgress();
  const catalog = (await engine.snapshot()).catalog, before = new Set([...(await engine.snapshot()).states].filter(([, s]) => s.everWrong).map(([id]) => id));
  const word = catalog.words.find(w => w.kind === "word" && w.senses.length === 1 && !before.has(w.senses[0].senseId));
  const [sense] = word.senses, old = structuredClone(session);
  ordinary(recordAnswer({id: "plain", wordId: word.wordId, unitId: word.unitId, english: word.english, skill: "zh-en", attempt: 0,
    meaning: sense.meaningZh, partOfSpeech: sense.pos, options: [{wordId: "x", text: "x", isCorrect: false}, {wordId: word.wordId, text: word.english, isCorrect: true}]},
    0, {sessionId: "round", mode: "基礎"}));
  const written = JSON.stringify(meta), options = {mode: "drill", senseIds: [sense.senseId]};
  const targets = [{wordId: word.wordId, senseId: sense.senseId}, {wordId: "gone", senseId: null}];
  assert.deepEqual(await engine.askable(bank, {mode: "drill", targets}), {covered: [0], leftOut: [{index: 1, reason: "gone"}]});
  assert.equal(JSON.stringify(meta), written, "looking writes nothing");
  await assert.rejects(engine.start(bank, options), {code: "review-active"});
  assert.deepEqual(stored(), old);
  const next = await engine.start(bank, {...options, replacing: session.id});
  assert.deepEqual([next.status, next.questions.map(q => q.senseId)], ["active", [sense.senseId]]);
  const q = next.questions[0];
  const after = await engine.submit(q.id, q.options.findIndex(o => o.isCorrect));
  assert.equal(after.status, "completed", "and answered");
  assert.equal((await engine.snapshot()).states.get(sense.senseId).wrongCount, 1);
});
