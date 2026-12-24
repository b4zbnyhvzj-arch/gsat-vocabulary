import {deviceStore,registerDevice,syncService} from "./device-sync.js";
import {play,stopSpeech} from "./pronunciation.js";
import {verifySource,headers,prepareSheets,authorize,prepareIdentity} from "./sheets.js";
import {pendingCount,saveAttempt,pending as pendingEvents,markSent,historyRows} from "./attempts.js";
import {isBaseOnlyVerb} from "./verb-lexicon.js";
import { ADVANCED_QUESTION_TYPE, createAdvancedQuiz, createMixedQuiz, createQuiz, scoreAdvancedAnswer } from "./quiz.js";
import {loadOfficialBank, planOfficialImport} from "./official-bank.js";
import {APP_VERSION, RESTORE_JOURNAL, RESTORE_REVISION, createLearningData, makeLearningBackup, parseLearningBackup} from "./learning-data.js";
import {
  BANK_SCHEMA_VERSION, DuplicateWordError, mergeBanks, parseBank, validateBank, quizReadyWords,
} from "./bank.js";

const home = document.querySelector("#home");
const detail = document.querySelector("#unit-detail");
const detailTitle = document.querySelector("#detail-title");
const detailCount = document.querySelector("#detail-count");
const loadStatus = document.querySelector("#load-status");
const numberFormat = new Intl.NumberFormat("zh-TW");
const accuracyFormat = new Intl.NumberFormat("zh-TW", { style: "percent", maximumFractionDigits: 2 });
const dateFormat = new Intl.DateTimeFormat("zh-TW", { year: "numeric", month: "2-digit", day: "2-digit" });
const quizScreen = document.querySelector("#quiz-screen");
const resultScreen = document.querySelector("#result-screen");
const reviewScreen = document.querySelector("#review-screen");
const reviewContent = document.querySelector("#review-content");
const reviewUnit = document.querySelector("#review-unit");
const reviewStatus = document.querySelector("#review-status");
const reviewList = document.querySelector("#review-list");
const reviewEmpty = document.querySelector("#review-empty");
const reviewStart = document.querySelector("#start-review-quiz");
const reviewQuizCount = document.querySelector("#review-quiz-count");
const reviewQuizNote = document.querySelector("#review-quiz-note");
const reviewQuizError = document.querySelector("#review-quiz-error");
const resultBack = document.querySelector("#result-back");
const unitsTab = document.querySelector("#units-tab");
const reviewTab = document.querySelector("#review-tab");
const storageWarning = document.querySelector("#storage-warning");
const bankFile = document.querySelector("#bank-file");
const bankPreview = document.querySelector("#bank-preview");
const bankPreviewSummary = document.querySelector("#bank-preview-summary");
const bankStatus = document.querySelector("#bank-status");
const chooseBank = document.querySelector("#choose-bank");
const quizError = document.querySelector("#quiz-error");
const startQuizButton = document.querySelector("#start-quiz");
const advancedQuizError = document.querySelector("#advanced-quiz-error");
const unitEditor = document.querySelector("#unit-editor");
const unitForm = document.querySelector("#unit-form");
const wordManager = document.querySelector("#word-manager");
const wordSearch = document.querySelector("#word-search");
const wordEditor = document.querySelector("#word-editor");
const wordForm = document.querySelector("#word-form");
const wordAdvanced = document.querySelector("#word-advanced");
const wordDuplicate = document.querySelector("#word-duplicate");
const formParts = ["n.", "v.", "vt.", "vi.", "a.", "adj.", "adv.", "pron.", "prep.", "conj.",
  "interj.", "art.", "det.", "aux.", "phr.", "未標示"];
const verbParts = new Set(["v.", "vt.", "vi."]);
const questionMeaning = document.querySelector("#question-meaning");
const progressBar = document.querySelector("#quiz-progress-bar");
const optionList = document.querySelector("#quiz-options");
const feedback = document.querySelector("#quiz-feedback");
const nextButton = document.querySelector("#next-question");
const letters = ["A", "B", "C", "D"];
const unitNames = new Map();
const wordsById = new Map();
const unitQuizErrors = new Map();
const writeWarnings = new Map();
let activeBank = null;
let pendingBank = null;
let bankReadSequence = 0;
let bankSubmission;
let reviewRead = 0;
let learningData;
let revision;
function learning() {
  return learningData ??= createLearningData(window.localStorage, navigator.locks);
}
const recoveryPanel = document.querySelector("#storage-recovery");
const recoveryStatus = document.querySelector("#storage-recovery-status");
function showRecovery(message) {
  recoveryStatus.textContent = message;
  recoveryPanel.hidden = false;
}
function requireRevision(observed) {
  if (observed !== revision) throw new Error("其他分頁已還原備份。請重新開啟 App 以載入最新資料。");
}
function writeBank(action, pending) {
  const bank = activeBank;
  return learning().writeBank(revision, bank, storage => action(storage, bank),
    {cancelled: () => pending.cancelled});
}

let selectedUnitId = null;
let editor = null;
let duplicateDraft = null;
let round = null;
let lastResultWasReview = false;
let lastResultWasAdvanced = false;
const photoScreen = document.querySelector("#photo-import");
let photoSession;

function formatWordCount(count) {
  return `${numberFormat.format(count)} 個單字`;
}

function unitWordCounts(total, ready) {
  return `收錄 ${formatWordCount(total)} · 可出題 ${formatWordCount(ready)}`;
}

function selectedUnitWords() {
  return activeBank.words.filter(word => word.unitId === selectedUnitId);
}

function showScreen(screen) {
  for (const view of [home, detail, quizScreen, resultScreen, reviewScreen, unitEditor, wordManager, wordEditor, photoScreen]) {
    view.hidden = view !== screen;
  }
  const onReviewTab = screen === reviewScreen ||
    (screen === quizScreen && round?.isReview) ||
    (screen === resultScreen && lastResultWasReview);
  const active = onReviewTab ? reviewTab : unitsTab;
  for (const tab of [unitsTab, reviewTab]) {
    tab.classList.toggle("tab-active", tab === active);
    if (tab === active) tab.setAttribute("aria-current", "page");
    else tab.removeAttribute("aria-current");
  }
}

function showUnitDetail() {
  const message = unitQuizErrors.get(selectedUnitId) ?? "";
  detailTitle.textContent = unitNames.get(selectedUnitId);
  const words = selectedUnitWords();
  detailCount.textContent = unitWordCounts(words.length, message ? 0 : quizReadyWords(words).length);
  startQuizButton.disabled = Boolean(message);
  quizError.hidden = !message;
  quizError.textContent = message;
  advancedQuizError.hidden = true;
  advancedQuizError.textContent = "";
  showScreen(detail);
  window.scrollTo(0, 0);
  detailTitle.focus();
}

function showHome() {
  if (!photoScreen.hidden || !home.hidden || reviewTab.disabled || !confirmLeaveRound() || !confirmLeaveEditor()) return;

  showScreen(home);
  const row = Array.from(document.querySelectorAll(".unit-row"))
    .find(button => button.dataset.unitId === selectedUnitId);
  (row ?? unitsTab).focus();
  selectedUnitId = null;
}

function warnOnUnload(event) {
  event.preventDefault();
  event.returnValue = true;
}

function discardRound() {
  stopSpeech();
  if (!round) return;
  window.clearTimeout(round.timer);
  window.removeEventListener("beforeunload", warnOnUnload);
  round = null;
}

function confirmLeaveRound() {
  if (round && !window.confirm("要放棄本輪測驗嗎？")) return false;
  discardRound();
  return true;
}

function newRoundId() {
  // getRandomValues is available on the local HTTP preview, including the LAN address.
  const values = crypto.getRandomValues(new Uint32Array(4));
  return Array.from(values, value => value.toString(16).padStart(8, "0")).join("");
}

async function startQuiz(advanced = false) {
  const unitId = selectedUnitId;
  if (unitId === null || round) return;
  try {
    const examples = advanced ? await loadData("./data/advanced-examples.json").catch(() => null) : undefined;
    const latest = await learning().bankSnapshot(activeBank);
    if (round || selectedUnitId !== unitId || (detail.hidden && resultScreen.hidden)) return;
    requireRevision(latest.token[1]);
    applyBank(latest.bank);
    launchQuiz(unitId, undefined, advanced, examples);
  } catch (error) {
    showRecovery(error.message);
  }
}

let reverseMode=false;
try {reverseMode=localStorage.getItem("gsat:direction")==="en";} catch {}
const directions=document.querySelectorAll(".direction input");
function syncDirections() {
  for (const radio of directions) radio.checked=radio.value===(reverseMode?"en":"zh");
}
syncDirections();
for (const radio of directions) radio.onchange=()=>{
  reverseMode=radio.value==="en";
  syncDirections();
  try {localStorage.setItem("gsat:direction",radio.value);} catch {}
  if (activeBank) {
    applyBank(activeBank);
    if (!detail.hidden) {
      const error=unitQuizErrors.get(selectedUnitId);
      quizError.textContent=error??"";
      quizError.hidden=!error;
      startQuizButton.disabled=!!error;
      detailCount.textContent=unitWordCounts(selectedUnitWords().length,error?0:quizReadyWords(selectedUnitWords()).length);
    }
    if (!reviewScreen.hidden) renderReview();
  }
};
const selectedUnits=new Set();
const mixStart=document.querySelector("#mix-start");
const mixError=document.querySelector("#mix-error");
let lastMix=null;

