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

test("updatefound immediately notifies installing, reports a failed install, and promotes to ready on installed", () => {
  const createSwUpdateController = loadControllerFactory();
  const serviceWorker = Object.assign(new EventTarget(), { controller: {} });
  let installingCalls = 0, readyCalls = 0, clearCalls = 0;
  const failures = [];
  const ctrl = createSwUpdateController({
    serviceWorker,
    onInstalling: () => installingCalls++,
    onReady: () => readyCalls++,
    onClear: () => clearCalls++,
    onFailed: reason => failures.push(reason),
    onApplying: () => {},
    onError: () => {},
    reload: () => {},
  });

  const reg = makeRegistration();
  ctrl.watchRegistration(reg);

  // Failed install notifies immediately on updatefound, then says that it failed
  const failed = makeWorker("installing");
  reg.installing = failed;
  reg.dispatchEvent(new Event("updatefound"));
  assert.equal(installingCalls, 1);
  assert.equal(readyCalls, 0);
  assert.equal(ctrl.apply(), false);
  failed.state = "redundant";
  reg.installing = null;
  failed.dispatchEvent(new Event("statechange"));
  assert.equal(clearCalls, 0);
  assert.deepEqual(failures, ["download"]);
  assert.equal(ctrl.hasFailed(), true);

  // The app tries again by itself: the failure stays readable until the next one is ready
  const next = makeWorker("installing");
  reg.installing = next;
  reg.dispatchEvent(new Event("updatefound"));
  assert.equal(installingCalls, 1);
  next.state = "installed";
  reg.installing = null;
  reg.waiting = next;
  next.dispatchEvent(new Event("statechange"));
  assert.equal(readyCalls, 1);
  assert.equal(ctrl.hasFailed(), false);
});

function failureHarness() {
  const shown = [], timers = new Map();
  let timerId = 0;
  const reg = makeRegistration();
  const serviceWorker = Object.assign(new EventTarget(), { controller: {} });
  const ctrl = loadControllerFactory()({
    serviceWorker,
    onInstalling: () => shown.push("installing"),
    onReady: () => shown.push("ready"),
    onClear: () => shown.push("clear"),
    onFailed: reason => shown.push("failed:" + reason),
    onSlow: () => shown.push("slow"),
    onApplying: () => shown.push("applying"),
    onError: () => shown.push("error"),
    reload: () => shown.push("reload"),
    setTimer: fn => { timers.set(++timerId, fn); return timerId; },
    clearTimer: id => timers.delete(id),
  });
  ctrl.watchRegistration(reg);
  const start = () => {
    const worker = makeWorker("installing");
    reg.installing = worker;
    reg.dispatchEvent(new Event("updatefound"));
    return worker;
  };
  const finish = (worker, state) => {
    worker.state = state;
    reg.installing = null;
    reg.waiting = state === "installed" ? worker : null;
    worker.dispatchEvent(new Event("statechange"));
  };
  return { ctrl, reg, shown, timers, start, finish, serviceWorker };
}

test("retry after a failed download downloads again and can be applied", async () => {
  const { ctrl, shown, start, finish } = failureHarness();
  finish(start(), "redundant");
  assert.equal(await ctrl.retry(async () => { throw new Error("offline"); }), "check");
  let next;
  assert.equal(await ctrl.retry(async () => { next = start(); }), null);
  finish(next, "installed");
  assert.equal(ctrl.apply(), true);
  assert.equal(next.messages[0].type, "GSAT_SKIP_WAITING");
  assert.deepEqual(shown.filter((x, i) => x !== shown[i - 1]),
    ["installing", "failed:download", "installing", "failed:check", "installing", "ready", "applying"]);
});

test("a retry that fails before it returns stays a failure, and one that finds nothing newer clears it", async () => {
  const { ctrl, shown, start, finish } = failureHarness();
  assert.equal(await ctrl.retry(async () => finish(start(), "redundant"), { announce: false }), "download");
  assert.equal(shown.at(-1), "failed:download");
  assert.equal(await ctrl.retry(async () => {}), null);
  assert.equal(shown.at(-1), "clear");
  assert.equal(ctrl.hasFailed(), false);
});

test("a closed failure stays closed during automatic tries, but a ready version is shown", () => {
  const { ctrl, shown, start, finish } = failureHarness();
  finish(start(), "redundant");
  ctrl.dismiss();
  shown.length = 0;
  finish(start(), "redundant");
  assert.deepEqual(shown, []);
  finish(start(), "installed");
  assert.deepEqual(shown, ["ready"]);
});

test("a slow download is not a failure: it says so, then becomes ready or really fails", () => {
  for (const [state, last] of [["installed", "ready"], ["redundant", "failed:download"]]) {
    const { ctrl, reg, shown, timers, start, finish } = failureHarness();
    const worker = start();
    assert.equal(timers.size, 1);
    [...timers.values()][0]();
    assert.equal(ctrl.hasFailed(), false);
    // Checking by hand does not start the clock again or hide that it is slow.
    ctrl.watchRegistration(reg, { force: true });
    assert.deepEqual(shown, ["installing", "slow", "slow"]);
    assert.equal(ctrl.apply(), false);
    finish(worker, state);
    assert.equal(shown.at(-1), last);
    assert.equal(ctrl.hasFailed(), state === "redundant");
  }
});

