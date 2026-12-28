import test from "node:test";
import assert from "node:assert/strict";
import {makeFixture,makeRealFixture} from "./sense-fixtures.mjs";
import {ADAPTIVE_CONFIG,contextExample,createSenseFactory,planAdaptive} from "../adaptive-quiz.js";
import {recordAnswer} from "../learning-record.js";

const scope = {unitIds:["u"],random:()=>0};
const rng = seed => () => (seed = (Math.imul(seed,1664525)+1013904223)>>>0)/2**32;
const simple = ctx => ctx.catalog.words.slice(1,5).map(w=>w.senses[0]);
function equal() {
  const {ctx} = makeFixture();
  const items = simple(ctx);
  for (const [i,s] of items.entries()) {
    Object.assign(ctx.states.get(s.senseId),{mastery:i,lastAt:null,history:[]});
    s.examples = [{sentence:"Look at the "+s.wordId+".",exampleId:"eg-"+i,quizAllowed:true,translation:null}];
  }
  return {ctx,items,sample:{...scope,senseIds:items.map(s=>s.senseId),limit:1,random:rng(73)}};
}

test("10,000 equal candidates by level, fixed seed",()=>{
  const {ctx,sample} = equal();
  const counts = [0,0,0,0];
  for (let i=0;i<10000;i++) {
    const [q] = planAdaptive(ctx,sample).questions;
    counts[ctx.states.get(q.senseId).mastery]++;
  }
  console.log("Lv0–3 counts",counts);
  counts.forEach((n,i)=>assert.ok(Math.abs(n/100-ADAPTIVE_CONFIG.weights[i])<=2));
});

test("empty levels redistribute at exact weighted boundary, Lv2 mixes spelling and context",()=>{
  const {ctx,items,sample} = equal();
  sample.senseIds = [items[0].senseId,items[2].senseId];
  const pick = r=>planAdaptive(ctx,{...sample,random:()=>r}).questions[0];
  assert.equal(pick(.66).skill,"zh-en");
  assert.equal(pick(.67).skill,"context-sense");
  const second = r=>{ const draws = [.8,.1,r]; return planAdaptive(ctx,{...sample,random:()=>draws.shift() ?? 0}).questions[0].skill; };
  assert.equal(second(.49),"spelling");
  assert.equal(second(.51),"context-sense");
});

test("Lv2 keeps the question kinds of Lv1 until a second right day",()=>{
  const {ctx,items,sample} = equal();
  const {senseId} = items[2], state = ctx.states.get(senseId);
  const skills = () => new Set([0,.3,.6,.99].map(r=>
    planAdaptive(ctx,{...sample,senseIds:[senseId],random:()=>r}).questions[0].skill));
  for (const [days,expected] of [[0,["context-sense","en-zh","zh-en"]],[1,["context-sense","en-zh","zh-en"]],[2,["context-sense","spelling"]],[3,["context-sense","spelling"]]]) {
    state.proof = {tried:new Set(),days,right:true};
    assert.deepEqual([...skills()].sort(),expected,days+" right days");
  }
  state.mastery = 3;
  state.proof.days = 1;
  assert.ok(skills().has("context-sense"),"Lv3 by the older rules is checked like any Lv3");
});

test("within-level weights for latest and corrected misses, time, untested and importance",()=>{
  const {ctx,items:[a,b],sample} = equal();
  const first = ctx.states.get(a.senseId), second = ctx.states.get(b.senseId);
  const ago = days=>new Date(ctx.now-days*86400000).toISOString();
  Object.assign(second,{mastery:0,lastAt:ago(0)});
  const wins = r=>planAdaptive(ctx,{...sample,senseIds:[a.senseId,b.senseId],random:()=>r}).questions[0].senseId===a.senseId;
  assert.ok(wins(.66) && !wins(.67));
  first.lastAt = ago(-1);
  assert.ok(!wins(.5));
  first.lastAt = ago(7);
  assert.ok(wins(.59) && !wins(.61));
  first.lastAt = ago(0);
  first.unresolvedMistake = true;
  assert.ok(wins(.66) && !wins(.67));
  first.unresolvedMistake = false;
  first.history = ["miss","correct"];
  ctx.events = [{id:"miss",isCorrect:false,at:ago(6)}];
  assert.ok(wins(.66));
  ctx.events[0].at = ago(8);
  assert.ok(!wins(.51));
  a.importance = 1;
  assert.ok(wins(.59) && !wins(.61));
});

