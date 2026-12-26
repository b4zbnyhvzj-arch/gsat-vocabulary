import {validateBank} from "./bank.js";
import {randomId} from "./learning-record.js";

const text = s => typeof s === "string" && !!s.trim();
const parts = new Set("v. vt. vi. n. a. adj. adv. pron. prep. conj. interj. art. det. aux. phr. 未標示".split(" "));
const validId = id => typeof id === "string" && /^s_[0-9a-f]{32}$/.test(id);
const check = ok => { if (!ok) throw Error("詞義資料或身分對照不符。"); };
const shape = (obj, keys) => obj && Object.keys(obj).length === keys.length && keys.every(k => Object.hasOwn(obj,k));
const unique = values => new Set(values).size === values.length;
const importance = n => n === null || (Number.isFinite(n) && n >= 0 && n <= 1);

export function validateWord(word) {
  check(shape(word, ["wordId","unitId","english","kind","senses"]) &&
    [word.wordId,word.unitId,word.english].every(text) && Array.isArray(word.senses));
  check(word.kind === "phrase" ? word.senses.length === 1 :
    word.kind === "word" ? word.senses.length > 0 : word.kind === "legacy" && !word.senses.length);
  for (const s of word.senses) {
    check(shape(s, ["senseId","wordId","pos","meaningZh","importance","examples"]) &&
      validId(s.senseId) && s.wordId === word.wordId && parts.has(s.pos) &&
      text(s.meaningZh) && importance(s.importance) && Array.isArray(s.examples));
    for (const e of s.examples) check(shape(e, ["exampleId","sentence","translation","quizAllowed"]) &&
      text(e.exampleId) && text(e.sentence) && (e.translation === null || text(e.translation)) &&
      typeof e.quizAllowed === "boolean");
    check(unique(s.examples.map(e => e.exampleId)));
  }
  check(unique(word.senses.map(s => s.senseId)));
  return word;
}

export const normalizeGloss = gloss => gloss.normalize("NFKC").replace(/\s+/gu,"")
  .replace(/[、,]/gu,",").replace(/[。.;]+$/u,"");
export const makeFingerprint = (sourceKey,wordId,pos,meaningZh) =>
  JSON.stringify([sourceKey,wordId,pos,normalizeGloss(meaningZh)]);
const head = s => s.normalize("NFKC").trim().toLowerCase();
const phrase = (w,src) => w.partOfSpeech === "phr." || src.kinds?.get(w.id) === "片語";

function splitGloss(value, fallback) {
  const segments = [""];
  let depth = 0;
  for (const char of value) {
    if ("(（[【".includes(char)) depth++;
    if (")）]】".includes(char) && --depth < 0) return [];
    if (!depth && /[;；\r\n]/.test(char)) segments.push("");
    else segments[segments.length-1] += char;
  }
  if (depth) return [];
  const result = [];
  for (const segment of segments.map(s => s.trim()).filter(Boolean)) {
    const label = segment.match(/^([a-z]+\.)\s*(.+)$/i);
    if (label && parts.has(label[1].toLowerCase())) {
      result.push({pos:label[1].toLowerCase(),meaningZh:label[2].trim()});
    } else if (!result.length) {
      if (!parts.has(fallback) || fallback === "未標示") return [];
      result.push({pos:fallback,meaningZh:segment});
    } else result.at(-1).meaningZh += "；" + segment;
  }
  return result;
}

function candidates(word, source) {
  if (phrase(word,source)) return [{pos:"phr.",meaningZh:word.chineseMeanings.join("；")}];
  const result = (word.senses ?? []).map(s => ({pos:s.partOfSpeech,meaningZh:s.meaning}));
  for (const value of word.chineseMeanings) {
    if (word.senses?.some(s => s.meaning === value)) continue;
    const parsed = splitGloss(value,word.partOfSpeech);
    if (!parsed.length) return [];
    result.push(...parsed);
  }
  return result;
}

function approvalRows(src) {
  // An empty call-site override must not shadow the reviewed static manifest.
  const embedded = src.content?.approved ?? [];
  if (!src.approved?.length) return embedded;
  if (!embedded.length || embedded===src.approved) return src.approved;
  return [...src.approved,...embedded];
}

function approvals(src, c) {
  return approvalRows(src).filter(a => a.wordId === c.wordId && a.pos === c.pos &&
    normalizeGloss(a.meaningZh) === normalizeGloss(c.meaningZh) && text(a.source));
}

