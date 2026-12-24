import test from "node:test";
import assert from "node:assert/strict";
import {createLearningData} from "../learning-data.js";

globalThis.document = {querySelector: () => ({})};
const {session, examplesFor} = await import("../study.js");
const {readEnglish, stopSpeech} = await import("../pronunciation.js");
delete globalThis.document;

const words = ["a","b","c"].map(id => ({id}));
test("resume by ID, reconcile additions and removals without duplicates", () => {
  const {cards} = session(words, "shuffle", () => 0);
  assert.deepEqual(cards.map(w => w.id), ["b","c","a"]);
  const saved = {random:true, order:["b","c","a","a"], id:"a"};
  assert.deepEqual(session(words,saved), {cards,index:2});
  assert.deepEqual(session([words[1],words[0],{id:"d"}],saved),
    {cards:[words[1],words[0],{id:"d"}],index:1});
  assert.equal(session(words,{id:"gone"}).index,0);
  assert.deepEqual(session(words,null).cards,words);
});

test("Sheets alias, incremental examples, inflected cloze and missing content", () => {
  const aliases = new Map([["a","sheet"]]);
  const examples = {one:{sentence:"We run.",translation:"我們跑步。"}};
  const data = {schemaVersion:1,entries:{sheet:{examples}}};
  const read = () => examplesFor(words[0],aliases,data,[]);
  assert.deepEqual(read(),[examples.one]);
  examples.two = {sentence:"Run!",senseId:"2"};
  assert.deepEqual(read(),[examples.one,examples.two]);
  assert.deepEqual(examplesFor(words[1],aliases,data,[]),[]);
  assert.equal(examplesFor(words[0],aliases,null,[{wordId:"sheet",sentence:"He {{blank}}.",choices:["runs"]}])[0].sentence,"He runs.");
});

test("unit cursors survive reopen and respect restore revision without changing prior data", async () => {
  const map = new Map([["gsat-vocabulary:v1","history"],["gsat-vocabulary:bank:v1","bank"]]);
  const open = () => createLearningData({getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v)},
    {request:(_,fn)=>Promise.resolve().then(fn)});
  await open().saveCursor(null,"u",{id:"a"});
  assert.deepEqual(await open().readCursor("u"),{id:"a"});
  assert.equal(await open().readCursor("v"),null);
  await assert.rejects(open().saveCursor("old","u",{id:"b"}));
  assert.deepEqual([...map.values()],["history","bank",'{"id":"a"}']);
});

test("slow repeat, rapid cancellation, stale callbacks, unsupported speech", async t => {
  const events = [], messages = [];
  globalThis.SpeechSynthesisUtterance = class {constructor(text){this.text=text}};
  globalThis.speechSynthesis = {getVoices:()=>[],speak:u=>events.push(u),cancel:()=>events.push("cancel")};
  t.after(()=>{delete globalThis.SpeechSynthesisUtterance;delete globalThis.speechSynthesis});
  const say = slow => readEnglish("run",slow,m=>messages.push(m));
  const first = say(true), second = say(false);
  assert.deepEqual(events.map(v=>v.rate??v),[0.72,"cancel",1]);
  events[0].onerror();
  events[2].onend();
  await Promise.all([first,second]);
  assert.deepEqual(messages,["",""]);
  delete globalThis.speechSynthesis;
  await say(false);
  assert.match(messages.at(-1),/無法朗讀/);
  stopSpeech();
});
