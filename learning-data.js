import {production} from "./environment.js";
import {randomId} from "./learning-record.js";
import {BANK_STORAGE_KEY, createBankStorage, validateBank} from "./bank.js";
import {readSenseRecord, hasSenseRecord, readDecisions, decisionCount, readAttempt, extendBindings,
  historyRows, readReviewMeta, readSenseMeta, readSenseHead, stageSenseBackup, finishSenseStage,
  writeSenseMeta, commitAnswer, reviseAnswer, openAppeal, finishAnswer, marker, eventSequence, sequenceEdits, answersTo, eventsFor, loadReview, saveReview, loadQuiz, saveQuiz, savedQuiz} from "./attempts.js";
import {STORAGE_KEY, createStudyStorage} from "./storage.js";

export const APP_VERSION = "0.19.36";
export const RESTORE_JOURNAL = "gsat-vocabulary:restore-undo:v1";
export const RESTORE_REVISION = "gsat-vocabulary:restore-revision:v1";
const keys = [BANK_STORAGE_KEY, STORAGE_KEY, RESTORE_REVISION];
const emptyStudy = {mistakes: [], quizResults: []};
const auxiliaryKeys = ["gsat:sheets-aliases","gsat:sheets-imported","gsat:sheets-study:v1","gsat:sheets-kinds:v1"];
const auxiliary = key => auxiliaryKeys.includes(key) || key.startsWith("gsat-vocabulary:reading:v1:");
const stageKey = "gsat-vocabulary:sense-stage:v1";
const lockName = "gsat-vocabulary:data:v1";
const fail = message => { throw new Error(message); };

function validateHistory(bank, history) {
  if (!history || typeof history !== "object" || Array.isArray(history)) fail("缺少學習紀錄。");
  const study = createStudyStorage({getItem: () => JSON.stringify(history), setItem() {}});
  const mistakes = study.getMistakes();
  const results = study.getQuizResults();
  const words = new Map(bank.words.map(word => [word.id, word.unitId]));
  const units = new Set(bank.units.map(unit => unit.id));
  if (mistakes.some(row => words.has(row.wordId) && words.get(row.wordId) !== row.unitId)) {
    fail("既有單字與錯題紀錄的單元 ID 不符。");
  }
  return {mistakes: mistakes.filter(row => !words.has(row.wordId)).length,
    quizResults: results.filter(row => !units.has(row.unitId)).length};
}

export function parseLearningBackup(text) {
  let backup;
  try { backup = JSON.parse(text); }
  catch { fail("無法解析備份 JSON。"); }
  if (backup?.schemaVersion !== 1) fail("不支援此備份格式版本。");
  if (typeof backup.appVersion !== "string" || !/^v?\d+\.\d+\.\d+$/.test(backup.appVersion) ||
      !Number.isFinite(Date.parse(backup.createdAt ?? ""))) fail("備份缺少有效的 App 版本或建立時間。");
  const values = backup.localStorage;
  if (Object.keys(values ?? {}).length !== 2 || !Object.hasOwn(values, BANK_STORAGE_KEY) ||
      !Object.hasOwn(values, STORAGE_KEY)) fail("完整備份必須同時包含題庫及學習紀錄。");
  const bank = validateBank(values[BANK_STORAGE_KEY]);
  const history = values[STORAGE_KEY];
  const orphaned = validateHistory(bank, history);
  return {bank, history, orphaned, appVersion: backup.appVersion, createdAt: backup.createdAt};
}

export function makeLearningBackup(bank, history) {
  validateHistory(validateBank(bank), history);
  return {schemaVersion: 1, appVersion: APP_VERSION, createdAt: new Date().toISOString(),
    localStorage: {[BANK_STORAGE_KEY]: bank, [STORAGE_KEY]: history}};
}

