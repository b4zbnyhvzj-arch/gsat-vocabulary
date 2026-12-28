import test from "node:test";
import assert from "node:assert/strict";
import {production,defaultSheet} from "../environment.js";
import {authorize,request,verifySource} from "../sheets.js";
import {registerDevice,syncService} from "../device-sync.js";

test("unknown origins cannot enroll, write or contact the production service",async t=>{
  assert.equal(production,false);
  assert.equal(defaultSheet,"");
  await assert.rejects(verifySource("other"),/正確/);
  const network=t.mock.method(globalThis,"fetch",()=>{throw Error("network")});
  await assert.rejects(registerDevice("test"),/DEV/);
  await assert.rejects(request("test",":batchUpdate",{}),/DEV/);
  for(const op of ["append","disconnect","read"])
    await assert.rejects(syncService("a".repeat(64),op,[]),/DEV/);
  assert.equal(network.mock.callCount(),0);
});
test("DEV uses only read-only Sheets scope",async t=>{
  t.after(()=>delete globalThis.google);
  globalThis.google={accounts:{oauth2:{initTokenClient:options=>({
    requestAccessToken:()=>options.callback({access_token:options.scope})
  })}}};
  assert.equal(await authorize("123-example.apps.googleusercontent.com"),
    "https://www.googleapis.com/auth/spreadsheets.readonly");
});

test("DEV ignores empty spacer rows but keeps incomplete entries for validation", async ()=>{
  const {parseSheetRanges}=await import("../sheets.js");
  const values=[[["教材類別"]],[["單字 ID",...Array(8),"舊紀錄 ID"],[],["incomplete"]],[[...Array(11),"題目 ID"],[]]];
  assert.deepEqual(parseSheetRanges(values),[[],[["incomplete"]],[],["KK 音標","例句中文翻譯","搭配詞中文翻譯"]]);
});

test("runtime, settings and offline worker agree on the release", async () => {
  const {APP_VERSION} = await import("../learning-data.js");
  const {readFileSync} = await import("node:fs");
  const read = name => readFileSync(new URL("../"+name, import.meta.url),"utf8");
  assert.ok(read("index.html").includes('app-version">v'+APP_VERSION+'<'));
  assert.ok(read("sw.js").includes('const VERSION = "v'+APP_VERSION+'";'));
});

test("sw.js carries the hash of every offline file as it is now", async () => {
  const {readFileSync} = await import("node:fs");
  const {stampHashes} = await import("../scripts/asset-hashes.mjs");
  const read = path => readFileSync(new URL("../"+path, import.meta.url));
  const sw = read("sw.js").toString();
  assert.ok(stampHashes(sw, read) === sw, "sw.js hashes are out of date. Run: node scripts/asset-hashes.mjs");
  assert.notEqual(stampHashes(sw, path => path === "app.js" ? "changed" : read(path)), sw);
});
