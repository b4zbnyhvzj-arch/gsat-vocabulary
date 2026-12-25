import test from "node:test";
import assert from "node:assert/strict";
import {readEvent, recordAnswer, skillKey, exportRow} from "../learning-record.js";
import {mastery, masteryIndex, DAY} from "../mastery.js";
import {dueStatus, grade, schedule} from "../review-scheduler.js";
import {analyze, reviewEngine, selectReview, summarizeDue, questionSource} from "../review.js";
import {confusions, contrast} from "../confusion.js";
import {createMixedQuiz, createAdvancedQuiz} from "../quiz.js";
import {createStudyStorage} from "../storage.js";
import {prepareSheets} from "../sheets.js";

const now = Date.parse("2026-01-01T02:00:00Z");
function fixture(n=6) {
  return {schemaVersion:1, units:[{id:"u",name:"U",textbook:"B"}],
    words:Array.from({length:n},(_,i)=>({id:"w"+i, unitId:"u", english:"word"+i, partOfSpeech:"n.",
      chineseMeanings:["義"+i], source:{material:"test",page:null},verificationStatus:"unverified"})),
    quizSettings:{excludedPairs:[],wordSettings:{}}};
}
function event(i, extra={}) {
  return {id:"e"+i,order:i+1,version:2,sessionId:"s"+i,at:new Date(now+i*DAY).toISOString(),wordId:"w0",
    skill:"zh-en",meaning:"義0",partOfSpeech:"n.",first:true,hinted:false,isCorrect:true,...extra};
}
const events=n=>Array.from({length:n},(_,i)=>event(i));
const result=rows=>mastery(masteryIndex(rows).get(skillKey(event(0))),now+100*DAY);
const mistake=(i,n=1)=>({wordId:"w"+i,unitId:"u",lastMissedAt:new Date(now).toISOString(),familiar:false,missCount:n});
function memory(mistakes=[],history=[]) {
  let saved=null, tail=Promise.resolve();
  const store={
    load:()=>structuredClone(saved),save:s=>{saved=structuredClone(s);},
    mistakes:()=>mistakes,history:()=>history,
    commit:({event,session,schedule})=>{
      const prev=history.findLast(e=>skillKey(e)===skillKey(event));
      history.push({...event,order:history.length+1,schedule:schedule(prev?.schedule,event)});
      if(session)store.save(session);
    },
  };
  return {history, api:reviewEngine({withRecords(_,action){
    const work=tail.then(()=>action(store)); tail=work.catch(()=>{}); return work;
  }},null)};
}

test("legacy rows are read idempotently without inventing evidence or distractors",()=>{
  const row=["old",new Date(now).toISOString(),100,"錯題","u","alias","題","[]",1,"a",2,"b",false,false,"w0"];
  const entry={row: Object.freeze(row)};
  const e=readEvent(entry);
  assert.deepEqual(e,readEvent(entry));
  assert.equal(e.first,null); assert.equal(e.sessionId,null); assert.equal(e.selectedWordId,null);
  assert.equal(e.wordId,"w0"); assert.equal(masteryIndex([e]).size,0);
  for(const invalid of [null,{}, {row:[]},{event:{version:99}}, {row:row.slice(0,14)}])assert.equal(readEvent(invalid),null);
});

test("one v1 mistake per stable ID, familiarity resets, unit relocation is explicit",()=>{
  let raw=null;
  const db=createStudyStorage({getItem:()=>raw,setItem:(_,s)=>{raw=s}});
  db.recordMistake(mistake(1));db.markFamiliar("w1");
  db.recordMistake({...mistake(1),unitId:"new"},true);
  assert.deepEqual(db.getMistakes(),[{...mistake(1,2),unitId:"new"}]);
  assert.throws(()=>db.recordMistake(mistake(1)));
});

test("independent senses, parts of speech, homographs and skills; last 20 only",()=>{
  const base=events(25);
  const groups=masteryIndex([...base,event(25,{skill:"en-zh"}),event(26,{skill:"spelling"}),
    event(27,{partOfSpeech:"v."}),event(28,{meaning:"另義"}),event(29,{wordId:"w1"})]);
  assert.equal(groups.size,6);
  assert.equal(result(base).samples,20);
  assert.equal(result(base).total,25);
  assert.equal(result(base).level,3);
  for(const g of [...groups.values()].slice(1))assert.equal(mastery(g).assessed,false);
});

test("hints, immediate repeats, retries and lapses cannot award mastery",()=>{
  assert.equal(result(events(1)).accuracy,null);
  assert.equal(result(events(8).map(e=>({...e,hinted:true}))).level,0);
  assert.equal(result(events(8).map(e=>({...e,first:false}))).samples,0);
  assert.equal(result(events(8).map(e=>({...e,at:event(0).at}))).level,1);
  assert.equal(result([...events(6),event(6,{isCorrect:false})]).level,0);
  assert.equal(result(events(3)).level,2);
});

