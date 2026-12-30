import {splitGloss, validateBank} from "./bank.js";
import {randomId, senseKey} from "./learning-record.js";
import {contextExample} from "./adaptive-quiz.js";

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

// Owner-approved rewording of existing senses: [english, old pos, old gloss,
// new pos, new gloss]. Only a listed rewording keeps its sense ID and history.
// Keep old rows so devices that skipped a sync can still follow them.
export const SENSE_RENAMES = [
  ["torment","v.","痛苦","v.","使痛苦"],
  ["concerning","prep.","令人擔憂的（形容詞）","adj.","令人擔憂的"],
  ["instruct","v.","告知","v.","（正式）告知"],
  ["intend","v.","預期","v.","預定"],
  ["worldwide","adj.","在全世界","adv.","在全世界"],
  ["preserve","n.","醃漬食品","n.","果醬、水果蜜餞"],
  ["transport","n.","使欣喜若狂（v.）","v.","使欣喜若狂"],
  ["freezing","adj.","僵住不動的（語境）","v.","僵住不動"],
  ["facility","n.","方便性","n.","輕易、流暢"]
];
const phrase = (w,src) => w.partOfSpeech === "phr." || src.kinds?.get(w.id) === "片語";

function splitSense(sense) {
  const whole = {pos:sense.partOfSpeech,meaningZh:sense.meaning};
  const split = splitGloss(sense.meaning,sense.partOfSpeech);
  // Structured rows already carry a label. Only split a plain list of glosses.
  return split.length>1 && split.every(c=>c.pos===whole.pos && c.splitFrom &&
    normalizeGloss(c.splitFrom)===normalizeGloss(whole.meaningZh)) ? split : [whole];
}

// "A；A", or a split segment that already has its own row, is one sense.
function dropRepeats(list) {
  const id = c => JSON.stringify([c.pos,normalizeGloss(c.meaningZh)]);
  const seen = new Set(list.filter(c=>!c.splitFrom).map(id));
  return list.filter(c=>!c.splitFrom || (!seen.has(id(c)) && seen.add(id(c))));
}

function candidates(word, source) {
  if (phrase(word,source)) return [{pos:"phr.",meaningZh:word.chineseMeanings.join("；")}];
  const result = (word.senses ?? []).flatMap(splitSense);
  for (const value of word.chineseMeanings) {
    if (word.senses?.some(s => s.meaning === value)) continue;
    const parsed = splitGloss(value,word.partOfSpeech);
    if (!parsed.length) return [];
    result.push(...parsed);
  }
  return dropRepeats(result);
}

