import test from "node:test";
import assert from "node:assert/strict";
import {makeFixture} from "./sense-fixtures.mjs";
import {BANK_STORAGE_KEY} from "../bank.js";
import {STORAGE_KEY} from "../storage.js";
import {RESTORE_REVISION} from "../learning-data.js";
import {exportRow,recordAnswer} from "../learning-record.js";
import {SENSE_RENAMES,makeFingerprint,reconcileCatalog,resolveEvent} from "../sense-model.js";
import {migrateSenses,parseSenseBackup,readProjection,rollbackSenseMigration} from "../sense-migration.js";
import {replaySenses} from "../sense-mastery.js";

// english, part of speech read from column F, old cell, new cell.
const CELLS = [
  ["torment","v.","(尤指精神上的) 折磨；痛苦","(尤指精神上的) 折磨；使痛苦"],
  ["concerning","prep.","關於；令人擔憂的（形容詞）","關於；adj. 令人擔憂的"],
  ["instruct","v.","指示；教授（知識或技能）；告知","指示；教授（知識或技能）；（正式）告知"],
  ["intend","v.","打算；意圖；預期","打算；意圖；預定"],
  ["worldwide","adj.","全世界的；在全世界","全世界的；adv. 在全世界"],
  ["preserve","v.","保存；n. 保護區；醃漬食品","保存；n. 保護區；果醬、水果蜜餞"],
  ["transport","v.","運送；n. 運輸工具；使欣喜若狂（v.）","運送；使欣喜若狂；n. 運輸工具"],
  ["freezing","adj.","僵住不動的（語境）；adj. 極冷的；結冰的","v. 僵住不動；adj. 極冷的；結冰的"],
  ["facility","n.","設施；能力、天賦；方便性","設施；能力、天賦；輕易、流暢"]
];
const DELETED = [
  ["ambiguous","adj.","模稜兩可的；含糊地","模稜兩可的"],
  ["delicate","adj.","精細的；小心謹慎地；脆弱易損的","精細的；脆弱易損的"],
  ["intimate","adj.","親密的；親密地；v. 暗示；n. 密友","親密的；v. 暗示；n. 密友"]
];

function banks(cells = CELLS) {
  const {bank,source} = makeFixture();
  const plain = bank.words.slice(1,6);
  const make = i => ({...bank,quizSettings:{wordSettings:{},excludedPairs:[]},words:[...cells.map(row=>({
    ...plain[0],id:row[0],english:row[0],partOfSpeech:row[1],chineseMeanings:[row[i]],
    ...(row[1]==="v." ? {verbForms:{base:row[0],past:row[0]+"ed",pastParticiple:row[0]+"ed"}} : {})})),...plain]});
  const before = make(2), after = make(3);
  Object.assign(source,{complete:false,approved:[],content:{},aliases:new Map(before.words.map(w=>[w.id,w.id]))});
  return {before,after,source};
}
const senses = (catalog,id) => catalog.words.find(w=>w.wordId===id).senses;
const byLabel = (catalog,id) => new Map(senses(catalog,id).map(s=>[s.pos+s.meaningZh,s.senseId]));
const allIds = catalog => catalog.words.flatMap(w=>w.senses.map(s=>s.senseId)).sort();

// v0.17.0 kept unlabelled glosses of one part of speech as a single sense.
function mergedMap(bank,source) {
  let n = 0;
  const split = reconcileCatalog(bank,source,null), entries = [];
  for (const w of split.words) {
    const groups = new Map();
    for (const s of w.senses) groups.set(s.pos,[...(groups.get(s.pos) ?? []),s.meaningZh]);
    for (const [pos,list] of groups) entries.push({wordId:w.wordId,senseId:"s_"+(++n).toString(16).padStart(32,"a"),
      externalIds:[],exampleIds:[],importanceSource:null,state:"active",
      fingerprints:[makeFingerprint(source.sourceKey,w.wordId,pos,list.join("；"))]});
  }
  return {...split.map,entries};
}

