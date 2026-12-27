import test from "node:test";
import assert from "node:assert/strict";

async function setup(t) {
  const controls = {};
  const listeners = {};
  globalThis.document = {querySelector: id => controls[id] ??= {},
    addEventListener: (name, fn) => { listeners[name]=fn; }};
  globalThis.localStorage = {getItem: () => "true"};
  globalThis.SpeechSynthesisUtterance = class {};
  const synth = globalThis.speechSynthesis = {
    getVoices: () => [{lang:"en-US", localService:true}],
    speaking:false, pending:false, speak(u) { this.player = u; }, cancel() {}
  };
  t.after(() => {
    delete globalThis.document;
    delete globalThis.localStorage;
    delete globalThis.SpeechSynthesisUtterance;
    delete globalThis.speechSynthesis;
  });
  t.mock.timers.enable({apis:["Date","setTimeout","setInterval"]});
  const {play, stopSpeech, startSpeech, finishSpeech, speechLimit} = await import("../pronunciation.js?" + encodeURIComponent(t.name));
  const tick = async ms => { t.mock.timers.tick(ms); await Promise.resolve(); };
  return {play, stopSpeech, startSpeech, finishSpeech, speechLimit, synth, tick, listeners, status:controls["#speech-status"]};
}

test("quiz advances once immediately after speech goes idle without end notification", async t => {
  const {play, synth, tick, status} = await setup(t);
  let advances = 0;
  const result = play("apple", () => advances++);
  await tick(500);
  synth.speaking = true;
  synth.player.onstart?.();
  await tick(1000);
  assert.equal(advances, 0);
  synth.speaking = false;
  await tick(50);
  assert.equal(advances, 1);
  synth.player.onerror?.();
  await tick(8000);
  await result;
  assert.equal(status.textContent, "");
  assert.equal(advances, 1);
});

test("observed speech without start or end events avoids false failure", async t => {
  const {play, synth, tick, status} = await setup(t);
  const result = play("test", null);
  synth.speaking = true;
  await tick(500);
  synth.speaking = false;
  await tick(200);
  await tick(7500);
  await result;
  assert.equal(status.textContent, "");
});

test("quiz still reports speech that never starts", async t => {
  const {play, tick, status} = await setup(t);
  const result = play("test", null);
  await tick(7500);
  await result;
  assert.match(status.textContent, /無法播放/);
});

test("cancelled speech cannot advance on a late end event", async t => {
  const {play, stopSpeech, synth, tick, status} = await setup(t);
  let advances = 0;
  const result = play("test", () => advances++);
  synth.speaking = true;
  await tick(300);
  stopSpeech();
  synth.speaking = false;
  synth.player.onend?.();
  await tick(8000);
  await result;
  assert.equal(advances, 0);
  assert.equal(status.textContent, "");
});

test("a stuck speaking flag after start cannot block a short quiz word indefinitely", async t => {
  const {play, synth, tick, status} = await setup(t);
  let advances = 0;
  const result = play("test", () => advances++);
  synth.speaking = true;
  synth.player.onstart?.();
  await tick(1800);
  assert.equal(advances, 1);
  await result;
  assert.equal(status.textContent, "");
});

test("speech may finish while the quiz answer is still saving and advances immediately", async t => {
  const {startSpeech, finishSpeech, synth, tick, status} = await setup(t);
  let advances = 0;
  const handle = startSpeech("test");
  synth.player.onstart?.();
  await tick(600);
  const result = finishSpeech(handle, () => advances++);
  await result;
  assert.equal(advances, 1);
  assert.equal(status.textContent, "");
});

test("a missing speech start cannot stall a correct answer for seconds", async t => {
  const {play, synth, tick, status} = await setup(t);
  let advances = 0;
  const result = play("apple", () => advances++);
  await tick(1200);
  assert.equal(advances, 1);
  assert.match(status.textContent, /無法播放/);
  synth.player.onend();
  await tick(8000);
  await result;
  assert.equal(advances, 1);
});

