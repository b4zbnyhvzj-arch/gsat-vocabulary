import {SYNONYM_CONFLICT_GROUPS, ADAPTIVE_CONFIG as config} from "./adaptive-config.js";
import {quizReadyWords, splitGloss} from "./bank.js";
import {randomId} from "./learning-record.js";
import {schoolDay} from "./mastery.js";
import {documentedForms, isBaseOnlyVerb} from "./verb-lexicon.js";

export {config as ADAPTIVE_CONFIG};

const key = value => value.normalize("NFKC").toLowerCase().replace(/\s+/gu, "");
// Raw cells such as "方案；n. 陰謀" would otherwise make every noun share gloss "n".
const labels = new Set("n v vt vi a adj adv pron prep conj interj art det aux phr".split(" "));
const glosses = value => key(value).split(/[\p{P}\p{S}]+/u).filter(g => g && !labels.has(g));
const conflictGroup = new Map(SYNONYM_CONFLICT_GROUPS.flatMap((terms,i)=>terms.map(term=>[key(term),i])));
const verb = pos => ["v.", "vi.", "vt."].includes(pos);
const posKey = pos => verb(pos) ? "v." : pos === "a." ? "adj." : pos;
const overlaps = (a,b) => {
  for (const item of a) if (b.has(item)) return true;
  return false;
};

function principalParts(word) {
  const base = key(word.english);
  if (isBaseOnlyVerb(base)) return null;
  const forms = word.verbForms;
  const pair = forms && key(forms.base) === base ? [forms.past, forms.pastParticiple] : documentedForms(base);
  return pair ? [word.english, ...pair] : null;
}

const plurals = new Map(Object.entries({
  man:"men", woman:"women", child:"children", person:"people", foot:"feet", tooth:"teeth",
  mouse:"mice", goose:"geese", sheep:"sheep", fish:"fish", deer:"deer", life:"lives", knife:"knives"
}));
// Catalog words omit bank triples. Recognize common exceptions for standalone
// example checks, while the factory always supplies bank forms when available.
const irregular = new Map(Object.entries({
  go:"went gone", do:"did done", have:"had", run:"ran", make:"made", see:"saw seen",
  eat:"ate eaten", take:"took taken", write:"wrote written", give:"gave given", get:"got gotten",
  swim:"swam swum", come:"came", begin:"began begun", speak:"spoke spoken", read:"read",
  put:"put", cut:"cut", hit:"hit", sit:"sat", win:"won", buy:"bought", teach:"taught",
  bring:"brought", say:"said", know:"knew known", find:"found", think:"thought"
}));
// With no bank evidence, do not infer a past tense for an unknown verb.
const regularVerbs = new Set(("address walk talk work play jump watch wash try study carry travel open close "+
  "like love move use dance smile live bake help call look ask answer need want visit finish change start").split(" "));
function formsFor(word,pos) {
  const base = key(word.english);
  const forms = new Set([base]);
  if (pos !== "n." && !verb(pos)) return forms;
  if (verb(pos) && isBaseOnlyVerb(base)) return forms;
  const regular = /[^aeiou]y$/.test(base) ? base.slice(0,-1)+"ies" :
    /(?:s|x|z|ch|sh|go|do)$/.test(base) ? base+"es" : base+"s";
  if (!verb(pos)) {
    forms.add(plurals.get(base) ?? regular);
    return forms;
  }
  const parts = principalParts(word);
  if (parts) {
    for (const part of parts.slice(1)) for (const variant of part.split(/[/,、]/)) forms.add(key(variant));
  } else if (irregular.has(base)) {
    for (const variant of irregular.get(base).split(" ")) forms.add(variant);
  } else if (/^(stop|plan|drop|shop)$/.test(base)) forms.add(base+base.at(-1)+"ed");
  else if (regularVerbs.has(base)) {
    forms.add(/[^aeiou]y$/.test(base) ? base.slice(0,-1)+"ied" : base+(/e$/.test(base) ? "d" : "ed"));
  }
  if (base === "be") return new Set(["be","am","is","are","was","were","been","being"]);
  forms.add(base === "have" ? "has" : regular);
  // Use attested past forms to resolve stress-dependent consonant doubling.
  const doubled = base + base.at(-1);
  if (/ie$/.test(base)) forms.add(base.slice(0,-2)+"ying");
  else if (/[^eoy]e$/.test(base)) forms.add(base.slice(0,-1)+"ing");
  else if (forms.has(doubled+"ed") || /^(run|swim|begin|get|sit|win|put|cut|hit|stop|plan)$/.test(base))
    forms.add(doubled+"ing");
  else if (!/[^aeiou][aeiou][bdgklmnprtz]$/.test(base) || forms.has(base+"ed"))
    forms.add(base+"ing");
  return forms;
}

