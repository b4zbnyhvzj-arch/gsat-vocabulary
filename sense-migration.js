import {BANK_STORAGE_KEY,validateBank} from "./bank.js";
import {createStudyStorage,STORAGE_KEY} from "./storage.js";
import {readEvent,randomId} from "./learning-record.js";
import {isSplitParent,reconcileCatalog,resolveEvent,validateWord} from "./sense-model.js";

const revisionKey = "gsat-vocabulary:restore-revision:v1";
const check = ok => { if (!ok) throw Error("詞義備份、來源或版本不符，已停止。"); };
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const number = n => Number.isSafeInteger(n) && n>=0;
const text = value => typeof value==="string" && !!value.trim();
const find = (rows,kind,id="current") =>
  rows.find(r=>r.id[0]==="sense-v1" && r.id[2]===kind && r.id[3]===String(id))?.value;
const row = (tx,kind,id,value) => ({id:["sense-v1",tx.guard.revision ?? "",kind,String(id)],value});
const history = raw => createStudyStorage({getItem:()=>raw[STORAGE_KEY],setItem(){}}).readState();

function validateCatalog(catalog) {
  const {map,words} = catalog;
  check(map.version===1 && number(map.generation) && text(map.sourceKey) &&
    Array.isArray(map.words) && Array.isArray(map.pending) && Array.isArray(map.entries));
  const ids = new Map();
  for (const entry of map.entries) {
    check(/^s_[0-9a-f]{32}$/.test(entry.senseId) && !ids.has(entry.senseId) &&
      text(entry.wordId) && ["active","pending","retired"].includes(entry.state) &&
      Array.isArray(entry.externalIds) && Array.isArray(entry.exampleIds) &&
      Array.isArray(entry.fingerprints) && entry.fingerprints.length &&
      (entry.splitInto===undefined || Array.isArray(entry.splitInto)) &&
      (entry.contextGenerations===undefined || (Array.isArray(entry.contextGenerations) &&
        entry.contextGenerations.every(number))));
    for (const fp of entry.fingerprints) {
      const [source,word,pos,meaning] = JSON.parse(fp);
      check(source===map.sourceKey && word===entry.wordId && text(pos) && text(meaning));
    }
    ids.set(entry.senseId,entry.wordId);
  }
  for (const entry of map.entries)
    check((entry.splitInto ?? []).every(id=>id!==entry.senseId && ids.get(id)===entry.wordId));
  const seen = new Set();
  for (const word of words) for (const s of validateWord(word).senses) {
    check(ids.get(s.senseId)===word.wordId && !seen.has(s.senseId));
    seen.add(s.senseId);
  }
  check(new Set(words.map(w=>w.wordId)).size===words.length);
  return ids;
}

