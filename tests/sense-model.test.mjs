import test from "node:test";
import assert from "node:assert/strict";
import {makeFixture,makeRealFixture,makeV017Catalog,REAL_CELLS} from "./sense-fixtures.mjs";
import {prepareSheets,senseSource} from "../sheets.js";
import {validateWord,parseCandidates,reconcileCatalog,resolveEvent} from "../sense-model.js";

test("empty bank and sheet homographs retain local row identities and original phrase kind",()=>{
  const bank={schemaVersion:1,units:[],words:[],quizSettings:{wordSettings:{},excludedPairs:[]}};
  const options={sourceKey:"demo",complete:true,approved:[],content:{}};
  assert.deepEqual(reconcileCatalog(bank,options,null).words,[]);
  const rows=[["a","B","U","bank","銀行","n.","單字"],["b","B","U","bank","河岸","n.","單字"],
    ["c","B","U","look up","查閱","look up / looked up / looked up","片語"]];
  const next=prepareSheets(bank,[[["B","U",3]],rows,[]]);
  const src=senseSource(rows,next.aliases,next.studyRows,options);
  const first=reconcileCatalog(next.bank,src,null);
  assert.equal(first.words[2].kind,"phrase");
  assert.notEqual(first.words[0].senses[0].senseId,first.words[1].senses[0].senseId);
  next.bank.words.reverse();
  const after=reconcileCatalog(next.bank,src,first.map);
  assert.deepEqual(after.words.reverse(),first.words);
});

test("parse only explicit outer labels, preserve synonyms, group phrases, reject invalid views",()=>{
  const {bank,source,input}=makeFixture();
  const w=bank.words[1];
  w.chineseMeanings=["n. 地址（郵寄；住家）；v. 處理、應對\nv. 發表演說"];
  assert.deepEqual(parseCandidates(w,source).map(c=>c.meaningZh),["地址（郵寄；住家）","處理、應對","發表演說"]);
  w.chineseMeanings=["蘋果；蘋果樹"];
  assert.deepEqual(parseCandidates(w,source).map(c=>[c.pos,c.meaningZh,c.splitFrom]),
    [["n.","蘋果","蘋果；蘋果樹"],["n.","蘋果樹","蘋果；蘋果樹"]]);
  const glosses=(value,pos="n.")=>{
    w.partOfSpeech=pos;
    w.chineseMeanings=[value];
    return parseCandidates(w,source).map(c=>c.pos+c.meaningZh);
  };
  assert.deepEqual(glosses("蘋果、果實，果子"),["n.蘋果、果實，果子"]);
  assert.deepEqual(glosses("蘋果（果實；果樹）【a;b】"),["n.蘋果（果實；果樹）【a;b】"]);
  assert.deepEqual(glosses("甲;乙\n丙；adj. 丁；戊"),["n.甲","n.乙","n.丙","adj.丁","adj.戊"]);
  assert.deepEqual(glosses("甲；甲；；。；"),["n.甲"]);
  assert.deepEqual(glosses("甲；乙","phr."),["phr.甲；乙"]);
  for (const empty of ["甲；n. 。","甲；v. ","甲；v.","n.；甲","；。；甲"]) assert.deepEqual(glosses(empty),["n.甲"],empty);
  assert.deepEqual(glosses("甲；v.；乙；adj. 、；丙"),["n.甲","n.乙","n.丙"]);
  for (const empty of ["n.","。","n. 。；v."]) assert.deepEqual(glosses(empty),[],empty);
  w.chineseMeanings=["蘋果"];
  w.partOfSpeech="未標示";
  assert.equal(reconcileCatalog(bank,source,input.catalog.map).words[1].kind,"legacy");
  assert.throws(()=>validateWord({...input.catalog.words[0],kind:"phrase"}));
  assert.throws(()=>validateWord({...input.catalog.words[0],unexpected:true}));
});

test("reordering, unit move and typography retain IDs, unlabelled examples never leak across senses",()=>{
  const {bank,source,input:{catalog}}=makeFixture();
  const w=bank.words[0];
  const [noun,verb,other]=catalog.words[0].senses;
  assert.equal(noun.examples.length,1);
  assert.equal(verb.examples[0].translation,null);
  assert.equal(other.examples.length,0);
  assert.equal(verb.importance,null);
  w.senses.reverse();
  w.chineseMeanings[1]=w.senses[1].meaning=" 處理， 應對。";
  bank.units.push({id:"u2",name:"Unit 2"});
  w.unitId="u2";
  const next=reconcileCatalog(bank,source,catalog.map);
  assert.equal(next.words[0].senses[1].senseId,verb.senseId);
  assert.equal(next.words[0].senses[2].senseId,noun.senseId);
  assert.deepEqual(next.map.entries[0].externalIds,["home"]);
});