test("scope intersection, gap, first cycle, exhaustion and skips",()=>{
  const {ctx} = makeFixture();
  for (const state of ctx.states.values()) state.mastery = 2;
  const run = extra=>planAdaptive(ctx,{...scope,...extra});
  assert.equal(run({}).questions.length,6);
  assert.equal(run({limit:0}).status,"empty");
  assert.equal(run({unitIds:["other"]}).status,"empty");
  assert.equal(run({wordIds:["look up"]}).status,"empty");
  const ids = simple(ctx).map(s=>s.senseId);
  assert.equal(run({wordIds:["apple"],senseIds:ids.slice(1)}).status,"empty");
  const qs = run({limit:100}).questions;
  assert.equal(new Set(qs.map(q=>q.senseId)).size,8);
  assert.equal(new Set(qs.slice(0,6).map(q=>q.wordId)).size,6);
  assert.equal(qs[6].wordId,"address");
  assert.ok(qs.every(q=>q.prompt.trim()));
  ctx.strict = true;
  ctx.approvedPairs = [];
  for (const state of ctx.states.values()) state.mastery = 0;
  const empty = run({limit:100});
  assert.equal(empty.status,"empty");
  assert.equal(empty.skipped.length,8);
  assert.ok(empty.skipped.every(s=>s.reason));
});

test("UTF-16 range, authorized and unique word forms only",()=>{
  const word = {wordId:"x",english:"address"};
  const check = (sentence,quizAllowed=true)=>contextExample(word,{wordId:"x",pos:"v.",
    examples:[{sentence,quizAllowed,exampleId:"x"}]});
  for (const sentence of ["We address ___.","We address ____.","We address addresses.",
    "She readdressed it.","They met.","We address","We address 中文."]) assert.equal(check(sentence),null);
  assert.equal(check("We address it.",false),null);
  for (const [english,form] of [["address","ADDRESSED"],["address","addresses"],["address","addressing"],
    ["format","formatted"],["run","running"],["write","written"],["fit","fitted"],["play","played"]]) {
    word.english = english;
    const sentence = "📚 They "+form+" it.";
    const {range} = check(sentence);
    assert.equal(sentence.slice(...range),form);
  }
  word.english = "go";
  assert.equal(check("They goed home."),null);
  word.english = "beware";
  assert.equal(check("They bewared it."),null);
});

test("snapshots are frozen, recordable and omit translations, ambiguous en-zh prefers an example",()=>{
  const {ctx} = makeFixture();
  const [home,issue,speech] = ctx.catalog.words[0].senses;
  const {probe,build} = createSenseFactory(ctx);
  const bare = build(speech.senseId,"en-zh");
  assert.equal(bare.prompt,"address v.");
  assert.equal(bare.exampleId,null);
  assert.equal(bare.options.filter(o=>o.wordId==="address").length,1);
  assert.equal(probe(speech.senseId,"context-sense"),false);
  assert.equal(build(issue.senseId,"en-zh").prompt,"We must address this issue.");
  assert.throws(()=>ADAPTIVE_CONFIG.skills[0].push("other"));
  for (const skill of ["context-sense","zh-en","en-zh","spelling"]) {
    assert.ok(probe(home.senseId,skill));
    const q = build(home.senseId,skill,rng(19));
    assert.equal(q.id,q.rootId);
    assert.ok(Object.isFrozen(q) && Object.isFrozen(q.options));
    assert.doesNotMatch(JSON.stringify(q),/請在此/);
    if (skill==="context-sense") {
      assert.equal(q.prompt,"Write your address here.");
      assert.equal(q.prompt.slice(...q.range),"address");
      assert.throws(()=>q.range[0]++);
    }
    const spell = skill==="spelling";
    assert.equal(new Set(q.options.map(o=>o.text)).size,spell?0:4);
    if (!spell) {
      assert.equal(q.options.filter(o=>o.wordId==="address").length,1);
      assert.throws(()=>q.options[0].text="changed");
      assert.throws(()=>q.options.reverse());
    }
    const event = recordAnswer(q,spell?q.english:q.options.findIndex(o=>o.isCorrect),{sessionId:"s",mode:"quiz"});
    assert.ok(event.isCorrect);
    assert.equal(event.evidence.senseId,home.senseId);
  }
});