export function parseSenseBackup(textValue,scope) {
  const b = JSON.parse(textValue);
  check(b?.schemaVersion===1 && b.format==="gsat-sense-private" && b.scope && scope &&
    ["environment","origin","sourceKey"].every(k=>text(scope[k]) && scope[k]===b.scope[k]) &&
    Number.isFinite(Date.parse(b.createdAt)) && number(b.sequence) && number(b.epoch) &&
    (b.revision===null || text(b.revision)) && b.raw?.[revisionKey]===b.revision &&
    Object.hasOwn(b.raw,BANK_STORAGE_KEY) && Object.hasOwn(b.raw,STORAGE_KEY) &&
    Array.isArray(b.rows) && Array.isArray(b.meta));
  for (const [k,v] of Object.entries(b.raw)) {
    check((v===null || typeof v==="string") && ([BANK_STORAGE_KEY,STORAGE_KEY,revisionKey,
      "gsat:sheets-aliases","gsat:sheets-imported","gsat:sheets-study:v1","gsat:sheets-kinds:v1"].includes(k) ||
      k.startsWith("gsat-vocabulary:reading:v1:")));
    if (v===null || k===revisionKey) continue;
    const value = JSON.parse(v);
    if (k.startsWith("gsat-vocabulary:reading:v1:")) check(value && text(value.id));
    if (k.startsWith("gsat:sheets-")) {
      check(Array.isArray(value) && value.every(pair=>Array.isArray(pair) && pair.length===2 &&
        text(pair[0]) && (k==="gsat:sheets-study:v1" ? Array.isArray(pair[1]) &&
          pair[1].every(item=>item===null || typeof item==="string") : text(pair[1]))));
      check(new Map(value).size===value.length);
    }
  }
  if (b.raw[BANK_STORAGE_KEY]!==null) validateBank(JSON.parse(b.raw[BANK_STORAGE_KEY]));
  history(b.raw);
  const events = new Map(), orders = new Set(), keys = new Set(), catalogs = new Map();
  for (const r of b.rows) {
    const e = readEvent(r);
    check(e && e.id===r.id && !events.has(r.id) && (r.revision ?? null)===b.revision &&
      Array.isArray(r.row) && r.row.length===15 && r.row[0]===r.id && r.row[14]===e.wordId &&
      [undefined,0,1,2].includes(r.pending));
    if (e.version===2) {
      check(number(e.order) && e.order>0 && e.order<=b.sequence && !orders.has(e.order));
      orders.add(e.order);
    }
    events.set(e.id,e);
  }
  check(orders.size===b.sequence);
  for (const r of b.meta) {
    const {id,value} = r;
    check(Array.isArray(id) && id[1]===(b.revision ?? "") && !keys.has(JSON.stringify(id)) &&
      !Object.hasOwn(r,"pending") && !Object.hasOwn(r,"row"));
    keys.add(JSON.stringify(id));
    if (id[0]==="review-v1") {
      check(id.length===3 && text(id[2]) && (["sequence","before-v2","session"].includes(id[2]) ||
        id[2].startsWith("skill:")));
    } else {
      check(id[0]==="sense-v1" && id.length===4 && text(id[3]) &&
        ["head","generation","session","schedule","decision","binding"].includes(id[2]));
      if (id[2]==="head" || id[2]==="session") check(id[3]==="current");
      if (id[2]==="decision") check(value.id===id[3] && number(value.sequence) &&
        value.sequence<=b.sequence && number(value.order) && typeof value.familiar==="boolean");
      if (id[2]==="generation") {
        catalogs.set(id[3],validateCatalog(value));
        check(String(value.map.generation)===id[3]);
      }
    }
  }
  check((b.meta.find(r=>r.id[0]==="review-v1" && r.id[2]==="sequence")?.value ?? 0)===b.sequence);
  const head = find(b.meta,"head");
  check((head?.epoch ?? 0)===b.epoch && (!head || (number(head.sequence) && head.sequence<=b.sequence &&
    typeof head.enabled==="boolean" && (!head.enabled || catalogs.has(String(head.generation))))));
  check(same(b.map,find(b.meta,"generation",head?.generation)?.map ?? null));
  for (const generation of catalogs.keys())
    check(Array.isArray(find(b.meta,"binding",generation)));
  for (const decision of b.meta.filter(r=>r.id[0]==="sense-v1" && r.id[2]==="decision"))
    check([...catalogs.values()].some(ids=>ids.has(decision.value.senseId)));
  for (const r of b.meta.filter(r=>r.id[0]==="sense-v1" && r.id[2]==="binding")) {
    const seen = new Set();
    for (const binding of r.value) {
      const e = events.get(binding.eventId);
      const expected = e && resolveEvent(e,find(b.meta,"generation",r.id[3]));
      check(expected && expected.senseId===binding.senseId && expected.reason===binding.reason &&
        !seen.has(e.id) && catalogs.get(r.id[3])?.get(binding.senseId)===e.wordId &&
        ["exact","explicit","single","phrase"].includes(binding.reason));
      seen.add(e.id);
    }
  }
  for (const e of events.values()) if (e.evidence)
    check(catalogs.get(String(e.evidence.generation))?.get(e.evidence.senseId)===e.wordId);
  return b;
}

export async function backupBeforeMigration(tx) {
  const backup = await tx.capture();
  const id = randomId();
  const serialized = JSON.stringify(backup);
  parseSenseBackup(serialized,tx.scope);
  await tx.put([row(tx,"backup",id,backup)]);
  const saved = tx.getMeta ? await tx.getMeta("backup",id) : find(await tx.metadata({includeBackups:true}),"backup",id);
  check(JSON.stringify(saved)===serialized);
  return {id,guard:tx.guard,backup:parseSenseBackup(serialized,tx.scope)};
}