test("listed rewordings keep every sense ID, rerun cleanly and revert",()=>{
  const {before,after,source} = banks();
  const old = reconcileCatalog(before,source,null);
  const next = reconcileCatalog(after,source,old.map);
  assert.equal(next.conflicts.length,0);
  assert.deepEqual(allIds(next),allIds(old));
  assert.equal(SENSE_RENAMES.length,CELLS.length);
  for (const [english,pos,gloss,newPos,newGloss] of SENSE_RENAMES) {
    const id = byLabel(old,english).get(pos+gloss);
    assert.ok(id,english);
    assert.equal(byLabel(next,english).get(newPos+newGloss),id,english);
    for (const s of senses(next,english)) if (s.senseId!==id)
      assert.equal(byLabel(old,english).get(s.pos+s.meaningZh),s.senseId);
  }
  const again = reconcileCatalog(after,source,next.map);
  assert.deepEqual(again.words,next.words);
  assert.deepEqual(again.map.entries,next.map.entries);
  const reverted = reconcileCatalog(before,source,next.map);
  assert.deepEqual(reverted.words,old.words);
  assert.equal(reverted.conflicts.length,0);
});

test("a device that already left the new wording pending recovers its old sense",()=>{
  const {before,after,source} = banks();
  const old = reconcileCatalog(before,source,null);
  const stuck = structuredClone(old.map);
  for (const [english,pos,gloss] of SENSE_RENAMES) {
    const id = byLabel(old,english).get(pos+gloss);
    stuck.entries.find(e=>e.senseId===id).state = "pending";
    stuck.pending.push({wordId:english,candidate:{},possibleIds:[id],reason:"ambiguous-identity"});
  }
  const next = reconcileCatalog(after,source,stuck);
  assert.equal(next.conflicts.length,0);
  assert.deepEqual(allIds(next),allIds(old));
  assert.ok(next.map.entries.every(e=>e.state==="active"));
});

test("unlisted wording, another word and a wording still on the Sheet are never merged",()=>{
  const {before,source} = banks([["intend","v.","打算；預期"],["apple2","v.","打算；預期"]]);
  const old = reconcileCatalog(before,source,null);
  const edit = (id,gloss) => {
    const bank = structuredClone(before);
    bank.words.find(w=>w.id===id).chineseMeanings = [gloss];
    return reconcileCatalog(bank,source,old.map);
  };
  for (const [id,gloss] of [["intend","打算；期待"],["apple2","打算；預定"]]) {
    const next = edit(id,gloss);
    assert.equal(next.conflicts.length,1);
    assert.equal(senses(next,id).length,1);
  }
  const both = edit("intend","打算；預期；預定");
  assert.equal(both.conflicts.length,0);
  assert.equal(byLabel(both,"intend").get("v.預期"),byLabel(old,"intend").get("v.預期"));
  assert.ok(!allIds(old).includes(byLabel(both,"intend").get("v.預定")));
});

test("v0.17.0 merged senses follow both rewordings and deletions, with lineage",()=>{
  const {before,after,source} = banks([...CELLS,...DELETED]);
  const map = mergedMap(before,source);
  const next = reconcileCatalog(after,source,map);
  assert.equal(next.conflicts.length,0);
  for (const w of next.words) assert.equal(w.kind,"word",w.english);
  for (const e of map.entries.filter(e=>JSON.parse(e.fingerprints[0])[3].includes(";"))) {
    const now = next.map.entries.find(x=>x.senseId===e.senseId);
    assert.equal(now.state,"retired");
    assert.ok(now.splitInto.length);
    assert.ok(!allIds(next).includes(e.senseId));
  }
  const again = reconcileCatalog(after,source,next.map);
  assert.deepEqual(again.map.entries,next.map.entries);
});