test("pairwise approval, exclusions, all senses, normalized glosses, synonyms and backtracking",()=>{
  for (const conflict of ["approval","excluded","other sense","synonym","form"]) {
    const {ctx} = makeFixture();
    const [address,apple,river,bridge] = ctx.catalog.words;
    const ids = [address,apple,river,bridge].map(w=>w.senses[0].senseId);
    ctx.approvedPairs = ctx.approvedPairs.filter(pair=>pair.every(id=>ids.includes(id)));
    if (conflict==="approval") ctx.approvedPairs.pop();
    if (conflict==="excluded") ctx.bank.quizSettings.excludedPairs.push(["bridge","river"]);
    if (conflict==="other sense") apple.senses[0].meaningZh = "其他；應 對";
    if (conflict==="synonym") ctx.bank.words[1].learning = {synonyms:[{word:"ＲIVER"}]};
    if (conflict==="form") river.english = "APPLES";
    const {probe,build} = createSenseFactory(ctx);
    assert.equal(probe(ids[0],"zh-en"),false,conflict);
    assert.equal(build(ids[0],"zh-en"),null);
  }
  const {ctx} = makeFixture();
  ctx.bank.quizSettings.excludedPairs = ["river","bridge","garden","pencil"].map(id=>["apple",id]);
  const q = createSenseFactory(ctx).build(ctx.catalog.words[0].senses[0].senseId,"zh-en");
  assert.ok(q.options.every(o=>o.wordId!=="apple"));
});

test("missing context fallback and spelling uniqueness across the whole bank",()=>{
  const {ctx} = makeFixture();
  const [apple,river] = simple(ctx);
  const plan = mastery=>{
    ctx.states.get(apple.senseId).mastery = mastery;
    return planAdaptive(ctx,{...scope,wordIds:["apple"]}).questions[0].skill;
  };
  assert.equal(plan(1),"zh-en");
  for (const level of [2,3]) assert.equal(plan(level),"spelling");
  river.meaningZh = apple.meaningZh;
  for (const level of [2,3]) assert.equal(plan(level),"zh-en");
});

test("a new cycle avoids both recent heads, then relaxes only as necessary",()=>{
  const {ctx} = makeFixture();
  const words = ctx.catalog.words.slice(1,4);
  for (const word of words) {
    const s = word.senses[0];
    word.senses.push({...s,senseId:"s_"+s.senseId.slice(2).replace(/^0/,"f")});
    for (const sense of word.senses) ctx.states.set(sense.senseId,{mastery:3});
  }
  const run = n=>planAdaptive(ctx,{...scope,wordIds:words.slice(0,n).map(w=>w.wordId),
    limit:10,random:()=>.99}).questions.map(q=>q.wordId);
  assert.deepEqual(run(3),["bridge","river","apple","bridge","river","apple"]);
  assert.deepEqual(run(2),["river","apple","river","apple"]);
  assert.deepEqual(run(1),["apple","apple"]);
});

test("bike and bicycle never share a question, even with pair approvals",async()=>{
  const {reconcileCatalog}=await import("../sense-model.js");
  const {SYNONYM_CONFLICT_GROUPS}=await import("../adaptive-config.js");
  assert.ok(Object.isFrozen(SYNONYM_CONFLICT_GROUPS) && SYNONYM_CONFLICT_GROUPS.every(Object.isFrozen));
  const {bank}=makeFixture();
  const names=[["bike","腳踏車"],["bicycle","自行車"],["tree","樹"],["desk","書桌"],["river","河流"]];
  const words=bank.words.slice(1,6).map((w,i)=>({...w,english:names[i][0],chineseMeanings:[names[i][1]]}));
  bank.quizSettings.wordSettings={};
  const source={sourceKey:"local",aliases:new Map(),approved:[],content:{}};
  for (const n of [4,5]) {
    bank.words=words.slice(0,n);
    const catalog=reconcileCatalog(bank,source);
    const ids=catalog.words.map(w=>w.senses[0].senseId);
    const pairs=ids.flatMap((a,i)=>ids.slice(i+1).map(b=>[a,b]));
    for(const opts of [{approvedPairs:[]},{strict:false},{strict:true,approvedPairs:pairs}]){
      const f=createSenseFactory({bank,catalog,...opts});
      for (const id of ids) for (const skill of ["zh-en","en-zh"]) {
        assert.equal(f.probe(id,skill),n===5);
        const q=f.build(id,skill,()=>0);
        if(n===4) assert.equal(q,null);
        else assert.ok(q.options.filter(o=>[ids[0],ids[1]].includes(o.senseId)).length<=1);
      }
    }
    assert.equal(createSenseFactory({bank,catalog,strict:true,approvedPairs:[]}).probe(ids[0],"zh-en"),false);
  }
});