function updateMix() {
  const boxes=[...home.querySelectorAll(".mix-check:not(:disabled)")];
  const chosen=boxes.filter(box=>box.checked);
  const count=chosen.reduce((n,box)=>n+Number(box.dataset.count),0);
  document.querySelector("#mix-panel").hidden=!home.querySelector(".mix-check");
  document.querySelector("#mix-count").textContent=chosen.length ?
    "已選 "+chosen.length+" 單元 · "+count+" 題" : "勾選一個或多個單元";
  mixStart.disabled=chosen.length===0;
  mixStart.textContent=chosen.length>1?"開始多單元測驗":chosen.length===1?"開始單元測驗":"開始測驗";
  document.querySelector("#mix-all").disabled=chosen.length===boxes.length;
  document.querySelector("#mix-clear").disabled=!chosen.length;
  mixError.hidden=true;
}
function chooseAll(checked) {
  selectedUnits.clear();
  for (const box of home.querySelectorAll(".mix-check:not(:disabled)")) {
    box.checked=checked;
    if (checked) selectedUnits.add(box.value);
  }
  updateMix();
}
document.querySelector("#mix-all").onclick=()=>chooseAll(true);
document.querySelector("#mix-clear").onclick=()=>chooseAll(false);
mixStart.onclick=()=>startMix([...selectedUnits]);
async function startMix(ids) {
  if (round) return;
  try {
    const latest=await learning().bankSnapshot(activeBank);
    if (round || (home.hidden && resultScreen.hidden)) return;
    requireRevision(latest.token[1]);
    applyBank(latest.bank);
    if (ids.length===1) {
      const id=ids[0];
      if (!unitNames.has(id) || unitQuizErrors.has(id)) throw Error("單元已更新，請重新勾選。");
      selectedUnitId=id;
      launchQuiz(id);
    } else launchQuiz(null,undefined,false,undefined,ids);
  } catch(error) {
    if (home.hidden) showHome();
    mixError.textContent=error.message;
    mixError.hidden=false;
    mixError.scrollIntoView();
  }
}
function launchQuiz(unitId, wordIds, advanced = false, examples, mixed=null) {
  if (round) return;
  const isReview = wordIds !== undefined;

  const reverse=!advanced && reverseMode;
  let questions;
  try {
    const words = quizReadyWords(activeBank.words);
    const { quizSettings } = activeBank;
    if (advanced && examples === null) throw new Error("無法讀取已發布例句，請連網更新後重試。");
    questions = mixed ? createMixedQuiz(words,mixed,{quizSettings,wordIds,reverse}) : advanced ? createAdvancedQuiz(words, unitId, { examples, quizSettings }) :
      createQuiz(words, unitId, { wordIds, quizSettings, reverse });
  } catch (error) {
    if (mixed && !isReview) throw error;
    if (!isReview) showUnitDetail();
    const target = advanced ? advancedQuizError : isReview ? reviewQuizError : quizError;
    target.hidden = false;
    target.textContent = error.message;
    return;
  }

  round = {
    id: (advanced ? ADVANCED_QUESTION_TYPE + ":" : "") + newRoundId(),
    unitId, isReview, advanced, mixed, reverse, scores:new Map(),
    questions, index: 0, correctCount: 0, mistakes: [], answer: null, timer: null,
  };
  window.addEventListener("beforeunload", warnOnUnload);
  document.querySelector("#quiz-title").textContent = mixed ? mixed.length+" 單元混合測驗" : unitNames.get(unitId);
  const mode = document.querySelector("#quiz-mode");
  mode.hidden = false;
  mode.textContent = advanced ? "進階學測型測驗 · 選出最適合空格的單字" : (isReview?"錯題測驗 · ":"")+(reverse?"英選中":"中選英");
  const unitWords = activeBank.words.filter(word => word.unitId === unitId);
  document.querySelector("#quiz-coverage").textContent = mixed ? "共 "+questions.length+" 題" : advanced ? `已發布例句 · 共 ${questions.length} 題` :
    unitWordCounts(unitWords.length, quizReadyWords(unitWords).length);
  progressBar.max = questions.length;
  showScreen(quizScreen);
  showQuestion();
}

function showQuestion() {
  const currentRound = round;
  const { index, questions } = currentRound;
  const question = questions[index];
  if (currentRound.mixed) document.querySelector("#quiz-coverage").textContent=unitNames.get(question.unitId);
  document.querySelector("#question-count").textContent = `第 ${index + 1} 題／共 ${questions.length} 題`;
  progressBar.value = index;
  const part = document.querySelector("#question-pos");
  part.hidden = currentRound.advanced;
  part.textContent = currentRound.advanced ? "" : `詞性 ${question.partOfSpeech}`;
  questionMeaning.textContent = question.prompt ?? question.meaning;
  questionMeaning.lang = currentRound.advanced || currentRound.reverse ? "en" : "zh-Hant";
  feedback.className = "quiz-feedback";
  feedback.textContent = "";
  nextButton.hidden = true;

  const buttons = question.options.map((option, position) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "quiz-option";
    const letter = document.createElement("span");
    letter.className = "quiz-option-letter";
    letter.textContent = letters[position];
    const text = document.createElement("span");
    text.className = "quiz-option-text";
    text.lang=currentRound.reverse?"zh-Hant":"en";
    text.textContent = option.text;
    button.append(letter, text);
    button.addEventListener("click", () => answerQuestion(currentRound, index, position));
    return button;
  });
  optionList.replaceChildren(...buttons);
  currentRound.started=performance.now();
  window.scrollTo(0, 0);
  questionMeaning.focus({ preventScroll: true });
}

function answerQuestion(currentRound, index, position) {
  if (round !== currentRound || round.index !== index || round.answer !== null) return;

  const question = round.questions[index];
  const scoring = currentRound.advanced ? scoreAdvancedAnswer(question, position) : null;
  const correctPosition = scoring?.correctPosition ?? question.options.findIndex(option => option.isCorrect);
  const correct = question.options[correctPosition];
  const isCorrect = scoring?.isCorrect ?? position === correctPosition;
  round.answer = isCorrect ? "correct" : "wrong";
  progressBar.value = index + 1;

  const buttons = optionList.children;
  for (const button of buttons) button.disabled = true;
  buttons[correctPosition].classList.add("is-correct");
  const sourceUnit=question.unitId??currentRound.unitId;
  if (round.mixed) {
    const score=round.scores.get(sourceUnit)??{unitId:sourceUnit,totalQuestions:0,correctCount:0};
    score.totalQuestions++;
    if (isCorrect) score.correctCount++;
    round.scores.set(sourceUnit,score);
  }
  const row=[newRoundId(),new Date().toISOString(),Math.round(performance.now()-round.started),
    (round.isReview?(round.mixed?"多單元錯題":"錯題"):round.advanced?"進階":round.mixed?"多單元":"基礎")+(round.reverse?" · 英選中":""),sourceUnit,aliases.get(correct.wordId)??correct.wordId,
    question.prompt??question.meaning,JSON.stringify(question.options.map(o=>o.text)),
    position+1,question.options[position].text,correctPosition+1,correct.text,isCorrect,false,correct.wordId];
  storeChange("逐題紀錄未儲存。",()=>saveAttempt(row)).then(saved=>{if(saved) {showQueue();flushEvents();}});
  play(correct.english,isCorrect?()=>{
    if (round===currentRound && round.index===index) advanceQuestion();
  }:null);
  if (isCorrect) {
    round.correctCount++;
    feedback.classList.add("is-correct");
    feedback.textContent = "答對了！";
    return;
  }

  round.mistakes.push({ english: correct.english, meaning: question.meaning });
  storeChange("本次錯題未儲存。", storage => {
    storage.recordMistake({ wordId: correct.wordId, unitId: sourceUnit });
  });
  buttons[position].classList.add("is-wrong");
  feedback.classList.add("is-wrong");
  feedback.textContent = `答錯了。正確答案是 ${letters[correctPosition]} · ${correct.text}`;
  nextButton.hidden = false;
  nextButton.focus({ preventScroll: true });
}

function advanceQuestion() {
  stopSpeech();
  window.clearTimeout(round.timer);
  round.timer = null;
  round.index++;
  round.answer = null;
  if (round.index === round.questions.length) {
    const completed = round;
    discardRound();
    if (!completed.isReview) {
      storeChange("本輪成績未儲存。", storage => {
        if (completed.mixed) {
          const completedAt=new Date().toISOString();
          return storage.saveQuizResults(completed.mixed.map((id,i)=>({
            ...completed.scores.get(id),id:completed.id+":"+i,completedAt
          })));
        }
        storage.saveQuizResult({
          id: completed.id,
          unitId: completed.unitId,
          totalQuestions: completed.questions.length,
          correctCount: completed.correctCount,
        });
      });
    }
    showResults(completed);
  } else {
    showQuestion();
  }
}

function showResults(completed) {
  const { unitId, isReview, advanced, questions, correctCount, mistakes } = completed;
  const total = questions.length;
  lastMix=completed.mixed;
  lastResultWasReview = isReview;
  lastResultWasAdvanced = advanced;
  document.querySelector("#result-title").textContent = isReview ? "錯題測驗完成" :
    advanced ? "進階學測型測驗完成" : "測驗完成";
  document.querySelector("#result-unit").textContent = lastMix ? lastMix.map(id=>{
    const score=completed.scores.get(id);
    return unitNames.get(id)+" "+score.correctCount+"/"+score.totalQuestions;
  }).join("　·　") : unitNames.get(unitId);
  resultBack.textContent = isReview ? "返回錯題本" : "返回單元";
  document.querySelector("#correct-total").textContent = `${correctCount} / ${total}`;
  document.querySelector("#wrong-total").textContent = mistakes.length;
  document.querySelector("#accuracy").textContent = accuracyFormat.format(correctCount / total);
  document.querySelector("#quiz-passed").hidden = isReview || advanced || correctCount * 100 < total * 96;

  const items = mistakes.map(({ english, meaning }) => {
    const item = document.createElement("li");
    const word = document.createElement("strong");
    word.textContent = english;
    const definition = document.createElement("span");
    definition.textContent = meaning;
    item.append(word, definition);
    return item;
  });
  const list = document.querySelector("#mistake-list");
  list.replaceChildren(...items);
  list.hidden = items.length === 0;
  document.querySelector("#no-mistakes").hidden = items.length > 0;
  showScreen(resultScreen);
  window.scrollTo(0, 0);
  document.querySelector("#result-title").focus();
}

