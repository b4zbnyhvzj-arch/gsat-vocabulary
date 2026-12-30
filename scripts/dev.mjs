import {fileURLToPath} from "node:url";
import {createServer} from "node:http";
import {readFileSync,writeFileSync,mkdirSync} from "node:fs";
import {execFileSync} from "node:child_process";
import {dirname} from "node:path";
import {verifySource} from "../sheets.js";
import {stampHashes} from "./asset-hashes.mjs";
process.chdir(fileURLToPath(new URL("../",import.meta.url)));
const branch=()=>execFileSync("git",["branch","--show-current"],{encoding:"utf8"}).trim();
const target = process.argv[2];
const current = branch() || process.env.CF_PAGES_BRANCH || process.env.GITHUB_REF_NAME;
if(current !== "develop" && !(current === "main" && target === "build-prod"))
  throw Error("Requires develop or explicit main build-prod");
const blank = process.argv.includes("--blank-source");
if(blank && target !== "build") throw Error("--blank-source requires DEV build");
const sheet=blank ? null : process.env.GSAT_SHEET_ID || readFileSync(".git/gsat-sheet","utf8").trim();
if(!blank) await verifySource(sheet);
const files=new Map();
const mime={html:"text/html",js:"text/javascript",css:"text/css",json:"application/json",png:"image/png",wav:"audio/wav",webmanifest:"application/manifest+json"};
const tracked = execFileSync("git",["ls-files"],{encoding:"utf8"}).trim().split("\n");
const modules = [
  "learning-record.js","mastery.js","review.js","review-session.js","confusion.js","review-scheduler.js",
  "sense-model.js","sense-migration.js","sense-mastery-config.js","sense-mastery.js",
  "adaptive-config.js","adaptive-quiz.js","sense-review.js","tab-swipe.js",
  "meaning-match.js","meaning-quiz.js",
];
for(const name of new Set([...tracked, ...modules])){
  if(!modules.includes(name) && !/^(?:(?:app|attempts|bank|device-sync|environment|learning-data|official-bank|study|pronunciation|quiz|sheets|storage|sw|verb-lexicon)\.js|index\.html|style\.css|manifest\.webmanifest|icons\/[\w-]+\.png|speech\/[\w-]+\.wav|data\/(?:study-content|meaning-answers|advanced-examples|official-bank-manifest|official-bank|quiz-settings|units|words)\.json)$/.test(name)) continue;
  let data=readFileSync(name);
  if(name==="environment.js" && blank){
    const original=execFileSync("git",["show","HEAD:environment.js"]);
    if(!data.equals(original) || !/^export const defaultSheet = "";$/m.test(data.toString()))
      throw Error("Expected committed blank environment.js");
  } else if(name==="environment.js") data=Buffer.from(data.toString().replace('defaultSheet = ""','defaultSheet = '+JSON.stringify(sheet)));
  files.set("/"+name,data);
}
for(const name of ["units","words"]) if(JSON.parse(files.get("/data/"+name+".json")).length!==0) throw Error("Expected empty bank");
if(!files.has("/environment.js")) throw Error("Missing environment.js");
// environment.js was changed above, so sw.js must expect the served bytes. The blank build stays as committed.
if(!blank) files.set("/sw.js",Buffer.from(stampHashes(files.get("/sw.js").toString(),path=>files.get("/"+path))));
if(target==="build" || target==="build-prod"){
  mkdirSync("dist");
  // Pages normally redirects /index.html to /. The SW rejects redirects during install.
  if(target==="build" && process.env.CF_PAGES==="1")
    writeFileSync("dist/_redirects","/index.html / 200\n");
  for(const [path,data] of files){
    mkdirSync(dirname("dist"+path),{recursive:true});
    writeFileSync("dist"+path,data);
  }
} else {
  createServer((req,res)=>{
    const path=req.url.split("?")[0];
    const file=path==="/" ? "/index.html" : path;
    if(req.headers.host!=="127.0.0.1:18765" || !files.has(file)){
      res.writeHead(404).end();return;
    }
    res.writeHead(200,{"Content-Type":mime[file.split(".").pop()],"Cache-Control":"no-store"});
    res.end(files.get(file));
  }).listen(18765,"127.0.0.1",()=>console.log("http://127.0.0.1:18765/"));
}
