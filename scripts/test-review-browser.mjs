// Run explicitly with Node 24 and a desktop Chrome. Disposable origin/profile,
// synthetic bank, no credentials, no Google connection, no public server.
import {createHash} from "node:crypto";
import {createServer} from "node:http";
import {spawn} from "node:child_process";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {once} from "node:events";

async function exercise() {
  const bank = {schemaVersion:1, units:[{id:"u",name:"Unit",textbook:"B"}],
    words:["apple","cat","desk","box","pen"].map((english,i)=>({id:"w"+i,unitId:"u",english,
      partOfSpeech:"n.",chineseMeanings:["義"+i],source:{material:"sample",page:null},verificationStatus:"unverified"})),
    quizSettings:{wordSettings:{},excludedPairs:[]}};
  const studyKey="gsat-vocabulary:v1";
  const check=(v,label)=>{if(!v)throw Error(label)};
  const frame=document.createElement("iframe");
  document.body.append(frame);
  const $=q=>frame.contentDocument.querySelector(q);
  const wait=async (fn,label)=>{
    for(let i=0;i<250;i++){
      if(await fn())return;
      await new Promise(r=>setTimeout(r,20));
    }
    throw Error(label+" "+["#answer-error","#review-quiz-error","#storage-recovery-status","#load-status"]
      .map(id=>$(id)?.textContent).join("/"));
  };
  const click=q=>$(q).click();
  const asked=[];
  let allowRestart=true;
  const endFromMenu=()=>{ click("#review-more-actions"); click("#review-abandon"); };
  const end=q=>{ click(q); check($("#end-confirm-sheet").open,"ending asks first "+q); click("#end-confirm-stop"); };
  const change=(q,value)=>{ $(q).value=value; $(q).dispatchEvent(new Event("change",{bubbles:true})); };
  const load=async ()=>{
    await new Promise(resolve=>{frame.onload=resolve;frame.src="/";});
    await wait(()=>$(".unit-row"),"startup");
    // Starting over an unfinished quiz asks first.
    frame.contentWindow.confirm=text=>{asked.push(text);return allowRestart;};
  };
  const mistakes=()=>JSON.parse(localStorage[studyKey]).mistakes;
  localStorage["gsat-vocabulary:bank:v1"]=JSON.stringify(bank);
  localStorage["gsat:auto"]="false";
  localStorage["gsat:sheets-study:v1"]=JSON.stringify(bank.words.map(w=>[w.id,[w.english,"A sentence.","a phrase","","","一句","片語","[test]"]]));
  localStorage[studyKey]=JSON.stringify({mistakes:[{wordId:"w0",unitId:"u",missCount:3,
    lastMissedAt:"2025-01-01T00:00:00.000Z",familiar:false}],quizResults:[]});
  // Open the original v1 database first, including a real pending row.
  const legacy=["legacy","2025-01-01T00:00:00.000Z",30,"基礎","u","w0","義0","[]",2,"box",1,"apple",false,false,"w0"];
  const openV1=()=>new Promise((resolve,reject)=>{
    const req=indexedDB.open("gsat-vocabulary:attempts",1);
    req.onupgradeneeded=()=>req.result.createObjectStore("events",{keyPath:"id"}).createIndex("pending","pending");
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
  });
  const original=await openV1();
  await new Promise((resolve,reject)=>{
    const tx=original.transaction("events","readwrite");
    tx.objectStore("events").add({id:"legacy",row:legacy,pending:1});
    tx.oncomplete=resolve;tx.onabort=reject;
  });
  original.close();
  const beforeUpgrade=localStorage[studyKey];
  const {createLearningData,makeLearningBackup}=await import("/learning-data.js");
  const {reviewEngine,senseReviewEngine}=await import("/review.js");
  const {historyRows,marker,pendingCount,readSenseMeta,pending,heldEvents,heldCount,markSent}=await import("/attempts.js");
  const data=createLearningData(localStorage,navigator.locks);
  const engine=reviewEngine(data,null);
  const sense=senseReviewEngine(data,null);
  const curSession=async(eng=engine,sEng=sense)=>(await sEng.activeSession())??(await sEng.resume())??(await eng.resume());
  await load();
  // On a slow start the card first keeps its place with the button already there.
  await wait(()=>!$("#home-review-action").hidden && !$("#home-review-card").classList.contains("is-waiting"),"home allows a bank without scheduled events");
  const initial=await engine.query(bank);
  check(initial.stats.total===5 && initial.stats.untested===4 && initial.stats.strengthen===5,"initial partition");
  check($("#home-review-title").textContent.includes("1 字") || $("#home-review-title").textContent.includes("練習 1 個"),"home count excludes fresh words");
  check(!$(".unit-mastery-tag").hidden && $(".unit-mastery-tag").textContent==="掌握 0%","unit mastery on home");
  click("#home-review-action");
  await wait(()=>!$("#quiz-screen").hidden,"home start");
  const homeSession=await curSession();
  check(homeSession.initial===2 && homeSession.questions.every(q=>q.wordId==="w0") && homeSession.questions.map(q=>q.skill).join()==="zh-en,en-zh","home selected non-mistake");
  end("#end-review-quiz");
  await wait(()=>!$("#home-review-action").disabled && !$("#home-review-card").hidden && !$(".unit-row").closest("[hidden]"),"home return");
  click(".unit-row");
  check(!$("#detail-mastery-badge").hidden && $("#detail-mastery-badge").textContent==="掌握 0%","unit mastery on detail");
  click("#start-quiz");
  await wait(()=>!$("#quiz-screen").hidden && $(".quiz-option"),"quiz");
  const wrong=()=>[...frame.contentDocument.querySelectorAll(".quiz-option")].find(o=>
    bank.words.some(w=>w.chineseMeanings[0]!==$("#question-meaning").textContent && o.textContent.includes(w.english)));
  const b=wrong(); b.click(); b.click();
  await wait(()=>!$("#next-question").hidden,"wrong");
  check((await historyRows()).length===2 && $(".quiz-option-translation"),"double click/translation");
  check(JSON.parse(localStorage[studyKey]).quizResults[0].totalQuestions===1,"per answer");
  // Exercise the real answer/IndexedDB/UI path with controlled speech events.
  click("#next-question");
  const win=frame.contentWindow;
  let utterance;
  const voice={getVoices:()=>[],cancel(){},speak(u){utterance=u;this.speaking=true;u.onstart();}};
  Object.defineProperty(win,"speechSynthesis",{configurable:true,value:voice});
  click("#auto-speech");
  const timings=[];
  // Count the answers only, not what the page still reads from before them.
  for(let quiet=0;quiet<5;) { const {held,pending}=await navigator.locks.query(); quiet=held.length||pending.length?0:quiet+1; await new Promise(r=>setTimeout(r,20)); }
  let bankReads=0, bankParses=0;
  const parse=win.JSON.parse, bankText=localStorage["gsat-vocabulary:bank:v1"];
  win.JSON.parse=function(text,...rest){
    if(text===bankText) bankParses++;
    return parse.call(this,text,...rest);
  };
  const getItem=win.Storage.prototype.getItem;
  win.Storage.prototype.getItem=function(key){
    if(key==="gsat-vocabulary:bank:v1") bankReads++;
    return getItem.call(this,key);
  };
  for (const i of [2,3]) {
    const target=bank.words.find(w=>w.chineseMeanings[0]===$("#question-meaning").textContent);
    utterance=null;
    [...frame.contentDocument.querySelectorAll(".quiz-option")].find(o=>o.textContent.includes(target.english)).click();
    check(utterance?.text===target.english,"speech must start during click");
    await wait(()=>$(".quiz-option.is-correct"),"answer saved");
    check($("#question-count").textContent.startsWith(i+" /"),"advanced before speech ended");
    const end=performance.now();
    voice.speaking=false;
    if(i===2) utterance.onend();
    else voice.pending=true;
    await wait(()=>$("#question-count").textContent.startsWith((i+1)+" /"),"speech advance");
    const elapsed=performance.now()-end;
    timings.push(Math.round(elapsed));
    check(elapsed < (i===2 ? 150 : 250),"delayed speech advance "+elapsed);
    utterance.onend();
  }
  win.Storage.prototype.getItem=getItem;
  win.JSON.parse=parse;
  // Each answer compares the stored bank once, in the lock that saves it. It must not parse it again.
  check(bankReads<=2 && bankParses===0,"two answers read the vocabulary bank "+bankReads+" times and parsed it "+bankParses+" times");
  delete win.speechSynthesis;
  click("#auto-speech");
  click("#leave-quiz");
  await wait(()=>$(".unit-mastery-tag")?.textContent==="掌握 20%","two correct answers earn half credit each");
  click("#settings-tab");
  const diagnostic=$("#quiz-timings");
  // Each row is written after the next question has been painted.
  await wait(()=>diagnostic.querySelectorAll("li").length===2,"DEV timing rows");
  check(!diagnostic.hidden && diagnostic.querySelectorAll("li").length===2,"DEV timings missing");
  check(diagnostic.textContent.includes("正常結束") && diagnostic.textContent.includes("佇列未清"),
    "speech completion path missing");
  // The end notice is only reported when it arrived, and rows run to the painted screen.
  const rows=[...diagnostic.querySelectorAll("li")].map(r=>r.textContent);
  check(rows[1].match(/結束通知 \d+/) && rows[0].includes("結束通知 未收到") &&
    rows.every(r=>/新題畫面 \d+/.test(r)),"DEV timing segments "+rows.join(" / "));
  check(!bank.words.some(w=>diagnostic.textContent.includes(w.english)),"word leaked into timings");
  click("#review-tab");
  await wait(()=>!$("#start-review-quiz").disabled,"review");
  check($("#review-list").children.length===mistakes().length,"default mistakes");
  change("#review-history","all");
  check($("#review-list").children.length===5 && $("#review-tracked-count").textContent==="5","whole list");
  check(!/到期|逾期|複習期限/.test(frame.contentDocument.body.textContent),"deadline labels");
  // The list and the review are filtered separately.
  change("#review-category","mastered");
  check($("#start-review-quiz").disabled && $("#review-list").children.length===5,"review category leaves the list alone");
  change("#review-category","");
  const metric=key=>$('.review-metric-btn[data-category="'+key+'"]');
  metric("mastered").click();
  check(!$("#start-review-quiz").disabled && !$("#review-list").children.length && metric("mastered").getAttribute("aria-pressed")==="true","empty category");
  check($("#review-strengthen-count").textContent==="3","category filter preserves sibling counts");
  metric("strengthen").click();
  check(metric("mastered").getAttribute("aria-pressed")==="false" && $("#review-list").children.length===3,"one category at a time");
  change("#review-history","untested");
  metric("strengthen").click();
  check(metric("strengthen").getAttribute("aria-pressed")==="false","second tap clears the category");
  const report=await engine.query(bank);
  check($("#review-list").children.length===report.stats.untested,"cross-tab invalidation");
  check(!$("#review-list").textContent.includes("0%") && !$("#review-list").textContent.includes("錯 "),
    "untested became mistakes");
  change("#review-history","mistakes");
  check($("#review-list").children.length===mistakes().length,"mistakes only");
  change("#review-history","all");
  click("#start-review-quiz");
  await wait(()=>!$("#quiz-screen").hidden,"smart");
  check(!$("#end-review-quiz").hidden,"early-end button visible in review");
  const active=await curSession();
  check(active.initial===mistakes().length && active.questions.every(q=>mistakes().some(m=>m.wordId===q.wordId)),"mixed selection");
  const first=active.questions[0];
  frame.contentDocument.querySelectorAll(".quiz-option")[first.options.findIndex(o=>!o.isCorrect)].click();
  await wait(()=>!$("#next-question").hidden,"retest");
  const paused=await curSession();
  check(paused.index===1 && paused.questions.length===paused.initial+1,"retest queued");
  await load(); click("#review-tab");
  await wait(()=>!$("#review-resume").hidden,"resume");
  check(!$("#review-resume-wrap").hidden && !$("#review-abandon").hidden,"abandon button visible");
  click("#review-resume");
  await wait(()=>!$("#quiz-screen").hidden,"reopened");
  const resumed=await curSession();
  check(JSON.stringify(resumed)===JSON.stringify(paused),"order changed");
  const p1q=paused.questions[1], p1Raw=p1q.prompt??p1q.meaning, p1Pos=$("#question-pos").textContent;
  const p1Expected=p1Pos&&p1Raw.startsWith(p1Pos+" ")?p1Raw.slice(p1Pos.length+1):p1Pos&&p1Raw.endsWith(" "+p1Pos)?p1Raw.slice(0,-(p1Pos.length+1)):p1Raw;
  check($("#question-meaning").textContent===p1Expected,"cursor");
  while(!$("#quiz-screen").hidden){
    const s=await curSession(), q=s.questions[s.index];
    frame.contentDocument.querySelectorAll(".quiz-option")[q.options.findIndex(o=>o.isCorrect)].click();
    await wait(()=>$("#quiz-screen").hidden || $("#question-count").textContent.startsWith((s.index+2)+" /"),"advance");
  }
  await wait(()=>$("#result-unit").textContent.includes("重測 1"),"summary "+$("#result-unit").textContent);
  check(!$("#result-mistakes-section").hidden && !$("#result-schedule-section").hidden,"result mistakes and schedule both visible");
  check($("#result-mistakes-section").getBoundingClientRect().top < $("#result-schedule-section").getBoundingClientRect().top,"wrong words placed above schedule list");
  const corrected=await engine.query(bank);
  check(corrected.items.filter(item=>item.everWrong).every(item=>item.level===2),"review corrections earn Lv2");
  click("#review-tab");
  await wait(()=>!$("#start-review-quiz").disabled,"study");
  click("#start-review-quiz");
  await wait(()=>!$("#quiz-screen").hidden,"second review for early end");
  end("#end-review-quiz");
  await wait(()=>!$("#review-screen").hidden && $("#review-resume-wrap").hidden && !$("#start-review-quiz").disabled,"ended from quiz");
  click("#start-review-quiz");
  await wait(()=>!$("#quiz-screen").hidden,"third review for banner abandon");
  click("#leave-quiz");
  await wait(()=>!$("#review-resume-wrap").hidden && !$("#review-abandon").hidden,"paused for banner abandon");
  endFromMenu();
  await wait(()=>$("#review-resume-wrap").hidden,"abandoned from banner");
  check(await curSession()===null,"session cleared after abandon");
  // B2: single-sense v2 review reload -> resume -> abandon
  const singleSenseBtn=[...frame.contentDocument.querySelectorAll(".review-sense-btn")].find(b=>b.textContent==="練此義" && !b.disabled);
  check(Boolean(singleSenseBtn),"single-sense practice button present");
  singleSenseBtn.click();
  await wait(()=>!$("#quiz-screen").hidden,"single-sense v2 started");
  const v2Started=await sense.activeSession();
  check(v2Started?.version===2,"single-sense session is v2");
  await load(); click("#review-tab");
  await wait(()=>!$("#review-resume").hidden && !$("#review-abandon").hidden,"v2 resume and abandon visible after reload");
  click("#review-resume");
  await wait(()=>!$("#quiz-screen").hidden,"v2 resumed after reload");
  click("#leave-quiz");
  await wait(()=>!$("#review-screen").hidden && !$("#review-resume-wrap").hidden && !$("#review-abandon").hidden,"v2 paused for abandon");
  endFromMenu();
  await wait(()=>$("#review-resume-wrap").hidden,"v2 abandoned");
  check(await sense.activeSession()===null,"v2 session cleared after abandon");
  const n=(await historyRows()).length;
  change("#review-mode","study"); click("#start-review-quiz");
  await wait(()=>!$("#study-screen").hidden,"study opened");
  check($("#study-kk").textContent==="[test]" && ($("#study-senses").textContent+$("#study-examples").textContent).includes("一句"),"enrichment");
  {
    // The phonetic stands beside a short word, wraps below a long one, and takes no room when absent.
    const word=$("#study-word"), kk=$("#study-kk"), stack=word.parentElement, before=[word.textContent,kk.textContent,frame.width];
    const box=e=>e.getBoundingClientRect();
    frame.width=390; word.textContent="tuna"; kk.textContent="[ˈtunə]";
    check(box(kk).left>=box(word).right && box(kk).bottom<=box(word).bottom+2 && box(kk).top>=box(word).top,"phonetic beside the word");
    const alone=box(word).height;
    check(Math.abs(box(stack).height-alone)<=2,"phonetic adds no line "+box(stack).height+"/"+alone);
    for(const width of [320,390,430]) for(const [w,k] of [["intercontinental","[ˌɪntɚˌkɑntəˈnɛntəl]"],["torment","n. [ˈtɔrˌmɛnt]; v. [tɔrˈmɛnt]"],["realistic-looking","[ˌriəˈlɪstɪkˌlʊkɪŋ]"]]) {
      frame.width=width; word.textContent=w; kk.textContent=k;
      check(box(kk).right<=box(stack).right+1 && box(word).right<=box(stack).right+1 && box(stack).right<=box($("#study-speak")).left &&
        frame.contentDocument.documentElement.scrollWidth<=width,"phonetic fits at "+width+" "+w);
    }
    kk.hidden=true; word.textContent="tuna";
    check(Math.abs(box(stack).height-alone)<=2 && box(kk).width===0,"no phonetic leaves no gap");
    kk.hidden=false; [word.textContent,kk.textContent,frame.width]=before;
  }
  click("#study-close");
  await wait(()=>!$("#start-review-quiz").disabled,"return");
  check((await historyRows()).length===n,"study must not credit");
  change("#review-mode","custom"); change("#review-skill","spelling"); change("#review-limit","1");
  click("#start-review-quiz");
  await wait(()=>$("#quiz-options input"),"spelling");
  $("#quiz-options input").value=(await curSession()).questions[0].english;
  click("#quiz-options button");
  await wait(()=>!$("#result-screen").hidden,"spelling complete");
  check((await pendingCount())===1,"DEV changed original queue");
  const rollback=await openV1();
  const get=key=>new Promise((resolve,reject)=>{
    const r=rollback.transaction("events").objectStore("events").get(key);
    r.onsuccess=()=>resolve(r.result); r.onerror=()=>reject(r.error);
  });
  check(JSON.stringify((await get("legacy")).row)===JSON.stringify(legacy),"old row altered");
  check((await get(["review-v1","","before-v2"])).raw===beforeUpgrade,"pre-migration backup");
  rollback.close();
  check((await engine.history())[0].first===null,"legacy first attempt guessed");
  check(mistakes().find(m=>m.wordId==="w0").missCount>=3,"history lost");
  const start=await engine.start(bank,{mode:"custom",skill:"spelling",limit:1});
  const before=mistakes().reduce((n,m)=>n+m.missCount,0);
  const raw=Storage.prototype.setItem;
  Storage.prototype.setItem=function(k,v){if(k===studyKey)throw Error("injected");return raw.call(this,k,v)};
  let failed=false;
  try { await engine.submit(start.questions[0].id,"error"); } catch(e){ failed=e.message==="injected"; }
  Storage.prototype.setItem=raw;
  check(failed && localStorage[marker],"redo not staged");
  await data.open(); await data.open();
  check(!localStorage[marker] && mistakes().reduce((n,m)=>n+m.missCount,0)===before+1,"redo exactly once");
  const q=(await engine.resume()).questions[1];
  const results=await Promise.allSettled([engine.submit(q.id,q.english,{alias:"S",keepSpelling:true}),engine.submit(q.id,q.english,{alias:"S",keepSpelling:true})]);
  check(results.filter(r=>r.status==="fulfilled").length===1,"concurrent commit");
  check((await engine.finish(start.id)).retests===1,"finished");
  const count=(await historyRows()).length;
  const snapshot=await data.snapshot(bank);
  const stable=JSON.stringify((await engine.query(bank)).items);
  const same=await data.restore(JSON.stringify(makeLearningBackup(snapshot.bank,snapshot.history)),snapshot.token);
  const reopened=reviewEngine(createLearningData(localStorage,navigator.locks),same.revision);
  check(stable===JSON.stringify((await reopened.query(bank)).items),"replay changed after same-data restore");
  check((await reopened.query(bank)).stats.untested===report.stats.untested,"smart touched new words");
  const restored=await data.restore(JSON.stringify(makeLearningBackup(bank,JSON.parse(beforeUpgrade))),snapshot.token);
  const other=reviewEngine(data,restored.revision);
  const senseOther=senseReviewEngine(data,restored.revision);
  check((await other.history()).length===0 && !(await other.resume()),"stale events after restore");
  const restoredReport=await other.query(bank);
  check(restoredReport.stats.untested===4 && restoredReport.items.every(w=>w.level===0),"fabricated restore evidence");
  check((await historyRows()).length===count && mistakes()[0].missCount===3,"old revision erased");
  let stale=false;
  try { await engine.resume(); } catch { stale=true; }
  check(stale,"stale tab permitted");
  await wait(async()=> (await caches.keys()).some(k=>k.includes("v0.19.36")),"sw install");
  for(const path of ["review","review-session","mastery","confusion","learning-record","review-scheduler","sense-model","sense-migration","sense-mastery-config","sense-mastery","adaptive-config","adaptive-quiz","sense-review"])
    await wait(async()=>!!await caches.match("/"+path+".js"),"offline "+path);
  await navigator.serviceWorker.ready;
  await fetch("/bump-sw?broken=1");
  const swReg = await frame.contentWindow.navigator.serviceWorker.getRegistration();
  await swReg.update();
  await wait(()=>!$("#update-banner").hidden && $("#update-banner-title").textContent==="更新失敗","failed update shown");
  check($("#update-apply").textContent==="再試一次" && !$("#update-apply").disabled,"failed update offers a retry");
  check($("#update-banner-desc").textContent.includes("學習紀錄不受影響"),"failed update says records are safe");
  check(!swReg.waiting && swReg.active.state==="activated","failed update keeps the installed version");
  // A server that still has the previous app.js answers 200. That is a failed update too.
  await fetch("/bump-sw?stale=1");
  click("#update-apply");
  check($("#update-banner-title").textContent!=="更新失敗","retry starts again");
  await wait(()=>$("#update-banner-title").textContent==="更新失敗","previous file refused");
  check(!swReg.waiting && swReg.active.state==="activated","previous file keeps the installed version");
  await fetch("/bump-sw");
  click("#update-apply");
  await wait(()=>!$("#update-banner").hidden && !$("#update-apply").disabled,"update banner ready");
  const beforeUpdateReload = new Promise(resolve => frame.addEventListener("load", resolve, {once:true}));
  click("#update-apply");
  await beforeUpdateReload;
  await wait(()=>!$("#home").hidden && $("#update-banner").hidden,"reloaded with new sw");
  check((await caches.keys()).some(k=>k.includes("-next")),"new sw cache active");
  await fetch("/offline");
  await load();
  await wait(()=>!$(".unit-mistake-tag").hidden && $(".unit-mistake-tag").textContent.includes("1 錯題"),"unit mistake badge before daily");
  // Restored v1-only mistake w0 must stay isolated in #review-legacy-section, NOT mixed into home sense daily!
  await wait(()=>$("#home-review-card").hidden,"B1 legacy-only mistake excluded from home sense recommendation");
  click("#review-tab");
  await wait(()=>!$("#review-legacy-section").hidden,"B1 legacy-only mistake shown in dedicated legacy section");
  check($("#start-review-quiz").disabled,"B1 sense review stays empty instead of silently falling back to legacy");
  // Start legacy practice scoped strictly to legacy wordIds (w0) and record a real sense mistake for offline daily
  $("#review-legacy-section").open=true;
  click("#review-legacy-start");
  await wait(()=>!$("#quiz-screen").hidden,"legacy scoped practice started");
  const legacySes=await curSession(other,senseOther);
  check(legacySes.questions.every(q=>q.wordId==="w0"),"legacy practice strictly scoped to legacy wordIds");
  end("#end-review-quiz");
  await wait(()=>!$("#review-screen").hidden,"ended legacy practice");
  // Now record a real sense wrong answer on w0 so offline daily runs cleanly on sense v2
  const w0Snap=await senseOther.snapshot();
  const w0SenseId=w0Snap.catalog.words.find(w=>w.wordId==="w0").senses[0].senseId;
  const w0Plan=await senseOther.plan(bank,{unitIds:["u"],senseIds:[w0SenseId],limit:1,random:()=>0.1});
  await senseOther.quiz(w0Plan.questions[0],w0Plan.questions[0].options.findIndex(o=>!o.isCorrect),{sessionId:"seed-w0",mode:"自適應",upload:false},{id:"seed-w0",unitId:"u",totalQuestions:0,correctCount:0});
  await load();
  await wait(()=>!$("#home-review-card").hidden,"offline daily");
  click("#home-review-action");
  await wait(()=>!$("#quiz-screen").hidden,"daily start");
  const daily=await curSession(other,senseOther);
  for(const [i,q] of daily.questions.entries()){
    await wait(()=>$("#question-count").textContent===(i+1)+" / 2","daily direction "+i);
    frame.contentDocument.querySelectorAll(".quiz-option")[q.options.findIndex(o=>o.isCorrect)].click();
  }
  await wait(()=>!$("#result-screen").hidden,"daily finish");
  frame.contentWindow.scrollTo(0, 400);
  await wait(()=>frame.contentDocument.querySelectorAll("#result-schedule-list li").length===2,"daily schedule rows");
  const dailyRows=[...frame.contentDocument.querySelectorAll("#result-schedule-list li")];
  check(dailyRows.length===2 && dailyRows.every(row=>row.querySelector(".badge-lv2")),"a right daily answer after a miss gives Lv2");
  check($("#result-mistakes-section").hidden,"all-correct round hides mistakes section");
  // B5: explicitly include backups and verify exactly 1 migration backup (no redundant backups)
  const senseBackups=(await readSenseMeta(restored.revision,{includeBackups:true})).filter(r=>r.id[2]==="backup");
  check(senseBackups.length===1,"B5 exactly 1 migration backup: "+senseBackups.length);
  click("#result-back");
  await wait(()=>$("#home-review-card").hidden && !$(".unit-row").closest("[hidden]"),"daily cleared");
  check(frame.contentWindow.scrollY === 0, "home returns at top");
  await wait(()=>$(".unit-mistake-tag").hidden,"unit mistake tag cleared after correct answer");
  check(!$(".unit-row").textContent.includes("最佳"),"home unit hides best score badge");
  click(".unit-row");
  await wait(()=>!$("#unit-detail").hidden,"open unit detail");
  check($("#detail-mistake-badge").hidden,"detail mistake badge cleared after correct answer");
  check(!$("#detail-progress").textContent.includes("最佳"),"unit detail hides best score badge");
  // Verify single-sense study screen hides 0/1 summary, keeps POS/level visible & masks Chinese when toggled
  click("#start-study");
  await wait(()=>!$("#study-screen").hidden && !$("#study-senses").hidden,"study single sense rendered");
  check($("#study-sense-summary").hidden,"single-sense hides 已掌握 0/1 summary");
  click("#study-hide-toggle");
  check(!$("#study-meaning-content").hidden && $("#study-senses .learn-sense-meaning").hidden && !$("#study-senses .learn-sense-pos").hidden && !$("#study-reveal-btn").hidden,"study hide chinese masks meaning while keeping pos/level");
  click("#study-hide-toggle");
  click("#study-close");
  await wait(()=>!$("#unit-detail").hidden,"return unit detail from study");
  // Deterministic option stability (both correct and wrong) + B6 adaptive draws rotation across reload
  const adaptiveRadio = frame.contentDocument.querySelector('input[name="unit-direction"][value="adaptive"]');
  adaptiveRadio.checked = true;
  adaptiveRadio.dispatchEvent(new Event("change", {bubbles:true}));
  check($("#unit-direction-desc").textContent.includes("每個詞義的掌握度"),"4.3 adaptive direction description");
  change("#unit-limit","custom");
  $("#unit-limit-custom").value="3";
  click("#start-quiz");
  await wait(()=>!$("#quiz-screen").hidden && $("#quiz-mode").textContent.includes("智慧測驗"),"adaptive quiz start");
  check($("#quiz-coverage").textContent.length > 0 && !$("#quiz-coverage").textContent.includes("自適應"),"4.4 quiz coverage shows reason");
  await wait(()=>!$("#quiz-screen").classList.contains("nav-enter-forward") && !$("#quiz-screen").classList.contains("nav-enter-back"),"quiz entrance settled");
  // Question 1: deterministic WRONG answer -> all 4 options keep exact DOM nodes and left/top/width/height <= 2px
  const optButtons1 = [...frame.contentDocument.querySelectorAll(".quiz-option")];
  check(optButtons1.length === 4, "adaptive quiz renders 4 options");
  const beforeWrongRects = optButtons1.map(b => b.getBoundingClientRect());
  const q1Meaning = $("#question-meaning").textContent;
  // Smart practice may ask in either direction, so match both sides of a word.
  const mentions = (text, w) => text.includes(w.chineseMeanings[0]) || text.includes(w.english);
  const wrongIdx = optButtons1.findIndex(b => bank.words.some(w => !mentions(q1Meaning, w) && mentions(b.textContent, w)));
  check(wrongIdx >= 0, "found deterministic wrong option");
  optButtons1[wrongIdx].click();
  await wait(()=>!$("#next-question").hidden,"adaptive wrong answer stopped for manual advance");
  const afterWrongNodes = [...frame.contentDocument.querySelectorAll(".quiz-option")];
  check(optButtons1.every((el, i) => el === afterWrongNodes[i]), "wrong answer keeps exact same option DOM nodes");
  const afterWrongRects = afterWrongNodes.map(b => b.getBoundingClientRect());
  check(beforeWrongRects.every((r, i) => Math.abs(r.left - afterWrongRects[i].left) <= 2 && Math.abs(r.top - afterWrongRects[i].top) <= 2 && Math.abs(r.width - afterWrongRects[i].width) <= 2 && Math.abs(r.height - afterWrongRects[i].height) <= 2), "no option jump on wrong");
  check(optButtons1[wrongIdx].dataset.state === "wrong" && optButtons1[wrongIdx].querySelector(".quiz-option-state"), "wrong non-color icon + state");
  check(optButtons1.some(b => b.dataset.state === "correct" && b.querySelector(".quiz-option-state")), "correct non-color icon + state");
  click("#next-question");
  await wait(()=>$("#question-count").textContent.startsWith("2 /"),"adaptive question 2");
  // Question 2: deterministic CORRECT answer -> all 4 options keep exact DOM nodes and left/top/width/height <= 2px, advances to Q3
  const optButtons2 = [...frame.contentDocument.querySelectorAll(".quiz-option")];
  const beforeRects = optButtons2.map(b => b.getBoundingClientRect());
  const q2Meaning = $("#question-meaning").textContent;
  const okIdx = optButtons2.findIndex(b => bank.words.some(w => mentions(q2Meaning, w) && mentions(b.textContent, w)));
  check(okIdx >= 0, "found deterministic correct option");
  optButtons2[okIdx].click();
  await wait(()=>optButtons2[okIdx].dataset.state === "correct","adaptive correct answer graded");
  const afterOkNodes = [...frame.contentDocument.querySelectorAll(".quiz-option")];
  check(optButtons2.every((el, i) => el === afterOkNodes[i]), "correct answer keeps exact same option DOM nodes");
  check(!optButtons2[okIdx].classList.contains("is-wrong") && optButtons2[okIdx].querySelector(".quiz-option-state"), "correct button has check icon and no wrong class");
  const afterRects = optButtons2.map(b => b.getBoundingClientRect());
  check(beforeRects.every((r, i) => Math.abs(r.left - afterRects[i].left) <= 2 && Math.abs(r.top - afterRects[i].top) <= 2 && Math.abs(r.width - afterRects[i].width) <= 2 && Math.abs(r.height - afterRects[i].height) <= 2), "no option jump on correct");
  await wait(()=>$("#question-count").textContent.startsWith("3 /"),"correct answer advances to Q3");
  click("#leave-quiz");
  await wait(()=>!$("#unit-detail").hidden,"leave adaptive quiz");
  const drawsAfterAdaptive1 = JSON.parse(localStorage[studyKey]).draws?.find(d => d.unitId === "u")?.wordIds ?? [];
  check(drawsAfterAdaptive1.length === 3, "B6 adaptive round 1 persisted 3 draws");
  // Reload and start round 2 with limit 2 -> must draw the remaining 2 unseen words
  await load();
  click(".unit-row");
  await wait(()=>!$("#unit-detail").hidden,"unit detail after reload for adaptive round 2");
  const adaptiveRadio2 = frame.contentDocument.querySelector('input[name="unit-direction"][value="adaptive"]');
  adaptiveRadio2.checked = true;
  adaptiveRadio2.dispatchEvent(new Event("change", {bubbles:true}));
  change("#unit-limit","custom");
  $("#unit-limit-custom").value="2";
  click("#start-quiz");
  await wait(()=>!$("#quiz-screen").hidden && $("#quiz-mode").textContent.includes("智慧測驗"),"adaptive round 2 start");
  const drawsAfterAdaptive2 = JSON.parse(localStorage[studyKey]).draws?.find(d => d.unitId === "u")?.wordIds ?? [];
  check(drawsAfterAdaptive2.length === 5 && new Set(drawsAfterAdaptive2).size === 5, "B6 adaptive round 2 rotated remaining unseen words");
  click("#leave-quiz");
  await wait(()=>!$("#unit-detail").hidden,"leave adaptive round 2");
  const zhRadio = frame.contentDocument.querySelector('input[name="unit-direction"][value="zh"]');
  zhRadio.checked = true;
  zhRadio.dispatchEvent(new Event("change", {bubbles:true}));
  change("#unit-limit","all");
  click("#review-tab");
  await wait(()=>!$("#start-review-quiz").disabled,"offline review");
  change("#review-mode","weak");
  click("#start-review-quiz");
  await wait(()=>!$("#quiz-screen").hidden,"offline weak mode");
  check($("#quiz-title").textContent.includes("弱點特訓"),"weak title");
  const {draws: _priorDraws, ...prior}=JSON.parse(localStorage[studyKey]);
  for (const count of [3, 2]) {
    await load();
    if (count===3) {
      click(".unit-row");
      change("#unit-limit","custom");
      $("#unit-limit-custom").value=String(count);
      click("#start-quiz");
    } else {
      check(!$("#mix-toggle").hidden,"single-unit selection available");
      click("#mix-toggle");
      click("#mix-all");
      check(!$("#mix-limit-row").hidden,"single-unit limit visible");
      change("#mix-limit","custom");
      $("#mix-limit-custom").value=String(count);
      click("#mix-start");
    }
    await wait(()=>!$("#quiz-screen").hidden,"unit draw");
    check($("#quiz-coverage").textContent.includes(count+" / 5"),"sample size");
  }
  const {draws,...records}=JSON.parse(localStorage[studyKey]);
  check(draws[0].wordIds.length===5 && JSON.stringify(records)===JSON.stringify(prior),"reload unseen and preserve scores");
  const backup=JSON.stringify(makeLearningBackup(bank,{...records,draws}));
  await data.restore(JSON.stringify(makeLearningBackup(bank,records)),(await data.snapshot(bank)).token);
  check(!(await data.snapshot(bank)).history.draws,"legacy restore clears draws");
  await data.restore(backup,(await data.snapshot(bank)).token);
  check((await data.snapshot(bank)).history.draws[0].wordIds.length===5,"restore draw history");
  // B1 + B3: gsat:sheets-kinds:v1 persistence, real App study-content.json interception (repo file untouched), multi-sense 1-wrong vs 2-wrong daily 4 questions, and context-sense <mark>
  localStorage.setItem("gsat:sheets-kinds:v1", JSON.stringify([["w0", "單字"], ["w1", "單字"]]));
  const restoredKinds = new Map(JSON.parse(localStorage.getItem("gsat:sheets-kinds:v1") || "[]"));
  check(restoredKinds.get("w0") === "單字" && restoredKinds.size === 2, "B3 sheets kinds persisted");
  const {recommendSenses} = await import("/sense-review.js");
  const polyBank = structuredClone(bank);
  polyBank.words[0].chineseMeanings = ["義0", "別義0"];
  polyBank.words[0].senses = [{partOfSpeech: "n.", meaning: "義0"}, {partOfSpeech: "n.", meaning: "別義0"}];
  const w0Eng = polyBank.words[0].english;
  const polyRev = (await data.snapshot(bank)).token[2];
  const polyData = createLearningData(localStorage, navigator.locks);
  await polyData.writeBank(polyRev, bank, s => s.commitBatch(bank, JSON.stringify(bank), polyBank));
  await fetch("/poly-content?eng=" + encodeURIComponent(w0Eng));
  for (const name of await caches.keys()) {
    const c = await caches.open(name);
    await c.delete(new URL("/data/study-content.json", location.href).href);
  }
  await load();
  await wait(async () => {
    const s = await senseReviewEngine(polyData, polyRev).snapshot();
    const w0 = s.catalog?.words?.find(w => w.wordId === "w0");
    return w0?.senses?.length === 2 && w0.senses.every(se => se.examples.some(ex => ex.quizAllowed));
  }, "B3 real App migration bound approved static study-content.json");
  const polyEngine = senseReviewEngine(polyData, polyRev);
  const polySnap = await polyEngine.snapshot();
  const w0Senses = polySnap.catalog.words.find(w => w.wordId === "w0").senses;
  // Miss only sense 0 -> recommendSenses must exclude untested sense 1
  const p0 = await polyEngine.plan(polyBank, {unitIds: ["u"], senseIds: [w0Senses[0].senseId], limit: 1, random: () => 0.1});
  const wrong0 = p0.questions[0].options.findIndex(o => !o.isCorrect);
  await polyEngine.quiz(p0.questions[0], wrong0, {sessionId: "poly-1", mode: "自適應", upload: false}, {id: "poly-1", unitId: "u", totalQuestions: 0, correctCount: 0});
  const rep1 = await polyEngine.query(polyBank);
  check(rep1.items.length === 1 && recommendSenses(rep1).length === 1, "B1 untested sense excluded: " + JSON.stringify(rep1.items.map(i => [i.sense.meaningZh, i.available])));
  // Miss sense 1 too -> daily two-pass produces 4 initial questions (2 zh-en + 2 en-zh) AND Home UI displays "1 字 · 2 詞義（4 題）"
  const p1 = await polyEngine.plan(polyBank, {unitIds: ["u"], senseIds: [w0Senses[1].senseId], limit: 1, random: () => 0.1});
  const wrong1 = p1.questions[0].options.findIndex(o => !o.isCorrect);
  await polyEngine.quiz(p1.questions[0], wrong1, {sessionId: "poly-2", mode: "自適應", upload: false}, {id: "poly-2", unitId: "u", totalQuestions: 0, correctCount: 0});
  const rep2 = await polyEngine.query(polyBank);
  check(rep2.cards.length === 1 && rep2.cards[0].items.length === 2, "B1 two wrong senses aggregated into 1 card");
  await load();
  await wait(()=>!$("#home-review-card").hidden && $("#home-review-title").textContent.includes("2 詞義"),"B1 home shows 1 word 2 senses");
  check($("#home-review-title").textContent.includes("1 字") && $("#home-review-title").textContent.includes("4 題"),"B1 home shows 1 word, 2 senses, 4 questions: "+$("#home-review-title").textContent);
  // 4.1 & 4.2 & 4.6 polysemous UI checks
  click(".unit-row");
  await wait(()=>!$("#unit-detail").hidden && $("#detail-count").textContent.includes("1 個多義詞"),"4.1 unit detail shows polysemous count");
  click("#manage-words");
  await wait(()=>!$("#word-manager").hidden && $("#managed-words .managed-word-poly")?.textContent === "2 義","4.1 manage words shows 2 義 badge and sense rows");
  click("#back-from-words");
  await wait(()=>!$("#unit-detail").hidden,"back to unit detail");
  click("#start-study");
  await wait(()=>!$("#study-screen").hidden && !$("#study-sense-summary").hidden,"4.2 polysemous study shows summary");
  check($("#study-sense-summary").textContent === "已掌握 0／2 義" && frame.contentDocument.querySelectorAll("#study-senses .learn-sense-num").length === 2,"4.2 polysemous study format");
  click("#study-close");
  await wait(()=>!$("#unit-detail").hidden,"back from polysemous study");
  click("#review-tab");
  await wait(()=>!$("#review-screen").hidden && $("#review-list .review-poly-badge")?.textContent === "2 義中錯 2 義","4.6 review card shows 2 義中錯 2 義");
  check(!$("#review-list .review-card-title .badge-lv0, #review-list .review-card-title .badge-lv1, #review-list .review-card-title .badge-lv2, #review-list .review-card-title .badge-lv3"),"4.6 review hides word-level Lv badge when sense enabled");
  click("#units-tab");
  await wait(()=>!$("#home").hidden,"return home from review");
  const polyDaily = await polyEngine.start(polyBank, {mode: "daily", random: () => 0.2});
  check(polyDaily.initial === 4 && polyDaily.questions.slice(0, 2).every(q => q.skill === "zh-en") && polyDaily.questions.slice(2, 4).every(q => q.skill === "en-zh"), "B1 daily two-pass has 4 questions (2 zh-en + 2 en-zh)");
  await polyEngine.abandon(polyDaily.id);
  // 4.4 & 4.5: polysemous adaptive round -> wrong answer shows other senses, finish shows adaptive summary
  click(".unit-row");
  await wait(()=>!$("#unit-detail").hidden,"open unit detail for 4.4/4.5");
  const polyAdaptiveRadio = frame.contentDocument.querySelector('input[name="unit-direction"][value="adaptive"]');
  polyAdaptiveRadio.checked = true;
  polyAdaptiveRadio.dispatchEvent(new Event("change", {bubbles:true}));
  change("#unit-limit","custom");
  $("#unit-limit-custom").value="1";
  click("#start-quiz");
  await wait(()=>!$("#quiz-screen").hidden && $("#quiz-mode").textContent.includes("智慧測驗"),"4.4 polysemous adaptive start");
  check($("#quiz-other-senses").hidden,"4.4 other senses hidden before answer");
  const polyOpts = [...frame.contentDocument.querySelectorAll(".quiz-option")];
  polyOpts[0].click();
  await wait(()=>!$("#result-screen").hidden || !$("#next-question").hidden,"4.4 polysemous answered");
  if (!$("#next-question").hidden) {
    if ($("#quiz-coverage").textContent.includes("多義詞第")) {
      check(!$("#quiz-other-senses").hidden && $("#quiz-other-senses").textContent.includes("也有："),"4.4 wrong answer shows other senses");
    }
    click("#next-question");
    await wait(()=>!$("#result-screen").hidden,"4.5 polysemous adaptive finished");
  }
  await wait(()=>!$("#result-adaptive-section").hidden,"4.5 result shows adaptive changes section");
  check($("#result-title").textContent === "智慧測驗完成" && $("#result-unit").textContent.includes("1 題"),"4.5 result title and mix subtitle");
  click("#result-back");
  await wait(()=>!$("#home").hidden,"return from polysemous result");
  // B3: authorized static example builds context-sense question with range and no translation leak
  const {createSenseFactory} = await import("/adaptive-quiz.js");
  const ctxFactory = createSenseFactory({bank: polyBank, catalog: polySnap.catalog});
  const ctxQ = ctxFactory.build(w0Senses[0].senseId, "context-sense", () => 0.2);
  check(ctxQ && ctxQ.skill === "context-sense" && ctxQ.prompt.slice(...ctxQ.range) === w0Eng && !JSON.stringify(ctxQ).includes("不應洩露"), "B3 authorized static example builds context-sense without translation leak");
  // B3: call real exported writeSyncStorageAtomically on size-inversion quota (220 chars: [200,2,2,2,2] -> [100,89,2,2,34])
  const {writeSyncStorageAtomically} = await import("/sheets.js");
  const invMap = new Map([["k0", "a".repeat(200)], ["k1", "bb"], ["k2", "cc"], ["k3", "dd"], ["k4", "ee"]]);
  const invTotal = () => [...invMap.values()].reduce((s, v) => s + v.length, 0);
  const invStore = {
    getItem: k => invMap.has(k) ? invMap.get(k) : null,
    removeItem: k => invMap.delete(k),
    setItem: (k, v) => {
      const nextTotal = invTotal() - (invMap.get(k)?.length ?? 0) + v.length;
      if (nextTotal > 220) throw Object.assign(new Error("QuotaExceeded"), {name: "QuotaExceededError"});
      invMap.set(k, v);
    },
  };
  let invThrew = false;
  try {
    writeSyncStorageAtomically(invStore, [
      ["k0", "x".repeat(100)], ["k1", "y".repeat(89)], ["k2", "zz"], ["k3", "ww"], ["k4", "q".repeat(34)],
    ]);
  } catch { invThrew = true; }
  check(invThrew && invStore.getItem("k0") === "a".repeat(200) && invStore.getItem("k1") === "bb" && invStore.getItem("k4") === "ee",
    "B3 real writeSyncStorageAtomically handles size-inversion rollback");
  // B1/B5: readError fault injection -> Home & Review block legacy fallback and show error instead of starting word-level review
  const origGet = frame.contentWindow.IDBObjectStore.prototype.get;
  const origGetAll = frame.contentWindow.IDBObjectStore.prototype.getAll;
  frame.contentWindow.IDBObjectStore.prototype.get = function(key) {
    if (Array.isArray(key) && key[0] === "sense-v1") {
      throw new Error("injected sense IDB read failure");
    }
    return origGet.apply(this, arguments);
  };
  frame.contentWindow.IDBObjectStore.prototype.getAll = function(range) {
    if (Array.isArray(range?.lower) && range.lower[0] === "sense-v1") {
      throw new Error("injected sense IDB read failure");
    }
    return origGetAll.apply(this, arguments);
  };
  try {
    click("#review-tab");
    await wait(() => !$("#review-quiz-error").hidden && $("#start-review-quiz").disabled, "B1/B5 readError blocks review legacy fallback");
    check($("#review-list").children.length === 0, "B1/B5 readError shows no legacy review rows");
    click("#units-tab");
    await wait(() => !$("#home-review-error").hidden && $("#home-review-action").hidden, "B1/B5 readError blocks home legacy fallback");
  } finally {
    frame.contentWindow.IDBObjectStore.prototype.get = origGet;
    frame.contentWindow.IDBObjectStore.prototype.getAll = origGetAll;
  }
  // Regression 1: editing a polysemous word invalidates senseCatalogCache and refreshes #managed-words immediately
  click(".unit-row");
  await wait(() => !$("#unit-detail").hidden, "open unit detail for edit cache regression");
  click("#manage-words");
  await wait(() => !$("#word-manager").hidden && $("#managed-words .managed-word"), "open manage words for edit cache regression");
  const firstEditBtn = $("#managed-words .managed-word button.text-btn");
  firstEditBtn.click();
  await wait(() => !$("#word-editor").hidden, "word editor opened");
  const meaningsArea = $('#word-form textarea[name="meanings"]');
  meaningsArea.value = "計畫；n. 詭計";
  $("#word-form").requestSubmit();
  await wait(() => !$("#word-manager").hidden && $("#managed-words").textContent.includes("計畫") && $("#managed-words").textContent.includes("詭計"), "manage words refreshes edited senses without leaving unit");
  check(!$("#managed-words").textContent.includes("方案"), "stale cached senses cleared after edit");
  click("#back-from-words");
  await wait(() => !$("#unit-detail").hidden, "back to unit detail after edit");
  // Regression 2: study fallback branch (no catalog / legacy with word.senses.length > 1) hides #study-meaning-content when masked
  const bankForFallback = JSON.parse(localStorage["gsat-vocabulary:bank:v1"]);
  bankForFallback.words[0].partOfSpeech = "n.";
  bankForFallback.words[0].chineseMeanings = ["薄荷", "造幣廠"];
  bankForFallback.words[0].senses = [
    {partOfSpeech: "n.", meaning: "薄荷"},
    {partOfSpeech: "n.", meaning: "造幣廠"},
  ];
  localStorage["gsat-vocabulary:bank:v1"] = JSON.stringify(bankForFallback);
  await load();
  click(".unit-row");
  // The page must have read its senses before the reads below are made to fail.
  await wait(() => !$("#unit-detail").hidden, "open unit detail for study fallback masking");
  let quiet = 0;
  await wait(async () => {
    const {held, pending} = await navigator.locks.query();
    quiet = held.length || pending.length ? 0 : quiet + 1;
    return quiet >= 10;
  }, "page finished reading its senses");
  frame.contentWindow.IDBObjectStore.prototype.get = function(key) {
    if (Array.isArray(key) && key[0] === "sense-v1") throw new Error("force fallback study");
    return origGet.apply(this, arguments);
  };
  try {
    click("#start-study");
    await wait(() => !$("#study-screen").hidden && !$("#study-senses").hidden, "study opened in fallback multi-sense branch");
    click("#study-hide-toggle");
    check($("#study-meaning-content").hidden && !$("#study-reveal-btn").hidden, "fallback multi-sense study hides entire #study-meaning-content when masked");
    click("#study-hide-toggle");
    click("#study-close");
    await wait(() => !$("#unit-detail").hidden, "closed fallback study");
  } finally {
    frame.contentWindow.IDBObjectStore.prototype.get = origGet;
  }
  // Permanent spelling quiz mode E2E: displayed count matches actual pool, wrong pauses, correct advances to summary
  const spellingRadio = frame.contentDocument.querySelector('input[name="unit-direction"][value="spelling"]');
  spellingRadio.checked = true;
  spellingRadio.dispatchEvent(new Event("change", {bubbles: true}));
  check($("#unit-direction-desc").textContent === "看中文，拼出英文單字。", "spelling direction description");
  const spDisplayedAll = $("#unit-limit option[value='all']").textContent;
  check(!$("#start-quiz").disabled, "spelling start enabled");
  change("#unit-limit", "all");
  click("#start-quiz");
  await wait(() => !$("#quiz-screen").hidden && $("#quiz-mode").textContent === "拼字" && $("#quiz-options input"), "permanent spelling all-mode started");
  const spActualTotal = $("#question-count").textContent.split("/")[1].trim();
  check(spDisplayedAll.includes(spActualTotal + " 題"), "spelling displayed count matches actual built pool: " + spDisplayedAll + " vs " + spActualTotal);
  click("#leave-quiz");
  await wait(() => !$("#unit-detail").hidden, "left spelling all-mode");
  change("#unit-limit", "custom");
  $("#unit-limit-custom").value = "2";
  click("#start-quiz");
  await wait(() => !$("#quiz-screen").hidden && $("#quiz-mode").textContent === "拼字" && $("#quiz-options input"), "permanent spelling quiz started");
  $("#quiz-options input").value = "wronganswer";
  click("#quiz-options button");
  await wait(() => !$("#next-question").hidden && $(".quiz-spelling-feedback.is-wrong"), "permanent spelling wrong answer pauses");
  click("#next-question");
  await wait(() => $("#question-count").textContent === "2 / 2" && $("#quiz-options input"), "permanent spelling question 2");
  const sp2Prompt = $("#question-meaning").textContent;
  const sp2Word = bankForFallback.words.find(w => w.chineseMeanings.some(m => m.includes(sp2Prompt)) || sp2Prompt.includes(w.chineseMeanings[0]));
  check(Boolean(sp2Word), "found spelling Q2 target word for " + sp2Prompt);
  $("#quiz-options input").value = sp2Word.english;
  click("#quiz-options button");
  await wait(() => !$("#result-screen").hidden && $("#result-title").textContent === "拼字測驗完成", "permanent spelling quiz finished");
  check($("#correct-total").textContent === "1 / 2" && $("#wrong-total").textContent === "1", "permanent spelling quiz summary counts");
  // Sense examples UI (handoff 1-5): study card, collapsed manage-words example, quiz wrong feedback shown & cleared on next, reviewed:false badge
  const bankWithEx = JSON.parse(localStorage["gsat-vocabulary:bank:v1"]);
  bankWithEx.words.push({
    id: "w5", unitId: "u", english: "scheme", partOfSpeech: "n.",
    chineseMeanings: ["方案、配置；n. 陰謀"],
    source: {material: "sample", page: null}, verificationStatus: "unverified",
  });
  // Also add a long-headword word to test 320px multi-line en-zh wrong-answer zero-jump
  bankWithEx.words.push({
    id: "w6", unitId: "u", english: "counterrevolutionary internationalization", partOfSpeech: "n.",
    chineseMeanings: ["超長測試字詞"],
    source: {material: "sample", page: null}, verificationStatus: "unverified",
  });
  localStorage["gsat-vocabulary:bank:v1"] = JSON.stringify(bankWithEx);
  localStorage["gsat:sheets-sense-examples:v1"] = JSON.stringify([
    ["ex-unrev-1", "w5", "scheme", "n.", "方案、配置", "The new scheme helps students.", "這個新方案能幫助學生。", "待核對", ""],
    ["ex-unrev-2", "w5", "scheme", "n.", "陰謀", "They uncovered a secret scheme.", "他們揭露了一場秘密陰謀。", "待核對", ""],
  ]);
  await load();
  click(".unit-row");
  await wait(() => !$("#unit-detail").hidden, "open unit detail for sense examples UI");
  click("#manage-words");
  await wait(() => !$("#word-manager").hidden && $("#managed-words .managed-word-example"), "manage words renders collapsed sense example");
  check(!$("#managed-words .managed-word-example").open && $("#managed-words .managed-word-example").textContent.includes("例句未核對"), "manage words sense example collapsed with unreviewed tag");
  click("#back-from-words");
  await wait(() => !$("#unit-detail").hidden, "back from manage words");
  click("#start-study");
  await wait(() => !$("#study-screen").hidden, "study opened for sense examples");
  while ($("#study-word").textContent !== "scheme") {
    frame.contentDocument.dispatchEvent(new KeyboardEvent("keydown", {key: "ArrowRight", bubbles: true}));
    await new Promise(r => setTimeout(r, 20));
  }
  await wait(() => $("#study-senses").textContent.includes("The new scheme helps students."), "study card renders sense example");
  check($("#study-senses").textContent.includes("例句未核對"), "study card shows unreviewed badge");
  check($("#study-examples-section").hidden, "study card hides 其他例句（未指定詞義） when sense examples exist");
  // Study scrubber & last-card actions E2E
  {
    const scrubber = $("#study-progress");
    check(scrubber.tagName === "INPUT" && scrubber.type === "range", "study progress is range input");
    check($("#quiz-progress-bar").tagName === "PROGRESS", "quiz progress bar remains progress element");
    const sRect = scrubber.getBoundingClientRect();
    check(sRect.height >= 44, "study scrubber touch height >= 44px");
    check(frame.contentWindow.getComputedStyle(scrubber).touchAction === "none", "study scrubber disables browser touch scrolling");
    // Pixel-by-pixel elementFromPoint check across full 44px height (left under back button, center, right)
    const yStart = Math.ceil(sRect.top);
    const yEnd = Math.floor(sRect.bottom) - 1;
    for (const x of [sRect.left + 12, sRect.left + sRect.width / 2, sRect.right - 12]) {
      let hits = 0;
      for (let y = yStart; y <= yEnd; y++) {
        if (frame.contentDocument.elementFromPoint(x, y) === scrubber) hits++;
      }
      check(hits >= 44, `study scrubber elementFromPoint hit height >= 44px at x=${Math.round(x)} (got ${hits})`);
    }
    const totalCards = Number(scrubber.max);
    check(totalCards >= 3, "study scrubber has multiple cards");
    // Ensure we start at card 1 and auto-speech is on
    if (Number(scrubber.value) !== 1) {
      scrubber.value = "1";
      scrubber.dispatchEvent(new Event("change", {bubbles: true}));
    }
    check($("#study-end-actions").hidden, "end actions hidden on first card");
    if ($("#study-auto").getAttribute("aria-pressed") !== "true") click("#study-auto");
    const spoken = [];
    const origSynthDesc = Object.getOwnPropertyDescriptor(frame.contentWindow, "speechSynthesis");
    const mockSynth = {
      speaking: false, pending: false, paused: false,
      getVoices: () => [],
      cancel() { this.speaking = false; },
      speak(u) { spoken.push(u.text); this.speaking = true; setTimeout(() => { this.speaking = false; u.onend?.(); }, 5); },
    };
    Object.defineProperty(frame.contentWindow, "speechSynthesis", {configurable: true, value: mockSynth});
    try {
      // 1. Pointer drag: pointerdown -> input (no speech) -> pointerup (speaks once) -> change (no duplicate)
      scrubber.dispatchEvent(new Event("pointerdown", {bubbles: true}));
      scrubber.value = "2";
      scrubber.dispatchEvent(new Event("input", {bubbles: true}));
      check($("#study-counter").textContent === `2 / ${totalCards}`, "scrubber input updates counter to 2");
      check($("#study-end-actions").hidden, "end actions hidden on middle card");
      scrubber.value = String(totalCards);
      scrubber.dispatchEvent(new Event("input", {bubbles: true}));
      check($("#study-counter").textContent === `${totalCards} / ${totalCards}`, "scrubber input updates counter to last");
      check(!$("#study-end-actions").hidden, "end actions visible on last card");
      check($("#study-restart").textContent.includes("回到第一個單字") && $("#study-home").textContent.includes("回首頁"), "end action buttons labeled");
      check(spoken.length === 0, "dragging scrubber does not speak continuously");
      const lastWord = $("#study-word").textContent;
      frame.contentWindow.dispatchEvent(new Event("pointerup", {bubbles: true}));
      check(spoken.length === 1 && spoken[0] === lastWord, "scrubber pointerup speaks target word once");
      scrubber.dispatchEvent(new Event("change", {bubbles: true}));
      check(spoken.length === 1, "trailing change after pointerup does not double-speak");
      // 2. Touch drag (iOS): touchstart -> input -> touchend (speaks once) -> pointerup -> change (no duplicate)
      spoken.length = 0;
      scrubber.dispatchEvent(new Event("touchstart", {bubbles: true}));
      scrubber.value = "2";
      scrubber.dispatchEvent(new Event("input", {bubbles: true}));
      check(spoken.length === 0, "touch drag input does not speak");
      const secondWord = $("#study-word").textContent;
      frame.contentWindow.dispatchEvent(new Event("touchend", {bubbles: true}));
      check(spoken.length === 1 && spoken[0] === secondWord, "scrubber touchend speaks target word once");
      frame.contentWindow.dispatchEvent(new Event("pointerup", {bubbles: true}));
      scrubber.dispatchEvent(new Event("change", {bubbles: true}));
      check(spoken.length === 1, "trailing pointerup and change after touchend do not double-speak");
      // 3. Tap same position without moving (pointerdown -> pointerup, and touchstart -> touchend): 0 speech
      spoken.length = 0;
      scrubber.dispatchEvent(new Event("pointerdown", {bubbles: true}));
      frame.contentWindow.dispatchEvent(new Event("pointerup", {bubbles: true}));
      check(spoken.length === 0, "pointer tap on same position does not speak");
      scrubber.dispatchEvent(new Event("touchstart", {bubbles: true}));
      frame.contentWindow.dispatchEvent(new Event("touchend", {bubbles: true}));
      check(spoken.length === 0, "touch tap on same position does not speak");
      // 4. Cancelled drag followed by trailing change: 0 speech
      spoken.length = 0;
      scrubber.dispatchEvent(new Event("pointerdown", {bubbles: true}));
      scrubber.value = "3";
      scrubber.dispatchEvent(new Event("input", {bubbles: true}));
      frame.contentWindow.dispatchEvent(new Event("pointercancel", {bubbles: true}));
      scrubber.dispatchEvent(new Event("change", {bubbles: true}));
      check(spoken.length === 0, "cancelled drag with trailing change does not speak");
      // 5. change fires BEFORE pointerup: deferred to pointerup and speaks once total
      spoken.length = 0;
      scrubber.dispatchEvent(new Event("pointerdown", {bubbles: true}));
      scrubber.value = "1";
      scrubber.dispatchEvent(new Event("input", {bubbles: true}));
      const firstWord = $("#study-word").textContent;
      scrubber.dispatchEvent(new Event("change", {bubbles: true}));
      check(spoken.length === 0, "change before pointerup defers speech to release");
      frame.contentWindow.dispatchEvent(new Event("pointerup", {bubbles: true}));
      check(spoken.length === 1 && spoken[0] === firstWord, "pointerup after early change speaks once");
      // 6. Keyboard / non-pointer change still speaks once
      spoken.length = 0;
      scrubber.value = String(totalCards);
      scrubber.dispatchEvent(new Event("input", {bubbles: true}));
      check(spoken.length === 0, "keyboard input does not speak before change");
      scrubber.dispatchEvent(new Event("change", {bubbles: true}));
      check(spoken.length === 1 && spoken[0] === lastWord, "keyboard change speaks target word once");
      // Preserve hide-meaning state when restarting to first word
      if ($("#study-hide-toggle").getAttribute("aria-pressed") !== "true") click("#study-hide-toggle");
      spoken.length = 0;
      click("#study-restart");
      check($("#study-counter").textContent === `1 / ${totalCards}`, "restart jumps back to card 1");
      check(scrubber.value === "1", "restart resets scrubber to 1");
      check($("#study-end-actions").hidden, "restart hides end actions");
      check($("#study-hide-toggle").getAttribute("aria-pressed") === "true", "restart preserves hide-meaning state");
      check(spoken.length === 1 && spoken[0] === $("#study-word").textContent, "restart speaks first word once");
      click("#study-hide-toggle");
      // Jump to last card and click 回首頁
      scrubber.value = String(totalCards);
      scrubber.dispatchEvent(new Event("input", {bubbles: true}));
      check(!$("#study-end-actions").hidden, "end actions shown again on last card");
      click("#study-home");
      await wait(() => !$("#home").hidden && $("#study-screen").hidden, "study home button returns to home");
    } finally {
      if (origSynthDesc) Object.defineProperty(frame.contentWindow, "speechSynthesis", origSynthDesc);
      else delete frame.contentWindow.speechSynthesis;
    }
    // Main tab horizontal swipe E2E: cold reload on #home (no tab clicked yet) -> swipe works immediately
    await load();
    await wait(() => !$("#home").hidden && !$("#review-tab").disabled, "cold reload ready on home for tab swipe");
    {
      const touchSwipe = (target, x1, y1, x2, y2) => {
        const startEv = new Event("touchstart", {bubbles: true, cancelable: true});
        Object.defineProperty(startEv, "touches", {value: [{clientX: x1, clientY: y1}]});
        target.dispatchEvent(startEv);
        const endEv = new Event("touchend", {bubbles: true, cancelable: true});
        Object.defineProperty(endEv, "changedTouches", {value: [{clientX: x2, clientY: y2}]});
        target.dispatchEvent(endEv);
      };
      const w = frame.contentWindow.innerWidth;
      const rightStart = Math.min(w - 40, Math.round(w * 0.78));
      const leftEnd = Math.max(40, rightStart - 110);
      const leftStart = Math.max(40, Math.round(w * 0.22));
      const rightEnd = Math.min(w - 40, leftStart + 110);
      // Edge swipes (left & right) on home do not switch
      touchSwipe($("#home"), 10, 200, 140, 200);
      touchSwipe($("#home"), w - 10, 200, w - 140, 200);
      check(!$("#home").hidden, "edge swipe does not leave home");
      // Swipe right on home does not wrap around
      touchSwipe($("#home"), leftStart, 200, rightEnd, 200);
      check(!$("#home").hidden && $("#units-tab").classList.contains("tab-active"), "home right swipe does not wrap");
      // Vertical scroll does not switch
      touchSwipe($("#home"), rightStart, 200, rightStart - 65, 290);
      check(!$("#home").hidden, "vertical swipe does not switch tabs");
      // Swipe left: home -> review
      touchSwipe($("#home"), rightStart, 200, leftEnd, 205);
      await wait(() => !$("#review-screen").hidden, "swipe left switches home to review");
      check($("#review-tab").classList.contains("tab-active") && $("#review-tab").getAttribute("aria-current") === "page", "review tab active after swipe");
      check(frame.contentDocument.activeElement === $("#review-title") && frame.contentWindow.getComputedStyle($("#review-title")).outlineStyle === "none", "review heading keeps a11y focus without visible outline");
      await wait(() => $("#review-tracked-count").textContent !== "…" && !$("#review-quiz-count").textContent.includes("正在整理"), "review ready on first swipe");
      // Swipe starting on the range menu inside review does not switch
      const seg = $("#review-history");
      touchSwipe(seg, rightStart, 200, leftEnd, 200);
      check(!$("#review-screen").hidden, "swipe on the range menu does not switch tabs");
      // Swipe left: review -> settings
      touchSwipe($("#review-screen"), rightStart, 200, leftEnd, 200);
      await wait(() => !$("#settings-screen").hidden, "swipe left switches review to settings");
      check($("#settings-tab").classList.contains("tab-active") && $("#settings-tab").getAttribute("aria-current") === "page", "settings tab active after swipe");
      check(frame.contentDocument.activeElement === $("#settings-title") && frame.contentWindow.getComputedStyle($("#settings-title")).outlineStyle === "none", "settings heading keeps a11y focus without visible outline");
      // Tab click to review & settings: review renders immediately with zero loading flash
      click("#review-tab");
      check(!$("#review-screen").hidden && $("#review-tracked-count").textContent !== "…" && !$("#review-quiz-count").textContent.includes("正在整理"), "cached review tab renders immediately without loading flash");
      check(frame.contentWindow.getComputedStyle($("#review-title")).outlineStyle === "none", "review heading has no outline on tab click");
      click("#settings-tab");
      await wait(() => !$("#settings-screen").hidden, "tab click opens settings");
      check(frame.contentWindow.getComputedStyle($("#settings-title")).outlineStyle === "none", "settings heading has no outline on tab click");
      // Swipe left on settings does not wrap around
      touchSwipe($("#settings-screen"), rightStart, 200, leftEnd, 200);
      check(!$("#settings-screen").hidden, "settings left swipe does not wrap");
      // Swipe right: settings -> review must also render immediately without loading flash
      touchSwipe($("#settings-screen"), leftStart, 200, rightEnd, 200);
      check(!$("#review-screen").hidden && $("#review-tracked-count").textContent !== "…" && !$("#review-quiz-count").textContent.includes("正在整理"), "swipe into cached review renders immediately without loading flash");
      touchSwipe($("#review-screen"), leftStart, 200, rightEnd, 200);
      await wait(() => !$("#home").hidden, "swipe right switches review to home");
      check($("#units-tab").classList.contains("tab-active") && $("#units-tab").getAttribute("aria-current") === "page", "units tab active after swipe back");
      $("#home-summary").focus({preventScroll: true});
      check(frame.contentDocument.activeElement === $("#home-summary") && frame.contentWindow.getComputedStyle($("#home-summary")).outlineStyle === "none", "home summary keeps a11y focus without visible outline");
      // Interactive finger-tracking drag: mid-drag shows both active & neighbor screens with live GPU transform while #tab-bar stays fixed
      const tabBarBefore = $("#tab-bar").getBoundingClientRect();
      const dragStart = new Event("touchstart", {bubbles: true, cancelable: true});
      Object.defineProperty(dragStart, "touches", {value: [{clientX: rightStart, clientY: 200}]});
      $("#home").dispatchEvent(dragStart);
      const dragMove = new Event("touchmove", {bubbles: true, cancelable: true});
      Object.defineProperty(dragMove, "touches", {value: [{clientX: rightStart - 90, clientY: 202}]});
      $("#home").dispatchEvent(dragMove);
      check(frame.contentDocument.body.classList.contains("is-tab-swiping"), "interactive drag activates is-tab-swiping");
      check(!$("#home").hidden && !$("#review-screen").hidden && $("#review-screen").classList.contains("tab-swipe-neighbor"), "mid-drag shows both home and review neighbor simultaneously");
      check($("#home").style.transform.includes("-90px") && $("#review-screen").style.transform.includes("translate3d("), "mid-drag applies GPU translate3d to both screens");
      const tabBarMid = $("#tab-bar").getBoundingClientRect();
      check(Math.abs(tabBarMid.left - tabBarBefore.left) <= 0.5 && Math.abs(tabBarMid.top - tabBarBefore.top) <= 0.5, "bottom tab bar stays fixed during interactive drag");
      const dragEnd = new Event("touchend", {bubbles: true, cancelable: true});
      Object.defineProperty(dragEnd, "changedTouches", {value: [{clientX: rightStart - 110, clientY: 202}]});
      $("#home").dispatchEvent(dragEnd);
      // Tab bar syncs immediately on release
      check($("#review-tab").classList.contains("tab-active"), "tab bar syncs immediately on drag release");
      await wait(() => $("#home").hidden && !$("#review-screen").hidden && !$("#review-screen").classList.contains("tab-swipe-neighbor"), "interactive drag settles cleanly on review");
      // Return to home cleanly and test multi-touch + blur interrupt regressions
      click("#units-tab");
      await wait(() => !$("#home").hidden, "returned to home after interactive drag test");
      // Regression (1): second finger mid-drag resets transform and hides neighbor
      {
        const s1 = new Event("touchstart", {bubbles: true, cancelable: true});
        Object.defineProperty(s1, "touches", {value: [{clientX: rightStart, clientY: 200}]});
        $("#home").dispatchEvent(s1);
        const m1 = new Event("touchmove", {bubbles: true, cancelable: true});
        Object.defineProperty(m1, "touches", {value: [{clientX: rightStart - 100, clientY: 200}]});
        $("#home").dispatchEvent(m1);
        check($("#home").style.transform.includes("-100px") && !$("#review-screen").hidden, "multi-touch setup dragged home");
        const s2 = new Event("touchstart", {bubbles: true, cancelable: true});
        Object.defineProperty(s2, "touches", {value: [{clientX: rightStart - 100, clientY: 200}, {clientX: rightStart - 40, clientY: 240}]});
        $("#home").dispatchEvent(s2);
        check($("#home").style.transform === "" && $("#review-screen").hidden && !$("#review-screen").classList.contains("tab-swipe-neighbor") && !frame.contentDocument.body.classList.contains("is-tab-swiping"), "second finger mid-drag cleanly resets home and hides neighbor");
      }
      // Regression (2): blur mid-settle hides neighbor and restores tab bar active state
      {
        const s1 = new Event("touchstart", {bubbles: true, cancelable: true});
        Object.defineProperty(s1, "touches", {value: [{clientX: rightStart, clientY: 200}]});
        $("#home").dispatchEvent(s1);
        const m1 = new Event("touchmove", {bubbles: true, cancelable: true});
        Object.defineProperty(m1, "touches", {value: [{clientX: rightStart - 110, clientY: 200}]});
        $("#home").dispatchEvent(m1);
        const e1 = new Event("touchend", {bubbles: true, cancelable: true});
        Object.defineProperty(e1, "changedTouches", {value: [{clientX: rightStart - 110, clientY: 200}]});
        $("#home").dispatchEvent(e1);
        frame.contentWindow.dispatchEvent(new Event("blur"));
        check(!$("#home").hidden && $("#review-screen").hidden && $("#units-tab").classList.contains("tab-active") && $("#home").style.transform === "", "blur mid-settle leaves only home visible with units tab active");
      }
      // Regression (update-banner + interactive swipe): no overlap mid-drag, after commit, after bounce-back, or mid-animation re-touch
      {
        const banner = $("#update-banner");
        const prevBannerHidden = banner.hidden;
        const prevFrameHeight = frame.style.height;
        frame.style.height = "600px";
        banner.hidden = false;
        frame.contentWindow.scrollTo(0, 0);
        await new Promise(r => requestAnimationFrame(r));
        await new Promise(r => requestAnimationFrame(r));
        try {
          const bannerRect = () => banner.getBoundingClientRect();
          const applyBtn = $("#update-apply");
          const checkBannerClickable = label => {
            const br = applyBtn.getBoundingClientRect();
            const hit = frame.contentDocument.elementFromPoint(br.left + br.width / 2, br.top + br.height / 2);
            check(hit === applyBtn || applyBtn.contains(hit), label + " update-apply button remains clickable");
          };
          // 1. Mid-drag home -> review: neighbor aligns with home below banner, zero overlap
          const s1 = new Event("touchstart", {bubbles: true, cancelable: true});
          Object.defineProperty(s1, "touches", {value: [{clientX: rightStart, clientY: 260}]});
          $("#home").dispatchEvent(s1);
          const m1 = new Event("touchmove", {bubbles: true, cancelable: true});
          Object.defineProperty(m1, "touches", {value: [{clientX: rightStart - 110, clientY: 260}]});
          $("#home").dispatchEvent(m1);
          const hr = $("#home").getBoundingClientRect();
          const rr = $("#review-screen").getBoundingClientRect();
          const br1 = bannerRect();
          check(rr.top >= br1.bottom - 1 && Math.abs(rr.top - hr.top) <= 2, "mid-drag neighbor aligns below update banner without overlap");
          checkBannerClickable("mid-drag");
          // Release to commit -> settles cleanly on review below banner with no leftover styles
          const e1 = new Event("touchend", {bubbles: true, cancelable: true});
          Object.defineProperty(e1, "changedTouches", {value: [{clientX: rightStart - 110, clientY: 260}]});
          $("#home").dispatchEvent(e1);
          await wait(() => $("#home").hidden && !$("#review-screen").hidden && !$("#review-screen").classList.contains("tab-swipe-neighbor"), "banner swipe committed to review");
          check($("#review-screen").style.transform === "" && $("#review-screen").style.clipPath === "" && $("#review-screen").getBoundingClientRect().top >= bannerRect().bottom - 1, "post-commit review sits cleanly below update banner");
          checkBannerClickable("post-commit");
          // 2. Bounce-back cancel on review -> no leftover transform/clipPath/overlap
          const s2 = new Event("touchstart", {bubbles: true, cancelable: true});
          Object.defineProperty(s2, "touches", {value: [{clientX: rightStart, clientY: 260}]});
          $("#review-screen").dispatchEvent(s2);
          const m2 = new Event("touchmove", {bubbles: true, cancelable: true});
          Object.defineProperty(m2, "touches", {value: [{clientX: rightStart - 24, clientY: 260}]});
          $("#review-screen").dispatchEvent(m2);
          const e2 = new Event("touchend", {bubbles: true, cancelable: true});
          Object.defineProperty(e2, "changedTouches", {value: [{clientX: rightStart - 24, clientY: 260}]});
          $("#review-screen").dispatchEvent(e2);
          await wait(() => !$("#review-screen").hidden && $("#settings-screen").hidden && $("#review-screen").style.transform === "", "banner swipe bounce-back settled cleanly");
          check($("#review-screen").getBoundingClientRect().top >= bannerRect().bottom - 1, "post-bounce review sits cleanly below update banner");
          // 3. Mid-animation re-touch (review -> settings release, immediate touchstart -> drag back to review)
          const s3 = new Event("touchstart", {bubbles: true, cancelable: true});
          Object.defineProperty(s3, "touches", {value: [{clientX: rightStart, clientY: 260}]});
          $("#review-screen").dispatchEvent(s3);
          const m3 = new Event("touchmove", {bubbles: true, cancelable: true});
          Object.defineProperty(m3, "touches", {value: [{clientX: rightStart - 110, clientY: 260}]});
          $("#review-screen").dispatchEvent(m3);
          const e3 = new Event("touchend", {bubbles: true, cancelable: true});
          Object.defineProperty(e3, "changedTouches", {value: [{clientX: rightStart - 110, clientY: 260}]});
          $("#review-screen").dispatchEvent(e3);
          // Re-touch during settle animation -> immediately finalizes settings and starts dragging back to review
          const s4 = new Event("touchstart", {bubbles: true, cancelable: true});
          Object.defineProperty(s4, "touches", {value: [{clientX: leftStart, clientY: 260}]});
          $("#settings-screen").dispatchEvent(s4);
          check(!$("#settings-screen").hidden && $("#review-screen").hidden, "mid-animation re-touch finalized settings");
          const m4 = new Event("touchmove", {bubbles: true, cancelable: true});
          Object.defineProperty(m4, "touches", {value: [{clientX: leftStart + 110, clientY: 260}]});
          $("#settings-screen").dispatchEvent(m4);
          check($("#review-screen").getBoundingClientRect().top >= bannerRect().bottom - 1, "mid-animation re-drag neighbor aligns below banner");
          const e4 = new Event("touchend", {bubbles: true, cancelable: true});
          Object.defineProperty(e4, "changedTouches", {value: [{clientX: leftStart + 110, clientY: 260}]});
          $("#settings-screen").dispatchEvent(e4);
          await wait(() => !$("#review-screen").hidden && $("#settings-screen").hidden && !$("#review-screen").classList.contains("tab-swipe-neighbor"), "mid-animation re-drag settled on review");
          check($("#review-screen").getBoundingClientRect().top >= bannerRect().bottom - 1, "post re-drag review sits below banner");
          checkBannerClickable("post-redrag");
          click("#units-tab");
          await wait(() => !$("#home").hidden, "returned to home after banner swipe tests");
          // 4. Dynamic banner show & hide mid-drag re-aligns neighbor immediately (no overlap on show, no 137px gap on hide)
          banner.hidden = true;
          await new Promise(r => requestAnimationFrame(r));
          const s5 = new Event("touchstart", {bubbles: true, cancelable: true});
          Object.defineProperty(s5, "touches", {value: [{clientX: rightStart, clientY: 260}]});
          $("#home").dispatchEvent(s5);
          const m5a = new Event("touchmove", {bubbles: true, cancelable: true});
          Object.defineProperty(m5a, "touches", {value: [{clientX: rightStart - 100, clientY: 260}]});
          $("#home").dispatchEvent(m5a);
          const topHidden = $("#home").getBoundingClientRect().top;
          check(Math.abs($("#review-screen").getBoundingClientRect().top - topHidden) <= 2, "mid-drag neighbor aligned before dynamic banner show");
          // Banner appears mid-drag
          banner.hidden = false;
          const m5b = new Event("touchmove", {bubbles: true, cancelable: true});
          Object.defineProperty(m5b, "touches", {value: [{clientX: rightStart - 120, clientY: 260}]});
          $("#home").dispatchEvent(m5b);
          const hrShown = $("#home").getBoundingClientRect();
          const rrShown = $("#review-screen").getBoundingClientRect();
          const brShown = bannerRect();
          check(rrShown.top >= brShown.bottom - 1 && Math.abs(rrShown.top - hrShown.top) <= 2, "dynamic banner show mid-drag re-aligns neighbor below banner");
          // Banner hides mid-drag
          banner.hidden = true;
          const m5c = new Event("touchmove", {bubbles: true, cancelable: true});
          Object.defineProperty(m5c, "touches", {value: [{clientX: rightStart - 110, clientY: 260}]});
          $("#home").dispatchEvent(m5c);
          const hrHidden2 = $("#home").getBoundingClientRect();
          const rrHidden2 = $("#review-screen").getBoundingClientRect();
          check(Math.abs(rrHidden2.top - hrHidden2.top) <= 2, "dynamic banner hide mid-drag removes stale top gap");
          $("#home").dispatchEvent(new Event("touchcancel", {bubbles: true, cancelable: true}));
          check($("#review-screen").hidden && $("#home").style.transform === "", "dynamic banner test cleaned up");
          // 5. Banner shows or hides during the settle animation: the very next frame is already in place
          frame.style.height = "480px";
          for (const [hiddenBefore, distance, landsOn] of [[true, 230, "#review-screen"], [false, 230, "#review-screen"], [true, 40, "#home"], [false, 40, "#home"]]) {
            const label = (hiddenBefore ? "show" : "hide") + " mid-settle to " + landsOn;
            banner.hidden = hiddenBefore;
            await new Promise(r => requestAnimationFrame(r));
            const rest = $("#home").getBoundingClientRect().left;
            const touch = (type, list, x) => {
              const ev = new Event(type, {bubbles: true, cancelable: true});
              Object.defineProperty(ev, list, {value: [{clientX: x, clientY: 300}]});
              $("#home").dispatchEvent(ev);
            };
            // A busy machine can look only after the animation has ended: swipe again until it is caught on its way.
            for (let tries = 1; ; tries++) {
              touch("touchstart", "touches", rightStart);
              touch("touchmove", "touches", rightStart - distance);
              await new Promise(r => setTimeout(r, 65));
              touch("touchend", "changedTouches", rightStart - distance);
              await new Promise(r => setTimeout(r, 40));
              const x = $("#home").getBoundingClientRect().left - rest;
              if ($("#review-screen").classList.contains("tab-swipe-neighbor") && x < -1 && x > -frame.clientWidth + 1) break;
              check(tries < 5, label + " starts mid-animation " + x);
              await wait(() => !$(".tab-swipe-neighbor"), "settled before trying again " + label);
              click("#units-tab");
              await wait(() => !$("#home").hidden && $("#review-screen").hidden && $("#home").style.transform === "", "home to try again " + label);
            }
            banner.hidden = !hiddenBefore;
            await new Promise(r => requestAnimationFrame(r));
            const shown = $(landsOn), other = $(landsOn === "#home" ? "#review-screen" : "#home"), box = shown.getBoundingClientRect();
            check(!shown.hidden && other.hidden && shown.style.transform === "" && !shown.classList.contains("tab-swipe-neighbor"), label + " ends at once");
            check(Math.abs(box.left - rest) <= 1, label + " is in place " + box.left);
            check(hiddenBefore ? box.top >= bannerRect().bottom - 1 : box.top < 60, label + " has no overlap or gap " + box.top);
            if (hiddenBefore) checkBannerClickable(label);
            click("#units-tab");
            await wait(() => !$("#home").hidden && $("#review-screen").hidden, "home after " + label);
          }
          frame.style.height = "600px";
        } finally {
          banner.hidden = prevBannerHidden;
          frame.style.height = prevFrameHeight;
        }
      }
    }
    // Re-open unit detail for subsequent 320px quiz test
    click(".unit-row");
    await wait(() => !$("#unit-detail").hidden, "re-opened unit detail after study home");
    // Left swipe on sub-screen (#unit-detail) must not trigger main tab swipe
    {
      const w = frame.contentWindow.innerWidth;
      const rightStart = Math.min(w - 40, Math.round(w * 0.78));
      const leftEnd = Math.max(40, rightStart - 110);
      const startEv = new Event("touchstart", {bubbles: true, cancelable: true});
      Object.defineProperty(startEv, "touches", {value: [{clientX: rightStart, clientY: 200}]});
      $("#unit-detail").dispatchEvent(startEv);
      const endEv = new Event("touchend", {bubbles: true, cancelable: true});
      Object.defineProperty(endEv, "changedTouches", {value: [{clientX: leftEnd, clientY: 200}]});
      $("#unit-detail").dispatchEvent(endEv);
      check(!$("#unit-detail").hidden && $("#review-screen").hidden, "left swipe on unit detail does not trigger main tab swipe");
    }
  }
  // Narrow 320px en-zh test: compact height & letter-text centerline alignment before answer, zero jump on wrong answer
  const prevWidth = frame.style.width;
  frame.style.width = "320px";
  const enRadio320 = frame.contentDocument.querySelector('input[name="unit-direction"][value="en"]');
  enRadio320.checked = true;
  enRadio320.dispatchEvent(new Event("change", {bubbles: true}));
  change("#unit-limit", "all");
  click("#start-quiz");
  await wait(() => !$("#quiz-screen").hidden && frame.contentDocument.querySelectorAll(".quiz-option").length === 4, "320px en-zh quiz started");
  await wait(() => !$("#quiz-screen").classList.contains("nav-enter-forward") && !$("#quiz-screen").classList.contains("nav-enter-back"), "320px quiz settled");
  let testedLongEnZh = false;
  for (let step = 0; step < 7 && !testedLongEnZh; step++) {
    const opts = [...frame.contentDocument.querySelectorAll(".quiz-option")];
    const hasLong = opts.some(b => b.textContent.includes("超長測試字詞"));
    if (hasLong) {
      check(!opts.some(b => b.textContent.includes("counterrevolutionary")), "320px en-zh does not leak long English before answer");
      check(opts.every(b => {
        const lr = b.querySelector(".quiz-option-letter").getBoundingClientRect();
        const tr = b.querySelector(".quiz-option-text").getBoundingClientRect();
        const br = b.getBoundingClientRect();
        return br.height <= 60 && Math.abs((lr.top + lr.height / 2) - (tr.top + tr.height / 2)) <= 2;
      }), "320px compact option height and letter-text vertical centerline alignment");
      const before320 = opts.map(b => b.getBoundingClientRect());
      const prompt320 = $("#question-meaning").textContent;
      const wrong320 = opts.findIndex(b => bankWithEx.words.some(w => w.english !== prompt320 && w.chineseMeanings.some(m => b.textContent.includes(m))));
      opts[wrong320 >= 0 ? wrong320 : 0].click();
      await wait(() => !$("#next-question").hidden, "320px en-zh wrong answer shown");
      const after320 = opts.map(b => b.getBoundingClientRect());
      check(before320.every((r, i) => Math.abs(r.left - after320[i].left) <= 2 && Math.abs(r.top - after320[i].top) <= 2 && Math.abs(r.width - after320[i].width) <= 2 && Math.abs(r.height - after320[i].height) <= 2), "320px en-zh long translation causes zero option jump");
      testedLongEnZh = true;
      break;
    }
    const prompt320 = $("#question-meaning").textContent;
    const ok320 = opts.findIndex(b => bankWithEx.words.some(w => w.english === prompt320 && w.chineseMeanings.some(m => b.textContent.includes(m))));
    opts[ok320 >= 0 ? ok320 : 0].click();
    await wait(() => !$("#next-question").hidden || $("#question-count").textContent.startsWith((step + 2) + " /") || !$("#result-screen").hidden, "advance 320px en-zh");
    if (!$("#next-question").hidden) click("#next-question");
  }
  check(testedLongEnZh, "320px long en-zh option jump test executed");
  click("#leave-quiz");
  await wait(() => !$("#unit-detail").hidden, "returned from 320px en-zh quiz");
  // Narrow 320px zh-en sweep (lengths 20..45 chars) forcing charge as BOTH wrong-clicked (X icon) and correct (check icon) -> 0 jump across all 4 options
  const chargeBase = "收費；指控；充電；負責；掌管；向前衝；要求支付費用；將某項任務交給某人負責；詳細補充說明測試文字";
  const sweepBank = {
    schemaVersion: 1,
    units: [{id: "u", name: "Unit", textbook: "B"}],
    words: [
      {id: "wc", unitId: "u", english: "charge", partOfSpeech: "n.", chineseMeanings: [chargeBase], source: {material: "sample", page: null}, verificationStatus: "unverified"},
      {id: "wa", unitId: "u", english: "apple", partOfSpeech: "n.", chineseMeanings: ["蘋果"], source: {material: "sample", page: null}, verificationStatus: "unverified"},
      {id: "wb", unitId: "u", english: "bridge", partOfSpeech: "n.", chineseMeanings: ["橋樑"], source: {material: "sample", page: null}, verificationStatus: "unverified"},
      {id: "wd", unitId: "u", english: "desk", partOfSpeech: "n.", chineseMeanings: ["書桌"], source: {material: "sample", page: null}, verificationStatus: "unverified"},
    ],
    quizSettings: {wordSettings: {}, excludedPairs: []},
  };
  for (const len of [20, 26, 31, 32, 33, 34, 38, 45]) {
    sweepBank.words[0].chineseMeanings = [chargeBase.slice(0, len)];
    localStorage["gsat-vocabulary:bank:v1"] = JSON.stringify(sweepBank);
    await load();
    frame.style.width = "320px";
    click(".unit-row");
    await wait(() => !$("#unit-detail").hidden, "320px sweep unit detail len=" + len);
    const zhRadio320 = frame.contentDocument.querySelector('input[name="unit-direction"][value="zh"]');
    zhRadio320.checked = true;
    zhRadio320.dispatchEvent(new Event("change", {bubbles: true}));
    change("#unit-limit", "all");
    click("#start-quiz");
    await wait(() => !$("#quiz-screen").hidden && frame.contentDocument.querySelectorAll(".quiz-option").length === 4, "320px sweep start len=" + len);
    await wait(() => !$("#quiz-screen").classList.contains("nav-enter-forward") && !$("#quiz-screen").classList.contains("nav-enter-back"), "320px sweep settled len=" + len);
    let sawChargeAsWrong = false, sawChargeAsCorrect = false;
    for (let step = 0; step < 4 && !(sawChargeAsWrong && sawChargeAsCorrect); step++) {
      const opts = [...frame.contentDocument.querySelectorAll(".quiz-option")];
      const chargeIdx = opts.findIndex(b => b.textContent.includes("charge"));
      const promptText = $("#question-meaning").textContent;
      const chargeIsPrompt = promptText === sweepBank.words[0].chineseMeanings[0];
      check(opts.every(b => {
        const lr = b.querySelector(".quiz-option-letter").getBoundingClientRect();
        const tr = b.querySelector(".quiz-option-text").getBoundingClientRect();
        return Math.abs((lr.top + lr.height / 2) - (tr.top + tr.height / 2)) <= 2;
      }), "320px sweep centerline len=" + len);
      const beforeR = opts.map(b => b.getBoundingClientRect());
      if (chargeIsPrompt && !sawChargeAsCorrect) {
        // Click a non-charge wrong option so charge gets the check icon + translation
        const otherIdx = opts.findIndex((_, i) => i !== chargeIdx);
        opts[otherIdx].click();
        await wait(() => !$("#next-question").hidden, "320px sweep charge-as-correct wrong shown len=" + len);
        const afterR = opts.map(b => b.getBoundingClientRect());
        check(beforeR.every((r, i) => Math.abs(r.left - afterR[i].left) <= 2 && Math.abs(r.top - afterR[i].top) <= 2 && Math.abs(r.width - afterR[i].width) <= 2 && Math.abs(r.height - afterR[i].height) <= 2), "320px sweep charge-as-correct zero jump len=" + len);
        sawChargeAsCorrect = true;
        click("#next-question");
      } else if (!chargeIsPrompt && !sawChargeAsWrong) {
        // Click charge as the wrong option so charge gets the X icon + translation
        opts[chargeIdx].click();
        await wait(() => !$("#next-question").hidden, "320px sweep charge-as-wrong shown len=" + len);
        const afterR = opts.map(b => b.getBoundingClientRect());
        check(beforeR.every((r, i) => Math.abs(r.left - afterR[i].left) <= 2 && Math.abs(r.top - afterR[i].top) <= 2 && Math.abs(r.width - afterR[i].width) <= 2 && Math.abs(r.height - afterR[i].height) <= 2), "320px sweep charge-as-wrong zero jump len=" + len);
        sawChargeAsWrong = true;
        click("#next-question");
      } else {
        opts[chargeIsPrompt ? (chargeIdx === 0 ? 1 : 0) : chargeIdx].click();
        await wait(() => !$("#next-question").hidden, "320px sweep advance len=" + len);
        click("#next-question");
      }
      await wait(() => !$("#result-screen").hidden || $("#question-count").textContent.startsWith((step + 2) + " /"), "320px sweep next len=" + len);
    }
    check(sawChargeAsWrong && sawChargeAsCorrect, "320px sweep tested both wrong and correct for charge len=" + len);
  }
  frame.style.width = prevWidth;
  localStorage["gsat-vocabulary:bank:v1"] = JSON.stringify(bankWithEx);
  await load();
  click(".unit-row");
  await wait(() => !$("#unit-detail").hidden, "restored bankWithEx after 320px sweep");
  // Sense example in quiz wrong feedback: hidden before answer -> shown after wrong on scheme -> cleared on next question
  const spRadio2 = frame.contentDocument.querySelector('input[name="unit-direction"][value="spelling"]');
  spRadio2.checked = true;
  spRadio2.dispatchEvent(new Event("change", {bubbles: true}));
  change("#unit-limit", "all");
  // The catalog of the restored bank is still being built, so the button may be off for a moment.
  await wait(() => !$("#start-quiz").disabled, "spelling ready after bank restore");
  click("#start-quiz");
  await wait(() => !$("#quiz-screen").hidden && $("#quiz-options input"), "spelling started for sense example feedback check");
  let verifiedSchemeExample = false;
  for (let step = 0; step < 10 && !verifiedSchemeExample; step++) {
    check($("#quiz-sense-example").hidden, "sense example hidden before answer");
    const promptText = $("#question-meaning").textContent;
    if (promptText.includes("方案、配置") || promptText.includes("陰謀")) {
      $("#quiz-options input").value = "wrongscheme";
      click("#quiz-options button");
      await wait(() => !$("#next-question").hidden && !$("#quiz-sense-example").hidden, "sense example shown after wrong answer on scheme");
      check($("#quiz-sense-example").textContent.includes("scheme") && $("#quiz-sense-example").textContent.includes("例句未核對"), "sense example shows sentence and unreviewed tag");
      click("#next-question");
      await wait(() => !$("#result-screen").hidden || $("#quiz-sense-example").hidden, "sense example cleared on next question");
      if ($("#result-screen").hidden) check($("#quiz-sense-example").hidden && $("#quiz-sense-example").textContent === "", "sense example empty on next question");
      verifiedSchemeExample = true;
      break;
    }
    $("#quiz-options input").value = "wrongskip";
    click("#quiz-options button");
    await wait(() => !$("#next-question").hidden, "skip non-scheme spelling question");
    click("#next-question");
    await wait(() => !$("#result-screen").hidden || $("#question-count").textContent.startsWith((step + 2) + " /"), "next spelling question");
  }
  check(verifiedSchemeExample, "verified scheme sense example shown on wrong and cleared on next");
  {
    // Sense examples from Sheets: approvals load before the first migration, the
    // sync write is all or nothing, and an older tab cannot restore an approval.
    localStorage.clear();
    localStorage["gsat-vocabulary:restore-revision:v1"]="examples";
    localStorage["gsat-vocabulary:bank:v1"]=JSON.stringify(bank);
    localStorage["gsat:sheet"]="private-sheet";
    localStorage["gsat:sheets-client"]="1-test.apps.googleusercontent.com";
    const exampleKey="gsat:sheets-sense-examples:v1";
    const exampleRow=(state)=>["SX-1","w0","apple","n.","義0","I eat an apple every day.","我每天吃一顆蘋果。",state,"Reader"];
    localStorage[exampleKey]=JSON.stringify([exampleRow("可出題")]);
    const senseState=async()=>{
      const rows=await readSenseMeta("examples",{includeBackups:true});
      const head=rows.find(r=>r.id[2]==="head")?.value;
      const catalog=rows.find(r=>r.id[2]==="generation" && r.id[3]===String(head?.generation))?.value;
      return {backups:rows.filter(r=>r.id[2]==="backup").length,
        approved:catalog?.words.find(w=>w.wordId==="w0").senses[0].examples.some(e=>e.exampleId==="sheet:SX-1" && e.quizAllowed)};
    };
    await load();
    await wait(async()=>(await senseState()).approved!==undefined,"first migration");
    check((await senseState()).approved,"startup migration already includes the approved example");
    const staleTab=document.createElement("iframe");
    document.body.append(staleTab);
    await new Promise(resolve=>{staleTab.onload=resolve;staleTab.src="/";});
    await wait(()=>staleTab.contentDocument.querySelector(".unit-row"),"second tab");
    await load();
    await new Promise(r=>setTimeout(r,300));
    check((await senseState()).backups===1,"reopening makes no extra backup");

    const app=frame.contentWindow, digest=app.crypto.subtle.digest.bind(app.crypto.subtle), realFetch=app.fetch.bind(app);
    app.google={accounts:{oauth2:{initTokenClient:o=>({requestAccessToken:()=>o.callback({access_token:"test"})})}}};
    app.crypto.subtle.digest=(name,bytes)=>new TextDecoder().decode(bytes)==="private-sheet"
      ? Promise.resolve(Uint8Array.from("7f3aa9f3ffd82b0a4ffac45b3548cb32c216bdb0b1f840f7c6ccd7d71cf7c3bb".match(/../g),h=>parseInt(h,16)).buffer) : digest(name,bytes);
    const {senseExampleHeaders}=await import("/sheets.js");
    const sheetValues=[
      [["教材類別","單元／來源","已收錄詞條","單字數"],["B","Unit",String(bank.words.length),"0"]],
      [["單字 ID","教材類別","單元／來源","英文標準詞形","中文意思","詞性／三態／詞形","類別","基礎題分組","核對狀態","舊紀錄 ID","來源備註","英文例句","常用搭配詞","同義字","反義字","KK 音標","例句中文翻譯","搭配詞中文翻譯"],
        ...bank.words.map(w=>[w.id,"B","Unit",w.english,w.chineseMeanings[0],"n.","單字",...(w.id==="w0"?["","","","","","","","","[ˈtunə]"]:[])])],
      [["英文標準詞形","題目／原圖連結","詞性／詞形變化","題目來源","現行掌握度","獨立作答","獨立答對","原始作答","正確答案","錯誤根因","新增日期","題目 ID"]]];
    let exampleTab=true;
    app.fetch=(url,options)=>{
      if(!String(url).startsWith("https://sheets.googleapis.com/"))return realFetch(url,options);
      const only=decodeURIComponent(url).includes("詞義例句");
      if(only && !exampleTab)return Promise.resolve(new app.Response("{}",{status:400}));
      return Promise.resolve(app.Response.json({valueRanges:(only?[[senseExampleHeaders,exampleRow("已核對")]]:sheetValues).map(values=>({values}))}));
    };
    const status=()=>$("#sync-status").textContent;
    const setItem=app.Storage.prototype.setItem, beforeSync={...localStorage};
    app.Storage.prototype.setItem=function(key,value){
      if(key===exampleKey)throw new app.DOMException("full","QuotaExceededError");
      return setItem.call(this,key,value);
    };
    click("#sync-now");
    await wait(()=>/full|已核對/.test(status()),"failed sync settles: "+status());
    check(status().includes("full") && !status().includes("已核對"),"failed example write is not reported as success: "+status());
    const changedKeys=[...new Set([...Object.keys(beforeSync),...Object.keys(localStorage)])].filter(k=>beforeSync[k]!==localStorage[k]);
    check(!changedKeys.length,"failed example write leaves every sync key unchanged: "+changedKeys);
    app.Storage.prototype.setItem=setItem;
    await new Promise(r=>setTimeout(r,50));
    click("#sync-now");
    await wait(()=>status().includes("已核對"),"sync after quota recovers: "+status());
    check(JSON.parse(localStorage[exampleKey])[0][7]==="已核對","withdrawn approval is stored");
    check(status().includes("有 KK 音標的有 1 筆"),"manual sync counts phonetics: "+status());
    click(".unit-row"); await wait(()=>!$("#unit-detail").hidden,"unit after sync");
    click("#start-study"); await wait(()=>!$("#study-screen").hidden,"cards after sync");
    check($("#study-word").textContent===bank.words[0].english && $("#study-kk").textContent==="[ˈtunə]" && !$("#study-kk").hidden,"synced phonetic is shown");
    frame.contentDocument.dispatchEvent(new app.KeyboardEvent("keydown",{key:"ArrowRight",bubbles:true}));
    check($("#study-word").textContent===bank.words[1].english && $("#study-kk").hidden && !$("#study-kk").textContent,"no phonetic, nothing shown");
    click("#study-close"); await wait(()=>!$("#unit-detail").hidden,"unit after cards"); click("#settings-tab");
    // The header is renamed: the phonetic stays and the status says why.
    sheetValues[1][0][15]="KK音標"; sheetValues[1][1][11]="A new example.";
    await new Promise(r=>setTimeout(r,50)); click("#sync-now");
    await wait(()=>status().includes("找不到唯一的「KK 音標」欄"),"renamed header is reported: "+status());
    const kept=new Map(JSON.parse(localStorage["gsat:sheets-study:v1"])).get("w0");
    check(kept[7]==="[ˈtunə]" && kept[1]==="A new example." && status().includes("有 KK 音標的有 1 筆"),"renamed header keeps the phonetic: "+kept);
    sheetValues[1][0][15]="KK 音標"; sheetValues[1][1][11]="";
    // The second tab still holds the approved row in memory.
    staleTab.contentDocument.querySelector(".unit-row").click();
    await wait(()=>!staleTab.contentDocument.querySelector("#unit-detail").hidden,"second tab unit");
    staleTab.contentDocument.querySelector("#start-quiz").click();
    await wait(async()=>(await senseState()).approved===false,"older tab drops the withdrawn approval");
    exampleTab=false;
    await new Promise(r=>setTimeout(r,50));
    click("#sync-now");
    await wait(()=>status().includes("沿用上次的詞義例句"),"an unreadable tab is reported: "+status());
    staleTab.remove();
  }
  {
    // Spelling has no option numbers, so the sync service refuses it. It must
    // never take part in a batch, even when an older version queued it as ready.
    const heldRow=(await historyRows()).find(r=>r.pending===2);
    check(await heldCount()===1 && heldRow.row[5]==="S" && heldRow.row[8]===null,"review spelling is kept for later");
    const ready=await pendingCount(), store=await openV1();
    await new Promise((resolve,reject)=>{
      const tx=store.transaction("events","readwrite");
      for(let i=0;i<60;i++) tx.objectStore("events").add({id:"0stuck"+i,pending:1,
        row:[i.toString(16).padStart(32,"0"),...legacy.slice(1,3),"拼字",...legacy.slice(4,8),null,"aple",null,"apple",false,false,"w0"]});
      tx.objectStore("events").add({id:"zchoice",pending:1,row:["zchoice",...legacy.slice(1)]});
      tx.oncomplete=resolve;tx.onabort=reject;
    });
    store.close();
    const batch=await pending();
    check(batch.length===Math.min(50,ready+1) && batch.some(r=>r.id==="zchoice") && batch.every(r=>r.row[8]!==null),
      "stuck spelling still blocks the queue");
    check(await heldCount()===61 && await pendingCount()===ready+1,"stuck spelling is kept, not dropped");
    await markSent(batch);
    check(!(await pending()).length && await heldCount()===61,"queue drains without the spelling rows");
    // Once the service accepts them, every row is offered exactly once.
    const sent=[];
    for(let rows;(rows=await heldEvents()).length;){sent.push(...rows.map(r=>r.id));await markSent(rows);}
    check(sent.length===61 && new Set(sent).size===61 && await heldCount()===0,"later upload is complete and unique");
    // Long answers: each batch is cut to the request limit, and only what was cut is marked.
    const answer="長".repeat(16000), long=await openV1();
    await new Promise((resolve,reject)=>{
      const tx=long.transaction("events","readwrite");
      for(let i=0;i<50;i++) tx.objectStore("events").add({id:"1long"+i,pending:2,
        row:["c"+i.toString(16).padStart(31,"0"),...legacy.slice(1,7),JSON.stringify([answer,"b","c","d"]),null,"不確定",1,answer,false,false,"w0"]});
      tx.oncomplete=resolve;tx.onabort=reject;
    });
    long.close();
    const first=await heldEvents(), size=JSON.stringify({key:"a".repeat(64),op:"append",events:first.map(r=>r.row)}).length;
    check(first.length>0 && first.length<50 && size<=1500000,"long backfill batch is over the request limit: "+first.length+" rows, "+size);
    await markSent(first);
    check(await heldCount()===50-first.length,"rows left out of the batch are still waiting");
    const second=await heldEvents(); await markSent(second);
    check(first.length+second.length===50 && await heldCount()===0,"the rest of the long backfill follows");
    // Ordinary answers are cut the same way, or they would block the backfill too.
    const choices=await openV1();
    await new Promise((resolve,reject)=>{
      const tx=choices.transaction("events","readwrite");
      for(let i=0;i<50;i++) tx.objectStore("events").add({id:"2long"+i,pending:1,
        row:["d"+i.toString(16).padStart(31,"0"),...legacy.slice(1,7),JSON.stringify([answer,"b","c","d"]),1,answer,1,answer,true,false,"w0"]});
      tx.oncomplete=resolve;tx.onabort=reject;
    });
    choices.close();
    const waiting=await pendingCount(), uploaded=[];
    for(let rows;(rows=await pending()).length;){
      const length=JSON.stringify({key:"a".repeat(64),op:"append",events:rows.map(r=>r.row)}).length;
      check(length<=1500000,"long answer batch is over the request limit: "+rows.length+" rows, "+length);
      uploaded.push(...rows.map(r=>r.id)); await markSent(rows);
      check(await pendingCount()===waiting-uploaded.length,"only the rows in the batch are marked");
    }
    check(waiting>=50 && uploaded.length===waiting && new Set(uploaded).size===waiting && await pendingCount()===0,"long answers all leave the queue once");
  }
  {
    // 不確定 sits apart from the four options, never moves them, and ends as a miss.
    const {UNSURE}=await import("/learning-record.js");
    localStorage["gsat-vocabulary:bank:v1"]=JSON.stringify(bank);
    await load();
    const revision=(await data.open()).revision;
    const oldWidth=frame.style.width;
    frame.style.width="320px";
    const missesOf=()=>mistakes().reduce((n,m)=>n+m.missCount,0);
    click(".unit-row");
    await wait(()=>!$("#unit-detail").hidden,"unsure unit");
    const radio=frame.contentDocument.querySelector('input[name="unit-direction"][value="adaptive"]');
    radio.checked=true; radio.dispatchEvent(new Event("change",{bubbles:true}));
    change("#unit-limit","custom"); $("#unit-limit-custom").value="2";
    click("#start-quiz");
    await wait(()=>!$("#quiz-screen").hidden && $(".quiz-option"),"unsure quiz");
    await wait(()=>!/nav-enter/.test($("#quiz-screen").className),"unsure quiz settled");
    const opts=[...frame.contentDocument.querySelectorAll(".quiz-option")], unsure=$("#unsure-answer");
    const rects=()=>[...opts,unsure].map(b=>b.getBoundingClientRect());
    const before=rects(), rowCount=(await historyRows()).length, missed=missesOf();
    check(opts.length===4 && !unsure.closest("#quiz-options") && !unsure.hidden && unsure.textContent==="不確定","unsure is not a fifth option");
    check(before[4].height>=44 && before[4].top>before[3].bottom+10,"unsure is easy to tap and set apart");
    let spoken="";
    Object.defineProperty(frame.contentWindow,"speechSynthesis",{configurable:true,value:{getVoices:()=>[],cancel(){},
      speak(u){spoken=u.text;}}});
    if($("#auto-speech").getAttribute("aria-pressed")==="false") click("#auto-speech");
    const zhEn=$("#quiz-mode").textContent.includes("中選英");
    unsure.click(); unsure.click(); opts[0].click();
    check(!zhEn || spoken,"unsure answer must start speech during the click");
    await wait(()=>!$("#next-question").hidden,"unsure stops for manual advance");
    delete frame.contentWindow.speechSynthesis;
    click("#auto-speech");
    const after=rects();
    check(before.every((r,i)=>["left","top","width","height"].every(k=>Math.abs(r[k]-after[i][k])<=2)),"unsure moves the layout");
    check(opts.filter(b=>b.dataset.state==="correct").length===1 && !opts.some(b=>b.dataset.state==="wrong"),"unsure shows only the right answer");
    check(unsure.textContent.includes("不確定") && unsure.disabled && (zhEn || $(".quiz-option-translation")),"unsure feedback");
    const saved=(await historyRows()).filter(r=>r.event?.unsure);
    check((await historyRows()).length===rowCount+1 && saved.length===1 && missesOf()===missed+1,"unsure saved exactly once");
    click("#next-question");
    await wait(()=>$("#question-count").textContent==="2 / 2","unsure next");
    check(!unsure.disabled && unsure.textContent==="不確定" && !unsure.classList.contains("is-chosen"),"unsure resets");
    unsure.click();
    await wait(()=>!$("#next-question").hidden,"second unsure");
    click("#next-question");
    await wait(()=>!$("#result-screen").hidden,"unsure result");
    check($("#correct-total").textContent==="0 / 2" && $("#wrong-total").textContent==="0" && $("#unsure-total").textContent==="2" &&
      !$("#unsure-total-item").hidden,"unsure totals");
    check($("#wrong-group").hidden && !$("#unsure-group").hidden && $("#unsure-title").textContent==="本輪不確定的單字（2）" && $("#unsure-list").children.length===2 && frame.contentDocument.querySelectorAll(".mistake-unsure-tag").length===2 &&
      $("#result-guide-title").textContent.endsWith("單字不確定"),"unsure is not called wrong");
    // The drill resumes after a reload with the same record.
    click("#result-drill-mistakes");
    await wait(()=>!$("#quiz-screen").hidden,"unsure drill");
    unsure.click();
    await wait(()=>!$("#next-question").hidden,"unsure in a review");
    await load(); click("#review-tab");
    await wait(()=>!$("#review-resume").hidden,"unsure resume");
    click("#review-resume");
    await wait(()=>!$("#quiz-screen").hidden,"unsure reopened");
    const s2=senseReviewEngine(data,revision), session=await s2.activeSession();
    check(session.index===1 && session.answers[0].unsure===true && $("#question-count").textContent.startsWith("2 /"),"unsure kept after reload");
    end("#end-review-quiz");
    await wait(()=>$("#quiz-screen").hidden,"unsure drill ended");
    // Regression: unsure answer after viewing review -> home reminder refresh -> re-enter review must update wrong count;
    // and entering via #detail-mistake-badge must immediately apply mistake filter without retaining previous all-words list.
    {
      click("#review-tab");
      await wait(() => !$("#review-screen").hidden && $("#review-list").children.length > 0, "review loaded before unsure re-miss");
      const sumWrong = () => [...$("#review-list").textContent.matchAll(/錯\s*(\d+)\s*次/g)].reduce((s, m) => s + Number(m[1]), 0);
      const wrongBefore = sumWrong();
      click("#units-tab");
      await wait(() => !$("#home").hidden, "home before unsure re-miss");
      click(".unit-row");
      await wait(() => !$("#unit-detail").hidden, "unit detail before unsure re-miss");
      change("#unit-limit", "custom");
      $("#unit-limit-custom").value = "1";
      click("#start-quiz");
      await wait(() => !$("#quiz-screen").hidden && !$("#unsure-answer").hidden, "quiz for unsure re-miss");
      click("#unsure-answer");
      await wait(() => !$("#next-question").hidden, "unsure re-miss recorded");
      click("#next-question");
      await wait(() => !$("#result-screen").hidden, "result after unsure re-miss");
      click("#units-tab");
      await wait(() => !$("#home").hidden, "home after unsure re-miss");
      await new Promise(r => setTimeout(r, 150));
      click("#review-tab");
      await wait(() => !$("#review-screen").hidden && sumWrong() >= wrongBefore + 1, "review wrong count updates after unsure and home reminder refresh");
      // Switch to all words, then enter via #detail-mistake-badge -> must immediately filter to mistakes (not keep all 5)
      change("#review-history", "all");
      await wait(() => $("#review-list").children.length === 5, "review shows all 5 words");
      click("#units-tab");
      await wait(() => !$("#home").hidden, "home before mistake badge");
      click(".unit-row");
      await wait(() => !$("#unit-detail").hidden && !$("#detail-mistake-badge").hidden, "detail mistake badge visible");
      click("#detail-mistake-badge");
      check(!$("#review-screen").hidden && $("#review-list").children.length < 5, "detail mistake badge immediately applies mistake filter without stale all-words list");
    }
    // With upload on, as in PROD, the row waits on the device and later rows still go out.
    const ready=await pendingCount(), held=await heldCount(), store=await openV1();
    const ids=(await s2.snapshot()).catalog.words.find(w=>w.wordId==="w1").senses.map(s=>s.senseId);
    const send=async (sessionId,pick)=>{
      const {questions:[q]}=await s2.plan(bank,{unitIds:["u"],senseIds:ids,limit:1});
      return (await s2.quiz(q,pick(q),{sessionId,mode:"自適應",upload:true},{id:sessionId,unitId:"u",totalQuestions:0,correctCount:0})).event.id;
    };
    const heldId=await send("up1",()=>UNSURE), sentId=await send("up2",q=>q.options.findIndex(o=>o.isCorrect));
    check(await heldCount()===held+1 && await pendingCount()===ready+1,"unsure is held, the next answer is ready");
    // An unsure row must stay out of a ready batch even if something queued it.
    await new Promise((resolve,reject)=>{
      const tx=store.transaction("events","readwrite"), events=tx.objectStore("events"), r=events.get(heldId);
      r.onsuccess=()=>events.put({...r.result,pending:1});
      tx.oncomplete=resolve;tx.onabort=reject;
    });
    store.close();
    const readyIds=(await pending()).map(r=>r.id), waitingIds=(await heldEvents()).map(r=>r.id);
    check(readyIds.includes(sentId) && !readyIds.includes(heldId),"unsure row can block the queue");
    check(waitingIds.includes(heldId) && !waitingIds.includes(sentId),"unsure row is offered for later");
    check(await heldCount()===held+1,"unsure row is kept, not dropped");
    frame.style.width=oldWidth;
  }
  {
    // An ordinary quiz continues after leaving or reloading, like a review.
    const {UNSURE}=await import("/learning-record.js");
    const detailBox="#unit-detail .quiz-resume", homeBox="#home .quiz-resume";
    const results=()=>JSON.parse(localStorage[studyKey]).quizResults;
    const openUnit=async()=>{click(".unit-row");await wait(()=>!$("#unit-detail").hidden,"resume unit");};
    const direction=v=>{const r=frame.contentDocument.querySelector(`input[name="unit-direction"][value="${v}"]`);
      r.checked=true;r.dispatchEvent(new Event("change",{bubbles:true}));};
    const saved=async()=>reviewEngine(data,(await data.open()).revision).loadQuiz();
    const start=async (dir,n)=>{direction(dir);change("#unit-limit","custom");$("#unit-limit-custom").value=String(n);click("#start-quiz");
      await wait(()=>!$("#quiz-screen").hidden && $("#question-count").textContent==="1 / "+n,"resume quiz "+dir);
      await wait(async()=>(await saved())?.plan.questions.length===n && !(await saved()).answers.length,"round saved at start");};
    const miss=async()=>{
      const s=await saved(), q=s.plan.questions[s.answers.length];
      frame.contentDocument.querySelectorAll(".quiz-option")[q.options.findIndex(o=>!o.isCorrect)].click();
      await wait(()=>!$("#next-question").hidden,"resume wrong");
    };
    for(const dir of ["adaptive","zh","en","spelling"]){
      await load(); await openUnit();
      check($(detailBox).hidden,"no banner without an unfinished quiz");
      const rows=(await historyRows()).length, rounds=results().length;
      await start(dir,3);
      const plan=(await saved()).plan;
      if(dir==="spelling"){ $("#quiz-options input").value="nope"; click("#quiz-options button"); await wait(()=>!$("#next-question").hidden,"resume spelling"); }
      else await miss();
      if(dir==="adaptive"){ click("#next-question"); await wait(()=>$("#question-count").textContent==="2 / 3","second"); click("#leave-quiz"); }
      else await load();
      if(dir!=="adaptive"){
        await wait(()=>!$(homeBox).hidden,"home banner "+dir);
        check($(homeBox+" .review-resume-meta").textContent.includes("第 2 / 3 題"),"home banner text");
        // Continuing brings back the direction the round used, whatever is selected now.
        await openUnit(); direction(dir==="zh"?"en":"zh");
      }
      await wait(()=>!$(detailBox).hidden,"detail banner "+dir);
      const box=$(detailBox).getBoundingClientRect();
      check(box.height>=44 && box.right<=frame.contentDocument.documentElement.clientWidth,"banner fits");
      click(detailBox+" .review-resume-banner");
      await wait(()=>!$("#quiz-screen").hidden && $("#question-count").textContent==="2 / 3","continued at the next question "+dir);
      check($(`input[name="unit-direction"][value="${dir}"]`).checked,"direction restored");
      check((await saved()).plan.id===plan.id && (await historyRows()).length===rows+1,"continuing adds no answer");
      if(dir==="spelling"){ $("#quiz-options input").value="nope"; click("#quiz-options button"); }
      else click("#unsure-answer");
      await wait(()=>!$("#next-question").hidden,"second answer");
      // Leave with the feedback still open: that answer must not be asked again.
      await load(); await openUnit();
      await wait(()=>!$(detailBox).hidden && $(detailBox+" .review-resume-meta").textContent.includes("第 3 / 3 題"),"second resume");
      click(detailBox+" .review-resume-banner");
      await wait(()=>!$("#quiz-screen").hidden,"continued twice");
      if(dir==="spelling"){ $("#quiz-options input").value=plan.questions[2].english; click("#quiz-options button"); }
      else frame.contentDocument.querySelectorAll(".quiz-option")[plan.questions[2].options.findIndex(o=>o.isCorrect)].click();
      await wait(()=>!$("#result-screen").hidden,"resumed result "+dir);
      const unsures=dir==="spelling"?0:1;
      check($("#correct-total").textContent==="1 / 3" && $("#wrong-total").textContent===String(2-unsures) &&
        $("#unsure-total").textContent===String(unsures),"resumed totals "+dir);
      // Wrong words come first and unsure words after them, each group in the order answered.
      const groupWords=list=>[...frame.contentDocument.querySelectorAll(list+" li strong")].map(e=>e.textContent);
      const wrongAt=unsures?[0]:[0,1], unsureAt=unsures?[1]:[];
      for(const [group,title,list,label,at] of [["#wrong-group","#mistakes-title","#mistake-list","答錯",wrongAt],
          ["#unsure-group","#unsure-title","#unsure-list","不確定",unsureAt]]){
        check($(group).hidden===!at.length && groupWords(list).join()===at.map(i=>plan.questions[i].english).join() &&
          (!at.length || $(title).textContent===`本輪${label}的單字（${at.length}）`),label+" group "+dir);
      }
      if(dir==="adaptive") await wait(()=>!$("#result-adaptive-section").hidden,"resumed level changes");
      const mine=results().filter(r=>r.id===plan.id);
      check((await historyRows()).length===rows+3 && results().length===rounds+1 && mine.length===1 &&
        mine[0].totalQuestions===3 && mine[0].correctCount===1,"one record per answer, one result per round "+dir);
      click("#result-back");
      await wait(()=>!$("#home").hidden && $(homeBox).hidden,"finished quiz leaves no banner");
    }
    // Starting over asks once, keeps progress when declined, and never loses answers.
    await openUnit(); await start("zh",3); await miss();
    click("#leave-quiz"); await wait(()=>!$(detailBox).hidden,"banner before restart");
    const old=(await saved()).plan.id, kept=(await historyRows()).length;
    asked.length=0; allowRestart=false;
    click("#start-quiz"); await wait(()=>asked.length===1,"restart asks");
    await new Promise(r=>setTimeout(r,60));
    check(!$("#unit-detail").hidden && (await saved()).plan.id===old && asked[0].includes("第 2 / 3 題"),"declined restart keeps progress");
    allowRestart=true; click("#start-quiz"); click("#start-quiz");
    await wait(()=>!$("#quiz-screen").hidden,"restarted");
    await wait(async()=>(await saved()).plan.id!==old,"new round saved");
    check(asked.length===2 && (await historyRows()).length===kept,"one question per restart");
    click("#leave-quiz"); await wait(()=>!$("#unit-detail").hidden,"left unanswered");
    click("#start-quiz"); await wait(()=>!$("#quiz-screen").hidden,"unanswered round restarts");
    check(asked.length===2,"an unanswered round needs no question");
    await wait(async()=>!(await saved()).answers.length,"fresh round");
    await miss(); end("#end-review-quiz");
    await wait(async()=>!$("#unit-detail").hidden && (await saved())===null && $(detailBox).hidden,"ended from the quiz");
    await start("zh",3); await miss(); click("#leave-quiz");
    await wait(()=>!$(detailBox).hidden,"banner before end");
    end(detailBox+" .review-abandon-btn");
    await wait(()=>$(detailBox).hidden,"ended from the banner");
    check((await historyRows()).length===kept+2 && (await saved())===null,"ending keeps the answers");
    // A round whose words changed says so instead of asking a stale question,
    // even when the new meaning only adds characters around the old one.
    const original=localStorage["gsat-vocabulary:bank:v1"];
    for(const dir of ["zh","en","spelling","adaptive"]){
      await load(); await openUnit(); await start(dir,3);
      if(dir==="spelling"){ $("#quiz-options input").value="nope"; click("#quiz-options button"); await wait(()=>!$("#next-question").hidden,"stale spelling"); }
      else await miss();
      const stale=(await saved()).plan.questions[1], edited=JSON.parse(original);
      edited.words.find(w=>w.id===stale.wordId).chineseMeanings=["新"+stale.meaning];
      const count=(await historyRows()).length;
      localStorage["gsat-vocabulary:bank:v1"]=JSON.stringify(edited);
      await load(); await wait(()=>!$(homeBox).hidden,"stale banner "+dir);
      click(homeBox+" .review-resume-banner");
      if(dir==="spelling"||dir==="adaptive"){
        // Sense rounds only leave the changed question out, and can be continued again.
        await wait(()=>!$("#quiz-screen").hidden && !$("#quiz-skipped").hidden,"changed question left out on resume "+dir);
        check($("#question-count").textContent==="2 / 2" && (await saved()).plan.questions.length===2 &&
          (await historyRows()).length===count,"rest of the round is offered "+dir);
        const rest=(await saved()).plan.questions[1];
        if(dir==="spelling"){ $("#quiz-options input").value="nope"; click("#quiz-options button"); }
        else click("#unsure-answer");
        await wait(()=>!$("#next-question").hidden,"rest answered "+dir);
        check($("#answer-error").hidden && (await historyRows()).some(r=>r.id===rest.id),"rest recorded "+dir);
        click("#next-question"); await wait(()=>!$("#result-screen").hidden,"shorter round finishes "+dir);
        check(!$("#result-skipped").hidden && $("#result-skipped").textContent.includes("略過 1 題") &&
          $("#correct-total").textContent==="0 / 2","result explains the shorter round "+dir);
        localStorage["gsat-vocabulary:bank:v1"]=original;
        continue;
      }
      await wait(()=>!$(homeBox+" .form-error").hidden,"stale round explained "+dir);
      check($("#quiz-screen").hidden && $(homeBox+" .form-error").textContent.includes("題庫已更新") &&
        (await historyRows()).length===count,"stale round stays closed "+dir);
      // Undoing the edit makes the same round playable again.
      localStorage["gsat-vocabulary:bank:v1"]=original;
      if(dir==="zh"){
        await load(); await wait(()=>!$(homeBox).hidden,"unchanged banner");
        click(homeBox+" .review-resume-banner");
        await wait(()=>!$("#quiz-screen").hidden && $("#question-meaning").textContent===stale.meaning,"unchanged round continues");
        click("#leave-quiz"); await wait(()=>!$(detailBox).hidden,"unchanged round left");
        end(detailBox+" .review-abandon-btn"); await wait(()=>$(detailBox).hidden,"unchanged round ended");
      } else {
        end(homeBox+" .review-abandon-btn");
        await wait(()=>$(homeBox).hidden,"stale round ended");
      }
    }
    // Two tabs share one place for an unfinished quiz.
    const tab=document.createElement("iframe");
    document.body.append(tab);
    const other=q=>tab.contentDocument.querySelector(q);
    const openOther=async()=>{
      await new Promise(resolve=>{tab.onload=resolve;tab.src="/";});
      await wait(()=>other(".unit-row"),"other tab");
      tab.contentWindow.confirm=()=>true;
      other(".unit-row").click();
      await wait(()=>!other("#unit-detail").hidden,"other unit");
    };
    const startOther=async n=>{
      const before=(await saved())?.plan.id;
      other("#unit-limit").value="custom"; other("#unit-limit").dispatchEvent(new Event("change",{bubbles:true}));
      other("#unit-limit-custom").value=String(n); other("#start-quiz").click();
      await wait(async()=>{const s=await saved(); return s && s.plan.id!==before && s.plan.questions.length===n;},"other round saved");
    };
    // The stored round may be the other tab's, so answer what this one shows.
    const miss0=async()=>{click("#unsure-answer"); await wait(()=>!$("#next-question").hidden,"first answered");};
    for(const dir of ["zh","adaptive"]){
      // Both open before either answers: the first to answer can continue, the other is told.
      await load(); await openUnit(); await start(dir,3);
      const first=(await saved()).plan.id, rows=(await historyRows()).length;
      await openOther(); await startOther(2);
      await miss0();
      check((await saved()).plan.id===first && $("#quiz-unsaved").hidden,"first answer keeps its round "+dir);
      other("#unsure-answer").click();
      await wait(()=>!other("#next-question").hidden,"other answered");
      check(!other("#quiz-unsaved").hidden && other("#quiz-unsaved").getClientRects().length && (await saved()).plan.id===first,"other tab is told "+dir);
      await load(); await wait(()=>!$(homeBox).hidden,"first round still offered");
      check($(homeBox+" .review-resume-meta").textContent.includes("第 2 / 3 題") && (await historyRows()).length===rows+2,"nothing lost "+dir);
      // The other tab gives that round up. Buttons still naming it must not touch the new one.
      for(const box of [homeBox,detailBox]){
        if(box===detailBox){
          await openUnit(); await wait(()=>!$(detailBox).hidden,"detail banner");
        }
        const shown=(await saved()).plan.id;
        await openOther(); await startOther(2);
        other("#unsure-answer").click(); await wait(()=>!other("#next-question").hidden,"new round answered");
        const now=(await saved()).plan.id, count=(await historyRows()).length;
        check(now!==shown && other("#quiz-unsaved").hidden,"new round took over");
        // A background refresh may have come first, so name the old round again.
        $(box).dataset.quizId=shown;
        if(dir==="zh") end(box+" .review-abandon-btn"); else click(box+" .review-resume-banner");
        await wait(()=>!$(box+" .form-error").hidden,"stale button explained");
        check((await saved()).plan.id===now && (await historyRows()).length===count && $("#quiz-screen").hidden &&
          $(box+" .review-resume-meta").textContent.includes("第 2 / 2 題"),"stale button only refreshes "+dir);
      }
      end(detailBox+" .review-abandon-btn");
      await wait(()=>$(detailBox).hidden,"named round ended");
      check((await saved())===null,"the refreshed button ends the round it names");
    }
    tab.remove();
    {
      // The home review card has the same button. Another tab ends that review and starts one.
      const bank=JSON.parse(localStorage["gsat-vocabulary:bank:v1"]);
      const {revision}=await data.open(), reviews=senseReviewEngine(data,revision), older=await reviews.activeSession();
      if(older) await (older.version===2?reviews:reviewEngine(data,revision)).abandon(older.id);
      const begin=async()=>{const s=await reviews.start(bank,{mode:"smart"}); check(s.status==="active","home review started"); return s.id;};
      const shown=await begin();
      await load(); await wait(()=>!$("#home-review-abandon").hidden,"home review offered");
      await reviews.abandon(shown); const now=await begin(), count=(await historyRows()).length;
      end("#home-review-abandon");
      await wait(()=>!$("#home-review-error").hidden,"stale review button explained");
      check((await reviews.activeSession())?.id===now && (await historyRows()).length===count,"stale review button ended another review");
      end("#home-review-abandon");
      await wait(async()=>!await reviews.activeSession(),"named review ended");
      // A Sheets update while a review is unfinished: unrelated edits change nothing,
      // a changed word is left out with a message, and the rest is still recorded.
      const bankKey="gsat-vocabulary:bank:v1", original=localStorage[bankKey], edited=JSON.parse(original);
      const size=async()=>(await historyRows()).length;
      const pick=(q,right)=>{
        if(q.skill==="spelling"){ $("#quiz-options input").value=right?q.english:"nope"; click("#quiz-options button"); }
        else frame.contentDocument.querySelectorAll(".quiz-option")[q.options.findIndex(o=>o.isCorrect===right)].click();
      };
      await begin(); let review=await reviews.activeSession();
      check(review.questions.length>=4,"enough review questions");
      edited.units[0].name="改過的單元"; localStorage[bankKey]=JSON.stringify(edited);
      await load(); await wait(()=>!$("#home-review-abandon").hidden,"review still offered after a rename");
      let total=await size();
      click("#home-review-action"); await wait(()=>!$("#quiz-screen").hidden,"review continues after a rename");
      check($("#quiz-skipped").hidden && $("#quiz-coverage").textContent==="改過的單元","nothing left out by a rename");
      pick(review.questions[0],false); await wait(()=>!$("#next-question").hidden,"answer after a rename");
      check($("#answer-error").hidden && await size()===total+1,"answer after a rename is recorded");
      click("#next-question");
      review=await reviews.activeSession(); const changedQuestion=review.questions[1];
      edited.words.find(w=>w.id===changedQuestion.wordId).chineseMeanings=["換了意思"];
      localStorage[bankKey]=JSON.stringify(edited);
      const mastered=localStorage[studyKey];
      pick(changedQuestion,true); await wait(()=>!$("#quiz-skipped").hidden,"changed question explained");
      check(await size()===total+1 && localStorage[studyKey]===mastered && $("#answer-error").hidden &&
        $("#quiz-skipped").textContent.includes("題庫已更新") && $("#quiz-title").textContent.includes("略過"),"changed question not recorded");
      review=await reviews.activeSession();
      check(review.answers.length===1 && review.questions.every(q=>q.id!==changedQuestion.id),"changed question left out");
      pick(review.questions[1],false); await wait(()=>!$("#next-question").hidden,"answer after a skip");
      check($("#answer-error").hidden && await size()===total+2,"the rest is recorded");
      // Reopened with everything changed, it can only be ended, and says why.
      for(const w of edited.words) w.chineseMeanings=["全新"+w.id];
      localStorage[bankKey]=JSON.stringify(edited);
      await load(); await wait(()=>!$("#home-review-abandon").hidden,"changed review can be ended");
      check($("#home-review-title").textContent.includes("題庫已更新") && $("#home-review-action").hidden,"changed review explained");
      end("#home-review-abandon"); await wait(async()=>!await reviews.activeSession(),"changed review ended");
      // All gone while on screen, before any answer.
      localStorage[bankKey]=original; await load();
      await wait(async()=>(await reviews.snapshot()).catalog.bankToken===original,"catalog follows the bank");
      await begin(); await load(); await wait(()=>!$("#home-review-abandon").hidden,"last review offered");
      review=await reviews.activeSession(); total=await size();
      click("#home-review-action"); await wait(()=>!$("#quiz-screen").hidden,"last review open");
      localStorage[bankKey]=JSON.stringify(edited); pick(review.questions[0],true);
      await wait(()=>!$("#home").hidden && !$("#home-review-error").hidden && $("#home-review-error").getClientRects().length,"emptied review returns home");
      check($("#home-review-error").textContent.includes("已結束") && await size()===total && !await reviews.activeSession(),"emptied review records nothing");
      localStorage[bankKey]=original;
      // A smart quiz on screen leaves the changed question out the same way and can be continued.
      await load(); await openUnit(); await start("adaptive",3);
      const [first,second]=(await saved()).plan.questions, partly=JSON.parse(original);
      partly.words.find(w=>w.id===first.wordId).chineseMeanings=["換了意思"];
      localStorage[bankKey]=JSON.stringify(partly); total=await size();
      pick(first,true); await wait(()=>!$("#quiz-skipped").hidden,"changed quiz question explained");
      check($("#question-count").textContent==="1 / 2" && await size()===total,"changed quiz question not recorded");
      pick(second,false); await wait(()=>!$("#next-question").hidden,"quiz goes on");
      check($("#answer-error").hidden && await size()===total+1,"the rest of the quiz is recorded");
      await wait(async()=>{const s=await saved(); return s.plan.questions.length===2 && s.answers.length===1;},"shorter quiz can be continued");
      // Ended elsewhere, it stays ended when this tab leaves out its last question.
      localStorage[bankKey]=original; await load(); await openUnit(); await start("adaptive",3);
      const ended=(await saved()).plan.questions;
      pick(ended[0],false); await wait(()=>!$("#next-question").hidden,"answered before ending"); click("#next-question");
      const slots=reviewEngine(data,(await data.open()).revision);
      await slots.abandonQuiz((await saved()).plan.id);
      const lastly=JSON.parse(original);
      for(const q of ended.slice(1)) lastly.words.find(w=>w.id===q.wordId).chineseMeanings=["換了"+q.wordId];
      localStorage[bankKey]=JSON.stringify(lastly); total=await size();
      pick(ended[1],true); await wait(()=>!$("#quiz-skipped").hidden && !$("#quiz-unsaved").hidden,"ended round explained");
      check((await saved())===null,"ended round came back");
      pick(ended[2],true); await wait(()=>!$("#result-screen").hidden,"last question left out");
      check((await saved())===null && await size()===total && $("#result-skipped").getClientRects().length &&
        $("#result-skipped").textContent.includes("略過 2 題") && $("#correct-total").textContent==="0 / 1","result explains what was left out");
      // The same round in two tabs. One answers the second question, which then changes
      // in the bank. The page still showing it must stop instead of leaving it out.
      localStorage[bankKey]=original; await load(); await openUnit(); await start("adaptive",3);
      const both=(await saved()).plan.questions;
      pick(both[0],false); await wait(()=>!$("#next-question").hidden,"shared round started"); click("#next-question");
      const peer=document.createElement("iframe"); document.body.append(peer);
      await new Promise(resolve=>{peer.onload=resolve;peer.src="/";});
      const peer$=q=>peer.contentDocument.querySelector(q);
      await wait(()=>peer$(".unit-row") && !peer$(homeBox).hidden,"round offered to the peer");
      peer$(homeBox+" .review-resume-banner").click();
      await wait(()=>!peer$("#quiz-screen").hidden && peer$("#question-count").textContent==="2 / 3","peer continues");
      if(both[1].skill==="spelling"){ peer$("#quiz-options input").value="nope"; peer$("#quiz-options button").click(); }
      else peer$("#unsure-answer").click();
      await wait(()=>!peer$("#next-question").hidden,"peer answered"); peer.remove();
      const ahead=JSON.parse(original);
      ahead.words.find(w=>w.id===both[1].wordId).chineseMeanings=["換了意思"];
      localStorage[bankKey]=JSON.stringify(ahead); total=await size();
      pick(both[1],true);
      await wait(()=>!$("#unit-detail").hidden && $("#quiz-error").getClientRects().length,"stale page stops");
      check($("#quiz-error").textContent.includes("其他分頁") && await size()===total,"stale page explained");
      check((await saved()).plan.questions.length===3 && (await saved()).answers.length===2,"both answers still count");
      await wait(()=>!$(detailBox).hidden && $(detailBox+" .review-resume-meta").textContent.includes("第 3 / 3 題"),"round read again");
      await slots.abandonQuiz((await saved()).plan.id);
      // Rows elsewhere that spell two of the options with the asked meaning leave too few
      // options with one right answer. Counts, limits and the round all agree on that.
      const twins=JSON.parse(original), home0=twins.words.filter(w=>w.unitId==="u");
      check(home0.length===5,"unit of five");
      twins.units.push({...twins.units[0],id:"twin",name:"Twin"});
      for(const w of home0.slice(1,3)) twins.words.push({...w,id:w.id+"-twin",unitId:"twin",chineseMeanings:[...home0[0].chineseMeanings]});
      localStorage[bankKey]=JSON.stringify(twins);
      await load(); await openUnit(); direction("en");
      check($("#quiz-left-out").hidden && $("#unit-limit option").textContent.includes("5 題"),"other direction asks every word");
      direction("zh");
      check($("#quiz-left-out").getClientRects().length && $("#quiz-left-out").textContent.includes("有 1 個單字") &&
        $("#unit-limit option").textContent.includes("4 題") && $("#detail-count").textContent.includes("可出題 4") && !$("#start-quiz").disabled,"left out word explained");
      check($('.unit-row[data-unit-id="u"]').textContent.includes("可出題 4") &&
        $('.mix-check[value="u"]').dataset.count==="4" && $('.mix-check[value="twin"]').disabled,"home counts agree");
      change("#unit-limit","all"); click("#start-quiz");
      await wait(()=>!$("#quiz-screen").hidden && $("#question-count").textContent==="1 / 4","round without the left out word");
      await wait(async()=>(await saved())?.plan.questions.length===4,"shorter round saved");
      check($("#quiz-coverage").textContent.includes("可出題 4") && (await saved()).plan.questions.every(q=>q.wordId!==home0[0].id),"round count agrees");
      end("#end-review-quiz"); await wait(()=>!$("#unit-detail").hidden,"left out round ended");
      localStorage[bankKey]=original;
      // Ordinary quizzes too: another tab adds a row that makes a wrong option right while
      // the question is on screen. It is neither recorded nor sent, and the rest goes on.
      const queued=async()=>(await historyRows()).filter(r=>r.sync==="pending").length;
      for(const dir of ["zh","en"]){
        await load(); await openUnit(); await start(dir,3);
        const [one,two]=(await saved()).plan.questions, later=JSON.parse(original);
        const wrongAt=one.options.findIndex(o=>!o.isCorrect), option=one.options[wrongAt];
        const base=later.words.find(w=>w.id===(dir==="zh"?option.wordId:one.wordId));
        later.units.push({...later.units[0],id:"twin",name:"Twin"});
        later.words.push({...base,id:"late-twin",unitId:"twin",chineseMeanings:[dir==="zh"?one.meaning:option.text]});
        const writer=document.createElement("iframe"); document.body.append(writer);
        await new Promise(resolve=>{writer.onload=resolve;writer.src="/dev-version.json";});
        writer.contentWindow.localStorage[bankKey]=JSON.stringify(later); writer.remove();
        total=await size(); const waiting=await queued(), misses=localStorage[studyKey];
        frame.contentDocument.querySelectorAll(".quiz-option")[wrongAt].click();
        await wait(()=>!$("#quiz-skipped").hidden,"second right answer explained "+dir);
        check(await size()===total && await queued()===waiting && localStorage[studyKey]===misses && $("#answer-error").hidden &&
          $("#quiz-skipped").textContent.includes("題庫已更新"),"second right answer not recorded "+dir);
        const left=(await saved()).plan.questions;
        check(left.every(q=>q.id!==one.id) && $("#question-count").textContent==="1 / "+left.length && left[0].id===two.id,"round goes on "+dir);
        await miss0(); check(await size()===total+1 && $("#answer-error").hidden,"rest recorded "+dir);
        if(left.length>1){
          click("#leave-quiz"); await wait(async()=>!$(detailBox).hidden && $(detailBox).dataset.quizId===(await saved()).plan.id,"shorter round offered "+dir);
          click(detailBox+" .review-resume-banner");
          await wait(()=>!$("#quiz-screen").hidden && $("#question-count").textContent==="2 / "+left.length,"shorter round continues "+dir);
          end("#end-review-quiz"); await wait(async()=>!$("#unit-detail").hidden && !await saved(),"shorter round ended "+dir);
        }
        localStorage[bankKey]=original;
      }
      // Practising this quiz's mistakes while an older review is unfinished asks what to do.
      await load(); await wait(async()=>(await reviews.snapshot()).catalog.bankToken===original,"catalog follows the bank again");
      const sheet=()=>$("#review-replace-sheet"), drill="#result-drill-mistakes", active=()=>reviews.activeSession();
      const older0=await begin();
      await load(); await openUnit(); await start("adaptive",2);
      for(const _ of [1,2]){ click("#unsure-answer"); await wait(()=>!$("#next-question").hidden,"missed"); click("#next-question"); }
      await wait(()=>!$("#result-screen").hidden,"result with mistakes");
      const asks=async label=>{ click(drill); await wait(()=>sheet().open,"asks "+label); };
      const settled=label=>wait(()=>!sheet().open && !$(drill).disabled,label);
      const first0=await active(); total=await size();
      const oldSize=[frame.style.width,frame.style.height]; [frame.style.width,frame.style.height]=["320px","568px"];
      await asks("first");
      check($("#result-guide-error").hidden && sheet().textContent.includes("已作答的紀錄會保留") &&
        $("#review-replace-meta").textContent.includes("還有 "+first0.questions.length+" 題") && $("#review-replace-stop").textContent==="停止上次，改做本次錯題加強","choice explained");
      for(const q of ["resume","stop","cancel"]){ await wait(()=>{const r=$("#review-replace-"+q).getBoundingClientRect(); return r.height>=44 && r.left>=0 && r.right<=320 && r.top>=0 && r.bottom<=frame.contentWindow.innerHeight;},"choice fits "+q); }
      [frame.style.width,frame.style.height]=oldSize;
      click("#review-replace-cancel"); await settled("cancelled");
      check(!$("#result-screen").hidden && $("#result-guide-error").hidden && (await active()).id===older0,"cancel changes nothing");
      await asks("before resume"); click("#review-replace-resume");
      await wait(()=>!$("#quiz-screen").hidden,"old review continues");
      check((await active()).id===older0 && $("#quiz-title").textContent.includes("錯題智慧複習"),"the old review is the one opened");
      // Again from a result, now with the write failing, then with another tab in between.
      const toResult=async()=>{
        await load(); await openUnit(); await start("adaptive",2);
        for(const _ of [1,2]){ click("#unsure-answer"); await wait(()=>!$("#next-question").hidden,"missed"); click("#next-question"); }
        await wait(()=>!$("#result-screen").hidden,"result again");
      };
      await toResult(); total=await size();
      const stores=frame.contentWindow.IDBObjectStore.prototype, put=stores.put;
      stores.put=function(row,...rest){ if(row.id?.[2]==="session" && row.value) throw Error("injected"); return put.call(this,row,...rest); };
      await asks("before a failure"); click("#review-replace-stop"); await wait(()=>!$("#result-guide-error").hidden,"failure shown");
      stores.put=put; await settled("failed");
      check((await active()).id===older0 && !$("#result-screen").hidden,"a failed start keeps the old review");
      await asks("before a swap"); await reviews.abandon(older0); const swapped=await begin();
      click("#review-replace-stop"); await wait(()=>sheet().open && $("#review-replace-title").textContent.includes("變動"),"asks about the other review");
      check((await active()).id===swapped,"only the named review can end");
      click("#review-replace-stop"); await wait(()=>!$("#quiz-screen").hidden,"practice starts");
      const now0=await active();
      check(now0.id!==swapped && now0.mode==="drill" && $("#quiz-title").textContent.includes("本次錯題加強") && await size()===total,"practice replaced it and kept every answer");
      click("#unsure-answer"); await wait(()=>!$("#next-question").hidden,"practice answered");
      check(await size()===total+1 && $("#answer-error").hidden,"practice is recorded");
      // The older format, in the real store: one write ends one and starts the other.
      const plain=reviewEngine(data,(await data.open()).revision);
      const v1=await plain.start(bank,{mode:"smart",replacing:now0.id});
      check(v1.version===1 && (await active()).id===v1.id && (await reviews.resume())===null,"older format took over");
      await toResult(); await asks("older format"); click("#review-replace-stop");
      await wait(()=>!$("#quiz-screen").hidden,"practice after the older format");
      check((await active()).version===2 && (await plain.resume())===null,"older format ended");
      end("#end-review-quiz"); await wait(()=>$("#quiz-screen").hidden,"practice ended");
      // The home button only continues the review that it names. Another tab changes it here.
      const home="#home-review-action", ready=label=>wait(()=>!$("#home").hidden && !$(home).hidden && !$(home).disabled && $(home).textContent===label,label);
      await wait(async()=>!await active(),"nothing unfinished"); await load(); await ready("開始複習");
      const hidden1=await begin(); total=await size();
      click(home); await wait(()=>sheet().open || !$("#quiz-screen").hidden,"start answered");
      check(sheet().open && $("#quiz-screen").hidden && $("#review-replace-stop").textContent.includes("今日建議複習"),"start went on with another tab's review");
      click("#review-replace-cancel"); await ready("繼續複習");
      check((await active()).id===hidden1 && $("#home-review-error").hidden,"cancel keeps it and names it");
      click(home); await wait(()=>!$("#quiz-screen").hidden,"continue goes straight on");
      check((await active()).id===hidden1 && !sheet().open,"the named review continues");
      await load(); await ready("繼續複習");
      const hidden2=(await reviews.start(bank,{mode:"smart",replacing:hidden1})).id;
      click(home); await wait(()=>!$("#home-review-error").hidden || !$("#quiz-screen").hidden,"continue answered");
      check($("#quiz-screen").hidden && $("#home-review-error").textContent.includes("變動") && (await active()).id===hidden2,"continue opened another review");
      await reviews.abandon(hidden2); await load(); await ready("開始複習"); await begin();
      click(home); await wait(()=>sheet().open,"start asks again"); click("#review-replace-stop");
      await wait(()=>!$("#quiz-screen").hidden,"daily replaces it");
      check((await active()).mode==="daily","daily review started"); const daily1=(await active()).id;
      // The review tab: replaced after its own check, just before it is opened.
      click("#leave-quiz"); await wait(()=>!$("#review-screen").hidden && !$("#review-resume-wrap").hidden && !$("#review-resume").disabled,"review tab offers it");
      let late; $("#review-resume").addEventListener("click",()=>{ late=reviews.start(bank,{mode:"smart",replacing:daily1}); },{once:true,capture:true});
      click("#review-resume"); await wait(()=>late,"late swap"); const swapped2=(await late).id;
      await wait(()=>!$("#review-quiz-error").hidden || !$("#quiz-screen").hidden,"late resume answered");
      check($("#quiz-screen").hidden && $("#review-quiz-error").textContent.includes("變動") && (await active()).id===swapped2 && await size()===total,"late resume opened another review");
      await reviews.abandon(swapped2);
    }
  }
  return timings.join(",");
}

// Entering or refreshing the review tab with a long list: nothing may blank, lose
// its place, or act on data that another tab has already changed.
async function exerciseReviewRefresh() {
  const check=(v,label)=>{if(!v)throw Error(label)};
  const frame=document.createElement("iframe");
  frame.width=390; frame.height=700;
  document.body.append(frame);
  const $=q=>frame.contentDocument.querySelector(q), $$=q=>[...frame.contentDocument.querySelectorAll(q)];
  const wait=async (fn,label)=>{
    for(let i=0;i<300;i++){ if(await fn())return; await new Promise(r=>setTimeout(r,20)); }
    throw Error("refresh: "+label+" "+["#review-quiz-error","#storage-recovery-status"].map(q=>$(q)?.textContent).join("/"));
  };
  const letters=i=>String.fromCharCode(97+Math.floor(i/26),97+i%26);
  // A valid unit ID that looks like the app's own name for a saved place.
  const unitId="review:word";
  const bank={schemaVersion:1,units:[{id:unitId,name:"Unit",textbook:"B"},{id:"v",name:"Other",textbook:"B"}],
    words:Array.from({length:110},(_,i)=>({id:"w"+i,unitId:i<105?unitId:"v",english:"word"+letters(i),partOfSpeech:"n.",
      chineseMeanings:["義"+i],source:{material:"sample",page:null},verificationStatus:"unverified"})),
    quizSettings:{wordSettings:{},excludedPairs:[]}};
  const bankKey="gsat-vocabulary:bank:v1", studyKey="gsat-vocabulary:v1";
  localStorage[bankKey]=JSON.stringify(bank);
  localStorage["gsat:auto"]="false";
  const {createLearningData}=await import("/learning-data.js");
  const {reviewEngine,senseReviewEngine}=await import("/review.js");
  // This window is the other tab: own engines, same storage.
  const data=createLearningData(localStorage,navigator.locks);
  const engine=reviewEngine(data,null), sense=senseReviewEngine(data,null);
  const begin=Date.now()-3600000;
  let n=0;
  const miss=(i,j=(i+1)%110)=>{
    const id="seed-"+n++;
    const options=[i,j,(i+5)%110,(i+9)%110].map((k,at)=>({wordId:"w"+k,text:bank.words[k].english,isCorrect:!at}));
    return engine.quiz({id,wordId:"w"+i,unitId:bank.words[i].unitId,skill:"zh-en",meaning:"義"+i,partOfSpeech:"n.",
      english:bank.words[i].english,attempt:0,options},1,{sessionId:"s",mode:"基礎",now:begin+n*1000,upload:false},
      {id:"q"+n,unitId:bank.words[i].unitId,totalQuestions:0,correctCount:0});
  };
  for(let i=0;i<100;i++) await miss(i);
  await new Promise(resolve=>{frame.onload=resolve;frame.src="/";});
  const win=frame.contentWindow;
  await wait(()=>$(".unit-row") && !$("#home-review-action").hidden,"startup");
  const rows=()=>[...$("#review-list").children];
  const rowOf=i=>rows().find(r=>r.querySelector("h3").textContent===bank.words[i].english);
  const idle=label=>wait(()=>!$("#review-screen").hidden && !$("#review-screen").hasAttribute("aria-busy"),label);
  const enter=async label=>{ $("#review-tab").click(); await idle(label); };
  const endFromMenu=()=>{ $("#review-more-actions").click(); $("#review-abandon").click(); };
  const away=()=>{ $("#settings-tab").click(); check(!$("#settings-screen").hidden,"left review"); };
  const focusId=()=>[frame.contentDocument.activeElement.closest("li.review-card")?.querySelector("h3").textContent,
    frame.contentDocument.activeElement.className].join("|");

  // The first visit already has home's data, so it never shows the loading text.
  $("#review-tab").click();
  check(rows().length===50 && $("#review-tracked-count").textContent==="100" && !$("#review-quiz-count").textContent.includes("正在整理"),"first visit paints at once");
  await idle("first visit checked");
  let removed=0;
  new win.MutationObserver(list=>{for(const m of list) removed+=m.removedNodes.length;}).observe($("#review-list"),{childList:true});

  // Same data: expanded pages, focus, scroll position and every node stay.
  $("#review-more").click();
  check(rows().length===100 && $("#review-more").hidden,"expanded to 100");
  const kept=rows(), target=kept[90].querySelector(".review-sense-btn");
  target.scrollIntoView({block:"center"}); target.focus({preventScroll:true});
  kept[89].querySelector("details").open=true;
  const y=win.scrollY;
  check(y>2000,"scrolled deep into the list "+y);
  // Past the two seconds during which repeated foreground events are ignored.
  const clock=win.Date.now;
  win.Date.now=()=>clock.call(win.Date)+3000;
  win.dispatchEvent(new win.Event("focus"));
  win.Date.now=clock;
  check($("#review-screen").hasAttribute("aria-busy"),"foreground refresh started");
  await idle("foreground refresh");
  check(rows().length===100 && rows().every((r,i)=>r===kept[i]) && removed===0,"same data keeps every row "+removed);
  check(frame.contentDocument.activeElement===target && win.scrollY===y,"same data keeps focus and scroll "+win.scrollY+"/"+y);
  check(kept[89].querySelector("details").open,"same data keeps open details");
  away(); await enter("same data again");
  check(rows().length===100 && rows().every((r,i)=>r===kept[i]) && removed===0,"tab switch keeps expanded rows");

  // Changed data: only the changed rows are replaced and the reader keeps the place.
  target.scrollIntoView({block:"center"}); target.focus({preventScroll:true});
  const top=target.getBoundingClientRect().top, name=focusId();
  const changed=kept.findIndex(r=>r===rowOf(50));
  await miss(50);
  await wait(()=>rowOf(50)?.textContent.includes("錯 2 次"),"other tab's miss arrives");
  await idle("changed data");
  check(rows().length===100 && kept.filter(r=>!r.isConnected).length<=2,"only changed rows replaced "+kept.filter(r=>!r.isConnected).length);
  check(focusId()===name && Math.abs(target.getBoundingClientRect().top-top)<=1,"changed data keeps focus and place "+changed+" "+(target.getBoundingClientRect().top-top));
  // The focused row itself changes: focus goes to the same button of its new row.
  const focused=bank.words.findIndex(w=>w.english===name.split("|")[0]);
  await miss(focused);
  await wait(()=>rowOf(focused)?.textContent.includes("錯 2 次"),"focused row changes");
  await idle("focused row changed");
  check(focusId()===name && !target.isConnected && rows().length===100,"focus follows the replaced row "+focusId());

  // A decision made elsewhere leaves no localStorage trace. The old button must not undo it.
  const decisions=async()=>(await sense.snapshot());
  const senseId=(i)=>rowOf(i).querySelector(".review-sense-confirm").dataset.senseId;
  const id=senseId(20), old=rowOf(20).querySelector(".review-sense-confirm");
  await sense.confirm(id,true);
  check(old.textContent==="標記已確認" && !$("#review-screen").hasAttribute("aria-busy"),"screen is idle and outdated");
  old.click();
  await wait(()=>!old.isConnected,"outdated confirm replaced");
  await idle("outdated confirm checked");
  await new Promise(r=>setTimeout(r,60));
  check((await decisions()).states.get(id).familiar===true && rowOf(20).querySelector(".review-sense-confirm").textContent==="已確認","outdated confirm did not undo");
  check(!$("#review-quiz-error").hidden && $("#review-quiz-error").textContent.includes("請確認後再操作一次"),"says why nothing happened");
  rowOf(20).querySelector(".review-sense-confirm").focus();
  rowOf(20).querySelector(".review-sense-confirm").click();
  await wait(async()=>(await decisions()).states.get(id).familiar===false,"confirm works once current");
  await idle("confirm redraw");
  await wait(()=>rowOf(20).querySelector(".review-sense-confirm").textContent==="標記已確認","confirm shown");
  check(focusId()===bank.words[20].english+"|text-btn review-sense-confirm","confirm keeps focus "+focusId());

  // Compare button, clean screen, other tab changes the pair: the old pair must not open.
  const compare=rowOf(30).querySelector(".review-contrast-btn");
  check(compare.textContent.includes(bank.words[31].english),"compare pair shown");
  await miss(30,40); await miss(30,40);
  compare.click();
  await wait(()=>rowOf(30).querySelector(".review-contrast-btn").textContent.includes(bank.words[40].english),"new pair shown");
  await idle("pair refreshed"); await new Promise(r=>setTimeout(r,60));
  check(!compare.isConnected && $("#study-screen").hidden,"outdated compare did not open");
  // Tapped while an entry is still being checked: waits, then opens the unchanged pair.
  away(); $("#review-tab").click();
  check($("#review-screen").hasAttribute("aria-busy"),"entry is being checked");
  rowOf(30).querySelector(".review-contrast-btn").click();
  check($("#study-screen").hidden,"compare waits for the check");
  await wait(()=>!$("#study-screen").hidden,"compare opens after the check");
  $("#study-close").click(); await idle("back from study");
  // Leaving while a tap waits must not open anything later.
  rowOf(30).querySelector(".review-contrast-btn").click(); away();
  await new Promise(r=>setTimeout(r,300));
  check(!$("#settings-screen").hidden && $("#study-screen").hidden && $("#quiz-screen").hidden,"tap dropped after leaving");

  // Leaving and coming straight back is a new visit. The tap from before must not fire,
  // whether it was still waiting for the check or already opening its screen.
  const swipe=(from,to)=>{
    const target=frame.contentDocument.querySelector("#app > section:not([hidden]), main > section:not([hidden])") ?? $("#review-title");
    const send=(type,list,x)=>{
      const event=new win.Event(type,{bubbles:true,cancelable:true});
      Object.defineProperty(event,list,{value:[{clientX:x,clientY:200}]});
      target.dispatchEvent(event);
    };
    send("touchstart","touches",from); send("touchend","changedTouches",to);
  };
  const trips={
    tabs:()=>{ away(); $("#review-tab").click(); },
    swipes:()=>{ swipe(300,120); check(!$("#settings-screen").hidden,"swiped to settings"); swipe(100,280); },
  };
  // Runs `leave` just after the checked tap reaches the button's own handler.
  const afterCheck=(button,leave)=>button.addEventListener("click",()=>win.setTimeout(leave,0),{once:true});
  const buttons={
    compare:()=>rowOf(30).querySelector(".review-contrast-btn"),
    pair:()=>$("#review-confusions-list .review-mark-btn"),
    sense:()=>rowOf(30).querySelector(".review-sense-btn"),
    word:()=>rowOf(30).querySelector(".review-word-btn"),
    start:()=>$("#start-review-quiz"),
  };
  await enter("before quick returns");
  $("#review-confusions-section").open=true;
  for(const [trip,go] of Object.entries(trips)) for(const [name,find] of Object.entries(buttons)) for(const late of [false,true]) {
    const label="quick return "+[trip,name,late?"opening":"waiting"].join(" ");
    const button=find();
    check(button && !button.disabled,label+" has a button");
    let left=!late;
    if(late) afterCheck(button,()=>{ left=true; go(); });
    button.click();
    if(!late) go();
    await wait(()=>left,label+" left");
    check(!$("#review-screen").hidden,label+" is back");
    await new Promise(r=>setTimeout(r,250));
    await idle(label);
    check($("#study-screen").hidden && $("#quiz-screen").hidden,label+" opened an old tap");
    // A session that was already being saved is offered instead of opened.
    if(await sense.activeSession()) {
      await wait(()=>!$("#review-resume").hidden,label+" offers the saved session");
      endFromMenu();
      await wait(()=>$("#review-resume-wrap").hidden,label+" session ended");
      await idle(label+" ended");
    }
  }
  // "Again" on the result page waits for the same check.
  const again=async()=>{
    rowOf(30).querySelector(".review-sense-btn").click();
    await wait(()=>!$("#quiz-screen").hidden,"round for the result page");
    while($("#result-screen").hidden){
      const s=await sense.activeSession(), q=s.questions[s.index];
      if(q.skill==="spelling"){ $("#quiz-options input").value=q.english; $("#quiz-options button").click(); }
      else $$(".quiz-option")[q.options.findIndex(o=>o.isCorrect)].click();
      await wait(async()=>!$("#result-screen").hidden || (await sense.activeSession())?.index>s.index &&
        $("#question-count").textContent.startsWith((s.index+2)+" /"),"round advances");
    }
    $("#retry-quiz").click();
    check(!$("#review-screen").hidden && $("#quiz-screen").hidden,"again waits in review");
  };
  await again(); trips.tabs();
  await new Promise(r=>setTimeout(r,250)); await idle("again left");
  check($("#quiz-screen").hidden && !(await sense.activeSession()),"again opened after leaving");
  await again();
  await wait(()=>!$("#quiz-screen").hidden,"again still opens");
  $("#leave-quiz").click(); await wait(()=>!$("#review-resume").hidden,"again paused"); await idle("again paused");
  endFromMenu(); await wait(()=>$("#review-resume-wrap").hidden,"again ended"); await idle("again ended");
  // Without leaving, the same buttons still work.
  buttons.compare().click();
  await wait(()=>!$("#study-screen").hidden,"compare still opens");
  $("#study-close").click(); await idle("back from compare"); away();

  // A word in the list opens its unit's cards at that word, and going back returns to the row.
  await enter("before a word");
  if(rows().length<100) $("#review-more").click();
  const wordButton=i=>rowOf(i).querySelector(".review-word-btn");
  const opened=label=>wait(()=>!$("#study-screen").hidden,label);
  const places=()=>Object.keys(localStorage).filter(k=>k.startsWith("gsat-vocabulary:reading:v1:")).map(k=>k.slice(27));
  const placesBefore=places();
  await data.saveCursor(null,unitId,{id:"w3",hidden:false,auto:false});
  const history=$("#review-history").value;
  for(const [how,i,tap] of [["word",70,()=>wordButton(70)],["Chinese",12,()=>rowOf(12).querySelector(".review-sense-info")]]) {
    const row=rowOf(i); row.scrollIntoView({block:"center"});
    row.querySelector("details").open=true;
    const y=win.scrollY, count=rows().length, at=row.getBoundingClientRect().top;
    tap().click(); await opened(how+" opens the cards");
    check($("#study-word").textContent===bank.words[i].english && $("#study-title").textContent==="Unit" &&
      $("#study-counter").textContent===(i+1)+" / 105",how+" starts at the word "+$("#study-counter").textContent);
    check(win.scrollY===0 && $("#study-close").getAttribute("aria-label")==="返回錯題本",how+" page");
    if($("#study-auto").getAttribute("aria-pressed")==="true") $("#study-auto").click();
    for(const key of ["ArrowRight","ArrowRight","ArrowLeft"]) frame.contentDocument.dispatchEvent(new win.KeyboardEvent("keydown",{key,bubbles:true}));
    check($("#study-word").textContent===bank.words[i+1].english,how+" next and previous");
    $("#study-close").click();
    check(win.scrollY===y && rows().length===count && row.isConnected,how+" returns to the place "+win.scrollY+"/"+y);
    await idle(how+" back");
    check(win.scrollY===y && Math.abs(row.getBoundingClientRect().top-at)<=1 && row.querySelector("details").open &&
      $("#review-history").value===history && frame.contentDocument.activeElement===wordButton(i),how+" stays there after the check");
  }
  check((await data.readCursor(unitId)).id==="w3","the unit keeps its own place");
  {
    // The list's place is saved under a name that no bank can use for a unit.
    const {validateBank}=await import("/bank.js");
    const own=places().filter(id=>id!==unitId && !placesBefore.includes(id));
    check(own.length===1,"the list has its own place "+JSON.stringify(own));
    const renamed=id=>({...bank,units:[{...bank.units[0],id},bank.units[1]],words:bank.words.map(w=>w.unitId===unitId?{...w,unitId:id}:w)});
    validateBank(renamed("other"));
    let refused=false; try { validateBank(renamed(own[0])); } catch { refused=true; }
    check(refused,"a unit could share the list's place");
    // 開始學習 still opens where the unit was left, after the list opened its first word.
    wordButton(0).click(); await opened("first word opens");
    check($("#study-counter").textContent==="1 / 105","first word");
    $("#study-close").click(); await idle("back from the first word");
    $("#units-tab").click(); $(".unit-row").click();
    await wait(()=>!$("#unit-detail").hidden,"unit page"); $("#start-study").click(); await opened("unit study opens");
    check($("#study-word").textContent===bank.words[3].english && $("#study-counter").textContent==="4 / 105",
      "開始學習 lost its place "+$("#study-counter").textContent);
    $("#study-close").click(); await enter("after the unit's cards");
    if(rows().length<100) $("#review-more").click();
  }
  // The rest of the row still does its own thing.
  rowOf(12).querySelector("summary").click(); rowOf(12).querySelector("li.review-ability-row").click();
  await new Promise(r=>setTimeout(r,150));
  check($("#study-screen").hidden && !$("#review-screen").hidden,"row details opened the cards");
  // The visible head is the button, and nothing of the controls under it is covered.
  {
    const row=rowOf(12), hit=(box,x,y)=>frame.contentDocument.elementFromPoint(box.left+box.width*x,box.top+box.height*y);
    row.scrollIntoView({block:"center"});
    const head=row.querySelector(".review-card-head").getBoundingClientRect();
    for(const [x,y] of [[.02,.1],[.5,.5],[.98,.9]]) check(hit(head,x,y)===wordButton(12),"head is one target "+x);
    for(const q of [".review-sense-confirm",".review-sense-btn","summary"]) for(const y of [.05,.5,.95]) {
      const part=row.querySelector(q); check(part.contains(hit(part.getBoundingClientRect(),.5,y)),q+" is covered at "+y);
    }
    check(head.height>=44,"head height "+head.height);
  }
  // A drag that starts on the word changes the tab only.
  {
    const from=wordButton(12), send=(type,list,x)=>{ const e=new win.Event(type,{bubbles:true,cancelable:true});
      Object.defineProperty(e,list,{value:[{clientX:x,clientY:300}]}); from.dispatchEvent(e); return e.defaultPrevented; };
    send("touchstart","touches",300);
    check(send("touchmove","touches",90),"a sideways drag does not become a tap");
    send("touchend","changedTouches",90);
    await wait(()=>!$("#settings-screen").hidden && $("#review-screen").hidden,"drag from a word");
    await new Promise(r=>setTimeout(r,150));
    check($("#study-screen").hidden,"drag opened the cards");
  }
  // Changed elsewhere since it was drawn: the old row explains instead of opening.
  await enter("before an outdated word");
  {
    const old=wordButton(25);
    await sense.confirm(rowOf(25).querySelector(".review-sense-confirm").dataset.senseId,true);
    old.click(); await wait(()=>!old.isConnected,"outdated word replaced"); await idle("outdated word");
    await new Promise(r=>setTimeout(r,80));
    check($("#study-screen").hidden && !$("#review-quiz-error").hidden,"outdated word opened");
  }
  away();

  // An unfinished review ended elsewhere: the old resume button must not start.
  await enter("before session");
  await sense.start(bank,{mode:"smart",limit:2});
  $("#start-review-quiz").click();
  await wait(()=>!$("#review-resume").hidden,"other tab's session shown");
  await idle("session checked"); await new Promise(r=>setTimeout(r,60));
  check($("#quiz-screen").hidden,"no second session");
  await sense.abandon();
  $("#review-resume").click();
  await wait(()=>$("#review-resume-wrap").hidden,"ended session removed");
  await idle("ended session checked"); await new Promise(r=>setTimeout(r,60));
  check($("#quiz-screen").hidden,"ended session did not resume");

  // Regression (3): staying on Home while another tab fires burst/whitespace storage events + adds 101st mistake
  // -> home unit rows are NOT rebuilt, focus stays on the unit row (never drops to BODY), and mid-drag preview shows 101
  $("#units-tab").click();
  await wait(() => !$("#home").hidden, "on home before 101st cross-tab miss");
  const focusedUnitRow = $(".unit-row");
  focusedUnitRow.focus({preventScroll: true});
  check(frame.contentDocument.activeElement === focusedUnitRow, "unit row focused before cross-tab burst");
  const prevMistakeCount = Number($(".unit-mistake-tag")?.textContent.match(/\d+/)?.[0] ?? 0);
  // Burst of whitespace-only storage events must be ignored without rebuilding DOM or dropping focus
  const rawStudy = localStorage[studyKey];
  for (let k = 0; k < 5; k++) {
    win.dispatchEvent(new win.StorageEvent("storage", {key: studyKey, oldValue: rawStudy, newValue: rawStudy + "  "}));
  }
  await miss(100);
  // Simulate rapid burst of cross-tab storage writes
  const updatedStudy = localStorage[studyKey];
  for (let k = 0; k < 5; k++) {
    win.dispatchEvent(new win.StorageEvent("storage", {key: studyKey, oldValue: rawStudy, newValue: updatedStudy}));
  }
  await wait(() => Number($(".unit-mistake-tag")?.textContent.match(/\d+/)?.[0] ?? 0) === prevMistakeCount + 1, "home background refresh picked up 101st cross-tab miss");
  check(focusedUnitRow.isConnected && frame.contentDocument.activeElement === focusedUnitRow, "cross-tab storage burst keeps unit row node and focus intact");
  {
    const homeEl = $("#home");
    const fire = (type, list, x) => {
      const ev = new win.Event(type, {bubbles: true, cancelable: true});
      Object.defineProperty(ev, list, {value: [{clientX: x, clientY: 200}]});
      homeEl.dispatchEvent(ev);
    };
    fire("touchstart", "touches", 300);
    fire("touchmove", "touches", 160);
    check(!$("#review-screen").hidden && $("#review-screen").classList.contains("tab-swipe-neighbor") && $("#review-tracked-count").textContent === "101", "mid-drag preview already shows 101st cross-tab mistake");
    fire("touchcancel", "touches", 160);
    check($("#review-screen").hidden && homeEl.style.transform === "", "touchcancel cleanly resets mid-drag preview");
  }
  await enter("before new day");

  // A new day is checked again before acting.
  const realNow=win.Date.now;
  let reads=0;
  const busy=new win.MutationObserver(()=>{reads++;});
  busy.observe($("#review-screen"),{attributes:true,attributeFilter:["aria-busy"]});
  win.Date.now=()=>realNow.call(win.Date)+3*86400000;
  rowOf(20).querySelector(".review-sense-btn").click();
  await wait(()=>reads>0,"new day is read again");
  busy.disconnect();
  win.Date.now=realNow;
  await wait(()=>!$("#quiz-screen").hidden || !$("#review-quiz-error").hidden,"new day settled");
  if(!$("#quiz-screen").hidden){ $("#leave-quiz").click(); await idle("left quiz"); }
  if(!$("#review-resume-wrap").hidden){ endFromMenu(); await wait(()=>$("#review-resume-wrap").hidden,"session ended"); }
  await idle("same day again");

  // Bank edits and filters. A different filter starts at the first page.
  const edited=structuredClone(bank);
  edited.words[10].english="renamed"; edited.words[10].chineseMeanings=["新義"];
  away(); localStorage[bankKey]=JSON.stringify(edited);
  await enter("edited bank");
  check($("#review-list").textContent.includes("renamed"),"edited word shown");
  $("#review-history").value="all"; $("#review-history").dispatchEvent(new win.Event("change",{bubbles:true}));
  check(rows().length===50 && $("#review-tracked-count").textContent==="110","new filter starts at page one");
  $("#review-more").click(); check(rows().length===100,"second page");
  $('#review-filter-units-list input[value="v"]').click();
  check(rows().length===5 && $("#review-more").hidden,"unit filter applies at once");
  away(); await enter("filters after return");
  check(rows().length===5 && $('#review-filter-units-list input[value="v"]').checked,"filters survive");

  // Unreadable records: the error replaces the old list, and nothing is left to tap.
  const study=localStorage[studyKey];
  away(); localStorage[studyKey]="{broken";
  $("#review-tab").click();
  await wait(()=>!$("#storage-recovery").hidden,"recovery shown");
  check(!rows().length && $("#review-content").hidden && $("#start-review-quiz").disabled && $("#review-resume-wrap").hidden,"old list removed on failure");
  localStorage[studyKey]=study;
  $("#settings-tab").click(); await enter("records readable again");
  check(rows().length===5 && !$("#review-content").hidden,"list returns");
  return "ok";
}

// Hearing a question again: offered only when it cannot give the answer away, and
// never able to move the quiz on or leave its sound behind.
async function exerciseReplay() {
  const check=(v,label)=>{if(!v)throw Error("replay: "+label)};
  const frame=document.createElement("iframe");
  frame.width=320; frame.height=667;
  document.body.append(frame);
  const $=q=>frame.contentDocument.querySelector(q), $$=q=>[...frame.contentDocument.querySelectorAll(q)];
  const pause=ms=>new Promise(r=>setTimeout(r,ms));
  const wait=async (fn,label)=>{
    for(let i=0;i<250;i++){ if(await fn())return; await pause(20); }
    throw Error("replay: "+label+" "+$("#answer-error")?.textContent);
  };
  const words=["apple","cat","desk","box","pen","lamp"].map((english,i)=>({id:"w"+i,unitId:"u",english,partOfSpeech:"n.",
    chineseMeanings:["義"+i],source:{material:"sample",page:null},verificationStatus:"unverified"}));
  localStorage["gsat-vocabulary:bank:v1"]=JSON.stringify({schemaVersion:1,units:[{id:"u",name:"Unit",textbook:"B"}],words,
    quizSettings:{wordSettings:{},excludedPairs:[]}});
  localStorage["gsat:auto"]="true";
  await new Promise(resolve=>{frame.onload=resolve;frame.src="/";});
  await wait(()=>$(".unit-row"),"startup");
  const win=frame.contentWindow;
  win.confirm=()=>true;
  // Plays until told to end, like a real engine that is still talking.
  const said=[];
  let current=null;
  const voice={getVoices:()=>[],speaking:false,pending:false,paused:false,
    speak(u){ check(!current,"two words at once"); current=u; said.push(u.text); this.speaking=true; u.onstart?.(); },
    cancel(){ const u=current; current=null; this.speaking=false; u?.onerror?.({error:"canceled"}); }};
  const finish=()=>{ const u=current; current=null; voice.speaking=false; u?.onend?.(); };
  Object.defineProperty(win,"speechSynthesis",{configurable:true,value:voice});
  const replay=$("#replay-question"), next=$("#next-question");
  const count=()=>Number($("#question-count").textContent.split(" /")[0]);
  const english=()=>words.find(w=>w.chineseMeanings[0]===$("#question-meaning").textContent || w.english===$("#question-meaning").textContent).english;
  const option=right=>{
    const word=words.find(w=>w.english===english());
    return $$(".quiz-option").find(b=>{ const t=b.querySelector(".quiz-option-text").textContent;
      return right===(t.includes(word.english)||t.includes(word.chineseMeanings[0])); });
  };
  const start=async dir=>{
    if($("#unit-detail").hidden) $(".unit-row").click();
    await wait(()=>!$("#unit-detail").hidden,"unit "+dir);
    const radio=$('input[name="unit-direction"][value="'+dir+'"]');
    radio.checked=true; radio.dispatchEvent(new win.Event("change",{bubbles:true}));
    $("#start-quiz").click();
    await wait(()=>!$("#quiz-screen").hidden,"start "+dir);
  };
  const leave=async()=>{ $("#leave-quiz").click(); await wait(()=>$("#quiz-screen").hidden,"left"); check(!current,"sound after leaving"); };
  const wrongShown=async label=>{
    await wait(()=>!next.hidden,label);
    check(!replay.hidden && !replay.disabled,label+" offers replay");
  };

  const visible=shown=>{
    const doc=frame.contentDocument;
    for(const [k,v] of [["hidden",!shown],["visibilityState",shown?"visible":"hidden"]])
      Object.defineProperty(doc,k,{configurable:true,get:()=>v});
    doc.dispatchEvent(new win.Event("visibilitychange"));
  };

  // Chinese to English: hidden until the answer is on screen.
  await start("zh");
  check(replay.hidden && !said.length,"zh-en must not give the answer away");
  replay.click();
  check(!said.length,"a hidden button stays silent");
  let word=english();
  const before=$$(".quiz-option").map(b=>b.getBoundingClientRect().top);
  option(false).click();
  check(said.join()===word && replay.hidden,"answer speech starts in the tap, no replay while saving");
  await wrongShown("zh-en wrong");
  check($$(".quiz-option").every((b,i)=>Math.abs(b.getBoundingClientRect().top-before[i])<=1),"options moved");
  const a=replay.getBoundingClientRect(), b=next.getBoundingClientRect();
  check(a.height>=44 && a.width>=100 && a.top===b.top && a.right<b.left && b.right<=320 && b.bottom<=win.innerHeight,"button layout "+JSON.stringify([a,b,win.innerHeight]));
  for(const n of [2,3,4]){ replay.click(); check(said.length===n && said.at(-1)===word,"replay starts inside each tap "+n); }
  finish(); await pause(500);
  check(count()===1 && !next.hidden,"finished replay stays on the question");
  replay.click(); check(said.length===5,"replay after it ended");
  // Next while a replay is talking: silent, one step, and its late events do nothing.
  const late=current;
  next.click();
  check(count()===2 && !current && !voice.speaking && replay.hidden,"next stops the replay");
  late.onend?.(); await pause(600);
  check(count()===2 && said.length===5,"late end moved on or spoke");
  // Correct: no replay, and the next question follows the speech as before.
  option(true).click();
  await wait(()=>$(".quiz-option.is-correct"),"correct shown");
  check(replay.hidden && next.hidden && count()===2,"correct offers no replay");
  // Speech after a correct answer decides when to go on, also in the background.
  visible(false); await pause(150);
  check(current && count()===2,"background cut the answer speech");
  visible(true);
  const end=performance.now(); finish();
  await wait(()=>count()===3,"correct goes on");
  const elapsed=Math.round(performance.now()-end);
  check(elapsed<150,"correct waited "+elapsed);
  // Not sure: same as wrong. Works with automatic speech off, too.
  $("#auto-speech").click();
  const quiet=said.length; word=english();
  $("#unsure-answer").click(); await wrongShown("unsure");
  check(said.length===quiet,"automatic speech is off");
  replay.click(); check(said.length===quiet+1 && said.at(-1)===word,"replay ignores the automatic setting");
  // Keyboard: the focused button keeps its own keys, 下一題 keeps the shortcut.
  replay.focus();
  const key=(target,name)=>{ const e=new win.KeyboardEvent("keydown",{key:name,bubbles:true,cancelable:true}); target.dispatchEvent(e); return e.defaultPrevented; };
  check(!key(replay,"Enter") && !key(replay," ") && count()===3,"keys on replay moved on");
  check(key(next,"Enter") && count()===4 && !current,"Enter goes on once");
  $("#auto-speech").click();
  await leave();

  // English to Chinese: the word is already read out, so it can be heard again at once.
  await start("en");
  word=english();
  check(!replay.hidden && said.at(-1)===word,"en-zh offers replay before answering");
  let n=said.length;
  replay.click(); replay.click();
  check(said.length===n+2 && said.at(-1)===word,"en-zh replays");
  // The background stops a replay at once, and coming back does not restart it.
  visible(false);
  check(!current && !voice.speaking,"replay kept talking in the background");
  await pause(300); visible(true); await pause(300);
  check(!current && said.length===n+2 && count()===1 && !$("#speech-status").textContent,"replay came back by itself");
  replay.click();
  check(current && said.length===n+3,"replay works after coming back");
  n++;
  option(true).click();
  check(replay.disabled,"en-zh replay closed by the answer");
  await wait(()=>$(".quiz-option.is-correct"),"en-zh correct");
  const saved=performance.now();
  await wait(()=>count()===2,"en-zh goes on while the replay talks");
  const reverse=Math.round(performance.now()-saved);
  check(reverse<550 && said.at(-1)===english() && said.length===n+3 && !replay.disabled,"en-zh advance "+reverse);
  await pause(600); check(count()===2,"en-zh skipped a question");
  word=english(); n=said.length;
  option(false).click(); await wrongShown("en-zh wrong");
  replay.click(); check(said.length===n+1 && said.at(-1)===word,"en-zh wrong replays");
  visible(false); check(!current,"replay after a wrong answer kept talking"); visible(true);
  check(count()===2 && !next.hidden,"background moved on");
  replay.click(); await leave();
  await pause(600); check(!current && $("#quiz-screen").hidden,"replay outlived the quiz");

  // Spelling hides the word until it is answered.
  await start("spelling");
  n=said.length; word=english();
  check(replay.hidden,"spelling must not give the answer away");
  $("#quiz-options input").value="nope"; $("#quiz-options button").click();
  await wrongShown("spelling wrong");
  replay.click(); check(said.length===n+2 && said.at(-1)===word,"spelling replays");
  next.click(); check(replay.hidden && !current,"spelling next");
  await leave();

  // Smart quizzes and reviews mix types. The rule follows each question.
  const {createLearningData}=await import("/learning-data.js");
  const {senseReviewEngine}=await import("/review.js");
  const sense=senseReviewEngine(createLearningData(localStorage,navigator.locks),null);
  const spoken=()=>/英選中|語境|例句|填中文/.test($("#quiz-mode").textContent);
  const seen=new Set();
  const walk=async (label,steps)=>{
    for(let i=0;i<steps && !$("#quiz-screen").hidden;i++){
      const at=count(), open=spoken();
      seen.add(label+":"+open);
      check(replay.hidden===!open,label+" before answering "+$("#quiz-mode").textContent);
      if($("#quiz-options input")){ $("#quiz-options input").value="nope"; $("#quiz-options button").click(); }
      else $("#unsure-answer").click();
      await wrongShown(label+" answered");
      const k=said.length; replay.click();
      check(said.length===k+1 && words.some(w=>w.english===said.at(-1)),label+" replays");
      next.click();
      check($("#quiz-screen").hidden || count()===at+1,label+" one step");
    }
  };
  await start("adaptive"); await walk("smart",4); if(!$("#quiz-screen").hidden) await leave(); else check(!current,"sound on the result page");
  $("#settings-tab").click(); $("#units-tab").click();
  await wait(()=>!$("#home").hidden && !$("#home-review-action").hidden && !$("#home-review-action").disabled,"daily ready");
  $("#home-review-action").click(); await wait(()=>!$("#quiz-screen").hidden,"daily review");
  const session=await sense.activeSession();
  check(session?.mode==="daily","daily session");
  // Daily asks Chinese to English first, with retests in between.
  for(let i=0;i<60 && !seen.has("daily:true");i++) await walk("daily",1);
  $("#end-review-quiz").click(); $("#end-confirm-stop").click(); await wait(()=>$("#quiz-screen").hidden,"daily ended");
  await wait(async()=>!(await sense.activeSession()),"daily closed");
  $("#review-tab").click();
  await wait(()=>!$("#review-screen").hidden && !$("#review-screen").hasAttribute("aria-busy") && !$("#start-review-quiz").disabled,"review ready");
  $("#start-review-quiz").click(); await wait(()=>!$("#quiz-screen").hidden,"mistake review");
  await walk("mistakes",2);
  check(["daily:true","daily:false"].every(k=>seen.has(k)),"both kinds covered "+[...seen]);
  return elapsed+","+reverse;
}

// The review page and its sheets: one thing to do on the page, every setting behind
// one button, and the list and the review filtered separately.
async function exerciseReviewSheets() {
  const check=(v,label)=>{if(!v)throw Error("sheets: "+label)};
  const frame=document.createElement("iframe");
  frame.width=390; frame.height=844; frame.style.border="0";
  document.body.append(frame);
  const $=q=>frame.contentDocument.querySelector(q), $$=q=>[...frame.contentDocument.querySelectorAll(q)];
  const pause=ms=>new Promise(r=>setTimeout(r,ms));
  const wait=async (fn,label)=>{
    for(let i=0;i<300;i++){ if(await fn())return; await pause(20); }
    throw Error("sheets: "+label+" "+$("#review-quiz-error")?.textContent);
  };
  const letters=i=>String.fromCharCode(97+Math.floor(i/26),97+i%26);
  const units=[{id:"u",name:"Unit",textbook:"B"},{id:"v",name:"Other",textbook:"C"}];
  const bank={schemaVersion:1,units,words:Array.from({length:90},(_,i)=>({id:"w"+i,unitId:i<80?"u":"v",english:"word"+letters(i),
    partOfSpeech:"n.",chineseMeanings:["義"+i],source:{material:"sample",page:null},verificationStatus:"unverified"})),
    quizSettings:{wordSettings:{},excludedPairs:[]}};
  localStorage["gsat-vocabulary:bank:v1"]=JSON.stringify(bank);
  localStorage["gsat:auto"]="false";
  const {createLearningData}=await import("/learning-data.js");
  const {reviewEngine,senseReviewEngine}=await import("/review.js");
  const data=createLearningData(localStorage,navigator.locks);
  const engine=reviewEngine(data,null), sense=senseReviewEngine(data,null);
  const begin=Date.now()-3600000;
  const seed=[...Array.from({length:60},(_,i)=>i),80,81,82,83,84,0,0];
  for(const [n,i] of seed.entries()) {
    const options=[i,(i+1)%90,(i+5)%90,(i+9)%90].map((k,at)=>({wordId:"w"+k,text:bank.words[k].english,isCorrect:!at}));
    await engine.quiz({id:"s"+n,wordId:"w"+i,unitId:bank.words[i].unitId,skill:"zh-en",meaning:"義"+i,partOfSpeech:"n.",
      english:bank.words[i].english,attempt:0,options},1,{sessionId:"s",mode:"基礎",now:begin+n*1000,upload:false},
      {id:"q"+n,unitId:bank.words[i].unitId,totalQuestions:0,correctCount:0});
  }
  await new Promise(resolve=>{frame.onload=resolve;frame.src="/";});
  const win=frame.contentWindow, doc=frame.contentDocument;
  await wait(()=>$(".unit-row") && !$("#home-review-action").hidden,"startup");
  const idle=label=>wait(()=>!$("#review-screen").hidden && !$("#review-screen").hasAttribute("aria-busy"),label);
  const change=(q,value,type="change")=>{ $(q).value=value; $(q).dispatchEvent(new win.Event(type,{bubbles:true})); };
  const shown=q=>$(q).getClientRects().length>0;
  const rows=()=>$("#review-list").children.length;
  const metric=key=>$('.review-metric-btn[data-category="'+key+'"]');
  const mode=key=>$('.review-mode-btn[data-mode="'+key+'"]');
  const sheets=["settings","filter","actions"].map(k=>"#review-"+k+"-sheet");
  const open=k=>$("#review-"+k+"-sheet").open;
  const swipe=(target,from,to)=>{
    const send=(type,list,x)=>{ const e=new win.Event(type,{bubbles:true,cancelable:true});
      Object.defineProperty(e,list,{value:[{clientX:x,clientY:300}]}); target.dispatchEvent(e); };
    send("touchstart","touches",from); send("touchmove","touches",(from+to)/2); send("touchend","changedTouches",to);
  };
  $("#review-tab").click(); await idle("first visit");

  // The page itself: one main action, no settings, and the list on the first screen.
  check(shown("#start-review-quiz") && !shown("#review-resume") && !shown("#review-more-actions"),"start is the only main action");
  check(sheets.every(q=>!shown(q)) && !$$("#review-content [role=radiogroup], #review-content fieldset").length,"settings stay off the page");
  check($$("#review-content .btn-primary").filter(b=>b.getClientRects().length).length===1,"one primary button");
  check(rows()===50 && $("#review-tracked-count").textContent==="65","mistakes by default");

  // Sheets: focus goes in and returns, the page behind neither scrolls nor swipes.
  const openers={settings:"#review-settings-open",filter:"#review-filter-open"};
  for(const [name,opener] of Object.entries(openers)) for(const how of ["button","backdrop"]) {
    const sheet=$("#review-"+name+"-sheet"), label=name+" by "+how;
    $(opener).click();
    check(open(name) && sheet.contains(doc.activeElement) && doc.activeElement.tagName==="H2",label+" takes the focus");
    check(win.getComputedStyle(doc.activeElement).outlineStyle==="none",label+" title has no outline");
    check(win.getComputedStyle(doc.documentElement).overflowY==="hidden",label+" stops the page");
    swipe(sheet,300,100); swipe($("#review-screen"),300,100);
    check(!$("#review-screen").hidden && $("#settings-screen").hidden && open(name),label+" is not a tab swipe");
    if(how==="button") sheet.querySelector("[data-close-sheet]").click();
    else sheet.dispatchEvent(new win.MouseEvent("click",{bubbles:true}));
    check(!open(name) && doc.activeElement===$(opener),label+" returns the focus "+doc.activeElement.id);
    await wait(()=>win.getComputedStyle(doc.documentElement).overflowY!=="hidden",label+" releases the page");
    await wait(()=>!shown("#review-"+name+"-sheet"),label+" goes away");
  }

  // On the way out only a lifeless copy moves: it starts where the sheet was, and the page works at once.
  // The confirmation behind "..." shares this path (closeSheet) with every other sheet.
  const leaving=()=>$$(".sheet-leaving");
  for(const how of ["button","backdrop","escape"]) {
    await wait(()=>!leaving().length,"no copy before "+how);
    $("#review-filter-open").click();
    const sheet=$("#review-filter-sheet");
    await pause(320); await Promise.all(sheet.getAnimations().map(a=>a.finished));
    const top=sheet.getBoundingClientRect().top, ids=$$("[id]").length;
    if(how==="button") { const b=sheet.querySelector("[data-close-sheet]"); b.click(); b.click(); }
    else if(how==="backdrop") sheet.dispatchEvent(new win.MouseEvent("click",{bubbles:true}));
    else check(!sheet.dispatchEvent(new win.Event("cancel",{cancelable:true})),"escape is handled");
    check(!open("filter") && !shown("#review-filter-sheet") && leaving().length===1,"one copy leaves by "+how+" "+leaving().length);
    const [box]=leaving(), copy=box.querySelector(".bottom-sheet"), moves=box.getAnimations({subtree:true});
    check(box.inert && win.getComputedStyle(box).pointerEvents==="none" && $$("[id]").length===ids,"the copy is lifeless "+how);
    check(moves.length===2,"sheet and shade move "+moves.length);
    for(const a of moves) { a.pause(); a.currentTime=0; }
    check(Math.abs(copy.getBoundingClientRect().top-top)<1 && win.getComputedStyle(box.firstChild).opacity==="1","starts where it was "+how);
    for(const a of moves) a.currentTime=130;
    const middle=copy.getBoundingClientRect().top, shade=Number(win.getComputedStyle(box.firstChild).opacity);
    check(middle>top && shade>0 && shade<1,"on its way down "+middle+" "+shade);
    $("#review-settings-open").click(); check(open("settings"),"the next sheet opens meanwhile "+how);
    $("#review-settings-sheet").close();
    for(const a of moves) a.play();
    await wait(()=>!leaving().length,"the copy is removed "+how);
  }
  // After a tap the focus returns without a ring; a key shows it again, also on the way back.
  const ring=q=>win.getComputedStyle($(q)).outlineStyle!=="none";
  const finger=q=>$(q).dispatchEvent(new win.PointerEvent("pointerdown",{bubbles:true,pointerType:"touch"}));
  const key=()=>doc.activeElement.dispatchEvent(new win.KeyboardEvent("keydown",{key:"Tab",bubbles:true}));
  for(const [name,opener] of Object.entries(openers)) for(const tap of [true,false]) {
    const close="#review-"+name+"-sheet [data-close-sheet]";
    tap?finger(opener):key(); $(opener).click(); tap?finger(close):key(); $(close).click();
    check(doc.activeElement===$(opener) && $(opener).matches(":focus-visible") && ring(opener)===!tap,name+" ring after "+(tap?"a tap":"a key"));
    key(); check(ring(opener),name+" a key shows the ring");
  }
  await wait(()=>!leaving().length,"copies are gone");
  const matchMedia=win.matchMedia;
  win.matchMedia=q=>q.includes("reduced-motion")?{matches:true}:matchMedia.call(win,q);
  $("#review-filter-open").click(); $("#review-filter-sheet [data-close-sheet]").click();
  check(!open("filter") && !leaving().length,"less motion: closes at once");
  win.matchMedia=matchMedia;

  // Settings change with the mode, and change nothing in the list.
  let removed=0;
  const watch=new win.MutationObserver(list=>{for(const m of list) removed+=m.removedNodes.length+m.addedNodes.length;});
  watch.observe($("#review-list"),{childList:true,subtree:true});
  $("#review-more").click(); const expanded=rows(); await pause(0); removed=0;
  const kept=[...$("#review-list").children];
  $("#review-settings-open").click();
  check(mode("smart").getAttribute("aria-checked")==="true" && shown("#review-skill") && shown("#review-direction-wrap") && shown("#review-limit"),"smart fields");
  check(win.getComputedStyle(mode("smart").querySelector(".review-check")).visibility==="visible" &&
    win.getComputedStyle(mode("weak").querySelector(".review-check")).visibility==="hidden","choice is marked by more than colour");
  mode("study").click();
  check(shown("#review-skill") && !shown("#review-direction-wrap") && shown("#review-limit") && $("#review-sheet-start").textContent.includes("學習"),"study fields");
  mode("weak").click();
  check(shown("#review-skill") && $("#review-action-title").textContent==="弱點特訓","weak fields");
  change("#review-skill","spelling"); check(!shown("#review-direction-wrap"),"spelling has no direction");
  mode("weak").focus();
  mode("weak").dispatchEvent(new win.KeyboardEvent("keydown",{key:"ArrowDown",bubbles:true,cancelable:true}));
  check(doc.activeElement===mode("study") && mode("study").getAttribute("aria-checked")==="true" && mode("weak").tabIndex===-1,"arrow keys choose a mode");
  mode("custom").click();
  check($("#review-options").open && shown("#review-level"),"custom opens the conditions");
  change("#review-skill","auto");
  $("#review-units-picker").open=true;
  $('#review-units-list input[value="v"]').click();
  // Out of range: both ways to start are closed, and the open sheet says why.
  for(const bad of ["0","1.5","","201"]) {
    change("#review-limit",bad,"input");
    check($("#review-sheet-start").disabled && $("#start-review-quiz").disabled && $("#review-sheet-count").textContent.includes("1–200"),"limit "+bad);
  }
  for(const good of ["1","200"]) {
    change("#review-limit",good,"input");
    check(!$("#review-sheet-start").disabled && !$("#start-review-quiz").disabled && $("#review-quiz-error").hidden,"limit "+good);
  }
  change("#review-limit","3","input");
  check($("#review-sheet-count").textContent.startsWith("3 ") && !$("#review-sheet-start").disabled,"count follows the settings "+$("#review-sheet-count").textContent);
  change("#review-book","B");
  check($("#review-sheet-start").disabled && $("#review-sheet-count").textContent.includes("沒有符合"),"an empty choice cannot start");
  change("#review-book","");
  change("#review-errors","99","input"); check($("#review-sheet-start").disabled,"error count applies"); change("#review-errors","0","input");
  await pause(0);
  check(!removed && rows()===expanded && kept.every((n,i)=>n===$("#review-list").children[i]),"settings rebuilt the list");
  check($("#review-history").value==="mistakes" && $("#review-filter-open").textContent==="篩選","settings reached the list filter");
  $("#review-settings-sheet [data-close-sheet]").click();
  const hint=$("#review-settings-hint").textContent, count=$("#review-quiz-count").textContent;
  check(hint.includes("Other") && hint.includes("3 題") && $("#review-action-title").textContent==="自訂複習","summary on the card "+hint);

  // The list filter leaves the review alone, and does not move the page.
  const top=()=>Math.round($("#review-list").getBoundingClientRect().top+win.scrollY);
  win.scrollTo(0,0);
  const place=top();
  metric("mastered").click();
  check(!rows() && !$("#review-empty").hidden && metric("strengthen").getBoundingClientRect().height===metric("mastered").getBoundingClientRect().height,"empty category");
  metric("strengthen").click(); check(rows()===50 && top()===place,"category moved the page");
  metric("strengthen").click(); check(top()===place,"clearing moved the page");
  for(const [view,total] of [["all","90"],["untested","25"],["mistakes","65"]]) {
    change("#review-history",view);
    check($("#review-tracked-count").textContent===total && top()===place,"range "+view+" "+$("#review-tracked-count").textContent);
    check($$("#review-filter-sheet [data-mistakes-only]").every(n=>n.hidden===(view!=="mistakes")),"filters that fit "+view);
  }
  $("#review-filter-open").click();
  change("#review-filter-errors","3","input"); check(rows()===1,"list by error count");
  change("#review-filter-book","C"); check(!rows() && $("#review-filter-count").textContent.includes("0"),"list by textbook");
  $("#review-filter-reset").click(); check(rows()===50 && $("#review-filter-errors").value==="0","reset");
  $("#review-filter-units-picker").open=true;
  $('#review-filter-units-list input[value="v"]').click();
  check(rows()===5 && $("#review-filter-open").textContent==="篩選 · 1","list by unit");
  $("#review-filter-sheet [data-close-sheet]").click();
  check($("#review-settings-hint").textContent===hint && $("#review-quiz-count").textContent===count,"list filter reached the review");
  // Both survive leaving, and leaving closes a sheet.
  $("#review-settings-open").click(); $("#settings-tab").click();
  check(!open("settings") && !$("#settings-screen").hidden,"leaving closes the sheet");
  check(win.getComputedStyle(doc.documentElement).overflowY!=="hidden","the page scrolls after leaving");
  $("#review-tab").click(); await idle("back");
  check(rows()===5 && $("#review-settings-hint").textContent===hint && $('#review-units-list input[value="v"]').checked,"choices survive leaving");

  // Start from the sheet, leave half way, go on, and end it from the menu.
  $("#review-settings-open").click(); $("#review-sheet-start").click();
  await wait(()=>!$("#quiz-screen").hidden,"start from the sheet");
  check(!open("settings") && win.getComputedStyle(doc.documentElement).overflowY!=="hidden","sheet closed by starting");
  const saved=await sense.activeSession();
  check(saved.questions.length===3 && saved.questions.every(q=>Number(q.wordId.slice(1))>=80),"the chosen review started");
  $("#leave-quiz").click(); await wait(()=>shown("#review-resume"),"unfinished"); await idle("unfinished");
  check(!shown("#start-review-quiz") && $("#review-resume-meta").textContent==="第 1 / 3 題" && $("#review-action-title").textContent==="自訂複習","only continue is offered");
  // Other settings neither rename nor touch it. Flash cards stay available.
  $("#review-settings-open").click(); mode("weak").click();
  check($("#review-sheet-start").disabled && $("#review-sheet-count").textContent.includes("未完成") && $("#review-action-title").textContent==="自訂複習","a second review is refused");
  mode("study").click(); check(!$("#review-sheet-start").disabled,"study during a review");
  change("#review-limit","201","input");
  check($("#review-sheet-start").disabled && $("#review-sheet-count").textContent.includes("1–200"),"study limit during a review");
  change("#review-limit","3","input");
  $("#review-sheet-start").click(); await wait(()=>!$("#study-screen").hidden,"study opened");
  $("#study-close").click(); await idle("back from study"); await wait(()=>shown("#review-resume"),"still unfinished");
  check((await sense.activeSession())?.id===saved.id,"study touched the unfinished review");
  $("#review-resume").click(); await wait(()=>!$("#quiz-screen").hidden,"one tap goes on");
  check((await sense.activeSession()).id===saved.id,"same review");
  $("#leave-quiz").click(); await wait(()=>shown("#review-resume"),"paused again"); await idle("paused again");
  $("#review-more-actions").click();
  check(open("actions") && shown("#review-abandon"),"the menu asks first");
  finger("#review-actions-sheet [data-close-sheet]"); $("#review-actions-sheet [data-close-sheet]").click();
  check(doc.activeElement===$("#review-more-actions") && !ring("#review-more-actions"),"no ring on the menu button after a tap"); await pause(100);
  check((await sense.activeSession())?.id===saved.id && shown("#review-resume"),"cancel keeps the review");
  $("#review-more-actions").click(); $("#review-abandon").click();
  await wait(()=>shown("#start-review-quiz"),"ended"); await idle("ended");
  check(!(await sense.activeSession()) && !open("actions") && doc.activeElement!==doc.body,"ended from the menu");
  // A sheet that closes while its tap is being checked: nothing opens.
  $("#review-settings-open").click(); $("#review-sheet-start").click(); $("#review-settings-sheet").close();
  await pause(300);
  check($("#quiz-screen").hidden && $("#study-screen").hidden && !(await sense.activeSession()),"closed sheet still started");

  // Closed and opened again before the check is done: that is a new opening, not the tapped one.
  $("#review-settings-open").click(); $("#review-sheet-start").click(); $("#review-settings-sheet").close(); $("#review-settings-open").click();
  await pause(400);
  check($("#quiz-screen").hidden && open("settings") && !(await sense.activeSession()),"a reopened sheet started by itself");
  $("#review-settings-sheet [data-close-sheet]").click();
  // Another tab replaces the review while the confirmation is open. Only the asked one may end:
  // whether this page notices by itself, on the tap, or is told by the engine.
  for(const how of ["refresh","tap","late"]) {
    const a=await sense.start(bank,{mode:"smart",limit:2});
    $("#settings-tab").click(); $("#review-tab").click(); await wait(()=>shown("#review-resume"),how+" A"); await idle(how+" A");
    $("#review-more-actions").click(); check(open("actions"),how+" asks");
    let b;
    const swap=async()=>{ await sense.abandon(a.id); b=await sense.start(bank,{mode:"smart",limit:3}); };
    if(how==="refresh") {
      await swap(); await pause(2100); win.dispatchEvent(new win.Event("focus"));
      await wait(()=>!open("actions"),"refresh closes the old question");
      check(shown("#review-quiz-error") && $("#review-resume-meta").textContent==="第 1 / 3 題","refresh explains");
      $("#review-abandon").click(); await idle(how+" stray tap"); // nothing left to confirm
    } else if(how==="tap") {
      await swap(); $("#review-abandon").click();
      await wait(()=>!open("actions") && shown("#review-quiz-error"),"tap closes the old question");
    } else {
      // Past the page's own check, the swap is already waiting for the lock.
      $("#review-abandon").addEventListener("click",()=>{ b=swap(); },{once:true,capture:true});
      $("#review-abandon").click();
      await wait(()=>b,"late swap"); await b;
      await wait(()=>!open("actions") && !$("#review-more-actions").disabled,"late settled");
    }
    await pause(200); await idle(how+" settled");
    const left=await sense.activeSession();
    check(left && left.id===b.id && left.questions.length===3,how+" ended the other review");
    await wait(()=>shown("#review-resume") && $("#review-resume-meta").textContent==="第 1 / 3 題",how+" shows the other review");
    // Asked again, now about this one, it does end.
    $("#review-more-actions").click(); $("#review-abandon").click();
    await wait(()=>shown("#start-review-quiz"),how+" ended on purpose"); await idle(how+" ended");
    check(!(await sense.activeSession()),how+" is still there");
  }

  // From a unit's mistake badge, both sides show that unit.
  metric("mastered").click();
  $("#units-tab").click(); await wait(()=>!$("#home").hidden,"home");
  $(".unit-row").click(); await wait(()=>!$("#unit-detail").hidden && !$("#detail-mistake-badge").hidden,"badge");
  $("#detail-mistake-badge").click(); await idle("badge entry");
  check($("#review-action-title").textContent==="錯題智慧複習" && $("#review-settings-hint").textContent.includes("Unit") &&
    $("#review-tracked-count").textContent==="60" && metric("mastered").getAttribute("aria-pressed")==="false" && rows()===50,"badge scope");

  // Sizes. Nothing is cut off sideways, targets are large, sheets end inside the screen.
  const layout=[];
  for(const [w,h] of [[320,568],[375,667],[390,844],[430,932],[844,390],[820,1180]]) {
    const label=w+"x"+h;
    frame.width=w; frame.height=h; await wait(()=>win.innerWidth===w,label); win.scrollTo(0,0); await pause(50);
    check(doc.documentElement.scrollWidth<=w,label+" scrolls sideways "+doc.documentElement.scrollWidth);
    const first=$("#review-list li").getBoundingClientRect().top;
    if(h>=667) check(first+60<h-56,label+" first word is below the first screen "+first);
    layout.push(label+":"+Math.round(first));
    for(const b of $$("#review-content :is(button, select, summary)").filter(b=>b.getClientRects().length && !b.closest("#review-list, #review-confusions-list"))) {
      const box=b.getBoundingClientRect();
      check(box.height>=43.5 && box.width>=43.5 && box.left>=0 && box.right<=w,label+" target "+(b.id||b.className)+" "+box.width+"x"+box.height);
    }
    for(const [name,opener] of Object.entries(openers)) {
      $(opener).click(); await pause(320);
      // A busy machine can still be sliding the sheet in.
      await Promise.all($("#review-"+name+"-sheet").getAnimations().map(a=>a.finished));
      for(const d of $$("#review-"+name+"-sheet details")) d.open=true;
      const box=$("#review-"+name+"-sheet").getBoundingClientRect(), body=$("#review-"+name+"-sheet .bottom-sheet-body");
      const last=$("#review-"+name+"-sheet "+(name==="settings"?"#review-sheet-start":"[data-close-sheet]")).getBoundingClientRect();
      check(box.left>=0 && box.right<=w && box.top>=0 && box.bottom<=h+0.5 && last.bottom<=h && last.top>=box.top,label+" "+name+" sheet "+JSON.stringify(box));
      check([...body.children].every(n=>n.scrollHeight<=n.clientHeight+1),label+" "+name+" cuts off a group");
      check(body.scrollWidth<=body.clientWidth && body.clientHeight>=100,label+" "+name+" body "+body.clientHeight);
      $("#review-"+name+"-sheet [data-close-sheet]").click(); await pause(20);
    }
  }
  return layout.join(" ");
}

const app=new URL("../", import.meta.url);
// Each scenario gets its own origin, profile and browser, so they can overlap.
// Practising the words just missed, and the question asked before anything ends early.
async function exerciseResultDrill() {
  const check=(v,label)=>{if(!v)throw Error("drill: "+label)};
  const frame=document.createElement("iframe");
  frame.width=320; frame.height=568;
  document.body.append(frame);
  const $=q=>frame.contentDocument.querySelector(q), click=q=>$(q).click();
  const pause=ms=>new Promise(r=>setTimeout(r,ms));
  const wait=async (fn,label)=>{
    for(let i=0;i<250;i++){ if(await fn())return; await pause(20); }
    throw Error("drill: "+label+" "+["#answer-error","#result-guide-error"].map(q=>$(q)?.textContent).join("/"));
  };
  const word=(english,meaning,partOfSpeech="n.")=>({id:english,unitId:"u",english,partOfSpeech,
    chineseMeanings:[meaning],source:{material:"sample",page:null},verificationStatus:"unverified"});
  // Ten plain words, a phrase, and two cells that hold several senses but are asked as a whole.
  const plain=["apple","cat","desk","box","pen","lamp","river","bridge","garden","pencil"].map((e,i)=>word(e,"義"+i));
  const special=[word("converse with","與人交談","phr."),word("scheme","方案、配置；n. 陰謀；v. 密謀"),word("entry","條目；進入權；參賽作品")];
  const bankKey="gsat-vocabulary:bank:v1", bankOf=words=>({schemaVersion:1,units:[{id:"u",name:"Unit",textbook:"B"}],words,
    quizSettings:{wordSettings:{},excludedPairs:[]}});
  localStorage["gsat:auto"]="false";
  const {createLearningData}=await import("/learning-data.js"), {reviewEngine,senseReviewEngine}=await import("/review.js");
  const {historyRows}=await import("/attempts.js");
  const data=createLearningData(localStorage,navigator.locks), engine=reviewEngine(data,null), sense=senseReviewEngine(data,null);
  const active=()=>sense.activeSession(), size=async()=>(await historyRows()).length, saved=()=>engine.loadQuiz();
  const load=async()=>{
    await new Promise(resolve=>{frame.onload=resolve;frame.src="/";});
    await wait(()=>$(".unit-row"),"startup");
  };
  const useBank=async words=>{
    localStorage[bankKey]=JSON.stringify(bankOf(words)); await load();
    await wait(async()=>(await sense.snapshot()).catalog?.bankToken===localStorage[bankKey],"catalog");
  };
  const start=async n=>{
    if($("#unit-detail").hidden) click(".unit-row");
    await wait(()=>!$("#unit-detail").hidden,"unit");
    const limit=$("#unit-limit"); limit.value="custom"; limit.dispatchEvent(new Event("change",{bubbles:true}));
    $("#unit-limit-custom").value=String(n); click("#start-quiz");
    await wait(()=>!$("#quiz-screen").hidden && $("#question-count").textContent==="1 / "+n,"quiz");
    await wait(async()=>(await saved())?.plan.questions.length===n,"quiz saved");
  };
  const miss=async()=>{ click("#unsure-answer"); await wait(()=>!$("#next-question").hidden,"missed"); };
  const missAll=async n=>{
    await start(n); for(let i=0;i<n;i++){ await miss(); click("#next-question"); }
    await wait(()=>!$("#result-screen").hidden,"result");
  };
  const end=q=>{ click(q); check($("#end-confirm-sheet").open,"ending asks first "+q); click("#end-confirm-stop"); };
  const drill="#result-drill-mistakes", sheet="#review-replace-sheet", error="#result-guide-error";
  const settled=()=>$(sheet).open || !$("#quiz-screen").hidden || !$(error).hidden;

  // Words missed for the first time while an older review is unfinished, as the owner met it.
  await useBank(plain); await missAll(2);
  await load(); await wait(async()=>(await sense.query(bankOf(plain))).items.length===2,"first mistakes known");
  const first=await sense.start(bankOf(plain),{mode:"smart",limit:2}); check(first.status==="active","older review of the first mistakes");
  await load(); await missAll(8);
  const fresh=[...new Set((await saved()).plan.questions.map(q=>q.wordId))];
  check(fresh.length===8 && !first.questions.some(q=>fresh.includes(q.wordId)),"eight words never missed before");
  click(drill); await wait(settled,"first misses"); if($(sheet).open){ click("#review-replace-stop"); await wait(()=>!$(sheet).open && settled(),"first misses replaced"); }
  check($(error).hidden,"words missed for the first time cannot be practised: "+$(error).textContent);
  check(new Set((await active()).questions.map(q=>q.wordId)).size===8 && (await active()).version===2,"all eight are practised by sense");
  end("#end-review-quiz"); await wait(async()=>$("#quiz-screen").hidden && !await active(),"first practice ended");
  for(const [name,words] of [["plain",plain],["mixed",[...plain,...special]]]) {
    await useBank(words);
    for(const older of [false,true]) {
      const label=name+(older?" over an older review":" alone"), n=words.length;
      if(older){ const s=await sense.start(bankOf(words),{mode:"smart",limit:3}); check(s.status==="active","older review"); }
      const unfinished=(await active())?.id;
      await load(); await missAll(n);
      const answers=await size();
      click(drill); await wait(settled,"practice "+label);
      check($(error).hidden,label+" cannot be practised: "+$(error).textContent);
      check($(sheet).open===older && (await active())?.id===(older?unfinished:(await active())?.id),"asks only over an older review "+label);
      if(older){ click("#review-replace-stop"); await wait(()=>!$(sheet).open && settled(),"replaced "+label); }
      const now=await active(), asked=new Set(now?.questions.map(q=>q.english));
      check(!$("#quiz-screen").hidden && now?.mode==="drill" && now.id!==unfinished,label+" did not start: "+$(error).textContent);
      check(asked.size===n,label+" leaves out "+words.map(w=>w.english).filter(e=>!asked.has(e)));
      check($("#quiz-skipped").hidden && await size()===answers,"nothing to explain or record "+label);
      await miss();
      check(await size()===answers+1 && $("#answer-error").hidden,"practice is recorded "+label);
      // Cancelling, in each way, leaves the same question and answer on screen.
      const at=()=>[$("#question-count").textContent,$("#question-meaning").textContent,$("#next-question").hidden].join("|"), before=at();
      const ways=older?[]:[()=>click("#end-confirm-cancel"),()=>$("#end-confirm-sheet").close(),()=>click("#end-confirm-sheet")];
      for(const close of ways) {
        click("#end-review-quiz");
        check($("#end-confirm-sheet").open && $("#end-confirm-title").textContent==="提前結束這次複習？" &&
          $("#end-confirm-note").textContent==="已作答的紀錄會保留，還沒作答的題目不再繼續。","what ending means");
        for(const q of ["stop","cancel"]) await wait(()=>{ const r=$("#end-confirm-"+q).getBoundingClientRect();
          return r.height>=44 && r.left>=0 && r.right<=320 && r.top>=0 && r.bottom<=568; },"button fits "+q);
        // A key must not answer or go on behind the question.
        $("#end-confirm-title").dispatchEvent(new frame.contentWindow.KeyboardEvent("keydown",{key:"Enter",bubbles:true,cancelable:true}));
        close(); await wait(()=>!$("#end-confirm-sheet").open,"closed"); await pause(30);
        check(at()===before && !$("#quiz-screen").hidden && (await active())?.id===now.id,"cancel changes nothing");
      }
      end("#end-review-quiz"); await wait(async()=>$("#quiz-screen").hidden && !await active(),"ended "+label);
      check(await size()===answers+1,"ending keeps the answers "+label);
    }
  }

  // The bank changes while the result is open: the word that is gone is named, the rest go on.
  await useBank(plain); await missAll(2);
  const missed=(await historyRows()).filter(r=>r.event?.order).sort((a,b)=>b.event.order-a.event.order).slice(0,2).map(r=>r.event.wordId);
  const without=async ids=>{ localStorage[bankKey]=JSON.stringify(bankOf(plain.filter(w=>!ids.includes(w.id))));
    await wait(async()=>(await sense.snapshot()).catalog.bankToken===localStorage[bankKey],"page follows the bank"); await pause(50); };
  await without([missed[0]]); click(drill); await wait(settled,"shorter practice");
  check(!$("#quiz-screen").hidden && !$("#quiz-skipped").hidden && $("#quiz-skipped").textContent===missed[0]+"：已不在題庫，無法出題。","left out word is named: "+$("#quiz-skipped").textContent+$(error).textContent);
  end("#end-review-quiz"); await wait(async()=>!await active() && !$("#review-screen").hidden,"shorter practice ended");
  await useBank(plain); await missAll(2);
  const both=(await historyRows()).filter(r=>r.event?.order).sort((a,b)=>b.event.order-a.event.order).slice(0,2).map(r=>r.event.wordId);
  await without(both); const kept=await sense.start(bankOf(plain.filter(w=>!both.includes(w.id))),{mode:"smart",limit:3});
  click(drill); await wait(settled,"no practice");
  check(!$(error).hidden && !$(sheet).open && both.every(id=>$(error).textContent.includes(id)) && $(error).textContent.includes("已不在題庫") &&
    (await active()).id===kept.id,"says which words and why, and ends nothing: "+$(error).textContent);
  await useBank(plain.filter(w=>!both.includes(w.id)));

  // Every other way to end early.
  await load(); await wait(()=>!$("#home-review-abandon").hidden,"home end offered");
  click("#home-review-abandon"); check($("#end-confirm-sheet").open,"home asks"); click("#end-confirm-cancel"); await pause(50);
  check((await active())?.id===kept.id && !$("#home-review-abandon").hidden,"home cancel");
  end("#home-review-abandon"); await wait(async()=>!await active(),"home ended");
  const box="#unit-detail .quiz-resume", homeBox="#home .quiz-resume", enough=async()=>{ await start(3); await miss(); };
  await enough(); click("#end-review-quiz"); check($("#end-confirm-title").textContent==="提前結束這次測驗？","a quiz is called a quiz");
  click("#end-confirm-cancel"); await wait(()=>!$("#end-confirm-sheet").open,"quiz cancel");
  check(!$("#quiz-screen").hidden && !$("#next-question").hidden && await saved(),"the quiz goes on");
  click("#leave-quiz"); await wait(()=>!$(box).hidden,"saved quiz offered"); check(!$("#end-confirm-sheet").open,"leaving only pauses");
  const id=(await saved()).plan.id;
  click(box+" .review-abandon-btn"); check($("#end-confirm-sheet").open,"unit page asks"); click("#end-confirm-cancel"); await pause(50);
  check((await saved())?.plan.id===id && !$(box).hidden,"unit page cancel");
  await load(); await wait(()=>!$(homeBox).hidden,"home offers the quiz");
  click(homeBox+" .review-abandon-btn"); check($("#end-confirm-sheet").open,"home quiz asks"); click("#end-confirm-cancel"); await pause(50);
  check((await saved())?.plan.id===id,"home quiz cancel");
  end(homeBox+" .review-abandon-btn"); await wait(async()=>!await saved(),"home quiz ended");
  // A round that cannot be continued ends when it is left.
  await enough(); await engine.abandonQuiz((await saved()).plan.id); click("#next-question"); await wait(()=>$("#question-count").textContent==="2 / 3","second");
  await miss(); check(!$("#quiz-unsaved").hidden,"cannot be continued");
  const leaves=async label=>{
    const asks=async()=>{ click("#leave-quiz"); await wait(()=>$("#end-confirm-sheet").open || $("#quiz-screen").hidden,label); check($("#end-confirm-sheet").open && $("#end-confirm-stop").textContent==="離開並結束",label+" asks"); };
    const input=()=>$("#quiz-options input")?.value, before=[$("#question-count").textContent,input()].join();
    // The page takes the next press once it has heard that the question closed, which a busy machine delays.
    await asks(); const heard=new Promise(r=>$("#end-confirm-sheet").addEventListener("close",r,{once:true}));
    click("#end-confirm-cancel"); await wait(()=>!$("#end-confirm-sheet").open,label+" stays"); await heard; await pause(30);
    check(!$("#quiz-screen").hidden && [$("#question-count").textContent,input()].join()===before,label+" keeps the question");
    await asks(); click("#end-confirm-stop"); await wait(()=>!$("#unit-detail").hidden,label+" left");
  };
  await leaves("leaving for good");
  // Ended by another tab, before this one answers again.
  await enough(); click("#next-question"); await wait(()=>$("#question-count").textContent==="2 / 3","second again");
  await engine.abandonQuiz((await saved()).plan.id); await leaves("round ended elsewhere");
  // Another round has the place, and this answer is still being saved.
  await start(3); const mine=(await saved()).plan, {UNSURE}=await import("/learning-record.js");
  const theirs={...structuredClone(mine),id:"other",questions:mine.questions.map((q,i)=>({...q,id:"other"+i}))};
  await engine.saveQuiz(theirs,mine.id);
  await engine.quiz(theirs.questions[0],UNSURE,{sessionId:"other",mode:"基礎",keep:{plan:theirs,held:false,index:0}},{id:"other",unitId:"u",totalQuestions:0,correctCount:0});
  const rowsNow=await size(); let free; const held=new Promise(r=>{free=r;}); await new Promise(r=>navigator.locks.request("gsat-vocabulary:data:v1",()=>{r();return held;}));
  click("#unsure-answer"); await pause(100); click("#leave-quiz"); await pause(50); check(!$("#quiz-screen").hidden,"waits for the answer");
  free(); await wait(()=>$("#end-confirm-sheet").open,"asks while saving"); check(await size()===rowsNow+1,"the answer is kept");
  click("#end-confirm-cancel"); await wait(()=>!$("#end-confirm-sheet").open,"saving stays"); await pause(30); await leaves("place taken elsewhere");
  await engine.abandonQuiz("other");
  // Typed, but nothing answered yet: there is no place to come back to.
  const direction=v=>{ const r=frame.contentDocument.querySelector('input[name="unit-direction"][value="'+v+'"]'); r.checked=true; r.dispatchEvent(new Event("change",{bubbles:true})); };
  direction("spelling"); await start(3); $("#quiz-options input").value="draf"; await leaves("typed first answer");
  await start(3); click("#leave-quiz"); await wait(()=>!$("#unit-detail").hidden,"nothing typed"); check(!$("#end-confirm-sheet").open,"nothing to lose, nothing asked"); direction("zh");
  // The last answer finishes the round behind the open question: nothing is left to end.
  await start(1); const [q]=(await saved()).plan.questions;
  click("#auto-speech"); frame.contentDocument.querySelectorAll(".quiz-option")[q.options.findIndex(o=>o.isCorrect)].click();
  click("#end-review-quiz"); check($("#end-confirm-sheet").open,"asks during the feedback");
  await wait(()=>!$("#result-screen").hidden,"finished anyway"); await wait(()=>!$("#end-confirm-sheet").open,"question withdrawn");
  await pause(50); check(!$("#result-screen").hidden && $("#correct-total").textContent==="1 / 1","the result stays");

  // A word removed by another tab, during the quiz and then while the page asks.
  const bankNow=()=>JSON.parse(localStorage[bankKey]).words, remove=ids=>{ localStorage[bankKey]=JSON.stringify(bankOf(bankNow().filter(w=>!ids.includes(w.id)))); };
  await useBank(plain); await load(); await wait(async()=>(await sense.query(bankOf(plain))).items.length>=3,"earlier mistakes");
  for(const late of [false,true]) {
    const label=late?"removed while asking":"removed during the quiz";
    await useBank(plain); await load(); await start(1); const word=(await saved()).plan.questions[0].wordId;
    const older=await sense.start(bankOf(plain),{mode:"smart",limit:3}); check(older.status==="active","older "+label);
    await miss(); if(!late){ remove([word]); await pause(300); }
    click("#next-question"); await wait(()=>!$("#result-screen").hidden,label);
    const count=await size(); click(drill); await wait(settled,label);
    if(late){ check($(sheet).open,"asks first "+label); remove([word]); await pause(300); click("#review-replace-stop"); await wait(()=>!$(sheet).open && settled(),label); }
    check(!$(error).hidden && !$(sheet).open && $(error).textContent.includes(word+"：已不在題庫") && (await active())?.id===older.id && await size()===count,label+": "+$(error).textContent);
    await sense.abandon(older.id);
  }
  // With a phrase in the round, a word with two meanings is still asked the one that was missed.
  const bankWord={...word("bank","銀行"),chineseMeanings:["銀行","河岸"]};
  await useBank([...plain,bankWord,word("converse with","與人交談","phr.")]);
  await start(12); const twelve=(await saved()).plan.questions;
  for(const [i,q] of twelve.entries()) {
    if(q.wordId!=="bank"){ await miss(); click("#next-question"); continue; }
    frame.contentDocument.querySelectorAll(".quiz-option")[q.options.findIndex(o=>o.isCorrect)].click();
    await wait(()=>!$("#result-screen").hidden || $("#question-count").textContent.startsWith((i+2)+" /"),"bank right");
  }
  await wait(()=>!$("#result-screen").hidden,"first of two"); await load(); await missAll(12); click(drill); await wait(settled,"both meanings");
  const banks=(await active())?.questions.filter(q=>q.wordId==="bank").map(q=>q.meaning);
  check(banks?.join()==="銀行","practice asks a meaning that was never missed: "+banks+$(error).textContent);
  end("#end-review-quiz"); await wait(async()=>!await active(),"both meanings ended");
  // Edited under the same ID on the result: not what was missed, so nothing is replaced or recorded.
  const {createBankStorage}=await import("/bank.js");
  for(const change of [{english:"replacement"},{partOfSpeech:"adj."}]) {
    const label="edited "+Object.keys(change);
    await useBank(plain); await missAll(1); const word=(await saved()).plan.questions[0].wordId;
    const older=await sense.start(bankOf(plain),{mode:"smart",limit:3}); check(older.status==="active","older "+label);
    localStorage[bankKey]=JSON.stringify(bankOf(plain.map(w=>w.id===word?{...w,...change}:w))); await pause(300);
    const count=await size(); click(drill); await wait(settled,label); if($(sheet).open){ click("#review-replace-stop"); await wait(()=>!$(sheet).open && settled(),label); }
    check(!$(error).hidden && $(error).textContent.includes("移除或改寫") && (await active())?.id===older.id && await size()===count,label+": "+$(error).textContent);
    await sense.abandon(older.id);
  }
  // A paused word-based practice goes on when one of its words is removed.
  const phrase=word("converse with","與人交談","phr.");
  await useBank([...plain,phrase]); await missAll(11); click(drill); await wait(settled,"word-based"); check((await active()).version===1,"word-based practice");
  const paused=await active(); await miss(); click("#leave-quiz"); await wait(()=>!$("#review-resume-wrap").hidden,"paused word-based");
  const out=paused.questions.at(-1).wordId; remove([out]); await load();
  await wait(()=>!$("#home-review-action").hidden && !$("#home-review-action").disabled || $("#home-review-title").textContent.includes("請先結束"),"card after removal");
  check($("#home-review-action").textContent==="繼續複習" && !$("#home-review-action").hidden,"one removed word stops the whole practice: "+$("#home-review-title").textContent);
  click("#home-review-action"); await wait(()=>!$("#quiz-screen").hidden,"goes on"); const rest=await size();
  check($("#question-count").textContent.startsWith("2 /") && !$("#quiz-skipped").hidden,"goes on at the second question");
  await miss(); check(await size()===rest+1 && !(await active()).questions.some(q=>q.wordId===out),"recorded without the removed word");
  // The place cannot be read in time: what the button says still happens, to this round only.
  const hold=async()=>{ let free; const until=new Promise(r=>{free=r;}); await new Promise(r=>navigator.locks.request("gsat-vocabulary:data:v1",()=>{r();return until;})); return free; };
  let release=await hold(); click("#leave-quiz"); await wait(()=>$("#end-confirm-sheet").open,"slow review asks"); click("#end-confirm-stop"); await pause(50); release();
  await wait(async()=>$("#quiz-screen").hidden && !await active(),"slow review ended");
  await useBank(plain); await enough(); click("#next-question"); await wait(()=>$("#question-count").textContent==="2 / 3","slow quiz");
  release=await hold(); click("#leave-quiz"); await wait(()=>$("#end-confirm-sheet").open,"slow quiz asks"); click("#end-confirm-stop"); await pause(50); release();
  await wait(async()=>!$("#unit-detail").hidden && !await saved(),"slow quiz ended"); await pause(50); check($(box).hidden,"nothing left to continue");
  // Rewritten cells and phrases say so.
  // Both engines cover the ten plain words, so the reason has to be right in either.
  const mixed=[...plain,special[0],special[2]]; await useBank(mixed); await missAll(12);
  localStorage[bankKey]=JSON.stringify(bankOf(mixed.map(w=>["entry","converse with"].includes(w.id)?{...w,chineseMeanings:["全新"+w.id.length]}:w)));
  await wait(async()=>(await sense.snapshot()).catalog.bankToken===localStorage[bankKey],"catalog follows the rewrite"); await pause(200);
  click(drill); await wait(settled,"rewritten"); const why=$("#quiz-skipped").textContent;
  check(!$("#quiz-screen").hidden && why.includes("移除或改寫") && ["entry","converse with"].every(id=>why.split("。").find(p=>p.includes(id))?.includes("移除或改寫")),"rewritten words say so: "+why+$(error).textContent);
  end("#end-review-quiz"); await wait(async()=>!await active(),"rewritten ended");
  // Every word is named, however many there are.
  await useBank([...plain,...special]); await missAll(10);
  const last=(await saved()).plan.questions.map(q=>q.wordId); remove(last); click(drill); await wait(settled,"ten words gone");
  check(last.every(id=>$(error).textContent.includes(id)) && $(error+" summary").getBoundingClientRect().height>=44,"names all ten: "+$(error).textContent);
  check(!$(error+" details").open,"folded"); click(error+" summary"); await pause(30); check($(error+" details").open,"opens");

  // After a miss every English option says what it means, in every kind of round.
  const many=[...plain.slice(0,8),{...word("exploit","壯舉"),chineseMeanings:["壯舉","用途"]},
    word("mammoth","長毛象、猛獁象、非常巨大的東西、龐然大物、規模極大的事物")];
  const byEnglish=new Map(many.map(w=>[w.english,w])), kinds={};
  await useBank(many);
  const inspect=async(kind,step)=>{
    await wait(()=>!/nav-enter/.test($("#quiz-screen").className),kind+" settled");
    const opts=[...frame.contentDocument.querySelectorAll(".quiz-option")], english=opts.map(b=>b.querySelector(".quiz-option-text").textContent);
    const zhEn=$("#quiz-mode").textContent.includes("中選英") || kind==="zh", prompt=$("#question-meaning").textContent;
    const rects=()=>opts.map(b=>b.getBoundingClientRect()), before=rects();
    check(!$(".quiz-option-translation"),kind+" tells nothing before the answer");
    if(step%2) await miss();
    else { opts[opts.findIndex((b,i)=>zhEn?!byEnglish.get(english[i])?.chineseMeanings.includes(prompt):!byEnglish.get(prompt.split(" ")[0])?.chineseMeanings.includes(english[i]))].click();
      await wait(()=>!$("#next-question").hidden,kind+" wrong"); }
    const after=rects(), notes=opts.map(b=>b.querySelector(".quiz-option-translation")?.textContent);
    if(zhEn) check(before.every((r,i)=>["left","top","width","height"].every(p=>Math.abs(r[p]-after[i][p])<=2)),kind+" moves the options");
    if(zhEn){ kinds[kind]=(kinds[kind]??0)+1;
      check(notes.every((note,i)=>/^[a-z]+\. /.test(note??"") && byEnglish.get(english[i]).chineseMeanings.some(m=>note.includes(m))),kind+" option without its meaning: "+english+" / "+notes);
      if(kind!=="zh" && english.includes("exploit")) check(["n. 壯舉","n. 用途"].includes(notes[english.indexOf("exploit")]),"one sense is named: "+notes); }
    else check(notes.every(note=>byEnglish.has(note)),kind+" shows the English word: "+notes);
  };
  // Practice turns the direction round, so a round of the other kind leads to 中選英 there.
  for(const kind of ["zh","adaptive","en"]) {
    if($("#unit-detail").hidden) click(".unit-row"); await wait(()=>!$("#unit-detail").hidden,"unit for "+kind); direction(kind);
    await start(10); for(let i=0;i<10;i++){ await inspect(kind,i); click("#next-question"); }
    await wait(()=>!$("#result-screen").hidden,kind+" result");
    click(drill); await wait(settled,"practice after "+kind); check((await active())?.version===2,"by sense");
    for(let i=0;i<4;i++){ await inspect("review",i); click("#next-question"); await wait(()=>$("#question-count").textContent.startsWith((i+2)+" /"),"next in review"); }
    // The same after reopening the app, when only the stored questions are left.
    await load(); await wait(()=>!$("#home-review-action").disabled && $("#home-review-action").textContent==="繼續複習","offered again");
    click("#home-review-action"); await wait(()=>!$("#quiz-screen").hidden,"reopened"); await inspect("reopened",1);
    end("#end-review-quiz"); await wait(async()=>!await active() && $("#quiz-screen").hidden,"ended "+kind); await load();
  }
  check(kinds.zh===10 && kinds.adaptive>0 && kinds.review>0 && kinds.reopened>0,"every kind was seen: "+JSON.stringify(kinds));
}

// Driven from outside, as a phone: only touch browsers widen the page during a swipe.
async function exerciseTouchLayout({send, js, go}) {
  const check=(v,label)=>{if(!v)throw Error(label)};
  const pause=ms=>new Promise(r=>setTimeout(r,ms));
  const wait=async(x,label)=>{ for(let i=0;i<250;i++){ if(await js(`return Boolean(${x})`)) return; await pause(20); } throw Error("wait "+label); };
  const click=q=>js(`document.querySelector(${JSON.stringify(q)}).click()`);
  const touch=(type,x,y=500)=>send("Input.dispatchTouchEvent",{type,touchPoints:type==="touchEnd"?[]:[{x,y}]});
  await send("Emulation.setDeviceMetricsOverride",{width:390,height:844,deviceScaleFactor:1,mobile:true});
  await send("Emulation.setTouchEmulationEnabled",{enabled:true});
  // Every frame of the start and of a swipe. `slow` holds back whatever is read once the home page is there.
  await send("Page.addScriptToEvaluateOnNewDocument",{source:`(()=>{
    const slow=Number(sessionStorage.slow??0), request=navigator.locks.request.bind(navigator.locks);
    navigator.locks.request=async(...a)=>{ const mistakes=document.querySelector("#unit-groups .unit-mistake-tag:not([hidden])");
      if(slow && mistakes) await new Promise(r=>setTimeout(r,slow)); return request(...a); };
    const seen=window.__starts=[]; const look=()=>{ const list=document.querySelector("#unit-groups .group-section"), card=document.querySelector("#home-review-card");
      if(list && !document.querySelector("#home").hidden) window.__listed??=performance.now();
      if(list?.getClientRects().length && getComputedStyle(list).visibility==="visible")
        seen.push({at:performance.now(),top:Math.round(list.getBoundingClientRect().top),card:!card.hidden,text:document.querySelector("#home-review-title").textContent});
      if(seen.length<400) requestAnimationFrame(look); }; requestAnimationFrame(look); })()`});
  await go("manifest.webmanifest");
  const seed=()=>js(`localStorage.clear(); const L=i=>String.fromCharCode(97+Math.floor(i/26),97+i%26);
    const units=Array.from({length:16},(_,i)=>({id:"u"+i,name:"Unit "+i,textbook:"B"}));
    const long=i=>"長毛象、猛獁象、非常巨大的東西、龐然大物、規模極大的事物"+i;
    const words=Array.from({length:160},(_,i)=>({id:"w"+i,unitId:"u"+Math.floor(i/10),english:"word"+L(i),partOfSpeech:"n.",
      chineseMeanings:[i%2?long(i):"義"+i],source:{material:"s",page:null},verificationStatus:"unverified"}));
    localStorage["gsat-vocabulary:bank:v1"]=JSON.stringify({schemaVersion:1,units,words,quizSettings:{wordSettings:{},excludedPairs:[]}});
    localStorage["gsat:auto"]="false";
    localStorage["gsat-vocabulary:v1"]=JSON.stringify({mistakes:[],quizResults:[]});`);
  const miss=()=>js(`const {words}=JSON.parse(localStorage["gsat-vocabulary:bank:v1"]), {createLearningData}=await import("/learning-data.js"), {reviewEngine}=await import("/review.js");
    const engine=reviewEngine(createLearningData(localStorage,navigator.locks),null), now=Date.now()-3600000;
    for(let i=0;i<20;i++) await engine.quiz({id:"q"+i,wordId:"w"+i,unitId:words[i].unitId,skill:"zh-en",meaning:words[i].chineseMeanings[0],partOfSpeech:"n.",english:words[i].english,attempt:0,
      options:[0,1,5,9].map((k,a)=>({wordId:"w"+(i+k),text:words[i+k].english,isCorrect:!a}))},1,{sessionId:"s",mode:"基礎",now:now+i*1000,upload:false},{id:"r"+i,unitId:words[i].unitId,totalQuestions:0,correctCount:0});`);
  const open=async()=>{ await go(""); await wait("document.querySelector('.unit-row') && !document.querySelector('#review-tab').disabled","startup"); };
  const starts=async label=>{ await pause(1500); const all=await js("return window.__starts"); check(all.length>10,label+" was drawn");
    const tops=[...new Set(all.map(f=>f.top))]; check(tops.length===1,label+" moves the list: "+tops); return all; };

  // Nothing slow to read: the page does not sit out its time limit.
  const prompt=async label=>{ const waits=[]; for(let i=0;i<7;i++){ await open(); await wait("window.__starts.length",label); waits.push(Math.round(await js("return window.__starts[0].at-window.__listed"))); }
    check(waits.toSorted((a,b)=>a-b)[3]<150,label+" keeps the list back, ms: "+waits); };

  // Without mistakes: no card and no empty place. The first opening also migrates the bank.
  await seed(); await open(); await pause(500); await open();
  const none=await starts("start without mistakes"); check(none.every(f=>!f.card),"no card without mistakes"); const bare=none[0].top; await prompt("start without mistakes");
  await go("manifest.webmanifest"); await miss(); await open(); await pause(800);
  await open(); const quick=await starts("start with mistakes");
  check(quick.every(f=>f.card) && quick[0].top>bare+80,"the card is there from the first frame: "+JSON.stringify(quick[0]));
  await prompt("start with mistakes");
  await js("sessionStorage.slow=500"); await open(); await wait("document.querySelector('#home-review-title').textContent.startsWith('建議練習')","slow card");
  const slow=await starts("slow start"); check(slow[0].text.startsWith("正在整理") && slow.at(-1).text.startsWith("建議練習"),"the list does not wait for a slow card: "+slow[0].text);
  await js("delete sessionStorage.slow"); await open(); await pause(600);

  // Back from a unit, by button and by swipe, the list is where it was left. The page itself opens at the top.
  const back={button:()=>click("#back-button"),swipe:async()=>{ await touch("touchStart",100); for(let x=120;x<=260;x+=20) await touch("touchMove",x); await touch("touchEnd"); }};
  for(const [how,go] of Object.entries(back)) {
    await js("scrollTo(0,300)"); const y=await js("return scrollY"); check(y>200,"home scrolls "+y);
    await js("document.querySelectorAll('.unit-row')[8].click()"); await wait("!document.querySelector('#unit-detail').hidden","unit");
    check(await js("return scrollY")===0,"unit opens at the top");
    await go(); await wait("!document.querySelector('#home').hidden","home by "+how); await pause(400);
    check(await js("return scrollY")===y,how+" back returns to the place: "+await js("return scrollY")+"/"+y);
  }

  // A finger to the right: the page is as wide as the screen in every frame, until everything is still.
  const state="(()=>{const b=document.querySelector('#tab-bar').getBoundingClientRect(); return {wide:innerWidth,top:Math.round(b.top),y:Math.round(scrollY),left:Math.round(visualViewport.offsetLeft)};})()";
  for(const [from,to,end] of [["review","home",320],["settings","review",320],["review","review",150]]) {
    const label=from+" right to "+to; await click("#"+from+"-tab"); await pause(400); await js("scrollTo(0,60)"); await pause(50);
    const before=await js("return "+state);
    await js(`const f=window.__f=[]; window.__on=true; const k=()=>{ f.push(${state}); if(window.__on) requestAnimationFrame(k); }; k();`);
    // Not on a switch or a menu, which keep their own gestures.
    const y=await js("for(let y=300;y<700;y+=5) if(!document.elementFromPoint(110,y)?.closest('input,select,textarea,button,label,summary,.segmented,.ios-switch,.list-row')) return y;");
    check(y,label+" has a free place"); await touch("touchStart",110,y); for(let x=120;x<=end;x+=10){ await touch("touchMove",x,y); await pause(12); }
    const mid=await js("return {swiping:document.body.classList.contains('is-tab-swiping'),two:[...document.querySelectorAll('.tab-swipe-neighbor')].filter(e=>!e.hidden).length,..."+state+"}");
    check(mid.swiping && mid.two===1,label+" drags two pages "+JSON.stringify(mid)); check(mid.y===before.y,label+" keeps the scroll "+mid.y+"/"+before.y);
    if(from===to) await pause(120);
    await touch("touchEnd"); await pause(600);
    const frames=await js("window.__on=false; return window.__f"), bad=frames.find(f=>f.wide!==390 || f.top!==before.top || f.left);
    check(!bad,label+" widens the page: "+JSON.stringify(bad)+" from "+JSON.stringify(before));
    check(await js(`return !document.querySelector("${to==="home"?"#home":"#review-screen"}").hidden && document.documentElement.scrollWidth===390`),label+" arrives");
  }

  // 英選中: after a miss nothing gets lower, and the Chinese keeps its size.
  await click("#units-tab"); await wait("!document.querySelector('#home').hidden","home again");
  // Choosing units: the list scrolls until the last one is wholly above the dock, however high that is.
  const pad=()=>js("return parseFloat(getComputedStyle(document.querySelector('.shell')).paddingBottom)"), plain=await pad();
  await click("#mix-toggle"); await click("#mix-all");
  for(const [width,height,font] of [[320,568,100],[375,667,100],[390,844,100],[390,844,150],[320,568,200],[667,375,100],[667,375,150],[667,375,200],[568,320,100],[568,320,150],[568,320,200],[422,195,100]]) {
    await send("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:2,mobile:true});
    await js(`document.documentElement.style.fontSize="${font}%"`);
    for(const way of ["zh","en","spelling","adaptive"]) {
      await js(`document.querySelector('input[name="home-direction"][value="${way}"]').click()`); await pause(100);
      const at=await js(`scrollTo(0,1e6); const dock=document.querySelector("#mix-panel"), row=[...document.querySelectorAll(".home-unit-item")].at(-1), r=row.getBoundingClientRect(), d=dock.getBoundingClientRect();
        const hit=document.elementFromPoint(r.left+r.width/2,r.bottom-3); dock.scrollTop=1e6; const s=document.querySelector("#mix-start").getBoundingClientRect();
        const button=document.querySelector("#mix-start"), x=s.left+s.width/2;
        const start=s.bottom<=d.bottom+.5 && s.top>=d.top && s.top>=0 && [s.top+2,s.bottom-2].every(y=>button.contains(document.elementFromPoint(x,y))); dock.scrollTop=0;
        return {seen:r.bottom-Math.max(0,r.top),gap:d.top-r.bottom,open:row.contains(hit),start,dock:d.height};`);
      const label=[width,height,font,way].join()+" "+JSON.stringify(at);
      check(at.seen>=24 && at.gap>=0 && at.gap<=40 && at.open,"the last unit is covered or left far above: "+label);
      check(at.start,"the start button is out of reach: "+label);
      if(process.env.SHOTS && (way==="adaptive"||way==="zh")) (await import("node:fs")).writeFileSync(`${process.env.SHOTS}/${width}x${height}-${font}-${way}.png`,Buffer.from((await send("Page.captureScreenshot")).data,"base64"));
    }
  }
  await js("document.documentElement.style.fontSize=''");
  await send("Emulation.setDeviceMetricsOverride",{width:390,height:844,deviceScaleFactor:1,mobile:true});
  await click("#mix-toggle"); await pause(100);
  check(await pad()===plain,"space is left after choosing ends");
  await js("document.querySelectorAll('.unit-row')[8].click(); const r=document.querySelector('input[name=\"unit-direction\"][value=\"en\"]'); r.checked=true; r.dispatchEvent(new Event('change',{bubbles:true}));");
  await click("#start-quiz"); await wait("!document.querySelector('#quiz-screen').hidden","quiz"); let tall=0;
  for(let i=1;i<=4;i++) {
    await pause(300);
    const look=()=>js("return [...document.querySelectorAll('.quiz-option')].map(b=>{const r=b.getBoundingClientRect(),t=b.querySelector('.quiz-option-text');return {top:r.top,height:r.height,size:getComputedStyle(t).fontSize,note:Boolean(t.querySelector('.quiz-option-translation'))};})");
    const was=await look(); await click("#unsure-answer"); await wait("!document.querySelector('#next-question').hidden","missed"); await pause(50); const now=await look();
    check(now.length===4 && now.every(o=>o.note),"English shown below");
    check(was.every((o,k)=>now[k].height>=o.height-.1 && Math.abs(now[k].top-o.top)<=.5 && now[k].size===o.size),"en-zh options shrink: "+JSON.stringify([was,now]));
    tall+=was.filter(o=>o.height>60).length;
    await click("#next-question"); await wait(`document.querySelector("#question-count").textContent.startsWith("${i+1} /")`,"next");
  }
  check(tall>0,"some options have two lines");
}

// 等級說明 on a small phone: every way in, readable without sideways scrolling, never by itself.
async function exerciseLevelGuide({send, js, go}) {
  const check=(v,label)=>{if(!v)throw Error("level guide: "+label)};
  const pause=ms=>new Promise(r=>setTimeout(r,ms));
  const wait=async(x,label)=>{ for(let i=0;i<250;i++){ if(await js(`return Boolean(${x})`)) return; await pause(20); } throw Error("level guide: wait "+label); };
  const click=q=>js(`document.querySelector(${JSON.stringify(q)}).click()`);
  const G="document.querySelector('#level-guide-sheet')";
  await send("Emulation.setDeviceMetricsOverride",{width:320,height:568,deviceScaleFactor:2,mobile:true});
  await send("Emulation.setTouchEmulationEnabled",{enabled:true});
  await go("manifest.webmanifest");
  await js(`localStorage.clear(); const words=["harvest","river","bridge","garden","pencil","window"].map((english,i)=>({id:"w"+i,unitId:"u",english,partOfSpeech:"n.",
      chineseMeanings:i?["義"+i]:["收穫","收成的農作物與成果"],source:{material:"s",page:null},verificationStatus:"unverified"}));
    localStorage["gsat-vocabulary:bank:v1"]=JSON.stringify({schemaVersion:1,units:[{id:"u",name:"Unit",textbook:"B"}],words,quizSettings:{wordSettings:{},excludedPairs:[]}});
    localStorage["gsat:auto"]="false";
    localStorage["gsat-vocabulary:v1"]=JSON.stringify({mistakes:[],quizResults:[]});
    const {createLearningData}=await import("/learning-data.js"), {reviewEngine}=await import("/review.js");
    const engine=reviewEngine(createLearningData(localStorage,navigator.locks),null);
    for(const [n,[i,answer]] of [[0,1],[0,0],[1,1],[2,0]].entries()) await engine.quiz({id:"s"+n,wordId:"w"+i,unitId:"u",skill:"zh-en",meaning:words[i].chineseMeanings[0],partOfSpeech:"n.",english:words[i].english,attempt:0,
      options:[i,3,4,5].map((k,at)=>({wordId:"w"+k,text:words[k].english,isCorrect:!at}))},answer,{sessionId:"s"+n,mode:"基礎",now:Date.now()-9e5+n*1000,upload:false},{id:"q"+n,unitId:"u",totalQuestions:0,correctCount:0});
    // "window" is missed once, then mastered early: seven right on one day, the last one spelled, and one on the next.
    for(const [n,[day,answer]] of [[3,1],...Array(6).fill([2,0]),[2,"window"],[1,0]].entries()) await engine.quiz({id:"e"+n,wordId:"w5",unitId:"u",skill:answer==="window"?"spelling":"zh-en",meaning:"義5",partOfSpeech:"n.",english:"window",attempt:0,
      options:[5,2,3,4].map((k,at)=>({wordId:"w"+k,text:words[k].english,isCorrect:!at}))},answer,{sessionId:"e"+n,mode:"基礎",now:Date.now()-day*864e5+n*1000,upload:false},{id:"r"+n,unitId:"u",totalQuestions:0,correctCount:0});`);
  await go("");
  await wait("document.querySelector('.unit-row') && document.querySelector('#home-review-action').getClientRects().length","home");
  // The card of "window" says 已掌握, so the unit, the home page and 錯題本 count it as well.
  await wait(`document.querySelector(".unit-mastery-tag").title.includes("已掌握 1 字") && document.querySelector("#home-review-meta").textContent.includes("已掌握 1")`,"unit and home count the word mastered on its card");
  const HOME="#home-review-card .level-help", REVIEW="#review-summary-line .level-help", CARD="#study-senses .level-help", SETTINGS="#settings-level-guide";
  const visit=async(q,label)=>{
    check(!await js(`return ${G}.open`),"opened by itself: "+label);
    await js(`document.querySelector('${q}').scrollIntoView({block:"center"})`);
    // A finger may land anywhere in the 44px around the small circle.
    const at=await js(`const r=document.querySelector('${q}').getBoundingClientRect(), x=r.left+r.width/2, y=r.top+r.height/2, edge=q=>document.elementFromPoint(...q)?.closest("[data-level-guide]");
      return {x,y,hit:${q===SETTINGS}||[[x-20,y],[x+20,y],[x,y-20],[x,y+20]].every(p=>edge(p)),wide:document.documentElement.scrollWidth}`);
    check(at.hit && at.wide<=320,label+" tap area "+JSON.stringify(at));
    // shot: before
    await send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x:at.x,y:at.y}]});
    await send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
    await wait(`${G}.open`,label+" opens"); await pause(350);
    // shot: open
    const now=await js(`const g=${G}, b=g.querySelector(".bottom-sheet-body"), r=g.getBoundingClientRect();
      return {title:document.activeElement.id,top:b.scrollTop,left:r.left,right:r.right,bottom:r.bottom,over:[...g.querySelectorAll("*")].filter(n=>n.getClientRects().length && (n.getBoundingClientRect().right>320.5 || n.scrollWidth>n.clientWidth+1 && getComputedStyle(n).display!=="inline")).map(n=>n.className||n.tagName),
        done:g.querySelector("[data-close-sheet]").getBoundingClientRect().height,locked:getComputedStyle(document.documentElement).overflowY}`);
    check(now.title==="level-guide-title" && now.top===0 && now.left===0 && now.right===320 && now.bottom===568 && !now.over.length && now.done>=44 && now.locked==="hidden",label+" "+JSON.stringify(now));
  };
  const closed=async(q,label)=>{ await wait(`!${G}.open && !document.querySelector(".sheet-leaving")`,label+" closes");
    check(await js(`return document.activeElement===document.querySelector('${q}') && getComputedStyle(document.documentElement).overflowY!=="hidden"`),label+" gives the page back"); };
  await visit(HOME,"home");
  const long=await js(`const b=${G}.querySelector(".bottom-sheet-body"), all=[...b.querySelectorAll("details")]; check=all.length;
    all.forEach(d=>d.querySelector("summary").click()); await new Promise(r=>setTimeout(r,50)); b.scrollTop=1e6;
    return {open:all.filter(d=>d.open).length,all:all.length,tap:Math.min(...all.map(d=>d.querySelector("summary").getBoundingClientRect().height)),wide:b.scrollWidth-b.clientWidth,end:b.lastElementChild.getBoundingClientRect().bottom}`.replace("check=all.length;",""));
  check(long.all===6 && long.open===6 && long.tap>=44 && long.wide<=0 && long.end<=568,"questions "+JSON.stringify(long));
  // shot: end
  await click("#level-guide-sheet [data-close-sheet]"); await closed(HOME,"home");
  await click("#review-tab"); await wait("document.querySelector('#review-list .review-word-btn') && !document.querySelector('#review-screen').hasAttribute('aria-busy')","list"); await pause(350);
  check(await js(`return document.querySelector("#review-mastered-count").textContent==="1"`),"錯題本 counts it too");
  await js(`[...document.querySelectorAll('#review-list .review-word-btn')].find(b=>b.textContent==="window").click()`);
  await wait("document.querySelector('#study-senses .learn-sense-lv')?.textContent==='Lv3 已掌握'","the card itself"); await pause(400);
  await click("#study-close"); await wait("!document.querySelector('#review-screen').hidden && !document.querySelector('#review-screen').hasAttribute('aria-busy')","back to the list"); await pause(350);
  await visit(REVIEW,"review");
  await js(`${G}.dispatchEvent(new MouseEvent("click",{bubbles:true}))`); await closed(REVIEW,"review");
  await js(`[...document.querySelectorAll('#review-list .review-word-btn')].find(b=>b.textContent==="harvest").click()`);
  await wait("document.querySelector('#study-senses .level-help')","card"); await pause(400);
  check(await js(`const lv=[...document.querySelectorAll("#study-senses .learn-sense-lv")]; return document.querySelectorAll("#study-senses .level-help").length===1 && lv.length===2 && Math.abs(lv[0].getBoundingClientRect().right-lv[1].getBoundingClientRect().right)<=1`),"one 「？」 on a card, levels in one column");
  await visit(CARD,"card");
  // Behind the sheet the card neither turns nor closes.
  const place=await js(`return document.querySelector("#study-counter").textContent`);
  const press=async key=>{ for(const type of ["keyDown","keyUp"]) await send("Input.dispatchKeyEvent",{type,key,code:key,windowsVirtualKeyCode:{ArrowRight:39,Escape:27}[key]}); };
  await press("ArrowRight");
  await send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x:280,y:400}]});
  await send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x:80,y:400}]});
  await send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
  check(await js(`return ${G}.open && document.querySelector("#study-counter").textContent===${JSON.stringify(place)}`),"the card turned behind the sheet");
  await press("Escape"); await closed(CARD,"card");
  check(await js(`return !document.querySelector("#study-screen").hidden`),"Escape closes only the sheet");
  await press("ArrowRight");
  check(await js(`return document.querySelector("#study-counter").textContent!==${JSON.stringify(place)}`),"arrows turn the card again");
  await press("Escape"); await wait("!document.querySelector('#review-screen').hidden","back");
  await click("#settings-tab"); await wait("!document.querySelector('#settings-screen').hidden","settings"); await pause(350);
  await visit(SETTINGS,"settings");
  await click("#level-guide-sheet [data-close-sheet]"); await closed(SETTINGS,"settings");
}

// 填中文: real key and input-method events, storage, and sizes on a phone.
async function exerciseTypeMeaning({send, js, go}, sizesOnly=false) {
  const check=(v,label)=>{if(!v)throw Error("type meaning: "+label)};
  const pause=ms=>new Promise(r=>setTimeout(r,ms));
  const wait=async(x,label)=>{ for(let i=0;i<250;i++){ if(await js(`return Boolean(${x})`)) return; await pause(20); }
    throw Error("type meaning: wait "+label+" "+await js(`return ["#answer-error","#quiz-error","#mix-error","#load-status","#storage-recovery-status"].map(q=>document.querySelector(q)?.textContent).join("/")`)); };
  const click=q=>js(`const b=document.querySelector(${JSON.stringify(q)}); if(b.disabled||!b.getClientRects().length) throw Error("cannot press ${q}"); b.click()`);
  const size=(width,height)=>send("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:2,mobile:true});
  const shot=async name=>{ if(!process.env.SHOTS) return; await pause(250); const {data}=await send("Page.captureScreenshot",{format:"png"}); writeFileSync(join(process.env.SHOTS,name+".png"),Buffer.from(data,"base64")); };
  const enter=async(keyCode=13)=>{ for(const type of ["rawKeyDown","char","keyUp"]) if(keyCode===13||type!=="char")
    await send("Input.dispatchKeyEvent",{type,key:"Enter",code:"Enter",windowsVirtualKeyCode:keyCode,...(type==="char"&&{text:"\r"})}); };
  const type=text=>send("Input.insertText",{text});
  const rows=()=>js(`const {historyRows,savedQuiz}=await import("/attempts.js"); return (await historyRows()).map(r=>({id:r.id,appeal:Boolean(r.appeal),row:r.row,event:r.event}))`);
  const study=()=>js(`return JSON.parse(localStorage["gsat-vocabulary:v1"])`);
  const word=()=>js(`return document.querySelector("#question-meaning").textContent`);
  const count=()=>js(`return document.querySelector("#question-count").textContent`);
  const text=q=>js(`return document.querySelector(${JSON.stringify(q)})?.textContent??""`);
  const ready=()=>wait(`document.querySelector("#quiz-options input")?.disabled===false && document.activeElement===document.querySelector("#quiz-options input")`,"box ready");
  const waits=()=>wait(`!document.querySelector("#next-question").hidden && document.activeElement===document.querySelector("#next-question")`,"stops");
  // The list and the voice are the test's own, in every page.
  const {entryKey}=await import("../meaning-match.js");
  const listed={schemaVersion:1,answers:{[entryKey("address",{pos:"v.",meaning:"處理"})]:"應付/解決",[entryKey("harvest",{pos:"n.",meaning:"收穫"})]:"收成"}};
  await send("Page.addScriptToEvaluateOnNewDocument",{source:`{ const load=window.fetch; window.fetch=(url,...rest)=>String(url).includes("meaning-answers.json")?Promise.resolve(new Response(${JSON.stringify(JSON.stringify(listed))})):load(url,...rest);
    window.spoken=[]; window.voice={getVoices:()=>[],cancel(){},speaking:false,pending:false,speak(u){spoken.push(u.text);u.onstart?.();setTimeout(()=>u.onend?.(),30);}};
    Object.defineProperty(window,"speechSynthesis",{configurable:true,value:voice}); }`});
  await size(320,568);
  await send("Emulation.setTouchEmulationEnabled",{enabled:true});
  await go("manifest.webmanifest");
  await js(`localStorage.clear(); const word=(id,unitId,english,partOfSpeech,meaning)=>({id,unitId,english,partOfSpeech,chineseMeanings:[meaning],source:{material:"s",page:null},verificationStatus:"unverified"});
    localStorage["gsat-vocabulary:bank:v1"]=JSON.stringify({schemaVersion:1,units:[{id:"u",name:"第一單元",textbook:"B"},{id:"v",name:"第二單元",textbook:"B"}],quizSettings:{wordSettings:{},excludedPairs:[]},
      words:[word("w1","u","address","n.","地址；v. 處理；v. 演講"),word("w2","u","harvest","n.","收穫"),word("w3","u","river","n.","河流"),word("w4","v","garden","n.","花園"),word("w5","v","address","n.","住處")]});
    localStorage["gsat:auto"]="true"; localStorage["gsat:direction"]="meaning";
    localStorage["gsat-vocabulary:v1"]=JSON.stringify({mistakes:[{wordId:"w1",unitId:"u",missCount:2,lastMissedAt:"2026-01-01T00:00:00.000Z",familiar:false}],quizResults:[]});`);
  await go(""); await wait("document.querySelector('.unit-row')","home");

  // All five kinds can be seen and pressed, at every size.
  const fits=async(group,label)=>{
    const seen=await js(`const g=document.querySelector(${JSON.stringify(group)}), wide=innerWidth, out=[];
      for(const l of g.querySelectorAll("label")) { l.scrollIntoView({block:"center"}); await new Promise(r=>requestAnimationFrame(r));
        const s=l.querySelector("span"), r=l.getBoundingClientRect(), range=document.createRange(); range.selectNodeContents(s); const t=range.getBoundingClientRect();
        const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
        out.push({name:s.textContent,ok:l.contains(hit) && t.left>=r.left-.5 && t.right<=r.right+.5 && r.left>=0 && r.right<=wide && r.height>=36 && range.getClientRects().length===1,r:[r.left,r.right,r.height],t:[t.left,t.right]}); }
      const thumb=g.querySelector(".segmented-thumb").getBoundingClientRect(), on=g.querySelector("input:checked").closest("label").getBoundingClientRect();
      return {out,thumb:Math.max(Math.abs(thumb.left-on.left),Math.abs(thumb.top-on.top),Math.abs(thumb.right-on.right),Math.abs(thumb.bottom-on.bottom)),wide:document.documentElement.scrollWidth-wide}`);
    check(seen.out.map(o=>o.name).join()==="中選英,英選中,拼字,填中文,智慧測驗" && seen.out.every(o=>o.ok) && seen.thumb<=2 && seen.wide<=0,label+" "+JSON.stringify(seen));
  };
  const sizes=[[320,568],[390,844],[667,375]];
  const everySize=async(group,name,look)=>{
    for(const [w,h] of sizes) for(const font of [100,200]) {
      await size(w,h); await js(`document.documentElement.style.fontSize="${font}%"; scrollTo(0,0)`); await pause(260);
      if(group) for(const value of ["zh","spelling","adaptive","meaning"]) { await js(`document.querySelector('${group} input[value=${value}]').click()`); await pause(220); await fits(group,`${name} ${w} ${font}% ${value}`); }
      await look?.(w,h,font); await shot(`${name}-${w}x${h}-${font}`);
    }
    await size(320,568); await js("document.documentElement.style.fontSize=''"); await pause(60);
  };
  if(sizesOnly) {
  await click("#mix-toggle"); await js(`document.querySelectorAll(".unit-list input[type=checkbox],[id^=unit] input[type=checkbox]").forEach(b=>b.checked||b.click())`); await wait("!document.querySelector('#mix-panel').hidden && !document.querySelector('#mix-start').disabled","dock");
  await everySize("#mix-panel .direction","dock",async(w,h,font)=>{
    const d=await js(`const d=document.querySelector("#mix-panel").getBoundingClientRect(); return {top:d.top,bottom:d.bottom,height:d.height,wide:innerHeight}`);
    check(d.bottom<=h+1 && d.top>=60 && (font===200 || w!==320 || d.height<=300),`dock height ${w}x${h} ${font} ${JSON.stringify(d)}`); });
  await click("#mix-all"); // units too small for the other kinds were taken off
  check(await text("#home-direction-desc")==="看英文，打出中文意思，意思相近就算對。看完答案，再按「下一題」。","what it is");
  // Both units: one question for "address", and it accepts the row of the other unit.
  await click("#mix-start"); await wait("!document.querySelector('#quiz-screen').hidden","mixed start"); check(await count()==="1 / 4","one question for a spelling");
  await click("#leave-quiz"); await wait("!document.querySelector('#home').hidden","home again");
  await js(`document.querySelector("#mix-panel").hidden||document.querySelector("#mix-toggle").click()`);
  await wait("document.querySelector('.unit-row')","units"); await click(".unit-row"); await wait("!document.querySelector('#unit-detail').hidden","unit");
  await everySize("#unit-detail .direction","unit");
  return;
  }
  await click(".unit-row"); await wait("!document.querySelector('#unit-detail').hidden","unit");

  // One round. The words come in any order.
  const start=async()=>{ await js(`spoken.length=0; document.querySelector("#start-quiz").click()`); await wait("!document.querySelector('#quiz-screen').hidden","start"); await ready(); };
  const until=async(target,others)=>{ for(let i=0;i<4;i++){ await ready(); const now=await word(); if(now===target) return; await others(now); } throw Error("no "+target); };
  const next=async()=>{ await click("#next-question"); };
  await start(); check(await count()==="1 / 3" && await text("#quiz-mode")==="填中文","three words");
  const right={address:"應付",harvest:"收成",river:"河流"}, seen=[];
  for(let i=0;i<3;i++) {
    await ready(); const w=await word(), at=await count(), before=(await rows()).length; seen.push(w);
    check(await js(`return getComputedStyle(document.querySelector("#quiz-options input")).fontSize.replace("px","")>=16 && document.querySelector("#quiz-options").textContent.includes("送出答案") && !document.querySelector("#unsure-answer").hidden`),"form");
    check(await text("#question-pos")===(w==="address"?"n. / v.":"n."),"part of speech");
    check(await js("return spoken.join()")===w,"the word is read once when it appears");
    if(i===0) {
      // Blank and unfinished 注音 are not answers.
      await type("  "); await enter(); await pause(60); await js(`document.querySelector("#quiz-options input").value=""`);
      await type("ㄉㄧˋ"); await enter(); await wait(`!document.querySelector(".quiz-typing-hint").hidden`,"hint"); check((await rows()).length===before,"not sent");
      await js(`document.querySelector("#quiz-options input").value=""`);
    }
    // Enter while the input method is open picks characters. It never sends the answer.
    await send("Input.imeSetComposition",{text:right[w][0],selectionStart:1,selectionEnd:1});
    check(await js(`return document.querySelector("#quiz-options input").value`)===right[w][0],"composing text stays");
    await js(`window.composing=null; document.querySelector("#quiz-options input").addEventListener("keydown",e=>{composing=e.isComposing},{once:true})`);
    await enter(); await pause(60);
    check(await js("return composing")===true && (await rows()).length===before && await count()===at && await js(`const i=document.querySelector("#quiz-options input"); return i.value===${JSON.stringify(right[w][0])} && document.activeElement===i && !i.disabled`),"Enter while composing");
    await send("Input.imeSetComposition",{text:"",selectionStart:0,selectionEnd:0});
    await js(`document.querySelector("#quiz-options input").value=""`); await type(right[w]);
    // Safari: the composition is over already, only the key code is left.
    await enter(229); await pause(60); check((await rows()).length===before && await js(`return !document.querySelector("#quiz-options input").disabled`),"Safari's Enter");
    await js("spoken.length=0"); await enter(); await waits();
    // One meaning or several, nothing moves on by itself.
    await pause(w==="harvest"||w==="address"?3000:100); check(await count()===at && await js("return document.activeElement.id")==="next-question","stays on screen "+w);
    check(await js("return spoken.length")===0,"not read again");
    const said=await text("#quiz-said"); check(said.startsWith("答對了：") && said.includes("其他意思")===(w==="address"),"said "+said);
    if(w==="address") {
      const box=await text("#quiz-options"); check(box.includes("答對了：v.處理") && box.includes("你的作答：應付") && box.includes("其他意思n.地址v.演講") && !box.includes("我其實答對了") && await js(`return document.querySelector("#unsure-answer").hidden`),"other meanings "+box);
      await everySize(null,"right",async()=>{ const o=await js(`return [document.documentElement.scrollWidth-innerWidth,...["#next-question",".quiz-meanings"].map(q=>{const e=document.querySelector(q);e.scrollIntoView({block:"center"});const r=e.getBoundingClientRect();return r.left<0||r.right>innerWidth;})]`); check(o[0]<=0 && !o[1] && !o[2],"right answer fits"); });
      await next();
    } else { const box=await text("#quiz-options"); check(box.includes("答對了") && !box.includes("其他意思"),"no empty list "+box); if(i===1) await enter(); else await next(); }
    if(i<2) check(await count()===`${i+2} / 3`,"one question further");
  }
  check(seen.slice().sort().join()==="address,harvest,river","no word twice");
  await wait("!document.querySelector('#result-screen').hidden","result"); check(await text("#result-title")==="填中文測驗完成" && await text("#correct-total")==="3 / 3","result");
  const first=await rows(); check(first.length===3 && first.every(r=>r.event.skill==="spelling" && r.event.input==="meaning" && r.event.isCorrect && r.row[3]==="填中文" && !r.appeal),"stored");
  check((await study()).mistakes[0].missCount===2,"mistake book untouched");
  // 鞏固中 for the sense that was hit, and only that one.
  await js(`window.levels=async()=>{ const {createLearningData}=await import("/learning-data.js"),{senseReviewEngine,reviewEngine}=await import("/review.js"); const d=createLearningData(localStorage,navigator.locks); window.legacyEngine??=reviewEngine(d,null);
    const s=await (window.senses??=senseReviewEngine(d,null)).snapshot(), w=s.catalog.words.find(w=>w.wordId==="w1"); return w.senses.map(x=>x.meaningZh+(s.states.get(x.senseId)?.mastery??0)).join(); }`);
  check(await js("return levels()")==="地址0,處理2,演講0","level of the sense only");

  // A miss, the learner's correction, and what is left after it.
  await go(""); await wait("document.querySelector('.unit-row')","home"); await click(".unit-row"); await wait("!document.querySelector('#unit-detail').hidden","unit"); await start();
  const pass=async w=>{ const at=await count(); await type({address:"地址",harvest:"收穫",river:"河流"}[w]); await enter(); await waits(); await next(); check(await count()!==at,"on"); };
  await until("address",pass); const at=await count();
  await type("說話"); await enter(); await waits();
  const box=await text("#quiz-options"); check(box.includes("答錯了") && box.includes("你的作答：說話") && box.includes("這些意思都算對n.地址v.處理v.演講") && box.includes("我其實答對了"),"miss "+box);
  let own=(await rows()).filter(r=>r.event.userAnswer==="說話"); check(own.length===1 && !own[0].event.isCorrect && own[0].appeal && own[0].event.meaning==="地址","held miss on the first sense");
  check((await study()).mistakes[0].missCount===3,"miss counted");
  await js(`${"window.levels="}(async()=>{ const {createLearningData}=await import("/learning-data.js"),{senseReviewEngine,reviewEngine}=await import("/review.js"); const d=createLearningData(localStorage,navigator.locks); window.engines??={sense:senseReviewEngine(d,null),word:reviewEngine(d,null)};
    const s=await engines.sense.snapshot(), w=s.catalog.words.find(w=>w.wordId==="w1"), r=await engines.word.query(JSON.parse(localStorage["gsat-vocabulary:bank:v1"])); return w.senses.map(x=>x.meaningZh+(s.states.get(x.senseId)?.mastery??0)).join()+" "+r.items.find(i=>i.word.id==="w1").lastWrong; })`);
  await js("return levels()"); // now both views are cached with the miss
  await everySize(null,"miss",async()=>{ const o=await js(`const all=[...document.querySelectorAll("#next-question,.quiz-claim-choices .btn")].map(e=>{e.scrollIntoView({block:"center"});const r=e.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.height>=44&&e.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));}); return all.length===2&&all.every(Boolean)&&document.documentElement.scrollWidth<=innerWidth`); check(o,"miss fits"); });
  await click(".quiz-claim-choices .btn"); check(await js(`return [...document.querySelectorAll(".quiz-claim-choices .btn")].map(b=>b.textContent).join()`)==="n.地址,v.處理,v.演講,n.住處" && (await rows()).filter(r=>r.event.userAnswer==="說話")[0].event.isCorrect===false,"asks which one "+await text(".quiz-claim-choices"));
  await everySize(null,"claim");
  // Several taps at once, one result.
  await js(`const b=[...document.querySelectorAll(".quiz-claim-choices .btn")]; b[2].click(); b[2].click(); b[1].click()`); await waits();
  const claimed=await text("#quiz-options"); check(claimed.includes("已改成答對：v.演講") && claimed.includes("其他意思n.地址v.處理") && !claimed.includes("我其實答對了") && await count()===at,"claimed "+claimed);
  const one=async label=>{ const mine=(await rows()).filter(r=>r.event.userAnswer==="說話"), s=await study(); const [r]=mine;
    check(mine.length===1 && r.id===own[0].id && r.event.isCorrect && r.event.meaning==="演講" && r.event.order===own[0].event.order && r.event.at===own[0].event.at && r.row[12]===true && r.row[11]==="演講" && !r.appeal,label+" one row "+JSON.stringify(r));
    check(s.mistakes.length===1 && s.mistakes[0].missCount===2 && s.mistakes[0].lastMissedAt==="2026-01-01T00:00:00.000Z",label+" mistake book as before"); };
  await one("claimed"); check((await js("return levels()")).startsWith("地址2,處理2,演講2") || (await js("return levels()")).startsWith("地址0,處理2,演講2"),"levels follow the correction "+await js("return levels()"));
  // Nothing can change it any more, and asking the engine again changes nothing.
  await shot("claimed");
  await click("#leave-quiz"); await wait("document.querySelector('#quiz-screen').hidden","left"); await one("left");
  await go(""); await wait("document.querySelector('.unit-row')","reload"); await one("reloaded");
  const answered=(await rows()).length-3; const saved=await js(`return document.querySelector("#home .quiz-resume").hidden`);
  if(answered<3) {
    check(!saved && (await text("#home .review-resume-meta")).includes("填中文 · 第 "+(answered+1)+" / 3 題"),"offered again "+await text("#home .review-resume-meta"));
    await click("#home .review-resume-banner"); await wait("!document.querySelector('#quiz-screen').hidden","resumed"); await ready(); check(await count()===`${answered+1} / 3`,"same place");
    while(await js(`return document.querySelector("#result-screen").hidden`)) { const w=await word(), at=await count(); await ready(); await type({harvest:"收穫",river:"河流"}[w]); await enter(); await waits(); await next(); await wait(`document.querySelector("#question-count").textContent!==${JSON.stringify(at)} || !document.querySelector("#result-screen").hidden`,"on"); }
    check(await text("#correct-total")==="3 / 3","the corrected answer counts once as right");
  }
  const total=await study(); check(total.quizResults.length===2 && total.quizResults.every(r=>r.correctCount===r.totalQuestions),"scores "+JSON.stringify(total.quizResults));

  // One meaning: the correction stays on screen too. Unsure is a miss without a correction.
  await go(""); await wait("document.querySelector('.unit-row')","home"); await click(".unit-row"); await wait("!document.querySelector('#unit-detail').hidden","unit"); await start();
  for(let i=0;i<3;i++) {
    await ready(); const w=await word(), at=await count();
    if(w==="river") { await type("大海"); await enter(); await waits(); check((await text("#quiz-options")).includes("正確意思n.河流"),"single meaning"); await click(".quiz-claim-choices .btn"); await waits(); await pause(700); const t=await text("#quiz-options"); check(await count()===at && t.includes("已改成答對") && !t.includes("其他意思"),"stays after the correction "+t); await next(); }
    else if(w==="harvest") { await click("#unsure-answer"); await waits(); const t=await text("#quiz-options"); check(t.includes("不確定，算答錯") && t.includes("n.收穫") && !t.includes("我其實答對了"),"unsure "+t); await enter(); }
    else { await type("亂寫"); await enter(); await waits(); check((await rows()).filter(r=>r.appeal).length===1,"open"); await next(); }
    await wait(`document.querySelector("#question-count").textContent!==${JSON.stringify(at)} || !document.querySelector("#result-screen").hidden`,"next");
  }
  await wait("!document.querySelector('#result-screen').hidden","last result"); check(await text("#correct-total")==="1 / 3","final score");
  await wait(`(await (await import("/attempts.js")).historyRows()).every(r=>!r.appeal)`.replace(/^/,"").replace("(await (await","(await (await"),"nothing stays held");
  const last=(await rows()).slice(), mist=(await study()).mistakes.map(m=>m.wordId+m.missCount).sort().join();
  check(last.length===9 && last.filter(r=>r.event.input==="meaning-unsure" && r.row[9]==="不確定" && r.event.meaning==="收穫").length===1 && mist==="w1"+3+",w2"+1,"misses "+mist);

  // Where answers are uploaded, a miss waits here while it can still be corrected.
  const queue=await js(`const {createLearningData}=await import("/learning-data.js"),{reviewEngine}=await import("/review.js"),{createMeaningQuiz}=await import("/meaning-quiz.js"),A=await import("/attempts.js");
    const d=createLearningData(localStorage,navigator.locks), e=reviewEngine(d,null), bank=JSON.parse(localStorage["gsat-vocabulary:bank:v1"]), out=[], ids=async open=>(await A.heldEvents(open)).map(r=>r.id);
    const make=()=>createMeaningQuiz(bank,["u"],{}).questions.find(q=>q.english==="address"), send=async(q,text,now=Date.now(),id=q.id)=>e.quiz(q,text,{sessionId:id,mode:"填中文",now,upload:true},{id,unitId:"u",totalQuestions:0,correctCount:0});
    const claim=(q,i)=>e.claimMeaning(q,i,{sessionId:q.id,resultId:q.id}), refused=p=>p.then(()=>false,()=>true), has=async(q,open)=>(await ids(open)).includes(q.id);
    const a=make(); await send(a,"亂寫"); out.push(!await has(a)); await claim(a,1); const twice=await claim(a,2);
    out.push(await has(a), twice.meaning===a.targets[1].meaning, (await A.heldEvents()).every(r=>!("appeal" in r)), (await A.heldEvents()).find(r=>r.id===a.id).row[12]===true);
    const b=make(); await send(b,"亂寫"); await A.closeAppeal(b.id); out.push(await has(b), await refused(claim(b,0)));
    const c=make(); await send(c,"亂寫",Date.now()-7e5); out.push(!await has(c,c.id), await has(c), await refused(claim(c,0)));
    const f=make(); await send(f,"亂寫"); await send(make(),"地址"); out.push(await refused(claim(f,0)));
    const g=make(); await send(g,"不"); const before=localStorage["gsat-vocabulary:v1"];
    await d.withSense(null,tx=>tx.getMeta("head","current").then(async h=>tx.extendBindings(h.generation,[{eventId:g.id,senseId:"s_"+"0".repeat(32),reason:"exact"}])));
    const bound=async()=>d.withSense(null,async tx=>{const h=await tx.getMeta("head","current"); return [h.needsBinding,(await tx.getMeta("binding",h.generation)).some(x=>x.eventId===g.id)].join();});
    out.push(await bound()==="false,true"); await claim(g,2); out.push(await bound()==="true,false", (await d.withSense(null,tx=>tx.read())).bindings.find(x=>x.eventId===g.id)?.senseId!=="s_"+"0".repeat(32));
    // Closed between the two stores: the next start finishes the correction.
    const h=make(); await send(h,"不"); const missed=localStorage["gsat-vocabulary:v1"]; await claim(h,1); const done=localStorage["gsat-vocabulary:v1"];
    localStorage["gsat-vocabulary:v1"]=missed; localStorage[A.marker]=h.id+":revised"; await d.studySnapshot(); out.push(missed!==done && localStorage["gsat-vocabulary:v1"]===done && !(A.marker in localStorage));
    // Closed before the correction was stored: the miss stands, and nothing is blocked by it.
    const k=make(); await send(k,"不"); const other=JSON.parse(localStorage["gsat-vocabulary:v1"]); other.mistakes[0].familiar=true; localStorage["gsat-vocabulary:v1"]=JSON.stringify(other);
    localStorage[A.marker]=k.id+":revised"; await d.studySnapshot(); out.push(!(A.marker in localStorage) && localStorage["gsat-vocabulary:v1"]===JSON.stringify(other) && !(await A.historyRows()).find(r=>r.id===k.id).event.isCorrect);
    // Another page closes many old misses while the learner corrects the last of them. Whichever
    // comes first, what is sent is what is stored, and the receipt changes nothing but the queue.
    for(let i=0;i<25;i++){ const q=make(); q.id=String(i).padStart(32,"0"); await send(q,"亂寫",Date.now()-7e5); }
    const z=make(); z.id="f".repeat(32); await send(z,"亂寫",Date.now()-7e5); const stored=async()=>(await A.historyRows()).find(r=>r.id===z.id);
    const [batch,late]=await Promise.all([A.heldEvents(),refused(claim(z,1))]), sent=batch.find(r=>r.id===z.id), kept=await stored();
    out.push(!sent || JSON.stringify(sent.row)===JSON.stringify(kept.row), kept.event.isCorrect===!late, !sent || !("appeal" in kept));
    await A.markSent(batch); const after=await stored(); out.push(JSON.stringify([after.row,after.event])===JSON.stringify([kept.row,kept.event]), !sent || after.pending===0);
    // A receipt for something else than what is stored is not one for this row.
    const y=make(); await send(y,"亂寫"); const [snap]=(await A.historyRows()).filter(r=>r.id===y.id); await claim(y,1);
    out.push(await A.markSent([snap])===0, await stored().then(async()=>(await A.historyRows()).find(r=>r.id===y.id)).then(r=>r.pending===2 && r.event.isCorrect));
    // The study record cannot be written: the answer is right already, and asking again finishes the score.
    const x=make(); await send(x,"亂寫"); const write=Storage.prototype.setItem, code=p=>p.then(()=>"",e=>e.code??"none"), mark=()=>JSON.parse(localStorage["gsat-vocabulary:v1"]).quizResults.find(r=>r.id===x.id).correctCount;
    Storage.prototype.setItem=function(key,v){ if(key==="gsat-vocabulary:v1") throw Error("full"); return write.call(this,key,v); };
    out.push(await code(claim(x,1))==="revision-unfinished", mark()===0); Storage.prototype.setItem=write; out.push((await claim(x,1)).isCorrect, mark()===1);
    // Nothing stored at all is another matter: the miss stands and can be corrected later.
    const w=make(); await send(w,"亂寫"); Storage.prototype.setItem=function(key,v){ if(key===A.marker) throw Error("full"); return write.call(this,key,v); };
    out.push(await code(claim(w,1))==="none"); Storage.prototype.setItem=write; out.push(!(await A.historyRows()).find(r=>r.id===w.id).event.isCorrect, (await claim(w,1)).isCorrect);
    // A page that still remembers the miss goes on after the correction, right or wrong.
    const R=await import("/review.js"), B=await import("/review-session.js");
    for(const typed of ["河流","大海"]) { const q=make(), river=createMeaningQuiz(bank,["u"],{}).questions.find(q=>q.english==="river"), plan=R.quizPlan({id:q.id,unitId:"u",meaningMode:true,questions:[q,river]},{});
      await e.saveQuiz(plan); await send(q,"亂寫"); const second=R.reviewEngine(createLearningData(localStorage,navigator.locks),null), old=B.resumeQuiz(await second.loadQuiz(),bank,null); await claim(q,1);
      const right=Number(typed==="河流"), {snapshot}=await second.quiz(river,typed,{sessionId:q.id,mode:"填中文",upload:false,keep:{plan:old.plan,index:1,held:true}},old.scores.get("u")).catch(e=>({snapshot:e.message}));
      out.push(snapshot.correctCount===1+right && JSON.parse(localStorage["gsat-vocabulary:v1"]).quizResults.find(r=>r.id===q.id).correctCount===1+right); await e.abandonQuiz(q.id); }
    return out`);
  check(queue.length===32 && queue.every(Boolean),"held while it can be corrected "+JSON.stringify(queue));

  // With the keyboard open the word, the box and the button are all above it.
  for(const [w,h,keyboard] of [[320,568,300],[390,844,380],[667,375,215]]) {
    await size(w,h); await go(""); await wait("document.querySelector('.unit-row')","home"); await click(".unit-row"); await wait("!document.querySelector('#unit-detail').hidden","unit");
    await js("window.confirm=()=>true"); await start(); await pause(100); await type("半"); await size(w,h-keyboard); await pause(300);
    const v=await js(`const view=visualViewport, r=[...["#question-meaning","#quiz-options input","#quiz-options button"]].map(q=>document.querySelector(q).getBoundingClientRect()); return {inner:innerHeight,scale:view.scale,off:view.offsetTop,typing:document.querySelector("#quiz-screen").classList.contains("is-typing"),height:view.height,boxes:r.map(b=>[b.top,b.bottom,b.left,b.right]),value:document.querySelector("#quiz-options input").value,focus:document.activeElement.tagName}`);
    check(v.typing && v.value==="半" && v.focus==="INPUT" && v.boxes.every(([t,b,l,r])=>t>=0 && b<=v.height && l>=0 && r<=w),`keyboard ${w}x${h} ${JSON.stringify(v)}`);
    await shot(`keyboard-${w}x${h}`); await size(w,h); await pause(150);
    check(await js(`return !document.querySelector("#quiz-screen").classList.contains("is-typing")`),"keyboard closed");
  }
}

// The same round in two tabs, and corrections that cannot be stored, all through the page.
async function exerciseMeaningTabs({send, js, go, tab}) {
  const pause=ms=>new Promise(r=>setTimeout(r,ms)), check=(v,label)=>{if(!v)throw Error("meaning tabs: "+label)};
  const person=page=>{
    const {js,send}=page, self={...page};
    self.wait=async(x,label)=>{ for(let i=0;i<250;i++){ if(await js(`return Boolean(${x})`)) return; await pause(20); }
      throw Error("meaning tabs: wait "+label+" "+await js(`return document.querySelector("#answer-error").textContent+"/"+document.querySelector("#quiz-options").textContent`)); };
    self.text=q=>js(`return document.querySelector(${JSON.stringify(q)})?.textContent??""`);
    self.click=q=>js(`const b=document.querySelector(${JSON.stringify(q)}); if(!b||b.disabled||!b.getClientRects().length) throw Error("cannot press ${q}"); b.click()`);
    self.front=()=>send("Page.bringToFront");
    self.ready=()=>self.wait(`document.querySelector("#quiz-options input")?.disabled===false`,"box");
    self.home=async()=>{ await self.front(); await page.go(""); await self.wait("document.querySelector('.unit-row')","home"); };
    self.start=async()=>{ await self.home(); await self.click(".unit-row"); await self.wait("!document.querySelector('#unit-detail').hidden","unit"); await js(`document.querySelector("#start-quiz").click()`); await self.wait("!document.querySelector('#quiz-screen').hidden","start"); await self.ready(); };
    self.resume=async place=>{ await self.home(); await self.wait(`!document.querySelector("#home .quiz-resume").hidden`,"offer"); await self.click("#home .review-resume-banner"); await self.wait("!document.querySelector('#quiz-screen').hidden","resumed"); await self.ready(); check(await self.text("#question-count")===place,"place "+place); };
    self.send=async typed=>{ await self.front(); await self.ready(); await js(`const i=document.querySelector("#quiz-options input"); i.value=${JSON.stringify(typed)}; i.dispatchEvent(new Event("input",{bubbles:true})); i.form.requestSubmit()`); };
    self.miss=async(typed="亂寫")=>{ await self.send(typed); await self.wait(`document.querySelector(".quiz-claim-choices .btn")`,"miss"); };
    self.claim=async()=>{ await self.front(); await self.click(".quiz-claim-choices .btn"); await js(`if(document.querySelector("#quiz-options").textContent.includes("你剛才寫的是")) document.querySelector(".quiz-claim-choices .btn").click()`); };
    self.right=async()=>{ await self.ready(); const at=await self.text("#question-count"), w=await self.text("#question-meaning"); await self.send({address:"地址",harvest:"收穫",river:"河流"}[w]); await self.onward(at); };
    self.onward=async at=>{ const gone=`(document.querySelector("#question-count").textContent!==${JSON.stringify(at)} || !document.querySelector("#result-screen").hidden)`;
      await self.wait(`${gone} || (!document.querySelector("#next-question").hidden && !document.querySelector("#next-question").disabled)`,"answered"); if(!await js(`return ${gone}`)) await self.click("#next-question"); await self.wait(gone,"onward"); };
    self.result=async score=>{ await self.wait("!document.querySelector('#result-screen').hidden","result"); check(await self.text("#correct-total")===score,"score "+score+" is "+await self.text("#correct-total")); };
    return self;
  };
  const words=`[["w1","address","地址；v. 處理"],["w2","harvest","收穫"],["w3","river","河流"]].map(([id,english,meaning])=>({id,unitId:"u",english,partOfSpeech:"n.",chineseMeanings:[meaning],source:{material:"s",page:null},verificationStatus:"unverified"}))`;
  const second=await tab(), voice=`{ window.voice={getVoices:()=>[],cancel(){},speaking:false,pending:false,speak(u){u.onstart?.();setTimeout(()=>u.onend?.(),10);}}; Object.defineProperty(window,"speechSynthesis",{configurable:true,value:voice}); }`;
  for(const page of [{send},second]) { await page.send("Page.addScriptToEvaluateOnNewDocument",{source:voice}); await page.send("Emulation.setFocusEmulationEnabled",{enabled:true}); }
  const A=person({send,js,go}), B=person(second);
  await go("manifest.webmanifest");
  await js(`localStorage.clear(); localStorage["gsat-vocabulary:bank:v1"]=JSON.stringify({schemaVersion:1,units:[{id:"u",name:"第一單元",textbook:"B"}],quizSettings:{wordSettings:{},excludedPairs:[]},words:${words}}); localStorage["gsat:direction"]="meaning";`);
  // What is stored for the newest round: its score and its answers in order.
  const stored=()=>js(`const {historyRows}=await import("/attempts.js"), {quizResults,mistakes}=JSON.parse(localStorage["gsat-vocabulary:v1"]), last=quizResults.at(-1), rows=(await historyRows()).filter(r=>r.event.sessionId===last.id).sort((a,b)=>a.event.order-b.event.order);
    return {score:last.correctCount+"/"+last.totalQuestions,answers:rows.map(r=>Number(r.event.isCorrect)).join(""),missed:mistakes.reduce((n,m)=>n+m.missCount,0),count:quizResults.length}`);
  const is=async(score,answers,label)=>{ const s=await stored(); check(s.score===score && s.answers===answers,label+" "+JSON.stringify(s)); return s; };

  // Corrected in the first tab after the second has gone on. The second one answers right, then wrong.
  for(const good of [true,false]) {
    await A.start(); await A.miss(); await B.resume("2 / 3"); await A.claim(); await A.wait(`document.querySelector("#quiz-options").textContent.includes("已改成答對")`,"corrected");
    await B.front(); if(good) await B.right(); else { await B.miss(); await B.onward("2 / 3"); }
    await is(good?"2/2":"1/2",good?"11":"10","second tab"); await B.right(); await B.result(good?"3 / 3":"2 / 3"); await is(good?"3/3":"2/3",good?"111":"101","both tabs");
  }
  // The second tab has answered already: the first is told that it is too late.
  const refused=async()=>{ await A.wait(`!document.querySelector("#answer-error").hidden`,"told"); const t=await A.text("#answer-error"); check(t.includes("已經不能改判") && !(await A.text("#quiz-options")).includes("已改成答對") && await js(`return !document.querySelector(".quiz-claim-choices") && !document.querySelector("#next-question").disabled`),"too late "+t); };
  await A.start(); await A.miss(); await B.resume("2 / 3"); await B.right(); await A.claim(); await refused(); await is("1/2","01","too late");
  await B.front(); await B.right(); await B.result("2 / 3"); await is("2/3","011","kept as a miss");
  // Another tab has closed it after ten minutes, and what it sends is the miss that stays.
  await A.start(); await A.miss(); await B.front(); await B.go("");
  await second.js(`const {heldEvents,historyRows}=await import("/attempts.js"), {event,row}=(await historyRows()).find(r=>r.appeal); const now=Date.now; Date.now=()=>now()+660000; await heldEvents(); Date.now=now; if((await historyRows()).some(r=>r.appeal)) throw Error("still open")`).catch(e=>{ if(!/still open/.test(e.message)) throw e; });
  const queued=await js(`return (await (await import("/attempts.js")).historyRows()).some(r=>r.appeal)`);
  const closeAll=()=>js(`const {closeAppeal,historyRows}=await import("/attempts.js"); for(const r of await historyRows()) if(r.appeal) await closeAppeal(r.id)`);
  if(queued) await closeAll(); // the test site never uploads, so the row is not in the queue
  await A.claim(); await refused(); await is("0/1","0","closed elsewhere");
  // The word "unsure" is an answer like any other.
  await A.onward("1 / 3"); await A.miss("unsure"); check((await A.text("#quiz-options")).includes("你的作答：unsure"),"typed unsure");
  // Stored as right, but the score is not: neither a miss nor the next question.
  const blocked=on=>js(`window.realSet??=Storage.prototype.setItem; Storage.prototype.setItem=${on?`function(k,v){ if(k===${JSON.stringify(on)}) throw Error("full"); return realSet.call(this,k,v); }`:"realSet"}`);
  const stuck=async()=>{ await A.wait(`document.querySelector(".quiz-claim-choices .btn")?.textContent==="再試一次" && !document.querySelector(".quiz-claim-choices .btn").disabled`,"asks to try again"); const t=await A.text("#answer-error"), at=await A.text("#question-count");
    await js(`document.querySelector("#next-question").disabled=false; document.querySelector("#next-question").click(); document.querySelector("#next-question").disabled=true`); check(t.includes("已經改成答對") && !t.includes("仍算答錯") && await A.text("#question-count")===at,"not finished "+t); };
  await blocked("gsat-vocabulary:v1"); await A.claim(); await stuck(); await A.click(".quiz-claim-choices .btn"); await stuck();
  await blocked(null); await A.click(".quiz-claim-choices .btn"); await A.wait(`document.querySelector("#quiz-options").textContent.includes("已改成答對") || document.querySelector("#question-count").textContent!=="2 / 3"`,"finished"); await is("1/2","01","finished");
  // That trouble was the last question's. The next one, closed elsewhere, is refused and lets the learner go on.
  await A.onward("2 / 3"); await A.miss(); await closeAll(); await A.claim(); await refused(); await is("1/3","010","next one closed"); await A.onward("3 / 3"); await A.result("1 / 3");
  // The same, but the page is closed instead.
  await A.start(); await A.miss(); await blocked("gsat-vocabulary:v1"); await A.claim(); await stuck(); await A.resume("2 / 3"); await is("1/1","1","after reload");
  // Nothing was stored: still a miss, and it can be corrected later.
  await A.miss(); await blocked("gsat-vocabulary:answer-redo:v1"); await A.claim(); await A.wait(`document.querySelector("#answer-error").textContent.includes("仍算答錯")`,"not stored"); check(await js(`return !document.querySelector("#next-question").disabled`),"may go on"); await is("1/2","10","miss stands");
  await blocked(null); await A.claim(); await A.wait(`document.querySelector("#quiz-options").textContent.includes("已改成答對") || document.querySelector("#question-count").textContent!=="2 / 3"`,"later"); await A.onward("2 / 3"); await A.right(); await A.result("3 / 3"); const end=await is("3/3","111","all"); check(end.missed===4,"mistakes "+JSON.stringify(end));
}

// 填中文 inside 智慧測驗, and the keys and taps around 下一題.
async function exerciseSmartTyping({send, js, go}) {
  const check=(v,label)=>{if(!v)throw Error("smart typing: "+label)}, pause=ms=>new Promise(r=>setTimeout(r,ms));
  const wait=async(x,label)=>{ for(let i=0;i<250;i++){ if(await js(`return Boolean(${x})`)) return; await pause(20); }
    throw Error("smart typing: wait "+label+" "+await js(`return ["#question-count","#answer-error","#quiz-error","#quiz-options"].map(q=>document.querySelector(q)?.textContent).join("/")`)); };
  const click=q=>js(`const b=document.querySelector(${JSON.stringify(q)}); if(!b||b.disabled||!b.getClientRects().length) throw Error("cannot press ${q}"); b.click()`);
  const size=(width,height)=>send("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:2,mobile:true});
  const shot=async name=>{ if(!process.env.SHOTS) return; await pause(200); const {data}=await send("Page.captureScreenshot",{format:"png"}); writeFileSync(join(process.env.SHOTS,name+".png"),Buffer.from(data,"base64")); };
  const key=(type,extra)=>send("Input.dispatchKeyEvent",{type,key:"Enter",code:"Enter",windowsVirtualKeyCode:13,...extra});
  const press=()=>key("keyDown",{text:"\r"}), enter=async()=>{ await press(); await key("keyUp"); };
  const text=q=>js(`return document.querySelector(${JSON.stringify(q)})?.textContent??""`), count=()=>text("#question-count");
  const plan=()=>js(`return (await import("/attempts.js")).savedQuiz(null)`);
  const rows=()=>js(`return (await (await import("/attempts.js")).historyRows()).length`);
  const answered=()=>wait(`!document.querySelector("#next-question").hidden && !document.querySelector("#next-question").disabled`,"answer");
  const gone=at=>`document.querySelector("#question-count").textContent!==${JSON.stringify(at)} || !document.querySelector("#result-screen").hidden`;
  const box=()=>wait(`document.querySelector("#quiz-options input")?.disabled===false`,"box");
  const type=async t=>{ await box(); await js(`document.querySelector("#quiz-options input").focus()`); await send("Input.insertText",{text:t}); };
  await send("Page.addScriptToEvaluateOnNewDocument",{source:`{ const voice={getVoices:()=>[],cancel(){},speaking:false,pending:false,speak(u){u.onstart?.();setTimeout(()=>u.onend?.(),20);}}; Object.defineProperty(window,"speechSynthesis",{configurable:true,value:voice}); window.confirm=()=>true; }`});
  await send("Emulation.setFocusEmulationEnabled",{enabled:true}); await size(390,844); await send("Emulation.setTouchEmulationEnabled",{enabled:true});
  // Every meaning was right on one day, 處理 on two. "fresh" has never been asked.
  await go("manifest.webmanifest");
  await js(`localStorage.clear(); const words=[["address","地址；v. 處理；v. 演講"],["harvest","收穫"],["river","河流"],["garden","花園"],["bridge","橋"],["pencil","鉛筆"],["apple","蘋果"],["fresh","新人"]];
    const bank={schemaVersion:1,units:[{id:"u",name:"第一單元",textbook:"B"}],quizSettings:{wordSettings:{},excludedPairs:[]},words:words.map(([english,meaning])=>({id:english,unitId:"u",english,partOfSpeech:"n.",chineseMeanings:[meaning],source:{material:"s",page:null},verificationStatus:"unverified"}))};
    localStorage["gsat-vocabulary:bank:v1"]=JSON.stringify(bank); localStorage["gsat:direction"]="adaptive"; localStorage["gsat:auto"]="true";
    const {createLearningData}=await import("/learning-data.js"),{reviewEngine}=await import("/review.js"),{createMeaningQuiz}=await import("/meaning-quiz.js"), e=reviewEngine(createLearningData(localStorage,navigator.locks),null);
    let n=0; for(const q of createMeaningQuiz(bank,["u"],{}).questions) for(const t of q.english==="fresh"?[]:[...q.targets,...q.targets.filter(t=>t.meaning==="處理")]) { const id="d"+(++n);
      await e.quiz({...q,id},t.meaning,{sessionId:id,mode:"填中文",now:Date.now()-86400000*(20-n),upload:false},{id,unitId:"u",totalQuestions:0,correctCount:0}); }`);
  const open=async()=>{ await go(""); await wait("document.querySelector('.unit-row')","home"); await click(".unit-row"); await wait("!document.querySelector('#unit-detail').hidden","unit"); };
  // Starts again until the round has the wanted shape: the places are drawn.
  let unfamiliar="fresh";
  const start=async(want,label)=>{ for(let i=0;i<60;i++) { await open(); const old=(await plan())?.id; await js(`document.querySelector("#start-quiz").click()`); await wait("!document.querySelector('#quiz-screen').hidden","start");
      await wait(`(await (await import("/attempts.js")).savedQuiz(null))?.id!==${JSON.stringify(old)}`.replace("(await (await","(await (await"),"saved"); const p=await plan();
      const typed=p.questions.map(q=>q.skill==="meaning"); check(typed.length===8 && typed.filter(Boolean).length<=2 && !typed.some((t,i)=>t&&typed[i+1]) && !p.questions.some((q,i)=>typed[i]&&q.english===unfamiliar) && p.version===(typed.some(Boolean)?3:1),"plan "+JSON.stringify(p.questions.map(q=>q.english+q.skill)));
      if(want(p.questions)) return p; } throw Error("smart typing: no round "+label); };
  const at=i=>`${i+1} / 8`;
  // Answers a question of another kind. Right ones go on by themselves.
  const plain=async(q,i,right=true)=>{ await wait(`document.querySelector("#question-count").textContent===${JSON.stringify(at(i))}`,"place "+i);
    if(q.skill==="spelling") { await type(right?q.english:"nope"); await enter(); } else await js(`document.querySelectorAll("#quiz-options .quiz-option")[${q.options.findIndex(o=>o.isCorrect===right)}].click()`);
    if(!right) { await answered(); await click("#next-question"); } await wait(gone(at(i)),"goes on by itself "+q.skill); };
  const own=(q,t)=>q.english==="address"?t:q.meaning;

  // The word with three meanings, asked for one of them and answered with 處理.
  let p=await start(qs=>qs.slice(1,7).some(q=>q.skill==="meaning"&&q.english==="address"&&q.meaning!=="處理") && qs.filter(q=>q.skill==="meaning").length===2,"with address");
  const order=p.questions.map(q=>q.id+q.skill).join(); let held=null, tapped=false;
  for(let i=0;i<8;i++) {
    const q=p.questions[i]; if(q.skill!=="meaning") { await plain(q,i); continue; }
    check((await text("#quiz-mode"))==="智慧測驗 · 填中文" && !(await text("#quiz-coverage")).includes("義"),"label "+await text("#quiz-mode")+await text("#quiz-coverage"));
    if(q.english==="address") {
      // Left and opened again: the same kinds in the same order.
      await open(); await wait("!document.querySelector('#unit-detail .quiz-resume').hidden","offer"); await click("#unit-detail .review-resume-banner"); await wait("!document.querySelector('#quiz-screen').hidden","again");
      check((await plan()).questions.map(q=>q.id+q.skill).join()===order && await count()===at(i),"same round after reload");
      await type("處理"); const before=await rows();
      // Enter is held: it sends the answer and nothing more.
      await press(); for(let k=0;k<25;k++) { await pause(30); await key("rawKeyDown",{autoRepeat:true}); await key("char",{text:"\r",autoRepeat:true}); } await key("keyUp");
      await answered(); held=await js(`const e=(await (await import("/attempts.js")).historyRows()).find(r=>r.id===${JSON.stringify(q.id)}); return [e.event.meaning,e.event.isCorrect,e.row[3],e.event.evidence===undefined]`);
      check(await rows()===before+1 && await count()===at(i) && held.join()==="處理,true,自適應,true","held Enter "+held);
      await pause(3000); const shown=await text("#quiz-options"); check(await count()===at(i) && shown.includes("答對了：v.處理") && shown.includes(q.meaning) && await js("return document.activeElement.id")==="next-question" && await js("return scrollY")===0,"waits "+shown);
      // The button is in sight without scrolling, at every size, also with a keyboard over the page.
      for(const [w,h,keyboard] of [[320,568,0],[390,844,0],[667,375,0],[320,568,253],[390,844,336],[667,375,162]]) for(const font of [100,200]) {
        const label=`${w}x${h}-${keyboard} ${font}`;
        await size(w,h-keyboard); await js(`document.documentElement.style.fontSize="${font}%"; scrollTo(0,0)`); await pause(200);
        const see=await js(`const r=document.querySelector("#next-question").getBoundingClientRect(), list=document.querySelector(".quiz-meanings"), hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2); list.scrollIntoView({block:"start"}); const l=list.getBoundingClientRect(); scrollTo(0,0);
          return {ok:r.top>=0&&r.bottom<=innerHeight+.5&&r.left>=0&&r.right<=innerWidth&&r.height>=44&&hit?.id==="next-question",wide:document.documentElement.scrollWidth-innerWidth,list:l.top<innerHeight,bar:document.querySelector(".quiz-actions").offsetHeight/innerHeight,r:[r.top,r.bottom,innerHeight]}`);
        check(see.ok && see.wide<=0 && see.list && see.bar<(keyboard?.5:.25),`button ${label} ${JSON.stringify(see)}`); await shot(`smart-right-${w}x${h}${keyboard?"-keyboard":""}-${font}`);
      }
      await js("document.documentElement.style.fontSize=''"); await size(390,844); await pause(150);
      // Two quick taps: one question further, and the next one is not answered.
      const r=await js(`scrollTo(0,0); const r=document.querySelector("#next-question").getBoundingClientRect(); return [r.left+r.width/2,r.top+r.height/2]`), now=await rows();
      for(const clickCount of [1,2]) for(const type of ["mousePressed","mouseReleased"]) await send("Input.dispatchMouseEvent",{type,x:r[0],y:r[1],button:"left",clickCount}); tapped=true;
      await pause(300); check(await count()===at(i+1) && await rows()===now,"double tap "+await count()); await pause(150);
    } else {
      // With large text on a small phone the verdict is brought into sight, above the button.
      await size(320,568); await js(`document.documentElement.style.fontSize="200%"`); await type("亂寫"); await enter(); await answered(); await pause(100);
      const verdict=await js(`const r=document.querySelector(".quiz-spelling-feedback strong").getBoundingClientRect(), y=scrollY, bar=document.querySelector(".quiz-actions").getBoundingClientRect().top; await new Promise(r=>setTimeout(r,300)); return {ok:r.top>=0&&r.bottom<=bar&&scrollY===y,r:[r.top,r.bottom,bar,y,scrollY]}`);
      check(verdict.ok,"verdict in sight "+JSON.stringify(verdict)); await shot("smart-miss-320x568-200"); await js(`document.documentElement.style.fontSize=""`); await size(390,844); await pause(100);
      check((await text("#quiz-options")).includes("正確意思") && await text("#quiz-said")!=="","miss"); await click(".quiz-claim-choices .btn");
      await wait(`document.querySelector("#quiz-options").textContent.includes("已改成答對")`,"claimed"); await pause(700); check(await count()===at(i),"stays after the correction");
      await enter(); await wait(gone(at(i)),"Enter goes on"); check(i===7 || await count()===at(i+1),"one question "+await count());
    }
  }
  check(held && tapped,"address was asked"); await wait("!document.querySelector('#result-screen').hidden","result"); check(await text("#correct-total")==="8 / 8" && await text("#result-title")==="智慧測驗完成","all right "+await text("#correct-total"));
  // 處理 has its third day and is listed. The meaning that was asked for is not.
  await wait("!document.querySelector('#result-adaptive-section').hidden","levels"); const list=await text("#result-adaptive-list"); check(list.includes("v. 處理Lv2 → Lv3") && (list.match(/address/g)??[]).length===1,"levels "+list);
  check(await js(`const {quizResults,mistakes}=JSON.parse(localStorage["gsat-vocabulary:v1"]); return quizResults.at(-1).correctCount===8 && quizResults.at(-1).totalQuestions===8 && !mistakes.some(m=>m.missCount)`),"score");

  // A typed miss as the last question: the usual button, one result, and the practice asks for that sense.
  // By now every meaning has had three right days, so any of them may be typed.
  unfamiliar=null; await js(`const {createLearningData}=await import("/learning-data.js"),{reviewEngine}=await import("/review.js"),{createMeaningQuiz}=await import("/meaning-quiz.js"), e=reviewEngine(createLearningData(localStorage,navigator.locks),null), bank=JSON.parse(localStorage["gsat-vocabulary:bank:v1"]);
    let n=0; for(const q of createMeaningQuiz(bank,["u"],{}).questions) for(const t of q.targets) for(const day of [40,41]) { const id="e"+(++n); await e.quiz({...q,id},t.meaning,{sessionId:id,mode:"填中文",now:Date.now()-86400000*day,upload:false},{id,unitId:"u",totalQuestions:0,correctCount:0}); }`);
  p=await start(qs=>qs[7].skill==="meaning","ending typed"); for(let i=0;i<7;i++) { const q=p.questions[i]; if(q.skill!=="meaning") await plain(q,i); else { await type(q.meaning); await enter(); await answered(); await click("#next-question"); } }
  const last=p.questions[7]; await type("亂寫"); await enter(); await answered(); check(await text("#next-question")==="下一題" && await count()===at(7),"last question"); await shot("smart-last");
  await click("#next-question"); await wait("!document.querySelector('#result-screen').hidden","end"); check(await text("#correct-total")==="7 / 8","one missed"); await click("#result-drill-mistakes");
  await wait("!document.querySelector('#quiz-screen').hidden","practice"); const session=await js(`const {createLearningData}=await import("/learning-data.js"),{senseReviewEngine}=await import("/review.js"); return senseReviewEngine(createLearningData(localStorage,navigator.locks),null).activeSession()`);
  check(session.questions.length===1 && session.questions[0].senseId===last.senseId && session.mode==="drill","practice "+JSON.stringify(session.questions.map(q=>q.meaning)));

  // The same round in two tabs: a correction made here counts there, and comes too late once the other has gone on.
  const tabs=await js(`const {createLearningData}=await import("/learning-data.js"),R=await import("/review.js"),{meaningForSense}=await import("/meaning-quiz.js"), bank=JSON.parse(localStorage["gsat-vocabulary:bank:v1"]), out=[], kinds=new Map();
    const engines=()=>{ const d=createLearningData(localStorage,navigator.locks); return {word:R.reviewEngine(d,null),sense:R.senseReviewEngine(d,null)}; }, a=engines(), b=engines(); await a.sense.abandon();
    for(const first of ["claim","answer"]) for(const good of [true,false]) {
      const made=await a.sense.plan(bank,{unitIds:["u"]}), [x,y]=made.questions, pick=y.skill==="spelling"?good?y.english:"no":y.options.findIndex(o=>o.isCorrect===good), q=meaningForSense(bank,{kinds})(x), id="t"+first+good, plan=R.quizPlan({id,unitId:"u",adaptive:true,senseMode:true,mixed:null,questions:[q,y]},{});
      await a.word.saveQuiz(plan,(await a.word.loadQuiz())?.plan.id); const context=index=>({sessionId:id,mode:"自適應",kinds,keep:{plan,index,held:index>0}}), zero={id,unitId:"u",totalQuestions:0,correctCount:0};
      await a.word.quiz(q,"亂寫",context(0),zero); const stale={...zero,totalQuestions:1}; // what the other tab remembers
      const claim=()=>a.word.claimMeaning(q,q.missed,{sessionId:id,resultId:id}).then(e=>e.isCorrect,e=>e.code), answer=()=>b.sense.quiz(y,pick,context(1),stale);
      let r,c; if(first==="claim") { c=await claim(); r=await answer(); } else { r=await answer(); c=await claim(); }
      const result=JSON.parse(localStorage["gsat-vocabulary:v1"]).quizResults.find(r=>r.id===id), want=(first==="claim"?1:0)+Number(good);
      out.push(c===(first==="claim"?true:"appeal-closed") && r.snapshot.correctCount===want && result.correctCount===want && result.totalQuestions===2 && r.answers.length===1); }
    return out`);
  check(tabs.length===4 && tabs.every(Boolean),"two tabs "+tabs);
}

// 下一題 after a typed meaning, then a quick tap: on the same spot it is a double tap and does
// nothing, anywhere else it is an answer. With a mouse, a finger and the keyboard.
async function exerciseNextTap({send, js, go}) {
  const check=(v,label)=>{if(!v)throw Error("next tap: "+label)}, pause=ms=>new Promise(r=>setTimeout(r,ms));
  const wait=async(x,label)=>{ for(let i=0;i<250;i++){ if(await js(`return Boolean(${x})`)) return; await pause(20); } throw Error("next tap: wait "+label+" "+await js(`return document.querySelector("#question-count").textContent+document.querySelector("#quiz-options").textContent`)); };
  const taps={
    mouse:async([x,y],clickCount=1)=>{ for(const type of ["mousePressed","mouseReleased"]) await send("Input.dispatchMouseEvent",{type,x,y,button:"left",clickCount}); },
    touch:async([x,y])=>{ await send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x,y}]}); await send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]}); }};
  const key=async(name,code,text)=>{ await send("Input.dispatchKeyEvent",{type:"keyDown",key:name,code:name===" "?"Space":name,windowsVirtualKeyCode:code,text}); await send("Input.dispatchKeyEvent",{type:"keyUp",key:name,code:name===" "?"Space":name,windowsVirtualKeyCode:code}); };
  const center=q=>js(`const r=document.querySelector(${JSON.stringify(q)}).getBoundingClientRect(); return [r.left+r.width/2,r.top+r.height/2]`);
  const count=()=>js(`return Number(document.querySelector("#question-count").textContent.split(" /")[0])`);
  const rows=()=>js(`return (await (await import("/attempts.js")).historyRows()).map(r=>r.id)`);
  await send("Page.addScriptToEvaluateOnNewDocument",{source:`{ const voice={getVoices:()=>[],cancel(){},speaking:false,pending:false,speak(u){u.onstart?.();setTimeout(()=>u.onend?.(),20);}}; Object.defineProperty(window,"speechSynthesis",{configurable:true,value:voice});
    window.clicks=[]; addEventListener("click",e=>{ if(e.isTrusted) clicks.push({at:performance.now(),detail:e.detail,on:e.target.closest("button")?.id||e.target.closest("button")?.className||""}); },true); }`});
  await send("Emulation.setFocusEmulationEnabled",{enabled:true}); await send("Emulation.setDeviceMetricsOverride",{width:390,height:844,deviceScaleFactor:2,mobile:true}); await send("Emulation.setTouchEmulationEnabled",{enabled:true});
  await go("manifest.webmanifest");
  await js(`localStorage.clear(); const digits="甲乙丙丁戊己庚辛壬癸", words=Array.from({length:32},(_,i)=>({id:"w"+i,unitId:"u",english:"zo"+String.fromCharCode(97+i%26,97+Math.floor(i/26))+"ka",partOfSpeech:"n.",chineseMeanings:["物"+[...String(i)].map(d=>digits[d]).join("")],source:{material:"s",page:null},verificationStatus:"unverified"}));
    localStorage["gsat-vocabulary:bank:v1"]=JSON.stringify({schemaVersion:1,units:[{id:"u",name:"第一單元",textbook:"B"}],quizSettings:{wordSettings:{},excludedPairs:[]},words}); localStorage["gsat:direction"]="adaptive"; localStorage["gsat:auto"]="true";`);
  await go(""); await wait("document.querySelector('.unit-row')","home"); await js(`document.querySelector(".unit-row").click()`); await wait("!document.querySelector('#unit-detail').hidden","unit");
  await js(`document.querySelector("#start-quiz").click()`); await wait("!document.querySelector('#quiz-screen').hidden","start"); await js(`document.querySelector("#leave-quiz").click()`);
  // A saved round in which every second question is typed.
  await js(`const {createLearningData}=await import("/learning-data.js"),R=await import("/review.js"),{meaningForSense}=await import("/meaning-quiz.js"), d=createLearningData(localStorage,navigator.locks), word=R.reviewEngine(d,null), sense=R.senseReviewEngine(d,null), bank=JSON.parse(localStorage["gsat-vocabulary:bank:v1"]), kinds=new Map();
    const made=await sense.plan(bank,{unitIds:["u"]}), typed=meaningForSense(bank,{kinds}), questions=made.questions.map((q,i)=>i%2?typed(q):q);
    const plan=R.quizPlan({id:"taps",unitId:"u",adaptive:true,senseMode:true,mixed:null,questions,insights:{},mix:null},{title:"第一單元",mode:"智慧測驗",coverage:"",direction:"adaptive"});
    if(!await word.saveQuiz(plan,(await word.loadQuiz())?.plan.id)) throw Error("not saved"); const [q]=questions;
    await sense.quiz(q,q.options.findIndex(o=>o.isCorrect),{sessionId:"taps",mode:"自適應",kinds,keep:{plan,index:0,held:false}},{id:"taps",unitId:"u",totalQuestions:0,correctCount:0});`);
  await go(""); await wait(`document.querySelector("#home .quiz-resume")?.hidden===false`,"offer"); await js(`document.querySelector("#home .review-resume-banner").click()`); await wait("!document.querySelector('#quiz-screen').hidden","resumed");
  const questions=await js(`return (await (await import("/attempts.js")).savedQuiz(null)).questions.map(q=>({id:q.id,skill:q.skill,meaning:q.meaning}))`);
  const typeAnswer=async at=>{ check(await count()===at+1 && questions[at].skill==="meaning","typed question "+at); await wait(`document.querySelector("#quiz-options input")?.disabled===false`,"box"); await js(`document.querySelector("#quiz-options input").focus()`); await send("Input.insertText",{text:questions[at].meaning}); await key("Enter",13,"\r");
    await wait(`!document.querySelector("#next-question").hidden && !document.querySelector("#next-question").disabled`,"typed answer"); await pause(60); };
  // Whatever came of the option, on to the next typed question.
  const onward=async at=>{ await wait(`document.querySelector("#question-count").textContent.startsWith("${at+2} /") || !document.querySelector("#next-question").hidden`,"option answered"); if(await count()===at+1) await js(`document.querySelector("#next-question").click()`); await wait(`document.querySelector("#question-count").textContent.startsWith("${at+2} /")`,"past the option"); };
  const gap=()=>js(`const [a,b]=clicks.slice(-2); return b.at-a.at`), delays=[];
  let at=1, option=null;
  // Where the options are, from a first slow one.
  await typeAnswer(at); await js(`document.querySelector("#next-question").click()`); await pause(200); option=await center(".quiz-option"); const unsure=await center("#unsure-answer"); await taps.mouse(option); await onward(at+1); at+=2;
  for(const kind of ["mouse","touch"]) for(const delay of [50,150,256,315]) {
    await typeAnswer(at); const next=await center("#next-question"), before=await rows(), from=performance.now();
    check(Math.hypot(next[0]-option[0],next[1]-option[1])>60,"another spot"); await taps[kind](next); await pause(Math.max(0,delay-(performance.now()-from))); await taps[kind](option);
    await wait(`(await (await import("/attempts.js")).historyRows()).length===${before.length+1}`.replace("(await (await","(await (await"),`${kind} ${delay} is an answer`); const ms=await gap(), fresh=(await rows()).filter(id=>!before.includes(id));
    check(fresh.join()===questions[at+1].id && ms<350,`${kind} ${delay} ${ms} ${fresh}`); delays.push(Math.round(ms)); await onward(at+1); at+=2;
  }
  // 下一題 exactly where the next question has an option, then where it has 不確定.
  const place=([x,y])=>js(`document.querySelector("#put")?.remove(); const s=document.createElement("style"); s.id="put"; s.textContent="#next-question{position:fixed!important;left:${x-50}px;top:${y-22}px;width:100px;z-index:9}"; document.head.append(s)`);
  for(const [spot,name] of [[option,"quiz-option"],[unsure,"unsure-answer"]]) for(const kind of ["mouse","touch"]) {
    await typeAnswer(at); await place(spot); const before=(await rows()).length, tries=kind==="mouse"?4:3;
    // Shaky, and more than twice.
    for(let n=1;n<=tries;n++) { await taps[kind]([spot[0]+(n%2?0:6),spot[1]-(n%2?0:5)],n); await pause(110); }
    const seen=await js(`return clicks.slice(-${tries-1}).map(c=>c.on)`); check(seen.every(on=>on.includes(name)),`${kind} lands on ${name} ${seen}`);
    check((await rows()).length===before && await count()===at+2,`${kind} double tap over ${name}`);
    await pause(400); await taps[kind](spot); await wait(`(await (await import("/attempts.js")).historyRows()).length===${before+1}`.replace("(await (await","(await (await"),"a later tap there counts"); await js(`document.querySelector("#put").remove()`); await onward(at+1); at+=2;
  }
  // A key press on an option has no place of its own, so it counts at once, also there.
  await typeAnswer(at); await place(option); const before=(await rows()).length; await taps.mouse(option); await js(`document.querySelector(".quiz-option").focus()`); await key(" ",32," ");
  await wait(`(await (await import("/attempts.js")).historyRows()).length===${before+1}`.replace("(await (await","(await (await"),"space on an option"); const last=await js("return clicks.at(-1)"); check(last.detail===0 && await gap()<350,"keyboard click "+JSON.stringify(last));
  console.log("Chrome taps elsewhere after 下一題, mouse then touch, ms:",delays.join());
}

// Hands the page to `drive` through the DevTools protocol.
async function attach(chrome, base, drive) {
  const address=await new Promise((resolve,reject)=>{ let text=""; chrome.once("exit",()=>reject(Error("Chrome closed")));
    chrome.stderr.on("data",d=>{ text+=d; const m=text.match(/ws:\/\/\S+/); if(m) resolve(m[0]); }); });
  const host="http://"+new URL(address).host, page=(await (await fetch(host+"/json")).json()).find(t=>t.type==="page"), open=[];
  // A second page of the same browser shares its storage, as two tabs do.
  const tab=async()=>{ const other=await connect(await (await fetch(host+"/json/new?about:blank",{method:"PUT"})).json(),base); open.push(other); return other; };
  try { const first=await connect(page,base); open.push(first); await drive({...first,tab}); } finally { for(const {close} of open) close(); }
}
async function connect(page, base) {
  const socket=new WebSocket(page.webSocketDebuggerUrl); await once(socket,"open");
  let last=0, loaded; const waiting=new Map();
  socket.onmessage=({data})=>{ const m=JSON.parse(data); if(m.method==="Page.loadEventFired") loaded?.();
    const call=waiting.get(m.id); if(!call) return; waiting.delete(m.id); m.error?call.reject(Error(m.error.message)):call.resolve(m.result); };
  const send=(method,params={})=>new Promise((resolve,reject)=>{ waiting.set(++last,{resolve,reject}); socket.send(JSON.stringify({id:last,method,params})); });
  const js=async code=>{ const r=await send("Runtime.evaluate",{expression:`(async()=>{${code}})()`,awaitPromise:true,returnByValue:true});
    if(r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description??"page error"); return r.result.value; };
  const go=async path=>{ const done=new Promise(r=>{loaded=r;}); await send("Page.navigate",{url:base+path}); await done; };
  await send("Page.enable");
  return {send,js,go,close:()=>socket.close()};
}

// These follow option buttons through 智慧測驗, so there no question asks to type the meaning.
// That part has a scenario of its own, and the replay scenario meets both.
const assetHash=data=>createHash("sha256").update(data).digest("hex");
const optionsOnly=()=>[exercise,exerciseResultDrill];
async function run(scenario, drive, limit=30000) {
  const profile=mkdtempSync(join(tmpdir(),"gsat-browser-"));
  const done=Promise.withResolvers();
  let offline=false, swBumped=false, filesBroken=false, appStale=false, polyContentJson=null;
  const server=createServer((req,res)=>{
    const url=new URL(req.url,"http://localhost");
    if(url.pathname==="/test"){
      res.setHeader("Content-Type","text/html; charset=utf-8");
      return res.end('<body><script type="module">('+scenario.toString()+')().then(t=>fetch("/pass?ms="+t),e=>fetch("/error?m="+encodeURIComponent(e.stack)))</script>');
    }
    if(url.pathname==="/pass" || url.pathname==="/error"){
      res.end(); return url.pathname==="/pass"?done.resolve(url.searchParams.get("ms")):done.reject(Error(url.searchParams.get("m")));
    }
    if(url.pathname==="/bump-sw"){swBumped=true;filesBroken=url.searchParams.has("broken");appStale=url.searchParams.has("stale");res.end();return;}
    if(url.pathname==="/poly-content"){
      const eng=url.searchParams.get("eng")||"alpha";
      offline=false;
      polyContentJson=JSON.stringify({
        schemaVersion:1,
        approved:[
          {wordId:"w0",externalId:"ext-s0",senseId:null,pos:"n.",meaningZh:"義0",exampleIds:["ex0"],importance:null,source:"test"},
          {wordId:"w0",externalId:"ext-s1",senseId:null,pos:"n.",meaningZh:"別義0",exampleIds:["ex1"],importance:null,source:"test"},
        ],
        entries:{w0:{examples:{
          ex0:{sentence:`Write your ${eng} here.`,translation:"不應洩露的翻譯",senseId:"ext-s0",quizAllowed:true},
          ex1:{sentence:`Read the ${eng} aloud.`,translation:"不應洩露的翻譯二",senseId:"ext-s1",quizAllowed:true},
        }}},
      });
      res.end();return;
    }
    if(url.pathname==="/offline"){offline=true;res.end();return;}
    if(offline){res.writeHead(503).end();return;}
    // As the DEV site refuses: with no-store, Chrome counts every unread one against the installing worker.
    if(filesBroken && /^\/(?:style\.css|(?:study|sheets|attempts|tab-swipe)\.js)$/.test(url.pathname)){res.writeHead(503,{"Cache-Control":"no-store"}).end("DEV asset unavailable");return;}
    const file=url.pathname==="/"?"index.html":url.pathname.slice(1);
    if(!/^(?:[\w-]+\.js|index\.html|style\.css|manifest\.webmanifest|icons\/[\w-]+\.png|data\/[\w-]+\.json)$/.test(file)){
      res.writeHead(404).end();return;
    }
    try {
      res.setHeader("Content-Type",({js:"text/javascript",html:"text/html",css:"text/css",png:"image/png"})[file.split(".").pop()]??"application/json");
      if(file==="data/study-content.json" && polyContentJson) return res.end(polyContentJson);
      let content=readFileSync(new URL(file,app));
      if(file==="app.js" && appStale) content+="\n// previous release\n";
      if(optionsOnly().includes(scenario) && (file==="adaptive-config.js" || file==="sw.js")) {
        const config=readFileSync(new URL("adaptive-config.js",app)), none=Buffer.from(config.toString().replace("typedEvery: 4","typedEvery: Infinity"));
        if(config.equals(none)) throw Error("typedEvery has moved");
        content=file==="sw.js" ? Buffer.from(content.toString().replace(assetHash(config),assetHash(none))) : none;
      }
      if(file==="sw.js" && swBumped) content=content.toString("utf8").replace(/shell-r\d+/,"$&-next")+"\n// bumped\n";
      res.end(content);
    }catch{res.writeHead(404).end();}
  });
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  const chrome=spawn(process.env.CHROME??"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    ["--headless","--disable-background-networking","--no-first-run","--user-data-dir="+profile,
      ...drive?["--remote-debugging-port=0","about:blank"]:["http://127.0.0.1:"+server.address().port+"/test"]],
    {stdio:["ignore","ignore",drive?"pipe":"ignore"]});
  chrome.on("error",done.reject);
  if(drive) attach(chrome,"http://127.0.0.1:"+server.address().port+"/",drive).then(done.resolve,done.reject);
  const timeout=setTimeout(()=>done.reject(Error("Browser timeout")),limit);
  try { return await done.promise; }
  finally {
    clearTimeout(timeout);server.close();server.closeAllConnections();
    if(chrome.pid && chrome.exitCode===null){chrome.kill();await once(chrome,"exit");}
    rmSync(profile,{recursive:true,force:true,maxRetries:3});
  }
}

// `meaning`, `smart`, `taps`, `main`, `replay` or `drill` runs that part alone. SHOTS names an existing folder for its screenshots.
const meaningParts=async()=>{ const parts=await Promise.allSettled([run(null,exerciseTypeMeaning,60000),run(null,page=>exerciseTypeMeaning(page,true),60000)]).then(async parts=>[...parts,...await Promise.allSettled([run(null,exerciseMeaningTabs,60000),run(null,exerciseSmartTyping,90000)]),...await Promise.allSettled([run(null,exerciseNextTap,60000)])]);
  for(const part of parts) if(part.status==="rejected") throw part.reason; };
const alone={taps:()=>run(null,exerciseNextTap,60000), smart:()=>run(null,exerciseSmartTyping,90000), main:()=>run(exercise,undefined,60000), replay:()=>run(exerciseReplay), drill:()=>run(exerciseResultDrill,undefined,60000)}[process.argv[2]];
if(alone) { const value=await alone(); console.log("PASS Chrome "+process.argv[2],value??""); process.exit(); }
if(process.argv[2]==="meaning") { await meaningParts(); console.log("PASS Chrome type meaning"); process.exit(); }
// At most two browsers at once: the first scenario is sensitive to a busy machine.
const second=run(exerciseReviewRefresh);
const third=second.catch(()=>{}).then(()=>run(exerciseReplay));
// Only the whole takes longer on a busy machine. Every limit inside, as for speech, stays the same.
const first=run(exercise,undefined,60000);
const fourth=third.catch(()=>{}).then(()=>run(exerciseReviewSheets));
const fifth=first.catch(()=>{}).then(()=>run(exerciseResultDrill,undefined,60000));
const sixth=fourth.catch(()=>{}).then(()=>run(null,exerciseTouchLayout));
const seventh=fifth.catch(()=>{}).then(()=>run(null,exerciseLevelGuide));
const [main, refresh, replay, sheets, drill, touch, guide, meaning]=await Promise.allSettled([first,second,third,fourth,
  fifth,sixth,seventh,Promise.allSettled([sixth,seventh]).then(meaningParts)]);
if(main.status==="fulfilled") {
  console.log("Chrome simulated speech to next question (end, stale pending) ms:", main.value);
  console.log("PASS Chrome upgrade, mastery filters, cross-tab refresh, review, reload, spelling, recovery, concurrency, restore, SW offline weak mode");
}
if(refresh.status==="fulfilled") console.log("PASS Chrome review refresh: 100 rows in place, focus, scroll, other tab, stale buttons, new day, bank, filters, read failure");
if(replay.status==="fulfilled") console.log("PASS Chrome replay: every quiz type, no early answer, repeat, one step, no leftover sound; next question after speech, after en-zh ms:", replay.value);
if(sheets.status==="fulfilled") console.log("PASS Chrome review sheets: focus, dismissal, separate filters, modes, resume, menu, sizes; first word at px:", sheets.value);
if(drill.status==="fulfilled") console.log("PASS Chrome result practice: ordinary mistakes, phrases, over an older review, left out words named; every early end asks first");
if(touch.status==="fulfilled") console.log("PASS Chrome as a phone: swipe right keeps the page width, home opens without a jump, back to the same place, options keep their size");
if(guide.status==="fulfilled") console.log("PASS Chrome level guide at 320px: home, review, card, settings, never by itself, nothing behind it moves");
if(meaning.status==="fulfilled") console.log("PASS Chrome type meaning: input method, sizes, keyboard, every answer waits, correction kept once, resume, unsure; inside the smart quiz: held Enter, double tap, sizes, reload, levels, practice, two tabs; a quick tap elsewhere counts, one on the same spot does not");
for(const result of [main,refresh,replay,sheets,drill,touch,guide,meaning]) if(result.status==="rejected") { console.error("FAIL",result.reason); process.exitCode=1; }
process.exit(); // everything above has ended
