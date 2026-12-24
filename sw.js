const VERSION = "v0.10.2";
const CONTENT_REVISION = "unpublished";
const scope = new URL(self.registration.scope);
const cachePrefix = `gsat-vocabulary:${scope.href}:`;
const cacheName = cachePrefix + VERSION + ":shell-r3:official:" + CONTENT_REVISION;
const ocrRuntime=new URL("./ocr-runtime/",scope);
const ocrCache="gsat-photo-ocr:"+ocrRuntime.href+":paddle-0.4.2-r1";
const index = new URL("./index.html", scope);
const assets = [
  "./index.html",
  "./style.css",
  "./app.js",
  "./sheets.js", "./attempts.js", "./pronunciation.js",
  "./speech/contagious.wav",
  "./speech/decay.wav",
  "./speech/decayed.wav",
  "./speech/framework.wav",
  "./speech/notified.wav",
  "./speech/notify.wav",
  "./speech/novelty.wav",
  "./speech/outsider.wav",
  "./speech/salmon.wav",
  "./speech/tick.wav",
  "./speech/transparent.wav",
  "./speech/tuna.wav",
  "./speech/undergraduate.wav",
  "./speech/wrongdoing.wav",

  "./learning-data.js",
  "./quiz.js",
  "./official-bank.js",
  "./verb-lexicon.js",
  "./storage.js",
  "./bank.js",
  "./photo-import-ui.js",
  "./photo-batch.js",
  "./photo-ocr.js",
  "./ocr-assets.js",
  "./ocr-task.js",
  "./photo-engine-session.js",
  "./photo-parser-worker.js",
  "./photo-traditional.js",
  "./vendor/opencc/STCharacters.txt",
  "./vendor/opencc/STPhrases.txt",
  "./photo-red-recovery.js",
  "./photo-gloss-recovery.js",
  "./ocr-app-v088/selection.js",
  "./ocr-app-v088/black-selection.js",
  "./ocr-app-v088/entry-bands.js",
  "./ocr-app-v088/local-recovery.js",
  "./ocr-app-v088/page-records.js",
  "./ocr-app-v088/entry-parser.js",
  "./ocr-app-v088/entry-evidence.js",
  "./ocr-app-v088/entry-forms.js",
  "./ocr-app-v088/entry-review.js",
  "./ocr-app-v088/entry-candidate.js",
  "./ocr-app-v088/selection-review.js",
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

self.addEventListener("install", event => {
  // An incomplete release must fail installation and leave the active worker intact.
  event.waitUntil((async () => {
    const request = url => new Request(url, {cache:"reload", redirect:"error"});
    const staged = new Map(await Promise.all(officialFiles.map(async name => {
      const response = await fetch(request(officialURL(name)));
      if (!response.ok) throw new Error("Missing official content");
      return [name, response];
    })));
    await checkOfficialContent(name => staged.get(name).clone());
    const cache = await caches.open(cacheName);
    await cache.addAll(assets.filter(url => !officialFiles.some(name => officialURL(name) === url)).map(request));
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
  if (url.href.startsWith(ocrRuntime.href)) {
    event.respondWith(caches.match(url.href,{cacheName:ocrCache}).then(response=>response??fetch(event.request)));
    return;
  }
  const appNavigation = event.request.mode === "navigate" && url.origin === scope.origin &&
    (url.pathname === scope.pathname || url.pathname === index.pathname);
  if (!appNavigation && !assetUrls.has(url.href)) return;

  const cachedUrl = appNavigation ? index.href : url.href;
  event.respondWith(caches.match(cachedUrl, { cacheName }).then(response => response ?? fetch(event.request)));
});

self.addEventListener("message", event => {
  const reply = event.ports[0];
  if (event.data?.type !== "GSAT_CHECK_OFFLINE" || !reply) return;

  event.waitUntil((async () => {
    let ready = false;
    try {
      const responses = await Promise.all(assets.map(url => caches.match(url, { cacheName })));
      if (responses.every(response => response?.ok)) {
        await checkOfficialContent(name => caches.match(officialURL(name), {cacheName}));
        ready = true;
      }
    } catch {
      // A cache read failure cannot be reported as offline ready.
    }
    reply.postMessage({ ready });
  })());
});
