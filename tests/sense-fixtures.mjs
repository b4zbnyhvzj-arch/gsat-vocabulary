import {reconcileCatalog,resolveEvent} from "../sense-model.js";
import {readEvent,recordAnswer} from "../learning-record.js";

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
      correctCount:+right,wrongCount:+wrong,correctStreak:+right,wrongStreak:+wrong,
      lastAt:event?.at ?? null,hintIds:[],bySkill,everWrong:wrong,unresolvedMistake:wrong,
      familiar:false,stage:{hits:+right,days:[],contextHits:0,misses:+wrong}});
  }
  const ids = [...states.keys()];
  const approvedPairs = ids.flatMap((a,i)=>ids.slice(i+1).map(b=>[a,b]));
  return {bank,source,input,ctx:{bank,catalog,states,now,approvedPairs}};
}