function updateStorageWarning() {
  const messages = [...writeWarnings.values()];
  storageWarning.hidden = messages.length === 0;
  const text = messages.join(" ");
  if (storageWarning.textContent !== text) storageWarning.textContent = text;
}

async function readMistakes() {
  const snapshot = await learning().snapshot(activeBank);
  requireRevision(snapshot.token[2]);
  return snapshot;
}

async function storeChange(message, action) {
  try {
    await learning().writeStudy(revision, action);
    return true;
  } catch (error) {
    writeWarnings.set(message, `${message} ${error.message}`);
    updateStorageWarning();
    return false;
  }
}

function createReviewRow(record) {
  const entry = wordsById.get(record.wordId);
  const word = entry?.unitId === record.unitId ? entry : null;
  const item = document.createElement("li");
  item.className = "review-card";

  const title = document.createElement("h3");
  title.textContent = word?.english ?? "題庫單字缺失";
  title.lang = word ? "en" : "zh-Hant";
  const meaning = document.createElement("p");
  meaning.className = word ? "review-meaning" : "review-missing";
  meaning.textContent = word
    ? `${word.partOfSpeech ?? "詞性待核對"} · ${word.chineseMeanings.join("；")}`
    : `找不到單字 ID ${record.wordId}，錯題紀錄仍保留。`;

  const metadata = document.createElement("div");
  metadata.className = "review-meta";
  const unit = document.createElement("span");
  unit.textContent = unitNames.get(record.unitId) ?? record.unitId;
  const count = document.createElement("span");
  count.textContent = `答錯 ${numberFormat.format(record.missCount)} 次`;
  const latest = document.createElement("time");
  latest.dateTime = record.lastMissedAt;
  latest.textContent = `最近答錯 ${dateFormat.format(new Date(record.lastMissedAt))}`;
  metadata.append(unit, count, latest);
  item.append(title, meaning, metadata);

  if (record.familiar) {
    const badge = document.createElement("span");
    badge.className = "review-familiar";
    badge.textContent = "已熟悉";
    item.append(badge);
  } else {
    const mark = document.createElement("button");
    mark.type = "button";
    mark.className = "quiz-button";
    mark.textContent = "標記已熟悉";
    mark.setAttribute("aria-label", `標記 ${word?.english ?? record.wordId} 為已熟悉`);
    mark.addEventListener("click", async () => {
      if (await storeChange("熟悉狀態未儲存。", storage => storage.markFamiliar(record.wordId))) {
        if (!reviewScreen.hidden) await renderReview();
        if (!reviewScreen.hidden) reviewStatus.querySelector(":checked").focus();
      }
    });
    item.append(mark);
  }
  return item;
}

function updateReviewPractice(records) {
  const pending = records.filter(record => !record.familiar);
  const existing=pending.filter(record=>wordsById.get(record.wordId)?.unitId===record.unitId);
  const valid=existing.filter(record=>!wordsById.get(record.wordId)?.pendingVerbForms);
  const unitIds = new Set(valid.map(record => record.unitId));

  let note = "";
  if (existing.length !== pending.length) note = "部分待複習紀錄找不到題庫單字，無法開始本輪測驗。";

  if(!note&&existing.length&&!valid.length) note="待複習詞條的三態待補，目前無可出題詞條。";
  reviewStart.disabled = valid.length === 0 || Boolean(note);
  reviewQuizCount.textContent = `可測驗的待複習單字 ${numberFormat.format(valid.length)} 個`;
  reviewQuizNote.hidden = !note;
  reviewQuizNote.textContent = note;
  reviewQuizError.hidden = true;
  reviewQuizError.textContent = "";
  if (reviewStart.disabled) return null;
  return { mixed:unitIds.size>1?[...unitIds]:null, unitId: valid[0].unitId, wordIds: valid.map(record => record.wordId) };
}

async function renderReview() {
  const sequence = ++reviewRead;
  reviewContent.hidden = true;
  reviewStart.disabled = true;
  let snapshot;
  try {
    snapshot = await readMistakes();
  } catch (error) {
    if (sequence === reviewRead && !reviewScreen.hidden) showRecovery(error.message);
    return;
  }
  if (sequence !== reviewRead || reviewScreen.hidden) return;
  if (JSON.stringify(activeBank) !== JSON.stringify(snapshot.bank)) applyBank(snapshot.bank);
  updateStorageWarning();
  const records = snapshot.history.mistakes.filter(record => !reviewUnit.value || record.unitId === reviewUnit.value);
  reviewContent.hidden = false;

  const status = reviewStatus.querySelector(":checked").value;
  const familiarCount = records.filter(record => record.familiar).length;
  document.querySelector("#review-pending-count").textContent = numberFormat.format(records.length - familiarCount);
  document.querySelector("#review-familiar-count").textContent = numberFormat.format(familiarCount);

  const filtered = records.filter(record => status === "all" || record.familiar === (status === "familiar"));
  filtered.sort((a, b) => b.missCount - a.missCount || Date.parse(b.lastMissedAt) - Date.parse(a.lastMissedAt));
  reviewList.replaceChildren(...filtered.map(createReviewRow));
  reviewEmpty.hidden = filtered.length > 0;
  const emptyMessages = {
    pending: "目前沒有待複習的單字。",
    all: "目前沒有錯題紀錄。",
    familiar: "目前沒有已熟悉的單字。",
  };
  reviewEmpty.textContent = records.length === 0 ? emptyMessages.all : emptyMessages[status];
  return updateReviewPractice(records);
}

function showReview() {
  if (!photoScreen.hidden) return;
  if (!confirmLeaveRound() || !confirmLeaveEditor()) return;

  showScreen(reviewScreen);
  const practice = renderReview();
  window.scrollTo(0, 0);
  document.querySelector("#review-title").focus();
  return practice;
}

async function startReviewQuiz() {
  if (round) return;

  const practice = await (reviewScreen.hidden ? showReview() : renderReview());
  if (practice && !reviewScreen.hidden && !round) launchQuiz(practice.unitId, practice.wordIds,false,undefined,practice.mixed);
}

function createUnitRow(unit, count, ready) {
  const item = document.createElement("li");
  const row = document.createElement("button");
  row.className = "unit-row";
  row.classList.toggle("is-empty", count === 0);
  row.type = "button";
  row.dataset.unitId = unit.id;
  row.addEventListener("click", () => {
    selectedUnitId = row.dataset.unitId;
    wordSearch.value = "";
    showUnitDetail();
  });

  const name = document.createElement("span");
  name.className = "unit-name";
  name.textContent = unit.name;

  const meta = document.createElement("span");
  meta.className = "unit-meta";
  const total = document.createElement("span");
  total.textContent = count === ready ? formatWordCount(count) : unitWordCounts(count, ready);
  meta.append(total);
  if (count === 0) {
    const status = document.createElement("span");
    status.textContent = "尚未匯入";
    meta.append(status);
  }

  row.append(name, meta);
  const box=document.createElement("input");
  box.type="checkbox";
  box.className="mix-check";
  box.value=unit.id;
  box.dataset.count=ready;
  box.disabled=!ready;
  box.checked=!!ready && selectedUnits.has(unit.id);
  box.setAttribute("aria-label","勾選 "+unit.name);
  box.onchange=()=>{
    if (box.checked) selectedUnits.add(unit.id);
    else selectedUnits.delete(unit.id);
    updateMix();
  };
  const label=document.createElement("label");
  label.className="mix-label";
  label.append(box);
  item.append(label,row);
  return item;
}

function renderHome(units, words) {
  const counts = new Map();
  const readyCounts = new Map();
  for (const unit of units) {
    if (typeof unit?.id !== "string" || !unit.id ||
        typeof unit.name !== "string" || !unit.name || counts.has(unit.id)) {
      throw new Error("單元資料格式有誤。");
    }
    counts.set(unit.id, 0);
    readyCounts.set(unit.id, 0);
  }
  for (const word of words) {
    if (!counts.has(word?.unitId)) {
      throw new Error("單字資料含有無法對應的單元。");
    }
    counts.set(word.unitId, counts.get(word.unitId) + 1);
  }

  for (const word of quizReadyWords(words)) {
    if (!unitQuizErrors.has(word.unitId)) readyCounts.set(word.unitId, readyCounts.get(word.unitId) + 1);
  }
  for (const id of selectedUnits) if (!readyCounts.get(id)) selectedUnits.delete(id);
  const groups = new Map();
  for (const unit of units) {
    const level = Number.isInteger(unit.level) ? `Level ${unit.level}` : "";
    const groupName = [unit.textbook, level].filter(Boolean).join(" · ") || "獨立分類";
    if (!groups.has(groupName)) groups.set(groupName, []);
    groups.get(groupName).push(unit);
  }

  const groupContainer = document.querySelector("#unit-groups");
  groupContainer.replaceChildren();
  for (const [groupName, groupUnits] of groups) {
    const group = document.createElement("section");
    group.className = "unit-group";
    const heading = document.createElement("h3");
    heading.textContent = groupName;
    const list = document.createElement("ul");
    list.className = "unit-list";
    list.setAttribute("role", "list");

    for (const unit of groupUnits) {
      list.append(createUnitRow(unit, counts.get(unit.id), readyCounts.get(unit.id)));
    }
    group.append(heading, list);
    groupContainer.append(group);
  }

  updateMix();
  const practiceCount = units.length - unitQuizErrors.size;
  document.querySelector("#word-total").textContent = numberFormat.format(words.length);
  document.querySelector("#quiz-word-total").textContent = numberFormat.format([...readyCounts.values()].reduce((sum, count) => sum + count, 0));
  document.querySelector("#unit-total").textContent = numberFormat.format(practiceCount);
  document.querySelector("#empty-bank").hidden = units.length > 0;
}

