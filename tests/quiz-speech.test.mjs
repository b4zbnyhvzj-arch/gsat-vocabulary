import test from "node:test";
import assert from "node:assert/strict";

async function setup(t) {
  const controls = {};
  globalThis.document = {querySelector: id => controls[id] ??= {}};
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
  const {play, stopSpeech, startSpeech, finishSpeech} = await import("../pronunciation.js?" + encodeURIComponent(t.name));
  const tick = async ms => { t.mock.timers.tick(ms); await Promise.resolve(); };
  return {play, stopSpeech, startSpeech, finishSpeech, synth, tick, status:controls["#speech-status"]};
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
