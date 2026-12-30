// Keep DB v1 for rollback. Existing string keys are attempts. Array keys hold
// local metadata only and never enter the pending index or attempt export.
import {readEvent, storedEvent, exportRow, skillKey, senseSkillKey, acceptedByService, acceptedWithBlanks, requestBatch} from "./learning-record.js";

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
// pending: 0 not queued or sent, 1 ready to send, 2 waiting for a service that
// accepts answers without an option number. Waiting rows are never mixed into a
// ready batch, so an older service can only refuse rows it does not know. Every
// row keeps its event ID, which the service uses to drop duplicates.
const READY = 1, HELD = 2;
export async function pending() {
  const rows = await transaction(s=>s.index("pending").getAll(READY),"readonly");
  // Queued by a version that did not separate them yet.
  const held = rows.filter(r=>!acceptedByService(r.row));
  if (held.length) await transaction(s=>{for (const r of held) s.put({...r,pending:HELD});});
  return requestBatch(rows.filter(r=>acceptedByService(r.row)));
}
// Only call the result sendable after the service has said it accepts them.
// The service can never change a row it has. So a missed meaning that the learner may still
// correct (`appeal`) stays here until they move on, or this long after a page was closed.
// `open` is the one on screen now.
const APPEAL_MS = 600000;
export const heldEvents = async open => {
  const final = [];
  // Read and closed in one transaction, so that a correction comes either before it, and is
  // sent, or after it, and is refused. What is sent is always what is stored.
  await transaction(s=>{
    const request=s.index("pending").getAll(HELD);
    request.onsuccess=()=>{
      for (const {appeal,...row} of request.result) {
        if (appeal && (row.id===open || Date.now()-Date.parse(row.event.at)<=APPEAL_MS)) continue;
        if (appeal) s.put(row);
        if (acceptedWithBlanks(row.row)) final.push(row);
      }
    };
  });
  return requestBatch(final);
};
// From here on the answer is final.
export const closeAppeal = id => transaction(s=>{
  const request=s.get(id);
  request.onsuccess=()=>{
    if (!request.result?.appeal) return;
    const {appeal,...row}=request.result;
    s.put(row);
  };
});
// Takes only rows that are still what was sent out of the queue, and says how many.
export async function markSent(events) {
  let marked = 0;
  await transaction(s=>{
    for (const sent of events) {
      const request=s.get(sent.id);
      request.onsuccess=()=>{
        const now=request.result;
        if (!now || JSON.stringify(now.row)!==JSON.stringify(sent.row)) return;
        s.put({...now,pending:0});
        marked++;
      };
    }
  });
  return marked;
}
export const historyRows=()=>transaction(s=>s.getAll(IDBKeyRange.upperBound([],true)),"readonly");
export const pendingCount=()=>transaction(s=>s.index("pending").count(READY),"readonly");
export const heldCount=()=>transaction(s=>s.index("pending").count(HELD),"readonly");
const get = key => transaction(s => s.get(key), "readonly");
const meta = (revision, key) => ["review-v1", revision ?? "", key];
const sessionKey = revision => meta(revision, "session");
export const eventSequence = async revision => (await get(meta(revision, "sequence")))?.value ?? 0;
// Counts the changes made to the newest answer. Its sequence stays the same.
export const sequenceEdits = async revision => (await get(meta(revision, "sequence")))?.edits ?? 0;
export const loadReview = async revision => (await get(sessionKey(revision)))?.value ?? null;
// Only one review is unfinished at a time, in either format. `endOther` ends the one in
// the other format in the same transaction, so a failure keeps the old review.
const senseSessionKey = revision => ["sense-v1", revision ?? "", "session", "current"];
export const saveReview = (revision, value, endOther = false) => transaction(s => {
  if (endOther) s.put({id: senseSessionKey(revision), value: null});
  s.put({id: sessionKey(revision), value});
});

