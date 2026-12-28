import {makeFingerprint,reconcileCatalog,resolveEvent} from "../sense-model.js";
import {readEvent,recordAnswer} from "../learning-record.js";
import {newProof,schoolDay} from "../mastery.js";

export function makeFixture() {
  const now = Date.parse("2026-12-26T05:00:00Z");
  const word = (english,meaning,partOfSpeech="n.") => ({
    id:english,english,unitId:"u",partOfSpeech,chineseMeanings:[meaning],
    source:{material:"fixture",page:null},verificationStatus:"unverified"
  });
  const address = word("address","地址","n. & v.");
  address.chineseMeanings.push("處理、應對","向……發表演說");
  address.senses = address.chineseMeanings.map((meaning,i)=>({partOfSpeech:i?"v.":"n.",meaning}));
  address.verbForms = {base:"address",past:"addressed",pastParticiple:"addressed"};
  const words = [address,word("apple","蘋果"),word("river","河流"),word("bridge","橋"),
    word("garden","花園"),word("pencil","鉛筆"),word("look up","查閱","phr.")];
  const bank = {schemaVersion:1,units:[{id:"u",name:"Unit"}],words,
    quizSettings:{wordSettings:{address:{sense:address.senses[0]}},excludedPairs:[]}};
  const source = {sourceKey:"fixture",complete:true,studyRows:new Map(),kinds:new Map(),
    aliases:new Map(words.map(w=>[w.id,w.id])),
    content:{entries:{address:{examples:{
      home:{sentence:"Write your address here.",translation:"請在此寫下地址。"},
      issue:{sentence:"We must address this issue."},
      unknown:{sentence:"An address."}
    }}}},
    approved:["home","issue"].map((id,i)=>({wordId:"address",senseId:null,externalId:id,
      pos:address.senses[i].partOfSpeech,meaningZh:address.chineseMeanings[i],exampleIds:[id],
      importance:i?null:0.8,source:"fixture"}))};
  let n=0;
  const catalog = reconcileCatalog(bank,source,null,()=>(++n).toString(16).padStart(32,"0"));
  const legacy = readEvent({row:["old",new Date(now-2000).toISOString(),1,"基礎","u","address",
    "地址；處理、應對","[]",2,"apple",1,"address",false,false,"address"]});
  const events = [legacy,...words.slice(0,2).map((w,i)=>({...recordAnswer({
    id:"q"+i,wordId:w.id,unitId:"u",meaning:w.chineseMeanings[0],english:w.english,
    skill:"spelling",partOfSpeech:"n.",attempt:0},i?"apple":"adress",
    {sessionId:"round",mode:"基礎",now:now-1000+i}),order:i+1}))];
  const bindings = events.map(e=>resolveEvent(e,catalog)).filter(Boolean);
  const input = {catalog,events,bindings,legacy:[{wordId:"address",missCount:1,familiar:false,
    lastMissedAt:legacy.at,eventIds:["old"]}],decisions:[],epoch:1,sequence:2};
  const states = new Map();
  for (const s of catalog.words.flatMap(w=>w.senses)) {
    const event = events.find(e=>bindings.some(b=>b.eventId===e.id && b.senseId===s.senseId));
    const wrong = event?.isCorrect===false, right = event?.isCorrect===true;
    const bySkill = Object.fromEntries(["zh-en","en-zh","spelling","context-sense","cloze"].map(skill=>
      [skill,{correct:Number(right && skill==="spelling"),wrong:Number(wrong && skill==="spelling"),hinted:0}]));
    states.set(s.senseId,{senseId:s.senseId,mastery:0,history:event?[event.id]:[],
      correctCount:+right,wrongCount:+wrong,
      lastAt:event?.at ?? null,hintIds:[],bySkill,everWrong:wrong,unresolvedMistake:wrong,
      familiar:false,proof:newProof()});
    if (event?.first) Object.assign(states.get(s.senseId).proof,
      {tried:new Set([schoolDay(Date.parse(event.at))]),days:+right,right});
    states.get(s.senseId).mastery = +right;
  }
  const ids = [...states.keys()];
  const approvedPairs = ids.flatMap((a,i)=>ids.slice(i+1).map(b=>[a,b]));
  return {bank,source,input,ctx:{bank,catalog,states,now,approvedPairs}};
}

// Real Sheets cells. Column F says "n." for every row, so verb senses have no
// documented triple.
export const REAL_CELLS = {
  scheme:["方案、配置；n. 陰謀；v. 密謀",[["n.","方案、配置"],["n.","陰謀"],["v.","密謀"]]],
  token:["象徵物、紀念物；n. 代幣；adj. 象徵性的",[["n.","象徵物、紀念物"],["n.","代幣"],["adj.","象徵性的"]]],
  ornament:["裝飾品；v. 裝飾",[["n.","裝飾品"],["v.","裝飾"]]],
  entry:["條目、項目；進入權；參賽作品",[["n.","條目、項目"],["n.","進入權"],["n.","參賽作品"]]],
  relief:["緩解、寬慰；救援物資；浮雕",[["n.","緩解、寬慰"],["n.","救援物資"],["n.","浮雕"]]]
};

export function makeRealFixture() {
  const {bank,source} = makeFixture();
  const simple = bank.words.slice(1,6);
  bank.words = [...Object.entries(REAL_CELLS).map(([id,[gloss]])=>(
    {...simple[0],id,english:id,chineseMeanings:[gloss]})),...simple];
  bank.quizSettings.wordSettings = {};
  Object.assign(source,{complete:false,approved:[],content:{},aliases:new Map(bank.words.map(w=>[w.id,w.id]))});
  return {bank,source};
}

// The catalog v0.17.0 stored for that bank: unlabelled segments stay merged.
export function makeV017Catalog(bank,source) {
  let n = 0;
  const entries = [], words = bank.words.map(w=>{
    const senses = (["entry","relief"].includes(w.id) ? [["n.",w.chineseMeanings[0]]] :
      REAL_CELLS[w.id]?.[1] ?? [["n.",w.chineseMeanings[0]]]).map(([pos,meaningZh])=>{
      const senseId = "s_"+(++n).toString(16).padStart(32,"a");
      entries.push({wordId:w.id,senseId,externalIds:[],fingerprints:[makeFingerprint(source.sourceKey,w.id,pos,meaningZh)],
        exampleIds:[],importanceSource:null,state:"active"});
      return {wordId:w.id,senseId,pos,meaningZh,importance:null,examples:[]};
    });
    return {wordId:w.id,unitId:w.unitId,english:w.english,kind:"word",senses};
  });
  return {words,map:{version:1,generation:1,sourceKey:source.sourceKey,entries,pending:[],
    words:bank.words.map(w=>({wordId:w.id,localAliases:[],sheetIds:[w.id],head:w.english}))},
    synonyms:{},conflicts:[],bankToken:JSON.stringify(bank)};
}
