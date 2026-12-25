// Run with Node 24. Optional argument points to another local checkout.
import {pathToFileURL} from "node:url";
import {resolve} from "node:path";
import assert from "node:assert/strict";
const path = process.argv[2] ? pathToFileURL(resolve(process.argv[2], "review.js")) : new URL("../review.js",import.meta.url);
const {analyze, reviewEngine, selectReview} = await import(path);
const start = Date.parse("2026-01-01T02:00:00Z"), day = 86400000;
const bank = {schemaVersion:1, units:[{id:"u",name:"U",textbook:"B"}],
  words:Array.from({length:5000},(_,i)=>({id:"w"+i,unitId:"u",english:"word"+i,partOfSpeech:"n.",
    chineseMeanings:["義"+i],source:{material:"test",page:null},verificationStatus:"unverified"})),
  quizSettings:{excludedPairs:[],wordSettings:{}}};
const rows = Array.from({length:50000},(_,i)=>({id:"e"+i,order:i+1,version:2,sessionId:"s"+i,
  at:new Date(start+i*day).toISOString(),wordId:"w"+(i%5000),skill:"zh-en",meaning:"義"+(i%5000),
  partOfSpeech:"n.",first:true,hinted:false,isCorrect:i%5!==0}));
const now = start+50002*day;
let reads = 0;
const data = {withRecords:(_,action)=>action({sequence:()=>rows.length,mistakes:()=>[],
  history:()=>{reads++;return rows;}})};
async function measure(report) {
  const before = performance.now();
  const picks = selectReview(await report(),{limit:50});
  const ms = performance.now()-before;
  assert.equal(new Set(picks.map(p=>p.wordId)).size,50);
  return +ms.toFixed(1);
}
const cold = await measure(()=>analyze(bank,[],rows,now));
const query = ()=>reviewEngine(data,null).query(bank,now);
await query();
const repeat = [];
for(let i=0;i<7;i++) repeat.push(await measure(query));
console.log(JSON.stringify({cold, repeatMedian:repeat.sort((a,b)=>a-b)[3], reads}));
