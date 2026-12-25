// Keep DB v1 for rollback. Existing string keys are attempts. Array keys hold
// local metadata only and never enter the pending index or attempt export.
import {readEvent, exportRow, skillKey} from "./learning-record.js";

let database;
function open() {
  return database ??= new Promise((resolve,reject)=>{
    const req=indexedDB.open("gsat-vocabulary:attempts",1);
    req.onupgradeneeded=()=>req.result.createObjectStore("events",{keyPath:"id"}).createIndex("pending","pending");
    req.onsuccess=()=>{
      req.result.onversionchange=()=>{req.result.close(); database=null;};
      req.result.onclose=()=>{database=null;};
      resolve(req.result);
    };
    req.onerror=()=>{database=null;reject(req.error);};
  });
}
async function transaction(action,mode="readwrite") {
  const db=await open();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction("events",mode);
    let request;
    tx.oncomplete=()=>resolve(request?.result);
    tx.onabort=()=>reject(tx.error||Error("作答紀錄未保存"));
    try { request=action(tx.objectStore("events")); }
    catch (error) { tx.abort(); reject(error); }
  });
}
export const pending=()=>transaction(s=>s.index("pending").getAll(1,50),"readonly");
export const markSent=events=>transaction(s=>{for (const e of events) s.put({...e,pending:0});});
export const historyRows=()=>transaction(s=>s.getAll(IDBKeyRange.upperBound([],true)),"readonly");
export const pendingCount=()=>transaction(s=>s.index("pending").count(1),"readonly");
const get = key => transaction(s => s.get(key), "readonly");
const meta = (revision, key) => ["review-v1", revision ?? "", key];
const sessionKey = revision => meta(revision, "session");
export const eventSequence = async revision => (await get(meta(revision, "sequence")))?.value ?? 0;
export const loadReview = async revision => (await get(sessionKey(revision)))?.value ?? null;
export const saveReview = (revision, value) => transaction(s => s.put({id: sessionKey(revision), value}));

export async function eventsFor(revision) {
  return (await historyRows()).filter(row => (row.revision ?? null) === revision)
    .map(readEvent).filter(Boolean).sort((a,b) => (a.order ?? 0) - (b.order ?? 0) || Date.parse(a.at) - Date.parse(b.at));
}

// All calls below run inside learning-data's Web Lock. One atomic IndexedDB
// commit contains the event, session cursor, scheduler head and redo image.
export const marker = "gsat-vocabulary:answer-redo:v1";
const redo = ["review-v1", "redo"];
export async function finishAnswer(storage, studyKey) {
  const id = storage.getItem(marker);
  if (id === null) return;
  const pending = await get(redo);
  if (pending?.eventId === id) {
    const raw = storage.getItem(studyKey);
    if (raw !== pending.after) {
      if (raw !== pending.before) throw Error("作答復原時學習紀錄已變更，請保留本機資料。");
      storage.setItem(studyKey, pending.after);
    }
  }
  storage.removeItem(marker);
}

export async function commitAnswer({storage, studyKey, revision, event, alias, upload,
  before, after, session, schedule}) {
  const head = meta(revision, "skill:" + skillKey(event));
  const sequence = meta(revision, "sequence");
  const [prior, counter, duplicate] = await Promise.all([get(head), get(sequence), get(event.id)]);
  if (duplicate) throw Error("這一題已送出。");
  const order = (counter?.value ?? 0) + 1;
  const state = schedule(prior?.value, event);
  const row = exportRow(event, alias);
  storage.setItem(marker, event.id);
  await transaction(s => {
    if (order === 1) s.add({id: meta(revision, "before-v2"), raw: before});
    s.add({id: event.id, revision, pending: upload ? 1 : 0, row, event: {...event, order, schedule: state}});
    s.put({id: sequence, value: order});
    s.put({id: head, value: state});
    if (session) s.put({id: sessionKey(revision), value: session});
    s.put({id: redo, eventId: event.id, before, after});
  });
  await finishAnswer(storage, studyKey);
  return state;
}
