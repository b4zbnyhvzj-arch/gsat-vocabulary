const VERSION = "v0.19.35";
const CONTENT_REVISION = "unpublished";
const scope = new URL(self.registration.scope);
const cachePrefix = `gsat-vocabulary:${scope.href}:`;
const cacheName = cachePrefix + VERSION + ":shell-r96:official:" + CONTENT_REVISION;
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
  "./meaning-match.js",
  "./meaning-quiz.js",
  "./official-bank.js",
  "./verb-lexicon.js",
  "./storage.js",
  "./bank.js",
  "./data/units.json",
  "./data/words.json",
  "./data/meaning-answers.json",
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

// Written by scripts/asset-hashes.mjs. A test fails when they do not match the files.
// hashes:start
const hashes = {
  "./index.html": "6ebb1a2e40ab2f3938ae186c143f3fd55847c63b588e24756a9cfebfa11cd6fe",
  "./style.css": "23bb6605afe3ce390fcc6b040419231c374ca2004bf2542ad26565ee044f5707",
  "./app.js": "e540839ec8c13e910823e6bc5edcad0d83fd4d07a7b1c2f589d1863c32fb1141",
  "./study.js": "823708c5d414668dee4878c818162ebe7772150d5ecd9599571d7c534be4e6d0",
  "./tab-swipe.js": "f0feaad42ba1dc84bcdb9a41e4a34fbf4ac406b3fb05384ec1379ba2fed4be98",
  "./data/study-content.json": "262e2d11a9929555572ae0d889ca31067301ee28da2e64aa8037709486c200aa",
  "./environment.js": "3bacca8e4a8093cc699a31fef5c3f742a69dc40c58fcb5d26ae8778c07973c59",
  "./device-sync.js": "e8ca897bf1e76129753617df104f59906a5df93eacd26fd8c8b07dbd5816c1e3",
  "./sheets.js": "a57bb48e988fae8538e28da07ebbeda97c838be8ac11194bb4c35771d44df901",
  "./attempts.js": "71b010fd26286a559514c2ad66d1f5c6aff2c569feb261cb6842926f887bd27b",
  "./learning-record.js": "f84b3f0f670d3b76c063b7ff12f3b37fa0240b9db662ca512931652d8d22593b",
  "./mastery.js": "d761b22457cd81cfc9f7eb9f7c560d48eb91ac4c4b11c8d36b9966342a425ecf",
  "./review.js": "86a3520da03777099d1f322a3fce1e36f1827f044bc5d4deb2f6b1e68cf32460",
  "./review-session.js": "7c2b7fed230534e3210e2c0b54eed45a86345422bf653fb4d48d8908bcc96570",
  "./sense-model.js": "e70f7217238140ce11eff5dde99a9391ac8076bd87a4d4805b585adb3a6a032c",
  "./sense-migration.js": "1039d6f8ddf5f5b34809961dee5e70de2766c8e51c56b1b5f5dbdfae6db3d9a4",
  "./sense-mastery-config.js": "98843c9c54ee442a913b9aa635f7e9189f3c0126501e6708a1c9452965466a07",
  "./sense-mastery.js": "4e6b5640f849f2a20b5ef11db6c462d0cbaeabb74d7da8e065a20566d658258c",
  "./adaptive-config.js": "7494265e57f56e8d86041616ee426fe682fa199f19c2ea4607399536441f3045",
  "./adaptive-quiz.js": "1679b71b384c592d524c423006740f3eae32a69cfdbb877c4ebb935989b3bbe8",
  "./sense-review.js": "f08210d6c90e1ef863e65bccf97c963eb374695d63cfaecc3ab7fb3aa7a468ec",
  "./confusion.js": "9b9e5791299d0bf59d5157dc4ec4522df822530fe31903fb534ea023ae9df582",
  "./review-scheduler.js": "aa62c2ac4b253a320fcd12cad87e31cdac5367321bb1484cd26db1995eca6db3",
  "./pronunciation.js": "396f19133c4fce0d5bc6c0c2fb2b123df08308609336de935f4d9b505c2f6d27",
  "./learning-data.js": "68da4919d2869b3e20770ce4ef62897de0818b626645005af06ff0195eec2ea5",
  "./quiz.js": "2272e13702ed1ea42de2c7d9409317fe66b5903a8d34e8febf9ca4a41ce59226",
  "./meaning-match.js": "a7d205f3b1e4dbba3387da3dba1cd327afc3870f7b351f3392f360229cbd4e28",
  "./meaning-quiz.js": "592930328117e3a50de431ed45849c6e40173a99337ca0bd18ef9443710f46d0",
  "./official-bank.js": "44ba6d50d6993eafd1f1e04933a74805526a1b84aca9807a6607d8ac19624837",
  "./verb-lexicon.js": "38663021d5ab6cf3e75ec87fea8c681bdc4a3a82abad7f73677bace515ff8b1b",
  "./storage.js": "93a83c5237a413349534d1284879fc9588aba6e28fe6c7afbda2320e9d7fea02",
  "./bank.js": "b7ff23c75be4b93886efba12dd6158939e214c65a24014c4cc3b42302102c0e8",
  "./data/units.json": "37517e5f3dc66819f61f5a7bb8ace1921282415f10551d2defa5c3eb0985b570",
  "./data/words.json": "37517e5f3dc66819f61f5a7bb8ace1921282415f10551d2defa5c3eb0985b570",
  "./data/meaning-answers.json": "0ea00c3eb2b961cbfdc975695da2c5198fee0931e1bcaa201fd701b08ddcdc8a",
  "./data/quiz-settings.json": "c4c5f411b0eb4bc4df639c7fb6a67a6a21410a7d2c50400dc368f915bfa286eb",
  "./data/advanced-examples.json": "c0a52e3008b59ce46ff80e67a74fe5aaa9ae218a4d297ffaa0b33d788e7e7f04",
  "./data/official-bank-manifest.json": "183e3baf9908fb34d67b042eefcf133d72182b7bd3a7f11d266fc5ed783c41a8",
  "./data/official-bank.json": "564a740ff56767ea6b6ea8612637fcf2c2e872ca43762ba0862a9d80c3dc3807",
  "./manifest.webmanifest": "7a32a93a8ddf1c471f13ae89136a813f7d622f2a01d976acd68e4fc71d59ec83",
  "./icons/apple-touch-icon.png": "ecb4f24ad1c8cd39941371a78cbcdcec50faa4cba9bd48e9bd2c297eada1c3c8",
  "./icons/icon-192.png": "b16c42f9d14e3dfb0f3cba021df59e1874329ecc999e3cd441c0bc3b7fcb3486",
  "./icons/icon-512.png": "f38bb55dcb0dcdbe4d595fac09b60062c63c3f6cc93bb87be5d7eafa78d00ff6",
};
// hashes:end