test("late speech failure does not restart the visible feedback delay", async t => {
  const {play, synth, tick} = await setup(t);
  let advances = 0;
  const result = play("apple", () => advances++);
  synth.speaking = true;
  synth.player.onstart();
  await tick(600);
  synth.player.onerror();
  await tick(0);
  assert.equal(advances, 1);
  await result;
});

test("muting while the answer saves preserves the pending advance", async t => {
  const {startSpeech, finishSpeech, synth, tick, status} = await setup(t);
  let advances = 0;
  const handle = startSpeech("apple");
  document.querySelector("#auto-speech").onclick();
  await tick(500);
  assert.equal(advances, 0);
  const result = finishSpeech(handle, () => advances++);
  await tick(0);
  await tick(400);
  assert.equal(advances, 1);
  synth.player.onend();
  await result;
  assert.equal(status.textContent, "");
  assert.equal(advances, 1);
});

test("a stale pending flag after audible speech stops costs at most 100ms", async t => {
  const {play, synth, tick} = await setup(t);
  let advances = 0;
  const result = play("apple", () => advances++);
  synth.speaking = true;
  await tick(600);
  synth.pending = true;
  synth.speaking = false;
  await tick(50);
  assert.equal(advances, 0);
  await tick(50);
  assert.equal(advances, 1);
  synth.player.onend();
  await result;
  assert.equal(advances, 1);
});

test("end event advances immediately even with stale engine flags", async t => {
  const {play, synth, tick} = await setup(t);
  let advances = 0;
  const result = play("apple", () => advances++);
  synth.speaking = synth.pending = true;
  await tick(600);
  synth.player.onend();
  await tick(0);
  assert.equal(advances, 1);
  await result;
});

test("quiz prefers the device's default local US voice over arbitrary list order", async t => {
  const {play, synth} = await setup(t);
  const standard = {lang:"en-US", localService:true, default:true, voiceURI:"standard"};
  synth.getVoices = () => [{lang:"en-US", localService:true, voiceURI:"other"}, standard];
  const result = play("apple", null);
  assert.equal(synth.player.voice, standard);
  synth.player.onend();
  await result;
});

test("a stuck native completion is not repeated on every question", async t => {
  const {play, synth, tick} = await setup(t);
  // Safari may return fresh voice wrappers while the underlying voice is the same.
  synth.getVoices = () => ["stuck","working"].map(voiceURI=>({lang:"en-US",localService:true,voiceURI}));
  let count = 0;
  const first = play("apple", () => count++);
  const old = synth.player;
  synth.speaking = true;
  old.onstart();
  await tick(1800);
  await first;
  assert.equal(count,1);
  for (const word of ["pear","blueberry"]) {
    const pending = play(word, () => count++);
    const next = synth.player;
    assert.equal(next.voice.voiceURI,"working");
    next.onstart();
    old.onend();
    const before = count;
    await tick(550);
    assert.equal(count,before);
    next.onend();
    await tick(0);
    assert.equal(count,before+1);
    await pending;
  }
});

test("capture a speaking transition before the first polling tick even without start/end events", async t => {
  const {play, synth, tick} = await setup(t);
  let count=0;
  synth.speak = u => { synth.player=u; synth.speaking=true; };
  const done=play("run",()=>count++);
  synth.pending=true;
  synth.speaking=false;
  await tick(50);
  assert.equal(count,0);
  await tick(50);
  assert.equal(count,1);
  await done;
});

test("a stall cannot replace the only local US voice with a remote voice", async t => {
  const {startSpeech, finishSpeech, synth, tick} = await setup(t);
  const local = {lang:"en-US", localService:true, voiceURI:"local"};
  synth.getVoices=()=>[{lang:"en-US",localService:false,default:true,voiceURI:"remote"}, local];
  const handle = startSpeech("apple");
  synth.speaking = true;
  synth.player.onstart();
  await tick(1800);
  await finishSpeech(handle);
  assert.equal(handle.timing.reason,"timeout");
  const next = startSpeech("pen");
  assert.equal(synth.player.voice, local);
  synth.player.onend();
  await finishSpeech(next);
  assert.equal(next.timing.reason,"end");
});