async function loadData(path) {
  let response;
  try {
    response = await fetch(path);
  } catch {
    throw new Error(`無法連線讀取 ${path}。`);
  }
  if (!response.ok) {
    throw new Error(`無法讀取 ${path}（HTTP ${response.status}）。`);
  }

  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error(`${path} 的 JSON 格式有誤。`);
  }
  return data;
}

function showBankStatus(message, isError = false) {
  bankStatus.hidden = !message;
  bankStatus.classList.toggle("is-error", isError);
  bankStatus.textContent = message;
}

function applyBank(bank) {
  unitQuizErrors.clear();
  for (const unit of bank.units) {
    try {
      createQuiz(quizReadyWords(bank.words), unit.id, { quizSettings: bank.quizSettings, reverse:reverseMode, random: () => 0.5 });
    } catch (error) {
      unitQuizErrors.set(unit.id, error.message);
    }
  }
  renderHome(bank.units, bank.words);
  activeBank = bank;
  unitNames.clear();
  wordsById.clear();
  const reviewFilter = reviewUnit.value;
  reviewUnit.replaceChildren(reviewUnit.options[0]);
  for (const unit of bank.units) {
    unitNames.set(unit.id, unit.name);
    const option = document.createElement("option");
    option.value = unit.id;
    option.textContent = unit.name;
    reviewUnit.append(option);
  }
  if (unitNames.has(reviewFilter)) reviewUnit.value = reviewFilter;
  for (const word of bank.words) wordsById.set(word.id, word);
}

function formSnapshot(form) {
  return JSON.stringify(Array.from(new FormData(form)));
}

function showFormError(form, message = "") {
  const error = form.querySelector(".management-error");
  error.textContent = message;
  error.hidden = !message;
}

function editorBusy(form, busy) {
  form.setAttribute("aria-busy", String(busy));
  form.querySelector('[type="submit"]').disabled = busy;
  if (form === wordForm) document.querySelector("#confirm-word-merge").disabled = busy;
}

function startEditor(screen, form, id) {
  editorBusy(form, false);
  editor = { form, id, initial: formSnapshot(form) };
  showFormError(form);
  showScreen(screen);
  window.scrollTo(0, 0);
  form.querySelector("h2").focus();
}

function finishEditor() {
  window.removeEventListener("beforeunload", warnOnUnload);
  clearDuplicate();
  editor = null;
}

function confirmLeaveEditor() {
  if (!editor) return true;
  if (formSnapshot(editor.form) !== editor.initial && !window.confirm("表單尚未儲存，要放棄變更嗎？")) {
    return false;
  }
  if (editor.pending) editor.pending.cancelled = true;
  finishEditor();
  return true;
}

function cancelEditor() {
  const destination = editor?.form;
  if (!destination || !confirmLeaveEditor()) return;
  if (destination === wordForm) showWordManager();
  else if (selectedUnitId !== null) showUnitDetail();
  else showHome();
}

function openUnitEditor(unitId = null) {
  const unit = activeBank.units.find(record => record.id === unitId);
  unitForm.reset();
  for (const field of ["name", "textbook", "level", "unitNumber"]) {
    unitForm.elements[field].value = unit?.[field] ?? "";
  }
  document.querySelector("#unit-editor-title").textContent = unit ? "編輯單元" : "新增單元";
  startEditor(unitEditor, unitForm, unitId);
}

async function saveUnit(event) {
  event.preventDefault();
  const current = editor;
  if (!current || current.pending) return;
  const {id} = current;
  const fields = unitForm.elements;
  const draft = {
    name: fields.name.value.trim(),
    textbook: fields.textbook.value.trim() || null,
    level: fields.level.value === "" ? null : fields.level.valueAsNumber,
    unitNumber: fields.unitNumber.value === "" ? null : fields.unitNumber.valueAsNumber,
  };
  const pending = current.pending = {cancelled:false};
  editorBusy(unitForm, true);
  try {
    const saved = await writeBank((storage, bank) => id === null ? storage.addUnit(bank, draft) : storage.updateUnit(bank, id, draft), pending);
    if (editor !== current) return;
    selectedUnitId = id ?? saved.units[saved.units.length - 1].id;
    wordSearch.value = "";
    applyBank(saved);
    finishEditor();
    showUnitDetail();
  } catch (error) {
    if (editor === current) showFormError(unitForm, error.message);
  } finally {
    current.pending = null;
    if (editor === current) editorBusy(unitForm, false);
  }
}

function describeWord(word) {
  return `${word.english}（${word.partOfSpeech}） ${word.chineseMeanings.join("、")}`;
}

function renderManagedWords() {
  const words = selectedUnitWords();
  const query = wordSearch.value.trim().toLowerCase();
  const matches = words.filter(word => word.english.toLowerCase().includes(query) ||
    word.chineseMeanings.some(meaning => meaning.toLowerCase().includes(query)));
  const list = document.querySelector("#managed-words");
  list.replaceChildren();
  for (const word of matches) {
    const item = document.createElement("li");
    item.className = "managed-word";
    const description = document.createElement("div");
    const english = document.createElement("strong");
    english.lang = "en";
    english.textContent = word.english;
    const part = document.createElement("p");
    part.className = "management-note";
    part.textContent = word.partOfSpeech+(word.pendingVerbForms?" · 三態待補":"");
    const meaning = document.createElement("p");
    meaning.textContent = word.chineseMeanings.join("、");
    description.append(english, part, meaning);
    const edit = document.createElement("button");
    edit.type = "button";
    edit.className = "quiz-button";
    edit.textContent = "編輯";
    edit.setAttribute("aria-label", `編輯 ${word.english}`);
    edit.addEventListener("click", () => openWordEditor(word.id));
    item.append(description, edit);
    list.append(item);
  }
  const empty = document.querySelector("#word-list-empty");
  empty.textContent = words.length ? "找不到符合的單字。" : "這個單元還沒有單字。";
  empty.hidden = matches.length > 0;
}

function showWordManager() {
  document.querySelector("#word-manager-unit").textContent =
    `${unitNames.get(selectedUnitId)} · ${formatWordCount(selectedUnitWords().length)}`;
  renderManagedWords();
  showScreen(wordManager);
  window.scrollTo(0, 0);
  document.querySelector("#word-manager-title").focus();
}

function addCheckbox(container, name, value, text, checked) {
  const label = document.createElement("label");
  label.className = "word-check";
  const input = document.createElement("input");
  input.type = "checkbox";
  input.name = name;
  input.value = value;
  input.checked = checked;
  const caption = document.createElement("span");
  caption.textContent = text;
  label.append(input, caption);
  container.append(label);
}

function wordMeanings(data) {
  return String(data.get("meanings")).split(/\r?\n/).map(meaning => meaning.trim()).filter(Boolean);
}

function editedSenses(data, word) {
  if (!word?.senses?.length) return null;
  const meanings=data.getAll("linkedMeaning"), parts=data.getAll("linkedPart");
  return word.senses.map((sense,index)=>({...sense,meaning:meanings[index].trim(),partOfSpeech:parts[index]}));
}

function renderWordSenses(word) {
  const panel=document.querySelector("#word-senses"), rows=document.querySelector("#word-sense-rows");
  panel.hidden=!word?.senses?.length;
  panel.open=false;
  rows.replaceChildren(...(word?.senses??[]).map(sense=>{
    const row=document.createElement("div");
    row.className="field-columns";
    const meaning=document.createElement("input"), part=document.createElement("select");
    meaning.name="linkedMeaning";meaning.required=true;meaning.value=sense.meaning;
    part.name="linkedPart";
    for (const value of formParts) part.add(new Option(value,value));
    part.value=sense.partOfSpeech;
    for (const [label,control] of [["詞性 ",part],["詞義 ",meaning]]) {
      const wrapper=document.createElement("label");
      wrapper.append(label,control);row.append(wrapper);
    }
    return row;
  }));
}

function draftLexicalFields(data, word) {
  const senses=editedSenses(data,word);
  return {
    senses,
    parts:[...new Set([...data.getAll("part"),...senses?.map(sense=>sense.partOfSpeech)??[]])],
    meanings:[...new Set([...wordMeanings(data),...senses?.map(sense=>sense.meaning).filter(Boolean)??[]])],
  };
}

function updateQuizChoices() {
  const data = new FormData(wordForm);
  for (const [field, choices] of [
    ["quizPart", [...data.getAll("part"), ...data.getAll("linkedPart")]],
    ["quizMeaning", [...wordMeanings(data), ...data.getAll("linkedMeaning").map(value => value.trim()).filter(Boolean)]],
  ]) {
    const select = wordForm.elements[field];
    const previous = select.value;
    select.replaceChildren(new Option("請選擇", ""));
    for (const value of new Set(choices)) select.add(new Option(value, value));
    if (choices.includes(previous)) select.value = previous;
  }
}

