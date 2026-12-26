import test from "node:test";
import assert from "node:assert/strict";
import {makeFixture} from "./sense-fixtures.mjs";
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
  assert.equal(parseCandidates(w,source).length,1);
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