// Whether a file belongs to this release. The DEV site names the commit of every response, and
// its host adds a script to index.html, so the bytes differ there. Elsewhere the bytes decide.
async function belongs(response, url) {
  if (commit) return response.headers.get("X-DEV-Commit") === commit;
  const expected = hashes["./" + url.slice(scope.href.length)];
  return await sha256(await response.clone().arrayBuffer()) === expected;
}

async function sha256(bytes) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    value => value.toString(16).padStart(2, "0")).join("");
}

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
    const sha = await sha256(bytes);
    if (descriptor?.bytes !== bytes.byteLength || descriptor.sha256 !== sha) throw new Error("Invalid official content bytes");
  }
}

async function fetchAsset(url, attempts = scope.hostname === "gsat-vocab-dev-ccc8fd7.fizzybasin512.chatgpt.site" ? 8 : 3) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const response = await fetch(new Request(url, { cache: "reload", redirect: "error" }));
      // Just after a release, one server may still answer with the previous files. Storing them
      // would mix releases for good, so ask again, or fail and leave the installed one.
      if (response.ok && await belongs(response, url)) return response;
      // Chrome lets an installing worker hold only a few unread no-store responses. Left open, these
      // would block every later request, and the download would neither end nor fail.
      void response.body?.cancel().catch(() => {});
      lastError = new Error(`Asset ${response.ok ? "from another release" : response.status}: ${url}`);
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
