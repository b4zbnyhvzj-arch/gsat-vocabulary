import {BANK_STORAGE_KEY, createBankStorage, validateBank} from "./bank.js";
import {commitAnswer, finishAnswer, marker, eventSequence, eventsFor, loadReview, saveReview} from "./attempts.js";
import {STORAGE_KEY, createStudyStorage} from "./storage.js";

export const APP_VERSION = "0.16.1";
export const RESTORE_JOURNAL = "gsat-vocabulary:restore-undo:v1";
export const RESTORE_REVISION = "gsat-vocabulary:restore-revision:v1";
const keys = [BANK_STORAGE_KEY, STORAGE_KEY, RESTORE_REVISION];
const emptyStudy = {mistakes: [], quizResults: []};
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
      if (storage.getItem(marker) !== null) await finishAnswer(storage, STORAGE_KEY);
      return action();
    });
  }

  const open = () => access(() => ({bank:bank.read(), revision:storage.getItem(RESTORE_REVISION)}));
  // Post-answer refresh only needs the study records, not a full backup.
  const studySnapshot = () => access(() => ({
    history: study.readState(), revision: storage.getItem(RESTORE_REVISION),
  }));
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
      const after = [...payload, revision];
      // Apply space-releasing writes first. Rollback reverses the same order,
      // so a partial write can fit back into the space reserved by the journal.
      const order = [0, 1, 2].sort((a, b) =>
        (after[a].length - (before[a]?.length ?? 0)) - (after[b].length - (before[b]?.length ?? 0)));
      const journal = JSON.stringify({version: 1, before, order});
      try {
        storage.setItem(RESTORE_JOURNAL, journal);
        if (storage.getItem(RESTORE_JOURNAL) !== journal) fail("日誌讀回不符。");
      }
      catch (cause) { throw new Error("無法保存還原日誌，可能是空間不足。原始資料尚未變更。", {cause}); }
      try {
        for (const i of order) put(keys[i], after[i]);
        if (raw().some((value, i) => value !== after[i])) fail("還原資料讀回不符。");
        storage.removeItem(RESTORE_JOURNAL);
        if (storage.getItem(RESTORE_JOURNAL) !== null) fail("無法完成還原提交。");
      } catch (error) {
        recover();
        throw new Error("還原寫入失敗，已復原原始資料。", {cause: error});
      }
      return {bank: incoming, revision};
    }, true);
  }
  // Hold the same lock from reading the cursor through the event commit.
  function withRecords(revision, action) {
    return writeStudy(revision, () => action({
      mistakes: () => study.getMistakes(),
      sequence: () => eventSequence(revision),
      history: () => eventsFor(revision),
      load: () => loadReview(revision),
      save: session => saveReview(revision, session),
      commit: ({event, snapshot, alias, upload, session, schedule}) => {
        const before = storage.getItem(STORAGE_KEY);
        let after = before;
        const draft = createStudyStorage({getItem: () => after, setItem: (_, raw) => { after = raw; }});
        if (snapshot) draft.saveQuizProgress(snapshot);
        if (!event.isCorrect) {
          draft.recordMistake({wordId: event.wordId, unitId: event.unitId, lastMissedAt: event.at}, true);
        }
        return commitAnswer({storage, studyKey: STORAGE_KEY, revision, event, alias, upload,
          before, after, session, schedule});
      },
    }));
  }
  const cursorKey = id => "gsat-vocabulary:reading:v1:" + id;
  const readCursor = id => access(() => JSON.parse(storage.getItem(cursorKey(id))));
  const saveCursor = (revision, id, cursor) => writeStudy(revision,
    () => put(cursorKey(id), JSON.stringify(cursor)));
  return {withRecords, readCursor, saveCursor, open, studySnapshot, snapshot, bankSnapshot, rescue, restore, writeBank, writeStudy, assertReadable, available};
}
