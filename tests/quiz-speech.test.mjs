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
  const {play, replaySpeech, stopSpeech, startSpeech, finishSpeech, speechLimit} = await import("../pronunciation.js?" + encodeURIComponent(t.name));
  const tick = async ms => { t.mock.timers.tick(ms); await Promise.resolve(); };
  return {play, replaySpeech, stopSpeech, startSpeech, finishSpeech, speechLimit, synth, tick, listeners, status:controls["#speech-status"]};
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
    const handle = env.startSpeech(word, false, tap);
    const state = {handle, count:0};
    state.done = env.finishSpeech(handle, () => { state.count++; env.stopSpeech(); });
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
  await tick(1800);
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
  test(`without events in a fresh frame either, quick answers never cut a slow word (blocked: ${frameFails})`, async t => {
    const {ask, tick, frames, main} = await stolenSetup(t, {frameFails});
    // A cold or slow voice that needs 1500 ms, answered again 250 ms after each advance.
    for (const word of ["desk","box","pen","apple"]) {
      const item = ask(word);
      const engine = frames[0] && !frameFails ? frames[0].contentWindow.speechSynthesis : main;
      assert.equal(engine.player.text, word);
      const cancelled = engine.cancels;
      await tick(1500);
      assert.equal(item.count, 0, word + " advanced while audible");
      assert.equal(engine.cancels, cancelled, word + " cut short");
      await tick(300);
      await item.done;
      assert.equal(item.count, 1);
      await tick(250);
    }
    assert.equal(frames.length, 1, "recovery is tried once");
    assert.equal(frames[0].removed, frameFails);
  });
}

test("a voice is not blamed for events that a fresh frame restores", async t => {
  const {ask, tick, main, frames} = await stolenSetup(t);
  main.getVoices = () => [samantha, apple("Fred")];
  const first = ask("apple");
  await tick(1800);
  await first.done;
  const create = document.createElement;
  document.createElement = () => {
    const frame = create();
    frame.contentWindow.speechSynthesis.getVoices = main.getVoices;
    return frame;
  };
  const second = ask("apple");
  assert.equal(frames[0].contentWindow.speechSynthesis.player.voice.name, "Samantha");
  frames[0].contentWindow.speechSynthesis.player.onend();
  await second.done;
});

for (const refusal of ["not-allowed", "ignored", "not-allowed later"]) {
  test(`a fresh frame that may not speak hands the word back to the page (${refusal})`, async t => {
    const {ask, tick, main, frames, spoken, status} = await stolenSetup(t);
    const first = ask("apple");
    await tick(1800);
    await first.done;
    const create = document.createElement;
    let refuse = refusal !== "not-allowed later";
    document.createElement = () => {
      const frame = create(), synth = frame.contentWindow.speechSynthesis, speak = synth.speak;
      synth.speak = u => {
        if (!refuse) return speak.call(synth, u);
        spoken.push(["refused", u.text]);
        if (refusal !== "ignored") u.onerror({error:"not-allowed"});
      };
      return frame;
    };
    if (!refuse) {
      const accepted = ask("desk");
      frames[0].contentWindow.speechSynthesis.player.onend();
      await accepted.done;
      refuse = true;
    }
    const second = ask("box");
    for (let ms = 0; ms < 800; ms += 50) await tick(50);
    assert.deepEqual(spoken.slice(-2), [["refused","box"],["main","box"]]);
    assert.equal(frames[0].removed, true);
    assert.equal(second.count, 0, "the replayed word keeps its normal wait");
    await tick(1800);
    await second.done;
    assert.equal(second.count, 1);
    // No event came back either, so the page says that it cannot tell.
    assert.match(status.textContent, /無法確認/);
    // The next words, prompts included, stay on the page. No loop of new frames.
    for (const tap of [true, false]) {
      const next = ask("pen", tap);
      assert.deepEqual(spoken.at(-1), ["main","pen"]);
      const cancelled = main.cancels;
      await tick(1799);
      assert.equal(next.count, 0);
      assert.equal(main.cancels, cancelled);
      await tick(1);
      await next.done;
    }
    assert.equal(frames.length, 1);
  });
}