// An unfinished ordinary quiz. Only its questions are stored: each answer already
// has a row whose ID is the question ID, so position and score come from the
// history and cannot disagree with it. The key stays outside review-v1/sense-v1
// because older versions refuse a backup with unknown keys there.
const quizKey = revision => ["quiz-v1", revision ?? ""];
export const saveQuiz = (revision, value) => transaction(s => s.put({id: quizKey(revision), value}));
export const savedQuiz = async revision => (await get(quizKey(revision)))?.value ?? null;
export async function loadQuiz(revision) {
  const plan = (await get(quizKey(revision)))?.value;
  if (!plan) return null;
  const answers = [];
  await transaction(s => {
    const next = () => {
      const question = plan.questions[answers.length];
      if (!question) return;
      const request = s.get(question.id);
      request.onsuccess = () => {
        const row = request.result, event = row && (row.revision ?? null) === revision ? readEvent(row) : null;
        if (event?.sessionId !== plan.id) return;
        answers.push(event);
        next();
      };
    };
    next();
  }, "readonly");
  return {plan, answers};
}

// The stored answers to these questions, in the same order, without those not answered yet.
export async function answersTo(revision, ids) {
  const rows = [];
  await transaction(s => ids.forEach((id, i) => {
    s.get(id).onsuccess = ({target}) => { rows[i] = target.result; };
  }), "readonly");
  return rows.filter(row => row && (row.revision ?? null) === revision).map(readEvent).filter(Boolean);
}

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
  before, after, session, schedule, sense, appeal}) {
  if (Boolean(event.evidence) !== Boolean(sense) ||
      (sense && (!readEvent({id:event.id,event}) || sense.guard.revision !== revision)))
    throw Error("作答詞義版本不符。");
  const head = sense ? senseKey(revision,"schedule",senseSkillKey(event.evidence.senseId,event.skill))
    : meta(revision, "skill:" + skillKey(event));
  const sequence = meta(revision, "sequence");
  const [prior, counter, duplicate] = await Promise.all([get(head), get(sequence), get(event.id)]);
  if (duplicate) throw Error("這一題已送出。");
  const order = (counter?.value ?? 0) + 1;
  if (sense && order!==sense.guard.sequence+1) throw Error("詞義作答進度已變更。");
  const state = schedule(sense ? sense.prior ?? prior?.value : prior?.value, event);
  const row = exportRow(event, alias);
  const queue = !upload || event.skill === "context-sense" ? 0 :
    acceptedByService(row) ? READY : HELD;
  storage.setItem(marker, event.id);
  const write = s => {
    if (order === 1) s.add({id: meta(revision, "before-v2"), raw: before});
    s.add({id: event.id, revision, pending: queue, row, event: storedEvent({...event, order, schedule: state}),
      ...(appeal && {appeal: {...appeal, schedule: prior ?? null}})});
    s.put({id: sequence, value: order});
    s.put({id: head, value: state});
    if (!sense && session) s.put({id: sessionKey(revision), value: session});
    s.put({id: redo, eventId: event.id, before, after});
  };
  await transaction(s => {
    if (!sense) return write(s);
    guarded(s,sense.guard,current=>{
      if (!current?.enabled || current.generation !== event.evidence.generation ||
          order !== sense.guard.sequence+1) return s.transaction.abort();
      const generation = s.get(senseKey(revision,"generation",String(current.generation)));
      generation.onsuccess = () => {
        const word = generation.result?.value.words.find(w=>w.wordId===event.wordId);
        const target = word?.senses.find(v=>v.senseId===event.evidence.senseId);
        if (!target || target.meaningZh!==event.meaning || target.pos!==event.partOfSpeech || (event.skill==="context-sense" &&
            !target.examples.some(e=>e.exampleId===event.evidence.exampleId && e.quizAllowed &&
              e.sentence===event.prompt))) s.transaction.abort();
      };
      write(s);
      s.put({id:headKey(revision),value:{...current,sequence:order,
        needsBinding:current.needsBinding || current.sequence!==order-1}});
      if (sense.session) s.put({id:senseKey(revision,"session","current"),value:sense.session});
    });
  });
  await finishAnswer(storage, studyKey);
  return state;
}