test("partial omission, retirement, restoration, manual alias and conflicting external claims",()=>{
  const {bank,source,input:{catalog}}=makeFixture();
  const w=bank.words.pop(), id=catalog.words.at(-1).senses[0].senseId;
  const part=reconcileCatalog(bank,{...source,complete:false},catalog.map);
  assert.equal(part.map.entries.at(-1).state,"active");
  const gone=reconcileCatalog(bank,source,part.map);
  assert.equal(gone.map.entries.at(-1).state,"retired");
  bank.words.push(w);
  const restored=reconcileCatalog(bank,source,gone.map);
  assert.equal(restored.words.at(-1).senses[0].senseId,id);
  w.chineseMeanings=["查找"];
  const pending=reconcileCatalog(bank,source,restored.map);
  assert.equal(pending.conflicts.length,1);
  assert.equal(pending.words.at(-1).kind,"legacy");
  source.approved.push({wordId:w.id,pos:"phr.",meaningZh:"查找",externalId:null,senseId:id,
    importance:null,exampleIds:[],source:"reviewed"});
  const approved=reconcileCatalog(bank,source,pending.map);
  assert.equal(approved.words.at(-1).senses[0].senseId,id);
  assert.equal(approved.map.entries.at(-1).fingerprints.length,2);
  source.approved.at(-1).externalId="home";
  assert.ok(reconcileCatalog(bank,source,approved.map).conflicts.length);
});

test("legacy word-only and ambiguous attempts never fan out",()=>{
  const {input}=makeFixture();
  assert.equal(input.bindings.length,2);
  assert.equal(resolveEvent(input.events[0],input.catalog),null);
  assert.equal(resolveEvent({...input.events[1],meaning:null},input.catalog),null);
  assert.equal(resolveEvent({...input.events[0],wordId:"apple",prompt:"蘋果"},input.catalog).reason,"single");
  assert.equal(resolveEvent({...input.events[0],wordId:"look up",prompt:"查閱"},input.catalog).reason,"phrase");
});

test("new senses are distinct, duplicate claims stay pending, local study translations keep empty positions",()=>{
  const {bank,source,input:{catalog}}=makeFixture();
  const [address,apple]=bank.words;
  address.chineseMeanings.push("演講");
  address.senses.push({partOfSpeech:"n.",meaning:"演講"});
  source.studyRows.set(apple.id,["apple","An apple.\nAnother apple.","","","","\n另一顆蘋果。"]);
  const next=reconcileCatalog(bank,source,catalog.map);
  assert.equal(next.words[0].senses.length,4);
  assert.ok(!catalog.map.entries.some(e=>e.senseId===next.words[0].senses.at(-1).senseId));
  assert.deepEqual(next.words[1].senses[0].examples.map(e=>[e.translation,e.quizAllowed]),
    [[null,false],["另一顆蘋果。",false]]);
  address.senses.push({...address.senses.at(-1)});
  const duplicate=reconcileCatalog(bank,source,next.map);
  assert.equal(duplicate.conflicts.length,2);
  assert.equal(duplicate.words[0].senses.length,3);
  assert.throws(()=>reconcileCatalog(bank,{...source,sourceKey:"other"},next.map));
});

test("G survives a rows-free reload even with complete verb triples",()=>{
  const empty={schemaVersion:1,units:[],words:[],quizSettings:{wordSettings:{},excludedPairs:[]}};
  const rows=[["x","B","U","look up","查閱","look up / looked up / looked up","片語"]];
  const {bank,kinds,aliases,studyRows}=prepareSheets(empty,[[["B","U",1]],rows,[]]);
  assert.equal(bank.words[0].partOfSpeech,"v.");
  assert.equal(kinds.get("x"),"片語");
  const source=senseSource([],aliases,studyRows,{sourceKey:"local",kinds:new Map([...kinds])});
  const prior=reconcileCatalog(bank,{...source,kinds:new Map()});
  const word=reconcileCatalog(bank,source,prior.map).words[0];
  assert.equal(word.senses[0].senseId,prior.words[0].senses[0].senseId);
  assert.equal(word.kind,"phrase");
  assert.equal(word.senses.length,1);
});

test("only bound or explicitly authorized static examples grant context rights",()=>{
  const {bank,source,input}=makeFixture();
  const id=input.catalog.words[0].senses[0].senseId;
  source.approved=[];
  source.content.entries.address.examples={
    bound:{sentence:"Write your address here.",senseId:id},
    blank:{sentence:"Write your ___ here.",senseId:id},
    unknown:{sentence:"That address is wrong.",quizAllowed:true}
  };
  source.content.entries.apple={examples:{ok:{sentence:"Eat an apple.",quizAllowed:true},
    plain:{sentence:"An apple falls."}}};
  const [address,apple]=reconcileCatalog(bank,source,input.catalog.map).words;
  assert.deepEqual(address.senses.flatMap(s=>s.examples.filter(e=>e.quizAllowed).map(e=>e.exampleId)),["bound"]);
  assert.deepEqual(apple.senses[0].examples.map(e=>e.quizAllowed),[true,false]);
});

