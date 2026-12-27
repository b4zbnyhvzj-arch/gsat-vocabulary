import test from "node:test";
import assert from "node:assert/strict";
import {makeFixture} from "./sense-fixtures.mjs";
import {exportRow,recordAnswer,readEvent,senseSkillKey} from "../learning-record.js";
import {BANK_STORAGE_KEY} from "../bank.js";
import {STORAGE_KEY} from "../storage.js";
import {RESTORE_REVISION} from "../learning-data.js";
import {migrateSenses,parseSenseBackup,readProjection,rollbackSenseMigration} from "../sense-migration.js";

function question(catalog) {
  const [word,...others]=catalog.words;
  const sense=word.senses[0];
  return {id:"ctx",rootId:"ctx",wordId:word.wordId,senseId:sense.senseId,
    unitId:word.unitId,meaning:sense.meaningZh,skill:"context-sense",partOfSpeech:sense.pos,
    prompt:sense.examples[0].sentence,exampleId:"home",attempt:0,generation:catalog.map.generation,
    options:[word,...others.slice(0,3)].map((w,i)=>({wordId:w.wordId,senseId:w.senses[0].senseId,
      text:w.senses[0].meaningZh,isCorrect:i===0}))};
}

test("context answers preserve selected IDs, reject missing evidence and keep 15-column rows",()=>{
  const q=question(makeFixture().input.catalog);
  const context={sessionId:"s",mode:"基礎"};
  for (const i of [0,1]) {
    const event=recordAnswer(q,i,context);
    assert.equal(event.evidence.selectedSenseId,q.options[i].senseId);
    assert.equal(readEvent({id:q.id,event}),event);
    assert.equal(exportRow(event).length,15);
    assert.equal(senseSkillKey(q.senseId,q.skill),JSON.stringify([q.senseId,q.skill]));
    event.evidence.generation=0;
    assert.equal(readEvent({id:q.id,event}),null);
  }
  assert.throws(()=>recordAnswer({...q,exampleId:null},0,context));
  assert.throws(()=>recordAnswer({...q,senseId:"bad"},1,context));
  assert.throws(()=>recordAnswer(q,4,context));
});

function mock() {
  const {bank,source,input}=makeFixture();
  const scope={environment:"DEV",sourceKey:"fixture",origin:"local"};
  const guard={revision:null,epoch:0,sequence:2,bankToken:JSON.stringify(bank)};
  const meta=[];
  const rows=input.events.map(e=>({id:e.id,row:exportRow(e),pending:1,...(e.version===2?{event:e}:{})}));
  const raw={[BANK_STORAGE_KEY]:guard.bankToken,[STORAGE_KEY]:null,[RESTORE_REVISION]:null};
  const tx={scope,guard,load:async()=>null,metadata:async()=>structuredClone(meta),
    capture:async()=>structuredClone({schemaVersion:1,format:"gsat-sense-private",scope,revision:null,
      createdAt:new Date().toISOString(),sequence:guard.sequence,epoch:guard.epoch,raw,rows,
      meta:[{id:["review-v1","","sequence"],value:guard.sequence},...meta.filter(r=>r.id[2]!=="backup")],
      map:meta.find(r=>r.id[2]==="generation" && r.id[3]===String(meta.find(m=>m.id[2]==="head")?.value.generation))?.value.map ?? null}),
    put:async entries=>{
      for (const r of entries) {
        const i=meta.findIndex(m=>JSON.stringify(m.id)===JSON.stringify(r.id));
        if (i>=0) meta.splice(i,1);
        meta.push(structuredClone(r));
        if (r.id[2]==="head") guard.epoch=r.value.epoch;
      }
    }};
  return {tx,bank,source,rows,meta};
}

test("migration is idempotent, retains unresolved v1 and binds exact v2 once",async()=>{
  const {tx,bank,source,meta}=mock();
  const first=await migrateSenses(tx,bank,source);
  assert.deepEqual(await migrateSenses(tx,bank,source),{...first,changed:false});
  assert.equal(meta.length,4);
  const backup=await tx.capture();
  const view=readProjection(parseSenseBackup(JSON.stringify(backup),tx.scope));
  assert.deepEqual(view.bindings.map(b=>b.eventId),["q0","q1"]);
  assert.deepEqual(view.legacy[0].eventIds,["old"]);
  assert.equal(view.legacy[0].missCount,1);
  assert.throws(()=>parseSenseBackup(JSON.stringify(backup),{...tx.scope,environment:"PROD"}));
  backup.rows.pop();
  assert.throws(()=>parseSenseBackup(JSON.stringify(backup),tx.scope));
});

