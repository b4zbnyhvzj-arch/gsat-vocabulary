import {production} from "./environment.js";
import {validateBank} from "./bank.js";

const endpoint = "https://sheets.googleapis.com/v4/spreadsheets/";
export const headers = ["事件 ID","作答時間 UTC","耗時毫秒","測驗模式","單元 ID","單字 ID","題目","選項 JSON","選取序號","作答","正解序號","正確答案","答對","使用提示","本機單字 ID"];
const check = condition => { if (!condition) throw Error("試算表欄位、ID 或筆數不符，已停止同步。"); };
const key = (book, unit) => JSON.stringify([book, unit]);
const normal = s => s.trim().toLowerCase();

export function prepareSheets(bank, [index, rows, legacy], baseline=new Map()) {
  const next = structuredClone(bank);
  const imported=new Map();
  const studyRows = new Map();
  const old = new Map(legacy.map(([english, forms, id]) => [id, {english, forms}]));
  const units = new Map(), ids = new Set(), aliases = new Map();
  const existing = new Map(bank.words.map(w => [w.id,w]));
  for (const [book, label, count] of index) {
    if (book === "合計" || book === "操作規則" || !book) continue;
    check(label && Number.isInteger(+count) && !units.has(key(book,label)));
    const name = book+" "+label;
    const id = "gsheet-"+encodeURIComponent(name);
    let unit = next.units.find(u => u.id===id || u.name===name || (u.textbook===book && u.name===label));
    if (!unit && +count) {
      unit = {id,name,textbook:book};
      next.units.push(unit);
    }
    units.set(key(book,label), {unit,left:+count});
  }
  const head = (unitId, english) => JSON.stringify([unitId,normal(english)]);
  const names = new Map(), localNames = new Map();
  for (const w of bank.words) {
    if (baseline.has(w.id) || w.source.material.startsWith("Sheets ")) continue;
    const k = head(w.unitId, w.english);
    if (!localNames.has(k)) localNames.set(k, []);
    localNames.get(k).push(w);
  }
  for (const [,book,label,english] of rows) {
    if (!english) continue;
    const k = head(units.get(key(book,label))?.unit?.id, english);
    names.set(k, (names.get(k) ?? 0) + 1);
  }
  for (const row of rows) {
    const [id,book,label,english,meaning,raw,kind,,,oldId] = row;
    const group = units.get(key(book,label));
    check(id && !ids.has(id) && english && meaning && group?.unit && group.left-- > 0);
    ids.add(id);
    const unitId = group.unit.id;
    if (oldId) check(old.get(oldId)?.english === english);
    const forms = raw || old.get(oldId)?.forms || "";
    const triple = forms.split(/[；：]/).at(-1).split(/\s+\/\s+/);
    const verb = triple.length===3 && triple[0]===english;
    const partOfSpeech = verb || forms.includes("通常用原形") ? "v." :
      kind==="片語" ? "phr." : /^(n\.|名詞)/.test(forms) ? "n." :
      /^(adj\.|形容詞)/.test(forms) ? "adj." :
      /^(adv\.?|副詞)(?=$|[\s/／；：(（])/i.test(forms.trim()) ? "adv." :
      /^(prep\.?|介系詞)(?=$|[\s/／；：(（])/i.test(forms.trim()) ? "prep." : "未標示";
    // A legacy name match is safe only when both sides are unambiguous.
    const name = head(unitId,english);
    const candidates = names.get(name) === 1 ? localNames.get(name) ?? [] : [];
    const compatible = candidates.length === 1 && (partOfSpeech === "未標示" ||
      candidates[0].partOfSpeech.split(/\s*&\s*/).some(p => p === partOfSpeech ||
        (partOfSpeech === "v." && ["vt.","vi."].includes(p)) || (partOfSpeech === "adj." && p === "a.")));
    const prior = existing.get(id) || (oldId && existing.get(oldId)) ||
      (compatible ? candidates[0] : null);
    if (row.slice(11).some(Boolean)) studyRows.set(prior?.id ?? id, [english, row[11], row[12], row[13], row[14], row[16], row[17], row[15]]);
    if (prior) {
      check(normal(prior.english)===normal(english) && !aliases.has(prior.id));
      aliases.set(prior.id,id);
      // Only move or refresh unedited imports. Local edits and quiz settings win.
      if (prior.id!==id || baseline.get(id)!==JSON.stringify(prior) || prior.source.material !== "Sheets "+id || prior.verificationStatus!=="unverified" ||
          prior.senses || prior.learning || Object.hasOwn(bank.quizSettings.wordSettings,prior.id)) continue;
    }
    const word = {id,unitId,english,chineseMeanings:[meaning],partOfSpeech,
      source:{material:"Sheets "+id,page:forms||null},verificationStatus:"unverified"};
    if (verb) word.verbForms={base:english,past:triple[1],pastParticiple:triple[2]};
    imported.set(id,JSON.stringify(word));
    if (prior) next.words[next.words.findIndex(w=>w.id===id)] = word;
    else next.words.push(word);
    aliases.set(id,id);
  }
  check(ids.size && [...units.values()].every(g=>g.left===0));
  return {bank:validateBank(next), aliases, imported, studyRows, kinds:extractKinds(rows,aliases)};
}

// The sync service checks the headers, then sends every word with all 18 columns.
// Anything narrower is incomplete: the device keeps the study rows it has.
export const completeStudyColumns = rows => Array.isArray(rows) && rows.length > 0 &&
  rows.every(row => Array.isArray(row) && row.length === 18 && row.every(cell => typeof cell === "string"));

// A renamed, missing or repeated header says nothing about its values, so keep the
// ones already here while the cell they describe is unchanged. Positions are those
// of a study row: [position, cell it describes].
const optionalStudy = {"KK 音標":[7,0], "例句中文翻譯":[5,1], "搭配詞中文翻譯":[6,2]};
export function keepUnreadStudy(result, previous, unread = []) {
  for (const [id, old] of previous) {
    if (!result.aliases.has(id) || !Array.isArray(old)) continue;
    for (const name of unread) {
      const [at, source] = optionalStudy[name];
      const row = result.studyRows.get(id) ?? [old[0],"","","",""];
      if (!old[at] || row[source] !== old[source]) continue;
      row[at] = old[at];
      result.studyRows.set(id,row);
    }
  }
}

// Overlay the read-only Sheet on study cards only. Never persist it in the quiz bank.
export function studyCard(word, row) {
  if (!Array.isArray(row) || typeof row[0] !== "string" || normal(row[0]) !== normal(word.english)) return word;
  const local = word.learning ?? {};
  // Keep empty positions until English and Chinese have been paired.
  const split = (value, separator) => typeof value === "string"
    ? value.split(separator).map(s => s.trim() === "無合適常用詞" ? "" : s.trim()) : [];
  const lines = /\r\n?|\n/;
  const phrases = /[;；]|\r\n?|\n/;
  const translations = split(row[5], lines);
  const meanings = split(row[6], phrases);
  return {...word, kk: typeof row[7] === "string" ? row[7].trim() : "", learning: {
    ...local,
    examples: [...(local.examples ?? []), ...split(row[1], lines)
      .map((en,i) => ({en, zh: translations[i]})).filter(item => item.en)],
    collocations: [...(local.collocations ?? []), ...split(row[2], phrases)
      .map((phrase,i) => ({phrase, meaning: meanings[i]})).filter(item => item.phrase)],
    ...Object.fromEntries(["synonyms", "antonyms"].map((field,i) =>
      [field, [...(local[field] ?? []), ...split(row[i+3], phrases).filter(Boolean)]])),
  }};
}

export async function request(token, path, body) {
  if (!production && body) throw Error("DEV 僅可讀取題庫。");
  const id=localStorage.getItem("gsat:sheet");
  if (!id) throw Error("請用私人連結或試算表 ID 連結題庫，也可以載入 GSAT-984.json。");
  await verifySource(id);
  const response = await fetch(endpoint+id+path,{headers:{Authorization:"Bearer "+token,
    "Content-Type":"application/json"},method:body?"POST":"GET",redirect:"error",
    cache:"no-store",signal:AbortSignal.timeout(20000),body:body && JSON.stringify(body)});
  if (!response.ok) {
    const detail=await response.json().catch(()=>null);
    const reason=detail?.error?.details?.find(x=>x.reason)?.reason;
    if (response.status===401) throw Error("Google 授權已到期，請重新登入。");
    if (response.status===403) throw Error("Google 403："+(reason==="SERVICE_DISABLED"?"專案未啟用 Sheets API。":
      reason==="ACCESS_TOKEN_SCOPE_INSUFFICIENT"?"請重新授權並勾選試算表權限。":"請確認登入的帳號有試算表存取權和編輯權。"));
    if (response.status===404) throw Error("Google 404：找不到試算表，請確認登入帳號。");
    throw Error("Google 同步失敗 "+response.status);
  }
  return response.json();
}

async function ranges(token, names) {
  const query = new URLSearchParams();
  for (const name of names) query.append("ranges",name);
  return (await request(token,"/values:batchGet?"+query)).valueRanges.map(r=>r.values||[]);
}
export async function readSheets(token) {
  return parseSheetRanges(await ranges(token,
    ["'單元索引'!A:D","'單字總表'!A:R","'英文單字庫'!B6:M"]), true);
}
export function parseSheetRanges([[a,...index],[b,...rows],[c,...legacy]], requireStudy = false) {
  check(a[0]==="教材類別" && b[0]==="單字 ID" && b[9]==="舊紀錄 ID" && c[11]==="題目 ID");
  if (requireStudy || b.length > 11 || rows.some(row => row.length > 11)) {
    check(["英文例句","常用搭配詞","同義字","反義字"].every((name,i) => b[11+i] === name));
  }
  const unread = Object.keys(optionalStudy).filter(name => b.filter(title => title === name).length !== 1);
  const [kk, exampleZh, phraseZh] = Object.keys(optionalStudy).map(name => unread.includes(name) ? -1 : b.indexOf(name));
  const words = rows.filter(row=>row.some(Boolean)).map(row => {
    if (!row[kk] && !row[exampleZh] && !row[phraseZh]) return row.slice(0,15);
    const word = row.slice(0,15);
    word[15] = row[kk];
    word[16] = row[exampleZh];
    word[17] = row[phraseZh];
    return word;
  });
  return [index,words,legacy.filter(r=>r[11]).map(r=>[r[0],r[2],r[11]]),unread];
}

// Optional tab: one row is one example for one sense. Senses are named by word
// ID, part of speech and gloss, because each device creates its own sense IDs.
export const senseExampleHeaders = ["例句 ID","單字 ID","英文標準詞形","詞性","中文義項","英文例句","例句中譯","核對狀態","核對者","備註"];
const exampleStates = ["待核對","已核對","可出題"];

// Returns null when this is not the expected tab. A bad row is skipped, never guessed.
export function parseSenseExamples([header,...values] = []) {
  if (!senseExampleHeaders.slice(0,9).every((name,i) => header?.[i] === name)) return null;
  const ids = new Set();
  return values.map(row => Array.from({length:9},(_,i) => String(row[i] ?? "").trim())).filter(row => {
    if (row.slice(0,7).some(cell => !cell) || !exampleStates.includes(row[7]) || ids.has(row[0])) return false;
    return ids.add(row[0]);
  });
}

// A device keeps the parsed rows. Check them again, as storage can be damaged.
export const parseStoredSenseExamples = raw =>
  parseSenseExamples([senseExampleHeaders,...JSON.parse(raw || "[]")]);

// Requested apart from the word tabs: a missing tab fails a whole batchGet.
export async function readSenseExamples(token) {
  try { return parseSenseExamples((await ranges(token,["'詞義例句'!A1:I"]))[0]); }
  catch { return null; }
}

// A unique named range and its row are committed atomically. A concurrent
// retry cannot append the same UUID even if the first response was lost.
export async function upload(token, events) {
  if (!events.length) return;
  const [[header],ids] = await ranges(token,["'作答紀錄'!A1:O1","'作答紀錄'!A2:A"]);
  check(JSON.stringify(header)===JSON.stringify(headers));
  const known = new Set(ids.map(row=>row[0]));
  const requests=[];
  for (const event of events) {
    if (known.has(event[0])) continue;
    known.add(event[0]);
    requests.push({addNamedRange:{namedRange:{name:"evt_"+event[0].replaceAll("-","_"),
      range:{sheetId:21002503,startRowIndex:0,endRowIndex:1,startColumnIndex:0,endColumnIndex:1}}}});
    requests.push({appendCells:{sheetId:21002503,fields:"userEnteredValue",rows:[{
      values:event.map(value=>({userEnteredValue:{[typeof value==="boolean"?"boolValue":typeof value==="number"?"numberValue":"stringValue"]:value}}))
    }]}});
  }
  if (requests.length) await request(token,":batchUpdate",{requests});
}

let identityReady;
export function prepareIdentity() {
  if (globalThis.google?.accounts?.oauth2) return Promise.resolve();
  if (!identityReady) identityReady=new Promise((resolve,reject)=>{
    const script=document.createElement("script");
    const timer=setTimeout(()=>script.onerror(),15000);
    script.src="https://accounts.google.com/gsi/client";
    script.onload=()=>{clearTimeout(timer);resolve();};
    script.onerror=()=>{
      clearTimeout(timer);
      identityReady=null;
      script.remove();
      reject(Error("無法載入 Google 登入服務，請確認網路後再按同步。"));
    };
    document.head.append(script);
  });
  return identityReady;
}

export function authorize(clientId, readOnly = false) {
  checkClient(clientId);
  return new Promise((accept,fail)=>{
    const timer=setTimeout(()=>fail(Error("等待授權逾時，請再按同步並允許登入視窗。")),90000);
    const resolve=value=>{clearTimeout(timer);accept(value);};
    const reject=error=>{clearTimeout(timer);fail(error);};
    const start=()=>google.accounts.oauth2.initTokenClient({client_id:clientId,
      scope:"https://www.googleapis.com/auth/spreadsheets" + (production && !readOnly ? "" : ".readonly"),include_granted_scopes:false,
      callback:r=>r.access_token?resolve(r.access_token):reject(Error("未取得 Google 授權。")),
      error_callback:e=>reject(Error(e.type==="popup_closed" ? "登入視窗已關閉，未收到授權。請在 Safari 分頁重新同步。" : "請允許登入視窗並重試。"))}).requestAccessToken();
    if (globalThis.google?.accounts?.oauth2) return start();
    prepareIdentity().then(()=>{try {start();} catch(e){reject(e);}},reject);
  });
}
function checkClient(id) {
  if (!/^\d+-[a-z0-9_-]+\.apps\.googleusercontent\.com$/i.test(id)) throw Error("請先設定 Google OAuth 網頁用戶端 ID。");
}

export async function verifySource(id) {
  const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(id));
  if (Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,"0")).join("")!=="7f3aa9f3ffd82b0a4ffac45b3548cb32c216bdb0b1f840f7c6ccd7d71cf7c3bb") throw Error("請選取正確的私人題庫檔。");
}