function openWordEditor(wordId = null) {
  const word = wordsById.get(wordId);
  const settings = activeBank.quizSettings;
  const setting = Object.hasOwn(settings.wordSettings, wordId) ? settings.wordSettings[wordId] : null;
  const originalParts = word?.partOfSpeech.trim().split(/\s*&\s*/) ?? [];
  const forms = word?.verbForms ?? setting?.supplementalVerbForms;
  const fields = wordForm.elements;
  wordForm.reset();
  fields.english.value = word?.english ?? "";
  const linked=new Set(word?.senses?.map(sense=>sense.meaning));
  fields.meanings.value=word?.chineseMeanings.filter(meaning=>!linked.has(meaning)).join("\n")??"";
  fields.meanings.required=!word?.senses?.length;
  renderWordSenses(word);
  fields.material.value = word?.source.material ?? "";
  fields.page.value = word?.source.page ?? "";
  fields.verification.value = word?.verificationStatus ?? "unverified";
  for (const name of ["base", "past", "pastParticiple"]) fields[name].value = forms?.[name] ?? "";
  fields.formsSource.value = word?.verbForms ? "original" : "supplemental";

  const parts = document.querySelector("#word-parts");
  parts.replaceChildren();
  for (const part of new Set([...originalParts, ...formParts])) {
    addCheckbox(parts, "part", part, part, originalParts.includes(part));
  }
  const exclusions = document.querySelector("#word-exclusions");
  exclusions.replaceChildren();
  const excluded = new Set(settings.excludedPairs.filter(pair => pair.includes(wordId)).flat());
  for (const other of selectedUnitWords()) {
    if (other.id === wordId) continue;
    addCheckbox(exclusions, "exclude", other.id, describeWord(other), excluded.has(other.id));
  }
  if (!exclusions.childElementCount) exclusions.textContent = "同單元尚無其他單字。";
  updateQuizChoices(word);
  fields.quizPart.value = setting?.sense?.partOfSpeech ?? "";
  fields.quizMeaning.value = setting?.sense?.meaning ?? "";
  wordAdvanced.open = false;
  document.querySelector("#word-editor-title").textContent = word ? "編輯單字" : "新增單字";
  startEditor(wordEditor, wordForm, wordId);
}

function buildWordDraft(isEditing) {
  const data = new FormData(wordForm);
  const value = field => String(data.get(field) ?? "").trim();
  const {parts,meanings,senses}=draftLexicalFields(data,wordsById.get(editor?.id));
  const partOfSpeech = value("quizPart");
  const meaning = value("quizMeaning");
  const forms = { base: value("base"), past: value("past"), pastParticiple: value("pastParticiple") };
  const hasForms = Object.values(forms).some(Boolean);
  const word = {
    english: value("english"), chineseMeanings: meanings, partOfSpeech: parts.join(" & "),
    ...(senses?{senses}:{}),
    source: { material: value("material"), page: value("page") || null },
    verificationStatus: value("verification"),
  };
  if (!word.english || !word.chineseMeanings.length || !word.source.material) {
    throw new Error("請填寫英文單字、中文意思及教材來源。");
  }
  if (!parts.length) throw new Error("請至少勾選一個詞性。");
  if (word.verificationStatus === "verified" && !word.source.page) {
    throw new Error("標記為已核對時，請填寫教材頁碼。");
  }
  const quizSettings = {};
  const hasSense = Boolean(partOfSpeech && meaning);
  const missingSense = (parts.length > 1 || partOfSpeech || meaning) && !hasSense;
  const pending=Boolean(wordsById.get(editor?.id)?.pendingVerbForms)&&!isBaseOnlyVerb(word.english)&&!hasForms&&verbParts.has(partOfSpeech||parts[0]);
  if(isEditing&&wordsById.get(editor?.id)?.pendingVerbForms) word.pendingVerbForms=pending?true:null;
  const needsForms = hasForms || (!pending && !isBaseOnlyVerb(word.english) && verbParts.has(partOfSpeech || parts[0]));
  if (missingSense || (needsForms && !Object.values(forms).every(Boolean))) {
    wordAdvanced.open = true;
    throw new Error(missingSense ? "請完整選擇出題詞性與對應的中文意思。" :
      "請完整填寫動詞原形、過去式和過去分詞。");
  }
  if (hasForms && (forms.base !== word.english || !parts.some(part => verbParts.has(part)))) {
    wordAdvanced.open = true;
    throw new Error("動詞原形須與英文單字完全相同，並勾選至少一個動詞詞性。");
  }
  if (hasSense && senses && senses.some(sense=>sense.meaning===meaning) &&
      !senses.some(sense=>sense.meaning===meaning&&sense.partOfSpeech===partOfSpeech)) {
    throw new Error("出題詞性與逐義詞性不符，請重新選擇。");
  }
  if (hasSense) quizSettings.sense = { partOfSpeech, meaning };
  else if (isEditing) quizSettings.sense = null;
  if (hasForms && value("formsSource") === "original") word.verbForms = forms;
  else if (isEditing) word.verbForms = null;
  if (hasForms && value("formsSource") === "supplemental") quizSettings.supplementalVerbForms = forms;
  else if (isEditing) quizSettings.supplementalVerbForms = null;
  if (!isEditing) word.unitId = selectedUnitId;
  return { word, quizSettings, excludedWordIds: data.getAll("exclude") };
}

function clearDuplicate() {
  duplicateDraft = null;
  wordDuplicate.hidden = true;
}

async function saveWord(confirmed = null) {
  const currentEditor = editor;
  if (!currentEditor || currentEditor.pending) return;
  const {id} = currentEditor;
  const pending = currentEditor.pending = {cancelled:false};
  editorBusy(wordForm, true);
  let draft;
  showFormError(wordForm);
  clearDuplicate();
  try {
    draft = buildWordDraft(id !== null);
    const saved = await writeBank((storage, bank) => {
      if (confirmed) {
        const current = (storage.read() ?? bank).words.find(word => word.id === confirmed.word.id);
        if (JSON.stringify(current) !== JSON.stringify(confirmed.word)) {
          throw new Error("原有詞條已更新，請重新按下儲存並核對內容。");
        }
        draft.mergeIntoWordId = confirmed.word.id;
        draft.excludedWordIds = draft.excludedWordIds.filter(other => other !== confirmed.word.id);
      }
      return id === null ? storage.addWord(bank, draft) : storage.updateWord(bank, id, draft);
    }, pending);
    if (editor !== currentEditor) return;
    applyBank(saved);
    finishEditor();
    wordSearch.value = "";
    showWordManager();
  } catch (error) {
    if (editor !== currentEditor) return;
    if (error instanceof DuplicateWordError && error.canMerge && !confirmed) {
      try {
        const {bank} = await learning().bankSnapshot(activeBank);
        if (editor !== currentEditor) return;
        const word = bank.words.find(record => record.id === error.existingWordId);
        if (word) {
          duplicateDraft = { word };
          document.querySelector("#duplicate-existing").textContent = describeWord(word);
          document.querySelector("#duplicate-incoming").textContent = describeWord(draft.word);
          wordDuplicate.hidden = false;
          document.querySelector("#duplicate-title").focus();
          return;
        }
      } catch (readError) {
        if (editor === currentEditor) showFormError(wordForm, readError.message);
        return;
      }
    }
    showFormError(wordForm, error.message);
  } finally {
    currentEditor.pending = null;
    if (editor === currentEditor) editorBusy(wordForm, false);
  }
}

async function loadDefaultBank() {
  const [units, words, quizSettings] = await Promise.all([
    loadData("data/units.json"),
    loadData("data/words.json"),
    loadData("data/quiz-settings.json"),
  ]);
  return validateBank({ schemaVersion: BANK_SCHEMA_VERSION, units, words, quizSettings });
}

async function start() {
  try {
    const snapshot = await learning().open();
    revision = snapshot.revision;
    applyBank(snapshot.bank ?? await loadDefaultBank());
    loadStatus.hidden = true;
    home.hidden = false;
    reviewTab.disabled = false;
    void readMistakes().catch(error => showRecovery(error.message));
  } catch (error) {
    showRecovery(error.message);
    loadStatus.classList.add("notice-error");
    loadStatus.textContent = `載入單字資料失敗。 ${error.message}`;
  }
}

function dismissBankPreview() {
  bankReadSequence++;
  if (bankSubmission) bankSubmission.cancelled = true;
  bankSubmission = null;
  document.querySelector("#confirm-bank").disabled = false;
  pendingBank = null;
  bankPreview.hidden = true;
}

function previewBankImport(event) {
  const input = event.currentTarget;
  const [file] = input.files;
  input.value = "";
  if (file) void previewBankSource(() => file.text(), input.id === "official-bank-file", file.name);
}