test("a refusal on the page itself is still not replayed", async t => {
  const {ask, main, spoken, tick} = await stolenSetup(t);
  main.speak = u => { spoken.push(["main", u.text]); u.onerror({error:"not-allowed"}); };
  const item = ask("apple");
  await tick(1500);
  await item.done;
  assert.equal(spoken.length, 1);
  assert.equal(item.handle.timing.error, "not-allowed");
});

test("going to the background stops a manual replay, also while it is retried", async t => {
  const {replaySpeech, synth, tick, listeners, status} = await setup(t);
  let cancels = 0, spoken = 0;
  synth.cancel = () => { cancels++; synth.speaking = false; };
  synth.speak = function (u) { spoken++; this.player = u; };
  const playing = replaySpeech("apple");
  synth.speaking = true;
  synth.player.onstart();
  await tick(200);
  document.hidden = true;
  listeners.visibilitychange();
  assert.ok(cancels > 0 && !synth.speaking);
  await playing;
  document.hidden = false;
  listeners.visibilitychange();
  // A replay still waiting for its second attempt must not start later.
  const retrying = replaySpeech("apple");
  synth.player.onerror({error: "interrupted"});
  document.hidden = true;
  listeners.visibilitychange();
  document.hidden = false;
  await tick(8000);
  await retrying;
  assert.equal(spoken, 2);
  assert.equal(status.textContent, "");
});

test("going to the background leaves answer speech and its advance alone", async t => {
  const {replaySpeech, startSpeech, finishSpeech, synth, tick, listeners} = await setup(t);
  let cancels = 0, advances = 0;
  synth.cancel = () => { cancels++; synth.speaking = false; };
  const replay = replaySpeech("apple");
  const handle = startSpeech("pear", false, true);
  await replay;
  synth.speaking = true;
  synth.player.onstart();
  const before = cancels;
  const result = finishSpeech(handle, () => advances++);
  document.hidden = true;
  listeners.visibilitychange();
  await tick(100);
  assert.equal(cancels, before);
  assert.equal(advances, 0);
  synth.speaking = false;
  synth.player.onend();
  await result;
  assert.equal(advances, 1);
});

// iOS WebKit: speak() is dropped without a trace until one call per document
// runs inside a tap, and an accepted word is "speaking" at once.
async function iosSetup(t, {ios = true} = {}) {
  const taps = {}, stored = new Map();
  const old = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  if (ios) Object.defineProperty(globalThis, "navigator", {configurable:true,
    value:{userAgent:"Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X)", platform:"iPhone", maxTouchPoints:5}});
  globalThis.addEventListener = (name, fn) => { taps[name] = fn; };
  t.after(() => {
    delete globalThis.addEventListener;
    delete globalThis.event;
    Object.defineProperty(globalThis, "navigator", old);
  });
  const env = await setup(t);
  Object.assign(globalThis.localStorage, {getItem: k => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, v)});
  const heard = [], cut = [];
  let gesture = false, dead = false;
  const engine = () => {
    const synth = {unlocked:false, speaking:false, pending:false, paused:false, getVoices: () => [samantha],
      cancel() {
        const u = this.player;
        if (this.speaking && u?.started && u.volume !== 0) cut.push(u.text);
        this.speaking = false; this.player = null;
        u?.onerror?.({error:"canceled"});
      },
      speak(u) {
        if (gesture) this.unlocked = true;
        else if (!this.unlocked) return;
        this.speaking = true; this.player = u;
        if (dead) return;
        setTimeout(() => {
          if (this.player !== u) return;
          u.started = true;
          if (u.volume !== 0) heard.push(u.text);
          u.onstart?.(); u.onboundary?.();
        }, 30);
        setTimeout(() => {
          if (this.player !== u) return;
          this.speaking = false; this.player = null; u.onend?.();
        }, 500);
      }};
    return synth;
  };
  const Utterance = globalThis.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
  globalThis.speechSynthesis = engine();
  const frames = [];
  document.body = {append() {}};
  document.createElement = () => {
    const frame = {setAttribute() {}, remove() { this.removed = true; },
      contentWindow:{speechSynthesis:engine(), SpeechSynthesisUtterance:Utterance}};
    frames.push(frame);
    return frame;
  };
  const tap = async (handler = () => {}) => {
    gesture = true;
    globalThis.event = {type:"click", isTrusted:true};
    const result = handler();
    taps.click?.(globalThis.event);
    globalThis.event = undefined;
    gesture = false;
    await Promise.resolve();
    return result;
  };
  const wait = async ms => { for (let i = 0; i < ms; i += 50) { await env.tick(50); await Promise.resolve(); await Promise.resolve(); } };
  const module = await import("../pronunciation.js?" + encodeURIComponent(t.name));
  return {...env, ...module, heard, cut, frames, tap, wait, kill: v => { dead = v; }, synth:globalThis.speechSynthesis};
}