// Preserve the original G column even when verb-form inference took precedence.
export function extractKinds(rows,aliases) {
  const kinds = new Map(rows.map(row => [row[0], row[6]]));
  return new Map([...aliases].filter(([,remote])=>kinds.get(remote)).map(([local,remote]) => [local,kinds.get(remote)]));
}

export function senseSource(rows, aliases, studyRows, options={}) {
  return {...options, aliases, studyRows,
    kinds:rows.length ? extractKinds(rows,aliases) : options.kinds ?? new Map()};
}

// Two-pass shrink-first rollback guarantees total storage never exceeds the
// pre-write footprint during recovery, even when one key shrinks and another grows.
export function writeSyncStorageAtomically(storage, entries) {
  const snapshots = entries.map(([key, next]) => ({
    key,
    prev: storage.getItem(key),
    next,
  }));
  const written = [];
  try {
    for (const item of snapshots) {
      if (item.next === null) storage.removeItem(item.key);
      else storage.setItem(item.key, item.next);
      written.push(item);
    }
  } catch (writeError) {
    const rollbackErrors = [];
    const restore = item => {
      try {
        if (item.prev === null) storage.removeItem(item.key);
        else storage.setItem(item.key, item.prev);
      } catch (err) {
        rollbackErrors.push({key: item.key, error: err});
      }
    };
    const reversed = [...written].reverse();
    // Pass 1: free space first (keys that grew or were newly created).
    for (const item of reversed) {
      const nextLen = item.next === null ? 0 : item.next.length;
      if (item.prev === null || item.prev.length < nextLen) restore(item);
    }
    // Pass 2: restore remaining keys (keys that shrank or stayed the same size).
    for (const item of reversed) {
      const nextLen = item.next === null ? 0 : item.next.length;
      if (item.prev !== null && item.prev.length >= nextLen) restore(item);
    }
    if (rollbackErrors.length) writeError.rollbackErrors = rollbackErrors;
    throw writeError;
  }
}