test("speech queued before the native start does not shorten an active word", async t => {
  const {play, synth, tick} = await setup(t);
  let advances=0;
  synth.speak = u => {synth.player=u; synth.speaking=true;};
  const result=play("apple",()=>advances++);
  await tick(1100);
  synth.player.onstart();
  await tick(750);
  assert.equal(advances,0);
  synth.player.onend();
  await result;
  assert.equal(advances,1);
});

test("empty voice list and interrupted startup recover with fresh voices; old callbacks are inert", async t=>{
  const {play,synth,tick,status}=await setup(t);
  const local={lang:"en-US",localService:true};
  synth.getVoices=()=>[];
  let advances=0;
  const done=play("relief",()=>advances++);
  const old=synth.player;
  old.onerror({error:"interrupted"});
  synth.getVoices=()=>[local];
  await tick(100);
  assert.notEqual(old,synth.player);
  assert.equal(synth.player.voice,local);
  old.onend();
  await tick(0);
  assert.equal(advances,0);
  synth.player.onend();
  await done;
  assert.equal(advances,1);
  assert.equal(status.textContent,"");
});

test("stale engine state and cancel/speak collision recover without restarting the app",async t=>{
  const {play,synth,tick,status}=await setup(t);
  let calls=0,cancels=0;
  synth.pending=synth.speaking=true;
  synth.cancel=()=>{cancels++;};
  synth.speak=u=>{
    calls++;
    if(calls===1) u.onerror({error:"canceled"});
    else u.onend();
  };
  const result=play("relief");
  assert.equal(calls,1);
  assert.ok(cancels);
  await tick(100);
  assert.equal(calls,2);
  await result;
  assert.equal(status.textContent,"");
});

test("policy rejection does not loop or claim a missing voice; next gesture works",async t=>{
  const {play,synth,tick,status}=await setup(t);
  let n=0;
  synth.speak=u=>{ if(++n===1) u.onerror({error:"not-allowed"}); else u.onend(); };
  const result=play("relief");
  await tick(1500);
  await result;
  assert.equal(n,1);
  assert.doesNotMatch(status.textContent,/安裝/);
  assert.match(status.textContent,/點/);
  await play("apple");
  assert.equal(status.textContent,"");
});

test("abandon, mute and reverse answer prevent delayed retry",async t=>{
  const {play,synth,tick,stopSpeech}=await setup(t);
  const {endPromptRetries}=await import("../pronunciation.js?"+encodeURIComponent(t.name));
  for(const stop of [stopSpeech,endPromptRetries,()=>document.querySelector("#auto-speech").onclick()]){
    const done=play("relief");
    const first=synth.player;
    first.onerror({error:"canceled"});
    stop();
    await tick(2000);
    assert.equal(synth.player,first);
    await done;
  }
});

test("silent idle and stuck queues retry once without mistaking old speaking for a new start",async t=>{
  const {play,synth,tick,status}=await setup(t);
  for(const flag of ["idle","pending","speaking"]){
    synth.speaking=flag==="speaking";
    synth.pending=flag==="pending";
    let calls=0;
    synth.speak=u=>{if(++calls===2) u.onend();};
    const result=play("relief");
    await tick(flag==="idle" ? 650 : 1200);
    await tick(100);
    assert.equal(calls,2);
    await result;
    assert.equal(status.textContent,"");
  }
});