// Answer every reworded sense, restore the old cells, and compare identities.
function assertRestores(catalog,before,after,source,name) {
  const events = [];
  const answer = (current,english,pos,gloss) => {
    const sense = senses(current,english).find(s=>s.pos===pos && s.meaningZh===gloss);
    assert.ok(sense,name+" "+english+" "+gloss);
    const id = "r"+events.length;
    events.push({...recordAnswer({id,wordId:english,unitId:"u",meaning:gloss,english,skill:"spelling",
      partOfSpeech:pos,attempt:0},events.length%2 ? english : "zzz",
      {sessionId:id,mode:"基礎",now:Date.parse("2026-12-26T05:00:00Z")+events.length}),order:events.length+1});
    return sense.senseId;
  };
  const replay = current => {
    const bindings = events.map(e=>resolveEvent(e,current));
    assert.ok(bindings.every(Boolean),name);
    return {bindings,states:replaySenses({catalog:current,events,bindings,decisions:[]})};
  };
  const ids = SENSE_RENAMES.map(([english,,,pos,gloss])=>answer(catalog,english,pos,gloss));
  const was = replay(catalog);
  const restored = reconcileCatalog(before,source,catalog.map);
  assert.equal(restored.conflicts.length,0,name);
  assert.deepEqual(allIds(restored),allIds(catalog),name);
  assert.deepEqual(restored.words.map(w=>w.senses.length),reconcileCatalog(before,source,null).words.map(w=>w.senses.length));
  SENSE_RENAMES.forEach(([english,pos,gloss],i)=>
    assert.equal(byLabel(restored,english).get(pos+gloss),ids[i],name+" "+english));
  const now = replay(restored);
  assert.deepEqual(now.bindings,was.bindings);
  assert.deepEqual([...now.states].sort(),[...was.states].sort());
  // Answers under the restored wording continue the same history, and so does
  // applying the rewording again.
  SENSE_RENAMES.forEach(([english,pos,gloss],i)=>assert.equal(answer(restored,english,pos,gloss),ids[i]));
  const again = reconcileCatalog(after,source,restored.map);
  assert.equal(again.conflicts.length,0,name);
  assert.deepEqual(again.words,catalog.words);
  const final = replay(again);
  for (const id of ids) assert.equal(final.states.get(id).history.length,2,name);
}

test("restoring the old cells keeps IDs and answers on every upgrade path",()=>{
  const {before,after,source} = banks();
  const merged = mergedMap(before,source);
  // An older release left every candidate of a merged sense pending.
  const stuck = structuredClone(merged);
  for (const e of stuck.entries) if (CELLS.some(([id])=>id===e.wordId)) {
    e.state = "pending";
    stuck.pending.push({wordId:e.wordId,candidate:{},possibleIds:[e.senseId],reason:"ambiguous-identity"});
  }
  // An older release met the new cells first and never saw the old wording.
  const unaware = structuredClone(reconcileCatalog(after,source,null).map);
  for (const e of unaware.entries) e.fingerprints.length = 1;
  for (const [name,prior] of [["split",reconcileCatalog(before,source,null).map],["merged",merged],
    ["stuck",stuck],["fresh",null],["unaware",unaware]])
    assertRestores(reconcileCatalog(after,source,prior),before,after,source,name);
});

test("an old wording owned by another sense is never taken over",()=>{
  const {before,after,source} = banks([["intend","v.","打算；預期；預定","打算；預定"]]);
  const old = reconcileCatalog(before,source,null);
  const next = reconcileCatalog(after,source,old.map);
  assert.equal(byLabel(next,"intend").get("v.預定"),byLabel(old,"intend").get("v.預定"));
  assert.deepEqual(reconcileCatalog(before,source,next.map).words,old.words);
});

test("deleting a gloss leaves the other senses alone and restoring it brings back its ID",()=>{
  const {before,after,source} = banks(DELETED);
  const old = reconcileCatalog(before,source,null);
  const next = reconcileCatalog(after,source,old.map);
  assert.equal(next.conflicts.length,0);
  for (const [id] of DELETED) {
    assert.equal(senses(next,id).length,senses(old,id).length-1);
    for (const s of senses(next,id)) assert.equal(byLabel(old,id).get(s.pos+s.meaningZh),s.senseId);
  }
  assert.deepEqual(reconcileCatalog(before,source,next.map).words,old.words);
});