test("rollback disables projection, keeps subsequent answers and reuses original IDs",async()=>{
  const {tx,bank,source,rows}=mock();
  const first=await migrateSenses(tx,bank,source);
  const before=readProjection(await tx.capture());
  const q=question(before.catalog);
  const event={...recordAnswer(q,1,{sessionId:"x",mode:"基礎"}),order:++tx.guard.sequence};
  rows.push({id:q.id,event,row:exportRow(event),pending:0});
  const rollback=await rollbackSenseMigration(tx,first.backupId);
  assert.equal(rollback.epoch,2);
  assert.equal((await rollbackSenseMigration(tx,first.backupId)).changed,false);
  assert.equal(readProjection(await tx.capture()).catalog,null);
  assert.equal((await migrateSenses(tx,bank,source)).changed,false);
  assert.equal(readProjection(await tx.capture()).catalog,null);
  await migrateSenses(tx,bank,source,{forceEnable:true});
  const after=readProjection(await tx.capture());
  assert.equal(after.events.length,4);
  assert.equal(after.bindings.at(-1).senseId,q.senseId);
  assert.equal(after.catalog.words[0].senses[0].senseId,q.senseId);
  await assert.rejects(rollbackSenseMigration(tx,first.backupId));
});

test("backup storage failure or damaged readback prevents migration",async()=>{
  const {tx,bank,source,meta}=mock();
  tx.put=async()=>{throw Error("quota");};
  await assert.rejects(migrateSenses(tx,bank,source),/quota/);
  tx.put=async()=>{};
  await assert.rejects(migrateSenses(tx,bank,source));
  assert.deepEqual(meta,[]);
});