test("foreground refresh resumes a paused utterance without duplicating it",async t=>{
  const {play,synth,listeners}=await setup(t);
  let reads=0,resumes=0;
  synth.getVoices=()=>{reads++;return [];};
  synth.resume=()=>{resumes++; synth.paused=false;};
  const result=play("relief");
  const first=synth.player;
  synth.paused=true;
  document.hidden=true;
  listeners.visibilitychange();
  assert.equal(resumes,0);
  document.hidden=false;
  listeners.visibilitychange();
  assert.equal(resumes,1);
  assert.equal(reads,2);
  assert.equal(first,synth.player);
  first.onend();
  await result;
});

test("failed local voice rotates once; exhausted retries keep the 400ms minimum",async t=>{
  const {play,synth,tick,status}=await setup(t);
  const voices=[];
  let advances=0;
  synth.getVoices=()=>["bad","good"].map(voiceURI=>({lang:"en-US",localService:true,voiceURI}));
  synth.speak=u=>{voices.push(u.voice.voiceURI);u.onerror({error:"voice-unavailable"});};
  const result=play("relief",()=>advances++);
  await tick(100);
  assert.deepEqual(voices,["bad","good"]);
  await tick(299);
  assert.equal(advances,0);
  await tick(1);
  await result;
  assert.equal(advances,1);
  assert.doesNotMatch(status.textContent,/安裝/);
});

test("silent retry shares the original idle budget",async t=>{
  const {play,synth,tick}=await setup(t);
  let calls=0,advances=0;
  synth.speak=()=>calls++;
  const done=play("relief",()=>advances++);
  for(let ms=0;ms<1200;ms+=10) await tick(10);
  assert.equal(calls,2);
  assert.equal(advances,1);
  await done;
});

const samantha = {name:"Samantha", lang:"en-US", localService:true, default:true,
  voiceURI:"com.apple.voice.super-compact.en-US.Samantha"};

test("a lost end event waits from audible start, not for the old 1.8 second minimum", async t => {
  const {play, synth, tick, speechLimit} = await setup(t);
  synth.getVoices = () => [samantha];
  for (const [word, limit] of [["teacher",1290],["undergraduate",1710]]) {
    assert.equal(speechLimit(word, samantha), limit);
    let count = 0;
    const done = play(word, () => count++);
    synth.speaking = true;
    synth.player.onstart();
    // A cold engine reports start long before the sound. That wait is not speech.
    await tick(900);
    synth.player.onboundary();
    await tick(limit - 1);
    assert.equal(count, 0, word + " cut short");
    await tick(1);
    assert.equal(count, 1, word + " kept waiting");
    await done;
    synth.speaking = false;
    await tick(100);
  }
});

test("the short limit leaves a wide margin over measured Samantha words", async t => {
  const {speechLimit} = await setup(t);
  // Full length in ms, trailing silence included: the least room of 938 bank words.
  for (const [word, ms] of [["diagnosis",1120],["hypothesis",1168],["fortify",999],["refuge",935],["exile",878]])
    assert.ok(speechLimit(word, samantha) >= ms * 1.25, word);
});

test("abbreviations, phrases and unmeasured voices are never cut before the old limit", async t => {
  const {play, synth, tick, speechLimit} = await setup(t);
  const eddy = {name:"Eddy", lang:"en-US", localService:true, voiceURI:"com.apple.eloquence.en-US.Eddy"};
  const enhanced = {...samantha, voiceURI:"com.apple.voice.enhanced.en-US.Samantha"};
  // Full lengths in ms. WTO, WWW, oasis, icon and smog exceeded the first version.
  for (const [voice, word, ms] of [[samantha,"WTO",1027],[samantha,"WWW",1422],[samantha,"Ph.D.",984],
    [samantha,"make up one's mind",1362],[eddy,"oasis",1085],[eddy,"icon",1004],
    [eddy,"smog",1088],[eddy,"hypothesis",1467],[eddy,"Ph.D.",1727],[enhanced,"teacher",1700],[undefined,"teacher",1700]]) {
    assert.ok(speechLimit(word, voice) >= Math.max(1800, word.length * 150 + 600), word);
    synth.getVoices = () => [voice ?? {lang:"en-US", localService:true}];
    let count = 0;
    const done = play(word, () => count++);
    synth.speaking = true;
    synth.player.onstart();
    await tick(600);
    synth.player.onboundary();
    await tick(ms);
    assert.equal(count, 0, word + " cut short");
    synth.player.onend();
    await tick(0);
    assert.equal(count, 1, word + " must advance on its end event");
    await done;
    synth.speaking = false;
  }
});