test("iOS: prompts and the first study card speak after a tap that only loads them", async t => {
  const {tap, wait, play, readEnglish, stopSpeech, endPromptRetries, heard, status, synth} = await iosSetup(t);
  await tap(); // 開始測驗: the prompt comes only after storage reads.
  assert.equal(synth.speaking, false, "nothing is left in the queue");
  await wait(200);
  for (const word of ["apple","pear"]) {
    void play(word, null);
    await wait(700);
    await tap(endPromptRetries);
    await wait(400);
    stopSpeech();
  }
  const messages = [];
  void readEnglish("teacher", false, m => messages.push(m));
  await wait(700);
  assert.deepEqual(heard, ["apple","pear","teacher"]);
  assert.equal(status.textContent, "");
  assert.deepEqual(messages, [""]);
});

test("iOS: a refused word is reported at once and the next tap says it once", async t => {
  const {tap, wait, play, readEnglish, stopSpeech, endPromptRetries, heard, status} = await iosSetup(t);
  void play("apple", null);
  await wait(50);
  assert.match(status.textContent, /再播一次/);
  // Answering must not read the prompt.
  await tap(endPromptRetries);
  await wait(700);
  assert.deepEqual(heard, []);
  stopSpeech();
  globalThis.speechSynthesis.unlocked = false;
  const messages = [];
  void readEnglish("pear", false, m => messages.push(m));
  await wait(50);
  assert.match(messages.at(-1), /發音/);
  await tap();
  await tap();
  await wait(700);
  await tap();
  await wait(700);
  assert.deepEqual(heard, ["pear"]);
  assert.equal(messages.at(-1), "");
});

test("iOS: a tap never cuts a word that is already speaking", async t => {
  const {tap, wait, startSpeech, finishSpeech, heard, cut} = await iosSetup(t);
  let count = 0;
  const handle = await tap(() => startSpeech("apple", false, true));
  await wait(100);
  await tap();
  void finishSpeech(handle, () => count++);
  await wait(500);
  assert.deepEqual([heard, cut, count], [["apple"], [], 1]);
});

// A word that reports normally proves nothing about the next one. Its events may
// be late or lost while it is heard, so it must never be said twice.
for (const events of ["late", "lost", "boundary first"]) for (const how of ["quiz", "study"]) {
  test(`after a normal word, ${events} events never repeat the next one (${how})`, async t => {
    const {tap, wait, play, readEnglish, stopSpeech, synth, heard} = await iosSetup(t);
    const messages = [], status = document.querySelector("#speech-status");
    const say = word => how === "quiz" ? play(word, null) : readEnglish(word, false, m => messages.push(m));
    const message = () => how === "quiz" ? status.textContent : messages.at(-1);
    await tap();
    void say("pear");
    await wait(700);
    assert.deepEqual(heard, ["pear"]);
    let calls = 0, player;
    synth.speak = function (u) { calls++; player = u; this.player = u; this.speaking = true; };
    void say("apple");
    if (events === "boundary first") { await wait(300); player.onboundary(); }
    await wait(1600 - (events === "boundary first" ? 300 : 0));
    assert.equal(calls, 1);
    if (events === "late") {
      player.onstart(); player.onboundary();
      await wait(400);
      assert.equal(message(), "");
      synth.speaking = false; synth.player = null; player.onend();
    }
    await wait(1400);
    if (events === "lost") assert.match(message(), /無法確認/);
    else assert.equal(message(), "");
    // An unrelated tap must not say it either: it may have been heard.
    await wait(9000);
    await tap();
    await wait(200);
    assert.equal(calls, 1);
    stopSpeech();
  });
}

