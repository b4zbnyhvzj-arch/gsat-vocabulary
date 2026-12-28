const VERSION = "v0.19.30";
const CONTENT_REVISION = "unpublished";
const scope = new URL(self.registration.scope);
const cachePrefix = `gsat-vocabulary:${scope.href}:`;
const cacheName = cachePrefix + VERSION + ":shell-r91:official:" + CONTENT_REVISION;
// The DEV site puts the commit in front of the version here, and names it on every response.
const commit = cacheName.slice(cachePrefix.length).match(/^[0-9a-f]{40}(?=:)/)?.[0];
const index = new URL("./index.html", scope);
const assets = [
  "./index.html",
  "./style.css",
  "./app.js",
  "./study.js",
  "./tab-swipe.js",
  "./data/study-content.json",
  "./environment.js",
  "./device-sync.js",
  "./sheets.js",
  "./attempts.js",
  "./learning-record.js",
  "./mastery.js",
  "./review.js",
  "./review-session.js",
  "./sense-model.js",
  "./sense-migration.js",
  "./sense-mastery-config.js",
  "./sense-mastery.js",
  "./adaptive-config.js",
  "./adaptive-quiz.js",
  "./sense-review.js",
  "./confusion.js",
  "./review-scheduler.js",
  "./pronunciation.js",
  "./learning-data.js",
  "./quiz.js",
  "./official-bank.js",
  "./verb-lexicon.js",
  "./storage.js",
  "./bank.js",
  "./data/units.json",
  "./data/words.json",
  "./data/quiz-settings.json",
  "./data/advanced-examples.json",
  "./data/official-bank-manifest.json",
  "./data/official-bank.json",
  "./manifest.webmanifest",
  "./icons/apple-touch-icon.png",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
].map(path => new URL(path, scope).href);
const assetUrls = new Set(assets);

const officialFiles = ["official-bank-manifest.json", "official-bank.json", "advanced-examples.json"];
const officialURL = path => new URL("./data/" + path, scope).href;
async function checkOfficialContent(read) {
  const manifest = await (await read("official-bank-manifest.json")).json();
  const bank = await read("official-bank.json");
  const examples = await read("advanced-examples.json");
  if (manifest.schemaVersion !== 1) throw new Error("Invalid official content manifest");
  if (CONTENT_REVISION === "unpublished") {
    const data = await bank.json();
    const cloze = await examples.json();
    if (manifest.version !== null || data.schemaVersion !== 1 || data.units?.length !== 0 ||
        data.words?.length !== 0 || Object.keys(data.quizSettings?.wordSettings ?? {}).length ||
        data.quizSettings?.excludedPairs?.length !== 0 ||
        cloze.schemaVersion !== 1 || cloze.questions?.length !== 0) throw new Error("Unexpected official content");
    return;
  }
  if (manifest.version !== CONTENT_REVISION) throw new Error("Wrong official content revision");
  for (const [response, descriptor] of [[bank, manifest], [examples, manifest.examples]]) {
    const bytes = await response.arrayBuffer();
    const sha = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
      value => value.toString(16).padStart(2, "0")).join("");
    if (descriptor?.bytes !== bytes.byteLength || descriptor.sha256 !== sha) throw new Error("Invalid official content bytes");
  }
}

async function fetchAsset(url, attempts = scope.hostname === "gsat-vocab-dev-ccc8fd7.fizzybasin512.chatgpt.site" ? 8 : 3) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const response = await fetch(new Request(url, { cache: "reload", redirect: "error" }));
      // Just after a push, one server may still answer with the previous commit. Storing that
      // would mix releases for good, so ask again, or fail and leave the installed one.
      if (response.ok && (!commit || response.headers.get("X-DEV-Commit") === commit)) return response;
      // Chrome lets an installing worker hold only a few unread no-store responses. Left open, these
      // would block every later request, and the download would neither end nor fail.
      void response.body?.cancel().catch(() => {});
      lastError = new Error(`Asset ${response.ok ? "from another commit" : response.status}: ${url}`);
    } catch (error) {
      lastError = error;
    }
    if (attempt < attempts) await new Promise(resolve => setTimeout(resolve, 350 * attempt));
  }
  throw lastError;
}

self.addEventListener("install", event => {
  // An incomplete release must fail installation and leave the active worker intact.
  event.waitUntil((async () => {
    const staged = new Map();
    for (const name of officialFiles) {
      staged.set(name, await fetchAsset(officialURL(name)));
    }
    await checkOfficialContent(name => staged.get(name).clone());

    const cache = await caches.open(cacheName);
    const queue = assets.filter(url => !officialFiles.some(name => officialURL(name) === url));
    const workers = Array.from({ length: Math.min(4, queue.length) }, async () => {
      while (queue.length) {
        const url = queue.shift();
        const response = await fetchAsset(url);
        await cache.put(url, response);
      }
    });
    await Promise.all(workers);
    await Promise.all(officialFiles.map(name => cache.put(officialURL(name), staged.get(name))));
  })());
});

self.addEventListener("activate", event => {
  // No skipWaiting: an installed update waits until existing clients are closed.
  event.waitUntil((async () => {
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;

  const url = new URL(event.request.url);
  const appNavigation = event.request.mode === "navigate" && url.origin === scope.origin &&
    (url.pathname === scope.pathname || url.pathname === index.pathname);
  if (!appNavigation && !assetUrls.has(url.href)) return;

  const cachedUrl = appNavigation ? index.href : url.href;
  event.respondWith(caches.match(cachedUrl, { cacheName }).then(response => response ?? fetch(event.request)));
});

self.addEventListener("message", event => {
  if (event.data?.type === "GSAT_SKIP_WAITING") {
    event.waitUntil(self.skipWaiting());
    return;
  }
  const reply = event.ports[0];
  if (event.data?.type !== "GSAT_CHECK_OFFLINE" || !reply) return;

  event.waitUntil((async () => {
    let ready = false;
    try {
      const responses = await Promise.all(assets.map(url => caches.match(url, { cacheName })));
      if (responses.every(response => response?.ok)) {
        await checkOfficialContent(name => caches.match(officialURL(name), { cacheName }));
        ready = true;
      }
    } catch {
      // A cache read failure cannot be reported as offline ready.
    }
    reply.postMessage({ ready });
  })());
});