async function previewBankSource(read, officialPurpose, filename = "") {
  dismissBankPreview();
  const sequence = bankReadSequence;
  showBankStatus("正在核對題庫…");
  try {
    const source = await read();
    const bank = parseBank(source);
    if (sequence !== bankReadSequence) return;
    const currentOfficial = officialRelease && source === new TextDecoder().decode(officialRelease.bytes);
    const official = officialPurpose || currentOfficial || /^GSAT-Vocabulary-official-v[\d.]+(?: \(\d+\))?\.json$/i.test(filename);
    const plan = official ? planOfficialImport(activeBank, bank) : null;
    if (!plan) mergeBanks(activeBank, bank);
    pendingBank = { bank, plan, expected:JSON.stringify(activeBank) };
    const units = numberFormat.format(bank.units.length);
    const words = numberFormat.format(bank.words.length);
    const touchesExisting = bank.units.some(unit => activeBank.units.some(local => local.id === unit.id));
    bankPreviewSummary.textContent = official ?
      `官方題庫將新增 ${plan.addedUnits} 個單元、${plan.addedWords} 個單字。保留本機 ${plan.keptUnits} 個同 ID 單元、${plan.keptWords} 個同 ID 單字及既有出題設定。` :
      `此檔案包含 ${units} 個單元、${words} 個單字。${touchesExisting ? "確認私人匯入會依 ID 更新既有單元、單字或出題設定。" : ""}`;
    document.querySelector("#confirm-bank").disabled = Boolean(plan && !plan.addedUnits && !plan.addedWords);
    showBankStatus("");
    bankPreview.hidden = false;
    bankPreviewSummary.focus();
  } catch (error) {
    if (sequence === bankReadSequence) showBankStatus(`無法匯入。 ${error.message}`, true);
  }
}

async function confirmBankImport() {
  if (!pendingBank || bankSubmission || round || home.hidden) return;
  const {bank:incoming, plan, expected} = pendingBank;
  if (plan && !plan.addedWords && !plan.addedUnits) return;
  const pending = bankSubmission = {cancelled:false};
  const button = document.querySelector("#confirm-bank");
  button.disabled = true;
  showBankStatus("等待儲存鎖，可在寫入前取消。");
  try {
    const saved = await writeBank((storage, bank) => plan ? storage.commitBatch(bank, expected, plan.candidate) : storage.importBank(bank, incoming), pending);
    if (pending.cancelled) return;
    applyBank(saved);
    dismissBankPreview();
    showBankStatus(`匯入完成，目前有 ${activeBank.units.length} 個單元、${activeBank.words.length} 個單字。`);
    chooseBank.focus();
  } catch (error) {
    if (!pending.cancelled) showBankStatus(`無法匯入。 ${error.message}`, true);
  } finally {
    if (bankSubmission === pending) {
      bankSubmission = null;
      button.disabled = false;
    }
  }
}

function downloadPrivateJSON(value,filename) {
  downloadJSONBlob(new Blob([JSON.stringify(value, null, 2) + "\n"], { type: "application/json" }), filename);
}

function downloadJSONBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const download = document.createElement("a");
  download.href = url;
  download.download = filename;
  document.body.append(download);
  download.click();
  download.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

function exportBank() {
  if (activeBank) downloadPrivateJSON(activeBank,"GSAT-Vocabulary-private.json");
}

const officialStatus = document.querySelector("#official-bank-status");
const officialDownload = document.querySelector("#official-bank-download");
const officialImport = document.querySelector("#official-bank-import");
const officialFile = document.querySelector("#official-bank-file");
const officialRetry = document.querySelector("#official-bank-retry");
const officialContents = document.querySelector("#official-bank-contents");
let officialRelease;
async function showOfficialBank() {
  officialRetry.hidden = true;
  officialDownload.disabled = officialImport.disabled = true;
  officialStatus.textContent = "正在讀取發布資訊…";
  try {
    officialRelease = await loadOfficialBank();
    officialContents.hidden = !officialRelease;
    if (!officialRelease) {
      officialStatus.textContent = "目前尚未發布官方題庫。";
      return;
    }
    const {version, bank} = officialRelease;
    const byUnit = new Map(bank.units.map(unit => [unit.id, []]));
    for (const word of bank.words) byUnit.get(word.unitId).push(word.english);
    const sections = bank.units.map(unit => {
      const section = document.createElement("details");
      const title = document.createElement("summary");
      title.textContent = unit.name + " · " + formatWordCount(byUnit.get(unit.id).length);
      const words = document.createElement("p");
      words.textContent = byUnit.get(unit.id).join("、");
      section.append(title, words);
      return section;
    });
    document.querySelector("#official-bank-list").replaceChildren(...sections);
    officialStatus.textContent = `v${version} · ${bank.units.length} 個單元 · ${formatWordCount(bank.words.length)}`;
    officialDownload.disabled = officialImport.disabled = false;
  } catch (error) {
    officialRelease = null;
    officialContents.hidden = true;
    officialRetry.hidden = false;
    officialStatus.textContent = error.message;
  }
}
officialRetry.addEventListener("click", showOfficialBank);
officialImport.addEventListener("click", () => {
  const release = officialRelease;
  if (release) void previewBankSource(() => new TextDecoder().decode(release.bytes), true);
});
document.querySelector("#choose-official-file").addEventListener("click", () => officialFile.click());
officialFile.addEventListener("change", previewBankImport);
officialDownload.addEventListener("click", () => {
  if (!officialRelease) return;
  const {version, bytes} = officialRelease;
  downloadJSONBlob(new Blob([bytes], {type:"application/json"}), `GSAT-Vocabulary-official-v${version}.json`);
});

async function backupLearning() {
  try {
    const {bank,history} = await learning().snapshot(activeBank);
    downloadPrivateJSON(makeLearningBackup(bank,history),"GSAT-Vocabulary-backup.json");
  } catch(error) {showRecovery("備份失敗。"+error.message);}
}
document.querySelector("#backup-learning").addEventListener("click",backupLearning);

const restoreDialog = document.querySelector("#restore-dialog");
const restoreFile = document.querySelector("#restore-file");
const restoreStatus = document.querySelector("#restore-status");
const restoreApply = document.querySelector("#restore-apply");
const restoreBackup = document.querySelector("#restore-backup");
const restoreOrphans = document.querySelector("#restore-orphans");
const orphanNote = document.querySelector("#restore-orphan-note");
function updateRestoreApply() {
  restoreApply.disabled = restoreBusy || !restoreDraft?.backupRequested ||
    (!orphanNote.hidden && !restoreOrphans.checked);
}
restoreOrphans.addEventListener("change",updateRestoreApply);
let restoreDraft, restoreBusy = false, restoreRead = 0;
const describeBackup = ({bank,history}) =>
  `${bank.units.length} 個單元、${bank.words.length} 個單字、${history.mistakes.length} 筆錯題（其中 ${history.mistakes.filter(row=>row.familiar).length} 筆已熟悉）、${history.quizResults.length} 筆成績`;

function chooseRestore() {
  try {
    if (activeBank && home.hidden) throw new Error("請先結束目前操作，再回首頁還原備份。");
    if (!learning().available) throw new Error("此瀏覽器不支援安全的跨分頁還原。請使用新版 Safari 或 Chrome。");
    restoreFile.click();
  } catch (error) { showRecovery(error.message); }
}
document.querySelector("#choose-restore").addEventListener("click",chooseRestore);
document.querySelector("#storage-restore").addEventListener("click",chooseRestore);
document.querySelector("#storage-reload").addEventListener("click",() => location.reload());
document.querySelector("#storage-rescue").addEventListener("click",async () => {
  try { downloadPrivateJSON(await learning().rescue(),"GSAT-Vocabulary-private-rescue.json"); }
  catch (error) { showRecovery(error.message); }
});
function closeRestoreDialog() {
  restoreDraft = null;
  restoreRead++;
  restoreDialog.close();
}

restoreDialog.addEventListener("cancel", event => {
  event.preventDefault();
  if (!restoreBusy) closeRestoreDialog();
});
document.querySelector("#restore-cancel").addEventListener("click", () => {
  if (!restoreBusy) closeRestoreDialog();
});
restoreFile.addEventListener("change", async () => {
  const [file] = restoreFile.files;
  restoreFile.value = "";
  if (!file || restoreBusy) return;
  const sequence = ++restoreRead;
  try {
    const source = await file.text();
    const incoming = parseLearningBackup(source);
    const current = await learning().snapshot(activeBank, {allowDamaged:true});
    if (sequence !== restoreRead || (home.hidden && (activeBank || recoveryPanel.hidden))) return;
    restoreDraft = {source, current, backupRequested: false};
    document.querySelector("#restore-current").textContent = current.damaged ?
      "目前資料損毀，比對筆數不可用。請先下載私人原值，僅能用有效的完整備份復原。" :
      "目前資料　"+describeBackup(current)+orphanSummary(current.orphaned);
    restoreOrphans.checked = false;
    orphanNote.hidden = !orphanSummary(incoming.orphaned);
    restoreBackup.textContent = current.damaged ? "下載私人原值" : "先備份目前資料";
    document.querySelector("#restore-incoming").textContent =
      `備份資料（${incoming.appVersion} · ${incoming.createdAt}）　${describeBackup(incoming)}${orphanSummary(incoming.orphaned)}`;
    restoreStatus.textContent = "";
    restoreApply.disabled = true;
    restoreBackup.disabled = false;
    if (!restoreDialog.open) restoreDialog.showModal();
  } catch(error) {
    if (sequence === restoreRead) (home.hidden ? showRecovery : showBankStatus)("無法預覽還原。 "+error.message,true);
  }
});
function orphanSummary({mistakes,quizResults}) {
  return mistakes || quizResults ? `。其中 ${mistakes} 筆錯題及 ${quizResults} 筆成績缺少歷史對應` : "";
}

