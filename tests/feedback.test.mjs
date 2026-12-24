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