export function contextExample(word,sense) {
  if (word.wordId !== sense.wordId || word.kind === "phrase") return null;
  const forms = formsFor(word,sense.pos);
  const allForms = new Set(forms);
  for (const other of word.senses ?? []) {
    for (const form of formsFor(word,other.pos)) allForms.add(form);
  }
  for (const example of sense.examples) {
    const {sentence} = example;
    if (example.quizAllowed !== true || !example.exampleId?.trim() ||
        /[_＿\p{Script=Han}]|\(\s*\)|\[\s*\]/u.test(sentence) || !/[.!?]["'”’)]*\s*$/.test(sentence)) continue;
    if (word.senses?.some(s => s.senseId !== sense.senseId &&
        s.examples.some(e => e.quizAllowed && key(e.sentence) === key(sentence)))) continue;
    const tokens = [...sentence.matchAll(/[\p{L}\p{M}\p{N}]+(?:[-’'][\p{L}\p{M}\p{N}]+)*/gu)];
    const hits = tokens.filter(m => allForms.has(key(m[0])));
    if (tokens.length > 1 && hits.length === 1 && forms.has(key(hits[0][0]))) {
      const [match] = hits;
      return {example, range:[match.index, match.index + match[0].length]};
    }
  }
  return null;
}

function graph(pairs) {
  const edges = new Map();
  function add(a,b) {
    if (!edges.has(a)) edges.set(a,new Set());
    edges.get(a).add(b);
  }
  for (const [a,b] of pairs ?? []) { add(a,b); add(b,a); }
  return edges;
}

function freeze(value) {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

export function disambiguationMode({strict,approvedPairs}) {
  return (strict ?? Boolean(approvedPairs?.length)) ? "strict" : "heuristic";
}

function liveSynonyms(word,source,synonyms) {
  const row = source?.studyRows?.get(word.wordId);
  const terms = [synonyms?.get(word.wordId),source?.synonyms?.get(word.wordId)];
  if (typeof row?.[0]==="string" && key(row[0])===key(word.english)) terms.push(row[3]);
  return terms.flatMap(t=>t instanceof Set ? [...t] : t ?? []);
}

// An invalid row can leave the whole word without catalog senses. Reserve
// each possible POS only for unlabeled cells. Never turn these into questions.
function reserveRawMeanings(word, reserve) {
  const positions = word.partOfSpeech.split(/\s*&\s*/);
  for (const meaningZh of word.chineseMeanings) {
    const mapped = word.senses?.filter(s => s.meaning === meaningZh);
    if (mapped?.length) {
      for (const {partOfSpeech:pos} of mapped) reserve({pos,meaningZh});
      continue;
    }
    for (const pos of positions) {
      // A stray bracket must not erase inline POS labels. Keep a punctuation
      // boundary so the gloss before the bracket still blocks other answers.
      let parsed = splitGloss(meaningZh, pos);
      if (!parsed.length) parsed = splitGloss(meaningZh.replace(/[()（）\[\]【】]/gu, "、"), pos);
      if (!parsed.length && pos === "未標示") parsed = [{pos,meaningZh}];
      parsed.forEach(reserve);
    }
  }
}

// Eligibility and collision evidence are separate: even unresolved identities
// and words outside the selected units can make a spelling prompt ambiguous.
export function createSpellingCheck(words, raw, conflicts = []) {
  const index = new Map(), pending = new Map();
  // Without a part of speech, a meaning may be any of them, so it can match them all.
  const tokens = ({pos,meaningZh}) => glosses(meaningZh).flatMap(g => [posKey(pos)+":"+g,"*:"+g]);
  const unlabeled = pos => posKey(pos) === "未標示";
  for (const {wordId,candidate} of conflicts) {
    if (!candidate?.pos || !candidate.meaningZh) continue;
    if (!pending.has(wordId)) pending.set(wordId,[]);
    pending.get(wordId).push(candidate);
  }
  for (const word of words) {
    const name = key(word.english);
    if (!name || word.kind === "phrase") continue;
    const reserve = sense => {
      for (const token of tokens(sense)) {
        if (!index.has(token)) index.set(token,new Set());
        index.get(token).add(name);
      }
    };
    word.senses.forEach(reserve);
    const blocked = word.blockedSenses ?? pending.get(word.wordId);
    if (blocked?.length) blocked.forEach(reserve);
    else if (!word.senses.length && raw?.has(word.wordId))
      reserveRawMeanings(raw.get(word.wordId), reserve);
  }
  return (word, sense) => {
    if (word.kind !== "word" || !word.english.trim() || word.english.length > 200) return false;
    const names = glosses(sense.meaningZh).map(g => unlabeled(sense.pos) ? index.get("*:"+g)
      : new Set([...index.get(posKey(sense.pos)+":"+g) ?? [],...index.get("未標示:"+g) ?? []]));
    return names.length > 0 && names.every(set => set?.size === 1);
  };
}

// An English option is a headword, or a verb with its forms: "go / went / gone".
export const shownWords = text => [text,text.split(" / ")[0]];

// The factory never offers a wrong option whose meaning also answers the prompt.
// Its options may be older than these words, so ask again whether that still holds.
export function createOptionCheck(words) {
  const tokens = meaning => glosses(meaning).flatMap(g =>
    conflictGroup.has(g) ? [g,"#"+conflictGroup.get(g)] : [g]);
  const heads = new Map();
  for (const {english,chineseMeanings} of words) {
    const name = key(english);
    if (!heads.has(name)) heads.set(name,new Set());
    for (const meaning of chineseMeanings) for (const token of tokens(meaning)) heads.get(name).add(token);
  }
  const answers = (name,meaning) => tokens(meaning).some(token => heads.get(name)?.has(token));
  // The learner picks the word on screen, whichever row holds that word by now.
  return q => q.options.every(o => o.isCorrect || !(q.skill === "zh-en"
    ? shownWords(o.text).some(word => answers(key(word),q.meaning)) : answers(key(q.english),o.text)));
}

export function createSenseFactory(ctx) {
  const {bank,catalog,approvedPairs} = ctx;
  const requireApproved = disambiguationMode(ctx)==="strict";
  const approved = requireApproved ? graph(approvedPairs) : null;
  const excluded = graph(bank.quizSettings?.excludedPairs);
  const ready = new Set(quizReadyWords(bank.words).map(w => w.id));
  const raw = new Map(bank.words.map(w => [w.id,w]));
  const units = new Map(bank.units.map(u => [u.id,u]));
  const heads = new Map(), entries = new Map();
  const canSpell = createSpellingCheck(catalog.words, raw, catalog.conflicts);
  // Aggregate even non-testable meanings and homographs before checking alternatives.
  function index(english, meaning) {
    const name = key(english);
    if (!heads.has(name)) heads.set(name,{forms:new Set([name]), meanings:new Set(), senses:[], blocked:new Set(), groups:new Set()});
    const head = heads.get(name);
    for (const gloss of glosses(meaning)) head.meanings.add(gloss);
    return head;
  }
  for (const w of bank.words) {
    for (const meaning of w.chineseMeanings) index(w.english,meaning);
  }
  for (const word of catalog.words) {
    const source = raw.get(word.wordId);
    if (!source) continue;
    const verbForms = source.verbForms ?? bank.quizSettings?.wordSettings?.[word.wordId]?.supplementalVerbForms;
    const full = {...word,verbForms};
    const synonyms = catalog.synonyms?.[word.wordId];
    const terms = [...(source.learning?.synonyms ?? []),...(Array.isArray(synonyms) ? synonyms : []),
      ...liveSynonyms(word,ctx.source,ctx.synonyms)];
    for (const sense of word.senses) {
      const head = index(word.english,sense.meaningZh);
      head.senses.push(sense);
      for (const form of formsFor(full,sense.pos)) head.forms.add(form);
      for (const term of terms) {
        const value = term?.word ?? term;
        if (typeof value!=="string") continue;
        for (const token of value.normalize("NFKC").split(/[,;、\r\n]/)) {
          if (token.trim() && token.trim()!=="無合適常用詞") head.forms.add(key(token));
        }
      }
      for (const id of excluded.get(word.wordId) ?? []) head.blocked.add(id);
      if (word.kind === "word" && ready.has(word.wordId) && glosses(sense.meaningZh).length)
        entries.set(sense.senseId,{word:full,sense,head,source,cache:new Map()});
    }
  }

  for (const head of heads.values()) {
    for (const token of [...head.forms,...head.meanings]) {
      if (conflictGroup.has(token)) head.groups.add(conflictGroup.get(token));
    }
  }

  function compatible(a,b) {
    return (!approved || approved.get(a.sense.senseId)?.has(b.sense.senseId)) &&
      a.head !== b.head && !a.head.blocked.has(b.word.wordId) && !b.head.blocked.has(a.word.wordId) &&
      !overlaps(a.head.groups,b.head.groups) && !overlaps(a.head.forms,b.head.forms) && !overlaps(a.head.meanings,b.head.meanings);
  }

  function pickCandidates(target,triple,random,samePosFirst=false) {
    const {word,sense} = target;
    if (approved) {
      const candidates = [];
      for (const id of approved.get(sense.senseId) ?? []) {
        const entry = entries.get(id);
        if (entry && (!triple || principalParts(entry.word)) && compatible(target,entry)) candidates.push(entry);
      }
      return candidates;
    }
    const sameUnitSamePos = [], samePos = [], sameUnit = [], otherPos = [];
    for (const entry of entries.values()) {
      if (entry === target || (triple && !principalParts(entry.word)) || !compatible(target,entry)) continue;
      if (entry.word.unitId === word.unitId) {
        if (posKey(entry.sense.pos) === posKey(sense.pos)) sameUnitSamePos.push(entry);
        else sameUnit.push(entry);
      } else if (samePosFirst && posKey(entry.sense.pos) === posKey(sense.pos)) {
        samePos.push(entry);
      } else {
        otherPos.push(entry);
      }
    }
    const shuffle = list => {
      if (!random) return list;
      const copy = [...list];
      for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.min(i, Math.floor(random() * (i + 1)));
        [copy[i], copy[j]] = [copy[j], copy[i]];
      }
      return copy;
    };
    return [...shuffle(sameUnitSamePos), ...shuffle(samePos), ...shuffle(sameUnit), ...shuffle(otherPos)];
  }

  function prepare(target,skill,random=null) {
    const {word,sense,head} = target;
    const prompt = sense.pos+" "+sense.meaningZh;
    if (skill === "spelling") {
      if (!canSpell(word,sense)) return null;
      return {prompt,options:[],exampleId:null,range:null};
    }
    if (!["zh-en","en-zh","context-sense"].includes(skill)) return null;
    const english = skill === "zh-en";
    const wantsForms = english && verb(sense.pos) && !isBaseOnlyVerb(word.english);
    // Distractors never share this headword, so en-zh has one right answer even
    // without a sentence. Show one when it exists to point at the exact sense.
    const wantsExample = skill === "context-sense" || (skill === "en-zh" &&
      head.senses.some(s=>s !== sense && posKey(s.pos) === posKey(sense.pos)));
    const hint = wantsExample ? contextExample(word,sense) : null;
    if (skill === "context-sense" && !hint) return null;

    let triple = wantsForms && Boolean(principalParts(word));
    let selected = choose(target,triple,random,wantsForms && !triple);
    // Too few verbs with known forms. Ask with base forms, never invent any.
    if (!selected && triple) selected = choose(target,triple = false,random,true);
    if (!selected) return null;
    return {
      prompt:hint?.example.sentence ?? (english ? prompt : word.english+" "+sense.pos),
      exampleId:hint?.example.exampleId ?? null, range:hint?.range ?? null,
      options:selected.map(entry=>({
        wordId:entry.word.wordId,senseId:entry.sense.senseId,isCorrect:entry===target,
        text:triple ? principalParts(entry.word).join(" / ") : english ? entry.word.english : entry.sense.meaningZh
      }))
    };
  }

  function choose(target,triple,random,samePosFirst) {
    const candidates = pickCandidates(target,triple,random,samePosFirst);
    const selected = [target];
    function search(start) {
      if (selected.length === config.options) return true;
      for (let i=start; i<=candidates.length-(config.options-selected.length); i++) {
        const entry = candidates[i];
        if (!selected.every(other=>compatible(other,entry))) continue;
        selected.push(entry);
        if (search(i+1)) return true;
        selected.pop();
      }
      return false;
    }
    return search(0) ? selected : null;
  }

  function template(id,skill) {
    const entry = entries.get(id);
    if (!entry) return null;
    if (!entry.cache.has(skill)) entry.cache.set(skill,prepare(entry,skill));
    return entry.cache.get(skill);
  }
  return {
    probe:(id,skill)=>!!template(id,skill),
    build(senseId,skill,random=Math.random) {
      const entry = entries.get(senseId);
      const data = entry ? (approved ? template(senseId,skill) : prepare(entry,skill,random)) : null;
      if (!data) return null;
      const {word:{wordId,unitId,english},sense,source} = entry;
      const options = [...data.options];
      for (let i=options.length-1;i>0;i--) {
        const j = Math.min(i,Math.floor(random()*(i+1)));
        [options[i],options[j]] = [options[j],options[i]];
      }
      const id = randomId();
      return freeze({...data,id,rootId:id,wordId,senseId,unitId,english,partOfSpeech:sense.pos,
        meaning:sense.meaningZh,skill,options,attempt:0,generation:catalog.map.generation,
        textbook:units.get(unitId)?.textbook ?? null,material:source.source?.material ?? null});
    }
  };
}

const day = 86400000;
function activity(state,now,events) {
  const elapsed = at => Math.max(0,(now-Date.parse(at))/day);
  const age = state?.lastAt ? elapsed(state.lastAt) : config.ageDays;
  // State.history holds IDs only. With no event lookup the latest miss is
  // observable, but an earlier miss followed by a correction may be unknown.
  const recent = (state?.lastAt && state.unresolvedMistake && age <= config.recentDays) ||
    state?.history?.some(id=>{
      const event = events.get(id);
      return event?.isCorrect === false && elapsed(event.at) <= config.recentDays;
    });
  return {age,recent:Boolean(recent)};
}

function priority({age,recent},sense) {
  return (recent ? config.errorBoost : 1) * (1+Math.min(1,age/config.ageDays)) *
    (1+config.importanceGain*(sense.importance ?? 0));
}

const isNew = state => !state?.lastAt && !state?.history?.length && !state?.mastery;
function reasonFor(state,level,{age,recent}) {
  if (recent) return "recent-mistake";
  if (isNew(state)) return "new";
  if (level === 3) return "check";
  if (age > config.ageDays) return "stale";
  return level === 2 ? "consolidate" : "strengthen";
}
const mixKeys = ["strengthen","strengthen","consolidate","check"];
export const emptyMix = () => ({new:0,strengthen:0,consolidate:0,check:0});

function weighted(items,weight,random) {
  let mark = random()*items.reduce((sum,item)=>sum+weight(item),0);
  for (const item of items) if ((mark -= weight(item)) < 0) return item;
  return items.at(-1);
}

function available(probe,id,level,state) {
  // One right answer already gives Lv2. The kinds of Lv1 come first until a second right day.
  if (level === 2 && state?.proof?.days < 2) {
    const first = config.skills[1].filter(skill=>probe(id,skill));
    if (first.length) return first;
  }
  const skills = config.skills[level].filter(skill=>probe(id,skill));
  if (skills.length || level < 2) return skills;
  const fallback = ["spelling","zh-en"].find(skill=>probe(id,skill));
  return fallback ? [fallback] : [];
}

// Turns about one question in four into typing the meaning. Runs after the senses are chosen,
// so neither they nor their order depend on it. Takes places spread over the round and never
// two in a row. With too few familiar senses there are simply fewer.
function placeTyped(questions,ctx,typed,random) {
  const size = questions.length, today = schoolDay(ctx.now);
  const count = of => questions.reduce((map,q)=>map.set(of(q),(map.get(of(q)) ?? 0)+1),new Map());
  const heads = count(q=>key(q.english)), kinds = count(q=>q.skill);
  const easy = q => q.skill === "zh-en" || q.skill === "en-zh";
  // Spelling and sentences never lose more than half of their questions in a round.
  const spare = new Map([...kinds].map(([skill,n])=>[skill,Math.floor(n/2)]));
  const ready = questions.map(q=>{
    const {mastery=0,proof} = ctx.states.get(q.senseId) ?? {};
    if (mastery < config.typedLevel || heads.get(key(q.english)) > 1) return null;
    // Only spelling or a sentence can raise such a sense early, unless today's right answer
    // completes its days, which counts for typing just the same.
    if (mastery === 2 && !easy(q) && !(proof?.days >= 2 && !proof.tried.has(today))) return null;
    return typed(q);
  });
  const chosen = new Set();
  const free = i => ready[i] && !chosen.has(i) && !chosen.has(i-1) && !chosen.has(i+1) &&
    (easy(questions[i]) || spare.get(questions[i].skill) > 0);
  function take(places) {
    const first = places.filter(i=>easy(questions[i])), from = first.length ? first : places;
    if (!from.length) return false;
    const i = from[Math.min(from.length-1,Math.floor(random()*from.length))], {skill} = questions[i];
    if (!easy(questions[i])) spare.set(skill,spare.get(skill)-1);
    chosen.add(i);
    return true;
  }
  const places = [...questions.keys()];
  const want = Math.max(0,Math.ceil(size/config.typedEvery-.5));
  for (let n=0;n<want;n++) take(places.filter(i=>Math.floor(i*want/size)===n && free(i)));
  // A stretch without a familiar sense leaves its place to the one farthest from the others.
  while (chosen.size < want) {
    const gap = i => Math.min(...[...chosen].map(c=>Math.abs(c-i)));
    const open = places.filter(free), widest = Math.max(...open.map(gap));
    if (!take(open.filter(i=>gap(i)===widest))) break;
  }
  return questions.map((q,i)=>chosen.has(i) ? ready[i] : q);
}

// `scope.typed` makes the typed question for a question about a sense, or null.
export function planAdaptive(ctx,scope) {
  const {probe,build} = createSenseFactory(ctx);
  const {random=Math.random} = scope;
  const units = new Set(scope.unitIds);
  const words = scope.wordIds && new Set(scope.wordIds);
  const senses = scope.senseIds && new Set(scope.senseIds);
  const ready = new Set(quizReadyWords(ctx.bank.words).map(w=>w.id));
  const events = new Map(ctx.events?.map(event=>[event.id,event]));
  const questions = [], skipped = [], pool = [], insights = {}, mix = emptyMix();
  const counts = new Map(), availableIds = new Map();
  const history = new Map(Object.entries(scope.draws ?? {}).map(([id,ids])=>[id,new Set(ids)]));
  for (const word of ctx.catalog.words) {
    const {wordId,kind,unitId} = word;
    if (kind !== "word" || !ready.has(wordId) || !units.has(unitId) || (words && !words.has(wordId))) continue;
    for (const [i,sense] of word.senses.entries()) {
      const {senseId} = sense;
      if (senses && !senses.has(senseId)) continue;
      const state = ctx.states.get(senseId);
      const level = state?.mastery ?? 0;
      const skills = available(probe,senseId,level,state);
      if (!skills.length) {
        skipped.push({wordId,senseId,reason:"unavailable"});
        continue;
      }
      counts.set(wordId,0);
      if (!availableIds.has(unitId)) availableIds.set(unitId,new Set());
      availableIds.get(unitId).add(wordId);
      const recency = activity(state,ctx.now,events);
      pool.push({unitId,wordId,senseId,level,skills,head:key(word.english),score:priority(recency,sense),
        mix:isNew(state) ? "new" : mixKeys[level],
        insight:{level,reason:reasonFor(state,level,recency),senseIndex:i+1,senseTotal:word.senses.length}});
    }
  }
  for (const [id,ids] of availableIds) {
    history.set(id,new Set([...(history.get(id) ?? [])].filter(w=>ids.has(w))));
  }
  const limit = Math.min(scope.draws ? counts.size : Infinity,Math.floor(scope.limit ?? counts.size));
  while (pool.length && questions.length < limit) {
    const round = pool.reduce((min,c)=>Math.min(min,counts.get(c.wordId)),Infinity);
    const cycle = pool.filter(c=>counts.get(c.wordId) === round);
    const fresh = cycle.filter(c=>!history.get(c.unitId).has(c.wordId));
    const next = scope.draws && fresh.length ? fresh : cycle;
    let eligible = next;
    for (let gap=config.gap;gap>0;gap--) {
      const recent = questions.slice(-gap);
      const spaced = next.filter(c=>recent.every(q=>q.wordId !== c.wordId && key(q.english) !== c.head));
      if (spaced.length) { eligible = spaced; break; }
    }
    const buckets = config.weights.map(()=>[]);
    for (const item of eligible) buckets[item.level].push(item);
    const levels = buckets.map((_,i)=>i).filter(i=>buckets[i].length);
    const level = weighted(levels,i=>config.weights[i],random);
    const item = weighted(buckets[level],c=>c.score,random);
    const skill = weighted(item.skills,()=>1,random);
    const question = build(item.senseId,skill,random);
    questions.push(question);
    insights[question.id] = item.insight;
    mix[item.mix]++;
    const seen = history.get(item.unitId);
    if (seen.size===availableIds.get(item.unitId).size) seen.clear();
    seen.add(item.wordId);
    pool.splice(pool.indexOf(item),1);
    counts.set(item.wordId,round+1);
  }
  const drawnWordIds = Object.fromEntries([...history].map(([id,seen])=>[id,[...seen]]));
  return {questions:scope.typed ? placeTyped(questions,ctx,scope.typed,random) : questions,insights,mix,skipped,drawnWordIds,disambiguationMode:disambiguationMode(ctx),status:questions.length ? "active" : "empty"};
}