restoreBackup.addEventListener("click", async () => {
  const draft = restoreDraft;
  if (!draft || restoreBusy) return;
  restoreBusy = true;
  restoreBackup.disabled = true;
  try {
    if (draft.current.damaged) {
      downloadPrivateJSON(await learning().rescue(),"GSAT-Vocabulary-private-rescue.json");
    } else {
      const {bank,history} = draft.current;
      downloadPrivateJSON(makeLearningBackup(bank,history),"GSAT-Vocabulary-before-restore.json");
    }
    draft.backupRequested = true;
    restoreStatus.textContent = "已啟動下載。請先存妥檔案並關閉同網站舊版頁面，再確認還原。";
  } catch(error) { restoreStatus.textContent = error.message; }
  finally {
    restoreBusy = false;
    restoreBackup.disabled = false;
    updateRestoreApply();
  }
});
restoreApply.addEventListener("click", async () => {
  if (restoreApply.disabled || !restoreDraft?.backupRequested || restoreBusy) return;
  restoreBusy = true;
  restoreApply.disabled = restoreBackup.disabled = true;
  try {
    const saved = await learning().restore(restoreDraft.source, restoreDraft.current.token, {keepOrphans:restoreOrphans.checked});
    revision = saved.revision;
    dismissBankPreview();
    selectedUnitId = null;
    applyBank(saved.bank);
    recoveryPanel.hidden = loadStatus.hidden = true;
    showScreen(home);
    reviewTab.disabled = false;
    closeRestoreDialog();
    showBankStatus("完整備份已還原。");
  } catch(error) {
    restoreDraft.backupRequested = false;
    restoreStatus.textContent = error.message;
  } finally {
    restoreBusy = false;
    restoreBackup.disabled = false;
    updateRestoreApply();
  }
});
let checkingRevision = false;
window.addEventListener("storage", async event => {
  if (event.key !== RESTORE_REVISION && event.key !== RESTORE_JOURNAL) return;
  if (checkingRevision || !activeBank) return;
  checkingRevision = true;
  try {
    const latest = await learning().open();
    requireRevision(latest.revision);
  } catch (error) {
    reviewRead++;
    reviewContent.hidden = true;
    showRecovery(error.message);
  } finally { checkingRevision = false; }
});

function waitForOfflineWorker(worker) {
  if (!worker) return Promise.reject(new Error("Service Worker 未安裝。"));

  return new Promise((resolve, reject) => {
    function checkState() {
      if (worker.state === "activated" || worker.state === "redundant") {
        worker.removeEventListener("statechange", checkState);
        if (worker.state === "activated") resolve();
        else reject(new Error("Service Worker 安裝失敗。"));
      }
    }
    worker.addEventListener("statechange", checkState);
    checkState();
  });
}

async function hasOfflineCache(worker) {
  const channel = new MessageChannel();
  let timeout;
  try {
    return await new Promise(resolve => {
      timeout = window.setTimeout(() => resolve(false), 5000);
      channel.port1.onmessage = event => resolve(event.data?.ready === true);
      worker.postMessage({ type: "GSAT_CHECK_OFFLINE" }, [channel.port2]);
    });
  } finally {
    window.clearTimeout(timeout);
    channel.port1.close();
  }
}

async function prepareOffline() {
  const status = document.querySelector("#offline-status");
  status.hidden = false;
  const unavailable = "目前網址無法啟用離線功能。請使用 HTTPS 或 localhost。";
  if (!window.isSecureContext) {
    status.textContent = unavailable;
    return;
  }

  status.textContent = "正在準備離線使用…";
  try {
    const serviceWorker = navigator.serviceWorker;
    if (!serviceWorker) {
      status.textContent = unavailable;
      return;
    }
    const scope = new URL("./", location.href).href;
    const existing = await serviceWorker.getRegistration(scope);
    const registration = existing?.scope === scope && existing.active
      ? existing
      : await serviceWorker.register("./sw.js", { updateViaCache: "none" });
    const worker = registration.active ?? registration.installing ?? registration.waiting;
    await waitForOfflineWorker(worker);
    if (!await hasOfflineCache(worker)) throw new Error("離線資源不完整。");
    status.textContent = "可離線使用";
    status.classList.add("is-ready");
  } catch {
    status.textContent = "離線快取未就緒，仍可連網使用。";
  }
}

async function openPhotoImport() {
  if (!activeBank || home.hidden || round) return;
  const trigger=document.querySelector("#open-photo-import");
  trigger.disabled=true;
  try {
    const {mountPhotoImport}=await import("./photo-import-ui.js");
    const initial = await learning().bankSnapshot(activeBank);
    requireRevision(initial.token[1]);
    if (home.hidden || round) return;
    applyBank(initial.bank);
    photoSession??=mountPhotoImport({
      readBank:()=>activeBank,
      async readLatest() {
        const latest = await learning().bankSnapshot(activeBank);
        requireRevision(latest.token[1]);
        return latest;
      },
      commit:preview=>learning().writeBank(preview.token[1], null,
        storage=>storage.commitBatch(JSON.parse(preview.expected),preview.expected,preview.bank),
        {token:preview.token}),
      close(){
        photoSession.reset();
        window.removeEventListener("beforeunload",warnOnUnload);
        showScreen(home);trigger.focus();
      },
      done(bank,id,summary){
        applyBank(bank);
        showBankStatus("拍照匯入完成，新增 "+summary.added+" 筆，更新 "+summary.updated+" 筆。");
        const target=document.querySelector("#photo-target");
        if(!Array.from(target.options).some(option=>option.value===id)) target.add(new Option(unitNames.get(id),id));
        target.value=id;
        document.querySelector("#photo-new-unit").hidden=true;
      },
    });
    showScreen(photoScreen);
    window.addEventListener("beforeunload",warnOnUnload);
    photoSession.open();
    window.scrollTo(0,0);
    document.querySelector("#photo-title").focus();
  } catch(error) {
    if (!photoScreen.hidden) {
      window.removeEventListener("beforeunload",warnOnUnload);showScreen(home);
    }
    showBankStatus(error.message,true);
  } finally {trigger.disabled=false;}
}

async function checkAppUpdate() {
  if (round||!photoScreen.hidden||editor) return;
  const button=document.querySelector("#check-update"), status=document.querySelector("#update-status");
  button.disabled=true;
  status.textContent="正在檢查更新…";
  try {
    const registration=await navigator.serviceWorker?.getRegistration();
    if (!registration) throw new Error("目前無法檢查更新，請使用 HTTPS 或 localhost。");
    await registration.update();
    status.textContent=registration.waiting||registration.installing?
      "新版正在準備。完成目前操作後，關閉此 App 的所有視窗再開啟。":"目前沒有待套用的更新。";
  } catch(error) {status.textContent=error.message;}
  finally {button.disabled=false;}
}
document.querySelector("#open-photo-import").addEventListener("click",()=>void openPhotoImport());
document.querySelector("#check-update").addEventListener("click",()=>void checkAppUpdate());
document.querySelector("#back-button").addEventListener("click", showHome);
document.querySelector("#add-unit").addEventListener("click", () => openUnitEditor());
document.querySelector("#edit-unit").addEventListener("click", () => openUnitEditor(selectedUnitId));
document.querySelector("#manage-words").addEventListener("click", showWordManager);
document.querySelector("#back-from-words").addEventListener("click", showUnitDetail);
document.querySelector("#add-word").addEventListener("click", () => openWordEditor());
wordSearch.addEventListener("input", renderManagedWords);
for (const button of document.querySelectorAll("[data-cancel-editor]")) {
  button.addEventListener("click", cancelEditor);
}
for (const form of [unitForm, wordForm]) {
  form.addEventListener("input", event => {
    if (form === wordForm) {
      if (["part","meanings","linkedPart","linkedMeaning"].includes(event.target.name)) updateQuizChoices();
      clearDuplicate();
    }
    if (formSnapshot(form) === editor.initial) window.removeEventListener("beforeunload", warnOnUnload);
    else window.addEventListener("beforeunload", warnOnUnload);
  });
}
unitForm.addEventListener("submit", saveUnit);
wordForm.addEventListener("submit", event => {
  event.preventDefault();
  saveWord();
});
document.querySelector("#confirm-word-merge").addEventListener("click", () => {
  if (duplicateDraft) saveWord(duplicateDraft);
});
document.querySelector("#cancel-word-merge").addEventListener("click", () => {
  clearDuplicate();
  wordForm.querySelector('[type="submit"]').focus();
});
chooseBank.addEventListener("click", () => bankFile.click());
bankFile.addEventListener("change", previewBankImport);
document.querySelector("#confirm-bank").addEventListener("click", confirmBankImport);
document.querySelector("#cancel-bank").addEventListener("click", () => {
  dismissBankPreview();
  showBankStatus("");
  chooseBank.focus();
});
document.querySelector("#export-bank").addEventListener("click", exportBank);
unitsTab.addEventListener("click", showHome);
reviewTab.addEventListener("click", showReview);
reviewUnit.addEventListener("change", renderReview);
reviewStatus.addEventListener("change", renderReview);
reviewStart.addEventListener("click", startReviewQuiz);
startQuizButton.addEventListener("click", () => startQuiz());
document.querySelector("#start-advanced-quiz").addEventListener("click", () => startQuiz(true));
document.querySelector("#retry-quiz").addEventListener("click", () => {
  if (lastResultWasReview) startReviewQuiz();
  else if (lastMix) startMix(lastMix);
  else startQuiz(lastResultWasAdvanced);
});
resultBack.addEventListener("click", () => {
  if (lastResultWasReview) showReview();
  else showHome();
});
document.querySelector("#leave-quiz").addEventListener("click", () => {
  if (round?.isReview) showReview();
  else if (round?.mixed) showHome();
  else if (confirmLeaveRound()) showUnitDetail();
});
nextButton.addEventListener("click", () => {
  if (round?.answer === "wrong") advanceQuestion();
});
window.addEventListener("pagehide", () => {
  if (!round) return;
  const { isReview, mixed } = round;
  discardRound();
  if (mixed && !isReview) showScreen(home);
  else if (isReview) {
    showScreen(reviewScreen);
    renderReview();
  } else {
    showUnitDetail();
  }
});
document.querySelector(".app-version").textContent = "v" + APP_VERSION;
start().then(setupSync);
prepareOffline();
showOfficialBank();