test("deterministic grading, Taipei day boundary, clock reversal and early practice",()=>{
  const initial=schedule(null,event(0));
  assert.deepEqual(initial,schedule(null,event(0)));
  assert.equal(initial.rating,"Hard");
  assert.equal(grade(event(1,{hinted:true})),"Practice");
  assert.equal(grade(event(1,{first:false})),"Practice");
  assert.equal(grade(event(1,{isCorrect:false,hinted:true})),"Again");
  assert.ok(schedule(null,event(0,{skill:"spelling"})).due>initial.due);
  assert.equal(dueStatus(initial,now),"future");
  assert.equal(dueStatus(initial,initial.due),"due");
  assert.equal(dueStatus(initial,Date.parse("2026-01-02T16:00Z")),"overdue");
  assert.equal(dueStatus(initial,now-1),"due");
  assert.equal(schedule(initial,event(-1)).at,now);
  assert.equal(schedule(initial,event(1,{first:false})).stability,initial.stability);
  assert.ok(events(5).map(e=>({...e,skill:"spelling"})).reduce(schedule,undefined).stability<12);
});

test("smart due order, weakest direction, weak training and custom filters",()=>{
  const bank=fixture();
  const rows=[event(0,{skill:"en-zh",isCorrect:false,selectedWordId:"w2"}),event(4,{wordId:"w1",meaning:"義1"})];
  const report=analyze(bank,[mistake(0),mistake(1,30),mistake(99)],rows,now+4*DAY);
  assert.equal(report.missing.length,1);
  const [first]=selectReview(report,{limit:1});
  assert.equal(first.wordId,"w0");assert.equal(first.target.skill,"en-zh");
  assert.ok(selectReview(report,{mode:"weak"}).some(p=>p.wordId==="w2"));
  const custom=selectReview(report,{mode:"custom",unitId:"u",textbook:"B",minErrors:2,status:"future",level:1,skill:"zh-en"});
  assert.deepEqual(custom.map(p=>p.wordId),["w1"]);
  assert.throws(()=>selectReview(report,{limit:0}));
  assert.deepEqual(selectReview(analyze(fixture(0),[],[])),[]);
});

test("confusion edges are directional, count repeated events once and never infer spelling",()=>{
  const miss=(i,from,to)=>event(i,{wordId:from,selectedWordId:to,isCorrect:false});
  const rows=[miss(0,"a","b"),miss(1,"a","b"),miss(2,"b","a"),miss(0,"a","b"),
    {...miss(3,"b","a"),skill:"spelling"}];
  const [a,b]=confusions(rows);
  assert.deepEqual(a,{from:"a",to:"b",lastAt:now+DAY,count:2,repeated:true});
  assert.equal(b.repeated,false);
  assert.deepEqual(contrast(b,[{id:"a"}]),[null,{id:"a"}]);
});

test("frozen choices, stale token rejection, pause, limited retries, first-only results",async()=>{
  const {api,history}=memory([mistake(0),mistake(1),mistake(2)]);
  const bank=fixture();
  const s=await api.start(bank,{retries:2,random:()=>.4});
  await assert.rejects(api.finish(s.id));
  await assert.rejects(api.submit(s.questions[1].id,0));
  await assert.rejects(api.start(bank));
  const q=s.questions[0], bad=q.options.findIndex(o=>!o.isCorrect);
  const attempts=await Promise.allSettled([api.submit(q.id,bad),api.submit(q.id,bad)]);
  assert.equal(attempts.filter(r=>r.status==="fulfilled").length,1);
  assert.equal(history.length,1);
  const saved=await api.pause();
  assert.deepEqual(saved,await api.resume());
  assert.equal(saved.questions[3].wordId,q.wordId);
  assert.deepEqual(saved.questions[3].options,q.options);
  while(true){
    const cur=await api.resume();if(cur.status==="completed")break;
    const ask=cur.questions[cur.index];
    await api.submit(ask.id,ask.options.findIndex(o=>!o.isCorrect));
    assert.ok(history.length<=9);
  }
  const summary=await api.finish(s.id);
  assert.equal(summary.firstAccuracy,0);assert.equal(summary.retests,6);
  assert.equal(summary.unmastered.length,3);
  assert.ok(summary.targets.every(t=>Number.isFinite(t.due)));
  assert.equal(history.filter(e=>e.first).length,3);
});

