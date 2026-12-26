import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";

function loadControllerFactory() {
  const src = readFileSync(new URL("../app.js", import.meta.url), "utf8");
  const start = src.indexOf("function createSwUpdateController(");
  const end = src.indexOf("const updateBanner =", start);
  assert.ok(start > 0 && end > start, "createSwUpdateController block not found");
  return runInNewContext(src.slice(start, end) + "\ncreateSwUpdateController", {
    WeakSet, setTimeout, clearTimeout,
  });
}

function makeWorker(state = "installing") {
  const messages = [];
  return Object.assign(new EventTarget(), {
    state,
    messages,
    postMessage(data) { messages.push(data); },
  });
}

function makeRegistration(initial = {}) {
  return Object.assign(new EventTarget(), {
    installing: null,
    waiting: null,
    active: null,
    ...initial,
  });
}

test("first-time SW install without an active controller does not trigger update banner", () => {
  const createSwUpdateController = loadControllerFactory();
  const serviceWorker = Object.assign(new EventTarget(), { controller: null });
  let installingCalls = 0, readyCalls = 0;
  const ctrl = createSwUpdateController({
    serviceWorker,
    onInstalling: () => installingCalls++,
    onReady: () => readyCalls++,
    onClear: () => {},
    onApplying: () => {},
    onError: () => {},
    reload: () => {},
  });
  const installing = makeWorker("installing");
  const reg = makeRegistration({ installing });
  ctrl.watchRegistration(reg);
  installing.state = "installed";
  reg.waiting = installing;
  installing.dispatchEvent(new Event("statechange"));
  assert.equal(installingCalls, 0);
  assert.equal(readyCalls, 0);
});

test("updatefound immediately notifies installing, clears on redundant, and promotes to ready on installed", () => {
  const createSwUpdateController = loadControllerFactory();
  const serviceWorker = Object.assign(new EventTarget(), { controller: {} });
  let installingCalls = 0, readyCalls = 0, clearCalls = 0;
  const ctrl = createSwUpdateController({
    serviceWorker,
    onInstalling: () => installingCalls++,
    onReady: () => readyCalls++,
    onClear: () => clearCalls++,
    onApplying: () => {},
    onError: () => {},
    reload: () => {},
  });

  const reg = makeRegistration();
  ctrl.watchRegistration(reg);

  // Failed install notifies immediately on updatefound, then clears on redundant
  const failed = makeWorker("installing");
  reg.installing = failed;
  reg.dispatchEvent(new Event("updatefound"));
  assert.equal(installingCalls, 1);
  assert.equal(readyCalls, 0);
  assert.equal(ctrl.apply(), false);
  failed.state = "redundant";
  reg.installing = null;
  failed.dispatchEvent(new Event("statechange"));
  assert.equal(clearCalls, 1);

  // Successful install notifies immediately on updatefound, then promotes to ready
  const next = makeWorker("installing");
  reg.installing = next;
  reg.dispatchEvent(new Event("updatefound"));
  assert.equal(installingCalls, 2);
  next.state = "installed";
  reg.installing = null;
  reg.waiting = next;
  next.dispatchEvent(new Event("statechange"));
  assert.equal(readyCalls, 1);
});

test("detects waiting worker, respects dismiss/force, and reloads once on controllerchange after apply", () => {
  const createSwUpdateController = loadControllerFactory();
  const serviceWorker = Object.assign(new EventTarget(), { controller: {} });
  let readyCalls = 0, clearCalls = 0, applyingCalls = 0, reloadCalls = 0;
  const ctrl = createSwUpdateController({
    serviceWorker,
    onReady: () => readyCalls++,
    onClear: () => clearCalls++,
    onApplying: () => applyingCalls++,
    onError: () => { throw new Error("unexpected error"); },
    reload: () => reloadCalls++,
  });

  const installing = makeWorker("installing");
  const reg = makeRegistration();
  ctrl.watchRegistration(reg);

  reg.installing = installing;
  reg.dispatchEvent(new Event("updatefound"));
  assert.equal(readyCalls, 0);

  installing.state = "installed";
  reg.installing = null;
  reg.waiting = installing;
  installing.dispatchEvent(new Event("statechange"));
  assert.equal(readyCalls, 1);

  // Dismiss hides banner and suppresses repeated notification for the same worker
  ctrl.dismiss();
  assert.equal(clearCalls, 1);
  ctrl.watchRegistration(reg);
  assert.equal(readyCalls, 1);

  // Explicit force (manual check) shows banner again
  ctrl.watchRegistration(reg, { force: true });
  assert.equal(readyCalls, 2);

  // Unrelated controllerchange before user clicks apply must not reload
  serviceWorker.dispatchEvent(new Event("controllerchange"));
  assert.equal(reloadCalls, 0);

  // Clicking apply posts GSAT_SKIP_WAITING and reloads once on controllerchange
  assert.equal(ctrl.apply(), true);
  assert.equal(applyingCalls, 1);
  assert.equal(installing.messages.length, 1);
  assert.equal(installing.messages[0].type, "GSAT_SKIP_WAITING");
  assert.equal(reloadCalls, 0);

  serviceWorker.dispatchEvent(new Event("controllerchange"));
  serviceWorker.dispatchEvent(new Event("controllerchange"));
  assert.equal(reloadCalls, 1);
});

test("apply reports timeout error if controllerchange never arrives and allows retry", () => {
  const createSwUpdateController = loadControllerFactory();
  const serviceWorker = Object.assign(new EventTarget(), { controller: {} });
  let scheduled = null;
  const errors = [];
  let reloadCalls = 0;
  const ctrl = createSwUpdateController({
    serviceWorker,
    onReady: () => {},
    onClear: () => {},
    onApplying: () => {},
    onError: msg => errors.push(msg),
    reload: () => reloadCalls++,
    setTimer: fn => { scheduled = fn; return 1; },
    clearTimer: () => { scheduled = null; },
  });

  const waiting = makeWorker("installed");
  const reg = makeRegistration({ waiting });
  ctrl.watchRegistration(reg);
  assert.equal(ctrl.apply(), true);
  assert.equal(typeof scheduled, "function");

  scheduled();
  assert.equal(errors.length, 1);
  assert.match(errors[0], /逾時/);
  assert.equal(reloadCalls, 0);

  // Retry succeeds when controllerchange arrives
  assert.equal(ctrl.apply(), true);
  serviceWorker.dispatchEvent(new Event("controllerchange"));
  assert.equal(reloadCalls, 1);
});

test("sw.js calls self.skipWaiting() only when receiving GSAT_SKIP_WAITING message", async () => {
  const src = readFileSync(new URL("../sw.js", import.meta.url), "utf8");
  const listeners = new Map();
  let skipWaitingCalls = 0;
  const self = {
    registration: { scope: "https://example.org/" },
    addEventListener(type, fn) { listeners.set(type, fn); },
    skipWaiting() { skipWaitingCalls++; return Promise.resolve(); },
    clients: { claim: () => Promise.resolve() },
  };
  runInNewContext(src, { self, URL, Set, Map, Promise, Request, fetch: () => {} });
  const onMessage = listeners.get("message");
  assert.equal(typeof onMessage, "function");

  const waited = [];
  onMessage({ data: { type: "OTHER" }, ports: [], waitUntil: p => waited.push(p) });
  assert.equal(skipWaitingCalls, 0);

  onMessage({ data: { type: "GSAT_SKIP_WAITING" }, ports: [], waitUntil: p => waited.push(p) });
  await Promise.all(waited);
  assert.equal(skipWaitingCalls, 1);
});
