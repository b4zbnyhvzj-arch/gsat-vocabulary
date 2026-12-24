import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";

test("DEV only follows develop and blocks private files and arbitrary URLs", async () => {
  const src = readFileSync(new URL("../scripts/dev-site/worker.mjs",import.meta.url),"utf8");
  const sha = "a".repeat(40);
  const requests = [];
  const worker = runInNewContext(src.replace("export default", "worker ="), {
    baseline:"b".repeat(40),files:{"app.js":"","data/words.json":btoa("[]"),"sw.js":""},
    URL, Response, AbortSignal, atob, fetch: async url => {
      requests.push(url);
      return url.includes("info/refs") ? new Response("0040"+sha+" refs/heads/develop\n")
        : new Response("cachePrefix + VERSION");
    }
  });
  const get = path => worker.fetch(new Request("https://example.org/"+path));
  assert.equal((await get("private-bank.json")).status,404);
  assert.equal((await get("app.js")).status,200);
  assert.equal((await worker.fetch(new Request("https://example.org/app.js",{method:"POST"}))).status,405);
  assert.deepEqual(await (await get("data/words.json")).json(),[]);
  assert.match(await (await get("sw.js")).text(),new RegExp(sha));
  assert.equal(requests.length,3);
  assert.ok(requests[0].endsWith("/info/refs?service=git-upload-pack"));
  assert.ok(requests[1].endsWith("/"+sha+"/app.js"));
});

test("update indicator waits for installation and reports failure",async () => {
  const src=readFileSync(new URL("../app.js",import.meta.url),"utf8");
  const wait=runInNewContext(src.slice(src.indexOf("function waitForInstall("),src.indexOf("async function checkAppUpdate("))+"waitForInstall",{setTimeout,clearTimeout});
  for(const state of ["installed","redundant"]) {
    const worker=Object.assign(new EventTarget(),{state:"installing"});
    const pending=wait(worker);
    worker.state=state;
    worker.dispatchEvent(new Event("statechange"));
    if(state==="installed") await pending;
    else await assert.rejects(pending,/安裝失敗/);
  }
});