test("later word boundaries do not extend the wait and a normal end stays immediate", async t => {
  const {play, synth, tick, speechLimit} = await setup(t);
  synth.getVoices = () => [samantha];
  let count = 0;
  const lost = play("look after", () => count++);
  const old = synth.player;
  synth.speaking = true;
  old.onstart();
  old.onboundary();
  await tick(400);
  old.onboundary();
  await tick(speechLimit("look after", samantha) - 400);
  assert.equal(count, 1);
  await lost;
  const next = play("apple", () => count++);
  synth.player.onstart();
  synth.player.onboundary();
  old.onboundary();
  old.onend();
  await tick(300);
  assert.equal(count, 1);
  synth.player.onend();
  await tick(0);
  assert.equal(count, 2);
  await next;
});

const apple = name => ({name, lang:"en-US", localService:true, default:true,
  voiceURI:"com.apple.speech.synthesis.voice." + name});

test("a voice that was heard but lost its end never gives way to a novelty voice", async t => {
  const {play, synth, tick} = await setup(t);
  synth.getVoices = () => [apple("Albert"), samantha, apple("Bells"), apple("Fred")];
  const used = [];
  for (let i = 0; i < 4; i++) {
    const done = play("apple", null);
    used.push(synth.player.voice.name);
    synth.speaking = true;
    synth.player.onstart();
    synth.player.onboundary();
    await tick(1800);
    await done;
  }
  assert.deepEqual(used, ["Samantha","Fred","Samantha","Fred"]);
});

test("a voice that fails silently is replaced, by a normal voice first", async t => {
  const {play, synth, tick} = await setup(t);
  const failing = new Set(["Samantha"]);
  const used = [];
  let count = 0;
  synth.speak = u => {
    synth.player = u;
    used.push(u.voice.name);
    if (failing.has(u.voice.name)) u.onerror({error:"voice-unavailable"});
  };
  synth.getVoices = () => [samantha, apple("Albert"), apple("Fred")];
  let done = play("apple", () => count++);
  await tick(100);
  assert.deepEqual(used, ["Samantha","Fred"]);
  synth.player.onend();
  await done;
  // With no normal voice left, an effect is still better than silence.
  failing.add("Fred");
  done = play("apple", () => count++);
  await tick(100);
  assert.deepEqual(used.slice(2), ["Fred","Albert"]);
  synth.player.onend();
  await done;
  assert.equal(count, 2);
});

test("a stuck voice that never made a sound is replaced on the next question", async t => {
  const {play, synth, tick} = await setup(t);
  synth.getVoices = () => [samantha, apple("Kathy")];
  const done = play("apple", null);
  synth.speaking = true;
  synth.player.onstart();
  await tick(1800);
  await done;
  const next = play("apple", null);
  assert.equal(synth.player.voice.name, "Kathy");
  synth.player.onend();
  await next;
});

test("a boundary without a start event still finishes within two polls", async t => {
  const {startSpeech, finishSpeech, synth, tick} = await setup(t);
  let count = 0;
  const handle = startSpeech("a");
  const done = finishSpeech(handle, () => count++);
  synth.pending = true;
  synth.player.onboundary();
  await tick(100);
  await done;
  assert.equal(count, 1);
  assert.equal(handle.timing.attempts, 1);
});

