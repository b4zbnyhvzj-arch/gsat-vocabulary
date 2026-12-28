import test from "node:test";
import assert from "node:assert/strict";
import {readEvent, recordAnswer, skillKey, exportRow} from "../learning-record.js";
import {mastery, masteryIndex, DAY} from "../mastery.js";
import {dueStatus, grade, schedule} from "../review-scheduler.js";
import {analyze, reviewEngine, selectReview, filterReview, recommendReview, questionSource} from "../review.js";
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
const result=rows=>mastery(masteryIndex(rows).get(skillKey(event(0))));
const mistake=(i,n=1)=>({wordId:"w"+i,unitId:"u",lastMissedAt:new Date(now).toISOString(),familiar:false,missCount:n});
const mistakesFor = bank => bank.words.map((w,i)=>({...mistake(i),unitId:w.unitId}));
function memory(mistakes=[],history=[],initial=null) {
  let saved=initial, tail=Promise.resolve();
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
  assert.equal(result(events(8).map(e=>({...e,at:event(0).at}))).level,2);
  assert.equal(result([...events(6),event(6,{isCorrect:false})]).level,2);
  assert.equal(result(events(2)).level,2);
  assert.equal(result(events(3)).level,3);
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

test("smart ranking, weakest direction, weak training and custom filters",()=>{
  const bank=fixture();
  const rows=[event(0,{skill:"en-zh",isCorrect:false,selectedWordId:"w2"}),event(4,{wordId:"w1",meaning:"義1"})];
  const report=analyze(bank,[mistake(0),mistake(1,30),mistake(99)],rows,now+4*DAY);
  assert.equal(report.missing.length,1);
  const [first]=selectReview(report,{limit:1});
  assert.equal(first.wordId,"w0");assert.equal(first.target.skill,"en-zh");
  assert.ok(!selectReview(report,{mode:"weak"}).some(p=>p.wordId==="w2"));
  const custom=selectReview(report,{mode:"custom",unitId:"u",textbook:"B",minErrors:2,level:2,skill:"zh-en"});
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
  const s=await api.start(bank,{history:"mistakes",retries:2,random:()=>.4});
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
  const session=await api.start(fixture(),{skill:"spelling",limit:1});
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
  const picks=selectReview(report,{mode:"smart",skill:"spelling",unitIds:["u0","u2"]});
  assert.deepEqual(picks.map(p=>p.wordId).sort(),["w0","w2"]);
  assert.equal(selectReview(report,{mode:"smart",skill:"spelling",unitIds:[]}).length,3);
  assert.throws(()=>selectReview(report,{mode:"smart",unitIds:"u0"}));
});

test("interval-v1 dates survive, smart deduplicates, excludes unplayable and allows future and unscheduled mistakes",()=>{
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

  const dated=report.items.flatMap(item=>item.abilities.filter(a=>a.available)
    .map(a=>({id:item.wordId,status:dueStatus(a.schedule,checkAt),at:a.schedule?.due})));
  const due=dated.filter(a=>["due","overdue"].includes(a.status));
  assert.equal(new Set(due.map(x=>x.id)).size,2);
  assert.equal(new Set(due.filter(x=>x.status==="overdue").map(x=>x.id)).size,1);
  assert.equal(Math.min(...dated.filter(a=>a.status==="future").map(a=>a.at)),at+2*DAY-60000+600000);
  assert.deepEqual([...new Set(due.map(p=>p.id))].sort(),["w0","w1"]);
  const picks=selectReview(report);
  assert.deepEqual(picks.map(p=>p.wordId).sort(),bank.words.slice(0,4).map(w=>w.id));
});

test("selectReview supports wordIds filter for post-quiz mistake drill without unrelated words",()=>{
  const bank=fixture(6);
  const report=analyze(bank,[mistake(0),mistake(1),mistake(2)],[],now);
  const picks=selectReview(report,{mode:"custom",wordIds:["w1","w4"],limit:20});
  assert.deepEqual(picks.map(p=>p.wordId).sort(),["w1"]);
  assert.throws(()=>selectReview(report,{mode:"custom",wordIds:"w1"}));
});

// Synthetic histories: every session has a unique first attempt per word.
function learn(i, count, skills=["zh-en","en-zh"], meaning="義"+i, partOfSpeech="n.") {
  return skills.flatMap(skill => events(count).map((e,j) => ({...e,
    wordId:"w"+i, meaning, partOfSpeech, skill,
    id:[i,meaning,partOfSpeech,skill,j].join(":"),sessionId:[meaning,partOfSpeech,skill,j].join(":")})));
}
const wrong = i => event(i,{isCorrect:false});

test("empty, untested, legacy, insufficient and stable words form one partition",()=>{
  assert.deepEqual(analyze(fixture(0),[],[]).stats,{empty:true,total:0,strengthen:0,
    consolidating:0,mastered:0,untested:0,masteryRatio:null});
  const old=readEvent({row:["old",event(0).at,10,"基礎","u","alias","x","[]",1,"a",1,"a",true,null,"w4"]});
  const r=analyze(fixture(),[{...mistake(5,12),familiar:true}],[
    ...learn(1,1),...learn(2,2),...learn(3,3),old],now+9*DAY);
  assert.deepEqual(r.stats,{empty:false,total:6,strengthen:2,consolidating:3,mastered:1,untested:1,masteryRatio:2.5/6});
  const [fresh,one,two,three,legacy,familiar]=r.items;
  assert.ok(fresh.untested && !fresh.everWrong && !fresh.neverWrong && !fresh.mistake);
  assert.ok(fresh.abilities.every(a=>a.assessment==="untested" && a.mastery.accuracy===null));
  assert.deepEqual([fresh,one,two,three].map(x=>x.level),[0,2,2,3]);
  assert.equal(one.abilities[0].assessment,"insufficient");
  assert.ok(three.neverWrong && three.stable);
  assert.ok(legacy.neverWrong && !legacy.untested && legacy.level===2);
  assert.ok(familiar.everWrong && !familiar.untested && familiar.level===0);
  assert.equal(three.abilities[2].assessment,"untested");
  const ids=["strengthen","consolidating","mastered"].flatMap(category=>{
    const list=filterReview(r,{category,view:"all"});
    assert.equal(list.stats.total,r.stats[category]);
    return list.items.map(w=>w.wordId);
  });
  assert.deepEqual(ids.sort(),r.items.map(x=>x.wordId));
});

test("only independent attempts count, one per Taipei day",()=>{
  const stamp=Date.parse("2026-01-01T15:59:59Z");
  const at=(i,ms)=>event(i,{at:new Date(stamp+ms).toISOString()});
  assert.equal(result([at(0,0),at(1,1000),at(2,DAY/2-1)]).days,2);
  assert.equal(result([at(0,0),at(1,1000),at(2,DAY/2)]).days,2);
  assert.equal(result([at(0,1000),at(1,1000+DAY/2)]).days,1);
  assert.equal(result([at(0,1000),at(1,1000+DAY/2),at(2,1000+DAY)]).days,2);
  const repeated=events(8).map(e=>({...e,sessionId:"same"}));
  assert.equal(result(repeated).valid,1);
  assert.equal(result([{...repeated[0],hinted:true},...repeated.slice(1)]).valid,0);
  assert.equal(result([event(1,{sessionId:null}),event(2,{hinted:null}),event(3,{attempt:1})]).valid,0);
  const mastered=events(5);
  assert.equal(result([...mastered,event(6,{first:false,isCorrect:false}),event(7,{hinted:true,isCorrect:false})]).level,3);
  // Accuracy, streaks and the time since a miss no longer matter.
  assert.equal(result([wrong(0),event(1),event(2)]).level,2);
  assert.equal(result([wrong(0),event(1),event(2),event(3)]).level,3);
});

test("a miss costs Lv3 only until the next right day, whatever the idle time",()=>{
  const mastered=events(7);
  const levels=events(4).map((_,i)=>result([...mastered,...events(i).map((_,j)=>wrong(j+7))]).level);
  assert.deepEqual(levels,[3,2,2,2]);
  assert.equal(result([...events(3),wrong(3)]).level,2);
  assert.equal(result([...events(3),wrong(3),event(4)]).level,3);
  assert.equal(result([...events(3),wrong(3),event(4),wrong(5)]).level,2);
  assert.equal(result([...events(2),wrong(2),wrong(3),event(4)]).level,3,"two days are kept through misses");
  assert.equal(result([event(0),wrong(1),wrong(2)]).level,1);
  assert.equal(result([event(0),wrong(1),wrong(2),wrong(3)]).level,0);
  const rows=learn(0,6);
  const baseline=analyze(fixture(),[],rows,now+6*DAY);
  const later=analyze(fixture(),[],JSON.parse(JSON.stringify(rows)),now+1000*DAY);
  assert.deepEqual(later.items,baseline.items);
  assert.equal(analyze(fixture(),[],[...rows,wrong(1000)]).items[0].level,2);
  assert.equal(result([...mastered,wrong(7),...events(40).map((_,i)=>event(i+8))]).level,3);
});

test("early failures age out of the accuracy and never delay mastery",()=>{
  const rows=events(20).map((e,i)=>i<3 ? wrong(i):{...e,at:event(3+Math.floor((i-3)/5)).at});
  assert.equal(result(rows).accuracy,.85);
  assert.equal(result(rows).days,4);
  assert.equal(result(rows).level,3);
  const recovered=events(100).map((e,i)=>i<75?wrong(i):e);
  assert.equal(result(recovered).recentErrors,0);
  assert.equal(result(recovered).level,3);
  const r=analyze(fixture(),[mistake(0,500)], [...recovered,...learn(0,5,["en-zh"])]);
  assert.ok(r.items[0].stable && r.items[0].everWrong);
  assert.equal(selectReview(r,{history:"mistakes"})[0].level,3);
});

test("Lv3 requires every distinct meaning and part of speech, in any direction",async()=>{
  const bank=fixture(), word=bank.words[0];
  word.chineseMeanings.push("第二義");
  word.partOfSpeech="n. & adj.";
  word.senses=[{meaning:"義0",partOfSpeech:"n."},{meaning:"第二義",partOfSpeech:"adj."}];
  bank.quizSettings.wordSettings.w0={sense:word.senses[0]};
  const partial=[...learn(0,5),...learn(0,2,["spelling"],"第二義","adj."),...learn(0,5,["zh-en"],"第二義","n.")];
  const r=analyze(bank,[],partial);
  assert.equal(r.items[0].abilities.length,6);
  assert.equal(r.items[0].level,2);
  const s=await memory([mistake(0)],partial).api.start(bank,{wordIds:["w0"]});
  assert.equal(s.questions[0].meaning,"第二義");
  assert.equal(s.questions[0].partOfSpeech,"adj.");
  for(const [count,level] of [[2,2],[3,3]]) {
    const rows=[...partial,...learn(0,count,["en-zh"],"第二義","adj.")];
    assert.equal(analyze(bank,[],rows).items[0].level,level);
  }
  word.senses.pop();
  assert.ok(analyze(bank,[],partial).items[0].abilities.some(a=>a.assessment==="unavailable"));
  assert.equal(analyze(fixture(),[],learn(0,3,["spelling"])).items[0].level,3);
  assert.equal(analyze(fixture(),[],learn(0,3,["zh-en"])).items[0].level,3);
});

test("preflight honors exclusions, verb readiness, duplicate glosses and independent abilities",async()=>{
  const bank=fixture(5);
  bank.quizSettings.excludedPairs=[["w0","w1"],["w2","w0"]];
  let r=analyze(bank,mistakesFor(bank),learn(0,5));
  assert.equal(r.items[0].complete,false);
  assert.ok(r.items[0].stable,"a direction that cannot be asked holds nothing back");
  assert.equal(r.items[0].abilities[0].assessment,"unavailable");
  assert.equal(selectReview(r).length,4);
  assert.equal(selectReview(r,{skill:"spelling"}).length,5);
  bank.words[0].pendingVerbForms=true;
  assert.equal(selectReview(analyze(bank,mistakesFor(bank),[]),{skill:"spelling"}).length,4);
  const tiny=fixture(4);
  tiny.words[1].chineseMeanings=["義0、另一義"];
  r=analyze(tiny,mistakesFor(tiny),[]);
  assert.equal(r.items[0].abilities.find(a=>a.skill==="en-zh").available,false);
  const picks=selectReview(r,{fallback:"en-zh"});
  const session=await memory(mistakesFor(tiny)).api.start(tiny,{fallback:"en-zh"});
  assert.deepEqual(session.questions.map(q=>q.wordId),picks.map(x=>x.wordId));
  assert.ok(session.questions.every(q=>q.options.length===4));
  assert.equal(session.skipped.length,0);
});

test("home and all review modes exclude thousands of Lv0–2 non-mistakes even in full view",async()=>{
  const bank=fixture(5000);
  const rows=Array.from({length:2000},(_,i)=>learn(i,1,["zh-en"])).flat();
  const clean=analyze(bank,[],rows);
  assert.equal(clean.stats.strengthen,3000);
  assert.equal(clean.stats.consolidating,2000);
  assert.equal(clean.stats.untested,3000);
  assert.deepEqual(recommendReview(clean).picks,[]);
  assert.ok(recommendReview(clean).empty);
  assert.equal((await memory([],rows).api.start(bank)).status,"empty");
  const errors=[mistake(1),{...mistake(2),familiar:true}];
  rows.push(wrong(10),wrong(11));
  const report=analyze(bank,errors,rows,now+12*DAY);
  assert.equal(filterReview(report).stats.total,3);
  assert.equal(filterReview(report,{view:"all"}).stats.total,5000);
  assert.equal(filterReview(report,{view:"untested"}).stats.total,3000);
  const home=recommendReview(report);
  assert.equal(home.roundCount,3);
  assert.deepEqual(home.picks.map(p=>p.wordId).sort(),["w0","w1","w2"]);
  for(const mode of ["smart","custom","weak","study","drill"]){
    const picks=selectReview(report,{mode,view:"all",wordIds:["w0","w1","w2","w5","w4999"]});
    assert.ok(picks.length && picks.every(p=>p.everWrong));
  }
  const session=await memory(errors,rows).api.start(bank,{view:"all",now:now+12*DAY});
  assert.equal(session.initial,home.roundCount);
  assert.deepEqual(session.questions.map(q=>q.wordId),home.picks.map(p=>p.wordId));
  assert.equal(selectReview(report,{history:"untested"}).length,0);
  assert.equal(selectReview(report,{wordIds:[]}).length,0);
  assert.throws(()=>selectReview(report,{category:"future"}));
  assert.throws(()=>selectReview(report,{history:"other"}));
});

test("mistake quotas, priority, strict practice, Lv3 cap and shortage fallback",async()=>{
  const bank=fixture(100);
  const rows=Array.from({length:40},(_,i)=>learn(i,i<20?0:i<30?2:3)).flat();
  const errors=mistakesFor(bank).slice(0,40);
  const r=analyze(bank,errors,rows);
  const picks=selectReview(r);
  assert.equal(new Set(picks.map(p=>p.wordId)).size,20);
  assert.deepEqual(picks.map(p=>p.category),[...Array(12).fill("strengthen"),
    ...Array(6).fill("consolidating"),...Array(2).fill("mastered")]);
  assert.ok(picks.every(p=>p.everWrong && p.components && Number.isFinite(p.score)));
  for(const category of ["strengthen","consolidating","mastered"]){
    const options={category,skill:"en-zh",textbook:"B",unitId:"u"};
    const subset=selectReview(r,options);
    assert.equal(subset.length,filterReview(r,{category}).stats.total);
    assert.ok(subset.every(p=>p.category===category && p.target.skill==="en-zh"));
    const session=await memory(errors,rows).api.start(bank,options);
    assert.deepEqual(session.questions.map(q=>q.wordId),subset.map(p=>p.wordId));
  }
  assert.equal(selectReview(analyze(bank,errors.slice(30),rows)).length,2);
  assert.equal(selectReview(analyze(bank,errors.slice(0,20),rows)).length,20);
  assert.equal(selectReview(analyze(bank,errors.slice(19),rows)).length,13);
});

test("legacy mixed sessions stay intact until explicit abandon and cannot submit unrelated questions",async()=>{
  const bank=fixture();
  const old=await memory(mistakesFor(bank)).api.start(bank);
  const {api,history}=memory([],[],old);
  assert.equal((await api.resume()).status,"incompatible");
  await assert.rejects(api.submit(old.questions[0].id,0),/舊版/);
  assert.equal(history.length,0);
  assert.deepEqual(await api.abandon(old.id),old);
  assert.equal(await api.resume(),null);
});

test("repeated queries share replay only until sequence or restore revision changes",async()=>{
  let reads=0, sequence=0, mistakes=[], rows=[];
  const data={withRecords:(_,f)=>f({sequence:()=>sequence,history:()=>{reads++;return rows;},mistakes:()=>mistakes})};
  const bank=fixture();
  const query=(revision=null)=>reviewEngine(data,revision).query(bank);
  assert.equal((await query()).stats.untested,6);
  mistakes=[mistake(0)];
  assert.equal((await query()).stats.untested,5);
  bank.words[0].chineseMeanings.push("其他");
  assert.equal((await query()).items[0].abilities.length,6);
  assert.equal(reads,1);
  rows=learn(1,5);sequence=rows.length;
  assert.equal((await query()).stats.mastered,1);
  assert.equal(reads,2);
  rows=[];
  assert.equal((await query("restored")).stats.mastered,0);
  assert.equal(reads,3);
});

test("automatic direction seeks missing evidence, hardship cools down, older peers rotate in",()=>{
  const bank=fixture(8);
  const rows=learn(0,9,["zh-en"]);
  const [pick]=selectReview(analyze(bank,[mistake(0)],rows,now+10*DAY),{wordIds:["w0"]});
  assert.equal(pick.target.skill,"en-zh");
  const practiced=[];
  const history=bank.words.flatMap((_,i)=>learn(i,1,["zh-en"]));
  for(let i=0;i<8;i++){
    const r=analyze(bank,mistakesFor(bank),history,now+DAY+i*1000);
    const [p]=selectReview(r,{limit:1});
    practiced.push(p.wordId);
    history.push(event(i+10,{wordId:p.wordId,meaning:p.target.meaning,skill:p.target.skill,
      mode:"smart",isCorrect:false,at:new Date(now+DAY+i*1000).toISOString()}));
  }
  assert.equal(new Set(practiced).size,8);
  const confused=events(8).map((e,i)=>({...e,isCorrect:false,selectedWordId:"w1",at:event(i?0:50).at}));
  const report=analyze(bank,[],confused.reverse(),now+51*DAY);
  assert.equal(report.pairs[0].count,8);
  assert.equal(report.items[0].pairCount,1);
});

test("identical history with different familiarity or lifetime misses gives the same level and score",()=>{
  const rows=learn(0,5);
  const pick=m=>selectReview(analyze(fixture(),[m],rows,now+7*DAY),{wordIds:["w0"]})[0];
  assert.equal(pick(mistake(0)).level,3);
  assert.equal(pick(mistake(0)).score,pick({...mistake(0,900),familiar:true}).score);
  const after=analyze(fixture(),[],[...rows,wrong(6)],now+7*DAY);
  assert.equal(after.items[0].level,2);
  assert.equal(after.items[0].category,"consolidating");
  assert.equal(after.items[0].assessment,"assessed");
  assert.equal(after.items[0].abilities[0].mastery.recentErrors,1);
});

test("unavailable entries stay in the report, practice never substitutes outside a strict scope",async()=>{
  const bank=fixture(8);
  bank.units.push({id:"solo",textbook:"X",name:"Solo"});
  bank.words[0].unitId="solo";
  const r=analyze(bank,mistakesFor(bank),[]);
  assert.equal(filterReview(r,{textbook:"X"}).stats.total,1);
  assert.equal(selectReview(r,{textbook:"X"}).length,0);
  assert.equal(selectReview(r,{textbook:"X",skill:"spelling"})[0].wordId,"w0");
  assert.equal((await memory().api.start(bank,{category:"mastered"})).status,"empty");
  assert.deepEqual(selectReview(r,{unitId:"solo",unitIds:["u"]}),[]);
  assert.equal(selectReview(r,{unitId:"u",limit:5}).length,5);
  assert.equal(filterReview(r,{history:"untested",category:"consolidating"}).stats.total,0);
});

test("explicit post-result drill keeps round scoring but cannot earn independent credit",async()=>{
  const bank=fixture();
  const {api,history}=memory([mistake(0)],[wrong(0)]);
  await assert.rejects(api.start(bank,{mode:"drill"}));
  const s=await api.start(bank,{mode:"drill",wordIds:["w0"],skill:"zh-en"});
  const q=s.questions[0];
  await api.submit(q.id,q.options.findIndex(o=>o.isCorrect),{now:now+5000});
  assert.equal((await api.finish(s.id)).firstAccuracy,1);
  assert.equal(history.at(-1).schedule.rating,"Practice");
  assert.equal(result(history).valid,1);
  assert.equal(result(history).level,2);
});

test("abandon clears an active review session early while keeping committed answers",async()=>{
  const bank=fixture();
  const {api,history}=memory(mistakesFor(bank));
  const s=await api.start(bank,{mode:"smart",limit:3,skill:"zh-en"});
  assert.equal(s.status,"active");
  const q=s.questions[0];
  await api.submit(q.id,q.options.findIndex(o=>o.isCorrect),{now});
  assert.equal(history.length,1);
  await assert.rejects(api.start(bank,{mode:"smart",limit:2}),/未完成的複習/);
  await assert.rejects(api.abandon("wrong-id"),/已變更/);
  const cleared=await api.abandon(s.id);
  assert.equal(cleared.id,s.id);
  assert.equal(await api.resume(),null);
  assert.equal(history.length,1);
  const next=await api.start(bank,{mode:"smart",limit:2,skill:"zh-en"});
  assert.equal(next.status,"active");
  assert.notEqual(next.id,s.id);
});


test("a quiz or corrected review earns half progress, without bypassing demotion",()=>{
  const report = rows => analyze(fixture(),[],rows);
  const level = rows => report(rows).items[0].level;
  for (const skill of ["zh-en","en-zh","cloze","spelling"]) {
    const answer=event(0,{skill,mode:"基礎"});
    assert.equal(level([answer]),2);
    assert.equal(report([answer]).stats.masteryRatio,1/12);
  }
  assert.equal(level([wrong(0)]),0);
  assert.equal(level([wrong(0),event(1,{mode:"smart",skill:"en-zh"})]),2);
  assert.equal(level([wrong(0),event(1,{mode:"smart",first:false,attempt:1,sessionId:"s0"})]),2);
  assert.equal(level([wrong(0),event(1,{mode:"drill"})]),2);
  assert.equal(level([event(0,{hinted:true})]),0);
  assert.equal(level([event(0),wrong(1),event(2,{skill:"en-zh",isCorrect:false})]),2);
  assert.equal(level([event(0),wrong(1),wrong(2)]),1);
  const rows=learn(0,5);
  assert.deepEqual([0,1,2,3].map(n=>level([...rows,...Array.from({length:n},(_,i)=>wrong(i+10))])),[3,2,2,2]);
});

test("daily includes all due mistakes in two ordered passes, without the custom cap",async()=>{
  const bank=fixture(205);
  const {api}=memory(mistakesFor(bank));
  const session=await api.start(bank,{mode:"daily",now,fallback:"en-zh"});
  assert.equal(session.initial,410);
  const first=session.questions.slice(0,205), second=session.questions.slice(205);
  assert.ok(first.every(q=>q.skill==="zh-en") && second.every(q=>q.skill==="en-zh"));
  assert.equal(new Set(first.map(q=>q.wordId)).size,205);
  assert.deepEqual(first.map(q=>q.wordId),second.map(q=>q.wordId));
});

test("daily uses Taipei dates, keeps retries in phase and remembers completion after reload",async()=>{
  const bank=fixture(), errors=[mistake(0)];
  const midnight=Date.parse("2026-01-01T16:00:00Z");
  const rows=[event(0,{schedule:{...schedule(null,event(0)),due:midnight}})];
  assert.ok(recommendReview(analyze(bank,errors,rows,midnight-1)).empty);
  const {api}=memory(errors,rows);
  let s=await api.start(bank,{mode:"daily",now:midnight,retries:1});
  for(const [index,skill] of ["zh-en","zh-en","en-zh","en-zh"].entries()){
    const q=s.questions[s.index];
    assert.equal(q.skill,skill);
    s=await api.submit(q.id,q.options.findIndex(o=>o.isCorrect===Boolean(index%2)),{now:midnight+index});
    if(index===1) assert.equal(recommendReview(await api.query(bank,midnight+2)).roundCount,1);
  }
  assert.equal(s.status,"completed");
  assert.ok(recommendReview(analyze(bank,errors,rows,midnight+DAY-1)).empty);
  assert.equal(recommendReview(analyze(bank,errors,rows,midnight+DAY)).roundCount,1);
});

test("daily scores both directions, keeps their schedules and counts unmastered words once",async()=>{
  for(const missed of [null,"zh-en","en-zh"]){
    for(const retries of [0,1]){
      const {api,history}=memory([mistake(0)]);
      let s=await api.start(fixture(),{mode:"daily",now,retries});
      while(s.status==="active"){
        const q=s.questions[s.index];
        const correct=q.skill!==missed || q.attempt>0;
        s=await api.submit(q.id,q.options.findIndex(o=>o.isCorrect===correct),{now:now+s.index});
      }
      const summary=await api.finish(s.id);
      assert.deepEqual(summary.targets.map(t=>t.skill),["zh-en","en-zh"]);
      assert.equal(summary.unmastered.length,1);
      assert.equal(summary.firstAccuracy,missed ? .5 : 1);
      assert.equal(summary.retests,missed ? retries : 0);
      for(const t of summary.targets){
        const last=history.findLast(e=>e.skill===t.skill);
        const m=mastery(masteryIndex(history).get(skillKey(last)));
        assert.equal(t.due,last.schedule.due);
        assert.equal(t.level,t.skill===missed && !retries ? 0 : 2);
        assert.equal(m.valid,1);
        assert.equal(m.recentErrors,Number(t.skill===missed));
        // The first direction asked is the only one that counts that day.
        assert.equal(m.days,Number(missed!=="zh-en"));
      }
    }
  }
});

test("unresolvedMistake clears on correct answer, reappears on new miss, and preserves mistake notebook & legacy records",()=>{
  const bank=fixture();
  const baseMistake=mistake(0);
  // 1. Legacy v1 mistake without events respects familiar flag
  assert.equal(analyze(bank,[baseMistake],[]).items[0].unresolvedMistake,true);
  assert.equal(analyze(bank,[{...baseMistake,familiar:true}],[]).items[0].unresolvedMistake,false);
  // 2. Wrong answer keeps unresolvedMistake true
  const rWrong=analyze(bank,[baseMistake],[wrong(0)]);
  assert.equal(rWrong.items[0].unresolvedMistake,true);
  assert.equal(rWrong.items[0].everWrong,true);
  // 3. Later correct answer clears unresolvedMistake while keeping everWrong & missCount intact
  const rCleared=analyze(bank,[baseMistake],[wrong(0),event(1)]);
  assert.equal(rCleared.items[0].unresolvedMistake,false);
  assert.equal(rCleared.items[0].everWrong,true);
  assert.equal(rCleared.items[0].missCount,1);
  // 4. Subsequent wrong answer makes unresolvedMistake reappear
  const rAgain=analyze(bank,[{...baseMistake,missCount:2,lastMissedAt:new Date(now+2*DAY).toISOString()}],[wrong(0),event(1),wrong(2)]);
  assert.equal(rAgain.items[0].unresolvedMistake,true);
  assert.equal(rAgain.items[0].missCount,2);
  // 5. Legacy mistake newer than last correct event stays unresolved unless familiar
  const newerLegacy={...baseMistake,lastMissedAt:new Date(now+5*DAY).toISOString(),familiar:false};
  assert.equal(analyze(bank,[newerLegacy],[event(1)]).items[0].unresolvedMistake,true);
  assert.equal(analyze(bank,[{...newerLegacy,familiar:true}],[event(1)]).items[0].unresolvedMistake,false);
  // 6. Never-wrong words are always false
  assert.equal(analyze(bank,[],[]).items[1].unresolvedMistake,false);
});

// One word-based engine over a store whose bank another tab can change.
function drillStore(words) {
  const word = ([id, meanings, partOfSpeech = "n."]) => ({id, unitId: "u", english: id, partOfSpeech, chineseMeanings: [].concat(meanings),
    source: {material: "m", page: null}, verificationStatus: "unverified"});
  const bankOf = list => ({schemaVersion: 1, units: [{id: "u", name: "U", textbook: null}], words: list.map(word), quizSettings: {wordSettings: {}, excludedPairs: []}});
  let stored = JSON.stringify(bankOf(words)), session = null;
  const rows = [];
  const answer = (wordId, meaning, isCorrect) => rows.push({version: 2, id: "e" + rows.length, sessionId: "s" + rows.length, mode: "基礎", wordId, unitId: "u",
    skill: "zh-en", meaning, partOfSpeech: "n.", attempt: 0, first: true, hinted: false, isCorrect, at: new Date(Date.now() - 1e6 + rows.length).toISOString(), order: rows.length + 1});
  const engine = reviewEngine({withRecords: (_, action) => action({history: async () => [...rows], mistakes: () => [], load: async () => session,
    save: async next => { session = next; }, bank: () => JSON.parse(stored), bankToken: () => stored,
    commit: async entry => { rows.push(entry.event); session = entry.session; }})}, null);
  return {engine, rows, answer, page: bankOf(words), session: () => session, change: list => { stored = JSON.stringify(bankOf(list)); }, changeBank: bank => { stored = JSON.stringify(bank); }};
}
const tenWords = Array.from({length: 10}, (_, i) => ["word" + i, "義" + i]);

test("practice from an older page neither asks nor records a word that left the bank", async () => {
  const {engine, rows, answer, page, session, change} = drillStore(tenWords);
  for (const [id, meaning] of tenWords.slice(0, 2)) answer(id, meaning, false);
  const target = ([wordId, meaning]) => ({wordId, meaning, partOfSpeech: "n."});
  const old = await engine.start(page, {mode: "smart", limit: 1});
  change(tenWords.slice(1));
  const start = targets => engine.start(page, {mode: "drill", fallback: "zh-en", targets, replacing: old.id});
  const none = await start([target(tenWords[0])]);
  assert.deepEqual([none.status, none.leftOut], ["empty", [{index: 0, reason: "gone"}]]);
  assert.equal(session().id, old.id, "the unfinished review stays");
  const next = await start(tenWords.slice(0, 2).map(target));
  assert.deepEqual([next.questions.map(q => q.wordId), next.leftOut], [["word1"], [{index: 0, reason: "gone"}]]);
  assert.equal("leftOut" in session(), false, "the stored format is unchanged");
  // Removed while the question is on screen.
  change(tenWords.slice(2));
  const count = rows.length;
  assert.equal(await engine.submit(next.questions[0].id, 0), null);
  assert.deepEqual([rows.length, session()], [count, null]);
});

test("practice asks the meaning that was missed, not another one of the same word", async () => {
  const words = [...tenWords, ["bank", ["銀行", "河岸"]], ["entry", "條目；進入權"]];
  const {engine, answer, page} = drillStore(words);
  answer("bank", "銀行", true); answer("bank", "銀行", false); answer("entry", "條目；進入權", false);
  const target = (wordId, meaning, partOfSpeech = "n.") => ({wordId, meaning, partOfSpeech});
  const asked = async targets => { const s = await engine.start(page, {mode: "drill", targets, replacing: (await engine.resume())?.id});
    return [s.questions?.map(q => q.wordId + ":" + q.meaning).sort(), s.leftOut]; };
  assert.deepEqual(await asked([target("bank", "銀行"), target("entry", "條目；進入權")]), [["bank:銀行", "entry:條目；進入權"], []]);
  assert.deepEqual(await asked([target("bank", "銀行"), target("bank", "河岸")]), [["bank:河岸", "bank:銀行"], []], "both, when both were missed");
  assert.deepEqual(await asked([target("entry", "條目"), target("entry", "進入權")]), [["entry:條目；進入權"], []], "a cell is asked once, as a whole");
  assert.deepEqual(await asked([target("bank", "岸邊"), target("bank", "銀行")]), [["bank:銀行"], [{index: 0, reason: "changed"}]]);
});

test("words beyond one round are left out for the limit, not for missing options", async () => {
  const words = Array.from({length: 201}, (_, i) => ["word" + i, "義" + i]);
  const {engine, answer, page} = drillStore(words);
  for (const [id, meaning] of words) answer(id, meaning, false);
  const options = {mode: "drill", limit: 200, targets: words.map(([wordId, meaning]) => ({wordId, meaning, partOfSpeech: "n."}))};
  const {covered, leftOut} = await engine.askable(page, options);
  assert.deepEqual([covered.length, leftOut.map(x => x.reason)], [201, ["limit"]]);
  const session = await engine.start(page, options);
  assert.deepEqual([session.questions.length, session.leftOut.map(x => x.reason)], [200, ["limit"]]);
});

test("the same word ID with another spelling or part of speech is not what was missed", async () => {
  for (const [label, edit] of [["spelling", w => ({...w, english: "other"})], ["part of speech", w => ({...w, partOfSpeech: "adj."})]]) {
    const {engine, rows, answer, page, session, changeBank} = drillStore(tenWords);
    for (const [id, meaning] of tenWords.slice(0, 2)) answer(id, meaning, false);
    const targets = tenWords.slice(0, 2).map(([wordId, meaning]) => ({wordId, english: wordId, meaning, partOfSpeech: "n."}));
    const old = await engine.start(page, {mode: "smart", limit: 1});
    const change = id => changeBank({...page, words: page.words.map(w => w.id === id ? edit(w) : w)});
    change("word0");
    const none = await engine.start(page, {mode: "drill", targets: targets.slice(0, 1), replacing: old.id});
    assert.deepEqual([none.status, none.leftOut, session().id], ["empty", [{index: 0, reason: "changed"}], old.id], label);
    const next = await engine.start(page, {mode: "drill", targets, replacing: old.id});
    assert.deepEqual([next.questions.map(q => q.wordId), next.leftOut], [["word1"], [{index: 0, reason: "changed"}]], label);
    change("word1");
    const count = rows.length;
    assert.equal(await engine.submit(next.questions[0].id, 0), null, label);
    assert.equal(rows.length, count, label);
  }
});

test("a word-based review goes on without the questions that changed", async () => {
  const {engine, rows, answer, page, session, change} = drillStore(tenWords);
  for (const [id, meaning] of tenWords.slice(0, 6)) answer(id, meaning, false);
  const targets = tenWords.slice(0, 6).map(([wordId, meaning]) => ({wordId, english: wordId, meaning, partOfSpeech: "n."}));
  const started = await engine.start(page, {mode: "drill", targets}), right = q => q.options.findIndex(o => o.isCorrect);
  await engine.submit(started.questions[0].id, right(started.questions[0]));
  // The next question and the last one are gone.
  const gone = [started.questions[1], started.questions[5]], kept = started.questions.slice(2, 5);
  // Another word's options stay as they were, so take only the asked words away.
  const oneRight = tenWords.filter(([id]) => !gone.some(q => q.wordId === id));
  change(oneRight);
  const before = structuredClone(session()), shown = await engine.resume({bank: page});
  assert.deepEqual([shown.status, shown.index, shown.answers.length], ["active", 1, 1]);
  assert.deepEqual(shown.questions.slice(1).map(q => q.id), kept.map(q => q.id));
  assert.deepEqual(session(), before, "looking writes nothing");
  await assert.rejects(engine.submit("nothing", 0));
  const count = rows.length, next = await engine.submit(kept[0].id, right(kept[0]));
  assert.deepEqual([rows.length, next.index, next.questions.map(q => q.id)], [count + 1, 2, shown.questions.map(q => q.id)]);
  // Back in the bank, a question already left out does not return.
  change(tenWords);
  assert.deepEqual((await engine.resume()).questions.map(q => q.id), shown.questions.map(q => q.id));
  change(tenWords.slice(6));
  assert.deepEqual(await engine.resume(), {id: started.id, status: "incompatible", bankChanged: true});
});