test("migration keeps bindings and mastery across a rewording, a rerun and a restored cell",async()=>{
  const {before,after,source} = banks();
  const scope = {environment:"DEV",sourceKey:"fixture",origin:"local"}, meta = [], rows = [];
  let bank = before, epoch = 0, sequence = 0;
  const tx = {scope,get guard(){return {revision:null,epoch,sequence,bankToken:JSON.stringify(bank)};},
    load:async()=>null,metadata:async()=>structuredClone(meta),
    capture:async()=>{
      const head = meta.find(r=>r.id[2]==="head")?.value;
      return structuredClone({schemaVersion:1,format:"gsat-sense-private",scope,revision:null,
        createdAt:new Date().toISOString(),sequence,epoch,rows,
        raw:{[BANK_STORAGE_KEY]:JSON.stringify(bank),[STORAGE_KEY]:null,[RESTORE_REVISION]:null},
        meta:[{id:["review-v1","","sequence"],value:sequence},...meta.filter(r=>r.id[2]!=="backup")],
        map:meta.find(r=>r.id[2]==="generation" && r.id[3]===String(head?.generation))?.value.map ?? null});
    },
    put:async entries=>{for (const r of entries) {
      const i = meta.findIndex(m=>JSON.stringify(m.id)===JSON.stringify(r.id));
      if (i>=0) meta.splice(i,1);
      meta.push(structuredClone(r));
      if (r.id[2]==="head") epoch = r.value.epoch;
    }}};
  const answer = (id,english,sense,ok) => {
    const event = {...recordAnswer({id,wordId:english,unitId:"u",meaning:sense.meaningZh,english,
      skill:"spelling",partOfSpeech:sense.pos,attempt:0},ok ? english : "zzz",
      {sessionId:id,mode:"基礎",now:Date.parse("2026-12-26T05:00:00Z")+sequence}),order:++sequence};
    rows.push({id,event,row:exportRow(event),pending:0});
  };
  await migrateSenses(tx,bank,source);
  const old = readProjection(await tx.capture()).catalog;
  SENSE_RENAMES.forEach(([english,pos,gloss],i)=>answer("a"+i,english,
    senses(old,english).find(s=>s.pos===pos && s.meaningZh===gloss),i%2===0));
  await migrateSenses(tx,bank,source);
  const first = readProjection(await tx.capture()), was = replaySenses(first);
  assert.equal(first.bindings.length,CELLS.length);

  bank = after;
  const moved = await migrateSenses(tx,bank,source);
  assert.equal(moved.changed,true);
  assert.equal((await migrateSenses(tx,bank,source)).changed,false);
  const second = readProjection(parseSenseBackup(JSON.stringify(await tx.capture()),scope));
  assert.deepEqual(second.bindings,first.bindings);
  assert.deepEqual([...replaySenses(second)].sort(),[...was].sort());

  // Answers given under the new wording join the same history.
  const [english,,,pos,gloss] = SENSE_RENAMES[0];
  const renamed = senses(second.catalog,english).find(s=>s.pos===pos && s.meaningZh===gloss);
  answer("late",english,renamed,true);
  assert.equal(resolveEvent(rows.at(-1).event,second.catalog).senseId,renamed.senseId);
  await migrateSenses(tx,bank,source);
  assert.equal(replaySenses(readProjection(await tx.capture())).get(renamed.senseId).history.length,2);

  bank = before;
  const back = await migrateSenses(tx,bank,source);
  const third = readProjection(await tx.capture());
  assert.deepEqual(third.catalog.words,old.words);
  assert.equal(third.bindings.length,CELLS.length+1);
  // Rolling back across different Sheets content is refused, so restore the cell.
  await assert.rejects(rollbackSenseMigration(tx,back.backupId));
});