// iPhone report: speaking stays true, no boundary and no end, empty voice list.
async function eventlessSetup(t, {start}) {
  const env = await setup(t);
  const {synth} = env;
  let cancels = 0;
  synth.getVoices = () => [];
  synth.cancel = () => { cancels++; synth.speaking = false; };
  synth.speak = u => { synth.player = u; synth.speaking = true; if (start) u.onstart(); };
  const ask = (word, drain = true) => {
    const handle = env.startSpeech(word, false, drain);
    const state = {handle, count:0};
    state.done = env.finishSpeech(handle, () => { state.count++; env.stopSpeech(true); });
    return state;
  };
  return {...env, ask, cancels: () => cancels};
}

for (const start of [false, true]) {
  test(`a word heard without events (start event: ${start}) is never cancelled by an estimate`, async t => {
    const {ask, tick, cancels, status} = await eventlessSetup(t, {start});
    // One question proves that events are missing. It keeps the full wait.
    const first = ask("undergraduate");
    await tick(2549);
    assert.equal(first.count, 0);
    await tick(1);
    await first.done;
    assert.equal(first.count, 1);
    assert.equal(first.handle.timing.reason, "timeout");
    // Later words wait 1.28 times the longest measured length, then run on.
    for (const [word, limit] of [["teacher",1290],["undergraduate",1710]]) {
      const before = ask(word), cancelled = cancels();
      await tick(limit - 1);
      assert.equal(before.count, 0, word);
      await tick(1);
      await before.done;
      assert.equal(before.count, 1, word);
      assert.equal(before.handle.timing.reason, "estimate");
      await tick(3000);
      assert.equal(cancels(), cancelled, "an estimate must never cancel the utterance");
    }
    assert.equal(status.textContent, "");
  });
}

test("without events, unmeasured text and a next question that speaks keep the full wait", async t => {
  const {ask, tick} = await eventlessSetup(t, {start:false});
  const learn = ask("apple");
  await tick(1800);
  await learn.done;
  for (const [word, drain, limit] of [["WTO",true,1800],["make up one's mind",true,3300],
    ["teacher",false,1800],["undergraduate",false,2550]]) {
    const item = ask(word, drain);
    await tick(limit - 1);
    assert.equal(item.count, 0, word);
    await tick(1);
    await item.done;
    assert.equal(item.count, 1, word);
  }
});

test("events that return, even late, restore the normal wait", async t => {
  const {ask, tick, synth, cancels} = await eventlessSetup(t, {start:true});
  for (const late of [false, true]) {
    const learn = ask("apple");
    await tick(1800);
    await learn.done;
    const item = ask("apple");
    const cancelled = cancels();
    if (late) {
      await tick(1150);
      await item.done;
      synth.player.onboundary();
      synth.player.onend();
      assert.ok(item.handle.timing.late.end);
      assert.equal(cancels(), cancelled);
    } else {
      await tick(600);
      synth.player.onend();
      await item.done;
      assert.equal(item.handle.timing.reason, "end");
    }
    const next = ask("teacher");
    await tick(1799);
    assert.equal(next.count, 0);
    synth.player.onend();
    await next.done;
    assert.equal(next.count, 1);
  }
});

test("leaving, muting and returning to the app clear the leftover and the estimate", async t => {
  const {ask, tick, stopSpeech, cancels, listeners} = await eventlessSetup(t, {start:false});
  const learn = async () => { const item = ask("apple"); await tick(1800); await item.done; };
  const estimated = async () => { const item = ask("apple"); await tick(1150); await item.done; assert.equal(item.count, 1); };
  await learn();
  await estimated();
  let cancelled = cancels();
  stopSpeech();
  assert.equal(cancels(), cancelled + 1);
  await estimated();
  cancelled = cancels();
  document.querySelector("#auto-speech").onclick();
  assert.equal(cancels(), cancelled + 1);
  document.querySelector("#auto-speech").onclick();
  await estimated();
  listeners.visibilitychange();
  const item = ask("apple");
  await tick(1799);
  assert.equal(item.count, 0);
  await tick(1);
  await item.done;
});