test("a slow download that was closed stays closed", () => {
  const { ctrl, shown, timers, start } = failureHarness();
  start();
  ctrl.dismiss();
  shown.length = 0;
  [...timers.values()][0]();
  assert.deepEqual(shown, []);
});

test("a downloaded version that is replaced is not a failure, nor is a first install", () => {
  const replaced = failureHarness();
  const worker = replaced.start();
  replaced.finish(worker, "installed");
  replaced.finish(worker, "redundant");
  assert.equal(replaced.shown.at(-1), "clear");
  const first = failureHarness();
  first.serviceWorker.controller = null;
  first.finish(first.start(), "redundant");
  assert.ok(!first.shown.some(x => x.startsWith("failed")));
});

function loadWorker(src, { fetch, origin = "https://example.org/" }) {
  const listeners = new Map(), stored = new Map();
  const self = {
    registration: { scope: origin },
    addEventListener(type, fn) { listeners.set(type, fn); },
    clients: { claim: async () => {} },
  };
  runInNewContext(src, {
    self, URL, Set, Map, Promise, Error, Object, Array, Math, Request, Uint8Array, crypto, fetch,
    setTimeout: fn => { queueMicrotask(fn); },
    caches: { open: async () => ({ put: async (url, response) => stored.set(url, response) }) },
  });
  const install = () => {
    let done;
    listeners.get("install")({ waitUntil: p => { done = p; } });
    return done;
  };
  return { install, stored };
}

test("DEV never stores files of another commit, and installs once every file is of its own", async () => {
  const sha = "a".repeat(40), old = "b".repeat(40);
  const text = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");
  // As the DEV site rewrites it.
  const src = text("sw.js").replace("cachePrefix + VERSION", 'cachePrefix + "' + sha + ':" + VERSION');
  assert.notEqual(src, text("sw.js"));
  const respond = (request, commit) => new Response(readFileSync(new URL("../" + new URL(request.url).pathname.slice(1), import.meta.url)),
    commit ? { headers: { "X-DEV-Commit": commit } } : {});

  // One server is behind for app.js only.
  const refused = [];
  const behind = loadWorker(src, { fetch: async r => {
    const response = respond(r, r.url.endsWith("/app.js") ? old : sha);
    if (r.url.endsWith("/app.js")) refused.push(response);
    return response;
  } });
  await assert.rejects(behind.install(), /another release.*app\.js/);
  assert.ok(![...behind.stored.keys()].some(url => url.endsWith("/app.js")));

  // Chrome stops an installing worker that leaves refused responses unread.
  assert.ok(refused.length > 1 && refused.every(r => r.bodyUsed));

  // It answers both ways for a while: only files of this commit are kept.
  const asked = new Set();
  const mixed = loadWorker(src, { fetch: async r => {
    const again = asked.has(r.url);
    asked.add(r.url);
    return respond(r, again ? sha : old);
  } });
  await mixed.install();
  assert.ok(mixed.stored.size >= 40);
  assert.ok([...mixed.stored.values()].every(r => r.headers.get("X-DEV-Commit") === sha));

  // The DEV host adds a script to index.html. The commit still tells that it belongs.
  const rewritten = loadWorker(src, { fetch: async r => r.url.endsWith("/index.html")
    ? new Response(text("index.html") + "<script></script>", { headers: { "X-DEV-Commit": sha } }) : respond(r, sha) });
  await rewritten.install();
  assert.equal(rewritten.stored.size, mixed.stored.size);
});

test("sites without a commit store only the exact files of this release", async () => {
  const src = readFileSync(new URL("../sw.js", import.meta.url), "utf8");
  for (const origin of ["https://example.org/", "https://example.org/gsat-vocabulary/"]) {
    const base = new URL(origin).pathname;
    const file = r => readFileSync(new URL("../" + new URL(r.url).pathname.slice(base.length), import.meta.url));
    const exact = loadWorker(src, { origin, fetch: async r => new Response(file(r)) });
    await exact.install();
    assert.ok(exact.stored.size >= 40);

    // HTTP 200 with the previous app.js, as while a release spreads.
    const refused = [];
    let behind = true;
    const stale = loadWorker(src, { origin, fetch: async r => {
      const old = behind && r.url.endsWith("/app.js");
      const response = new Response(old ? file(r) + "// previous release" : file(r));
      if (old) refused.push(response);
      return response;
    } });
    await assert.rejects(stale.install(), /another release.*app\.js/);
    assert.ok(![...stale.stored.keys()].some(url => url.endsWith("/app.js")));
    assert.equal(refused.length, 3);
    behind = false;
    await stale.install();
    assert.equal(stale.stored.size, exact.stored.size);
  }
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

test("a build that fills in environment.js gets a sw.js that expects it", async () => {
  const { stampHashes } = await import("../scripts/asset-hashes.mjs");
  const read = path => {
    const data = readFileSync(new URL("../" + path, import.meta.url));
    return path === "environment.js" ? data.toString().replace('defaultSheet = ""', 'defaultSheet = "example"') : data;
  };
  const fetch = async r => new Response(read(new URL(r.url).pathname.slice(1)));
  await assert.rejects(loadWorker(read("sw.js").toString(), { fetch }).install(), /another release.*environment\.js/);
  const built = loadWorker(stampHashes(read("sw.js").toString(), read), { fetch });
  await built.install();
  assert.ok(built.stored.size >= 40);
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