test("a late start withdraws the study card's doubt without another word", async t => {
  const {tap, wait, readEnglish, synth} = await iosSetup(t);
  const messages = [];
  let calls = 0, player;
  await tap();
  synth.speak = function (u) { calls++; player = u; this.player = u; this.speaking = true; };
  void readEnglish("apple", false, m => messages.push(m));
  await wait(1900);
  assert.match(messages.at(-1), /無法確認/);
  player.onstart(); player.onboundary();
  assert.equal(messages.at(-1), "");
  synth.speaking = false; synth.player = null; player.onend();
  await wait(100);
  assert.deepEqual([calls, messages.at(-1)], [1, ""]);
});

test("a cold engine without any event says it cannot tell, on time, and is rebuilt in the next tap", async t => {
  const {tap, wait, play, startSpeech, finishSpeech, stopSpeech, kill, status, frames, heard, speechLog} = await iosSetup(t);
  await tap();
  kill(true);
  void play("apple", null);
  await wait(1750);
  assert.equal(status.textContent, "");
  await wait(50);
  assert.match(status.textContent, /無法確認.*再播一次/);
  assert.doesNotMatch(JSON.stringify(speechLog()), /apple/);
  assert.equal(frames.length, 0);
  // A correct answer still moves on at the same moment, and the note survives that.
  let count = 0;
  const handle = await tap(() => startSpeech("pear", false, true));
  assert.equal(frames.length, 1);
  void finishSpeech(handle, () => { count++; stopSpeech(); });
  await wait(1750);
  assert.equal(count, 0);
  await wait(50);
  assert.equal(count, 1);
  assert.match(status.textContent, /無法確認/);
  assert.doesNotMatch(status.textContent, /pear/);
  kill(false);
  await tap(() => startSpeech("desk", false, true));
  await wait(100);
  assert.equal(status.textContent, "");
  assert.deepEqual(heard, ["desk"]);
});

for (const [when, error] of [["after", "interrupted"], ["after", "canceled"], ["after", "not-allowed"], ["just before", "not-allowed"]]) {
  test(`a prompt that fails with ${error} ${when} its answer is not said by later taps`, async t => {
    const {tap, wait, play, endPromptRetries, synth} = await iosSetup(t);
    await tap();
    let calls = 0, player;
    synth.speak = function (u) { calls++; player = u; this.player = u; this.speaking = true; };
    const fail = () => { synth.speaking = false; synth.player = null; player.onerror({error}); };
    void play("apple", null);
    await wait(200);
    await tap(() => { if (when !== "after") fail(); endPromptRetries(); });
    if (when === "after") fail();
    await wait(200);
    await tap();
    await tap();
    await wait(200);
    assert.equal(calls, 1);
  });
}

test("speech cut off after it started is not said again by an unrelated tap", async t => {
  const {tap, wait, play, readEnglish, synth} = await iosSetup(t);
  await tap();
  for (const say of [w => play(w, null), w => readEnglish(w, false, () => {})]) {
    let calls = 0, player;
    synth.speak = function (u) { calls++; player = u; this.player = u; this.speaking = true; };
    void say("apple");
    player.onstart();
    await wait(200);
    synth.speaking = false; synth.player = null; player.onerror({error:"interrupted"});
    await wait(200);
    await tap();
    await wait(200);
    assert.equal(calls, 1);
  }
});

test("returning to the page clears a dead word but not one that is playing", async t => {
  const {tap, wait, readEnglish, listeners, synth, cut, heard} = await iosSetup(t);
  synth.speaking = true;
  listeners.visibilitychange();
  assert.equal(synth.speaking, false);
  await tap(() => void readEnglish("apple", false, () => {}));
  await wait(100);
  listeners.visibilitychange();
  await wait(600);
  assert.deepEqual([heard, cut], [["apple"], []]);
});

test("other browsers get no silent unlock", async t => {
  const {tap, synth} = await iosSetup(t, {ios:false});
  let calls = 0;
  synth.speak = () => calls++;
  await tap();
  assert.equal(calls, 0);
});