export async function openAppeal(revision, id) {
  const row = await get(id);
  return row?.appeal && (row.revision ?? null) === revision ? {appeal: row.appeal, event: readEvent(row)} : null;
}
// The learner says that the newest answer, a miss, was right. The answer is replaced in its
// place: same ID, order and time. The schedule goes back to what it was before the miss.
const closed = () => Object.assign(Error("這一題已經不能改判。"), {code: "appeal-closed"});
export async function reviseAnswer({storage, studyKey, revision, event, alias, before, after, schedule}) {
  const sequence = meta(revision, "sequence"), head = meta(revision, "skill:" + skillKey(event));
  const [row, counter, own] = await Promise.all([get(event.id), get(sequence), get(head)]);
  const old = row && readEvent(row);
  if (!row?.appeal || old.isCorrect || row.event.order !== counter?.value) throw closed();
  const missed = meta(revision, "skill:" + skillKey(old));
  const prior = String(missed) === String(head) ? row.appeal.schedule : own;
  const state = schedule(prior?.value, event);
  // Its own name: the image of the miss, under the plain ID, must not be taken for this one.
  const step = event.id + ":revised";
  storage.setItem(marker, step);
  let late = false;
  await transaction(s => {
    const latest = s.get(event.id), senseHead = s.get(headKey(revision));
    const bindings = s.getAll(prefixRange(["sense-v1", revision ?? "", "binding"]));
    bindings.onsuccess = () => {
      if (!latest.result?.appeal) { late = true; return s.transaction.abort(); }
      s.put({id: event.id, revision, pending: latest.result.pending, row: exportRow(event, alias),
        event: storedEvent({...event, order: old.order, schedule: state})});
      if (row.appeal.schedule) s.put(row.appeal.schedule); else s.delete(missed);
      s.put({id: head, value: state});
      s.put({...counter, edits: (counter.edits ?? 0) + 1});
      s.put({id: redo, eventId: step, before, after});
      // It may have been bound to the sense of the miss already. The next sync binds it again.
      for (const record of bindings.result) if (record.value.some(b => b.eventId === event.id)) {
        s.put({...record, value: record.value.filter(b => b.eventId !== event.id)});
        if (senseHead.result) s.put({...senseHead.result, value: {...senseHead.result.value, needsBinding: true}});
      }
    };
  }).catch(error => { throw late ? closed() : error; });
  // The answer is right from here on, whatever happens to the study record. The next access
  // under the lock finishes that, so asking again is enough.
  try { await finishAnswer(storage, studyKey); }
  catch (cause) { throw Object.assign(Error("已改成答對，但成績還沒有更新。", {cause}), {code: "revision-unfinished"}); }
  return state;
}

const senseKey = (revision,kind,id) => ["sense-v1",revision ?? "",kind,id];
const headKey = revision => senseKey(revision,"head","current");
const prefixRange = prefix => IDBKeyRange.bound(prefix,[...prefix,[]],false,true);
export const readSenseHead = revision => get(headKey(revision));
export const readSenseRecord = (revision,kind,id="current") => get(senseKey(revision,kind,String(id)));
export const readDecisions = revision => transaction(s =>
  s.getAll(prefixRange(["sense-v1",revision ?? "","decision"])),"readonly");
export const decisionCount = revision => transaction(s =>
  s.count(prefixRange(["sense-v1",revision ?? "","decision"])),"readonly");
export const readAttempt = async (revision,id) => {
  if (typeof id!=="string") return null;
  const row=await get(id);
  return row && (row.revision ?? null)===revision ? readEvent(row) : null;
};
export const hasSenseRecord = (revision,kind,id) => transaction(s =>
  s.count(senseKey(revision,kind,String(id))),"readonly");