function eventsOf(backup) {
  return backup.rows.map(readEvent).sort((a,b)=>(a.order ?? 0)-(b.order ?? 0) ||
    Date.parse(a.at)-Date.parse(b.at) || a.id.localeCompare(b.id));
}

// Reading a projection never rewrites the legacy mistake mirror.
export function readProjection(backup) {
  const {meta,sequence,epoch} = backup;
  const head = find(meta,"head");
  const catalog = head?.enabled ? find(meta,"generation",head.generation) : null;
  const events = eventsOf(backup);
  // Keep these bindings on disk, but show the answers as unassigned history.
  const split = new Set((catalog?.map.entries ?? []).filter(isSplitParent).map(e=>e.senseId));
  const bindings = catalog ? find(meta,"binding",head.generation).filter(b=>!split.has(b.senseId)) : [];
  const bound = new Set(bindings.map(b=>b.eventId));
  // An unfinished review holds back the migration, which stores the bindings of ordinary
  // answers. Until then bind the newer ones here, so that they already count as mistakes.
  const waiting = e => catalog && !head.autoMigrationPaused && !head.rolledBack &&
    (head.needsBinding || (e.order ?? 0)>head.sequence);
  const entries = new Map();
  for (const entry of catalog?.map.entries ?? []) {
    if (!entries.has(entry.wordId)) entries.set(entry.wordId,[]);
    entries.get(entry.wordId).push(entry);
  }
  const unmatched = new Map(), misses = new Map();
  for (const e of events) {
    if (catalog && !bound.has(e.id) && (e.evidence || waiting(e))) {
      const binding = resolveEvent(e,{...catalog,map:{...catalog.map,entries:entries.get(e.wordId) ?? []}});
      if (binding && !split.has(binding.senseId)) { bindings.push(binding); bound.add(e.id); }
    }
    if (!e.isCorrect) misses.set(e.wordId,(misses.get(e.wordId) ?? 0)+1);
    if (bound.has(e.id)) continue;
    if (!unmatched.has(e.wordId)) unmatched.set(e.wordId,{wordId:e.wordId,missCount:0,
      familiar:false,lastMissedAt:null,eventIds:[]});
    const bucket = unmatched.get(e.wordId);
    bucket.eventIds.push(e.id);
    if (!e.isCorrect) { bucket.missCount++; bucket.lastMissedAt=e.at; }
  }
  for (const m of history(backup.raw).mistakes) {
    const extra = Math.max(0,m.missCount-(misses.get(m.wordId) ?? 0));
    if (!extra && !unmatched.has(m.wordId)) continue;
    const bucket = unmatched.get(m.wordId) ?? {wordId:m.wordId,missCount:0,eventIds:[]};
    bucket.missCount += extra;
    bucket.familiar = m.familiar;
    if (extra) bucket.lastMissedAt = m.lastMissedAt;
    unmatched.set(m.wordId,bucket);
  }
  const decisions = meta.filter(r=>r.id[0]==="sense-v1" && r.id[2]==="decision").map(r=>r.value);
  return {catalog,events,bindings,legacy:[...unmatched.values()],decisions,epoch,sequence};
}

async function digest(source) {
  const data = JSON.stringify(source,(_,v)=>v instanceof Map ?
    [...v].sort(([a],[b])=>a.localeCompare(b)) : v);
  const bytes = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(data));
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
}
const result = (head,changed) => ({generation:head.generation,epoch:head.epoch,backupId:head.backupId,changed});

