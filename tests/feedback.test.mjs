import test from "node:test";
import assert from "node:assert/strict";

test("muted feedback stays visible and respects cancellation", async t => {
  const controls = {};
  globalThis.document = { querySelector: id => controls[id] ??= {} };
  globalThis.localStorage = { getItem: () => "false" };
  t.after(() => { delete globalThis.document; delete globalThis.localStorage; });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { play, stopSpeech } = await import("../pronunciation.js");
  assert.equal(controls["#auto-speech"].checked, false);
  let count = 0;
  const advance = () => count++;
  const correct = play("test", advance);
  await Promise.resolve();
  t.mock.timers.tick(399);
  assert.equal(count, 0);
  t.mock.timers.tick(1);
  await correct;
  assert.equal(count, 1);
  const cancelled = play("test", advance);
  stopSpeech();
  t.mock.timers.tick(400);
  await cancelled;
  await play("test", null);
  t.mock.timers.tick(1000);
  assert.equal(count, 1);
});

test("play resumes paused speech, unlocks inside gesture, and falls back when en-US localService is absent", async t => {
  const controls = {};
  const spoken = [];
  let resumed = 0;
  globalThis.document = { querySelector: id => controls[id] ??= {} };
  globalThis.localStorage = { getItem: () => "true" };
  globalThis.SpeechSynthesisUtterance = class {
    constructor(text) { this.text = text; }
  };
  globalThis.speechSynthesis = {
    paused: true,
    resume() { this.paused = false; resumed++; },
    getVoices: () => [{ lang: "en-GB", localService: false }],
    speak(u) {
      spoken.push(u);
      queueMicrotask(() => u.onend?.());
    },
    cancel() {},
  };
  t.after(() => {
    delete globalThis.document;
    delete globalThis.localStorage;
    delete globalThis.SpeechSynthesisUtterance;
    delete globalThis.speechSynthesis;
  });
  const { play, unlockSpeech } = await import("../pronunciation.js?fallback-test");
  unlockSpeech();
  assert.equal(resumed, 1);
  assert.equal(spoken[0].text, "");
  assert.equal(spoken[0].volume, 0);
  await play("abundant", null);
  assert.equal(spoken.at(-1).text, "abundant");
  assert.equal(spoken.at(-1).lang, "en-GB");
  assert.equal(controls["#speech-status"].textContent, "");
});