// Cold spelling counts need the same candidates, without allocating persistent IDs.
export function previewSenseWord(word, source = {}) {
  const list = candidates(word, source);
  const view = {wordId:word.id, english:word.english, kind:phrase(word, source) ? "phrase" : "word", senses:list};
  if (list.length < 2) return view;
  const fingerprints = list.map(c => makeFingerprint("", word.id, c.pos, c.meaningZh));
  const seen = new Set(), duplicates = new Set();
  for (const fp of fingerprints) {
    if (seen.has(fp)) duplicates.add(fp);
    seen.add(fp);
  }
  // Reconciliation leaves competing claims pending.
  if (duplicates.size) view.blockedSenses = list.filter((_, i) => duplicates.has(fingerprints[i]));
  view.senses = list.filter((_, i) => !duplicates.has(fingerprints[i]));
  return view;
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

// Only a second reader's sign-off lets an example enter a quiz.
const quizReady = row => row[7] === "可出題" && !!row[8];
export const quizSenseExamples = rows => rows.filter(quizReady);
const describes = (row,wordId,english,sense) => row[1] === wordId && head(row[2]) === head(english) &&
  row[3] === sense.pos && normalizeGloss(row[4]) === normalizeGloss(sense.meaningZh);

// Examples from the 詞義例句 tab for one catalog word, keyed by sense ID. A row
// that no longer names exactly one current sense is left out, never reassigned.
export function senseExamplesFor(word,rows,aliases) {
  const wordId = aliases?.get(word.wordId) ?? word.wordId;
  const result = new Map(word.senses.map(s=>[s.senseId,[]]));
  for (const row of rows) {
    if (row[1] !== wordId) continue;
    const matches = word.senses.filter(s=>describes(row,wordId,word.english,s));
    if (matches.length !== 1) continue;
    result.get(matches[0].senseId).push({exampleId:"sheet:"+row[0],sentence:row[5],translation:row[6],
      reviewed:row[7] !== "待核對" && !!row[8],quizAllowed:quizReady(row)});
  }
  return result;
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
  const sheetId = source.aliases?.get(word.id) ?? word.id;
  for (const row of source.senseExamples ?? []) {
    if (!quizReady(row) || !describes(row,sheetId,word.english,c)) continue;
    const exampleId = "sheet:"+row[0];
    rows.set(exampleId,{exampleId,sentence:row[5],translation:row[6],quizAllowed:true});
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

// Answers on a gloss that was later split prove no particular child sense.
export const isSplitParent = entry => entry?.state === "retired" && entry.splitInto?.length > 0;

// Generations at which a usable context sentence appeared, disappeared, and so
// on. Replaying an answer against its own generation keeps past promotions.
function trackContext(entry,available,generation) {
  const log = entry.contextGenerations;
  if (!log) entry.contextGenerations = available ? [0] : [];
  else if (available !== (log.length%2===1)) log.push(generation);
}

// Fingerprints this candidate had under earlier, listed wordings.
function formerPrints(sourceKey,word,c) {
  return SENSE_RENAMES.filter(([english,,,pos,gloss])=>english===head(word.english) && pos===c.pos &&
    normalizeGloss(gloss)===normalizeGloss(c.meaningZh))
    .map(([,pos,gloss])=>makeFingerprint(sourceKey,word.id,pos,gloss));
}

// Fingerprints of the glosses that v0.17.0 merged into this one entry.
function mergedPrints(entry) {
  return entry.fingerprints.flatMap(fp=>{
    const [sourceKey,wordId,pos,gloss] = JSON.parse(fp);
    const pieces = pos === "phr." ? [] : splitGloss(gloss,pos);
    return pieces.length>1 ? pieces.map(p=>makeFingerprint(sourceKey,wordId,p.pos,p.meaningZh)) : [];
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
    const current = new Set(list.map(c=>makeFingerprint(map.sourceKey,wordId,c.pos,c.meaningZh)));
    for (const c of list) {
      const fp = makeFingerprint(map.sourceKey,wordId,c.pos,c.meaningZh);
      const old = byWord.get(wordId) ?? [];
      const matches = old.filter(e=>e.fingerprints.includes(fp));
      // A wording that is still on the Sheet keeps its own sense.
      const former = formerPrints(map.sourceKey,word,c).filter(f=>!current.has(f));
      if (!matches.length) matches.push(...old.filter(e=>e.fingerprints.some(f=>former.includes(f))));
      // A newly retained G column may correct an inferred verb label. Reuse
      // identity only for an unambiguous, otherwise identical former verb.
      // If that verb was split meanwhile, fold its children back in as well.
      let parents = [];
      if (!matches.length && source.kinds?.get(wordId)==="片語") {
        const print = gloss => makeFingerprint(map.sourceKey,wordId,"v.",gloss);
        const pieces = new Set(splitGloss(c.meaningZh,"v.").filter(p=>p.splitFrom).map(p=>print(p.meaningZh)));
        const whole = old.filter(e=>e.fingerprints.includes(print(c.meaningZh)));
        const children = old.filter(e=>!whole.includes(e) && e.fingerprints.some(f=>pieces.has(f)));
        if (whole.length<=1 && whole.length+children.length===old.length) {
          matches.push(...whole);
          parents = children;
        }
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
      plans.push({word,view,c,fp,former,old,entry,invalid,link,sheet,a,only:list.length===1,parents});
    }
  }
  // Match the entire batch before interpreting an unmatched label as an addition.
  const matched = new Set(plans.filter(p=>p.entry && !p.invalid).map(p=>p.entry.senseId));
  const replaced = new Set();
  for (const p of plans) {
    if (p.invalid) continue;
    for (const e of p.parents) replaced.add(e.senseId);
    // The other merged glosses may since have been reworded or deleted.
    const prints = [p.fp,...p.former];
    const parents = p.old.filter(e=>!matched.has(e.senseId) && mergedPrints(e).some(f=>prints.includes(f)));
    if (parents.length!==1) continue;
    p.parents = parents;
    replaced.add(parents[0].senseId);
  }
  for (const {word,view,c,fp,former,old,entry,invalid,link,sheet,a,only,parents} of plans) {
    const wordId = word.id;
    const possible = old.filter(e=>!matched.has(e.senseId) && !replaced.has(e.senseId) && e.state!=="retired");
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
    delete e.splitInto;
    for (const parent of parents) {
      // Explicit even for partial syncs, which never infer a retirement.
      parent.state = "retired";
      add(parent.splitInto ??= [],e.senseId);
    }
    active.add(e.senseId);
    add(e.fingerprints,fp);
    // Restoring the old Sheet must find this sense, unless another one owns that wording.
    for (const print of former) if (!old.some(o=>o!==e && o.fingerprints.includes(print))) add(e.fingerprints,print);
    add(e.externalIds,c.externalId);
    e.importanceSource = c.importance === null ? null : a.source;
    const linked = examples(word,source,c,only,e.senseId);
    for (const example of linked) add(e.exampleIds,example.exampleId);
    view.kind = phrase(word,source) ? "phrase" : "word";
    view.senses.push({wordId,senseId:e.senseId,pos:c.pos,meaningZh:c.meaningZh,importance:c.importance,examples:linked});
  }
  for (const [i,view] of words.entries()) {
    const word = bank.words[i];
    const full = {...view,verbForms:word.verbForms ?? bank.quizSettings?.wordSettings?.[word.id]?.supplementalVerbForms};
    for (const sense of view.senses) {
      const available = sense.examples.some(x=>x.quizAllowed) && Boolean(contextExample(full,sense));
      trackContext(byId.get(sense.senseId),available,map.generation);
    }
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

// Whether the card of a word holds every meaning the bank has now, each as its own sense. It can
// lack some while a migration waits, and also after one that left a new meaning in `pending`.
// Two meanings that would claim one sense are not covered. When unsure, the answer is no.
export function cardCoverage(catalog) {
  const views = new Map(catalog.words.map(w=>[w.wordId,w]));
  const unresolved = new Set((catalog.conflicts ?? catalog.map?.pending ?? []).map(c=>c.wordId));
  let entries;
  // Earlier wordings, needed only when a meaning is not on the card as it is written now.
  const earlier = (view,{pos,meaningZh}) => {
    if (!entries) {
      entries = new Map();
      for (const e of catalog.map?.entries ?? []) entries.set(e.wordId,[...entries.get(e.wordId) ?? [],e]);
    }
    const fp = makeFingerprint(catalog.map?.sourceKey,view.wordId,pos,meaningZh);
    return (entries.get(view.wordId) ?? []).filter(e=>e.fingerprints.includes(fp) && view.senses.some(s=>s.senseId===e.senseId));
  };
  return word => {
    const view = views.get(word.id);
    if (!view || unresolved.has(word.id) || head(view.english)!==head(word.english)) return false;
    const list = candidates(word,{kinds:new Map([[word.id,view.kind==="phrase" ? "片語" : null]])});
    const claimed = new Set();
    for (const c of list) {
      const same = view.senses.filter(s=>s.pos===c.pos && normalizeGloss(s.meaningZh)===normalizeGloss(c.meaningZh));
      const found = same.length ? same : earlier(view,c);
      if (found.length!==1 || claimed.has(found[0].senseId)) return false;
      claimed.add(found[0].senseId);
    }
    return list.length>0;
  };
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
  if (!text(gloss) || !["en-zh","zh-en","spelling","meaning"].includes(event.skill)) return null;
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

const piecesOf = ({partOfSpeech, meaning}) => {
  // Most cells hold one meaning and no label. Those need no parsing.
  const parts = typeof meaning === "string" && /[;；\r\n.]/.test(meaning) ? splitGloss(meaning,partOfSpeech) : [];
  return parts.length ? parts.map(p=>({pos:p.pos,gloss:normalizeGloss(p.meaningZh)}))
    : [{pos:partOfSpeech ?? null,gloss:typeof meaning === "string" ? normalizeGloss(meaning) : null}];
};

// Which senses an answer, or a cell of the bank, speaks for. The word view and the sense
// view both ask here, so they always count the same days. A cell can hold several senses:
// a question on the whole cell speaks for each. Words without catalog senses use their text,
// and so does a meaning the catalog does not know yet: a migration can wait for a review to end.
export function senseMapping(catalog) {
  const words = new Map(), cache = new Map();
  for (const word of catalog?.words ?? []) if (word.senses.length)
    words.set(word.wordId,{word,ids:new Set(word.senses.map(s=>s.senseId)),former:[]});
  for (const entry of catalog?.map?.entries ?? []) {
    const own = words.get(entry.wordId);
    if (own?.ids.has(entry.senseId)) own.former.push(entry);
  }
  function resolve({wordId,partOfSpeech,meaning}) {
    const pieces = piecesOf({partOfSpeech,meaning}), own = words.get(wordId);
    const byText = p=>senseKey({wordId,partOfSpeech:p.pos,meaning:p.gloss});
    if (!own) return pieces.map(byText);
    const {word,former} = own;
    const find = ({pos,gloss}) => {
      const fits = (p,g) => g===gloss && (!pos || p===pos);
      const now = word.senses.filter(s=>fits(s.pos,normalizeGloss(s.meaningZh))).map(s=>s.senseId);
      // Earlier wordings of a sense, unless another one has that wording by now.
      const hits = now.length ? now : former.filter(e=>e.fingerprints.some(fp=>fits(...JSON.parse(fp).slice(2)))).map(e=>e.senseId);
      return hits.length===1 ? hits : [];
    };
    const whole = typeof meaning === "string" ? find({pos:partOfSpeech,gloss:normalizeGloss(meaning)}) : [];
    if (whole.length) return whole;
    if (word.kind==="phrase") {
      // A phrase is one sense, however many cells it has and whatever label they carry.
      const all = new Set(piecesOf({partOfSpeech:"phr.",meaning:word.senses[0].meaningZh}).map(p=>p.gloss));
      if (pieces.every(p=>all.has(p.gloss))) return [word.senses[0].senseId];
    }
    return [...new Set(pieces.flatMap(p=>{ const known = find(p); return known.length ? known : [byText(p)]; }))];
  }
  return {
    // Null for a word without catalog senses.
    sensesOf:wordId=>words.has(wordId) ? [...words.get(wordId).ids] : null,
    idsOf(item,key=senseKey(item)) {
      const id = item.evidence?.senseId;
      if (id && words.get(item.wordId)?.ids.has(id)) return [id];
      if (!cache.has(key)) cache.set(key,resolve(item));
      return cache.get(key);
    }
  };
}