function examples(word,source,c,only,senseId) {
  const rows = new Map();
  const approved = new Set(approvals(source,c).flatMap(a => a.exampleIds ?? []));
  const key = source.aliases?.get(word.id) ?? word.id;
  const entry = source.content?.entries?.[key] ?? source.content?.entries?.[word.id];
  for (const [exampleId,e] of Object.entries(entry?.examples ?? {})) {
    if (!text(e?.sentence)) continue;
    const linked = e.senseId && (e.senseId === senseId || e.senseId === c.externalId);
    if (e.senseId ? !linked : !only && !approved.has(exampleId)) continue;
    rows.set(exampleId,{exampleId,sentence:e.sentence,translation:text(e.translation)?e.translation:null,
      quizAllowed:e.quizAllowed!==false && Boolean(approved.has(exampleId) || linked || (only && e.quizAllowed===true)) &&
        !/[_＿\p{Script=Han}]|\(\s*\)|\[\s*\]/u.test(e.sentence) && /[.!?]["'”’)]*\s*$/.test(e.sentence)});
  }
  // Position in private content never identifies a sense or grants quiz rights.
  if (only) {
    const row = source.studyRows?.get(word.id);
    const lines = v => typeof v === "string" ? v.split(/\r\n?|\n/).map(s=>s.trim()) : [];
    const zh = lines(row?.[5]);
    const local = [...(word.learning?.examples ?? [])];
    if (text(row?.[0]) && head(row[0]) === head(word.english))
      lines(row[1]).forEach((en,i)=>local.push({en,zh:zh[i]}));
    for (const {en,zh} of local) {
      if (!text(en) || en === "無合適常用詞") continue;
      const exampleId = "local:" + en;
      if (!rows.has(exampleId)) rows.set(exampleId,{exampleId,sentence:en,
        translation:text(zh) && zh !== "無合適常用詞" ? zh : null,quizAllowed:false});
    }
  }
  return [...rows.values()];
}

export function parseCandidates(word,source) {
  const list = candidates(word,source);
  return list.map(raw => {
    const c = {...raw,wordId:word.id};
    const [a] = approvals(source,c);
    c.externalId = a?.externalId ?? null;
    c.importance = a?.importance ?? null;
    c.examples = examples(word,source,c,list.length === 1,a?.senseId);
    return c;
  });
}

const add = (arr,item) => { if (text(item) && !arr.includes(item)) arr.push(item); };
export function reconcileCatalog(bank,source,prior,newId=randomId) {
  validateBank(bank);
  check(text(source.sourceKey));
  const map = structuredClone(prior ?? {version:1,generation:0,sourceKey:source.sourceKey,words:[],entries:[],pending:[]});
  check(map.sourceKey === source.sourceKey && map.version === 1 && Number.isSafeInteger(map.generation));
  check(unique(map.entries.map(e=>e.senseId)) && map.entries.every(e=>validId(e.senseId)));
  map.generation++;
  const present = new Set(bank.words.map(w=>w.id));
  map.pending = source.complete ? [] : map.pending.filter(p=>!present.has(p.wordId));
  const active = new Set(), blocked = new Set(), words = [], plans = [];
  const byId = new Map(map.entries.map(e=>[e.senseId,e]));
  const byWord = new Map();
  for (const entry of map.entries) {
    if (!byWord.has(entry.wordId)) byWord.set(entry.wordId,[]);
    byWord.get(entry.wordId).push(entry);
  }
  const links = new Map(map.words.map(w=>[w.wordId,w]));
  const sheets = new Map(map.words.flatMap(w=>w.sheetIds.map(id=>[id,w.wordId])));
  const external = new Map(map.entries.flatMap(e=>e.externalIds.map(id=>[id,e])));
  const claims = new Map();
  function claim(key) { claims.set(key,(claims.get(key) ?? 0)+1); }
  for (const word of bank.words) {
    const wordId = word.id, sheet = source.aliases?.get(wordId);
    const link = links.get(wordId) ?? {wordId,localAliases:[],sheetIds:[],head:head(word.english)};
    const conflict = link.head !== head(word.english) || (sheet && sheets.has(sheet) && sheets.get(sheet)!==wordId);
    if (!links.has(wordId)) map.words.push(link);
    if (sheet) claim("sheet:"+sheet);
    const list = parseCandidates(word,source);
    const view = {wordId,unitId:word.unitId,english:word.english,kind:"legacy",senses:[]};
    words.push(view);
    if (!list.length || conflict) blocked.add(wordId);
    for (const c of list) {
      const fp = makeFingerprint(map.sourceKey,wordId,c.pos,c.meaningZh);
      const old = byWord.get(wordId) ?? [];
      const matches = old.filter(e=>e.fingerprints.includes(fp));
      // A newly retained G column may correct an inferred verb label. Reuse
      // identity only for an unambiguous, otherwise identical former verb.
      if (!matches.length && source.kinds?.get(wordId)==="片語" && old.length===1 &&
          old[0].fingerprints.includes(makeFingerprint(map.sourceKey,wordId,"v.",c.meaningZh))) {
        matches.push(old[0]);
      }
      const approved = approvals(source,c);
      const a = approved[0];
      const explicit = a?.senseId && byId.get(a.senseId);
      const ext = c.externalId && external.get(c.externalId);
      const entry = explicit || ext || matches[0];
      const invalid = conflict || approved.length > 1 || matches.length > 1 ||
        approved.some(item=>(item.exampleIds ?? []).some(id=>
          approvalRows(source).some(other=>other!==item && other.wordId===wordId && other.exampleIds?.includes(id)))) ||
        (a?.senseId && !explicit) || (entry && entry.wordId !== wordId) ||
        (c.externalId !== null && !text(c.externalId)) ||
        [ext,...matches].some(e=>e && e !== entry);
      claim("fp:"+fp);
      if (entry) claim("id:"+entry.senseId);
      if (c.externalId) claim("ext:"+c.externalId);
      plans.push({word,view,c,fp,old,entry,invalid,link,sheet,a,only:list.length===1});
    }
  }
  // Match the entire batch before interpreting an unmatched label as an addition.
  const matched = new Set(plans.filter(p=>p.entry && !p.invalid).map(p=>p.entry.senseId));
  for (const {word,view,c,fp,old,entry,invalid,link,sheet,a,only} of plans) {
    const wordId = word.id;
    const possible = old.filter(e=>!matched.has(e.senseId) && e.state!=="retired");
    if (invalid || claims.get("fp:"+fp)>1 || (sheet && claims.get("sheet:"+sheet)>1) ||
        (entry && claims.get("id:"+entry.senseId)>1) ||
        (c.externalId && claims.get("ext:"+c.externalId)>1) ||
        (!entry && possible.length && !c.externalId)) {
      blocked.add(wordId);
      map.pending.push({wordId,candidate:c,possibleIds:old.map(e=>e.senseId),reason:"ambiguous-identity"});
      continue;
    }
    add(link.sheetIds,sheet);
    let e = entry;
    if (!e) {
      const senseId = "s_"+newId();
      check(validId(senseId) && !byId.has(senseId));
      e = {wordId,senseId,externalIds:[],fingerprints:[],exampleIds:[],importanceSource:null};
      map.entries.push(e);
      byId.set(senseId,e);
    }
    e.state = "active";
    active.add(e.senseId);
    add(e.fingerprints,fp);
    add(e.externalIds,c.externalId);
    e.importanceSource = c.importance === null ? null : a.source;
    const linked = examples(word,source,c,only,e.senseId);
    for (const example of linked) add(e.exampleIds,example.exampleId);
    view.kind = phrase(word,source) ? "phrase" : "word";
    view.senses.push({wordId,senseId:e.senseId,pos:c.pos,meaningZh:c.meaningZh,importance:c.importance,examples:linked});
  }
  for (const e of map.entries) {
    if (active.has(e.senseId)) continue;
    if (blocked.has(e.wordId) && e.state !== "retired") e.state = "pending";
    else if (source.complete) e.state = "retired";
  }
  const synonyms = new Map();
  for (const word of bank.words) {
    const row = source.studyRows?.get(word.id);
    const entries = source.content?.entries;
    const entry = entries?.[source.aliases?.get(word.id)] ?? entries?.[word.id];
    const terms = Array.isArray(entry?.synonyms) ? entry.synonyms.map(t=>t?.word ?? t) : [];
    if (text(row?.[0]) && head(row[0])===head(word.english) && text(row[3]))
      terms.push(...row[3].split(/[;,；，、\n]/));
    const clean = terms.filter(t=>text(t) && t.trim()!=="無合適常用詞");
    if (clean.length) synonyms.set(word.id,clean);
  }
  return {words:words.map(validateWord),map,synonyms:Object.fromEntries(synonyms),conflicts:map.pending,bankToken:JSON.stringify(bank)};
}

export function resolveEvent(event,catalog) {
  if (!text(event?.id) || !text(event.wordId)) return null;
  const entries = catalog.map.entries.filter(e=>e.wordId===event.wordId);
  const bind = (e,reason) => ({eventId:event.id,senseId:e.senseId,reason});
  if (event.evidence) {
    const e = entries.find(e=>e.senseId===event.evidence.senseId);
    return e && event.evidence.v===1 && text(event.evidence.rootId) &&
      Number.isSafeInteger(event.evidence.generation) && event.evidence.generation>0 &&
      event.evidence.generation<=catalog.map.generation ? bind(e,"explicit") : null;
  }
  const gloss = event.meaning ?? (event.skill==="zh-en" ? event.prompt :
    event.skill==="en-zh" ? event.correctAnswer : null);
  if (!text(gloss) || !["en-zh","zh-en","spelling"].includes(event.skill)) return null;
  const matches = entries.filter(e=>e.state!=="pending" && e.fingerprints.some(fp=>{
    const [, ,pos,meaning] = JSON.parse(fp);
    return (!event.partOfSpeech || pos===event.partOfSpeech) && meaning===normalizeGloss(gloss);
  }));
  if (matches.length!==1) return null;
  if (event.version===2 && text(event.partOfSpeech) && text(event.meaning)) return bind(matches[0],"exact");
  if (entries.length!==1 || catalog.conflicts.some(c=>c.wordId===event.wordId)) return null;
  const word = catalog.words.find(w=>w.wordId===event.wordId);
  return word ? bind(matches[0],word.kind==="phrase" ? "phrase":"single") : null;
}