export async function migrateSenses(tx,bank,source,{forceEnable=false}={}) {
  const {revision,epoch,sequence,bankToken} = tx.guard;
  const get = async (kind,id)=>tx.getMeta ? tx.getMeta(kind,id) : find(await tx.metadata(),kind,id);
  const head = await get("head");
  // A rollback may leave a valid older catalog enabled. Keep that projection
  // visible until an explicit re-enable, even if the current source differs.
  const paused = head && (head.autoMigrationPaused || head.rolledBack || !head.enabled);
  if (paused && forceEnable!==true) return {...result(head,false),backupId:"",paused:true};
  check(bankToken==="null" || bankToken===JSON.stringify(bank));
  // Older catalogs ignored embedded approvals even when they were in the digest.
  // 4/5 split every top-level semicolon and record parent-to-child lineage.
  // 6/7 follow listed rewordings, and recover words an earlier sync left pending.
  const policyVersion = source.content?.approved?.length ? 7 : 6;
  const migrationKey = [revision,policyVersion,bankToken==="null" ? JSON.stringify(bank) : bankToken,await digest(source)];
  if (!paused && head?.enabled && same(head.migrationKey,migrationKey)) {
    if (tx.hasMeta && head.sequence===sequence && !head.needsBinding) {
      check(await tx.hasMeta("generation",head.generation) && await tx.hasMeta("binding",head.generation));
      return result(head,false);
    }
    const active = await get("generation",head.generation);
    const bindings = await get("binding",head.generation);
    check(active?.map?.generation===head.generation && Array.isArray(bindings));
    if (head.sequence!==sequence || head.needsBinding) {
      const known = new Set(bindings.map(b=>b.eventId));
      const events = tx.history ? await tx.history() : eventsOf(await tx.capture());
      const extra = events.filter(e=>!e.evidence && !known.has(e.id))
        .map(e=>resolveEvent(e,active)).filter(Boolean);
      if (tx.extendBindings) await tx.extendBindings(head.generation,extra);
      else await tx.put([row(tx,"binding",head.generation,bindings.concat(extra)),
        row(tx,"head","current",{...head,sequence,needsBinding:false})]);
    }
    return result(head,false);
  }
  const rows = await tx.metadata();
  check((await tx.load())?.status!=="active" && find(rows,"session")?.status!=="active");
  const {id,backup} = await backupBeforeMigration(tx);
  // A rollback changes visibility, never destroys identity assigned after the snapshot.
  const prior = rows.filter(r=>r.id[2]==="generation").map(r=>r.value.map)
    .sort((a,b)=>b.generation-a.generation)[0];
  check(Boolean(head)===Boolean(prior));
  const catalog = reconcileCatalog(bank,source,prior);
  const generation = catalog.map.generation;
  validateCatalog(catalog);
  const bindings = [];
  for (const event of eventsOf(backup)) {
    const binding = resolveEvent(event,catalog);
    check(!event.evidence || binding);
    if (binding) bindings.push(binding);
  }
  const next = {enabled:true,generation,epoch:epoch+1,sequence,bankToken,backupId:id,migrationKey};
  await tx.put([row(tx,"generation",generation,catalog),row(tx,"binding",generation,bindings),
    row(tx,"head","current",next)]);
  return result(next,true);
}

export async function rollbackSenseMigration(tx,backupId) {
  const rows = await tx.metadata();
  const head = find(rows,"head");
  const saved = tx.getMeta ? await tx.getMeta("backup",backupId) :
    find(await tx.metadata({includeBackups:true}),"backup",backupId);
  const backup = parseSenseBackup(JSON.stringify(saved),tx.scope);
  check(backup.revision===tx.guard.revision && head?.epoch===tx.guard.epoch);
  if (head.rolledBack===backupId) return result(head,false);
  check(head.backupId===backupId && head.epoch===backup.epoch+1 &&
    find(rows,"session")?.status!=="active");
  const previous = find(backup.meta,"head");
  if (previous?.enabled) {
    for (const kind of ["generation","binding"]) {
      const earlier = find(backup.meta,kind,previous.generation);
      check(same(earlier,find(rows,kind,previous.generation)));
    }
    check(previous.bankToken===tx.guard.bankToken);
  }
  const next = {...(previous ?? {enabled:false,generation:0,disabledByRollback:true}),epoch:head.epoch+1,
    autoMigrationPaused:true,needsBinding:true,sequence:tx.guard.sequence,bankToken:tx.guard.bankToken,rolledBack:backupId,backupId};
  await tx.put([row(tx,"head","current",next)]);
  return result(next,true);
}

export async function restoreSenseBackup(tx,text) {
  return tx.restorePrivate(parseSenseBackup(text,tx.scope));
}
