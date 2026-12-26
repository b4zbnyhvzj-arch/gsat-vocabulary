import test from "node:test";
import assert from "node:assert/strict";
import {makeFixture} from "./sense-fixtures.mjs";
import {BANK_STORAGE_KEY} from "../bank.js";
import {STORAGE_KEY, createStudyStorage} from "../storage.js";
import {RESTORE_REVISION} from "../learning-data.js";
import {exportRow, senseSkillKey} from "../learning-record.js";
import {migrateSenses, readProjection, rollbackSenseMigration, parseSenseBackup} from "../sense-migration.js";
import {reviewEngine,senseReviewEngine} from "../review.js";

function createMockSenseData() {
  const {bank, source} = makeFixture();
  // Add a second noun sense on "address" so multi-sense card aggregation is testable with noun distractors.
  const addr = bank.words.find(w => w.id === "address");
  addr.chineseMeanings = [...addr.chineseMeanings, "演說"];
  addr.senses = [...(addr.senses ?? []), {partOfSpeech: "n.", meaning: "演說"}];
  const scope = {environment: "DEV", sourceKey: "fixture", origin: "local"};
  const meta = [];
  const rows = [];
  let studyRaw = null;
  const bankRaw = JSON.stringify(bank);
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
      load:async()=>legacy,save:async s=>{legacy=s;},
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
        put: async entries => {
          for (const r of entries) {
            const idx = meta.findIndex(m => JSON.stringify(m.id) === JSON.stringify(r.id));
            if (idx >= 0) meta.splice(idx, 1);
            meta.push(structuredClone(r));
            if (r.id[2] === "head") epoch = r.value.epoch;
          }
        },
        commit: async ({event, snapshot, alias, upload, schedule, sense}) => {
          assert.ok(sense && sense.guard.sequence === sequence);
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
          if (headIdx >= 0) meta[headIdx].value = {...meta[headIdx].value, sequence: order};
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
  return {data, bank, source, rows, scope, meta};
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
  assert.deepEqual(levels,[0,0,1,1,1,2,2,2,3]);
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
    assert.deepEqual(levels,[0,0,1,1,1,2,2,2,3]);
  }
});