test("automatic exclusions cover source synonyms and cross-language groups",async()=>{
  const {reconcileCatalog}=await import("../sense-model.js");
  for(const kind of ["sheet","static","group"]){
    const {bank,source}=makeFixture();
    bank.words=bank.words.slice(1,5);
    bank.quizSettings.wordSettings={};
    if(kind==="sheet") source.studyRows.set("apple",["apple","","","other；ＲＩＶＥＲ"]);
    if(kind==="static") source.content.entries.apple={synonyms:[{word:"river"}]};
    if(kind==="group"){
      bank.words[0].english="bike";
      bank.words[1].chineseMeanings=["其他；單 車"];
    }
    const catalog=reconcileCatalog(bank,source);
    assert.equal(createSenseFactory({bank,catalog}).probe(catalog.words[0].senses[0].senseId,"zh-en"),false,kind);
  }
});

test("draws rotate unseen words across reloads and exhaust before repeats",()=>{
  const {ctx}=makeFixture();
  const run=(draws,limit)=>planAdaptive(ctx,{...scope,draws,limit});
  const first=run({other:["x"]},3);
  const second=run(JSON.parse(JSON.stringify(first.drawnWordIds)),4);
  const ids=q=>q.wordId;
  assert.equal(new Set([...first.questions,...second.questions.slice(0,3)].map(ids)).size,6);
  assert.equal(new Set(second.questions.map(ids)).size,4);
  assert.deepEqual(second.drawnWordIds.other,["x"]);
  assert.deepEqual(second.drawnWordIds.u,[second.questions[3].wordId]);
  assert.equal(run({},99).questions.length,6);
});

test("taxi/cab, live N-column synonyms and strict all-pair evidence gate both probe and build",async()=>{
  const {reconcileCatalog}=await import("../sense-model.js");
  const {bank}=makeFixture();
  bank.words=bank.words.slice(1,5);
  bank.quizSettings.wordSettings={};
  const make=(a,b)=>{
    for(const [i,[english,gloss]] of [a,b,["tree","樹"],["desk","書桌"]].entries()){
      Object.assign(bank.words[i],{english,chineseMeanings:[gloss]});
    }
    const catalog=reconcileCatalog(bank,{sourceKey:"local"});
    return {bank,catalog,states:new Map(),now:0};
  };
  const check=(ctx,expected,mode)=>{
    const id=ctx.catalog.words[0].senses[0].senseId;
    const f=createSenseFactory(ctx);
    for(const skill of ["zh-en","en-zh"]){
      assert.equal(f.probe(id,skill),expected);
      assert.equal(Boolean(f.build(id,skill,()=>0)),expected);
    }
    const plan=planAdaptive(ctx,{...scope,senseIds:[id]});
    assert.equal(plan.questions.length,Number(expected));
    assert.equal(plan.disambiguationMode,mode);
  };
  check(make(["taxi","計程車"],["cab","出租車"]),false,"heuristic");
  const ctx=make(["zorble","甲"],["floob","乙"]);
  check(ctx,true,"heuristic");
  const ids=ctx.catalog.words.map(w=>w.senses[0].senseId);
  const pairs=ids.flatMap((a,i)=>ids.slice(i+1).map(b=>[a,b]));
  check({...ctx,strict:true},false,"strict");
  check({...ctx,strict:true,approvedPairs:pairs.slice(0,-1)},false,"strict");
  check({...ctx,strict:true,approvedPairs:pairs},true,"strict");
  for(const sep of [",","，",";","；","、","\n"]){
    const studyRows=new Map([[bank.words[1].id,["floob","","","other"+sep+" ＺＯＲＢＬＥ "] ]]);
    check({...ctx,source:{studyRows}},false,"heuristic");
    check({...ctx,source:{studyRows},strict:true,approvedPairs:pairs},false,"strict");
  }
  check({...ctx,synonyms:new Map([[bank.words[0].id,["floob"]]])},false,"heuristic");
});