test("study is read-only, tiny bank spelling works, correct retry is still practice",async()=>{
  const {api,history}=memory([mistake(0)]);
  const bank=fixture(1);
  assert.equal((await api.start(bank,{mode:"study"})).words.length,1);
  assert.equal(history.length,0);assert.equal(await api.resume(),null);
  assert.equal((await api.start(bank)).status,"empty");
  const s=await api.start(bank,{skill:"spelling"});
  await assert.rejects(api.submit(s.questions[0].id," "));
  const next=await api.submit(s.questions[0].id,"word1");
  await api.submit(next.questions[1].id," Word0 ");
  assert.equal(history[0].selectedWordId,null);
  assert.equal(history[1].first,false);
  assert.equal(history[1].schedule.rating,"Practice");
  assert.equal((await api.finish(s.id)).firstAccuracy,0);
});

test("mixed, reverse and authored questions retain the actual distractor, unit and source",()=>{
  const bank=fixture(8);
  bank.units.push({id:"v",name:"V",textbook:"B"});
  bank.words.slice(4).forEach(w=>w.unitId="v");
  const source=questionSource(bank);
  const examples={schemaVersion:1,questions:[{id:"e",unitId:"u",sentence:"A {{blank}}.",wordId:"w0",
    distractorIds:["w1","w2","w3"],choices:["A","B","C","D"]}]};
  for(const q of [...createMixedQuiz(bank.words,["u","v"],{reverse:true}),...createAdvancedQuiz(bank.words,"u",{examples})]){
    const pos=q.options.findIndex(o=>!o.isCorrect);
    const e=recordAnswer(source(q,q.type?"cloze":"en-zh"),pos,{mode:"test",sessionId:"s"});
    assert.equal(e.selectedWordId,q.options[pos].wordId);
    assert.equal(e.textbook,"B");assert.equal(e.material,"test");
    assert.equal(exportRow(e,"id").length,15);
    assert.equal(e.unitId,bank.words.find(w=>w.id===q.wordId).unitId);
  }
});

test("Sheets homographs, reorder and unit move keep independent IDs",()=>{
  const bank=fixture(0);
  const rows=[["n","B","U","lead","鉛","n."],["v","B","U","lead","帶領","lead / led / led"]];
  const a=prepareSheets(bank,[[["B","U",2]],rows,[]]);
  const b=prepareSheets(a.bank,[[["B","U",1],["B","V",1]],[[...rows[1].slice(0,2),"V",...rows[1].slice(3)],rows[0]],[]],a.imported);
  assert.equal(b.bank.words.length,2);
  assert.notEqual(b.bank.words[1].unitId,b.bank.words[0].unitId);
  assert.deepEqual(b.bank.words.map(w=>w.id),["n","v"]);
});

test("large in-memory replay and selection",()=>{
  const bank=fixture(5000);
  const rows=Array.from({length:50000},(_,i)=>event(i,{wordId:"w"+(i%5000),meaning:"義"+(i%5000),isCorrect:i%5!==0}));
  const t=performance.now();
  const result=selectReview(analyze(bank,[],rows,now+50002*DAY),{limit:50});
  const elapsed=performance.now()-t;
  console.log("5000 words / 50000 events / select 50:",elapsed.toFixed(1),"ms");
  assert.equal(result.length,50);
  assert.equal(new Set(result.map(p=>p.wordId)).size,50);
  assert.ok(elapsed<10000);
});

test("a one-word round rotates away from a freshly drilled repeat offender",()=>{
  const history=events(6).map(e=>({...e,mode:"smart",isCorrect:false}));
  history.push(event(6,{wordId:"w1",meaning:"義1",isCorrect:false}));
  const report=analyze(fixture(),[mistake(0,60),mistake(1)],history,now+5*DAY);
  assert.equal(selectReview(report,{limit:1})[0].wordId,"w1");
});

test("mastered historical errors yield to current weaknesses despite raw miss count",()=>{
  const report=analyze(fixture(),[mistake(0,150),mistake(1)],events(10),now+10*DAY);
  const picks=selectReview(report,{mode:"weak"});
  assert.deepEqual(picks.map(p=>p.wordId),["w1"]);
});

test("custom recent error rate excludes sparse evidence and ignores old misses",()=>{
  const report=analyze(fixture(),[mistake(0),mistake(1,40)],events(5).map((e,i)=>({...e,isCorrect:i<2})));
  assert.deepEqual(selectReview(report,{mode:"custom",minErrorRate:.5}).map(x=>x.wordId),["w0"]);
  assert.throws(()=>selectReview(report,{minErrorRate:2}));
});

test("a completed summary does not change when another quiz adds evidence",async()=>{
  const {api,history}=memory([mistake(0)]);
  const session=await api.start(fixture(),{skill:"spelling"});
  await api.submit(session.questions[0].id,"word0",{now});
  const before=await api.finish(session.id);
  history.push(...events(8).map(e=>({...e,skill:"spelling"})));
  assert.deepEqual(await api.finish(session.id),before);
});