test("missing events never rotate into novelty voices", async t => {
  const {ask, tick, synth} = await eventlessSetup(t, {start:true});
  synth.getVoices = () => [samantha, apple("Albert"), apple("Fred")];
  const used = [];
  for (let i = 0; i < 6; i++) {
    const item = ask("apple");
    used.push(synth.player.voice.name);
    await tick(1800);
    await item.done;
  }
  assert.ok(!used.includes("Albert"), used.join());
});

// WebKit sends speech events to the document that created speechSynthesis last.
async function stolenSetup(t, {frameFails = false} = {}) {
  const env = await setup(t);
  const spoken = [], frames = [];
  const engine = name => ({name, speaking:false, pending:false, getVoices: () => [], cancels:0,
    cancel() { this.cancels++; this.speaking = false; },
    speak(u) { spoken.push([name, u.text]); this.player = u; this.speaking = true; }});
  const main = globalThis.speechSynthesis = engine("main");
  class Utterance { constructor(text) { this.text = text; } }
  globalThis.SpeechSynthesisUtterance = Utterance;
  document.body = {append() {}};
  document.createElement = () => {
    const frame = {removed:false, setAttribute() {}, remove() { this.removed = true; },
      contentWindow: frameFails ? {} : {speechSynthesis: engine("frame"), SpeechSynthesisUtterance: Utterance}};
    frames.push(frame);
    return frame;
  };
  const ask = (word, tap = true) => {
    const handle = env.startSpeech(word, false, true, tap);
    const state = {handle, count:0};
    state.done = env.finishSpeech(handle, () => { state.count++; env.stopSpeech(true); });
    return state;
  };
  return {...env, main, spoken, frames, ask};
}

test("lost speech events move to a fresh frame inside the next tap and advance on its end", async t => {
  const {ask, tick, spoken, frames, main} = await stolenSetup(t);
  const first = ask("apple");
  await tick(1800);
  await first.done;
  // A prompt outside a tap must not move: iOS would refuse to speak there.
  const prompt = ask("pear", false);
  assert.equal(frames.length, 0);
  await tick(1080);
  await prompt.done;
  const second = ask("teacher");
  assert.equal(frames.length, 1);
  assert.deepEqual(spoken.at(-1), ["frame","teacher"]);
  assert.equal(main.speaking, false, "the old engine is released");
  const {speechSynthesis: synth} = frames[0].contentWindow;
  synth.player.onstart();
  synth.player.onboundary();
  await tick(700);
  assert.equal(second.count, 0);
  synth.speaking = false;
  synth.player.onend();
  await second.done;
  assert.equal(second.count, 1);
  assert.equal(second.handle.timing.reason, "end");
  assert.equal(second.handle.timing.backup, true);
  // Later words stay there, prompts included.
  const third = ask("pen", false);
  assert.deepEqual(spoken.at(-1), ["frame","pen"]);
  synth.player.onend();
  await third.done;
  assert.equal(frames.length, 1);
});

for (const frameFails of [false, true]) {
  test(`a fresh frame without events is tried once, then words use their estimated length (blocked: ${frameFails})`, async t => {
    const {ask, tick, frames, main} = await stolenSetup(t, {frameFails});
    const first = ask("apple");
    await tick(1800);
    await first.done;
    if (!frameFails) {
      const second = ask("apple");
      await tick(1799);
      assert.equal(second.count, 0);
      await tick(1);
      await second.done;
    }
    for (let i = 0; i < 2; i++) {
      const later = ask("apple");
      await tick(1150);
      await later.done;
      assert.equal(later.count, 1);
      assert.equal(later.handle.timing.reason, "estimate");
    }
    assert.equal(frames.length, 1);
    if (frameFails) {
      assert.ok(frames[0].removed);
      assert.equal(main.player.text, "apple");
    }
  });
}
