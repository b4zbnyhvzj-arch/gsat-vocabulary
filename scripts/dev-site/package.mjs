import {execFileSync} from "node:child_process";
import {readFileSync,writeFileSync,readdirSync,mkdirSync} from "node:fs";
import {join} from "node:path";
import assert from "node:assert/strict";
const out = process.argv[2];
const manifest = join(out,".openai/hosting.json");
const config = JSON.parse(readFileSync(manifest));
assert.equal(config.project_id,"appgprj_6b2d3f19ca788191abd450cb40c53bec");
assert.equal(execFileSync("git",["branch","--show-current"],{encoding:"utf8"}).trim(),"develop");
const sha = execFileSync("git",["rev-parse","HEAD"],{encoding:"utf8"}).trim();
const files = {};
for(const file of readdirSync("dist",{recursive:true,withFileTypes:true})) {
  if(!file.isFile()) continue;
  const path=join(file.parentPath,file.name).slice(5);
  const bytes=readFileSync("dist/"+path);
  assert.deepEqual(bytes,execFileSync("git",["show",sha+":"+path]));
  files[path]=bytes.toString("base64");
}
assert.ok(files["index.html"] && files["study.js"]);
assert.match(readFileSync("dist/environment.js","utf8"),/defaultSheet = ""/);
delete config.static;
writeFileSync(manifest,JSON.stringify(config,null,2)+"\n");
mkdirSync(join(out,"dist/server"),{recursive:true});
writeFileSync(join(out,"dist/server/index.js"),readFileSync("scripts/dev-site/worker.mjs","utf8")+
  "\nconst baseline="+JSON.stringify(sha)+",files="+JSON.stringify(files)+";\n");