test("selectReview supports filtering multiple units via unitIds",()=>{
  const bank={
    schemaVersion:1,
    units:[{id:"u0",name:"U0",textbook:"B"},{id:"u1",name:"U1",textbook:"B"},{id:"u2",name:"U2",textbook:"B"}],
    words:[
      {id:"w0",unitId:"u0",english:"apple",partOfSpeech:"n.",chineseMeanings:["蘋果"],source:{material:"t",page:"1"},verificationStatus:"verified"},
      {id:"w1",unitId:"u1",english:"banana",partOfSpeech:"n.",chineseMeanings:["香蕉"],source:{material:"t",page:"2"},verificationStatus:"verified"},
      {id:"w2",unitId:"u2",english:"cherry",partOfSpeech:"n.",chineseMeanings:["櫻桃"],source:{material:"t",page:"3"},verificationStatus:"verified"},
    ],
    quizSettings:{wordSettings:{},excludedPairs:[]},
  };
  const report=analyze(bank,[
    {wordId:"w0",unitId:"u0",missCount:2,lastMissedAt:new Date(now).toISOString(),familiar:false},
    {wordId:"w1",unitId:"u1",missCount:2,lastMissedAt:new Date(now).toISOString(),familiar:false},
    {wordId:"w2",unitId:"u2",missCount:2,lastMissedAt:new Date(now).toISOString(),familiar:false},
  ],[],now);
  const picks=selectReview(report,{mode:"smart",unitIds:["u0","u2"]});
  assert.deepEqual(picks.map(p=>p.wordId).sort(),["w0","w2"]);
  assert.equal(selectReview(report,{mode:"smart",unitIds:[]}).length,3);
  assert.throws(()=>selectReview(report,{mode:"smart",unitIds:"u0"}));
});

test("summarizeDue deduplicates abilities per wordId, excludes unscheduled/future/unplayable, and matches due-only smart selection",()=>{
  const bank=fixture(6);
  // Add a tiny unit with only 1 word (cannot build multiple-choice question)
  bank.units.push({id:"tiny",name:"Tiny",textbook:"B"});
  bank.words.push({id:"wtiny",unitId:"tiny",english:"solo",partOfSpeech:"n.",chineseMeanings:["孤立"],
    source:{material:"test",page:null},verificationStatus:"unverified"});

  const at=now;
  const rows=[
    // w0 has BOTH zh-en and en-zh overdue -> must count as 1 word, overdueCount=1
    event(0,{wordId:"w0",meaning:"義0",skill:"zh-en",isCorrect:false,at:new Date(at).toISOString()}),
    event(1,{wordId:"w0",meaning:"義0",skill:"en-zh",isCorrect:false,at:new Date(at).toISOString()}),
    // w1 is due today (missed 15 min before check)
    event(2,{wordId:"w1",meaning:"義1",skill:"zh-en",isCorrect:false,at:new Date(at+2*DAY-900000).toISOString()}),
    // w2 is future (missed 1 min before check -> due in 9 min)
    event(3,{wordId:"w2",meaning:"義2",skill:"zh-en",isCorrect:false,at:new Date(at+2*DAY-60000).toISOString()}),
    // wtiny is overdue but unplayable in multiple-choice -> excluded
    event(4,{wordId:"wtiny",unitId:"tiny",meaning:"孤立",skill:"zh-en",isCorrect:false,at:new Date(at).toISOString()}),
  ];
  // w3 has only a mistake record without schedule ("new") -> NOT due
  const mistakes=[mistake(0),mistake(1),mistake(2),mistake(3)];
  const checkAt=at+2*DAY;
  const report=analyze(bank,mistakes,rows,checkAt);

  const summary=summarizeDue(bank,report);
  assert.equal(summary.dueTotal,2);
  assert.equal(summary.overdueCount,1);
  assert.equal(summary.roundCount,2);
  assert.equal(summary.nextDueAt,at+2*DAY-60000+600000);

  // Due-only selection matches exactly w0 and w1 (plus wtiny which buildSession skips)
  const duePicks=selectReview(report,{mode:"smart",statuses:["due","overdue"]});
  assert.deepEqual(duePicks.filter(p=>p.wordId!=="wtiny").map(p=>p.wordId).sort(),["w0","w1"]);
  // Default smart mode still includes unscheduled pending mistake w3 (unchanged behavior)
  const defaultSmart=selectReview(report,{mode:"smart"});
  assert.ok(defaultSmart.some(p=>p.wordId==="w3"));
});

test("selectReview supports wordIds filter for post-quiz mistake drill without unrelated words",()=>{
  const bank=fixture(6);
  const report=analyze(bank,[mistake(0),mistake(1),mistake(2)],[],now);
  const picks=selectReview(report,{mode:"custom",wordIds:["w1","w4"],limit:20});
  assert.deepEqual(picks.map(p=>p.wordId).sort(),["w1","w4"]);
  assert.throws(()=>selectReview(report,{mode:"custom",wordIds:"w1"}));
});