const syncStatus=document.querySelector("#sync-status");
const clientField=document.querySelector("#google-id");
const clientKey="gsat:sheets-client";
const aliasKey="gsat:sheets-aliases";
let nextPull=0;
const syncButton=document.querySelector("#sync-now");
const disconnect=document.querySelector("#disconnect");
const connect=document.querySelector("#connect");
const deviceChannel=typeof BroadcastChannel==="function"?new BroadcastChannel("gsat-device-sync"):null;
function setDevice(value) {
  token=value;
  syncButton.textContent=value?"立即同步":"連結並自動同步";
  disconnect.hidden=!value;
  connect.hidden=!!value;
  if (value) document.querySelector("#auto-state").textContent="已啟用自動同步 · 開啟、回到前景或恢復連線時更新。";
  else document.querySelector("#auto-state").textContent="連結後會記住此裝置並上傳待傳作答。僅限私人裝置使用。";
}
async function forgetDevice(old) {
  if (!old || old!==token) return;
  connection++;
  setDevice(null);
  await navigator.locks.request("gsat:enroll",async()=>{if (await deviceStore()===old) await deviceStore(null);});
  localStorage.removeItem(clientKey);
  deviceChannel?.postMessage("changed");
}
let token, aliases=new Map(), syncing=false, sending=false, connection=0;
async function showQueue() {
  const label=document.querySelector("#queue-status");
  try {label.textContent="待上傳作答 "+await pendingCount()+" 筆";}
  catch {label.textContent="無法讀取逐題紀錄，請確認瀏覽器儲存空間。";}
}
async function flushEvents() {
  if (!token || !navigator.onLine || sending || disconnect.disabled) return;
  const status=document.querySelector("#upload-status");
  status.hidden=true;
  const key=token;
  sending=true;
  try {
    while (token===key && !disconnect.disabled) {
      const batch=await pendingEvents();
      if (!batch.length || token!==key) break;
      await syncService(token,"append",batch.map(e=>e.row));
      await learning().writeStudy(revision,()=>markSent(batch));
    }
  } catch (e) {
    if (e.revoked) await forgetDevice(key);
    status.hidden=false;
    status.textContent="作答紀錄待重送。"+e.message;
  } finally {sending=false;showQueue();}
}

async function synchronize(snapshot=false,login=false) {
  if (syncing || !activeBank) return;
  const generation=connection;
  let current=token;
  syncing=true;
  try {
    syncStatus.textContent="正在核對題庫…";
    if (!snapshot && !localStorage.getItem("gsat:sheet")) throw Error("請用私人連結或試算表 ID 連結題庫，也可以載入 GSAT-984.json。");
    if (!snapshot && (!token || login)) {
      const id=clientField.value.trim();
      syncStatus.textContent="等待 Google 授權…";
      const access=await authorize(id);
      if (generation!==connection) return;
      const key=await navigator.locks.request("gsat:enroll",async()=>{
        const existing=await deviceStore();
        if (existing) return existing;
        const issued=await registerDevice(access);
        try {await deviceStore(issued);}
        catch(error) {
          await syncService(issued,"disconnect").catch(()=>{});
          throw error;
        }
        return issued;
      });
      if (generation!==connection) return;
      setDevice(key);
      current=key;
      deviceChannel?.postMessage("changed");
      localStorage.setItem(clientKey,id);
      syncStatus.textContent="已登入，正在讀取 Google 題庫…";
    }
    if (snapshot) await verifySource(snapshot.sheet);
    const data=snapshot?snapshot.data:await syncService(token,"read");
    if (generation!==connection) return;
    if (round || home.hidden || editor || pendingBank || !document.querySelector("#storage-recovery").hidden) {
      nextPull=0;
      syncStatus.textContent="回到首頁後更新題庫，作答會繼續同步。";
      return;
    }
    const baselineKey="gsat:sheets-imported";
    const baseline=new Map(JSON.parse(localStorage.getItem(baselineKey)||"[]"));
    const result=prepareSheets(activeBank,data,baseline);
    const expected=JSON.stringify(activeBank);
    if (JSON.stringify(result.bank)!==expected) {
      const saved=await writeBank((storage,bank)=>storage.commitBatch(bank,expected,result.bank),{});
      applyBank(saved);
    }
    if (snapshot) {localStorage.setItem("gsat:sheet",snapshot.sheet);document.querySelector("#pair-panel").hidden=true;}
    aliases=result.aliases;
    localStorage.setItem(aliasKey,JSON.stringify([...aliases]));
    localStorage.setItem(baselineKey,JSON.stringify([...result.imported]));
    if (!snapshot) nextPull=Date.now()+300000;
    syncStatus.textContent=(snapshot?"私人快照":"Google 題庫")+"已核對 "+aliases.size+" 筆。";
  } catch(e) {
    syncStatus.textContent=e.message;
    if (e.revoked) await forgetDevice(current);
  } finally {
    syncing=false;
    if (!snapshot) await flushEvents();
  }
}
async function setupSync() {
  const panel=document.querySelector("#pair-panel");
  const input=document.querySelector("#pair-source");
  const save=document.querySelector("#pair-save");
  const linked=new URLSearchParams(location.hash.slice(1)).get("sheet");
  if (linked) {
    history.replaceState(null,"",location.pathname+location.search);
    try {
      await verifySource(linked);
      localStorage.setItem("gsat:sheet",linked);
      syncStatus.textContent="已連結私人試算表，請按同步並選擇 Google 帳號。";
    } catch {
      syncStatus.textContent="無法連結私人試算表，請確認連結或載入 GSAT-984.json。";
    }
  }
  panel.hidden=!!localStorage.getItem("gsat:sheet");
  save.onclick=async()=>{
    save.disabled=true;
    try {
      const text=input.value.trim();
      let id=text;
      if (text.startsWith("https://")) {
        const url=new URL(text);
        id=new URLSearchParams(url.hash.slice(1)).get("sheet") || url.pathname.split("/d/")[1]?.split("/")[0];
      }
      if (!id) throw Error();
      await verifySource(id);
      localStorage.setItem("gsat:sheet",id);
      input.value="";
      panel.hidden=true;
      syncStatus.textContent="已連結私人試算表，請按下方同步。";
      prepareIdentity().catch(()=>{});
    } catch {
      syncStatus.textContent="無法連結，請確認試算表 ID 或私人連結，並允許儲存網站資料。";
    } finally {save.disabled=false;}
  };
  if (!activeBank) return;
  try {
    aliases=new Map(JSON.parse(localStorage.getItem(aliasKey)||"[]"));
    clientField.value=localStorage.getItem(clientKey)||clientField.defaultValue;
  } catch {}
  try {setDevice(await deviceStore());}
  catch {syncStatus.textContent="無法讀取裝置授權，請檢查網站儲存空間。";}
  const picker=document.querySelector("#snapshot-file");
  document.querySelector("#snapshot").onclick=()=>picker.click();
  picker.onchange=async()=>{
    const file=picker.files[0];
    picker.value="";
    if (!file) return;
    try {
      if (file.size>5000000) throw Error();
      const snapshot=JSON.parse(await file.text());
      if (!snapshot?.sheet || !Array.isArray(snapshot.data)) throw Error();
      await synchronize(snapshot);
    } catch {syncStatus.textContent="請選取 GSAT-984.json 私人題庫檔。";}
  };
  document.querySelector("#sync-now").onclick=()=>synchronize();
  document.querySelector("#connect").onclick=()=>synchronize(false,true);
  disconnect.onclick=async()=>{
    const old=token;
    if (!old) return;
    disconnect.disabled=true;
    try {
      await syncService(old,"disconnect");
      await forgetDevice(old);
      syncStatus.textContent="已撤銷此裝置，待傳作答保留在本機。";
    } catch(error) {
      if (error.revoked) await forgetDevice(old);
      syncStatus.textContent=error.revoked?error.message:"撤銷未確認，請連網後再試。";
    } finally {disconnect.disabled=false;}
  };
  document.querySelector("#export-events").onclick=async()=>{
    try {
      const rows=await historyRows();
      downloadJSONBlob(new Blob([JSON.stringify({headers,rows})],{type:"application/json"}),"GSAT-attempts.json");
    } catch(e) { syncStatus.textContent=e.message; }
  };
  showQueue();
  const resume=(force=false)=>{
    if (!navigator.onLine || !token || document.hidden) return;
    if (force && !syncing) nextPull=0;
    if (!home.hidden && !editor && !pendingBank && !syncing && Date.now()>=nextPull) {
      nextPull=Date.now()+60000;
      synchronize();
    }
    flushEvents();
  };
  if (deviceChannel) deviceChannel.onmessage=async()=>{
    const saved=await deviceStore();
    if (saved===token) return;
    connection++;
    setDevice(saved);
    if (!saved) syncStatus.textContent="已停止自動同步。";
    else resume(true);
  };
  window.setInterval(()=>resume(),60000);
  window.addEventListener("online",()=>resume(true));
  window.addEventListener("pageshow",e=>{if(e.persisted)resume(true);});
  document.addEventListener("visibilitychange",()=>{if(!document.hidden)resume(true);});
  new MutationObserver(()=>{if(!home.hidden)resume();}).observe(home,{attributes:true,attributeFilter:["hidden"]});
  if (token) resume(true);
  else if (localStorage.getItem(clientKey)) {
    syncStatus.textContent="請再登入一次，啟用這台裝置的長期自動同步。";
    if (navigator.onLine) prepareIdentity().catch(()=>{});
  }
}