test("every sense of the five real words is testable, in both daily directions",async()=>{
  const {reconcileCatalog}=await import("../sense-model.js");
  const {bank,source}=makeRealFixture();
  const catalog=reconcileCatalog(bank,source,null);
  const ctx={bank,catalog,states:new Map(),now:0,source};
  const {build}=createSenseFactory(ctx);
  for (const word of catalog.words.slice(0,5)) for (const sense of word.senses) {
    for (const skill of ["zh-en","en-zh"]) {
      const q=build(sense.senseId,skill,rng(5));
      assert.ok(q,word.english+" "+sense.pos+" "+skill);
      assert.equal(new Set(q.options.map(o=>o.text)).size,4);
      assert.deepEqual(q.options.filter(o=>o.wordId===word.wordId).map(o=>o.isCorrect),[true]);
      if (skill==="zh-en") {
        assert.ok(q.options.every(o=>!o.text.includes("/")));
        assert.ok(q.options.some(o=>o.isCorrect && o.text===word.english));
      }
    }
  }
  const run=(level,extra)=>{
    ctx.states=new Map(catalog.words.flatMap(w=>w.senses.map(s=>[s.senseId,{mastery:level,history:[]}])));
    return planAdaptive(ctx,{unitIds:["u"],random:rng(3),...extra});
  };
  const fresh=run(0,{limit:100});
  assert.deepEqual(fresh.skipped,[]);
  assert.equal(fresh.questions.length,19);
  assert.ok(fresh.questions.every(q=>q.skill==="zh-en"));
  assert.deepEqual(new Set(run(1,{limit:100}).questions.map(q=>q.skill)),new Set(["zh-en","en-zh"]));
});

test("base-form fallback keeps same-part distractors first and leaves known triples intact",async()=>{
  const {reconcileCatalog}=await import("../sense-model.js");
  const {bank,source}=makeRealFixture();
  const verb=(id,meaning)=>({...bank.words.at(-1),id,english:id,unitId:"other",partOfSpeech:"v.",
    chineseMeanings:[meaning],verbForms:{base:id,past:id+"ed",pastParticiple:id+"ed"}});
  bank.units.push({id:"other",name:"Other"});
  bank.words.push(verb("walk","走路"),verb("jump","跳躍"),verb("open","打開"));
  const build=()=>{
    const catalog=reconcileCatalog(bank,source,null);
    const f=createSenseFactory({bank,catalog});
    return (id,pos)=>f.build(catalog.words.find(w=>w.wordId===id).senses.find(s=>s.pos===pos).senseId,"zh-en",rng(1));
  };
  let make=build();
  const plot=make("scheme","v.").options;
  assert.ok(plot.every(o=>["scheme","walk","jump","open","ornament"].includes(o.text)));
  // Only three verbs have triples, so even those fall back rather than disappear.
  assert.ok(make("walk","v.").options.every(o=>!o.text.includes("/")));
  bank.words.push(verb("cook","烹飪"));
  make=build();
  assert.ok(make("walk","v.").options.every(o=>o.text.split(" / ").length===3));
});

test("insights use the first matching reason, mix counts every question once",()=>{
  const {ctx}=makeFixture();
  const senses=ctx.catalog.words.slice(0,6).flatMap(w=>w.senses);
  const ago=days=>new Date(ctx.now-days*86400000).toISOString();
  const cases=[
    [{mastery:3,lastAt:ago(6),unresolvedMistake:true},"recent-mistake"],
    [{mastery:0,lastAt:null,history:[]},"new"],
    [{mastery:3,lastAt:ago(40)},"check"],
    [{mastery:2,lastAt:ago(15)},"stale"],
    [{mastery:2,lastAt:ago(14)},"consolidate"],
    [{mastery:1,lastAt:ago(1)},"strengthen"],
    [{mastery:0,lastAt:ago(8),unresolvedMistake:true},"strengthen"],
    [{mastery:0,lastAt:null,history:[]},"new"]
  ];
  senses.forEach((s,i)=>ctx.states.set(s.senseId,{history:["h"],unresolvedMistake:false,...cases[i][0]}));
  const plan=planAdaptive(ctx,{...scope,limit:100,random:rng(9)});
  assert.equal(plan.questions.length,8);
  assert.equal(Object.keys(plan.insights).length,8);
  for (const q of plan.questions) {
    const i=senses.findIndex(s=>s.senseId===q.senseId);
    assert.deepEqual(plan.insights[q.id],{level:cases[i][0].mastery,reason:cases[i][1],
      senseIndex:i<3?i+1:1,senseTotal:i<3?3:1});
    assert.ok(!Object.hasOwn(q,"insight"));
  }
  assert.deepEqual(plan.mix,{new:2,strengthen:2,consolidate:2,check:2});
  const empty=planAdaptive(ctx,{...scope,limit:0});
  assert.deepEqual([empty.insights,empty.mix],[{},{new:0,strengthen:0,consolidate:0,check:0}]);
});