// Opt in with SENSE_BROWSER=1. Two disposable profiles simulate a private
// transfer within one origin. No app page, credentials or network services.
async function browserRun(makeQuestion,serialized) {
  const {makeFixture}=await import("/tests/sense-fixtures.mjs");
  const {createLearningData}=await import("/learning-data.js");
  const {recordAnswer}=await import("/learning-record.js");
  const {migrateSenses,restoreSenseBackup,rollbackSenseMigration}=await import("/sense-migration.js");
  const {historyRows,pendingCount,heldCount,loadReview,readSenseMeta,writeSenseMeta}=await import("/attempts.js");
  const {bank,source,input}=makeFixture();
  const studyRows=JSON.stringify([["address",["address","","","","",null,null,"n. [ˈædrɛs]; v. [əˈdrɛs]"]]]);
  const data=createLearningData(localStorage,navigator.locks);
  const run=action=>data.withSense(null,action);
  const check=(v,n)=>{if(!v) throw Error(n);};
  const rejects=async fn=>{try {await fn();} catch {return;} throw Error("expected rejection");};
  if (serialized) {
    // Fail after staging in IndexedDB but before publishing the new revision.
    const failing=createLearningData({
      getItem:key=>localStorage.getItem(key),removeItem:key=>localStorage.removeItem(key),
      setItem:(key,value)=>{
        if (key==="gsat-vocabulary:restore-revision:v1") throw Error("quota");
        localStorage.setItem(key,value);
      }
    },navigator.locks);
    await rejects(()=>failing.withSense(null,tx=>restoreSenseBackup(tx,serialized)));
    check((await data.open()).revision===null && !(await historyRows()).length,"retry failed stage");
    const revision=await run(tx=>restoreSenseBackup(tx,serialized));
    check(JSON.parse(localStorage["gsat:sheets-kinds:v1"])[0][1]==="片語","restored G");
    check(localStorage["gsat:sheets-study:v1"]===studyRows,"restored phonetics");
    check((await data.readCursor("u")).id==="address","reading cursor");
    check(revision && (await data.open()).revision===revision,"revision");
    check((await historyRows()).every(r=>r.revision===revision && r.pending===0),"no upload");
    check((await run(tx=>tx.read())).bindings.length===2,"restored evidence");
    await rejects(()=>run(tx=>restoreSenseBackup(tx,serialized)));
    return "ok";
  }
  localStorage["gsat-vocabulary:bank:v1"]=JSON.stringify(bank);
  localStorage["device"]="secret";
  localStorage["gsat:sheets-kinds:v1"]=JSON.stringify([["look up","片語"]]);
  localStorage["gsat:sheets-study:v1"]=studyRows;
  await data.saveCursor(null,"u",{id:"address",hidden:true,auto:false});
  const schedule=()=>({due:123});
  await data.withRecords(null,store=>store.commit({event:input.events[1],upload:true,schedule}));
  const old=await run(tx=>tx.guard);
  const first=await run(tx=>migrateSenses(tx,bank,source));
  await rejects(()=>data.withSense(old,()=>{}));
  await rejects(()=>writeSenseMeta(old,[]));
  const guard=await run(tx=>tx.guard);
  const q=makeQuestion((await run(tx=>tx.read())).catalog);
  const event=recordAnswer(q,1,{mode:"基礎",sessionId:"s"});
  const invalid={...event,prompt:"unapproved example"};
  await rejects(()=>data.withSense(guard,tx=>tx.commit({event:invalid,schedule,sense:{guard}})));
  check((await historyRows()).length===1 && (await run(tx=>tx.guard)).sequence===1,"abort entire transaction");
  await data.withSense(guard,tx=>tx.commit({event,upload:true,schedule,
    sense:{guard,prior:null,session:{status:"completed"}}}));
  await rejects(()=>data.withSense(guard,()=>{}));
  // The queued answer is spelling, which waits on this device.
  check((await historyRows()).length===2 && await pendingCount()===0 && await heldCount()===1,"outbox");
  check(await loadReview(null)===null,"legacy session");
  const meta=await readSenseMeta(null);
  check(meta.some(r=>r.id[2]==="session") && meta.some(r=>r.id[2]==="schedule"),"atomic metadata");
  check(!meta.some(r=>r.id[2]==="backup") && !(await run(tx=>tx.metadata())).some(r=>r.id[2]==="backup"),"backup on hot path");
  const backup=JSON.stringify(await run(tx=>tx.capture()));
  check(!backup.includes("secret"),"credentials");
  const frame=document.createElement("iframe");
  // about:blank shares storage but location.origin is "null", which would
  // correctly fail the private-backup origin guard across these two clients.
  frame.src="/peer";
  await new Promise(resolve=>{frame.onload=resolve; document.body.append(frame);});
  const peer=frame.contentWindow;
  const other=await peer.Function("return import('/learning-data.js')")();
  const tabB=other.createLearningData(peer.localStorage,peer.navigator.locks);
  const ensure=()=>tabB.withSense(null,tx=>migrateSenses(tx,bank,source));
  for(let i=0;i<6;i++){
    const again=await ensure();
    check(!again.changed && again.generation===first.generation && again.epoch===first.epoch,"migration churn");
    const next=recordAnswer({...q,id:"next"+i,rootId:"next"+i},0,{mode:"quiz",sessionId:"r"+i});
    await run(tx=>tx.commit({event:next,schedule,sense:{guard:tx.guard}}));
  }
  await data.withRecords(null,store=>store.commit({event:input.events[2],schedule}));
  check(!(await ensure()).changed,"legacy answer triggered a rebuild");
  check((await run(tx=>tx.read())).bindings.some(b=>b.eventId==="q1"),"missing incremental binding");
  check((await readSenseMeta(null,{includeBackups:true})).filter(r=>r.id[2]==="backup").length===1,"backup growth");
  const {senseReviewEngine,reviewEngine}=await import("/review.js");
  const a=senseReviewEngine(data,null), b=senseReviewEngine(tabB,null), legacy=reviewEngine(data,null);
  await a.snapshot();
  await b.confirm(q.senseId,true);
  check((await a.snapshot()).states.get(q.senseId).familiar,"stale decision cache");
  const daily=await a.start(bank,{mode:"daily"});
  check(daily.initial===2 && (await b.activeSession()).version===2,"daily session");
  await rejects(()=>legacy.start(bank));
  check(!(await ensure()).changed,"active session changed generation");
  const question=daily.questions[0];
  await a.submit(question.id,question.options.findIndex(o=>o.isCorrect));
  check((await b.resume()).index===1,"peer resume");
  await b.abandon(daily.id);
  const oldReview=await legacy.start(bank,{skill:"spelling",limit:1});
  check((await b.activeSession()).version===1,"legacy detection");
  await rejects(()=>b.start(bank));
  await legacy.abandon(oldReview.id);
  await run(tx=>rollbackSenseMigration(tx,first.backupId));
  check(!(await ensure()).changed && !(await run(tx=>tx.read())).catalog,"automatic rollback reversal");
  check((await historyRows()).length===10,"preserve after rollback");
  const restore=()=>run(tx=>migrateSenses(tx,bank,source,{forceEnable:true}));
  const original=await restore();
  source.approved[0].importance=0.4;
  const changed=await ensure();
  await run(tx=>rollbackSenseMigration(tx,changed.backupId));
  const paused=await ensure();
  check(paused.paused && !paused.changed && paused.backupId==="" &&
    paused.generation===original.generation,"peer rebuilt rolled-back catalog");
  check((await run(tx=>tx.getMeta("head"))).autoMigrationPaused===true,"missing persistent pause");
  check((await restore()).changed && !(await ensure()).paused,"manual re-enable");
  return backup;
}