export const readSenseMeta = (revision,{includeBackups=false}={}) => transaction(s => {
  const prefix = ["sense-v1",revision ?? ""];
  return s.getAll(includeBackups ? prefixRange(prefix) :
    IDBKeyRange.bound([...prefix,"backup",[]],[...prefix,[]],true,true));
},"readonly");
export const readReviewMeta = revision => transaction(s =>
  s.getAll(prefixRange(["review-v1",revision ?? ""])),"readonly");

// Check both records inside the same transaction that will publish the writes.
function guarded(store,expected,write) {
  const seq = store.get(meta(expected.revision,"sequence"));
  const request = store.get(headKey(expected.revision));
  request.onsuccess = () => {
    const head = request.result?.value;
    if ((seq.result?.value ?? 0) !== expected.sequence || (head?.epoch ?? 0) !== expected.epoch ||
        (head && head.bankToken !== (expected.previousBankToken ?? expected.bankToken))) {
      store.transaction.abort();
      return;
    }
    write(head);
  };
}

// Append only newly resolved bindings under the same sequence and generation guard.
export function extendBindings(expected,generation,extra) {
  return transaction(store=>guarded(store,expected,head=>{
    if (!head?.enabled || head.generation!==generation) return store.transaction.abort();
    const request=store.get(senseKey(expected.revision,"binding",String(generation)));
    request.onsuccess=()=>{
      if (!Array.isArray(request.result?.value)) return store.transaction.abort();
      if (extra.length) store.put({...request.result,value:request.result.value.concat(extra)});
      store.put({id:headKey(expected.revision),value:{...head,sequence:expected.sequence,needsBinding:false}});
    };
  }));
}

export function writeSenseMeta(expected,rows,endOther = false) {
  return transaction(store => guarded(store,expected,()=>{
    if (endOther) store.put({id:sessionKey(expected.revision),value:null});
    for (const {id,value} of rows) {
      const [,revision,kind,key] = id;
      if (!Array.isArray(id) || id.length!==4 || id[0]!=="sense-v1" ||
          revision!==(expected.revision ?? "") || typeof key!=="string" ||
          !["head","generation","backup","session","schedule","decision","binding"].includes(kind) ||
          (kind==="head" && (key!=="current" || value.epoch!==expected.epoch+1 ||
            value.bankToken!==expected.bankToken || value.sequence!==expected.sequence))) {
        store.transaction.abort();
        return;
      }
      if (["backup","generation","decision","binding"].includes(kind)) store.add({id,value});
      else store.put({id,value});
    }
  }));
}

// Destination is checked under the data lock. add() rejects duplicate IDs
// without overwriting history, and no imported row can enter the outbox.
export function stageSenseBackup(revision,backup) {
  return transaction(store=>{
    store.add({id:["sense-stage",revision],ids:backup.rows.map(r=>r.id)});
    for (const row of backup.rows) store.add({...row,revision,pending:0});
    for (const row of backup.meta) {
      const [prefix,,...rest] = row.id;
      store.add({...row,id:[prefix,revision,...rest]});
    }
  });
}

// Only discard an unpublished stage created by stageSenseBackup. A published
// revision keeps every attempt, even when the browser closed during cleanup.
export function finishSenseStage(revision,published) {
  return transaction(store=>{
    const key = ["sense-stage",revision];
    const stage = store.get(key);
    stage.onsuccess = () => {
      if (!stage.result) return;
      if (!published) {
        for (const id of stage.result.ids) {
          const request = store.get(id);
          request.onsuccess = () => {
            if (request.result?.revision===revision && request.result.pending===0) store.delete(id);
            else store.transaction.abort();
          };
        }
        for (const prefix of ["sense-v1","review-v1"])
          store.delete(prefixRange([prefix,revision]));
      }
      store.delete(key);
    };
  });
}
