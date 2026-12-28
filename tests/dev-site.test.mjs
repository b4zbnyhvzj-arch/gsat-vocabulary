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

test("DEV retries transient update failures only within budget and leaves other origins alone", async () => {
  const src = readFileSync(new URL("../app.js",import.meta.url),"utf8");
  const location = {hostname:"gsat-vocab-dev-ccc8fd7.fizzybasin512.chatgpt.site"};
  const retry = runInNewContext(src.slice(src.indexOf("async function retryDevUpdate"),src.indexOf("async function checkAppUpdate"))+"retryDevUpdate",
    {location,navigator:{onLine:true},setTimeout:fn=>fn()});
  let calls = 0;
  const fail = async () => { calls++; throw Error("500"); };
  assert.equal(await retry(()=>calls < 2 ? fail() : "ready"),"ready");
  calls = 0;
  await assert.rejects(retry(fail),/DEV 更新檢查失敗/);
  assert.equal(calls,5);
  location.hostname = "example.org";
  await assert.rejects(retry(fail),/500/);
  assert.equal(calls,6);
});

test("DEV version lookup survives an abandoned request and caches only completed results", async () => {
  const src = readFileSync(new URL("../scripts/dev-site/worker.mjs",import.meta.url),"utf8");
  const sha = "a".repeat(40);
  let calls = 0;
  const worker = runInNewContext(src.replace("export default", "worker ="), {
    files:{}, URL, Response, AbortSignal, fetch: async () => {
      if (++calls === 1) return new Promise(()=>{});
      return new Response("0040"+sha+" refs/heads/develop\n");
    }
  });
  const get = () => worker.fetch(new Request("https://example.org/dev-version.json"));
  void get();
  const second = get();
  assert.equal(calls,2);
  assert.equal((await (await second).json()).commit,sha);
  assert.equal((await (await get()).json()).commit,sha);
  assert.equal(calls,2);
});

import {execFileSync} from "node:child_process";
import {mkdtempSync, mkdirSync, writeFileSync, rmSync, copyFileSync, existsSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";

test("Sites blank build preserves the committed environment and packages without a source", t => {
  const cwd=mkdtempSync(join(tmpdir(),"gsat-sites-"));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  const run=(cmd,...args)=>execFileSync(cmd,args,{cwd,env:{...process.env,GSAT_SHEET_ID:""},stdio:"pipe"});
  run("git","clone","-q","--no-local",process.cwd(),".");
  run("git","switch","-C","develop");
  for(const name of ["dev.mjs","asset-hashes.mjs"]) copyFileSync("scripts/"+name,join(cwd,"scripts",name));
  const build=(...args)=>run(process.execPath,"scripts/dev.mjs",...args);
  assert.throws(()=>build("build"),/gsat-sheet/);
  writeFileSync(join(cwd,".git/gsat-sheet"),"invalid");
  assert.throws(()=>build("build"),/正確的私人題庫/);
  assert.throws(()=>build("--blank-source"),/requires DEV build/);
  const file=join(cwd,"environment.js");
  const original=readFileSync(file);
  writeFileSync(file,original.toString().replace('= ""','= "invalid"'));
  assert.throws(()=>build("build","--blank-source"),/blank environment/);
  writeFileSync(file,original);
  build("build","--blank-source");
  assert.deepEqual(readFileSync(join(cwd,"dist/environment.js")),original);
  // Every local JS module imported from dist/app.js (recursively) and every sw.js asset must exist in dist/
  const seen = new Set(["app.js"]);
  const queue = ["app.js"];
  while (queue.length) {
    const file = queue.shift();
    const full = join(cwd, "dist", file);
    assert.ok(existsSync(full), `missing built module: ${file}`);
    const code = readFileSync(full, "utf8");
    for (const m of code.matchAll(/(?:from|import)\s*["']\.\/([^"']+\.js)["']/g)) {
      if (!seen.has(m[1])) { seen.add(m[1]); queue.push(m[1]); }
    }
  }
  assert.ok(seen.has("tab-swipe.js"), "app.js imports tab-swipe.js");
  const swText = readFileSync(join(cwd, "dist/sw.js"), "utf8");
  const swAssetsBlock = swText.match(/const assets = \[([\s\S]*?)\]\.map/)?.[1] ?? "";
  for (const m of swAssetsBlock.matchAll(/"\.\/([^"]+)"/g)) {
    assert.ok(existsSync(join(cwd, "dist", m[1])), `missing built sw asset: ${m[1]}`);
  }
  mkdirSync(join(cwd,"site/.openai"),{recursive:true});
  writeFileSync(join(cwd,"site/.openai/hosting.json"),JSON.stringify({project_id:"appgprj_6b2d3f19ca788191abd450cb40c53bec"}));
  run(process.execPath,"scripts/dev-site/package.mjs","site");
  const bundledWorker = readFileSync(join(cwd,"site/dist/server/index.js"),"utf8");
  assert.ok(bundledWorker.includes('"sense-review.js"'));
  assert.ok(bundledWorker.includes('"tab-swipe.js"'));
});