if (process.env.SENSE_BROWSER==="1") test("Chrome IDB transactions, stale guards, rollback and private restore",async()=>{
  const {createServer}=await import("node:http");
  const {spawn}=await import("node:child_process");
  const {readFileSync,mkdtempSync,rmSync}=await import("node:fs");
  const {tmpdir}=await import("node:os");
  const {join}=await import("node:path");
  const {once}=await import("node:events");
  let done,serialized=null;
  const server=createServer(async(req,res)=>{
    if (req.url==="/peer") {
      res.setHeader("Content-Type","text/html");
      res.end("<body></body>");
    } else if (req.url==="/") {
      res.setHeader("Content-Type","text/html; charset=utf-8");
      res.end('<body><script type="module">('+browserRun.toString()+')('+question.toString()+','+
        JSON.stringify(serialized)+').then(body=>fetch("/ok",{method:"POST",body}),e=>fetch("/fail",{method:"POST",body:e.stack}))</script>');
    } else if (req.url==="/ok" || req.url==="/fail") {
      let body="";
      for await (const chunk of req) body+=chunk;
      res.end();
      if (req.url==="/ok") done.resolve(body); else done.reject(Error(body));
    } else if (/^\/(?:[a-z-]+\.js|tests\/sense-fixtures\.mjs)$/.test(req.url)) {
      res.setHeader("Content-Type","text/javascript");
      res.end(readFileSync(new URL(".."+req.url,import.meta.url)));
    } else res.writeHead(404).end();
  });
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  try {
    for (let i=0;i<2;i++) {
      done=Promise.withResolvers();
      const profile=mkdtempSync(join(tmpdir(),"sense-test-"));
      const chrome=spawn(process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        ["--headless","--disable-background-networking","--no-first-run","--user-data-dir="+profile,
          "http://127.0.0.1:"+server.address().port],{stdio:"ignore"});
      chrome.on("error",done.reject);
      const timer=setTimeout(()=>done.reject(Error("browser timeout")),20000);
      try {serialized=await done.promise;}
      finally {
        clearTimeout(timer);
        if (chrome.pid && chrome.exitCode===null) {chrome.kill();await once(chrome,"exit");}
        rmSync(profile,{recursive:true,force:true,maxRetries:3});
      }
    }
    assert.equal(serialized,"ok");
  } finally { server.close();server.closeAllConnections(); }
});

test("changed source creates a new generation, rollback recovers the prior projection",async()=>{
  const {tx,bank,source}=mock();
  const prior=await migrateSenses(tx,bank,source);
  source.approved[0].importance=0.4;
  const next=await migrateSenses(tx,bank,source);
  assert.equal(next.generation,2);
  assert.equal(readProjection(await tx.capture()).catalog.words[0].senses[0].importance,0.4);
  const reverted=await rollbackSenseMigration(tx,next.backupId);
  assert.equal(reverted.generation,prior.generation);
  assert.equal(readProjection(await tx.capture()).catalog.words[0].senses[0].importance,0.8);
});

test("reject remapped evidence, malformed private fields and missing identity generations",async()=>{
  const {tx,bank,source,meta}=mock();
  await migrateSenses(tx,bank,source);
  const backup=await tx.capture();
  backup.meta.find(r=>r.id[2]==="binding").value[0].senseId=backup.map.entries[1].senseId;
  assert.throws(()=>parseSenseBackup(JSON.stringify(backup),tx.scope));
  const invalid=await tx.capture();
  invalid.raw.device="key";
  assert.throws(()=>parseSenseBackup(JSON.stringify(invalid),tx.scope));
  meta.splice(meta.findIndex(r=>r.id[2]==="generation"),1);
  await assert.rejects(migrateSenses(tx,bank,source));
});

test("rollback pauses automatic migration across generations until explicit re-enable",async()=>{
  for(const resumeOriginal of [false,true]){
    const {tx,bank,source,meta}=mock();
    const a=await migrateSenses(tx,bank,source);
    const bSource=structuredClone(source);
    bSource.approved[0].importance=0.4;
    const b=await migrateSenses(tx,bank,bSource);
    assert.equal(b.generation,2);
    const rolled=await rollbackSenseMigration(tx,b.backupId);
    const before=structuredClone(meta);
    for(const src of [bSource,source,bSource]){
      assert.deepEqual(await migrateSenses(tx,bank,src),{
        generation:a.generation,epoch:rolled.epoch,backupId:"",changed:false,paused:true
      });
    }
    assert.deepEqual(meta,before);
    assert.equal(readProjection(await tx.capture()).catalog.words[0].senses[0].importance,0.8);
    const chosen=resumeOriginal?source:bSource;
    const resumed=await migrateSenses(tx,bank,chosen,{forceEnable:true});
    assert.equal(resumed.changed,true);
    assert.ok(resumed.generation>b.generation);
    assert.deepEqual(await migrateSenses(tx,bank,chosen),{...resumed,changed:false});
    assert.equal(readProjection(await tx.capture()).catalog.words[0].senses[0].importance,resumeOriginal?0.8:0.4);
  }
});