test("structured senses follow the same semicolon rule, repeats never become conflicts",()=>{
  const {bank,source}=makeFixture();
  const w=bank.words[0];
  w.chineseMeanings=["地址；住址","處理","住址"];
  w.senses=[{partOfSpeech:"n.",meaning:"地址；住址"},{partOfSpeech:"v.",meaning:"處理"},{partOfSpeech:"n.",meaning:"住址"}];
  bank.quizSettings.wordSettings={address:{sense:w.senses[1]}};
  const catalog=reconcileCatalog(bank,source,null);
  assert.deepEqual(catalog.words[0].senses.map(s=>s.pos+s.meaningZh),["n.地址","v.處理","n.住址"]);
  assert.equal(catalog.conflicts.length,0);
});

test("five real cells split, and a v0.17.0 map upgrades with stable IDs and parent lineage",()=>{
  const {bank,source}=makeRealFixture();
  const old=makeV017Catalog(bank,source);
  const next=reconcileCatalog(bank,source,old.map);
  const word=(catalog,id)=>catalog.words.find(w=>w.wordId===id);
  const ids=(catalog,id)=>word(catalog,id).senses.map(s=>s.senseId);
  for (const [id,[,expected]] of Object.entries(REAL_CELLS))
    assert.deepEqual(word(next,id).senses.map(s=>[s.pos,s.meaningZh]),expected);
  assert.equal(next.conflicts.length,0);
  for (const id of ["scheme","token","ornament","apple"]) assert.deepEqual(ids(next,id),ids(old,id));
  for (const id of ["entry","relief"]) {
    const [parent]=ids(old,id);
    const entry=next.map.entries.find(e=>e.senseId===parent);
    assert.equal(entry.state,"retired");
    assert.deepEqual(entry.splitInto,ids(next,id));
    assert.ok(!ids(next,id).includes(parent));
  }
  const again=reconcileCatalog(bank,source,next.map);
  assert.deepEqual(again.words,next.words);
  assert.deepEqual(again.map.entries,next.map.entries);

  const [a,b,c]=ids(next,"entry");
  const entry=bank.words.find(w=>w.id==="entry");
  entry.chineseMeanings=["進入權；條目、項目；參賽作品"];
  assert.deepEqual(ids(reconcileCatalog(bank,source,next.map),"entry"),[b,a,c]);
  entry.chineseMeanings=["條目、項目；進入權；參賽作品；入口"];
  const added=reconcileCatalog(bank,source,next.map);
  assert.deepEqual(ids(added,"entry").slice(0,3),[a,b,c]);
  assert.equal(ids(added,"entry").length,4);
  assert.equal(added.conflicts.length,0);

  // v0.17.0 looks a merged gloss up by the same fingerprint.
  const event={id:"e",version:2,wordId:"entry",skill:"zh-en",partOfSpeech:"n.",meaning:REAL_CELLS.entry[0]};
  assert.equal(resolveEvent(event,next).senseId,ids(old,"entry")[0]);
});

test("a phrase first seen without column G folds split verb senses back into one",()=>{
  const {bank,source}=makeFixture();
  const w=bank.words.at(-1);
  w.partOfSpeech="v.";
  w.pendingVerbForms=true;
  w.chineseMeanings=["查閱；拜訪"];
  const split=reconcileCatalog(bank,source,null);
  assert.equal(split.words.at(-1).senses.length,2);
  const phrase=reconcileCatalog(bank,{...source,kinds:new Map([[w.id,"片語"]])},split.map);
  assert.equal(phrase.conflicts.length,0);
  assert.equal(phrase.words.at(-1).kind,"phrase");
  assert.ok(split.words.at(-1).senses.every(s=>phrase.map.entries.find(e=>e.senseId===s.senseId).state==="retired"));
});

test("context availability is logged per generation, only when it changes",()=>{
  const {bank,source}=makeFixture();
  let catalog=reconcileCatalog(bank,source,null);
  const log=i=>catalog.map.entries.find(e=>e.senseId===catalog.words[i].senses[0].senseId).contextGenerations;
  assert.deepEqual([log(0),log(1)],[[0],[]]);
  const step=()=>{catalog=reconcileCatalog(bank,source,catalog.map);};
  step();
  source.content.entries.apple={examples:{one:{sentence:"Eat an apple.",quizAllowed:true}}};
  step();
  step();
  assert.deepEqual([log(0),log(1)],[[0],[3]]);
  delete source.content.entries.apple;
  step();
  assert.deepEqual(log(1),[3,5]);
});
