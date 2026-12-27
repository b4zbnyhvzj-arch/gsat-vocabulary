import test from "node:test";
import assert from "node:assert/strict";
import {webcrypto} from "node:crypto";
import {readFileSync} from "node:fs";
import {parseSenseExamples,parseStoredSenseExamples,readSenseExamples,senseExampleHeaders as header} from "../sheets.js";
import {quizSenseExamples,reconcileCatalog,senseExamplesFor} from "../sense-model.js";
import {contextExample} from "../adaptive-quiz.js";
import {makeRealFixture} from "./sense-fixtures.mjs";

const row = (id,word,pos,gloss,sentence,state="待核對",by="") => ["SX-"+id,word,word,pos,gloss,sentence,"中譯。",state,by,""];
const rows = [
  row("1","relief","n.","緩解、寬慰","The news was a great relief."),
  row("2","relief","n.","救援物資","Trucks carried relief to the flooded town."),
  row("3","scheme","v.","密謀","They scheme against the king."),
];
const ids = () => { let n = 0; return () => (++n).toString(16).padStart(32,"0"); };
const catalogOf = (extra = {}, prior = null) => {
  const {bank,source} = makeRealFixture();
  return reconcileCatalog(bank,{...source,...extra},prior,ids());
};
const wordOf = (catalog,id) => catalog.words.find(w=>w.wordId===id);

test("each example is attached to the one sense it names and never guessed", () => {
  const word = wordOf(catalogOf(),"relief");
  const parsed = parseSenseExamples([header,...rows,
    row("4","relief","n.","浮凸","No such gloss."),
    row("5","relief","v.","浮雕","Wrong part of speech."),
    ["SX-6","relief","believe","n.","浮雕","Wrong headword.","中譯。","待核對","",""]]);
  const found = senseExamplesFor(word,parsed,new Map());
  assert.deepEqual(word.senses.map(s=>[s.meaningZh,found.get(s.senseId).map(e=>e.exampleId)]),
    [["緩解、寬慰",["sheet:SX-1"]],["救援物資",["sheet:SX-2"]],["浮雕",[]]]);
  assert.deepEqual(found.get(word.senses[0].senseId)[0],{exampleId:"sheet:SX-1",
    sentence:"The news was a great relief.",translation:"中譯。",reviewed:false,quizAllowed:false});
});

test("a local word finds its rows through the Sheets ID", () => {
  const word = {...wordOf(catalogOf(),"relief"),wordId:"local-1"};
  assert.equal([...senseExamplesFor(word,rows,new Map([["local-1","relief"]])).values()].flat().length,2);
  assert.equal([...senseExamplesFor(word,rows,new Map()).values()].flat().length,0);
});

test("bad rows, repeated IDs and an unexpected tab are ignored", () => {
  assert.equal(parseSenseExamples([["別的","欄位"],rows[0]]),null);
  assert.equal(parseSenseExamples([]),null);
  assert.equal(parseSenseExamples(undefined),null);
  const bad = [[],["SX-7"],row("8","relief","n.","浮雕",""),row("9","relief","n.","浮雕","Text.","亂填"),rows[0]];
  assert.deepEqual(parseSenseExamples([header,rows[0],...bad]).map(r=>r[0]),["SX-1"]);
  assert.deepEqual(parseStoredSenseExamples(JSON.stringify(parseSenseExamples([header,...rows]))),parseSenseExamples([header,...rows]));
  assert.deepEqual(parseStoredSenseExamples(null),[]);
});

test("only a signed-off row can be used in a quiz", () => {
  const states = [["待核對",""],["待核對","Reader"],["已核對","Reader"],["可出題",""],["可出題","Reader"]];
  const list = parseSenseExamples([header,...states.map(([state,by],i)=>
    row("q"+i,"relief","n.","緩解、寬慰","The news was a great relief.",state,by))]);
  const word = wordOf(catalogOf(),"relief");
  assert.deepEqual(senseExamplesFor(word,list).get(word.senses[0].senseId).map(e=>[e.reviewed,e.quizAllowed]),
    [[false,false],[false,false],[true,false],[false,false],[true,true]]);
  assert.deepEqual(quizSenseExamples(list).map(r=>r[0]),["SX-q4"]);
});

test("unreviewed rows leave the catalog untouched even if a caller passes them", () => {
  assert.deepEqual(catalogOf({senseExamples:rows}),catalogOf());
});

test("a signed-off row joins its own sense and keeps every sense ID", () => {
  const before = catalogOf();
  const signed = row("1","relief","n.","救援物資","Trucks carried relief to the flooded town.","可出題","Reader");
  const after = catalogOf({senseExamples:[signed]},before.map);
  assert.deepEqual(after.map.entries.map(e=>e.senseId),before.map.entries.map(e=>e.senseId));
  const word = wordOf(after,"relief");
  assert.deepEqual(word.senses.map(s=>s.examples.length),[0,1,0]);
  assert.equal(contextExample(word,word.senses[1]).example.exampleId,"sheet:SX-1");
  assert.equal(contextExample(word,word.senses[0]),null);
});

test("a missing tab or a failed request keeps the sync going", async t => {
  globalThis.localStorage = {getItem:()=>"private"};
  t.after(()=>delete globalThis.localStorage);
  t.mock.method(webcrypto.subtle,"digest",async()=>Buffer.from("7f3aa9f3ffd82b0a4ffac45b3548cb32c216bdb0b1f840f7c6ccd7d71cf7c3bb","hex"));
  const urls = [];
  let answer = new Response("{}",{status:400});
  t.mock.method(globalThis,"fetch",async (url,options)=>{ urls.push([url,options.method]); return answer; });
  assert.equal(await readSenseExamples("token"),null);
  answer = Response.json({valueRanges:[{values:[header,...rows]}]});
  assert.equal((await readSenseExamples("token")).length,3);
  assert.ok(urls.every(([url,method])=>method==="GET" && decodeURIComponent(url).endsWith("ranges='詞義例句'!A1:I")));
});

test("the word tabs are still requested without the optional tab", () => {
  const source = readFileSync(new URL("../sheets.js",import.meta.url),"utf8");
  assert.match(source,/\["'單元索引'!A:D","'單字總表'!A:R","'英文單字庫'!B6:M"\]/);
});
