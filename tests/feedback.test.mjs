import test from "node:test";
import assert from "node:assert/strict";

test("muted feedback stays visible and respects cancellation", async t => {
  const controls = {};
  const makeControl = () => ({ attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } });
  globalThis.document = { querySelector: id => controls[id] ??= makeControl() };
  globalThis.localStorage = { getItem: () => "false", setItem() {} };
  t.after(() => { delete globalThis.document; delete globalThis.localStorage; });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { play, stopSpeech } = await import("../pronunciation.js");
  assert.equal(controls["#auto-speech"].attrs["aria-pressed"], "false");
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

test("auto-speech toggle button defaults to enabled and toggles aria-pressed", async t => {
  const controls = {};
  const stored = new Map();
  const makeControl = () => ({ attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } });
  globalThis.document = { querySelector: id => controls[id] ??= makeControl() };
  globalThis.localStorage = { getItem: k => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, v) };
  t.after(() => { delete globalThis.document; delete globalThis.localStorage; });
  await import("../pronunciation.js?default-on-test");
  const button = controls["#auto-speech"];
  assert.equal(button.attrs["aria-pressed"], "true");
  button.onclick();
  assert.equal(button.attrs["aria-pressed"], "false");
  assert.equal(stored.get("gsat:auto"), "false");
  button.onclick();
  assert.equal(button.attrs["aria-pressed"], "true");
  assert.equal(stored.get("gsat:auto"), "true");
});

test("startSpeech speaks synchronously before async commit, resumes paused speech, and falls back when en-US localService is absent", async t => {
  const controls = {};
  const spoken = [];
  let resumed = 0;
  let advanced = 0;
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
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { startSpeech, finishSpeech } = await import("../pronunciation.js?sync-test");
  const handle = startSpeech("abundant");
  // Must have called speechSynthesis.speak synchronously before any await!
  assert.equal(resumed, 1);
  assert.equal(spoken.length, 1);
  assert.equal(spoken[0].text, "abundant");
  assert.equal(spoken[0].lang, "en-GB");
  // Simulate async IndexedDB submit completing after speech started
  await Promise.resolve();
  const done = finishSpeech(handle, () => advanced++);
  await done;
  assert.equal(advanced, 1);
  assert.equal(controls["#speech-status"].textContent, "");
});