export function createLearningData(storage, locks) {
  const bank = createBankStorage(storage);
  const study = createStudyStorage(storage);
  const raw = () => keys.map(key => storage.getItem(key));

  function put(key, value) {
    if (storage.getItem(key) === value) return;
    if (value === null) storage.removeItem(key);
    else storage.setItem(key, value);
  }

  function recover() {
    const rawJournal = storage.getItem(RESTORE_JOURNAL);
    if (rawJournal === null) return;
    try {
      const journal = JSON.parse(rawJournal);
      if (journal.version !== 1 || journal.before?.length !== keys.length ||
          !Array.isArray(journal.before) || journal.before.some(value => value !== null && typeof value !== "string") ||
          !Array.isArray(journal.order) || journal.order.length !== 3 ||
          ![0, 1, 2].every(index => journal.order.includes(index))) fail("復原日誌格式無效。");
      if (journal.created) {
        if (!Array.isArray(journal.created) || !journal.created.every(auxiliary) ||
            storage.getItem(stageKey)===null) fail("私人還原日誌格式無效。");
        for (const key of journal.created) put(key,null);
      }
      for (const i of [...journal.order].reverse()) put(keys[i], journal.before[i]);
      if (raw().some((value, i) => value !== journal.before[i])) fail("復原原值讀回不符。");
      storage.removeItem(RESTORE_JOURNAL);
      if (storage.getItem(RESTORE_JOURNAL) !== null) fail("無法清除已復原的日誌。");
    } catch (cause) {
      throw new Error("未完成的還原尚未復原。請保留網站資料，確認儲存可用後重新開啟。", {cause});
    }
  }

  const available = typeof locks?.request === "function";
  function assertReadable() {
    if (storage.getItem(marker) !== null || storage.getItem(RESTORE_JOURNAL) !== null) fail("資料還原待復原，暫停存取。請重新開啟 App。");
  }

  function access(action, write = false) {
    if (!available) {
      if (write) return Promise.reject(new Error("此環境缺少跨分頁儲存鎖，請使用支援 Web Locks 的新版 Safari 或 Chrome。"));
      return Promise.resolve().then(() => { assertReadable(); return action(); });
    }
    return locks.request(lockName, async () => {
      recover();
      const staged = storage.getItem(stageKey);
      if (staged !== null) {
        await finishSenseStage(staged,storage.getItem(RESTORE_REVISION)===staged);
        storage.removeItem(stageKey);
      }
      if (storage.getItem(marker) !== null) await finishAnswer(storage, STORAGE_KEY);
      return action();
    });
  }

  const open = () => access(() => ({bank:bank.read(), revision:storage.getItem(RESTORE_REVISION)}));
  // Post-answer refresh only needs the study records, not a full backup.
  const studySnapshot = () => access(() => ({
    history: study.readState(), revision: storage.getItem(RESTORE_REVISION),
  }));
  // Equal tokens mean no tab has changed anything the review screen shows.
  const changeToken = () => access(async () => {
    const values = raw(), revision = values[2];
    const sheets = Object.keys(storage).filter(key => key.startsWith("gsat:sheet")).sort()
      .flatMap(key => [key, storage.getItem(key)]);
    const state = await Promise.all([eventSequence(revision), sequenceEdits(revision), decisionCount(revision), readSenseHead(revision),
      loadReview(revision), readSenseRecord(revision, "session")]);
    return [...values, ...state.map(value => JSON.stringify(value ?? null)), ...sheets];
  });
  const bankSnapshot = fallback => access(() => ({
    bank: bank.read() ?? fallback,
    token: [storage.getItem(BANK_STORAGE_KEY), storage.getItem(RESTORE_REVISION)],
  }));

  function snapshot(fallback, {allowDamaged = false} = {}) {
    return access(() => {
      const token = raw();
      try {
        const currentBank = token[0] === null ? validateBank(fallback) : validateBank(JSON.parse(token[0]));
        const history = token[1] === null ? structuredClone(emptyStudy) : JSON.parse(token[1]);
        // A unit is a location, not part of identity. Preserve the raw token for restore.
        const locations = new Map(currentBank.words.map(w => [w.id, w.unitId]));
        for (const row of history.mistakes) if (locations.has(row.wordId)) row.unitId = locations.get(row.wordId);
        return {token, bank: currentBank, history, orphaned: validateHistory(currentBank, history)};
      } catch (cause) {
        if (allowDamaged) return {token, damaged: true};
        throw new Error("目前題庫或學習紀錄損毀。可下載私人原值，再從有效的完整備份復原。", {cause});
      }
    });
  }

  function rescue() {
    const capture = () => ({
      format: "GSAT Vocabulary 私人原值救援",
      localStorage: Object.fromEntries([...keys, RESTORE_JOURNAL].map(key => [key, storage.getItem(key)])),
    });
    return available ? locks.request(lockName, capture) : Promise.resolve().then(capture);
  }

  function writeBank(revision, expected, operation, {cancelled, token} = {}) {
    return access(() => {
      if (cancelled?.()) fail("操作已取消。");
      if (storage.getItem(RESTORE_REVISION) !== revision) fail("其他分頁已還原備份。請重新開啟 App。");
      if ((token && storage.getItem(BANK_STORAGE_KEY) !== token[0]) ||
          (expected !== null && JSON.stringify(bank.read() ?? expected) !== JSON.stringify(expected))) {
        fail("其他分頁已更新題庫。請重新預覽或開啟 App，再核對資料。");
      }
      return operation(bank);
    }, true);
  }

  function writeStudy(revision, operation) {
    return access(() => {
      if (storage.getItem(RESTORE_REVISION) !== revision) fail("其他分頁已還原備份。請重開 App 後再作答或修改。");
      return operation(study);
    }, true);
  }

  function restore(source, expected, {keepOrphans = false} = {}) {
    return access(() => {
      const {bank: incoming, history, orphaned} = parseLearningBackup(source);
      if (!keepOrphans && (orphaned.mistakes || orphaned.quizResults)) fail("請確認保留無對應的歷史紀錄。");
      const before = raw();
      if (before.some((value, i) => value !== expected[i])) fail("預覽後資料已有變更。請重新預覽並備份目前資料。");
      const payload = [JSON.stringify(incoming), JSON.stringify(history)];
      if (before[0] === payload[0] && before[1] === payload[1]) return {bank: incoming, revision: before[2]};
      const revision = Array.from(crypto.getRandomValues(new Uint32Array(4))).join(".");
      return switchRevision(before,payload,revision,incoming);
    }, true);
  }

  function switchRevision(before,payload,revision,incoming,extras=[]) {
    const after = [...payload, revision];
    // Apply space-releasing writes first. Rollback reverses the same order,
    // so a partial write can fit back into the space reserved by the journal.
    const order = [0, 1, 2].sort((a, b) =>
      (after[a].length - (before[a]?.length ?? 0)) - (after[b].length - (before[b]?.length ?? 0)));
    if (extras.some(([k])=>!auxiliary(k) || storage.getItem(k)!==null)) fail("私人還原目的地已有資料。");
    const created = extras.length ? extras.map(([k])=>k) : undefined;
    const journal = JSON.stringify({version: 1, before, order, created});
    try {
      storage.setItem(RESTORE_JOURNAL, journal);
      if (storage.getItem(RESTORE_JOURNAL) !== journal) fail("日誌讀回不符。");
    }
    catch (cause) { throw new Error("無法保存還原日誌，可能是空間不足。原始資料尚未變更。", {cause}); }
    try {
      for (const i of order) put(keys[i], after[i]);
      for (const [key,value] of extras) {
        put(key,value);
        if (storage.getItem(key)!==value) fail("閱讀進度或題庫對照讀回不符。");
      }
      if (raw().some((value, i) => value !== after[i])) fail("還原資料讀回不符。");
      storage.removeItem(RESTORE_JOURNAL);
      if (storage.getItem(RESTORE_JOURNAL) !== null) fail("無法完成還原提交。");
    } catch (error) {
      recover();
      throw new Error("還原寫入失敗，已復原原始資料。", {cause: error});
    }
    return {bank: incoming, revision};
  }
  // Hold the same lock from reading the cursor through the event commit.
  function withRecords(revision, action) {
    return writeStudy(revision, () => action(records(revision)));
  }

  function records(revision) {
    return {
      mistakes: () => study.getMistakes(),
      sequence: () => eventSequence(revision),
      edits: () => sequenceEdits(revision),
      history: () => eventsFor(revision),
      load: () => loadReview(revision),
      senseSession: async () => (await readSenseRecord(revision,"session"))?.value,
      senseGeneration: async () => {
        const head = (await readSenseHead(revision))?.value;
        return head?.enabled ? head.generation : null;
      },
      senseCatalog: async generation => (await readSenseRecord(revision,"generation",generation))?.value ?? null,
      save: (session, endOther) => saveReview(revision, session, endOther),
      loadQuiz: () => loadQuiz(revision),
      savedQuiz: () => savedQuiz(revision),
      attempt: id => readAttempt(revision, id),
      answersTo: ids => answersTo(revision, ids),
      bank: () => bank.read(),
      bankToken: () => storage.getItem(BANK_STORAGE_KEY),
      saveQuiz: plan => saveQuiz(revision, plan),
      commit: ({event, snapshot, alias, upload, session, schedule, sense}) => {
        if (sense && (sense.guard.revision!==revision ||
            sense.guard.bankToken!==JSON.stringify(bank.read()))) fail("作答題庫已變更。");
        const before = storage.getItem(STORAGE_KEY);
        let after = before;
        const draft = createStudyStorage({getItem: () => after, setItem: (_, raw) => { after = raw; }});
        if (snapshot) draft.saveQuizProgress(snapshot);
        if (!event.isCorrect) {
          draft.recordMistake({wordId: event.wordId, unitId: event.unitId, lastMissedAt: event.at}, true);
        }
        // Only a typed meaning can be right although it was judged wrong.
        const appeal = event.skill === "meaning" && !event.isCorrect && !event.unsure
          ? {mistake: study.getMistakes().find(m => m.wordId === event.wordId) ?? null} : undefined;
        return commitAnswer({storage, studyKey: STORAGE_KEY, revision, event, alias, upload,
          before, after, session, schedule, sense, appeal});
      },
      revise: async ({event, alias, resultId, schedule}) => {
        const open = await openAppeal(revision, event.id);
        if (!open) throw Object.assign(Error("這一題已經不能改判。"), {code: "appeal-closed"});
        const before = storage.getItem(STORAGE_KEY);
        let after = before;
        createStudyStorage({getItem: () => after, setItem: (_, raw) => { after = raw; }})
          .withdrawMistake({wordId: open.event.wordId, prior: open.appeal.mistake, resultId});
        return reviseAnswer({storage, studyKey: STORAGE_KEY, revision, event, alias, before, after, schedule});
      },
    };
  }
  // All methods on tx operate under the caller's lock, never via access().
  function withSense(expected, action) {
    return access(async () => {
      const before = raw();
      const revision = before[2];
      const sequence = await eventSequence(revision);
      const head = (await readSenseHead(revision))?.value;
      const bankToken = JSON.stringify(bank.read());
      const guard = Object.freeze({revision,sequence,epoch:head?.epoch ?? 0,bankToken});
      if (expected !== null && Object.keys(guard).some(k=>guard[k]!==expected[k]))
        fail("詞義資料已更新，請重新載入。");
      const scope = {environment:production?"PROD":"DEV",origin:globalThis.location?.origin ?? "local",
        sourceKey:storage.getItem("gsat:sheet") ?? "local"};
      const store = records(revision);
      const current = () => {
        if (raw().some((v,i)=>v!==before[i])) fail("學習資料已變更。");
      };
      const capture = async () => {
        current();
        const values = Object.fromEntries(keys.map((k,i)=>[k,before[i]]));
        for (const k of auxiliaryKeys)
          values[k] = storage.getItem(k);
        for (let i=0;i<storage.length;i++) {
          const k = storage.key(i);
          if (k?.startsWith("gsat-vocabulary:reading:v1:")) values[k] = storage.getItem(k);
        }
        const rows = (await historyRows()).filter(r=>(r.revision ?? null)===revision);
        const review = await readReviewMeta(revision);
        const data = await readSenseMeta(revision,{includeBackups:false});
        const active = data.find(r=>r.id[2]==="head")?.value;
        const catalog = data.find(r=>r.id[2]==="generation" && r.id[3]===String(active?.generation))?.value;
        return {schemaVersion:1,format:"gsat-sense-private",scope,revision,
          createdAt:new Date().toISOString(),sequence,raw:values,rows,meta:[...review,...data],
          map:catalog?.map ?? null,epoch:active?.epoch ?? 0};
      };
      const tx = {...store,guard,scope,capture,
        metadata:options=>readSenseMeta(revision,options),
        getMeta:async (kind,id)=>(await readSenseRecord(revision,kind,id))?.value,
        hasMeta:(kind,id)=>hasSenseRecord(revision,kind,id),
        decisions:()=>readDecisions(revision),
        bindingPending:Boolean(head && (head.needsBinding || head.sequence!==sequence)),
        decisionCount:()=>decisionCount(revision),
        attempt:id=>readAttempt(revision,id),
        extendBindings:(generation,extra)=>{
          current();
          return extendBindings(guard,generation,extra);
        },
        put:(rows,endOther)=>{
          current();
          return writeSenseMeta({...guard,previousBankToken:head?.bankToken},rows,endOther);
        },
        read:async ()=>{
          const {readProjection} = await import("./sense-migration.js");
          current();
          const [rows,decisions,catalog,bindings] = await Promise.all([
            historyRows(),readDecisions(revision),
            head?.enabled && readSenseRecord(revision,"generation",head.generation),
            head?.enabled && readSenseRecord(revision,"binding",head.generation)
          ]);
          if (head?.enabled && (!catalog || !bindings)) fail("缺少詞義資料，已停止。");
          const meta = [...decisions,{id:["sense-v1",revision ?? "","head","current"],value:head}];
          if (catalog) meta.push(catalog,bindings);
          return readProjection({meta,sequence,epoch:guard.epoch,raw:{[STORAGE_KEY]:before[1]},
            rows:rows.filter(r=>(r.revision ?? null)===revision)});
        },
        restorePrivate:async backup=>{
          current();
          const {parseSenseBackup} = await import("./sense-migration.js");
          const checked = parseSenseBackup(JSON.stringify(backup),scope);
          if (before.some(v=>v!==null) || (await readSenseMeta(revision)).length || sequence || (await historyRows()).length ||
              (await readReviewMeta(revision)).length) fail("私人備份只能還原到空白環境。");
          const target = randomId();
          const payload = keys.slice(0,2).map(k=>checked.raw[k]);
          put(stageKey,target);
          if (storage.getItem(stageKey)!==target) fail("無法保存暫存版本。");
          await stageSenseBackup(target,checked);
          current();
          const extras = Object.entries(checked.raw).filter(([key,value])=>auxiliary(key) && value!==null);
          return switchRevision(before,payload,target,JSON.parse(payload[0]),extras).revision;
        }
      };
      return action(tx);
    }, true);
  }

  const cursorKey = id => "gsat-vocabulary:reading:v1:" + id;
  const readCursor = id => access(() => JSON.parse(storage.getItem(cursorKey(id))));
  const saveCursor = (revision, id, cursor) => writeStudy(revision,
    () => put(cursorKey(id), JSON.stringify(cursor)));
  return {withSense, withRecords, readCursor, saveCursor, open, studySnapshot, changeToken, snapshot, bankSnapshot, rescue, restore, writeBank, writeStudy, assertReadable, available};
}
