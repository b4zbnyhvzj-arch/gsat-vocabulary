import {masteryRatio, schoolDay, DAY} from "./mastery.js";
import {openStudy, closeStudy} from "./study.js";
import {attachMainTabSwipe} from "./tab-swipe.js";
import {production, defaultSheet} from "./environment.js";
import {deviceStore, registerDevice, syncService} from "./device-sync.js";
import {play, replaySpeech, startSpeech, finishSpeech, stopSpeech, endPromptRetries, speechLog} from "./pronunciation.js";
import {studyCard, completeStudyColumns, keepUnreadStudy, readSheets, readSenseExamples, parseStoredSenseExamples, verifySource, headers, prepareSheets, authorize, prepareIdentity, senseSource, writeSyncStorageAtomically} from "./sheets.js";
import {questionSource, quizInProgress, quizPlan, resumeQuiz, missedQuestion, scoreId, tally, BANK_CHANGED, reviewEngine, senseReviewEngine, senseView, selectReview, filterReview, recommendReview, masteredOnCard, raiseReport, raiseSummary, REVIEW} from "./review.js";
import {selectSenses, recommendSenses} from "./sense-review.js";
import {migrateSenses, rollbackSenseMigration, restoreSenseBackup} from "./sense-migration.js";
import {quizSenseExamples, resolveEvent, senseExamplesFor, normalizeGloss} from "./sense-model.js";
import {contrast} from "./confusion.js";
import {randomId as newRoundId, UNSURE, UNSURE_TEXT} from "./learning-record.js";
import {pendingCount, heldCount, heldEvents, pending as pendingEvents, markSent, historyRows, closeAppeal} from "./attempts.js";
import {createMeaningQuiz, meaningForSense, otherMeanings, shownPos as meaningPos} from "./meaning-quiz.js";
import {isBaseOnlyVerb} from "./verb-lexicon.js";
import {ADVANCED_QUESTION_TYPE, createAdvancedQuiz, createMixedQuiz, createQuiz, createSpellingQuiz, drawQuestions, optionNote} from "./quiz.js";
import {createSenseFactory} from "./adaptive-quiz.js";
import {planOfficialImport} from "./official-bank.js";
import {STORAGE_KEY} from "./storage.js";
import {APP_VERSION, RESTORE_JOURNAL, RESTORE_REVISION, createLearningData, makeLearningBackup, parseLearningBackup} from "./learning-data.js";
import {
  BANK_SCHEMA_VERSION, BANK_STORAGE_KEY, DuplicateWordError, createBankStorage, mergeBanks, parseBank, validateBank, quizReadyWords,
} from "./bank.js";

const SVG_NS = "http://www.w3.org/2000/svg";
function makeIcon(paths, className = "") {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  if (className) svg.setAttribute("class", className);
  for (const d of paths) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}
const chevronIcon = () => makeIcon(["M9 18l6-6-6-6"], "row-chevron");
const checkIcon = className => makeIcon(["M20 6L9 17l-5-5"], className);
const crossIcon = className => makeIcon(["M18 6L6 18", "M6 6l12 12"], className);

// Screens
const home = document.querySelector("#home");
const detail = document.querySelector("#unit-detail");
const unitEditor = document.querySelector("#unit-editor");
const wordManager = document.querySelector("#word-manager");
const wordEditor = document.querySelector("#word-editor");
const studyScreen = document.querySelector("#study-screen");
const quizScreen = document.querySelector("#quiz-screen");
const resultScreen = document.querySelector("#result-screen");
const reviewScreen = document.querySelector("#review-screen");
const settingsScreen = document.querySelector("#settings-screen");
const settingsUnitsScreen = document.querySelector("#settings-units-screen");

// Controls & elements
const detailTitle = document.querySelector("#detail-title");
const detailCount = document.querySelector("#detail-count");
const detailProgress = document.querySelector("#detail-progress");
const detailWordBadge = document.querySelector("#detail-word-badge");
const loadStatus = document.querySelector("#load-status");
const storageWarning = document.querySelector("#storage-warning");

const numberFormat = new Intl.NumberFormat("zh-TW");
const accuracyFormat = new Intl.NumberFormat("zh-TW", { style: "percent", maximumFractionDigits: 2 });
const dateFormat = new Intl.DateTimeFormat("zh-TW", { year: "numeric", month: "2-digit", day: "2-digit" });

const reviewContent = document.querySelector("#review-content");
const reviewList = document.querySelector("#review-list");
const reviewEmpty = document.querySelector("#review-empty");
const reviewStart = document.querySelector("#start-review-quiz");
const reviewQuizCount = document.querySelector("#review-quiz-count");
const reviewQuizNote = document.querySelector("#review-quiz-note");
const reviewQuizError = document.querySelector("#review-quiz-error");
const resultBack = document.querySelector("#result-back");

const unitsTab = document.querySelector("#units-tab");
const reviewTab = document.querySelector("#review-tab");
const settingsTab = document.querySelector("#settings-tab");

const bankFile = document.querySelector("#bank-file");
const bankPreview = document.querySelector("#bank-preview");
const bankPreviewSummary = document.querySelector("#bank-preview-summary");
const bankStatus = document.querySelector("#bank-status");
const chooseBank = document.querySelector("#choose-bank");
const quizError = document.querySelector("#quiz-error");
const startQuizButton = document.querySelector("#start-quiz");

const unitForm = document.querySelector("#unit-form");
const wordSearch = document.querySelector("#word-search");
const wordForm = document.querySelector("#word-form");
const wordAdvanced = document.querySelector("#word-advanced");
const wordDuplicate = document.querySelector("#word-duplicate");

const formParts = ["n.", "v.", "vt.", "vi.", "a.", "adj.", "adv.", "pron.", "prep.", "conj.",
  "interj.", "art.", "det.", "aux.", "phr.", "未標示"];
const verbParts = new Set(["v.", "vt.", "vi."]);

const questionMeaning = document.querySelector("#question-meaning");
const progressBar = document.querySelector("#quiz-progress-bar");
const optionList = document.querySelector("#quiz-options");
const nextButton = document.querySelector("#next-question");
const replayButton = document.querySelector("#replay-question");
const quizSaid = document.querySelector("#quiz-said");
const unsureButton = document.querySelector("#unsure-answer");
const letters = ["A", "B", "C", "D"];

const mixToggle = document.querySelector("#mix-toggle");
const mixPanel = document.querySelector("#mix-panel");
const mixStart = document.querySelector("#mix-start");
const mixError = document.querySelector("#mix-error");
const mixLimitRow = document.querySelector("#mix-limit-row");
const mixLimit = document.querySelector("#mix-limit");
const mixLimitCustom = document.querySelector("#mix-limit-custom");
const unitLimit = document.querySelector("#unit-limit");
const unitCustom = document.querySelector("#unit-limit-custom");
unitLimit.addEventListener("change", () => {
  unitCustom.hidden = unitLimit.value !== "custom";
  if (!unitCustom.hidden) unitCustom.focus();
});
const MIX_LIMIT_PRESETS = [10, 20, 30, 50, 100];

// State
const unitNames = new Map();
const wordsById = new Map();
const unitQuizErrors = new Map();
const writeWarnings = new Map();
const selectedUnits = new Set();
const selectedReviewUnits = new Set(); // what a review may ask
const listUnits = new Set(); // what the word list shows

let activeBank = null;
let studyCache = { mistakes: [], quizResults: [] };
let pendingBank = null;
let bankReadSequence = 0;
let bankSubmission;
let reviewRead = 0;
let reviewLoaded = false;
// Last full set of review data, from home or the review tab. It only fills the
// screen right away. Nothing may act on it until renderReview has checked it.
let reviewBundle = null;
let reviewVisit = 0; // grows on leaving the review tab, so a waiting tap cannot fire on a later visit
let reviewEpoch = 0; // grows whenever this tab changes learning data
let senseSyncDue = false; // answers saved without a sense, not yet matched to one
let reviewVerified = null; // change token of the data on screen, null while unchecked
let learningData;
let revision;
let selectedUnitId = null;
let editor = null;
let editorReturn = "home"; // "home" | "detail" | "settings" | "settings-units"
let wordManagerReturn = "detail"; // "detail" | "settings-units"
let duplicateDraft = null;
let round = null;
let lastResultWasReview = false;
let lastResultFromHome = false;
let lastResultWasAdvanced = false;
let lastMix = null;
let lastMixLimit = null;
let selectingUnits = false;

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

function formatWordCount(count) {
  return `${numberFormat.format(count)} 單字`;
}
function unitWordCounts(total, ready) {
  return `收錄 ${numberFormat.format(total)} · 可出題 ${numberFormat.format(ready)}`;
}
function selectedUnitWords() {
  return activeBank.words.filter(word => word.unitId === selectedUnitId);
}

// The list ends above the fixed dock, whose height follows its text, the font size and the safe area.
if (window.ResizeObserver) new ResizeObserver(() => {
  document.body.style.setProperty("--mix-dock-height", mixPanel.offsetHeight + "px");
}).observe(mixPanel, {box: "border-box"});

function setSelectionMode(enabled) {
  selectingUnits = enabled;
  document.body.classList.toggle("is-selecting", enabled);
  mixToggle.textContent = enabled ? "完成" : "選取";
  mixToggle.classList.toggle("toolbar-action-strong", enabled);
  if (!enabled) {
    selectedUnits.clear();
    for (const box of home.querySelectorAll(".mix-check")) box.checked = false;
    for (const row of home.querySelectorAll(".home-unit-item")) row.classList.remove("is-checked");
    mixLimit.value = "all";
    mixLimitCustom.value = "";
    mixLimitCustom.hidden = true;
  }
  mixPanel.hidden = !enabled;
  updateMix();
}

// Centralized immediate press feedback (touch & pointer) without blocking clicks
const PRESS_SELECTOR = "button:not(:disabled), .segmented label, .review-disclosure-summary, .review-sense-info";
let pressedEl = null;
let pressOrigin = null;

function clearPressed() {
  if (pressedEl) pressedEl.classList.remove("is-pressed");
  pressedEl = null;
  pressOrigin = null;
}

document.addEventListener("pointerdown", event => {
  if (event.button > 0) return;
  const target = event.target?.closest?.(PRESS_SELECTOR);
  clearPressed();
  if (!target) return;
  pressedEl = target;
  pressOrigin = { x: event.clientX, y: event.clientY };
  pressedEl.classList.add("is-pressed");
}, { passive: true });

document.addEventListener("pointermove", event => {
  if (!pressedEl || !pressOrigin) return;
  if (Math.hypot(event.clientX - pressOrigin.x, event.clientY - pressOrigin.y) > 10) clearPressed();
}, { passive: true });

for (const evt of ["pointerup", "pointercancel", "scroll"]) {
  window.addEventListener(evt, clearPressed, { passive: true });
}
window.addEventListener("blur", clearPressed);

const SCREEN_DEPTH = new Map([
  [home, 0], [reviewScreen, 0], [settingsScreen, 0],
  [detail, 1], [settingsUnitsScreen, 1],
  [studyScreen, 2], [quizScreen, 2], [wordManager, 2], [unitEditor, 2],
  [wordEditor, 3], [resultScreen, 3],
]);
const NAV_CLASSES = ["nav-enter-forward", "nav-enter-back", "nav-enter-tab"];
let currentScreen = null;
let pendingTabNavClass = null;
let mainTabSwipe = null;
const tabScrollY = new Map();

function syncTabBarActive(screen) {
  const onReviewTab = screen === reviewScreen ||
    (screen === quizScreen && round?.isReview) ||
    (screen === resultScreen && lastResultWasReview);
  const onSettingsTab = screen === settingsScreen || screen === settingsUnitsScreen ||
    (screen === wordManager && wordManagerReturn === "settings-units");
  const active = onReviewTab ? reviewTab : onSettingsTab ? settingsTab : unitsTab;
  for (const tab of [unitsTab, reviewTab, settingsTab]) {
    tab.classList.toggle("tab-active", tab === active);
    if (tab === active) tab.setAttribute("aria-current", "page");
    else tab.removeAttribute("aria-current");
  }
}

function showScreen(screen) {
  mainTabSwipe?.cancel?.();
  showArrivedHome();
  const screens = [
    home, detail, unitEditor, wordManager, wordEditor,
    studyScreen, quizScreen, resultScreen, reviewScreen, settingsScreen, settingsUnitsScreen,
  ];
  clearPressed();
  closeSheet(document.querySelector("#level-guide-sheet"));
  if (screen !== studyScreen) closeStudy();
  if (screen !== reviewScreen) {
    reviewVisit++;
    closeReviewSheets();
  }

  const previous = currentScreen;
  if (previous && (previous === home || previous === reviewScreen || previous === settingsScreen) && previous !== screen) {
    tabScrollY.set(previous, window.scrollY || 0);
  }
  for (const view of screens) {
    view.hidden = view !== screen;
    view.classList.remove(...NAV_CLASSES);
  }
  currentScreen = screen;
  if (previous === home && screen !== home && homeCardKept) {
    homeCardKept = false;
    homeReviewCard.style.minHeight = "";
    renderHomeReviewCard();
  }

  const overrideNav = pendingTabNavClass;
  pendingTabNavClass = null;
  if (previous && previous !== screen && overrideNav !== "none") {
    const prevDepth = SCREEN_DEPTH.get(previous) ?? 0;
    const nextDepth = SCREEN_DEPTH.get(screen) ?? 0;
    const navClass = overrideNav
      ?? (nextDepth > prevDepth ? "nav-enter-forward"
      : nextDepth < prevDepth ? "nav-enter-back"
      : "nav-enter-tab");
    screen.classList.add(navClass);
    screen.addEventListener("animationend", () => screen.classList.remove(navClass), { once: true });
  }

  if (screen === home || screen === detail) void renderQuizResume();

  const isFocus = screen === quizScreen || screen === studyScreen || screen === unitEditor || screen === wordEditor;
  document.body.classList.toggle("is-focus-mode", isFocus);
  if (screen !== home && selectingUnits) setSelectionMode(false);

  syncTabBarActive(screen);
}

// Centralized left-to-right swipe-back gesture for sub-pages (iOS-style)
const SWIPE_BACK_IGNORE = "input, textarea, select, .segmented, .ios-switch";
const SWIPE_BACK_HANDLERS = new Map([
  [detail, () => showHome()],
  [settingsUnitsScreen, () => showSettings()],
  [wordManager, () => (wordManagerReturn === "settings-units" ? showSettingsUnits() : showUnitDetail())],
  [unitEditor, () => cancelEditor()],
  [wordEditor, () => cancelEditor()],
  [resultScreen, () => (lastResultWasReview && !lastResultFromHome ? showReview() : showHome())],
]);
let swipeBack = null;

document.addEventListener("touchstart", event => {
  if (!SWIPE_BACK_HANDLERS.has(currentScreen) || currentScreen.hidden || event.touches.length !== 1) {
    swipeBack = null;
    return;
  }
  if (document.querySelector("dialog[open]") || event.target?.closest?.(SWIPE_BACK_IGNORE)) {
    swipeBack = null;
    return;
  }
  const touch = event.touches[0];
  swipeBack = { x: touch.clientX, y: touch.clientY, time: Date.now(), screen: currentScreen };
}, { passive: true });

document.addEventListener("touchmove", event => {
  if (!swipeBack || event.touches.length !== 1) {
    swipeBack = null;
    return;
  }
  const touch = event.touches[0];
  const dx = touch.clientX - swipeBack.x;
  const dy = touch.clientY - swipeBack.y;
  if (Math.abs(dy) > 24 && Math.abs(dy) > Math.abs(dx)) swipeBack = null;
}, { passive: true });

document.addEventListener("touchend", event => {
  if (!swipeBack || event.changedTouches.length !== 1) {
    swipeBack = null;
    return;
  }
  const { x, y, time, screen } = swipeBack;
  swipeBack = null;
  if (screen !== currentScreen || screen.hidden) return;
  const touch = event.changedTouches[0];
  const dx = touch.clientX - x;
  const dy = touch.clientY - y;
  if (Date.now() - time < 700 && dx >= 56 && dx > Math.abs(dy) * 1.4) {
    clearPressed();
    SWIPE_BACK_HANDLERS.get(screen)?.();
  }
}, { passive: true });

document.addEventListener("touchcancel", () => { swipeBack = null; }, { passive: true });

// Horizontal finger-tracking swipe between top-level tabs: 單元 ↔ 錯題本 ↔ 設定 (rubber-band at ends)
function prepareMainTabForSwipe(screen) {
  if (screen === settingsScreen) {
    if (activeBank) {
      document.querySelector("#settings-bank-count").textContent =
        `${numberFormat.format(activeBank.units.length)} 單元 · ${formatWordCount(activeBank.words.length)}`;
    }
    renderQuizTimings();
    renderSpeechLog();
  } else if (screen === reviewScreen) {
    if (reviewBundle?.bank === activeBank && (!reviewLoaded || !reviewReport || reviewBundle !== reviewReport?.bundle)) {
      keepReviewPlace(() => showReviewBundle(reviewBundle));
    } else if (!reviewReport) {
      syncReviewModeUI();
      if (reviewLoaded || studyCache.mistakes.length) reviewContent.hidden = false;
    }
  }
}

mainTabSwipe = attachMainTabSwipe({
  tabs: [
    { screen: home, show: opts => showHome(opts), isDisabled: () => unitsTab.disabled },
    { screen: reviewScreen, show: opts => showReview(opts), isDisabled: () => reviewTab.disabled },
    { screen: settingsScreen, show: opts => showSettings(opts), isDisabled: () => settingsTab.disabled },
  ],
  getCurrentScreen: () => currentScreen,
  getSavedScrollY: screen => tabScrollY.get(screen) ?? 0,
  canSwipe: () => document.querySelector("#storage-recovery")?.hidden !== false && !round,
  onPrepare: tab => prepareMainTabForSwipe(tab.screen),
  onPreviewTab: tab => { if (tab?.screen) syncTabBarActive(tab.screen); },
  onSwitch: (tab, direction, { interactive = false } = {}) => {
    clearPressed();
    pendingTabNavClass = interactive ? "none" : (direction > 0 ? "nav-enter-forward" : "nav-enter-back");
    tab.show({ preserveScroll: interactive });
    pendingTabNavClass = null;
  },
});

// Learning progress summary from existing quizResults & mistakes (read-only)
function computeUnitStats(history) {
  const best = new Map();
  const pendingMistakes = new Map();
  let totalPending = 0;
  for (const row of history.quizResults ?? []) {
    const prev = best.get(row.unitId);
    const passed = row.correctCount * 100 >= row.totalQuestions * 96;
    if (!prev || row.accuracy > prev.accuracy || (passed && !prev.passed)) {
      best.set(row.unitId, {
        accuracy: prev ? Math.max(prev.accuracy, row.accuracy) : row.accuracy,
        passed: Boolean(prev?.passed || passed),
      });
    }
  }
  for (const row of history.mistakes ?? []) {
    if (!row.familiar) {
      totalPending++;
      pendingMistakes.set(row.unitId, (pendingMistakes.get(row.unitId) ?? 0) + 1);
    }
  }
  return { best, pendingMistakes, totalPending };
}

const homeReviewCard = document.querySelector("#home-review-card");
const homeReviewLabel = document.querySelector("#home-review-label");
const homeReviewTitle = document.querySelector("#home-review-title");
const homeReviewMeta = document.querySelector("#home-review-meta");
const homeReviewAction = document.querySelector("#home-review-action");
const homeReviewAbandon = document.querySelector("#home-review-abandon");
const homeReviewError = document.querySelector("#home-review-error");

const BANK_CHANGED_REVIEW = "題庫已更新，剩下的題目都不能接續。請先結束這次複習，已作答紀錄會保留";
let reminderState = {ready: false};
let reminderDirty = true;
let reminderRollover;
let reminderInFlight = null;
let reminderSeq = 0;
let lastResultMistakeWordIds = [];
let lastResultTargets = []; // each different meaning missed

function estimateReviewMinutes(wordCount) {
  if (!wordCount) return 0;
  // Conservative estimate: ~15 seconds per vocabulary review item.
  return Math.max(1, Math.ceil((wordCount * 15) / 60));
}

function renderMasteryBar(barEl, stats) {
  if (!barEl) return;
  if (!stats || stats.empty || !stats.total) {
    barEl.hidden = true;
    return;
  }
  barEl.hidden = false;
  const masteredPct = (stats.mastered / stats.total) * 100;
  const consolidatingPct = (stats.consolidating / stats.total) * 100;
  const masteredSeg = barEl.querySelector(".is-mastered");
  const consolidatingSeg = barEl.querySelector(".is-consolidating");
  if (masteredSeg) masteredSeg.style.width = `${masteredPct.toFixed(2)}%`;
  if (consolidatingSeg) consolidatingSeg.style.width = `${consolidatingPct.toFixed(2)}%`;
}

// The first screen waits this long for the review card, so that the list appears in place.
const HOME_WAIT = 300;
let homeCardKept = false; // the card's place is taken until home is left

function showArrivedHome() {
  if (!home.classList.contains("is-arriving")) return;
  // Still reading: only someone with mistakes can get a card, so only they get its place.
  if (!home.hidden && homeReviewCard.hidden && !reminderState.ready && activeBank?.units.length && studyCache.mistakes.length) {
    homeCardKept = true;
    homeReviewCard.hidden = homeReviewMeta.hidden = homeReviewAction.hidden = false;
    document.querySelector("#home-mastery-bar").hidden = false;
    homeReviewCard.className = "home-review-card is-ready is-waiting";
    homeReviewLabel.textContent = "今日建議複習";
    homeReviewMeta.textContent = "掌握度";
    // As tall as the usual suggestion.
    homeReviewTitle.textContent = "建議練習 10 字 · 10 詞義（20 題）· 約 5 分鐘";
    homeReviewCard.style.minHeight = `${homeReviewCard.getBoundingClientRect().height}px`;
    homeReviewTitle.textContent = "正在整理錯題…";
  }
  loadStatus.hidden = true;
  home.classList.remove("is-arriving");
}

// Another reading may replace the first one, so follow the newest until none is left.
async function showHomeWhenRead() {
  for (let seen; seen !== reminderInFlight || quizResumeReading;) {
    seen = reminderInFlight;
    await Promise.allSettled([seen, quizResumeReading]);
  }
  if (reminderState.ready || !homeReviewCard.hidden) showArrivedHome();
}

function renderHomeReviewCard() {
  if (!homeReviewCard) return;
  if (!reminderState.ready || !activeBank?.units?.length) {
    if (!homeCardKept || !activeBank?.units?.length) homeReviewCard.hidden = true;
    return;
  }
  const {roundCount, wordCount, isSense, activeSession, stats, incompatible, bankChanged, readError} = reminderState;
  homeReviewCard.hidden = !homeCardKept && !activeSession && !incompatible && !roundCount && !readError;
  if (readError && !activeSession) {
    homeReviewCard.className = "home-review-card is-clear";
    homeReviewLabel.textContent = "今日建議複習";
    homeReviewTitle.textContent = "暫時無法讀取詞義學習紀錄";
    homeReviewMeta.hidden = true;
    homeReviewAction.hidden = true;
    if (homeReviewAbandon) homeReviewAbandon.hidden = true;
    homeReviewError.textContent = "讀取詞義資料時發生錯誤，請稍後重試：" + (readError.message ?? readError);
    homeReviewError.hidden = false;
    return;
  }
  homeReviewError.hidden = true;
  const mode = REVIEW_MODES[activeSession?.mode]?.label ?? "錯題智慧複習";
  homeReviewCard.className = "home-review-card " + (activeSession ? "is-active" : roundCount ? "is-ready" : "is-clear");
  homeReviewLabel.textContent = activeSession ? "繼續練習" : "今日建議複習";
  homeReviewTitle.textContent = bankChanged ? BANK_CHANGED_REVIEW : incompatible ? "請先結束舊版混合複習，已作答紀錄會保留" : activeSession
    ? `${mode} · 第 ${activeSession.index + 1} / ${activeSession.questions.length} 題`
    : roundCount
      ? isSense
        ? `建議練習 ${wordCount} 字 · ${roundCount} 詞義（${roundCount * 2} 題）· 約 ${estimateReviewMinutes(roundCount * 2)} 分鐘`
        : `建議練習 ${roundCount} 個單字 · 約 ${estimateReviewMinutes(roundCount * 2)} 分鐘`
    : stats.empty ? "目前沒有錯題" : "目前沒有適合推薦的錯題";
  homeReviewMeta.hidden = stats.empty;
  homeReviewMeta.textContent = stats.empty ? "" :
    `掌握度 ${accuracyFormat.format(stats.masteryRatio)} · 鞏固中 ${stats.consolidating} · 已掌握 ${stats.mastered}`;
  renderMasteryBar(document.querySelector("#home-mastery-bar"), stats);
  homeReviewAction.textContent = activeSession ? "繼續複習" : "開始複習";
  homeReviewAction.dataset.sessionId = activeSession?.id ?? "";
  homeReviewAction.hidden = incompatible || !activeSession && !roundCount;
  homeReviewAction.disabled = openingReview;
  if (homeReviewAbandon) {
    homeReviewAbandon.hidden = !activeSession && !incompatible;
    homeReviewAbandon.disabled = openingReview;
  }
}

let unitMastery = new Map();

function computeUnitMastery(report) {
  const map = new Map();
  for (const item of report?.items ?? []) {
    const unitId = item.word.unitId;
    let stat = map.get(unitId);
    if (!stat) {
      stat = { total: 0, mastered: 0, consolidating: 0, strengthen: 0, unresolvedMistakes: 0, ratio: 0 };
      map.set(unitId, stat);
    }
    stat.total++;
    stat[item.category]++;
    if (item.unresolvedMistake) stat.unresolvedMistakes++;
  }
  for (const stat of map.values()) {
    stat.ratio = masteryRatio(stat);
  }
  return map;
}

function applyUnitMasteryTag(el, stat) {
  if (!el) return;
  if (!stat || !stat.total) {
    el.hidden = true;
    el.textContent = "";
    return;
  }
  el.hidden = false;
  el.className = "status-tag unit-mastery-tag" +
    (stat.mastered === stat.total ? " is-pass" : stat.ratio > 0 ? " is-mastery" : "");
  el.textContent = `掌握 ${accuracyFormat.format(stat.ratio)}`;
  el.title = `共 ${stat.total} 字，鞏固中 ${stat.consolidating} 字（每字計一半），已掌握 ${stat.mastered} 字`;
}

function applyUnitMasteryBadge(el, stat) {
  if (!el) return;
  if (!stat || !stat.total) {
    el.hidden = true;
    el.textContent = "";
    return;
  }
  el.hidden = false;
  el.className = "badge " +
    (stat.mastered === stat.total ? "badge-lv3" : stat.ratio > 0 ? "badge-lv2" : "badge-neutral");
  el.textContent = `掌握 ${accuracyFormat.format(stat.ratio)}`;
  el.title = `共 ${stat.total} 字，鞏固中 ${stat.consolidating} 字（每字計一半），已掌握 ${stat.mastered} 字`;
}

function applyUnitMistakeTag(el, count) {
  if (!el) return;
  const n = count ?? 0;
  el.hidden = n <= 0;
  el.textContent = n > 0 ? `${numberFormat.format(n)} 錯題` : "";
}

function applyUnitMistakeBadge(el, unitId, count) {
  if (!el) return;
  const n = count ?? 0;
  el.hidden = n <= 0;
  if (n <= 0) {
    el.replaceChildren();
    el.removeAttribute("aria-label");
    return;
  }
  el.setAttribute("aria-label", `查看 ${unitNames.get(unitId)} 的 ${n} 題錯題`);
  el.replaceChildren(
    document.createTextNode(`${numberFormat.format(n)} 筆錯題`),
    chevronIcon("badge-chevron"),
  );
}

function updateUnitMasteryUI() {
  for (const el of document.querySelectorAll("#unit-groups .unit-mastery-tag")) {
    applyUnitMasteryTag(el, unitMastery.get(el.dataset.unitMastery));
  }
  for (const el of document.querySelectorAll("#unit-groups .unit-mistake-tag")) {
    const stat = unitMastery.get(el.dataset.unitMistakes);
    if (stat) applyUnitMistakeTag(el, stat.unresolvedMistakes);
  }
  if (!detail.hidden && selectedUnitId) {
    const stat = unitMastery.get(selectedUnitId);
    const badge = document.querySelector("#detail-mastery-badge");
    if (badge) applyUnitMasteryBadge(badge, stat);
    const mistakeBadge = document.querySelector("#detail-mistake-badge");
    if (mistakeBadge && stat) applyUnitMistakeBadge(mistakeBadge, selectedUnitId, stat.unresolvedMistakes);
    detailProgress.hidden = [...detailProgress.children].every(child => child.hidden);
  }
}

function applyReviewReminder(report, saved, senseReport = null) {
  if (!activeBank || !report) return reminderState;
  unitMastery = computeUnitMastery(report);
  const baseRec = recommendReview(report, reverseMode ? "en-zh" : "zh-en");
  let roundCount = baseRec.roundCount;
  let wordCount = baseRec.roundCount;
  let picks = baseRec.picks;
  let isSense = false;
  let readError = null;
  if (senseReport?.readError) {
    // Never fall back to legacy word-level recommendations when sense read fails.
    picks = [];
    roundCount = 0;
    wordCount = 0;
    isSense = true;
    readError = senseReport.readError;
  } else if (senseReport?.enabled) {
    // Strictly isolate sense recommendations from legacy word-level mistakes.
    const sensePicks = recommendSenses(senseReport);
    picks = sensePicks;
    roundCount = sensePicks.length;
    wordCount = new Set(sensePicks.map(p => p.word.id)).size;
    isSense = true;
  }
  reminderState = {
    ready: true, ...baseRec, picks, roundCount, wordCount, isSense, readError, empty: roundCount === 0,
    incompatible: saved?.status === "incompatible",
    bankChanged: Boolean(saved?.bankChanged),
    activeSession: saved?.status === "active" ? saved : null,
    sessionId: saved?.id ?? null,
  };
  reminderDirty = false;
  clearTimeout(reminderRollover);
  const midnight = (schoolDay(report.now) + 1) * DAY - 8 * 3600000;
  reminderRollover = setTimeout(() => {
    invalidateReviewReminder();
    if (!home.hidden) void refreshReviewReminder();
    else if (!reviewScreen.hidden) void renderReview();
  }, Math.max(1, midnight - Date.now()));
  renderHomeReviewCard();
  updateUnitMasteryUI();
  return reminderState;
}

function invalidateReviewReminder() {
  reminderDirty = true;
  reviewEpoch++;
  reviewVerified = null;
  reminderSeq++;
  reminderInFlight = null;
}

function reportSenseReadError(context, error) {
  console.warn(`詞義紀錄讀取失敗（${context}）：`, error);
  const statusEl = document.querySelector("#sense-backup-status");
  if (statusEl) statusEl.textContent = `詞義紀錄讀取異常（${context}）：${error?.message ?? error}`;
}

const resumeLegacyReview = () => engine().resume({bank: activeBank});

async function resolveActiveSession() {
  let active = null;
  try {
    active = await senseEngine().activeSession();
  } catch (error) {
    reportSenseReadError("檢查活躍輪次", error);
  }
  if (active?.version === 2) return senseEngine().resume({kinds: sheetKinds});
  if (active?.version === 1) return resumeLegacyReview();
  const [v2Res, v1Res] = await Promise.allSettled([
    senseEngine().resume({kinds: sheetKinds}),
    resumeLegacyReview(),
  ]);
  if (v2Res.status === "rejected") reportSenseReadError("讀取詞義續答", v2Res.reason);
  if (v1Res.status === "rejected") reportSenseReadError("讀取舊版續答", v1Res.reason);
  const v2 = v2Res.status === "fulfilled" ? v2Res.value : null;
  const v1 = v1Res.status === "fulfilled" ? v1Res.value : null;
  if (v2?.status === "active" || v2?.status === "incompatible") return v2;
  if (v1?.status === "active" || v1?.status === "incompatible") return v1;
  return null;
}

let senseCatalogCache = { catalog: null, catalogByWord: new Map(), states: new Map(), loaded: false };
let senseCatalogSeq = 0;
const unitSpellingCounts = new Map(), unitQuizCounts = new Map();
function invalidateSenseCatalogCache() {
  senseCatalogSeq++;
  senseCatalogCache = { catalog: null, catalogByWord: new Map(), states: new Map(), loaded: false };
}
function updateSenseCatalogCache(snap) {
  if (!snap?.catalog) {
    senseCatalogCache = { catalog: null, catalogByWord: new Map(), states: new Map(), loaded: true };
    return;
  }
  senseCatalogCache = {
    catalog: snap.catalog,
    catalogByWord: new Map((snap.catalog.words ?? []).map(w => [w.wordId, w])),
    states: snap.states ?? new Map(),
    loaded: true,
  };
}
function buildSpellingPool(bank, unitIds, catalog = senseCatalogCache.catalog, random = Math.random) {
  if (catalog) {
    const factory = createSenseFactory({ bank, catalog });
    const scope = new Set(unitIds);
    const built = [];
    let skipped = 0;
    for (const cw of catalog.words ?? []) {
      if (!scope.has(cw.unitId)) continue;
      for (const s of cw.senses ?? []) {
        const q = factory.build(s.senseId, "spelling", random);
        if (q) built.push(q);
        else skipped++;
      }
    }
    for (let i = built.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [built[i], built[j]] = [built[j], built[i]];
    }
    return { questions: built, skipped, senseMode: true };
  }
  const fallback = createSpellingQuiz(bank.words, unitIds, { kinds: sheetKinds, random });
  const source = questionSource(bank);
  const seen = new Set();
  const questions = fallback.questions.map(q => {
    const item = source(q, "spelling", Number(seen.has(q.wordId)));
    seen.add(q.wordId);
    return item;
  });
  return { questions, skipped: fallback.skipped, senseMode: false };
}
// Phrasings that count as right, read when the first quiz of this kind starts. Without
// them the bank's own meanings still do.
let meaningAnswers = null;
async function loadMeaningAnswers() {
  try { meaningAnswers ??= await loadData("./data/meaning-answers.json"); }
  catch (error) { console.warn("無法讀取可接受的中文說法，只比對題庫釋義：", error); }
  return meaningAnswers;
}
// Typed answers count questions, not words.
const typedDirection = () => quizDirection === "spelling" || quizDirection === "meaning";
function recomputeUnitQuizState(bank) {
  unitQuizErrors.clear();
  unitSpellingCounts.clear();
  unitQuizCounts.clear();
  for (const unit of bank.units) {
    try {
      if (quizDirection === "spelling") {
        const { questions } = buildSpellingPool(bank, [unit.id], senseCatalogCache.catalog, () => 0.5);
        unitSpellingCounts.set(unit.id, questions.length);
        if (!questions.length) throw new Error("此單元目前沒有可唯一作答的拼字題目。");
      } else if (quizDirection === "meaning") {
        const { questions } = createMeaningQuiz(bank, [unit.id], { kinds: sheetKinds });
        unitSpellingCounts.set(unit.id, questions.length);
        if (!questions.length) throw new Error("此單元目前沒有可以填中文的單字。");
      } else {
        const questions = createQuiz(quizReadyWords(bank.words), unit.id,
          { quizSettings: bank.quizSettings, reverse: reverseMode, random: () => 0.5, allWords: bank.words });
        if (quizDirection !== "adaptive") unitQuizCounts.set(unit.id, questions.length);
      }
    } catch (error) {
      // Smart quizzes pick their options from every unit.
      if (quizDirection === "adaptive" && error.code === "no-single-answer") continue;
      unitQuizErrors.set(unit.id, error.message);
    }
  }
}
function unitQuestionTotal(unitId, words) {
  if (unitQuizErrors.has(unitId)) return 0;
  if (typedDirection()) return unitSpellingCounts.get(unitId) ?? 0;
  return unitQuizCounts.get(unitId) ?? quizReadyWords(words).length;
}
// Words this direction can ask about. Spelling counts questions separately.
function unitReadyWords(unitId, words) {
  return unitQuizErrors.has(unitId) ? 0 : unitQuizCounts.get(unitId) ?? quizReadyWords(words).length;
}
function renderDetailCount(words = selectedUnitWords()) {
  const ready = unitReadyWords(selectedUnitId, words);
  detailCount.textContent = formatDetailSubtitle(words, ready);
  const left = unitQuizCounts.has(selectedUnitId) ? quizReadyWords(words).length - ready : 0;
  const note = document.querySelector("#quiz-left-out");
  note.hidden = !left;
  note.textContent = left ? `有 ${numberFormat.format(left)} 個單字的選項會出現兩個以上的正確答案，這個方向不出這些題。增加單字，或修改重複的中文意思後就能出題。` : "";
}
async function refreshSenseCatalogUI(bank = activeBank) {
  const seq = senseCatalogSeq;
  try {
    if (senseMigrationInFlight) await senseMigrationInFlight;
    if (seq !== senseCatalogSeq || bank !== activeBank) return;
    const snap = await senseEngine().snapshot();
    if (seq !== senseCatalogSeq || bank !== activeBank) return;
    updateSenseCatalogCache(snap);
    if (quizDirection === "spelling") {
      recomputeUnitQuizState(bank);
      if (!home.hidden) renderHome(bank.units, bank.words);
    }
    if (!wordManager.hidden && selectedUnitId) renderManagedWords();
    if (!detail.hidden && selectedUnitId) {
      const curWords = selectedUnitWords();
      const err = unitQuizErrors.get(selectedUnitId) ?? "";
      quizError.textContent = err;
      quizError.hidden = !err;
      startQuizButton.disabled = Boolean(err);
      renderDetailCount(curWords);
      syncMixLimitOptions(unitQuestionTotal(selectedUnitId, curWords), unitLimit, unitCustom);
    }
    if (snap?.catalog && !home.hidden && !reviewTab.disabled && !reminderState.isSense) {
      void refreshReviewReminder({ force: true });
    }
  } catch {}
}
function countPolysemousWords(words) {
  let count = 0;
  for (const word of words) {
    const cw = senseCatalogCache.catalogByWord.get(word.id);
    if (cw && senseView(cw, senseCatalogCache.states).isPolysemous) count++;
  }
  return count;
}
function formatDetailSubtitle(words, ready) {
  const base = words.length === ready ? formatWordCount(words.length) : unitWordCounts(words.length, ready);
  const poly = countPolysemousWords(words);
  return poly > 0 ? `${base} · ${numberFormat.format(poly)} 個多義詞` : base;
}

async function querySenseState(bank) {
  try {
    const snap = await senseEngine().snapshot();
    updateSenseCatalogCache(snap);
    if (!snap?.catalog) return { enabled: false, items: [], cards: [], legacy: snap?.legacy ?? [], now: Date.now() };
    const report = await senseEngine().query(bank, Date.now(), { source: { studyRows } });
    return {
      ...report,
      enabled: true,
      mastered: masteredOnCard(bank, snap),
      catalogByWord: senseCatalogCache.catalogByWord,
      states: senseCatalogCache.states,
    };
  } catch (error) {
    reportSenseReadError("讀取詞義報告", error);
    return { enabled: false, readError: error, items: [], cards: [], legacy: [], now: Date.now() };
  }
}

// What the unit progress, the home page and 錯題本 count. A word that is mastered on its card
// is mastered here too, so every number agrees with the card.
async function readReviewState(bank) {
  const [report, saved, senseReport] = await Promise.all([
    engine().query(bank),
    resolveActiveSession(),
    querySenseState(bank),
  ]);
  return [senseReport.mastered ? raiseReport(report, senseReport.mastered) : report, saved, senseReport];
}

function refreshReviewReminder({ force = false } = {}) {
  if (!activeBank) return Promise.resolve(reminderState);
  if (!force && !reminderDirty && reminderState.ready) {
    renderHomeReviewCard();
    return Promise.resolve(reminderState);
  }
  if (reminderInFlight && !force) return reminderInFlight;
  const seq = ++reminderSeq;
  const bank = activeBank;
  const task = (async () => {
    try {
      // Otherwise the newest mistakes are missing here and pop up in the review tab.
      if (senseSyncDue) {
        senseSyncDue = false;
        await ensureSenseMigration(bank);
        if (seq !== reminderSeq || activeBank !== bank) {
          senseSyncDue = true;
          return reminderState;
        }
      }
      const [report, saved, senseReport] = await readReviewState(bank);
      if (seq !== reminderSeq || activeBank !== bank) return reminderState;
      if (!senseReport?.readError) reviewBundle = {bank, report, saved, senseReport, epoch: reviewEpoch};
      return applyReviewReminder(report, saved, senseReport);
    } catch (error) {
      if (seq === reminderSeq && activeBank === bank) {
        homeReviewCard.hidden = homeReviewError.hidden = false;
        homeReviewTitle.textContent = "暫時無法讀取學習紀錄";
        homeReviewMeta.hidden = homeReviewAction.hidden = true;
        if (homeReviewAbandon) homeReviewAbandon.hidden = true;
        homeReviewError.textContent = error.message;
      }
      return reminderState;
    } finally {
      if (reminderInFlight === task) reminderInFlight = null;
    }
  })();
  reminderInFlight = task;
  return task;
}

function mergedSenseExamples(catalogWord, senseId, mapped = null) {
  if (!catalogWord || catalogWord.kind !== "word") return [];
  const sense = catalogWord.senses?.find(s => s.senseId === senseId);
  const byId = new Set();
  const out = [];
  const push = ex => {
    if (!ex?.sentence?.trim()) return;
    const key = ex.exampleId ?? ex.sentence.trim().toLowerCase();
    if (byId.has(key)) return;
    byId.add(key);
    out.push(ex);
  };
  for (const ex of sense?.examples ?? []) push(ex);
  const extra = (mapped ?? senseExamplesFor(catalogWord, senseExampleRows, aliases)).get(senseId) ?? [];
  for (const ex of extra) push(ex);
  return out;
}

function displayCatalogWithExamples(catalog) {
  if (!catalog) return undefined;
  if (!senseExampleRows.length) return catalog;
  return {
    ...catalog,
    words: (catalog.words ?? []).map(cw => {
      if (cw.kind !== "word" || !cw.senses?.length) return cw;
      const mapped = senseExamplesFor(cw, senseExampleRows, aliases);
      if (!mapped.size) return cw;
      return {
        ...cw,
        senses: cw.senses.map(s => {
          const examples = mergedSenseExamples(cw, s.senseId, mapped);
          return examples.length === (s.examples?.length ?? 0) ? s : { ...s, examples };
        }),
      };
    }),
  };
}

const studyButton = document.querySelector("#start-study");
studyButton.onclick = async () => {
  await ensureSenseMigration(activeBank);
  let snap = null;
  try { snap = await senseEngine().snapshot(); }
  catch (error) { reportSenseReadError("開啟學習頁", error); }
  return openStudy({
    words: selectedUnitWords().map(word => studyCard(word, studyRows.get(word.id))),
    title: detailTitle.textContent,
    aliases,
    settings: activeBank.quizSettings.wordSettings,
    storage: learning(),
    revision,
    loadData,
    catalog: displayCatalogWithExamples(snap?.catalog),
    states: snap?.states ?? undefined,
    onEnter: () => showScreen(studyScreen),
    onExit: () => showUnitDetail(),
    onHome: () => showHome(),
  });
};

function showUnitDetail() {
  const unitId = selectedUnitId;
  const words = selectedUnitWords();
  studyButton.disabled = !words.length;
  const message = unitQuizErrors.get(unitId) ?? "";
  detailTitle.textContent = unitNames.get(unitId);
  renderDetailCount(words);
  detailWordBadge.textContent = formatWordCount(words.length);
  if (!senseCatalogCache.loaded && words.length > 0) {
    void senseEngine().snapshot().then(snap => {
      updateSenseCatalogCache(snap);
      if (!detail.hidden && selectedUnitId === unitId) {
        renderDetailCount();
      }
    }).catch(() => {});
  }

  detailProgress.replaceChildren();
  if (words.length > 0) {
    const masteryBadge = document.createElement("span");
    masteryBadge.id = "detail-mastery-badge";
    applyUnitMasteryBadge(masteryBadge, unitMastery.get(unitId));
    detailProgress.append(masteryBadge);
  }
  const unitMistakeCount = unitMastery.has(unitId)
    ? unitMastery.get(unitId).unresolvedMistakes
    : (computeUnitStats(studyCache).pendingMistakes.get(unitId) ?? 0);
  const mistakeBadge = document.createElement("button");
  mistakeBadge.id = "detail-mistake-badge";
  mistakeBadge.type = "button";
  mistakeBadge.className = "badge badge-miss badge-action";
  applyUnitMistakeBadge(mistakeBadge, unitId, unitMistakeCount);
  mistakeBadge.addEventListener("click", () => {
    // Both the review and the list start from this unit's mistakes.
    selectedReviewUnits.clear();
    selectedReviewUnits.add(unitId);
    control("mode").value = "smart";
    for (const key of ["book", "category", "level"]) control(key).value = "";
    control("skill").value = "auto";
    control("rate").value = control("errors").value = "0";
    control("history").value = "mistakes";
    resetReviewFilter();
    listUnits.add(unitId);
    renderReviewUnitsPicker();
    showReview();
  });
  detailProgress.append(mistakeBadge);
  detailProgress.hidden = [...detailProgress.children].every(child => child.hidden);
  if (words.length > 0 && (reminderDirty || !unitMastery.has(unitId))) void refreshReviewReminder();

  syncMixLimitOptions(unitQuestionTotal(unitId, words), unitLimit, unitCustom);
  startQuizButton.disabled = Boolean(message);
  quizError.hidden = !message;
  quizError.textContent = message;
  showScreen(detail);
  window.scrollTo(0, 0);
  detailTitle.focus({ preventScroll: true });
}

// Back from a unit, the list is where it was left.
function showHome({ preserveScroll = currentScreen === detail } = {}) {
  if (reviewTab.disabled || !confirmLeaveRound() || !confirmLeaveEditor()) return;
  if (activeBank) renderHome(activeBank.units, activeBank.words);
  showScreen(home);
  window.scrollTo(0, preserveScroll ? (tabScrollY.get(home) ?? 0) : 0);
  void refreshReviewReminder();
  const row = Array.from(document.querySelectorAll("#unit-groups .unit-row"))
    .find(button => button.dataset.unitId === selectedUnitId);
  (row ?? document.querySelector("#home-summary") ?? unitsTab).focus({ preventScroll: true });
  selectedUnitId = null;
}

function showSettings({ preserveScroll = false } = {}) {
  if (settingsTab.disabled || !confirmLeaveRound() || !confirmLeaveEditor()) return;
  if (activeBank) {
    document.querySelector("#settings-bank-count").textContent =
      `${numberFormat.format(activeBank.units.length)} 單元 · ${formatWordCount(activeBank.words.length)}`;
  }
  renderQuizTimings();
  renderSpeechLog();
  showScreen(settingsScreen);
  window.scrollTo(0, preserveScroll ? (tabScrollY.get(settingsScreen) ?? 0) : 0);
  document.querySelector("#settings-title").focus({ preventScroll: true });
}

function renderSettingsUnits() {
  const container = document.querySelector("#settings-units-list");
  container.replaceChildren();
  const units = activeBank?.units ?? [];
  document.querySelector("#settings-units-empty").hidden = units.length > 0;
  if (!units.length) return;

  const counts = new Map(units.map(unit => [unit.id, 0]));
  for (const word of activeBank.words) {
    if (counts.has(word.unitId)) counts.set(word.unitId, counts.get(word.unitId) + 1);
  }
  const groups = groupUnitsByBook(units);
  for (const [groupName, groupUnits] of groups) {
    const section = document.createElement("div");
    section.className = "group-section";
    const heading = document.createElement("p");
    heading.className = "group-header";
    heading.textContent = groupName;
    const list = document.createElement("ul");
    list.className = "group-list";
    list.setAttribute("role", "list");
    for (const unit of groupUnits) {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "list-row list-row-button";
      const label = document.createElement("span");
      label.className = "row-label";
      label.textContent = unit.name;
      const value = document.createElement("span");
      value.className = "row-value";
      value.textContent = formatWordCount(counts.get(unit.id));
      btn.append(label, value, chevronIcon());
      btn.addEventListener("click", () => {
        selectedUnitId = unit.id;
        wordManagerReturn = "settings-units";
        wordSearch.value = "";
        showWordManager();
      });
      li.append(btn);
      list.append(li);
    }
    section.append(heading, list);
    container.append(section);
  }
}

function showSettingsUnits() {
  renderSettingsUnits();
  showScreen(settingsUnitsScreen);
  window.scrollTo(0, 0);
  document.querySelector("#settings-units-title").focus();
}

function warnOnUnload(event) {
  event.preventDefault();
  event.returnValue = true;
}

function discardRound() {
  stopSpeech();
  if (!round) return;
  closeSheet(endSheet); // nothing is left to end
  settleAppeal(round);
  window.clearTimeout(round.timer);
  window.removeEventListener("beforeunload", warnOnUnload);
  round = null;
}

function confirmLeaveRound() {
  discardRound();
  return true;
}

const engine = () => reviewEngine(learning(), revision);
let cachedSenseEngine = null, cachedSenseRevision;
const senseEngine = () => {
  if (!cachedSenseEngine || cachedSenseRevision !== revision) {
    cachedSenseEngine = senseReviewEngine(learning(), revision);
    cachedSenseRevision = revision;
  }
  return cachedSenseEngine;
};

let senseMigrationInFlight = null;
let cachedStaticStudyContent = null;
async function loadStaticStudyContent() {
  if (cachedStaticStudyContent) return cachedStaticStudyContent;
  const loaded = await loadData("./data/study-content.json").catch(() => null);
  if (loaded?.schemaVersion === 1) cachedStaticStudyContent = loaded;
  return cachedStaticStudyContent ?? { schemaVersion: 1, entries: {} };
}

function classifySenseMigrationError(error) {
  const msg = String(error?.message ?? error ?? "");
  if (error?.name === "QuotaExceededError" || /空間不足|quota/i.test(msg)) {
    return "詞義遷移暫停：裝置儲存空間不足，已保留原有學習紀錄。";
  }
  if (/鎖|lock|已變更|其他分頁/i.test(msg)) {
    return "詞義遷移暫停：資料鎖定中或已在其他分頁變更，稍後重試。";
  }
  return "詞義遷移暫停（已保留原有路徑）：" + msg;
}

function syncSenseEnableButton(disabled) {
  const enableBtn = document.querySelector("#enable-sense-migration");
  if (enableBtn) enableBtn.hidden = !disabled;
}

async function ensureSenseMigration(bank = activeBank, { forceEnable = false } = {}) {
  if (!bank?.units?.length) return null;
  if (senseMigrationInFlight && !forceEnable) return senseMigrationInFlight;
  const task = (async () => {
    let migrated = false;
    try {
      const content = await loadStaticStudyContent();
      const result = await learning().withSense(null, async tx => {
        if (tx.guard.revision !== revision) return null;
        const head = tx.getMeta ? await tx.getMeta("head") : null;
        const paused = Boolean(head && (head.autoMigrationPaused || head.rolledBack || head.enabled === false));
        if (paused && !forceEnable) {
          syncSenseEnableButton(true);
          return { paused: true, backupId: "" };
        }
        if ((await tx.load())?.status === "active") return null;
        const activeV2 = tx.getMeta ? await tx.getMeta("session") : null;
        if (activeV2?.status === "active") return null;
        // Sync writes under this same lock. Another tab may have synced since this
        // one opened, so its older rows must not bring back a withdrawn approval.
        loadSyncCaches();
        const source = senseSource([], aliases, studyRows, {
          sourceKey: localStorage.getItem("gsat:sheet") ?? "local",
          complete: false,
          kinds: sheetKinds,
          content,
          approved: [],
        });
        // Omitted when empty, so display-only examples never start a migration.
        const quizExamples = quizSenseExamples(senseExampleRows);
        if (quizExamples.length) source.senseExamples = quizExamples;
        const res = await migrateSenses(tx, bank, source, { forceEnable });
        syncSenseEnableButton(Boolean(res?.paused));
        return res;
      });
      migrated = Boolean(result && !result.paused && result.migrated !== false);
      return result;
    } catch (error) {
      console.warn("詞義遷移失敗，維持原有路徑：", error);
      const statusEl = document.querySelector("#sense-backup-status");
      if (statusEl) statusEl.textContent = classifySenseMigrationError(error);
      return null;
    } finally {
      if (senseMigrationInFlight === task) senseMigrationInFlight = null;
      if (bank === activeBank && (!senseCatalogCache.loaded || migrated)) void refreshSenseCatalogUI(bank);
    }
  })();
  senseMigrationInFlight = task;
  return task;
}

async function startQuiz(advanced = false, retryLimit) {
  const unitId = selectedUnitId;
  if (unitId === null || round) return;
  let examples;
  try {
    examples = advanced ? await loadData("./data/advanced-examples.json").catch(() => null) : undefined;
    const latest = await learning().bankSnapshot(activeBank);
    if (round || selectedUnitId !== unitId || (detail.hidden && resultScreen.hidden)) return;
    requireRevision(latest.token[1]);
    applyBank(latest.bank);
  } catch (error) {
    showRecovery(error.message);
    return;
  }
  try {
    const total = unitQuestionTotal(unitId, selectedUnitWords());
    const limit = advanced ? null : retryLimit === undefined
      ? readMixLimit(total, {strict: true}, unitLimit, unitCustom) : retryLimit;
    await launchQuiz(unitId, advanced, examples, null, limit);
  } catch (error) {
    if (detail.hidden) showUnitDetail();
    quizError.hidden = false;
    quizError.textContent = error.message;
  }
}

// Quiz direction (v0.12.0: zh→en / en→zh; v0.17.0: adaptive; v0.19.0: spelling)
let quizDirection = "zh";
try {
  const savedDir = localStorage.getItem("gsat:direction");
  if (["zh", "en", "spelling", "meaning", "adaptive"].includes(savedDir)) quizDirection = savedDir;
} catch {}
let reverseMode = quizDirection === "en";
const DIRECTION_DESC = {
  zh: "看中文，選英文。",
  en: "看英文，選中文。",
  spelling: "看中文，拼出英文單字。",
  meaning: "看英文，打出中文意思，意思相近就算對。看完答案，再按「下一題」。",
  adaptive: "依每個詞義的掌握度安排題目，沒練過和答錯的優先。答對過的意思，有時會請你打出中文。",
};
const directions = document.querySelectorAll(".direction input");
function syncDirections() {
  for (const radio of directions) {
    const isAdaptiveGroup = radio.closest(".direction-adaptive");
    const target = !isAdaptiveGroup && (quizDirection === "adaptive" || typedDirection()) ? "zh" : quizDirection;
    radio.checked = radio.value === target;
  }
  for (const group of document.querySelectorAll(".segmented.direction")) {
    const isAdaptiveGroup = group.classList.contains("direction-adaptive");
    const target = !isAdaptiveGroup && (quizDirection === "adaptive" || typedDirection()) ? "zh" : quizDirection;
    group.dataset.active = target === "adaptive" ? "4" : target === "meaning" ? "3" : target === "spelling" ? "2" : target === "en" ? "1" : "0";
  }
  const descText = DIRECTION_DESC[quizDirection] ?? "";
  for (const id of ["#home-direction-desc", "#unit-direction-desc"]) {
    const el = document.querySelector(id);
    if (el) el.textContent = descText;
  }
}
syncDirections();
for (const radio of directions) {
  radio.addEventListener("change", () => {
    quizDirection = radio.value;
    reverseMode = quizDirection === "en";
    syncDirections();
    try { localStorage.setItem("gsat:direction", quizDirection); } catch {}
    if (activeBank) {
      applyBank(activeBank);
      if (!detail.hidden) {
        const error = unitQuizErrors.get(selectedUnitId);
        quizError.textContent = error ?? "";
        quizError.hidden = !error;
        startQuizButton.disabled = Boolean(error);
        const words = selectedUnitWords();
        renderDetailCount(words);
        syncMixLimitOptions(unitQuestionTotal(selectedUnitId, words), unitLimit, unitCustom);
      }
      if (!reviewScreen.hidden) {
        if (reviewLoaded && reviewReport) updateReviewPractice();
        else renderReview();
      }
    }
  });
}

function readMixLimit(total, { strict = false } = {}, select = mixLimit, custom = mixLimitCustom) {
  const mode = select.value;
  if (mode === "all") return null;
  if (mode === "custom") {
    const raw = custom.value.trim();
    const parsed = /^\d+$/.test(raw) ? Number(raw) : NaN;
    if (!Number.isSafeInteger(parsed) || parsed < 1) {
      if (strict) throw Error(`請輸入正整數題數。`);
      return null;
    }
    return parsed;
  }
  const preset = Number(mode);
  return Number.isInteger(preset) && preset >= 1 && preset < total ? preset : null;
}

function syncMixLimitOptions(total, select = mixLimit, custom = mixLimitCustom) {
  const previous = select.value || "all";
  const presets = MIX_LIMIT_PRESETS.filter(n => n < total);
  select.replaceChildren();

  const allOption = document.createElement("option");
  allOption.value = "all";
  allOption.textContent = `全部（${numberFormat.format(total)} 題）`;
  select.append(allOption);

  for (const n of presets) {
    const option = document.createElement("option");
    option.value = String(n);
    option.textContent = `${numberFormat.format(n)} 題`;
    select.append(option);
  }

  const customOption = document.createElement("option");
  customOption.value = "custom";
  customOption.textContent = "自訂";
  select.append(customOption);

  if (previous === "custom") {
    select.value = "custom";
  } else if (previous !== "all" && presets.includes(Number(previous))) {
    select.value = previous;
  } else {
    select.value = "all";
  }

  const isCustom = select.value === "custom";
  custom.hidden = !isCustom;

  custom.placeholder = `1–${total}`;
}

function updateMix() {
  const boxes = [...home.querySelectorAll(".mix-check:not(:disabled)")];
  const chosen = boxes.filter(box => box.checked);
  const count = chosen.reduce((n, box) => n + Number(box.dataset.count), 0);
  mixToggle.hidden = boxes.length < 1;
  document.querySelector("#mix-count").textContent = chosen.length
    ? `已選 ${chosen.length} 單元 · ${count} 題`
    : "勾選要測驗的單元";
  mixLimitRow.hidden = chosen.length < 1;
  if (chosen.length >= 1) syncMixLimitOptions(count);
  const activeLimit = chosen.length >= 1 ? readMixLimit(count) : null;
  mixStart.disabled = chosen.length === 0;
  mixStart.textContent = chosen.length > 1
    ? activeLimit ? `開始多單元測驗（隨機 ${numberFormat.format(activeLimit)} 題）` : "開始多單元測驗"
    : chosen.length === 1 ? "開始單元測驗" : "開始測驗";
  document.querySelector("#mix-all").disabled = boxes.length === 0 || chosen.length === boxes.length;
  document.querySelector("#mix-clear").disabled = !chosen.length;
  mixError.hidden = true;
}

function chooseAll(checked) {
  selectedUnits.clear();
  for (const box of home.querySelectorAll(".mix-check:not(:disabled)")) {
    box.checked = checked;
    box.closest(".home-unit-item")?.classList.toggle("is-checked", checked);
    if (checked) selectedUnits.add(box.value);
  }
  updateMix();
}

mixToggle.addEventListener("click", () => setSelectionMode(!selectingUnits));
document.querySelector("#mix-all").addEventListener("click", () => chooseAll(true));
document.querySelector("#mix-clear").addEventListener("click", () => chooseAll(false));
mixLimit.addEventListener("change", () => {
  const isCustom = mixLimit.value === "custom";
  mixLimitCustom.hidden = !isCustom;
  updateMix();
  if (isCustom) mixLimitCustom.focus();
});
mixLimitCustom.addEventListener("input", () => updateMix());
mixStart.addEventListener("click", () => {
  const ids = [...selectedUnits];
  let limit = null;
  if (ids.length) {
    const total = [...home.querySelectorAll(".mix-check:checked")]
      .reduce((n, box) => n + Number(box.dataset.count), 0);
    try {
      limit = readMixLimit(total, { strict: true });
    } catch (error) {
      mixError.textContent = error.message;
      mixError.hidden = false;
      mixLimitCustom.focus();
      return;
    }
  }
  startMix(ids, limit);
});

async function startMix(ids, limit = null) {
  if (round) return;
  try {
    const latest = await learning().bankSnapshot(activeBank);
    if (round || (home.hidden && resultScreen.hidden)) return;
    requireRevision(latest.token[1]);
    applyBank(latest.bank);
    if (ids.length === 1) {
      const id = ids[0];
      if (!unitNames.has(id) || unitQuizErrors.has(id)) throw Error("單元已更新，請重新勾選。");
      selectedUnitId = id;
      await launchQuiz(id, false, undefined, null, limit);
    } else {
      await launchQuiz(null, false, undefined, ids, limit);
    }
  } catch (error) {
    if (home.hidden) showHome();
    mixError.textContent = error.message;
    mixError.hidden = false;
    mixError.scrollIntoView();
  }
}

// Ordinary quizzes: the same continue / end choices as an unfinished review.
const quizResumes = [...document.querySelectorAll(".quiz-resume")];
let quizResumeSeq = 0, startingQuiz = false, replacedQuiz = null;
const quizUnsaved = document.querySelector("#quiz-unsaved"), quizSkipped = document.querySelector("#quiz-skipped");

function quizResumeText({plan, answers}) {
  const scope = plan.mixed ? `${plan.mixed.length} 單元` : unitNames.get(plan.unitId) ?? "已移除的單元";
  return `${scope} · ${plan.labels.mode} · 第 ${answers.length + 1} / ${plan.questions.length} 題`;
}

async function unfinishedQuiz() {
  try {
    const saved = await engine().loadQuiz();
    return quizInProgress(saved) ? saved : null;
  } catch (error) {
    console.warn("無法讀取未完成的測驗：", error);
    return null;
  }
}

let quizResumeReading = null; // the newest one, while it runs
function renderQuizResume() {
  const reading = readQuizResume().finally(() => { if (quizResumeReading === reading) quizResumeReading = null; });
  return quizResumeReading = reading;
}
async function readQuizResume() {
  if (!activeBank) return;
  const seq = ++quizResumeSeq;
  const saved = await unfinishedQuiz();
  if (seq !== quizResumeSeq) return;
  for (const box of quizResumes) {
    box.hidden = !saved || (detail.contains(box) && saved.plan.unitId !== selectedUnitId);
    box.querySelector(".form-error").hidden = true;
    box.dataset.quizId = saved?.plan.id ?? "";
    if (saved) box.querySelector(".review-resume-meta").textContent = quizResumeText(saved);
  }
}

// Another tab may have ended the round this banner names, or started a new one.
async function refreshStaleResume(box) {
  await renderQuizResume();
  const target = box.querySelector(".form-error");
  target.textContent = "其他分頁的測驗有變動，這裡已更新。請確認後再操作一次。";
  target.hidden = false;
}

// Saved at the start of the round. The lock keeps this ahead of the first answer.
function rememberQuiz() {
  const labels = {title: document.querySelector("#quiz-title").textContent,
    mode: document.querySelector("#quiz-mode").textContent.split(" · ")[0],
    coverage: document.querySelector("#quiz-coverage").textContent,
    direction: round.advanced ? null : quizDirection};
  const current = round;
  current.plan = quizPlan(round, labels);
  quizUnsaved.hidden = true;
  engine().saveQuiz(current.plan, replacedQuiz, sheetKinds)
    .then(saved => { if (!saved && round === current) quizUnsaved.hidden = false; })
    .catch(error => console.warn("無法保存測驗進度，離開後將無法接續：", error));
}

async function resumeSavedQuiz(box) {
  if (round || startingQuiz) return;
  startingQuiz = true;
  const screen = currentScreen, shown = box.dataset.quizId;
  try {
    const latest = await learning().bankSnapshot(activeBank);
    requireRevision(latest.token[1]);
    applyBank(latest.bank);
    const saved = await unfinishedQuiz();
    if (saved?.plan.id !== shown) return await refreshStaleResume(box);
    let catalog = null;
    if (saved.plan.senseMode) {
      await ensureSenseMigration(activeBank);
      const snap = await senseEngine().snapshot();
      updateSenseCatalogCache(snap);
      catalog = snap.catalog;
    }
    if (round || currentScreen !== screen) return;
    const next = resumeQuiz(saved, activeBank, catalog, sheetKinds);
    if (!next) throw Error("題庫已更新，這次測驗無法接續。請提前結束後重新開始，已作答的紀錄會保留。");
    if (next.newSkips) {
      const kept = new Set(next.plan.questions.map(q => q.id));
      const dropped = saved.plan.questions.map(q => q.id).filter(id => !kept.has(id));
      if (await engine().trimQuiz(next.plan, {answered: next.index, dropped}) !== "saved") return await refreshStaleResume(box);
      if (round || currentScreen !== screen) return;
    }
    const {labels, unitId} = saved.plan;
    if (labels.direction && labels.direction !== quizDirection) {
      quizDirection = labels.direction;
      reverseMode = quizDirection === "en";
      syncDirections();
      recomputeUnitQuizState(activeBank);
    }
    selectedUnitId = unitId;
    round = next;
    round.held = true;
    quizUnsaved.hidden = true;
    document.querySelector("#quiz-title").textContent = labels.title;
    const mode = document.querySelector("#quiz-mode");
    mode.hidden = false;
    mode.textContent = labels.mode;
    document.querySelector("#quiz-coverage").textContent = labels.coverage;
    showScreen(quizScreen);
    showQuestion();
  } catch (error) {
    quizResumeSeq++;
    const target = box.querySelector(".form-error");
    target.textContent = error.message;
    target.hidden = false;
  } finally {
    startingQuiz = false;
  }
}

async function endSavedQuiz(box, button) {
  const id = box.dataset.quizId;
  if (!await confirmEnd("測驗", button)) return;
  try {
    // Compared again inside the lock, so only the round named here can end.
    if (await engine().abandonQuiz(id)) await renderQuizResume();
    else await refreshStaleResume(box);
  } catch (error) {
    const target = box.querySelector(".form-error");
    target.textContent = error.message;
    target.hidden = false;
  }
}
for (const box of quizResumes) {
  box.querySelector(".review-resume-banner").addEventListener("click", () => void resumeSavedQuiz(box));
  box.querySelector(".review-abandon-btn").addEventListener("click", event => void endSavedQuiz(box, event.currentTarget));
}

async function launchQuiz(unitId, advanced, examples, mixed, limit) {
  if (startingQuiz) return;
  startingQuiz = true;
  try {
    const screen = currentScreen;
    const saved = await unfinishedQuiz();
    if (round || currentScreen !== screen) return;
    if (saved && !window.confirm(`上次的測驗還沒做完（${quizResumeText(saved)}）。要放棄進度、開始新的測驗嗎？已作答的紀錄會保留。`)) return;
    replacedQuiz = saved?.plan.id ?? null;
    await openQuiz(unitId, advanced, examples, mixed, limit);
  } finally {
    startingQuiz = false;
  }
}

async function openQuiz(unitId, advanced, examples, mixed, limit) {
  if (!advanced && quizDirection === "adaptive") {
    return beginAdaptiveQuiz(unitId, mixed, limit);
  }
  if (!advanced && quizDirection === "spelling") {
    return beginSpellingQuiz(unitId, mixed, limit);
  }
  if (!advanced && quizDirection === "meaning") {
    return beginMeaningQuiz(unitId, mixed, limit);
  }
  if (limit == null) return beginQuiz(unitId, advanced, examples, mixed, null);
  const screen = [home, detail, resultScreen].find(el => !el.hidden);
  const bank = activeBank;
  await learning().writeStudy(revision, study => {
    if (!screen || screen.hidden || bank !== activeBank || (screen === detail && selectedUnitId !== unitId)) return;
    beginQuiz(unitId, advanced, examples, mixed, limit, study);
  });
}

async function beginSpellingQuiz(unitId, mixed, mixLimitValue) {
  if (round) return;
  const screen = [home, detail, resultScreen].find(el => !el.hidden);
  const bank = activeBank;
  const unitIds = mixed ?? [unitId];
  await ensureSenseMigration(bank);
  const snap = await senseEngine().snapshot().catch(() => null);
  if (snap) updateSenseCatalogCache(snap);
  if (round || !screen || screen.hidden || bank !== activeBank || (screen === detail && selectedUnitId !== unitId)) return;

  let { questions, skipped, senseMode } = buildSpellingPool(bank, unitIds, snap?.catalog ?? null);
  if (!questions.length) {
    const error = new Error("目前沒有可唯一作答的拼字題目（請確認單字中文釋義是否完整且不重複）。");
    if (mixed) throw error;
    showUnitDetail();
    quizError.hidden = false;
    quizError.textContent = error.message;
    return;
  }
  const totalCount = questions.length;
  if (mixLimitValue != null) {
    try {
      await learning().writeStudy(revision, study => {
        questions = study.updateDraws(history => drawQuestions(questions, unitId, mixLimitValue, history));
      });
    } catch (error) {
      console.warn("無法保存拼字抽題輪替紀錄：", error);
      questions = questions.slice(0, mixLimitValue);
    }
  }
  if (round || !screen || screen.hidden || bank !== activeBank || (screen === detail && selectedUnitId !== unitId)) return;
  round = {
    id: newRoundId(),
    unitId, isReview: false, advanced: false, adaptive: false, spellingMode: true, senseMode,
    mixed, mixLimit: mixLimitValue, reverse: false, scores: new Map(),
    questions, index: 0, correctCount: 0, mistakes: [], events: [],
    senseCatalog: snap?.catalog ?? null,
    answer: null, timer: null,
  };
  document.querySelector("#quiz-title").textContent = mixed ? `${mixed.length} 單元拼字測驗` : unitNames.get(unitId);
  const mode = document.querySelector("#quiz-mode");
  mode.hidden = false;
  mode.textContent = "拼字";
  const coverageParts = [
    mixLimitValue != null && questions.length < totalCount
      ? `隨機抽取 ${questions.length} / ${totalCount} 題`
      : `共 ${questions.length} 題`,
  ];
  if (skipped > 0) coverageParts.push(`已略過 ${skipped} 題不可唯一拼寫`);
  document.querySelector("#quiz-coverage").textContent = coverageParts.join(" · ");
  rememberQuiz();
  progressBar.max = questions.length;
  showScreen(quizScreen);
  showQuestion();
}

async function beginMeaningQuiz(unitId, mixed, mixLimitValue) {
  if (round) return;
  const screen = [home, detail, resultScreen].find(el => !el.hidden);
  const bank = activeBank;
  const moved = () => round || !screen || screen.hidden || bank !== activeBank || (screen === detail && selectedUnitId !== unitId);
  const answers = await loadMeaningAnswers();
  if (moved()) return;
  let { questions } = createMeaningQuiz(bank, mixed ?? [unitId], { answers, kinds: sheetKinds });
  if (!questions.length) {
    const error = new Error("目前沒有可以填中文的單字，請先確認單字的中文意思。");
    if (mixed) throw error;
    showUnitDetail();
    quizError.hidden = false;
    quizError.textContent = error.message;
    return;
  }
  const totalCount = questions.length;
  if (mixLimitValue != null) {
    try {
      await learning().writeStudy(revision, study => {
        questions = study.updateDraws(history => drawQuestions(questions, unitId, mixLimitValue, history));
      });
    } catch (error) {
      console.warn("無法保存填中文抽題輪替紀錄：", error);
      questions = questions.slice(0, mixLimitValue);
    }
    if (moved()) return;
  }
  round = {
    id: newRoundId(),
    unitId, isReview: false, advanced: false, adaptive: false, meaningMode: true, senseMode: false,
    mixed, mixLimit: mixLimitValue, reverse: true, scores: new Map(),
    questions, index: 0, correctCount: 0, mistakes: [], events: [],
    answer: null, timer: null,
  };
  document.querySelector("#quiz-title").textContent = mixed ? `${mixed.length} 單元填中文測驗` : unitNames.get(unitId);
  const mode = document.querySelector("#quiz-mode");
  mode.hidden = false;
  mode.textContent = "填中文";
  document.querySelector("#quiz-coverage").textContent = questions.length < totalCount
    ? `隨機抽取 ${questions.length} / ${totalCount} 題` : `共 ${questions.length} 題`;
  rememberQuiz();
  progressBar.max = questions.length;
  showScreen(quizScreen);
  showQuestion();
}

async function beginAdaptiveQuiz(unitId, mixed, mixLimitValue) {
  if (round) return;
  const screen = [home, detail, resultScreen].find(el => !el.hidden);
  const bank = activeBank;
  const unitIds = mixed ?? [unitId];
  await ensureSenseMigration(bank);
  let draws;
  if (mixLimitValue != null) {
    try {
      const snap = await learning().studySnapshot();
      draws = Object.fromEntries((snap.history.draws ?? []).map(r => [r.unitId, r.wordIds]));
    } catch {}
  }
  const answers = await loadMeaningAnswers();
  const plan = await senseEngine().plan(bank, {
    unitIds,
    typed: meaningForSense(bank, { answers, kinds: sheetKinds }),
    limit: mixLimitValue ?? undefined,
    source: { studyRows },
    ...(draws ? { draws } : {}),
  });
  const snap = await senseEngine().snapshot().catch(() => null);
  if (snap) updateSenseCatalogCache(snap);
  if (round || !screen || screen.hidden || bank !== activeBank || (screen === detail && selectedUnitId !== unitId)) return;
  if (plan.status !== "active" || !plan.questions.length) {
    const error = new Error("目前沒有可出智慧測驗的詞義，請確認單字數量與選項。");
    if (mixed) throw error;
    showUnitDetail();
    quizError.hidden = false;
    quizError.textContent = error.message;
    return;
  }
  if (mixLimitValue != null && plan.drawnWordIds && Object.keys(plan.drawnWordIds).length) {
    try {
      await learning().writeStudy(revision, study => {
        study.updateDraws(existing => {
          const merged = new Map((existing ?? []).map(r => [r.unitId, r.wordIds]));
          for (const [uid, wids] of Object.entries(plan.drawnWordIds)) {
            if (Array.isArray(wids) && wids.length) merged.set(uid, wids);
          }
          return {
            selected: plan.questions,
            history: [...merged.entries()].map(([u, wordIds]) => ({ unitId: u, wordIds })),
          };
        });
      });
    } catch (error) {
      console.warn("無法保存智慧測驗抽題輪替紀錄：", error);
    }
  }
  round = {
    id: newRoundId(),
    unitId, isReview: false, advanced: false, adaptive: true, senseMode: true,
    mixed, mixLimit: mixLimitValue, reverse: false, scores: new Map(),
    questions: plan.questions, index: 0, correctCount: 0, mistakes: [], events: [],
    insights: plan.insights ?? {}, mix: plan.mix ?? null, beforeStates: plan.beforeStates ?? null,
    senseCatalog: snap?.catalog ?? null,
    answer: null, timer: null,
  };
  document.querySelector("#quiz-title").textContent = mixed ? `${mixed.length} 單元智慧測驗` : unitNames.get(unitId);
  const mode = document.querySelector("#quiz-mode");
  mode.hidden = false;
  mode.textContent = "智慧測驗";
  document.querySelector("#quiz-coverage").textContent = `共 ${plan.questions.length} 題`;
  rememberQuiz();
  progressBar.max = plan.questions.length;
  showScreen(quizScreen);
  showQuestion();
}

function beginQuiz(unitId, advanced, examples, mixed, mixLimitValue, study) {
  if (round) return;

  const reverse = !advanced && reverseMode;

  let questions;
  try {
    const words = quizReadyWords(activeBank.words);
    const { quizSettings } = activeBank;
    if (advanced && examples === null) throw new Error("無法讀取已發布例句，請連網更新後重試。");
    questions = mixed
      ? createMixedQuiz(words, mixed, { quizSettings, reverse, allWords: activeBank.words })
      : advanced
        ? createAdvancedQuiz(words, unitId, { examples, quizSettings })
        : createQuiz(words, unitId, { quizSettings, reverse, allWords: activeBank.words });
  } catch (error) {
    if (mixed) throw error;
    showUnitDetail();
    const target = quizError;
    target.hidden = false;
    target.textContent = error.message;
    return;
  }

  const totalCount = questions.length;
  if (study) {
    questions = study.updateDraws(history => drawQuestions(questions, unitId, mixLimitValue, history));
  }
  const source = questionSource(activeBank);
  const seen = new Set();
  questions = questions.map(q => {
    const item = source(q, advanced ? "cloze" : reverse ? "en-zh" : "zh-en", Number(seen.has(q.wordId)));
    seen.add(q.wordId);
    return item;
  });
  round = {
    id: (advanced ? ADVANCED_QUESTION_TYPE + ":" : "") + newRoundId(),
    unitId, isReview: false, advanced, mixed, mixLimit: mixLimitValue, reverse, scores: new Map(),
    questions, index: 0, correctCount: 0, mistakes: [], answer: null, timer: null,
  };
  document.querySelector("#quiz-title").textContent = mixed ? `${mixed.length} 單元混合測驗` : unitNames.get(unitId);
  const mode = document.querySelector("#quiz-mode");
  mode.hidden = false;
  mode.textContent = advanced
    ? "進階學測型測驗"
    : reverse ? "英選中" : "中選英";
  const unitWords = activeBank.words.filter(word => word.unitId === unitId);
  document.querySelector("#quiz-coverage").textContent = mixed || study
    ? mixLimitValue != null && questions.length < totalCount
      ? `隨機抽取 ${questions.length} / ${totalCount} 題`
      : `共 ${questions.length} 題`
    : advanced
      ? `已發布例句 · 共 ${questions.length} 題`
      : unitWordCounts(unitWords.length, totalCount);
  rememberQuiz();
  progressBar.max = questions.length;
  showScreen(quizScreen);
  showQuestion();
}

function renderOptionText(textEl, text, isEnglish) {
  if (!isEnglish) {
    textEl.textContent = text;
    return;
  }
  const parts = text.split(" / ");
  if (parts.length === 3) {
    const base = document.createElement("span");
    base.className = "verb-primary";
    base.textContent = parts[0];
    const rest = document.createElement("span");
    rest.className = "verb-forms-rest";
    rest.textContent = ` / ${parts[1]} / ${parts[2]}`;
    textEl.append(base, rest);
  } else {
    textEl.textContent = text;
  }
}

const MASTERY_LABELS = ["Lv0 待加強", "Lv1 待加強", "Lv2 鞏固中", "Lv3 已掌握"];
const SKILL_LABELS = { "zh-en": "中選英", "en-zh": "英選中", spelling: "拼寫", meaning: "填中文", "context-sense": "語境判義" };
const ADAPTIVE_REASON_LABELS = {
  new: "第一次練這個意思",
  "recent-mistake": "最近沒答對，再練一次",
  stale: "有一陣子沒練了",
  strengthen: "待加強",
  consolidate: "鞏固中",
  check: "已掌握，抽查一次",
};

function displayPromptText(question, shownPos) {
  const raw = question.prompt ?? question.meaning ?? "";
  if (!shownPos || question.skill === "context-sense") return raw;
  if (raw.startsWith(shownPos + " ")) return raw.slice(shownPos.length + 1);
  if (raw.endsWith(" " + shownPos)) return raw.slice(0, -(shownPos.length + 1));
  return raw;
}

function createMasteryBadge(level) {
  const safe = Number.isInteger(level) && level >= 0 && level <= 3 ? level : 0;
  const badge = document.createElement("span");
  badge.className = `badge badge-lv${safe}`;
  badge.textContent = MASTERY_LABELS[safe];
  return badge;
}

function showQuestion() {
  const currentRound = round;
  const { index, questions } = currentRound;
  const question = questions[index];
  const spelling = question.skill === "spelling";
  const isContext = question.skill === "context-sense";
  const typesMeaning = question.skill === "meaning";
  currentRound.reverse = question.skill === "en-zh" || isContext || typesMeaning;
  progressBar.max = questions.length;
  document.querySelector("#answer-error").hidden = true;
  quizSkipped.hidden = !currentRound.newSkips;
  if (currentRound.newSkips) {
    quizSkipped.textContent = `題庫已更新，有 ${currentRound.newSkips} 題的內容變了，已略過。略過的題目沒有記錄作答，也不影響掌握度。`;
    currentRound.newSkips = 0;
  } else if (currentRound.leftOut?.length && !currentRound.index) {
    renderLeftOut(quizSkipped, "", currentRound.leftOut);
  }
  const otherSensesEl = document.querySelector("#quiz-other-senses");
  if (otherSensesEl) {
    otherSensesEl.hidden = true;
    otherSensesEl.textContent = "";
  }
  const senseExampleEl = document.querySelector("#quiz-sense-example");
  if (senseExampleEl) {
    senseExampleEl.hidden = true;
    senseExampleEl.replaceChildren();
  }
  const modeLabel = document.querySelector("#quiz-mode");
  if (currentRound.isReview) {
    document.querySelector("#quiz-title").textContent =
      currentRound.title + (currentRound.skipped.length ? ` · 略過 ${currentRound.skipped.length} 題` : "");
    document.querySelector("#quiz-coverage").textContent = unitNames.get(question.unitId) ?? question.unitId;
    modeLabel.hidden = false;
    modeLabel.classList.toggle("is-retest", Boolean(question.attempt));
    modeLabel.textContent = (question.attempt ? "重測 · " : "") +
      (SKILL_LABELS[question.skill] ?? (currentRound.reverse ? "英選中" : "中選英"));
  } else if (currentRound.adaptive) {
    modeLabel.hidden = false;
    modeLabel.classList.remove("is-retest");
    modeLabel.textContent = `智慧測驗 · ${SKILL_LABELS[question.skill] ?? "測驗"}`;
    if (currentRound.mixed) {
      document.querySelector("#quiz-title").textContent = unitNames.get(question.unitId) ?? question.unitId;
    }
    const insight = currentRound.insights?.[question.id];
    const parts = [];
    if (insight?.reason && ADAPTIVE_REASON_LABELS[insight.reason]) parts.push(ADAPTIVE_REASON_LABELS[insight.reason]);
    // Any meaning is right when it is typed.
    if (insight && insight.senseTotal > 1 && !typesMeaning) parts.push(`多義詞第 ${insight.senseIndex}／${insight.senseTotal} 義`);
    document.querySelector("#quiz-coverage").textContent = parts.join(" · ") || `共 ${questions.length} 題`;
  } else {
    if (currentRound.mixed) {
      document.querySelector("#quiz-coverage").textContent = unitNames.get(question.unitId) ?? question.unitId;
    }
    modeLabel.classList.remove("is-retest");
  }
  document.querySelector("#question-count").textContent = `${index + 1} / ${questions.length}`;
  progressBar.value = index;
  const part = document.querySelector("#question-pos");
  const shownPos = (currentRound.advanced || isContext) ? "" : (question.partOfSpeech ?? "");
  part.hidden = !shownPos;
  part.textContent = shownPos;
  questionMeaning.classList.toggle("is-context-prompt", isContext);
  if (isContext && Array.isArray(question.range) && typeof question.prompt === "string") {
    const [start, end] = question.range;
    const mark = document.createElement("mark");
    mark.className = "context-target";
    mark.textContent = question.prompt.slice(start, end);
    questionMeaning.replaceChildren(
      document.createTextNode(question.prompt.slice(0, start)),
      mark,
      document.createTextNode(question.prompt.slice(end)),
    );
  } else {
    questionMeaning.textContent = displayPromptText(question, shownPos);
  }
  questionMeaning.lang = currentRound.advanced || currentRound.reverse ? "en" : "zh-Hant";
  nextButton.hidden = true;
  quizScreen.classList.remove("is-answered");
  quizSaid.textContent = "";
  // Any other type would say the answer before it is given.
  replayButton.hidden = !currentRound.reverse;
  replayButton.disabled = false;
  const endReviewBtn = document.querySelector("#end-review-quiz");
  if (endReviewBtn) {
    endReviewBtn.hidden = false;
    endReviewBtn.textContent = currentRound.isReview ? "提前結束複習" : "提前結束測驗";
    endReviewBtn.disabled = false;
  }

  const buttons = (question.options ?? []).map((option, position) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "quiz-option";
    const letter = document.createElement("span");
    letter.className = "quiz-option-letter";
    letter.textContent = letters[position];
    const text = document.createElement("span");
    text.className = "quiz-option-text";
    text.lang = currentRound.reverse ? "zh-Hant" : "en";
    renderOptionText(text, option.text, !currentRound.reverse);
    const spacer = document.createElement("span");
    spacer.className = "quiz-option-state-slot";
    button.append(letter, text, spacer);
    button.addEventListener("click", () => answerQuestion(currentRound, index, position));
    return button;
  });
  let spellingInput = null;
  if (spelling) {
    const form = document.createElement("form");
    form.className = "quiz-spelling-form";
    const input = document.createElement("input");
    input.className = "quiz-spelling-input";
    input.placeholder = "請輸入英文單字";
    input.setAttribute("aria-label", "英文拼寫");
    input.lang = "en";
    input.autocomplete = "off";
    input.autocapitalize = "off";
    input.setAttribute("autocorrect", "off");
    input.enterKeyHint = "done";
    input.spellcheck = false;
    input.required = true;
    input.maxLength = 200;
    const submit = document.createElement("button");
    submit.type = "submit";
    submit.className = "btn btn-primary btn-lg btn-block";
    submit.textContent = "送出答案";
    form.append(input, submit);
    form.onsubmit = event => {
      event.preventDefault();
      if (input.value.trim()) answerQuestion(currentRound, index, input.value);
    };
    buttons.push(form);
    spellingInput = input;
  }
  if (typesMeaning) {
    const form = meaningForm(currentRound, index);
    buttons.push(form);
    spellingInput = form.querySelector("input");
  }
  optionList.replaceChildren(...buttons);
  unsureButton.hidden = spelling;
  unsureButton.disabled = false;
  unsureButton.classList.remove("is-chosen");
  unsureButton.textContent = UNSURE_TEXT;
  // Keep compact 56px cards by default; only reserve extra card minHeight when a post-answer translation would exceed it.
  if (!spelling && question.options?.length) {
    // Fixed now, so that the space kept here is for the very text shown later.
    currentRound.optionNotes = question.options.map(option => optionNote(option, wordsById.get(option.wordId),
      senseCatalogCache.catalogByWord.get(option.wordId) ?? currentRound.senseCatalog?.words?.find(w => w.wordId === option.wordId),
      currentRound.reverse));
    currentRound.optionNotes.forEach((extra, i) => {
      if (!extra) return;
      const btn = buttons[i];
      const textEl = btn?.querySelector(".quiz-option-text");
      if (!btn || !textEl) return;
      const baseH = btn.getBoundingClientRect().height;
      const probe = document.createElement("span");
      probe.className = "quiz-option-translation";
      probe.lang = currentRound.reverse ? "en" : "zh-Hant";
      probe.textContent = extra;
      btn.classList.add("has-translation");
      textEl.append(probe);
      const neededH = Math.ceil(btn.getBoundingClientRect().height);
      probe.remove();
      btn.classList.remove("has-translation");
      // Never lower than before the answer either: the padding gets smaller then.
      if (neededH !== Math.ceil(baseH)) btn.style.minHeight = `${Math.max(baseH, neededH)}px`;
    });
  }
  currentRound.started = performance.now();
  window.scrollTo(0, 0);
  if (spellingInput) spellingInput.focus({ preventScroll: true });
  else questionMeaning.focus({ preventScroll: true });
  if (typesMeaning) fitTyping();
  if (currentRound.reverse) void play(question.english, null);
}

function meaningForm(currentRound, index) {
  const form = document.createElement("form");
  form.className = "quiz-spelling-form";
  const input = document.createElement("input");
  input.className = "quiz-spelling-input";
  input.placeholder = "請輸入中文意思";
  input.setAttribute("aria-label", "中文意思");
  input.lang = "zh-Hant";
  input.autocomplete = "off";
  input.setAttribute("autocorrect", "off");
  input.enterKeyHint = "done";
  input.spellcheck = false;
  input.required = true;
  input.maxLength = 200;
  const submit = document.createElement("button");
  submit.type = "submit";
  submit.className = "btn btn-primary btn-lg btn-block";
  submit.textContent = "送出答案";
  const hint = document.createElement("p");
  hint.className = "quiz-typing-hint";
  hint.setAttribute("role", "status");
  hint.hidden = true;
  form.append(input, submit, hint);
  // Enter picks the characters while an input method is open. Safari ends the composition
  // before this event and only keeps the old key code 229.
  input.addEventListener("keydown", event => {
    if (event.key === "Enter" && (event.isComposing || event.keyCode === 229)) event.preventDefault();
  });
  form.onsubmit = event => {
    event.preventDefault();
    if (!input.value.trim()) return;
    // The button can be tapped before the last characters are picked.
    hint.hidden = !/[\u3105-\u312f\u31a0-\u31bf]/u.test(input.value);
    if (!hint.hidden) hint.textContent = "還有注音沒選成國字，選好再送出。";
    else answerQuestion(currentRound, index, input.value);
  };
  return form;
}

// Phones draw the keyboard over the page. Then the word, the box and the button move
// together to the top of what is left.
function fitTyping() {
  const input = optionList.querySelector(".quiz-spelling-input"), view = window.visualViewport;
  // Some phones shrink the page instead, so remember how high it was without the keyboard.
  fitTyping.full = fitTyping.width === window.innerWidth ? Math.max(window.innerHeight, fitTyping.full) : window.innerHeight;
  fitTyping.width = window.innerWidth;
  const typing = !quizScreen.hidden && round?.answer === null && round.questions[round.index].skill === "meaning" &&
    document.activeElement === input && view && view.scale < 1.05 && view.height < fitTyping.full - 120;
  quizScreen.classList.toggle("is-typing", Boolean(typing));
  // 下一題 stays above a keyboard that is still open, or still closing.
  const covered = view && view.scale < 1.05 ? Math.max(0, window.innerHeight - view.offsetTop - view.height) : 0;
  quizScreen.style.setProperty("--keyboard", `${covered}px`);
  if (!typing) return;
  const top = document.querySelector(".quiz-prompt").getBoundingClientRect().top;
  const bottom = input.form.getBoundingClientRect().bottom;
  if (top < view.offsetTop || bottom > view.offsetTop + view.height) window.scrollBy(0, top - view.offsetTop - 4);
}
window.visualViewport?.addEventListener("resize", fitTyping);
window.visualViewport?.addEventListener("scroll", fitTyping);
window.addEventListener("resize", fitTyping);
optionList.addEventListener("focusin", () => requestAnimationFrame(fitTyping));
optionList.addEventListener("focusout", () => requestAnimationFrame(fitTyping));

// Local only, also in production: helps someone who heard nothing report why.
function renderSpeechLog() {
  const list = document.querySelector("#speech-log ol");
  if (!list) return;
  // iOS 26 and later keep "OS 18_x" in the user agent. Only Version/ is real.
  const real = navigator.userAgent.match(/Version\/([\d.]+)/)?.[1];
  const frozen = navigator.userAgent.match(/OS (\d+[_\d]*) like Mac/)?.[1].replaceAll("_", ".");
  const system = !frozen ? "" : real ? " · iOS " + real : ` · 系統標示 ${frozen}`;
  const mode = navigator.standalone || matchMedia("(display-mode: standalone)").matches ? "主畫面" : "瀏覽器";
  const errors = {blocked: "系統未允許自動播放", "not-allowed": "系統未允許自動播放",
    "no-start": "引擎沒有開始", "queue-stalled": "引擎卡住"};
  const rows = speechLog().map(row => {
    const parts = [new Date(row.at).toLocaleString("zh-TW", {hour12: false}), row.kind,
      row.reason === "timeout" ? (row.start == null && row.sound == null ? "沒有收到任何通知" : "沒有收到結束通知")
        : row.ok ? "引擎念完" : row.reason === "cancel" ? "中途停止" : row.reason === "muted" ? "中途靜音" : errors[row.error] ?? "播放失敗"];
    for (const [label, value] of [["開始", row.start], ["發聲", row.sound], ["結束", row.end]])
      parts.push(`${label} ${value ?? "—"}`);
    if (row.attempts > 1) parts.push(row.error ? `重試（${errors[row.error] ?? row.error}）` : "重試");
    if (row.backup) parts.push("備用發音");
    parts.push(row.tap ? "點擊時播放" : "自動播放");
    if (row.voices != null) parts.push(`語音 ${row.voices} 種`);
    return parts.join(" · ");
  });
  list.replaceChildren(...[`v${APP_VERSION} · ${mode}${system}`, ...rows].map(text => {
    const li = document.createElement("li");
    li.textContent = text;
    return li;
  }));
}

// DEV only. Keep timings in this page, without words, answers or identifiers.
const quizTimings = [];
function renderQuizTimings() {
  const details = document.querySelector("#quiz-timings");
  if (production || !details || !quizTimings.length) return;
  details.hidden = false;
  details.querySelector("ol").replaceChildren(...quizTimings.map(text => {
    const li = document.createElement("li");
    li.textContent = text;
    return li;
  }));
}

// Call right after advancing. The row is added once the new screen is painted.
function recordQuizTiming(index, timing, saved) {
  const labels = {end:"正常結束", idle:"偵測到停止", pending:"佇列未清", timeout:"沒收到結束通知，逾時換題",
    error:"播放失敗", muted:"靜音", prompt:"英選中"};
  const screen = round ? "新題" : "結算";
  const ms = value => value == null ? "—" : Math.round(value - timing.requested);
  requestAnimationFrame(() => setTimeout(() => {
    const painted = performance.now();
    // Another frame can take over the page's speech events.
    const frames = document.querySelectorAll("iframe").length;
    const parts = [`第 ${index+1} 題`, labels[timing.reason], `儲存 ${ms(saved)}`];
    if (timing.end != null) {
      parts.push(`開始通知 ${ms(timing.started)}`, `發聲 ${ms(timing.sound)}`);
      parts.push(timing.reason === "muted" ? `中途靜音 ${ms(timing.end)}`
        : `結束通知 ${timing.reason === "end" ? ms(timing.end) : "未收到"}`);
    }
    parts.push(`${screen}畫面 ${ms(painted)}`);
    if (timing.sound != null) parts.push(`發聲到${screen} ${Math.round(painted - timing.sound)}`);
    if (timing.attempts > 1) parts.push("曾重試");
    if (timing.flags?.length) parts.push("狀態 " + timing.flags.map(f => `${f.flag} ${ms(f.at)}`).join(" → "));
    if (timing.voices != null) parts.push(`語音 ${timing.voices} 種`);
    if (timing.voice) parts.push(timing.voice);
    if (timing.backup) parts.push("備用發音");
    if (timing.voices != null) parts.push(`內嵌頁框 ${frames}`);
    quizTimings.unshift(parts.join(" · "));
    quizTimings.length = Math.min(10, quizTimings.length);
    if (!document.querySelector("#settings-screen").hidden) renderQuizTimings();
  }));
}

function loadSummary(finished, activeEngine) {
  finished.finishPromise = activeEngine.finish(finished.id).then(async summary => {
    // Rounds by sense already read the levels of the word card.
    if (!finished.senseMode) try {
      summary = raiseSummary(summary, masteredOnCard(activeBank, await senseEngine().snapshot()));
    } catch (error) {
      reportSenseReadError("整理複習結果", error);
    }
    finished.summary = summary;
    return summary;
  }).catch(err => {
    console.warn("載入結算摘要失敗：", err);
    return null;
  });
}

const bankSkips = skipped => skipped?.filter(s => s.reason === BANK_CHANGED).length ?? 0;

// Later questions may be gone too. The next question on screen says so.
function adoptReview(target, {questions, skipped, initial}) {
  target.newSkips = (target.newSkips ?? 0) + bankSkips(skipped) - bankSkips(target.skipped);
  Object.assign(target, {questions, skipped, initial});
}

// Another tab went further in this same round. What is stored there is right, so
// this page stops, and continuing reads it again.
function stopStaleQuiz() {
  const {mixed} = round;
  discardRound();
  if (mixed) showHome();
  else showUnitDetail();
  const target = mixed ? mixError : quizError;
  target.textContent = "這一輪已在其他分頁往下作答，這一頁已停止，剛才的選擇沒有記錄。還沒做完的話，可以按「繼續上次測驗」接著做。";
  target.hidden = false;
  target.scrollIntoView({block: "nearest"});
}

// The bank changed this question while it was on screen, so the answer was not
// recorded. `next` is the stored review without it, or null when nothing is left.
async function skipChanged(currentRound, next, dropped) {
  stopSpeech();
  invalidateReviewReminder();
  if (round !== currentRound) return;
  const {index, isReview, fromHome, mixed} = round;
  const gone = new Set(dropped ?? [round.questions[index].id]);
  if (!isReview) {
    const plan = {...round.plan, questions: round.questions.filter(q => !gone.has(q.id))};
    const kept = await engine().trimQuiz(plan, {answered: index, dropped: [...gone]})
      .catch(error => { console.warn("無法保存測驗進度：", error); return "gone"; });
    if (round !== currentRound) return;
    if (kept === "stale") return stopStaleQuiz();
    round.plan = plan;
    if (kept === "gone" && round.held) quizUnsaved.hidden = false;
  }
  if (isReview) {
    if (next) adoptReview(round, next);
    else round.questions = [];
  } else {
    round.newSkips = gone.size;
    round.bankSkipped = (round.bankSkipped ?? 0) + gone.size;
    round.questions = round.questions.filter(q => !gone.has(q.id));
  }
  round.answer = null;
  if (index < round.questions.length) {
    showQuestion();
    return;
  }
  const completed = round;
  if (index) {
    if (isReview) loadSummary(completed, completed.senseMode ? senseEngine() : engine());
    discardRound();
    return showResults(completed);
  }
  discardRound();
  if (isReview && !fromHome) {
    void showReview()?.then(() => { if (!reviewScreen.hidden) reviewFailure(Error(ALL_CHANGED)); });
    return;
  }
  if (isReview || mixed) showHome();
  else showUnitDetail();
  const target = isReview ? homeReviewError : mixed ? mixError : quizError;
  // Drawing the review card clears its message.
  void (isReview ? refreshReviewReminder({force: true}) : Promise.resolve()).then(() => {
    if (isReview) homeReviewCard.hidden = false;
    target.textContent = ALL_CHANGED;
    target.hidden = false;
  });
}
const ALL_CHANGED = "題庫已更新，這一輪的題目都變了，已結束。沒有記錄作答，請重新開始。";

async function answerQuestion(currentRound, index, position) {
  if (round !== currentRound || round.index !== index || round.answer !== null) return;
  const question = round.questions[index];
  const typesMeaning = question.skill === "meaning";
  const spelling = question.skill === "spelling";
  if ((spelling || typesMeaning) && typeof position !== "string" && !(typesMeaning && position === UNSURE)) return;
  if (currentRound.reverse) endPromptRetries();
  const speech = currentRound.reverse ? null : startSpeech(question.english, false, true);
  const buttons = optionList.children;
  const controls = optionList.querySelectorAll("button,input");
  const clicked = performance.now();
  const elapsedMs = clicked - round.started;
  round.answer = "saving";
  for (const control of controls) control.disabled = true;
  unsureButton.disabled = true;
  replayButton.disabled = true;
  let event;
  try {
    if (round.isReview) {
      const activeEngine = round.senseMode ? senseEngine() : engine();
      const next = await activeEngine.submit(question.id, position,
        {elapsedMs, alias: aliases.get(question.wordId), keepSpelling: production, kinds: sheetKinds, bank: activeBank});
      if (!next || next.answers.length === index) return skipChanged(currentRound, next);
      adoptReview(currentRound, next);
      event = next.answers.at(-1);
      if (next.status === "completed") {
        // Start finish() in parallel with speech/feedback so the final question never stalls.
        loadSummary(currentRound, activeEngine);
      }
    } else {
      const unitId = question.unitId;
      const score = round.scores.get(unitId) ?? {unitId, totalQuestions: 0, correctCount: 0};
      const id = scoreId(round, unitId);
      // A typed meaning can fit any sense of the word, so the word's engine stores it in every round.
      const activeEngine = round.senseMode && !typesMeaning ? senseEngine() : engine();
      const result = await activeEngine.quiz(question, position, {
        sessionId: round.id, elapsedMs, alias: aliases.get(question.wordId),
        // A typed meaning can fit a sense of another row with the same spelling.
        ...(typesMeaning && {alias: undefined, aliasOf: id => aliases.get(id)}),
        upload: production && question.skill !== "context-sense",
        kinds: sheetKinds,
        keep: {plan: round.plan, held: round.held === true, index},
        mode: round.adaptive
          ? "自適應"
          : round.meaningMode
            ? (round.mixed ? "多單元 · 填中文" : "填中文")
          : round.spellingMode
            ? (round.mixed ? "多單元 · 拼字" : "拼字")
            : (round.advanced ? "進階" : round.mixed ? "多單元" : "基礎") + (round.reverse ? " · 英選中" : ""),
      }, {...score, id});
      // Another tab has corrected an earlier answer of this round. Only a typed meaning can be.
      if ((typesMeaning || round.adaptive) && result.answers?.length === index && result.answers.some((e, i) => e.isCorrect !== currentRound.events[i]?.isCorrect))
        Object.assign(currentRound, tally(currentRound.plan, result.answers));
      currentRound.scores.set(unitId, result.snapshot);
      if (result.kept) currentRound.held = true;
      if (round === currentRound) quizUnsaved.hidden = result.kept || index + 1 === currentRound.questions.length;
      event = result.event;
    }
  } catch (error) {
    stopSpeech();
    if (round !== currentRound) return;
    if (error.code === "quiz-moved") return stopStaleQuiz();
    if (error.code === "bank-changed") return skipChanged(currentRound, null, error.dropped);
    const warning = document.querySelector("#answer-error");
    warning.hidden = false;
    warning.textContent = "無法確認作答進度，請重新開啟核對。" + error.message;
    return;
  }
  showQueue();
  flushEvents();
  if (event && Array.isArray(currentRound.events)) currentRound.events.push(event);
  if (!currentRound.isReview || !event.isCorrect) void refreshStudyCache();
  if (!currentRound.senseMode || typesMeaning) senseSyncDue = true;
  invalidateReviewReminder();
  if (round !== currentRound) return;
  const {isCorrect, correct: correctPosition} = event;
  round.answer = isCorrect ? "correct" : "wrong";
  progressBar.value = index + 1;
  if (typesMeaning) return showMeaningResult(currentRound, index, event);
  if (spelling) {
    const feedback = document.createElement("div");
    feedback.className = `quiz-spelling-feedback ${isCorrect ? "is-correct" : "is-wrong"}`;
    feedback.setAttribute("role", "status");
    const icon = isCorrect ? checkIcon("quiz-option-state") : crossIcon("quiz-option-state");
    const body = document.createElement("div");
    body.className = "quiz-spelling-feedback-body";
    const answerLine = document.createElement("strong");
    answerLine.lang = "en";
    answerLine.textContent = (isCorrect ? "正確 · " : "正確答案：") + event.correctAnswer;
    body.append(answerLine);
    if (!isCorrect && event.userAnswer) {
      const yours = document.createElement("span");
      yours.className = "quiz-spelling-yours";
      yours.lang = "en";
      yours.textContent = `你的作答：${event.userAnswer}`;
      body.append(yours);
    }
    feedback.append(icon, body);
    optionList.append(feedback);
  } else {
    buttons[correctPosition].classList.add("is-correct");
    buttons[correctPosition].dataset.state = "correct";
    const okSlot = buttons[correctPosition].querySelector(".quiz-option-state-slot");
    if (okSlot) {
      okSlot.setAttribute("aria-label", "正確");
      okSlot.replaceChildren(checkIcon("quiz-option-state"));
    }
  }
  if (currentRound.reverse) {
    if (isCorrect) {
      const saved = performance.now();
      round.timer = window.setTimeout(() => {
        if (round !== currentRound || round.index !== index) return;
        advanceQuestion();
        if (!production) recordQuizTiming(index, {requested: clicked, reason: "prompt"}, saved);
      }, 400);
    }
  } else {
    const saved = performance.now();
    void finishSpeech(speech, isCorrect ? () => {
      if (round !== currentRound || round.index !== index) return;
      advanceQuestion();
      if (!production) recordQuizTiming(index, speech.timing, saved);
    } : null);
  }
  if (isCorrect) {
    if (event.first || !round.isReview) round.correctCount++;
    return;
  }
  if (event.first || !round.isReview) {
    round.mistakes.push(missedQuestion(question, event));
  }
  if (!spelling) {
    if (event.unsure) {
      unsureButton.classList.add("is-chosen");
      unsureButton.textContent = `${UNSURE_TEXT} · 已標示正確答案`;
    } else {
      buttons[position].classList.add("is-wrong");
      buttons[position].dataset.state = "wrong";
      const errSlot = buttons[position].querySelector(".quiz-option-state-slot");
      if (errSlot) {
        errSlot.setAttribute("aria-label", "答錯");
        errSlot.replaceChildren(crossIcon("quiz-option-state"));
      }
    }
    currentRound.optionNotes.forEach((extra, i) => {
      if (!extra) return;
      buttons[i].classList.add("has-translation");
      const translation = document.createElement("span");
      translation.className = "quiz-option-translation";
      translation.lang = currentRound.reverse ? "en" : "zh-Hant";
      translation.textContent = extra;
      buttons[i].querySelector(".quiz-option-text").append(translation);
    });
  }
  const otherSensesEl = document.querySelector("#quiz-other-senses");
  if (currentRound.adaptive || currentRound.senseMode) {
    const cw = currentRound.senseCatalog?.words?.find(w => w.wordId === question.wordId)
      ?? senseCatalogCache.catalogByWord.get(question.wordId);
    const currentSenseId = event.evidence?.senseId ?? question.senseId;
    if (otherSensesEl && cw?.kind === "word" && cw.senses.length > 1) {
      const others = cw.senses.filter(s => s.senseId !== currentSenseId);
      if (others.length) {
        otherSensesEl.textContent = `${question.english} 也有：${others.map(s => `${s.pos} ${s.meaningZh}`).join("；")}`;
        otherSensesEl.hidden = false;
      }
    }
    renderSenseExample(cw, currentSenseId);
  }
  replayButton.hidden = replayButton.disabled = false;
  nextButton.hidden = false;
  nextButton.focus({ preventScroll: true });
}

function renderSenseExample(cw, senseId) {
  const box = document.querySelector("#quiz-sense-example");
  if (!box || cw?.kind !== "word" || !senseId) return;
  const ex = mergedSenseExamples(cw, senseId)[0];
  if (!ex?.sentence) return;
  const nodes = [];
  const en = document.createElement("p");
  en.className = "quiz-sense-example-en";
  en.lang = "en";
  en.textContent = ex.sentence;
  nodes.push(en);
  if (ex.translation) {
    const zh = document.createElement("p");
    zh.className = "quiz-sense-example-zh";
    zh.lang = "zh-Hant";
    zh.textContent = ex.translation;
    nodes.push(zh);
  }
  if (ex.reviewed === false) {
    const tag = document.createElement("span");
    tag.className = "badge badge-neutral quiz-sense-example-tag";
    tag.textContent = "例句未核對";
    nodes.push(tag);
  }
  box.replaceChildren(...nodes);
  box.hidden = false;
}

// A list of "part of speech + meaning".
function meaningList(title, senses) {
  const box = document.createElement("div");
  box.className = "quiz-meanings";
  const heading = document.createElement("p");
  heading.className = "quiz-meanings-title";
  heading.textContent = title;
  const list = document.createElement("ul");
  list.append(...senses.map(sense => {
    const li = document.createElement("li");
    li.append(...meaningText(sense));
    return li;
  }));
  box.append(heading, list);
  return box;
}
function meaningText({pos, meaning}) {
  if (!meaningPos(pos)) return [meaning];
  const label = document.createElement("span");
  label.className = "quiz-meaning-pos";
  label.lang = "en";
  label.textContent = pos;
  return [label, meaning];
}

// Right or wrong, it stays until the learner presses 下一題.
function showMeaningResult(currentRound, index, event) {
  const question = currentRound.questions[index];
  const others = otherMeanings(question, event);
  const hit = {pos: event.partOfSpeech, meaning: event.meaning};
  const render = (event, extra) => {
    const {isCorrect} = event;
    const feedback = document.createElement("div");
    feedback.className = `quiz-spelling-feedback ${isCorrect ? "is-correct" : "is-wrong"}`;
    const body = document.createElement("div");
    body.className = "quiz-spelling-feedback-body";
    const line = document.createElement("strong");
    const target = {pos: event.partOfSpeech, meaning: event.meaning};
    line.append(...(isCorrect ? [event.claimed ? "已改成答對：" : "答對了：", ...meaningText(target)] : [event.unsure ? "不確定，算答錯" : "答錯了"]));
    body.append(line);
    if (!event.unsure) {
      const yours = document.createElement("span");
      yours.className = "quiz-spelling-yours";
      yours.textContent = `你的作答：${event.userAnswer}`;
      body.append(yours);
    }
    feedback.append(isCorrect ? checkIcon("quiz-option-state") : crossIcon("quiz-option-state"), body);
    optionList.replaceChildren(feedback, ...extra);
    showSenseExample(event);
    // Said before the focus moves to 下一題.
    const list = [...extra[0]?.querySelectorAll("li") ?? []].map(li => li.textContent).join("、");
    quizSaid.textContent = `${line.textContent}。${list && `${extra[0].querySelector("p").textContent}：${list}。`}`;
  };
  const wait = answer => {
    round.answer = answer;
    replayButton.hidden = replayButton.disabled = false;
    nextButton.hidden = nextButton.disabled = false;
    nextButton.focus({ preventScroll: true });
    fitTyping();
    // Large text or a small screen can leave the answer behind the bar. Moves once, or not at all.
    const shown = optionList.firstElementChild.getBoundingClientRect();
    const hidden = shown.bottom + 8 - nextButton.parentElement.getBoundingClientRect().top;
    if (hidden > 0) window.scrollBy(0, Math.min(hidden, shown.top - 8));
  };
  unsureButton.hidden = true;
  quizScreen.classList.remove("is-typing");
  quizScreen.classList.add("is-answered");
  window.scrollTo(0, 0);
  if (event.isCorrect) {
    currentRound.correctCount++;
    render(event, others.length ? [meaningList("其他意思", others)] : []);
    wait("read");
    return;
  }
  currentRound.mistakes.push(missedQuestion(question, event));
  // In bank order, so that no meaning looks like the only right one.
  const all = question.targets.filter(t => (t.wordId === event.wordId && t.pos === hit.pos && t.meaning === hit.meaning) || others.includes(t));
  const extra = [meaningList(all.length > 1 ? "這些意思都算對" : "正確意思", all)];
  if (!event.unsure) {
    currentRound.appeal = event.id;
    const box = document.createElement("div");
    box.className = "quiz-claim-choices";
    const button = (content, action) => {
      const el = document.createElement("button");
      el.type = "button";
      el.className = "btn btn-tinted btn-block";
      el.append(...content);
      el.addEventListener("click", action);
      return el;
    };
    const claim = target => void claimRight(currentRound, index, target, box, revised => {
      render(revised, others.length ? [meaningList("其他意思", otherMeanings(question, revised))] : []);
      wait("read");
    });
    box.append(button(["我其實答對了"], () => {
      if (all.length === 1) return claim(all[0]);
      const ask = document.createElement("p");
      ask.className = "quiz-meanings-title";
      ask.textContent = "你剛才寫的是哪一個意思？";
      box.replaceChildren(ask, ...all.map(t => button(meaningText(t), () => claim(t))));
      box.querySelector("button").focus({ preventScroll: true });
    }));
    extra.push(box);
  }
  render(event, extra);
  wait("wrong");
}

// Replaces the stored miss. Until that is done the page neither moves on nor takes a second tap.
async function claimRight(currentRound, index, target, box, done) {
  if (round !== currentRound || round.index !== index || round.answer !== "wrong") return;
  const question = round.questions[index], controls = [...box.querySelectorAll("button"), nextButton];
  const warning = document.querySelector("#answer-error");
  const say = text => { warning.hidden = false; warning.textContent = text; };
  warning.hidden = true;
  round.answer = "saving";
  for (const control of controls) control.disabled = true;
  // Of this question alone: the next one starts over.
  let unfinished = false;
  const claim = () => engine().claimMeaning(question, question.targets.indexOf(target), {
    sessionId: currentRound.id, resultId: scoreId(currentRound, question.unitId), aliasOf: id => aliases.get(id)});
  const store = async () => {
    try { return await claim(); }
    // Stored as right, but the study record is not. The second call finishes that.
    catch (error) { if (error.code !== "revision-unfinished") throw error; }
    unfinished = true;
    return claim();
  };
  const attempt = async () => {
    currentRound.claiming = store();
    try {
      const event = await currentRound.claiming;
      Object.assign(currentRound, tally(currentRound.plan, currentRound.events.map(e => e.id === event.id ? event : e)));
      warning.hidden = true;
      showQueue();
      void refreshStudyCache();
      invalidateReviewReminder();
      if (round !== currentRound) return;
      round.answer = "correct";
      done(event);
    } catch (error) {
      if (round !== currentRound) return;
      if (unfinished) {
        // Neither a miss nor finished: the next question has to wait for the score.
        const again = document.createElement("button");
        again.type = "button";
        again.className = "btn btn-tinted btn-block";
        again.textContent = "再試一次";
        again.addEventListener("click", () => { again.disabled = true; void attempt(); });
        box.replaceChildren(again);
        again.focus({ preventScroll: true });
        return say("已經改成答對，但成績還沒存好。請按「再試一次」，存好後才能進下一題。");
      }
      round.answer = "wrong";
      nextButton.disabled = false;
      if (error.code === "appeal-closed") {
        box.remove();
        nextButton.focus({ preventScroll: true });
        return say("這一題已經不能改判，仍算答錯。離開太久，或在其他分頁往下作答後，就不能再改。");
      }
      for (const control of controls) control.disabled = false;
      say("沒有改成答對，這一題仍算答錯。" + error.message);
    }
  };
  await attempt();
}

// Moving on makes the answer final, so that it can be uploaded.
function settleAppeal({appeal, claiming}) {
  if (!appeal) return;
  void Promise.resolve(claiming).catch(() => {}).then(() => closeAppeal(appeal)).then(flushEvents)
    .catch(error => console.warn("無法送出作答紀錄，稍後會再試：", error));
}

// The example of the sense that was answered, if the bank has one.
function showSenseExample({wordId, partOfSpeech, meaning}) {
  const word = senseCatalogCache.catalogByWord.get(wordId);
  const sense = word?.senses.find(s => s.pos === partOfSpeech && normalizeGloss(s.meaningZh) === normalizeGloss(meaning));
  renderSenseExample(word, sense?.senseId);
}

const showsTypedMeaning = () => round?.questions[round.index].skill === "meaning" && round.answer !== null;
const waitsForNext = () => round?.answer === "wrong" || round?.answer === "read";

// Only a question that waits for the user can be replayed.
function replayQuestion() {
  if (!round || !(waitsForNext() || (round.answer === null && round.reverse))) return;
  void replaySpeech(round.questions[round.index].english);
}

function advanceQuestion() {
  stopSpeech();
  settleAppeal(round);
  round.appeal = round.claiming = null;
  window.clearTimeout(round.timer);
  round.timer = null;
  round.index++;
  round.answer = null;
  if (round.index === round.questions.length) {
    const completed = round;
    discardRound();
    showResults(completed);
  } else {
    showQuestion();
  }
}

let adaptiveSummarySeq = 0;

function showResults(completed) {
  const { unitId, isReview, advanced, questions, correctCount, mistakes } = completed;
  const total = completed.initial ?? questions.length;
  const accuracy = correctCount / total;
  const passed = !isReview && !advanced && correctCount * 100 >= total * 96;

  const left = isReview ? bankSkips(completed.skipped) : completed.bankSkipped ?? 0;
  const leftOut = document.querySelector("#result-skipped");
  leftOut.hidden = !left;
  leftOut.textContent = left ? `題庫已更新，本輪略過 ${left} 題內容有變的題目。這些題目沒有記錄作答，也不計入本輪成績。` : "";
  if (!left && completed.leftOut?.length) renderLeftOut(leftOut, "", completed.leftOut);

  lastMix = completed.mixed;
  lastMixLimit = completed.mixLimit ?? null;
  document.querySelector("#retry-quiz").hidden = completed.mode === "daily";
  lastResultWasReview = isReview;
  lastResultFromHome = Boolean(completed.fromHome);
  lastResultWasAdvanced = advanced;
  lastResultMistakeWordIds = !isReview
    ? [...new Set(mistakes.map(m => m.wordId).filter(Boolean))]
    : [];
  lastResultTargets = isReview ? [] : [...new Map(mistakes.filter(m => m.wordId && m.event).map(({wordId, english, event, senseId}) => {
    const {meaning, partOfSpeech} = event;
    return [senseId ?? JSON.stringify([wordId, partOfSpeech, meaning]), {wordId, english, meaning, partOfSpeech, senseId, event}];
  })).values()];

  document.querySelector("#result-title").textContent = isReview ? "智慧複習完成"
    : completed.adaptive ? "智慧測驗完成"
    : completed.spellingMode ? "拼字測驗完成"
    : completed.meaningMode ? "填中文測驗完成"
    : advanced ? "進階學測型測驗完成" : "測驗完成";

  const scheduleSection = document.querySelector("#result-schedule-section");
  const scheduleList = document.querySelector("#result-schedule-list");
  function renderReviewSummary(summary) {
    if (!isReview) return;
    if (!summary) {
      document.querySelector("#result-unit").textContent = "正在整理本輪複習統計…";
      scheduleList.replaceChildren();
      scheduleSection.hidden = true;
      return;
    }
    let unmasteredCount = 0;
    if (summary.unmastered) {
      unmasteredCount = summary.unmastered.length;
    } else {
      const bySense = new Map();
      for (const target of summary.targets ?? []) {
        const key = target.senseId ?? target.wordId;
        bySense.set(key, Math.min(bySense.get(key) ?? 3, target.level));
      }
      unmasteredCount = [...bySense.values()].filter(lv => lv < 3).length;
    }
    document.querySelector("#result-unit").textContent =
      `首次作答 · 重測 ${summary.retests} 次 · 尚未掌握 ${unmasteredCount} 個`;
    if (summary.targets?.length) {
      const scheduleRows = summary.targets.map(target => {
        const li = document.createElement("li");
        li.className = "result-schedule-row";
        const left = document.createElement("div");
        left.className = "result-schedule-main";
        const wordEl = document.createElement("strong");
        wordEl.lang = "en";
        wordEl.textContent = wordsById.get(target.wordId)?.english ?? target.wordId;
        const skillEl = document.createElement("span");
        skillEl.className = "result-schedule-skill";
        skillEl.textContent = SKILL_LABELS[target.skill] ?? target.skill;
        left.append(wordEl, skillEl);

        const right = document.createElement("div");
        right.className = "result-schedule-meta";
        right.append(createMasteryBadge(target.level));
        li.append(left, right);
        return li;
      });
      scheduleList.replaceChildren(...scheduleRows);
      scheduleSection.hidden = false;
    } else {
      scheduleList.replaceChildren();
      scheduleSection.hidden = true;
    }
  }

  if (isReview) {
    renderReviewSummary(completed.summary ?? null);
    if (!completed.summary && completed.finishPromise) {
      void completed.finishPromise.then(summary => {
        if (!resultScreen.hidden && summary) renderReviewSummary(summary);
      });
    }
  } else if (completed.adaptive) {
    const mix = completed.mix;
    const parts = [`${numberFormat.format(total)} 題`];
    if (mix?.new > 0) parts.push(`第一次練 ${numberFormat.format(mix.new)}`);
    if (mix?.strengthen > 0) parts.push(`待加強 ${numberFormat.format(mix.strengthen)}`);
    if (mix?.consolidate > 0) parts.push(`鞏固中 ${numberFormat.format(mix.consolidate)}`);
    if (mix?.check > 0) parts.push(`抽查 ${numberFormat.format(mix.check)}`);
    document.querySelector("#result-unit").textContent = parts.join(" · ");
    scheduleList.replaceChildren();
    scheduleSection.hidden = true;
  } else {
    document.querySelector("#result-unit").textContent = lastMix
      ? lastMix.flatMap(id => {
          const score = completed.scores.get(id);
          return score ? [`${unitNames.get(id)} ${score.correctCount}/${score.totalQuestions}`] : [];
        }).join(" · ")
      : unitNames.get(unitId);
    scheduleList.replaceChildren();
    scheduleSection.hidden = true;
  }
  resultBack.textContent = isReview ? (lastResultFromHome ? "返回首頁" : "返回錯題本") : "返回單元";
  document.querySelector("#correct-total").textContent = `${correctCount} / ${total}`;
  const unsureCount = mistakes.filter(m => m.unsure).length;
  document.querySelector("#wrong-total").textContent = mistakes.length - unsureCount;
  document.querySelector("#unsure-total").textContent = unsureCount;
  document.querySelector("#unsure-total-item").hidden = !unsureCount;
  const missedLabel = !unsureCount ? "答錯" : unsureCount === mistakes.length ? UNSURE_TEXT : `答錯或${UNSURE_TEXT}`;
  document.querySelector("#accuracy").textContent = accuracyFormat.format(accuracy);

  const ring = document.querySelector("#accuracy-ring-fill");
  const circumference = 2 * Math.PI * 52;
  ring.setAttribute("stroke-dasharray", circumference.toFixed(2));
  ring.setAttribute("stroke-dashoffset", (circumference * (1 - accuracy)).toFixed(2));
  ring.classList.toggle("is-pass", passed || accuracy === 1);

  const guide = document.querySelector("#result-review-guide");
  const guideError = document.querySelector("#result-guide-error");
  if (guide) {
    guideError.hidden = true;
    guideError.textContent = "";
    if (!isReview && lastResultMistakeWordIds.length > 0) {
      document.querySelector("#result-guide-title").textContent =
        `本次有 ${numberFormat.format(lastResultMistakeWordIds.length)} 個單字${missedLabel}`;
      guide.hidden = false;
    } else {
      guide.hidden = true;
    }
  }

  const mistakeItem = ({ english, meaning, partOfSpeech, unsure }) => {
    const item = document.createElement("li");
    const word = document.createElement("strong");
    word.lang = "en";
    word.textContent = english;
    const definition = document.createElement("span");
    const pos = partOfSpeech ? String(partOfSpeech).trim() : "";
    const rawMeaning = String(meaning ?? "");
    definition.textContent = pos && !rawMeaning.startsWith(pos + " ") ? `${pos} ${rawMeaning}` : rawMeaning;
    item.append(word, definition);
    if (unsure) {
      const tag = document.createElement("span");
      tag.className = "mistake-unsure-tag";
      tag.textContent = UNSURE_TEXT;
      item.append(tag);
    }
    return item;
  };
  // Display only: wrong answers first, then unsure ones, each in the order they happened.
  for (const [group, title, list, label, unsure] of [
    ["#wrong-group", "#mistakes-title", "#mistake-list", "答錯", false],
    ["#unsure-group", "#unsure-title", "#unsure-list", UNSURE_TEXT, true]
  ]) {
    const items = mistakes.filter(m => Boolean(m.unsure) === unsure).map(mistakeItem);
    document.querySelector(title).textContent = `本輪${label}的單字（${numberFormat.format(items.length)}）`;
    document.querySelector(list).replaceChildren(...items);
    document.querySelector(group).hidden = items.length === 0;
  }
  document.querySelector("#no-mistakes").hidden = true;
  const mistakesSection = document.querySelector("#result-mistakes-section");
  if (mistakesSection) mistakesSection.hidden = mistakes.length === 0;

  const adaptiveSection = document.querySelector("#result-adaptive-section");
  const adaptiveList = document.querySelector("#result-adaptive-list");
  const adaptiveNote = document.querySelector("#result-adaptive-note");
  const summaryToken = ++adaptiveSummarySeq;
  if (adaptiveSection) {
    adaptiveSection.hidden = true;
    if (adaptiveList) { adaptiveList.replaceChildren(); adaptiveList.hidden = true; }
    if (adaptiveNote) { adaptiveNote.textContent = ""; adaptiveNote.hidden = true; }
  }

  showScreen(resultScreen);
  invalidateReviewReminder();
  void refreshReviewReminder({ force: true });
  window.scrollTo(0, 0);
  document.querySelector("#result-title").focus({ preventScroll: true });

  if (adaptiveSection && completed.adaptive && completed.events?.length) {
    void senseEngine().adaptiveSummary(completed.events).then(summary => {
      if (summaryToken !== adaptiveSummarySeq || resultScreen.hidden) return;
      const catalogWords = completed.senseCatalog?.words ?? [...senseCatalogCache.catalogByWord.values()];
      const senseLookup = new Map();
      for (const cw of catalogWords) {
        for (const s of cw.senses ?? []) {
          senseLookup.set(s.senseId, { wordId: cw.wordId, pos: s.pos, meaningZh: s.meaningZh });
        }
      }
      const changed = [
        ...(summary.up ?? []).map(r => ({ ...r, dir: "up" })),
        ...(summary.down ?? []).map(r => ({ ...r, dir: "down" })),
      ];
      if (changed.length) {
        const rows = changed.map(row => {
          const li = document.createElement("li");
          li.className = "result-adaptive-row";
          const left = document.createElement("div");
          left.className = "result-adaptive-main";
          const wordEl = document.createElement("strong");
          wordEl.lang = "en";
          wordEl.textContent = wordsById.get(row.wordId)?.english ?? row.wordId;
          const info = senseLookup.get(row.senseId);
          const senseEl = document.createElement("span");
          senseEl.className = "result-adaptive-sense";
          senseEl.textContent = info ? `${info.pos} ${info.meaningZh}` : "";
          left.append(wordEl, senseEl);
          const delta = document.createElement("span");
          delta.className = `result-adaptive-delta is-${row.dir}`;
          delta.textContent = `Lv${row.from} → Lv${row.to}`;
          li.append(left, delta);
          return li;
        });
        adaptiveList.replaceChildren(...rows);
        adaptiveList.hidden = false;
        if (summary.same?.length > 0) {
          adaptiveNote.textContent = `其餘 ${numberFormat.format(summary.same.length)} 個詞義等級不變`;
          adaptiveNote.hidden = false;
        } else {
          adaptiveNote.hidden = true;
        }
      } else {
        adaptiveList.replaceChildren();
        adaptiveList.hidden = true;
        adaptiveNote.textContent = "等級沒有變化。答對過就是鞏固中，在 3 個不同的日子各答對一次就是已掌握。";
        adaptiveNote.hidden = false;
      }
      adaptiveSection.hidden = false;
    }).catch(() => {
      if (summaryToken === adaptiveSummarySeq && adaptiveSection) adaptiveSection.hidden = true;
    });
  }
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
  studyCache = snapshot.history;
  return snapshot;
}

async function refreshStudyCache({ render = true } = {}) {
  if (!activeBank) return;
  try {
    const snapshot = await learning().studySnapshot();
    requireRevision(snapshot.revision);
    for (const row of snapshot.history.mistakes) {
      row.unitId = wordsById.get(row.wordId)?.unitId ?? row.unitId;
    }
    studyCache = snapshot.history;
    if (render && !home.hidden) renderHome(activeBank.units, activeBank.words);
  } catch {
    // Keep last valid cache if snapshot cannot be read right now.
  }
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

const REVIEW_MODES = {
  daily: {label: "今日建議複習"},
  drill: {label: "本次錯題加強"},
  smart: { index: "0", label: "錯題智慧複習", cta: "開始錯題智慧複習", desc: "依掌握度安排練習，自動挑選需要加強的方向。" },
  weak: { index: "1", label: "弱點特訓", cta: "開始弱點特訓", desc: "集中強化近期錯誤率高、掌握度低與容易混淆的單字。" },
  study: { index: "2", label: "錯題學習", cta: "開始錯題學習", desc: "以單字卡重新複習曾答錯的單字，不影響掌握度。" },
  custom: { index: "3", label: "自訂複習", cta: "開始自訂複習", desc: "自由篩選題型、單元、掌握程度與每輪題數進行練習。" },
};

function createReviewRow(record) {
  const {word, mistake} = record;
  const item = document.createElement("li");
  item.className = "review-card";

  const main = document.createElement("div");
  main.className = "review-card-main";

  const useSense = Boolean(reviewReport?.senseReport?.enabled);
  const senseCard = reviewReport?.senseCards?.get(record.wordId);
  const catalogWord = reviewReport?.senseCatalogByWord?.get(record.wordId)
    ?? senseCatalogCache.catalogByWord.get(record.wordId);
  const view = catalogWord ? senseView(catalogWord, reviewReport?.senseStates ?? senseCatalogCache.states) : null;
  const isPolySenseCard = Boolean(useSense && senseCard?.items?.length && view?.isPolysemous);

  const titleRow = document.createElement("div");
  titleRow.className = "review-card-title";
  const title = document.createElement("h3");
  title.lang = word ? "en" : "zh-Hant";
  // The button's own box is the word, its tap area covers everything in `head`.
  const openButton = document.createElement("button");
  openButton.type = "button";
  openButton.className = "review-word-btn";
  openButton.textContent = word?.english ?? "題庫單字缺失";
  openButton.setAttribute("aria-describedby", "review-word-hint");
  openButton.disabled = !word;
  openButton.addEventListener("click", () => void studyFromList(record.wordId));
  title.append(openButton);
  titleRow.append(title);

  if (!useSense) {
    titleRow.append(createMasteryBadge(record.level));
  }
  if (isPolySenseCard) {
    const polyBadge = document.createElement("span");
    polyBadge.className = "badge badge-neutral review-poly-badge";
    polyBadge.textContent = `${view.total} 義中錯 ${senseCard.items.length} 義`;
    titleRow.append(polyBadge);
  } else if (record.everWrong) {
    const count = document.createElement("span");
    count.className = "badge badge-neutral";
    count.textContent = `錯 ${record.missCount} 次` + (mistake?.familiar ? " · 已熟悉" : "");
    titleRow.append(count);
  }
  const meaning = document.createElement("p");
  meaning.className = "review-meaning";
  meaning.textContent = `${word.partOfSpeech} · ${word.chineseMeanings.join("；")}`;

  const metadata = document.createElement("div");
  metadata.className = "review-meta";
  const unit = document.createElement("span");
  unit.textContent = unitNames.get(word.unitId) ?? word.unitId;
  metadata.append(unit);
  if (record.untested) {
    const tag = document.createElement("span");
    tag.className = "review-meta-tag";
    tag.textContent = "尚未測驗";
    metadata.append(tag);
  } else if (record.assessment === "insufficient" && record.level < 3) {
    const tag = document.createElement("span");
    tag.className = "review-meta-tag";
    tag.textContent = "證據不足";
    metadata.append(tag);
  }
  if (!record.complete) {
    const tag = document.createElement("span");
    tag.className = "review-meta-tag is-warn";
    tag.textContent = "部分方向不可評估";
    metadata.append(tag);
  }
  if (mistake) {
    const latest = document.createElement("time");
    latest.dateTime = mistake.lastMissedAt;
    latest.textContent = `最近未答對 ${dateFormat.format(new Date(mistake.lastMissedAt))}`;
    metadata.append(latest);
  }
  const head = document.createElement("div");
  head.className = "review-card-head";
  head.append(titleRow, ...(isPolySenseCard ? [] : [meaning]), metadata, makeIcon(["M9 18l6-6-6-6"], "review-word-chevron"));
  main.append(head);

  if (senseCard?.items?.length) {
    const indexBySenseId = new Map((view?.senses ?? []).map(s => [s.senseId, s.index]));
    const senseList = document.createElement("ul");
    senseList.className = "review-sense-list";
    senseList.setAttribute("role", "list");
    for (const sItem of senseCard.items) {
      const sRow = document.createElement("li");
      sRow.className = "review-sense-row";

      const info = document.createElement("div");
      info.className = "review-sense-info";
      if (view?.isPolysemous) {
        const idx = indexBySenseId.get(sItem.sense.senseId);
        if (idx != null) {
          const num = document.createElement("span");
          num.className = "learn-sense-num";
          num.textContent = String(idx);
          info.append(num);
        }
      }
      const pos = document.createElement("span");
      pos.className = "learn-sense-pos";
      pos.textContent = sItem.sense.pos;
      const zh = document.createElement("span");
      zh.className = "review-sense-zh";
      zh.textContent = sItem.sense.meaningZh;
      const lv = createMasteryBadge(sItem.state.mastery);
      const meta = document.createElement("span");
      meta.className = "review-meta-tag";
      meta.textContent = `錯 ${sItem.state.wrongCount} 次` + (sItem.state.unresolvedMistake ? " · 未訂正" : "");
      info.append(pos, zh, lv, meta);
      // The Chinese of a word with several senses is here. Same as tapping the word.
      info.addEventListener("click", () => openButton.click());

      const actions = document.createElement("div");
      actions.className = "review-sense-actions";
      const confirmBtn = document.createElement("button");
      confirmBtn.type = "button";
      confirmBtn.className = "text-btn review-sense-confirm";
      confirmBtn.setAttribute("aria-pressed", String(Boolean(sItem.state.familiar)));
      confirmBtn.textContent = sItem.state.familiar ? "已確認" : "標記已確認";
      confirmBtn.dataset.senseId = sItem.sense.senseId;
      // Stays enabled while saving, so it keeps the keyboard focus.
      confirmBtn.addEventListener("click", async () => {
        if (confirmBtn.getAttribute("aria-busy")) return;
        confirmBtn.setAttribute("aria-busy", "true");
        try {
          await senseEngine().confirm(sItem.sense.senseId, !sItem.state.familiar);
          invalidateReviewReminder();
          await renderReview();
        } catch (error) {
          reviewFailure(error);
        } finally {
          confirmBtn.removeAttribute("aria-busy");
        }
      });

      const practiceBtn = document.createElement("button");
      practiceBtn.type = "button";
      practiceBtn.className = "review-sense-btn";
      practiceBtn.dataset.senseId = sItem.sense.senseId;
      practiceBtn.textContent = "練此義";
      practiceBtn.disabled = !sItem.available?.length;
      practiceBtn.addEventListener("click", () => void startSenseSingleReview(sItem.sense.senseId, word.english));

      actions.append(confirmBtn, practiceBtn);
      sRow.append(info, actions);
      senseList.append(sRow);
    }
    main.append(senseList);
  }

  const pair = reviewReport?.topPair.get(record.wordId);
  if (word && pair && wordsById.has(pair.to)) {
    const compare = document.createElement("button");
    compare.type = "button";
    compare.className = "review-contrast-btn";
    compare.dataset.pair = pair.from + ":" + pair.to;
    compare.textContent = `誤選 ${wordsById.get(pair.to).english} × ${pair.count} · 對照學習`;
    compare.addEventListener("click", () => studyMistakes(contrast(pair, activeBank.words), "混淆對照"));
    main.append(compare);
  }

  const detail = document.createElement("details");
  detail.className = "review-abilities";
  const summary = document.createElement("summary");
  summary.className = "review-abilities-summary";
  const summaryText = document.createElement("span");
  summaryText.textContent = `各詞義與能力（${record.abilities.length}）`;
  summary.append(summaryText, chevronIcon("review-abilities-chevron"));
  detail.append(summary);

  const abilityList = document.createElement("ul");
  abilityList.className = "review-ability-list";
  abilityList.setAttribute("role", "list");
  for (const a of record.abilities) {
    const row = document.createElement("li");
    row.className = "review-ability-row";

    const left = document.createElement("div");
    left.className = "review-ability-main";
    const sense = document.createElement("span");
    sense.className = "review-ability-sense";
    sense.textContent = `${a.partOfSpeech ?? "詞性待核對"} ${a.meaning}`;
    const skill = document.createElement("span");
    skill.className = "review-ability-skill";
    skill.textContent = SKILL_LABELS[a.skill] ?? a.skill;
    left.append(sense, skill);

    const status = document.createElement("span");
    status.className = `review-ability-status is-${a.assessment}`;
    if (a.assessment === "unavailable") {
      status.textContent = a.mastery.valid && a.mastery.accuracy !== null
        ? `不可評估 · ${accuracyFormat.format(a.mastery.accuracy)}`
        : "不可評估";
    } else if (a.assessment === "untested") {
      status.textContent = "未測驗";
    } else if (a.assessment === "insufficient") {
      status.textContent = (a.mastery.valid ? `Lv${a.mastery.level} · ` : "") + "作答未滿 3 次";
    } else {
      status.textContent = `Lv${a.mastery.level} · ${accuracyFormat.format(a.mastery.accuracy)}`;
    }

    row.append(left, status);
    abilityList.append(row);
  }
  detail.append(abilityList);
  main.append(detail);

  item.append(main);
  return item;
}

const control = name => document.querySelector("#review-" + name);
control("limit").value = REVIEW.limit;
let reviewReport, openingReview = false;
const resumeButton = control("resume");
const resumeWrap = control("resume-wrap");
const abandonButton = control("abandon");
const reviewModeBar = control("mode-bar");
const reviewModeButtons = [...document.querySelectorAll(".review-mode-btn")];
const reviewMetricButtons = [...document.querySelectorAll(".review-metric-btn")];
const sheetStart = control("sheet-start");
let listCategory = ""; // chosen on the statistics card, only for the word list

// Sheets are modal dialogs: the page behind is inert, Escape closes them, and the
// browser gives the focus back to the button that opened them.
function syncSheetLock() {
  document.documentElement.classList.toggle("is-sheet-open", Boolean(document.querySelector("dialog.bottom-sheet[open]")));
}
// Safari draws the keyboard ring on a button that a script or a closing dialog focuses, even
// after a tap. The focus stays there; the ring waits for a key.
const showRing = show => document.documentElement.classList.toggle("is-pointing", !show);
document.addEventListener("pointerdown", () => showRing(false), {capture: true, passive: true});
document.addEventListener("keydown", () => showRing(true), true);

// Safari takes a closed dialog out of the top layer at once, so its own closing transition
// would run behind the page. The dialog closes right away, and a lifeless copy slides down.
function closeSheet(sheet) {
  if (!sheet.open) return;
  if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) slideSheetCopy(sheet);
  sheet.close();
}
function slideSheetCopy(sheet) {
  const leaving = document.createElement("div"), dim = document.createElement("div"), copy = document.createElement("div");
  leaving.className = "sheet-leaving";
  leaving.inert = true;
  leaving.setAttribute("aria-hidden", "true");
  dim.className = "sheet-leaving-dim";
  copy.className = sheet.className;
  copy.append(...sheet.cloneNode(true).childNodes);
  // The copy must not answer to the names of the real controls, nor join their radio groups.
  for (const node of copy.querySelectorAll("[id], [name]")) { node.removeAttribute("id"); node.removeAttribute("name"); }
  const selects = sheet.querySelectorAll("select");
  copy.querySelectorAll("select").forEach((node, i) => { node.selectedIndex = selects[i].selectedIndex; });
  // It may still be on its way up.
  const {transform, opacity} = getComputedStyle(sheet), shade = getComputedStyle(sheet, "::backdrop").opacity;
  leaving.append(dim, copy);
  document.body.append(leaving);
  copy.querySelector(".bottom-sheet-body").scrollTop = sheet.querySelector(".bottom-sheet-body").scrollTop;
  const end = getComputedStyle(copy), timing = {duration: 260, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "forwards"};
  dim.animate({opacity: [shade || 1, 0]}, timing);
  const slide = copy.animate({transform: [transform, end.transform], opacity: [opacity, end.opacity]}, timing);
  slide.onfinish = slide.oncancel = () => leaving.remove();
}
// Escape too.
for (const sheet of document.querySelectorAll("dialog.bottom-sheet")) sheet.addEventListener("cancel", event => {
  if (event.target !== sheet) return;
  event.preventDefault();
  closeSheet(sheet);
});
let sheetOpening = 0; // a tap belongs to one opening of a sheet
let endingSession = null; // the review that the open confirmation is about
function openReviewSheet(name, opener) {
  const sheet = control(name + "-sheet");
  if (sheet.open || reviewScreen.hidden) return;
  // Safari does not focus a tapped button, and this is where the focus returns to.
  opener.focus({preventScroll: true});
  sheetOpening++;
  sheet.showModal();
  syncSheetLock();
  const body = sheet.querySelector(".bottom-sheet-body");
  body.scrollTop = 0;
  sheet.querySelector("h2").focus({preventScroll: true});
}
function closeReviewSheets() {
  for (const sheet of reviewScreen.querySelectorAll("dialog[open]")) closeSheet(sheet);
  syncSheetLock();
}
for (const sheet of reviewScreen.querySelectorAll("dialog")) {
  sheet.addEventListener("close", syncSheetLock);
  sheet.addEventListener("click", event => {
    if (event.target === sheet || event.target.closest("[data-close-sheet]")) closeSheet(sheet);
  });
}
control("settings-open").addEventListener("click", event => openReviewSheet("settings", event.currentTarget));
control("filter-open").addEventListener("click", event => openReviewSheet("filter", event.currentTarget));
control("more-actions").addEventListener("click", event => {
  endingSession = reviewReport?.sessionId ?? null;
  if (endingSession) openReviewSheet("actions", event.currentTarget);
});

const unitScopeText = selected => selected.size === 0 ? "全部單元"
  : selected.size === 1 ? unitNames.get([...selected][0]) ?? "已選 1 個單元"
  : `已選 ${numberFormat.format(selected.size)} 個單元`;

// The review and the word list each choose their own units with the same picker.
function createUnitPicker(prefix, selected, onChange) {
  const part = name => document.querySelector(`#${prefix}-${name}`);
  const list = part("list");
  function sync() {
    const total = activeBank?.units?.length ?? 0, count = selected.size;
    part("hint").textContent = unitScopeText(selected);
    part("selected").textContent = count
      ? `已選 ${numberFormat.format(count)} / ${numberFormat.format(total)} 個單元`
      : "未勾選時包含全部單元";
    part("all").disabled = total === 0 || count === total;
    part("clear").disabled = count === 0;
    for (const input of list.querySelectorAll("input")) {
      input.checked = selected.has(input.value);
      input.closest(".review-unit-option").classList.toggle("is-checked", input.checked);
    }
  }
  function change() {
    sync();
    onChange();
  }
  function render() {
    if (!activeBank) return;
    const mistakeCounts = new Map();
    for (const record of studyCache.mistakes) {
      mistakeCounts.set(record.unitId, (mistakeCounts.get(record.unitId) ?? 0) + 1);
    }
    const rows = activeBank.units.map(unit => {
      const label = document.createElement("label");
      label.className = "review-unit-option";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.value = unit.id;
      input.addEventListener("change", () => {
        if (input.checked) selected.add(unit.id);
        else selected.delete(unit.id);
        change();
      });
      const name = document.createElement("span");
      name.className = "review-unit-name";
      name.textContent = unit.name;
      label.append(input, name);
      const missCount = mistakeCounts.get(unit.id) ?? 0;
      if (missCount > 0) {
        const badge = document.createElement("span");
        badge.className = "review-unit-count";
        badge.textContent = `${numberFormat.format(missCount)} 錯題`;
        label.append(badge);
      }
      return [unit.id, label];
    });
    if (!rows.length) {
      const empty = document.createElement("p");
      empty.className = "empty-inline-row";
      empty.textContent = "目前尚無單元。";
      list.replaceChildren(empty);
    } else patchRows(list, rows);
    sync();
  }
  part("all").addEventListener("click", () => {
    for (const unit of activeBank?.units ?? []) selected.add(unit.id);
    change();
  });
  part("clear").addEventListener("click", () => {
    selected.clear();
    change();
  });
  return render;
}
const renderScopePicker = createUnitPicker("review-units", selectedReviewUnits, () => updateReviewStart());
const renderListPicker = createUnitPicker("review-filter-units", listUnits, () => updateReviewWords());
function renderReviewUnitsPicker() {
  renderScopePicker();
  renderListPicker();
}

// Reuse every row whose content is unchanged, so its focus, open details and place
// survive a refresh. Rows are compared as built, before the user touched them, so
// everything a row's buttons act on has to be in its markup.
const rowMarkup = new WeakMap(), rowKeys = new WeakMap();
function patchRows(container, entries) {
  const old = new Map([...container.children].filter(node => rowKeys.has(node)).map(node => [rowKeys.get(node), node]));
  const rows = entries.map(([key, node]) => {
    const markup = node.outerHTML, before = old.get(key);
    if (before && rowMarkup.get(before) === markup) return before;
    rowMarkup.set(node, markup);
    rowKeys.set(node, key);
    if (before?.querySelector("details")?.open) node.querySelector("details").open = true;
    return node;
  });
  const keep = new Set(rows);
  for (const node of [...container.children]) if (!keep.has(node)) node.remove();
  let next = container.firstElementChild;
  for (const node of rows) {
    if (node === next) next = next.nextElementSibling;
    else container.insertBefore(node, next);
  }
}

const reviewRows = () => [...reviewScreen.querySelectorAll("#review-list > *, #review-confusions-list > *")];

// Refresh in place: the same control keeps the focus and the rows on screen stay
// where they are, even when rows above them were added or replaced.
function keepReviewPlace(update) {
  const active = document.activeElement;
  const row = reviewRows().find(node => node.contains(active));
  const list = row?.parentElement, index = row && [...list.children].indexOf(row);
  const key = row && rowKeys.get(row);
  const visible = window.scrollY <= 0 ? [] : reviewRows()
    .map(node => ({node, key: rowKeys.get(node), list: node.parentElement, box: node.getBoundingClientRect()}))
    .filter(({box}) => box.height && box.bottom > 0 && box.top < window.innerHeight);
  update();
  const byKey = (parent, wanted) => [...parent.children].find(node => rowKeys.get(node) === wanted);
  // A row can move to another rank. The smallest shift is the one that kept its place.
  const shifts = visible.map(({key: k, list: parent, box}) => byKey(parent, k)?.getBoundingClientRect().top - box.top)
    .filter(Number.isFinite).sort((a, b) => Math.abs(a) - Math.abs(b));
  if (shifts[0]) window.scrollBy({top: shifts[0], behavior: "instant"});
  if (!row || document.activeElement === active) return;
  const same = byKey(list, key);
  const twin = same && [...same.querySelectorAll("button, summary")].find(el => el.tagName === active.tagName &&
    el.classList[0] === active.classList[0] && el.dataset.senseId === active.dataset.senseId && !el.disabled);
  const near = same ?? list.children[Math.min(index, list.children.length - 1)];
  (twin ?? near?.querySelector("summary, button:not(:disabled)") ?? document.querySelector("#review-title"))
    .focus({preventScroll: true});
}

const reviewDirection = () => reverseMode ? "英選中" : "中選英";
// Settings that do nothing in the current mode are not shown.
function syncReviewModeUI() {
  const mode = control("mode").value;
  const meta = REVIEW_MODES[mode] ?? REVIEW_MODES.smart;
  for (const btn of reviewModeButtons) {
    const active = btn.dataset.mode === mode;
    btn.setAttribute("aria-checked", String(active));
    btn.tabIndex = active ? 0 : -1;
  }
  const study = mode === "study", skill = control("skill").value;
  control("direction-wrap").hidden = study ? skill !== "direction" : skill === "spelling";
  // Picks by meaning have no recent error rate. The word list can still filter by it.
  const rateRow = control("rate").closest(".field-row");
  rateRow.hidden = Boolean(reviewReport?.senseReport?.enabled);
  sheetStart.textContent = meta.cta;

  const conditions = [control("book").value, control("level").value, control("category").value,
    !rateRow.hidden && Number(control("rate").value) > 0, control("errors").valueAsNumber > 0].filter(Boolean).length;
  control("options-hint").textContent = conditions ? `${conditions} 項` : "不限";
  const limit = control("limit").valueAsNumber;
  control("settings-hint").textContent = [
    skill === "auto" ? (study ? "" : "自動弱項") : skill === "spelling" ? "拼寫" : reviewDirection(),
    unitScopeText(selectedReviewUnits),
    validReviewLimit(limit) ? `${limit} 題` : "",
    conditions ? `${conditions} 項條件` : "",
  ].filter(Boolean).join(" · ");
}

// The card offers exactly one thing to do: go on with an unfinished review, or start.
function syncReviewAction() {
  const saved = reviewReport?.active, incompatible = Boolean(reviewReport?.incompatible);
  const mode = saved ? saved.mode : control("mode").value;
  control("action-title").textContent = reviewReport?.bankChanged ? "題庫已更新的複習" : incompatible ? "未結束的舊版複習"
    : REVIEW_MODES[mode]?.label ?? REVIEW_MODES.smart.label;
  const meta = control("resume-meta");
  meta.hidden = !saved && !incompatible;
  meta.textContent = saved ? `第 ${saved.index + 1} / ${saved.questions.length} 題` : "已作答的紀錄會保留";
  resumeButton.hidden = !saved;
  resumeWrap.hidden = !saved && !incompatible;
  reviewQuizCount.hidden = !resumeWrap.hidden;
  reviewStart.hidden = !resumeWrap.hidden;
  // Flash cards never touch the unfinished review, so they stay available.
  const blocked = Boolean(saved) && control("mode").value !== "study";
  sheetStart.disabled = blocked || openingReview || !reviewReport?.canStart;
  control("sheet-count").textContent = blocked ? "有未完成的複習，請先繼續或提前結束。" : reviewQuizCount.textContent;
}

for (const btn of reviewModeButtons) {
  btn.addEventListener("click", () => {
    const nextMode = btn.dataset.mode;
    if (control("mode").value === nextMode) return;
    control("mode").value = nextMode;
    if (nextMode === "custom") control("options").open = true;
    control("mode").dispatchEvent(new Event("change", { bubbles: true }));
  });
}
reviewModeBar.addEventListener("keydown", event => {
  const step = {ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1}[event.key];
  const idx = reviewModeButtons.indexOf(document.activeElement);
  if (!step || idx < 0) return;
  event.preventDefault();
  const next = reviewModeButtons[(idx + step + reviewModeButtons.length) % reviewModeButtons.length];
  next.focus();
  next.click();
});

for (const btn of reviewMetricButtons) {
  btn.addEventListener("click", () => {
    listCategory = listCategory === btn.dataset.category ? "" : btn.dataset.category;
    updateReviewWords();
  });
}
control("history").addEventListener("change", () => updateReviewWords());
for (const type of ["change", "input"]) control("filter-sheet").addEventListener(type, () => updateReviewWords());
function resetReviewFilter() {
  listCategory = "";
  listUnits.clear();
  for (const key of ["book", "level"]) control("filter-" + key).value = "";
  control("filter-rate").value = control("filter-errors").value = "0";
}
control("filter-reset").addEventListener("click", () => {
  resetReviewFilter();
  renderListPicker();
  updateReviewWords();
});

// The word list. Nothing here reaches the review, and no review setting reaches this.
function listOptions() {
  const view = control("history").value;
  const errors = control("filter-errors").valueAsNumber, level = control("filter-level").value;
  return {view, category: listCategory, unitIds: listUnits.size ? [...listUnits] : undefined,
    textbook: control("filter-book").value,
    ...(view === "mistakes" ? {level: level === "" ? null : Number(level),
      minErrors: Number.isInteger(errors) && errors > 0 ? errors : 0,
      minErrorRate: Number(control("filter-rate").value)} : {})};
}

function reviewOptions() {
  const fallback = reverseMode ? "en-zh" : "zh-en", mode = control("mode").value, skill = control("skill").value;
  return {mode,
    unitIds: selectedReviewUnits.size ? [...selectedReviewUnits] : undefined,
    textbook: control("book").value,
    skill: skill === "direction" ? fallback : skill, fallback,
    level: control("level").value === "" ? null : Number(control("level").value),
    category: control("category").value, limit: control("limit").valueAsNumber,
    minErrors: control("errors").valueAsNumber, minErrorRate: Number(control("rate").value)};
}
const validReviewLimit = limit => Number.isInteger(limit) && limit >= 1 && limit <= 200;
// Counting and starting both come through here, so neither can accept what the other refuses.
function senseReviewOptions(options = reviewOptions()) {
  if (!validReviewLimit(options.limit)) throw Error("請檢查複習條件，題數範圍為 1–200。");
  return {
    ...options,
    category: options.category || undefined,
    textbook: options.textbook || undefined,
    minErrors: Number.isInteger(options.minErrors) && options.minErrors >= 0 ? options.minErrors : 0,
  };
}
function reviewFailure(error) {
  reviewQuizError.hidden = false;
  reviewQuizError.textContent = error.message;
}
// What the next review will ask.
function updateReviewStart() {
  syncReviewModeUI();
  if (!reviewReport) return;
  reviewQuizError.hidden = true;
  try {
    const senseRep = reviewReport.senseReport;
    if (senseRep?.readError) {
      reviewReport.canStart = false;
      reviewQuizCount.textContent = "";
      reviewQuizNote.hidden = true;
      control("legacy-section").hidden = true;
      throw Error("暫時無法讀取詞義學習紀錄，請重新整理或稍後再試：" + (senseRep.readError.message ?? senseRep.readError));
    }
    const useSense = Boolean(senseRep?.enabled), options = reviewOptions();
    const legacy = (reviewReport.senseLegacy ?? []).filter(b => b.missCount > 0 && wordsById.has(b.wordId));
    control("legacy-section").hidden = !useSense || !legacy.length;
    control("legacy-count").textContent = `${numberFormat.format(new Set(legacy.map(b => b.wordId)).size)} 字`;
    control("legacy-desc").textContent = "這些紀錄無法判斷是哪個意思，仍可在這裡練習。";
    reviewQuizNote.hidden = !reviewReport.missing.length;
    reviewQuizNote.textContent = `${reviewReport.missing.length} 個單字已不在題庫，保留紀錄並略過。`;
    reviewReport.canStart = false;
    reviewQuizCount.textContent = "";
    const picks = useSense ? selectSenses(senseRep, senseReviewOptions(options)) : selectReview(reviewReport, options);
    reviewReport.canStart = !!picks.length && !reviewReport.incompatible;
    reviewQuizCount.textContent = picks.length
      ? `${numberFormat.format(picks.length)} 個曾答錯的${useSense ? "詞義" : "單字"}`
      : "目前沒有符合條件且可出題的錯題";
    if (reviewReport.incompatible) reviewFailure(Error(reviewReport.bankChanged ? BANK_CHANGED_REVIEW + "。" : "請從「⋯」提前結束舊版混合複習，已作答紀錄會保留。"));
  } catch (error) {
    reviewReport.canStart = false;
    reviewFailure(error);
  }
  reviewStart.disabled = openingReview || !reviewReport.canStart;
  syncReviewAction();
  // The page behind an open sheet cannot be read, so say it there too.
  if (!reviewQuizError.hidden && (!reviewReport.active || control("mode").value === "study")) control("sheet-count").textContent = reviewQuizError.textContent;
}

// Which words the list shows.
function updateReviewWords() {
  const options = listOptions(), mistakes = options.view === "mistakes";
  for (const btn of reviewMetricButtons) btn.setAttribute("aria-pressed", String(btn.dataset.category === listCategory));
  for (const row of control("filter-sheet").querySelectorAll("[data-mistakes-only]")) row.hidden = !mistakes;
  const filters = [listUnits.size, options.textbook, options.level != null, options.minErrorRate, options.minErrors].filter(Boolean).length;
  const filterButton = control("filter-open");
  filterButton.textContent = filters ? `篩選 · ${filters}` : "篩選";
  filterButton.classList.toggle("is-active", filters > 0);
  if (!reviewReport) return;
  if (reviewReport.senseReport?.readError) {
    renderReviewList([]);
    control("metrics").hidden = control("confusions-section").hidden = true;
    control("tracked-count").textContent = control("progress").textContent = control("filter-count").textContent = "";
    return;
  }
  const filtered = filterReview(reviewReport, options);
  const items = reviewReport.senseReport?.enabled && mistakes
    ? filtered.items.filter(item => reviewReport.senseCards?.has(item.wordId)) : filtered.items;
  renderReviewMetrics(listCategory ? filterReview(reviewReport, {...options, category: ""}).stats : filtered.stats);
  renderReviewList(items, JSON.stringify(options));
  control("filter-count").textContent = `符合條件的單字：${numberFormat.format(items.length)} 個`;
  // Follows the units and textbook only, so switching ranges does not move the page.
  renderReviewConfusions(new Set(filterReview(reviewReport,
    {view: "all", unitIds: options.unitIds, textbook: options.textbook}).items.map(item => item.wordId)));
}

function updateReviewPractice() {
  updateReviewStart();
  updateReviewWords();
}
for (const type of ["change", "input"]) control("settings-sheet").addEventListener(type, () => updateReviewStart());
for (const radio of document.querySelectorAll('[name="review-direction"]')) {
  radio.addEventListener("click", () => { control("skill").value = "direction"; updateReviewStart(); });
}
syncReviewModeUI();

// True when the tab was left since `visit`, even if it is open again. A session may
// have been created meanwhile, so an open tab reads again and offers to resume it.
function leftReview(visit) {
  if (visit === reviewVisit && !round) return false;
  if (!reviewScreen.hidden && !round) void renderReview();
  return true;
}

async function studyMistakes(words, title = "錯題學習", senseIds = undefined, options = {}) {
  const visit = reviewVisit;
  const snap = await senseEngine().snapshot().catch(() => null);
  if (leftReview(visit)) return;
  return openStudy({words: words.map(w => studyCard(w, studyRows.get(w.id))), title,
    cursorId: "review:" + title, aliases, settings: activeBank.quizSettings.wordSettings,
    storage: learning(), revision, loadData,
    catalog: displayCatalogWithExamples(snap?.catalog),
    states: snap?.states ?? undefined,
    senseIds,
    closeLabel: "返回錯題本",
    onEnter: () => showScreen(studyScreen), onExit: showReview, onHome: showHome, ...options});
}

// From a word in the list to its unit's cards, starting at that word. The unit's own
// place in 開始學習 is kept, and going back returns to the same row of the list.
function studyFromList(wordId) {
  const word = wordsById.get(wordId);
  if (!word) return;
  return studyMistakes(activeBank.words.filter(w => w.unitId === word.unitId), unitNames.get(word.unitId), undefined, {
    // Unit IDs are never saved with outer spaces (bank.js isId), so the space keeps this
    // place apart from every unit's, and it is still part of a private backup.
    cursorId: " review:word",
    startId: wordId,
    onExit: () => {
      showReview({ preserveScroll: true });
      const row = [...reviewList.children].find(node => rowKeys.get(node) === wordId);
      row?.querySelector(".review-word-btn").focus({ preventScroll: true });
    },
  });
}

function renderReviewMetrics(stats) {
  control("tracked-count").textContent = numberFormat.format(stats.total);
  control("progress").textContent = stats.empty ? " · 尚無資料" :
    `${stats.untested ? " · 尚未測驗 " + numberFormat.format(stats.untested) : ""} · 掌握度 ${accuracyFormat.format(stats.masteryRatio)}`;
  for (const key of ["strengthen", "consolidating", "mastered"])
    control(key + "-count").textContent = numberFormat.format(stats[key]);
  renderMasteryBar(document.querySelector("#review-mastery-bar"), stats);
  control("metrics").hidden = false;
}

function renderReviewConfusions(scope) {
  const section = document.querySelector("#review-confusions-section");
  const list = document.querySelector("#review-confusions-list");
  if (!section || !list || !reviewReport) {
    if (section) section.hidden = true;
    return;
  }
  const repeated = reviewReport.pairs.filter(pair => {
    if (!pair.repeated) return false;
    const fromWord = wordsById.get(pair.from);
    const toWord = wordsById.get(pair.to);
    if (!fromWord || !toWord) return false;
    return scope.has(pair.from) && scope.has(pair.to);
  }).slice(0, 5);

  if (!repeated.length) {
    list.replaceChildren();
    section.hidden = true;
    return;
  }

  const rows = repeated.map(pair => {
    const fromWord = wordsById.get(pair.from);
    const toWord = wordsById.get(pair.to);
    const li = document.createElement("li");
    li.className = "review-confusion-row";

    const info = document.createElement("div");
    info.className = "review-confusion-main";
    const pairTitle = document.createElement("div");
    pairTitle.className = "review-confusion-words";
    pairTitle.lang = "en";
    pairTitle.textContent = `${fromWord.english} ↔ ${toWord.english}`;
    const sub = document.createElement("p");
    sub.className = "review-confusion-sub";
    sub.textContent = `${fromWord.chineseMeanings[0]}／${toWord.chineseMeanings[0]} · 誤選 ${numberFormat.format(pair.count)} 次`;
    info.append(pairTitle, sub);

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "review-mark-btn";
    btn.textContent = "對照";
    btn.setAttribute("aria-label", `對照學習 ${fromWord.english} 與 ${toWord.english}`);
    btn.dataset.pair = pair.from + ":" + pair.to;
    btn.addEventListener("click", () => studyMistakes(contrast(pair, activeBank.words), "混淆對照"));

    li.append(info, btn);
    return [btn.dataset.pair, li];
  });

  patchRows(list, rows);
  control("confusions-count").textContent = `${rows.length} 組`;
  section.hidden = false;
}

const REVIEW_PAGE = 50;
let reviewListKey = null, reviewShown = REVIEW_PAGE;
// Expanded pages stay open until a different filter asks for a different list.
function renderReviewList(records, key = null) {
  if (key !== reviewListKey) reviewShown = REVIEW_PAGE;
  reviewListKey = key;
  reviewEmpty.hidden = !!records.length;
  reviewEmpty.textContent = "目前沒有符合條件的單字。";
  const more = control("more");
  const showRows = () => {
    patchRows(reviewList, records.slice(0, reviewShown).map(record => [record.wordId, createReviewRow(record)]));
    const remaining = records.length - reviewShown;
    more.hidden = remaining <= 0;
    if (remaining > 0) more.textContent = `顯示更多單字（剩餘 ${numberFormat.format(remaining)} 個）`;
  };
  more.onclick = () => {
    reviewShown += REVIEW_PAGE;
    showRows();
  };
  showRows();
}

function showReviewBundle(bundle) {
  const {report, saved, senseReport} = bundle;
  const topPair = new Map();
  for (const pair of report.pairs) {
    if (!topPair.has(pair.from) && wordsById.has(pair.to)) topPair.set(pair.from, pair);
  }
  reviewReport = {
    ...report,
    bundle,
    topPair,
    sessionId: saved?.id ?? null,
    incompatible: saved?.status === "incompatible",
    bankChanged: Boolean(saved?.bankChanged),
    active: saved?.status === "active" ? saved : null,
    senseReport,
    senseCards: new Map((senseReport?.cards ?? []).map(c => [c.wordId, c])),
    senseCatalogByWord: senseReport?.catalogByWord ?? senseCatalogCache.catalogByWord,
    senseStates: senseReport?.states ?? senseCatalogCache.states,
    senseLegacy: senseReport?.legacy ?? [],
  };
  reviewLoaded = true;
  reviewContent.hidden = false;
  updateReviewPractice();
  // The question was about a review that has ended elsewhere. Never let it end another one.
  if (control("actions-sheet").open && reviewReport.sessionId !== endingSession) {
    closeReviewSheets();
    reviewFailure(Error("這次複習已在其他地方變更，請確認後再操作一次。"));
  }
}

// Leave nothing of the old data to read or tap.
function clearReview() {
  closeReviewSheets(); // whatever went wrong is told on the page behind
  reviewReport = reviewBundle = reviewVerified = null;
  reviewList.replaceChildren();
  control("metrics").hidden = control("more").hidden = reviewEmpty.hidden = true;
  control("confusions-section").hidden = control("legacy-section").hidden = true;
  reviewQuizError.hidden = reviewQuizNote.hidden = true;
  control("tracked-count").textContent = control("progress").textContent = reviewQuizCount.textContent = "";
  reviewStart.disabled = true;
  syncReviewAction();
}

// Always reads everything again. What is already on screen stays until the new
// data is ready, then only the parts that differ are replaced.
async function renderReview() {
  const sequence = ++reviewRead;
  const left = () => sequence !== reviewRead || reviewScreen.hidden;
  reviewVerified = null;
  reviewScreen.setAttribute("aria-busy", "true");
  if (reviewBundle?.bank === activeBank && reviewBundle !== reviewReport?.bundle) {
    keepReviewPlace(() => showReviewBundle(reviewBundle));
  } else if (reviewReport) {
    updateReviewPractice();
  } else {
    clearReview();
    control("tracked-count").textContent = "…";
    reviewQuizCount.textContent = "正在整理學習紀錄…";
    syncReviewModeUI();
    if (reviewLoaded || studyCache.mistakes.length) reviewContent.hidden = false;
  }
  try {
    // Another tab may write between these reads. Start over instead of mixing them.
    for (let attempt = 1; ; attempt++) {
      let snapshot;
      try {
        snapshot = await readMistakes();
      } catch (error) {
        if (left()) return;
        clearReview();
        reviewLoaded = false;
        reviewContent.hidden = true;
        showRecovery(error.message);
        return;
      }
      if (left()) return;
      if (JSON.stringify(activeBank) !== JSON.stringify(snapshot.bank)) applyBank(snapshot.bank);
      const bank = activeBank;
      await ensureSenseMigration(bank);
      const epoch = reviewEpoch;
      const token = await reviewToken();
      const [report, saved, senseReport] = await readReviewState(bank);
      const settled = token && sameToken(token, await reviewToken()) && snapshot.token.every((value, i) => value === token[i]);
      if (left()) return;
      const current = settled && bank === activeBank && epoch === reviewEpoch;
      if (!current && token && attempt < 3) continue;
      const bundle = {bank, report, saved, senseReport, epoch};
      reviewBundle = senseReport?.readError ? null : bundle;
      applyReviewReminder(report, saved, senseReport);
      keepReviewPlace(() => {
        renderReviewUnitsPicker();
        updateStorageWarning();
        showReviewBundle(bundle);
      });
      if (current) reviewVerified = token;
      return;
    }
  } catch (error) {
    if (left()) return;
    clearReview();
    reviewLoaded = true;
    reviewContent.hidden = false;
    reviewFailure(error);
  } finally {
    if (sequence === reviewRead) reviewScreen.removeAttribute("aria-busy");
  }
}

// The day is part of it, because due words change at midnight. Null when the
// records cannot be read, and null never counts as checked.
const reviewToken = () => learning().changeToken()
  .then(values => [...values, String(schoolDay(Date.now()))], () => null);
const sameToken = (a, b) => Boolean(a && b) && a.length === b.length && a.every((value, i) => value === b[i]);

// Every button that acts on review data waits here until the screen is known to
// match the stored data, including changes made by another tab since it was drawn.
const REVIEW_ACTIONS = "#start-review-quiz, #review-sheet-start, #review-resume, #review-abandon, #review-legacy-start, " +
  ".review-word-btn, .review-sense-confirm, .review-sense-btn, .review-contrast-btn, .review-mark-btn";
let reviewClick = 0, reviewClickChecked = false;
reviewScreen.addEventListener("click", event => {
  const button = event.target.closest?.(REVIEW_ACTIONS);
  if (!button || reviewClickChecked) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (!round && !openingReview) void clickWithFreshReview(button);
}, true);

async function clickWithFreshReview(button) {
  const click = ++reviewClick, visit = reviewVisit, opening = sheetOpening;
  const sessionId = button === abandonButton ? endingSession : reviewReport?.sessionId;
  const verified = reviewVerified;
  const token = verified && await reviewToken();
  if (click !== reviewClick || visit !== reviewVisit) return;
  if (verified !== reviewVerified || !sameToken(token, verified)) await renderReview();
  if (click !== reviewClick || visit !== reviewVisit || round || openingReview || !reviewReport) return;
  // The sheet it was tapped in has been closed since, even if it is open again.
  const sheet = button.closest("dialog");
  if (sheet && (!sheet.open || opening !== sheetOpening)) return;
  // A replaced row or another session is not what was tapped.
  const sameSession = button !== resumeButton && button !== abandonButton || reviewReport.sessionId === sessionId;
  if (!reviewVerified || !button.isConnected || button.disabled || !button.getClientRects().length || !sameSession) {
    closeReviewSheets(); // the message is on the page behind
    if (reviewQuizError.hidden) reviewFailure(Error("學習資料剛才有更新，請確認後再操作一次。"));
    return;
  }
  reviewClickChecked = true;
  try { button.click(); } finally { reviewClickChecked = false; }
}

function showReview({ preserveScroll = false } = {}) {
  if (!confirmLeaveRound() || !confirmLeaveEditor()) return;
  showScreen(reviewScreen);
  const changed = reviewBundle?.epoch !== reviewEpoch;
  const practice = renderReview();
  // Known to be outdated, so do not offer a count that is about to change.
  if (changed) reviewStart.disabled = true;
  window.scrollTo(0, preserveScroll ? (tabScrollY.get(reviewScreen) ?? 0) : 0);
  document.querySelector("#review-title").focus({ preventScroll: true });
  return practice;
}

function openReviewSession(saved, titleOverride = null, { fromHome = false, leftOut = null } = {}) {
  const first = saved.answers.filter(e => e.first);
  round = {...saved, isReview: true, senseMode: saved.version === 2, fromHome, answer: null, timer: null,
    correctCount: first.filter(e => e.isCorrect).length,
    mistakes: first.filter(e => !e.isCorrect).map(e => ({
      wordId: e.wordId,
      english: saved.questions.find(q => q.wordId === e.wordId)?.english ?? e.wordId,
      meaning: e.meaning,
      unsure: e.unsure === true,
    }))};
  const baseTitle = titleOverride ?? REVIEW_MODES[saved.mode]?.label ?? "錯題智慧複習";
  quizUnsaved.hidden = true;
  round.title = baseTitle;
  round.newSkips = bankSkips(saved.skipped);
  round.leftOut = leftOut;
  showScreen(quizScreen);
  showQuestion();
}

// Another tab can change the bank while this page shows a result, a list or a question.
async function followBank() {
  const latest = await learning().bankSnapshot(activeBank);
  requireRevision(latest.token[1]);
  if (JSON.stringify(latest.bank) !== JSON.stringify(activeBank)) applyBank(latest.bank);
}

const REVIEW_MOVED = "未完成的複習剛才有變動，請確認後再操作一次。";
const replaceSheet = document.querySelector("#review-replace-sheet");
// Resolves to the value of the button chosen, or null when the sheet is closed in any other way.
function askInSheet(sheet, title, choices) {
  if (sheet.open) return Promise.resolve(null);
  return new Promise(resolve => {
    let choice = null;
    for (const [button, value] of choices) button.onclick = () => { choice = value; closeSheet(sheet); };
    sheet.onclick = event => { if (event.target === sheet) closeSheet(sheet); };
    sheet.onclose = () => { syncSheetLock(); resolve(choice); };
    sheet.showModal();
    syncSheetLock();
    title.focus({preventScroll: true});
  });
}
const endSheet = document.querySelector("#end-confirm-sheet");
// What the levels mean. Only ever opened by a tap on 「？」 or the row in the settings.
const levelGuide = document.querySelector("#level-guide-sheet");
document.addEventListener("click", event => {
  const opener = event.target.closest("[data-level-guide]");
  if (!opener || document.querySelector("dialog[open]")) return;
  opener.focus({preventScroll: true}); // where Safari returns the focus to
  levelGuide.showModal();
  syncSheetLock();
  levelGuide.querySelector(".bottom-sheet-body").scrollTop = 0;
  levelGuide.querySelector("h2").focus({preventScroll: true});
});
levelGuide.addEventListener("close", syncSheetLock);
levelGuide.addEventListener("click", event => {
  if (event.target === levelGuide || event.target.closest("[data-close-sheet]")) closeSheet(levelGuide);
});
// Asked before a quiz or review ends early. A round goes on behind the sheet, so that
// speech and the next question keep their timing. The caller checks what is left after it.
async function confirmEnd(kind, opener, action = "提前結束") {
  // Safari does not focus a tapped button, and this is where the focus returns to.
  opener.focus({preventScroll: true});
  const title = document.querySelector("#end-confirm-title"), stop = document.querySelector("#end-confirm-stop");
  title.textContent = `${action}這次${kind}？`;
  stop.textContent = action;
  return await askInSheet(endSheet, title, [[stop, true], [document.querySelector("#end-confirm-cancel"), null]]) === true;
}
// Resolves to "resume", "stop", or null when the learner changes nothing.
function askReplaceReview(session, label, {canResume, changed}) {
  const part = name => document.querySelector("#review-replace-" + name);
  part("title").textContent = changed ? "未完成的複習剛才有變動" : "上次的複習還沒做完";
  part("meta").textContent = (REVIEW_MODES[session.mode]?.label ?? "錯題智慧複習") +
    (Number.isInteger(session.index) && session.total ? ` · 已作答 ${session.index} 題，還有 ${session.total - session.index} 題` : "") +
    (canResume ? "" : "。題庫或版本已更新，無法接續。");
  part("resume").hidden = !canResume;
  part("stop").textContent = `停止上次，改做${label}`;
  return askInSheet(replaceSheet, part("title"),
    [[part("resume"), "resume"], [part("stop"), "stop"], [part("cancel"), null]]);
}

// Every way to start a review comes through here. `begin` starts it, and gets the ID of
// the unfinished review that the learner chose to stop. The engine compares that ID inside
// its lock, and ends the old review in the same write that saves the new one.
// Returns null when nothing is to be opened.
async function startReviewOrAsk(begin, label, left) {
  const opener = document.activeElement;
  let replacing = null;
  for (;;) {
    let unfinished;
    try {
      await followBank();
      if (left()) return null;
      const saved = await begin(replacing);
      if (replacing && saved?.status === "active") invalidateReviewReminder();
      else if (replacing && !saved?.leftOut) throw Error(`目前沒有可以做${label}的題目，上次的複習沒有變動。`);
      return {saved};
    } catch (error) {
      if (error.code !== "review-active") throw error;
      unfinished = error.session;
    }
    if (left()) return null;
    const isShown = session => session?.status === "active" && session.id === unfinished.id;
    const current = await resolveActiveSession().catch(() => null);
    if (left()) return null;
    const choice = await askReplaceReview(unfinished, label, {canResume: isShown(current), changed: Boolean(replacing)});
    if (left()) return null;
    if (!choice) {
      // The button is usable again once its handler has finished.
      setTimeout(() => { if (!round && opener?.isConnected) opener.focus({preventScroll: true}); });
      return null;
    }
    if (choice === "resume") {
      const saved = await resolveActiveSession();
      if (!isShown(saved)) throw Error(REVIEW_MOVED);
      return {saved, resumed: true};
    }
    replacing = unfinished.id;
  }
}

async function startSenseSingleReview(senseId, label) {
  if (round || openingReview) return;
  openingReview = true;
  const visit = reviewVisit;
  try {
    await ensureSenseMigration(activeBank);
    const started = await startReviewOrAsk(replacing => senseEngine().start(activeBank,
      { mode: "smart", senseIds: [senseId], source: { studyRows }, kinds: sheetKinds, replacing }), "單義複習", () => leftReview(visit));
    if (!started || leftReview(visit)) return;
    const {saved, resumed} = started;
    if (saved?.status !== "active") throw Error("此詞義目前沒有可練習題目。");
    openReviewSession(saved, resumed ? null : `單義複習 · ${label}`);
  } catch (error) {
    reviewFailure(error);
  } finally {
    openingReview = false;
  }
}

async function startReviewQuiz(resume = false) {
  if (round || openingReview) return;
  const shown = reviewReport?.sessionId;
  openingReview = true;
  reviewStart.disabled = resumeButton.disabled = true;
  sheetStart.disabled = abandonButton.disabled = true;
  if (homeReviewAction) homeReviewAction.disabled = true;
  if (homeReviewAbandon) homeReviewAbandon.disabled = true;
  try {
    const ready = reviewScreen.hidden && showReview();
    if (reviewScreen.hidden) return;
    const visit = reviewVisit;
    await ready;
    if (leftReview(visit)) return;
    let saved;
    if (resume) {
      saved = await resolveActiveSession();
      if (leftReview(visit)) return;
      if (saved?.status !== "active" || saved.id !== shown) {
        await renderReview();
        throw Error(REVIEW_MOVED);
      }
    } else {
      const options = reviewOptions();
      if (reviewReport?.senseReport?.readError) throw reviewReport.senseReport.readError;
      const useSense = Boolean(reviewReport?.senseReport?.enabled);
      const started = await startReviewOrAsk(replacing => useSense
        ? senseEngine().start(activeBank, { ...senseReviewOptions(options), source: { studyRows }, kinds: sheetKinds, replacing })
        : engine().start(activeBank, { ...options, replacing }), "新的複習", () => leftReview(visit));
      if (!started) return;
      ({saved} = started);
    }
    if (leftReview(visit)) return;
    if (saved?.status === "study") return await studyMistakes(saved.words, "錯題學習", saved.senseIds);
    if (saved?.status !== "active") throw Error(saved?.skipped?.[0]?.reason ?? "沒有可複習的題目。");
    openReviewSession(saved);
  } catch (error) {
    reviewFailure(error);
  } finally {
    openingReview = false;
    resumeButton.disabled = false;
    abandonButton.disabled = false;
    reviewStart.disabled = !reviewReport?.canStart;
    syncReviewAction();
    if (homeReviewAction) homeReviewAction.disabled = false;
    if (homeReviewAbandon) homeReviewAbandon.disabled = false;
  }
}
resumeButton.addEventListener("click", () => startReviewQuiz(true));

async function abandonReviewSession({ sessionId = null, returnTo = null } = {}) {
  if (openingReview) return;
  openingReview = true;
  reviewStart.disabled = resumeButton.disabled = true;
  sheetStart.disabled = abandonButton.disabled = true;
  if (homeReviewAction) homeReviewAction.disabled = true;
  if (homeReviewAbandon) homeReviewAbandon.disabled = true;
  const endReviewBtn = document.querySelector("#end-review-quiz");
  if (endReviewBtn) endReviewBtn.disabled = true;
  try {
    const active = await resolveActiveSession();
    if (active?.version === 2) {
      await senseEngine().abandon(sessionId);
    } else if (active?.version === 1) {
      await engine().abandon(sessionId);
    } else {
      await Promise.allSettled([engine().abandon(sessionId), senseEngine().abandon(sessionId)]);
    }
    invalidateReviewReminder();
    if (returnTo === "home") {
      showHome();
      await refreshReviewReminder({ force: true });
    } else if (returnTo === "review") {
      await showReview();
    } else if (!reviewScreen.hidden) {
      await renderReview();
    } else {
      await refreshReviewReminder({ force: true });
    }
  } catch (error) {
    if (!reviewScreen.hidden) {
      await renderReview(); // show what is stored now next to the reason
      if (!reviewScreen.hidden) reviewFailure(error);
    } else if (homeReviewError) {
      if (!home.hidden) await refreshReviewReminder({ force: true });
      homeReviewError.textContent = error.message;
      homeReviewError.hidden = false;
    }
  } finally {
    openingReview = false;
    resumeButton.disabled = false;
    abandonButton.disabled = false;
    reviewStart.disabled = !reviewReport?.canStart;
    syncReviewAction();
    if (homeReviewAction) homeReviewAction.disabled = false;
    if (homeReviewAbandon) homeReviewAbandon.disabled = false;
    if (endReviewBtn) endReviewBtn.disabled = false;
  }
}
abandonButton.addEventListener("click", async () => {
  closeReviewSheets();
  // The engine compares this again inside its lock.
  await abandonReviewSession({sessionId: endingSession});
  // The menu button that had the focus is gone together with the unfinished review.
  if (!reviewScreen.hidden && (document.activeElement === document.body || !document.activeElement?.getClientRects().length)) {
    document.querySelector("#review-title").focus({preventScroll: true});
  }
});
homeReviewAbandon?.addEventListener("click", async () => {
  const {sessionId} = reminderState;
  if (await confirmEnd("複習", homeReviewAbandon)) await abandonReviewSession({sessionId});
});
document.querySelector("#end-review-quiz")?.addEventListener("click", async event => {
  if (!round || openingReview) return;
  const ending = round;
  if (!await confirmEnd(round.isReview ? "複習" : "測驗", event.currentTarget) || round !== ending || openingReview) return;
  if (!round.isReview) {
    const {id, mixed} = round;
    discardRound();
    void engine().abandonQuiz(id).catch(error => console.warn("無法清除測驗進度：", error));
    invalidateReviewReminder();
    if (mixed) showHome();
    else showUnitDetail();
    return;
  }
  const sessionId = round.id;
  const returnTo = round.fromHome ? "home" : "review";
  discardRound();
  void abandonReviewSession({ sessionId, returnTo });
});

async function startHomeReview() {
  if (round || openingReview || !activeBank) return;
  openingReview = true;
  // Set only while the button says that it continues this review.
  const shown = homeReviewAction.dataset.sessionId;
  homeReviewAction.disabled = true;
  if (homeReviewAbandon) homeReviewAbandon.disabled = true;
  homeReviewAction.setAttribute("aria-busy", "true");
  homeReviewError.hidden = true;
  try {
    if (shown) {
      const existing = await resolveActiveSession();
      if (home.hidden || round) return;
      if (existing?.status !== "active" || existing.id !== shown) {
        invalidateReviewReminder();
        await refreshReviewReminder({ force: true });
        throw Error(REVIEW_MOVED);
      }
      openReviewSession(existing, null, { fromHome: true });
      return;
    }
    const senseState = await querySenseState(activeBank);
    if (senseState?.readError) throw senseState.readError;
    const options = { mode: "daily", fallback: reverseMode ? "en-zh" : "zh-en" };
    const started = await startReviewOrAsk(replacing => senseState?.enabled
      ? senseEngine().start(activeBank, { ...options, source: { studyRows }, kinds: sheetKinds, replacing })
      : engine().start(activeBank, { ...options, replacing }), "今日建議複習", () => home.hidden || Boolean(round));
    if (home.hidden || round) return;
    if (!started) {
      // The card did not know about the unfinished review yet.
      invalidateReviewReminder();
      await refreshReviewReminder({ force: true });
      return;
    }
    const {saved} = started;
    if (saved?.status !== "active") {
      invalidateReviewReminder();
      await refreshReviewReminder({ force: true });
      throw Error(saved?.skipped?.[0]?.reason ?? "目前沒有可出題的單字。");
    }
    openReviewSession(saved, null, { fromHome: true });
  } catch (error) {
    homeReviewError.textContent = error.message;
    homeReviewError.hidden = false;
  } finally {
    openingReview = false;
    homeReviewAction.disabled = false;
    if (homeReviewAbandon) homeReviewAbandon.disabled = false;
    homeReviewAction.removeAttribute("aria-busy");
  }
}
homeReviewAction?.addEventListener("click", () => void startHomeReview());

const LEFT_OUT = {
  gone: "已不在題庫，無法出題",
  changed: "這個意思已從題庫移除或改寫，無法出題",
  forms: "動詞三態還沒補齊，無法出題",
  options: "找不到四個意思不重複的選項，無法出題",
  limit: "超過一輪 200 題的上限，這輪沒有排入",
  elsewhere: "題型和這一輪不同，這輪沒有排入",
};
// Names every missed word that a practice leaves out, and why. A long list folds.
function renderLeftOut(target, lead, leftOut) {
  const reasons = new Map();
  for (const {name, reason} of leftOut) {
    if (!reasons.has(reason)) reasons.set(reason, new Set());
    reasons.get(reason).add(name);
  }
  target.replaceChildren(lead, ...[...reasons].map(([reason, set]) => {
    const names = [...set], text = LEFT_OUT[reason] + "。";
    if (names.length <= 8) return names.join("、") + "：" + text;
    const fold = document.createElement("details"), summary = document.createElement("summary"), list = document.createElement("div");
    fold.className = "left-out-list";
    summary.textContent = `${numberFormat.format(names.length)} 個單字${text}查看全部`;
    list.textContent = names.join("、");
    fold.append(summary, list);
    return fold;
  }));
  target.hidden = false;
}

async function drillResultMistakes() {
  if (round || openingReview || !activeBank || !lastResultMistakeWordIds.length) return;
  const button = document.querySelector("#result-drill-mistakes");
  const errorEl = document.querySelector("#result-guide-error");
  openingReview = true;
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  errorEl.hidden = true;
  try {
    const senseState = await querySenseState(activeBank);
    if (senseState?.readError) throw senseState.readError;
    const targets = lastResultTargets;
    const options = { mode: "drill", limit: 200, fallback: reverseMode ? "en-zh" : "zh-en" };
    // Chosen again whenever the start is tried, because the bank can change while the page asks.
    let plan;
    const choose = async () => {
      const catalog = senseState?.enabled ? (await senseEngine().snapshot())?.catalog : null;
      const bound = targets.map(({event, senseId, ...t}) => ({...t, senseId: senseId ?? (catalog && resolveEvent(event, catalog)?.senseId) ?? null}));
      const bySense = { ...options, targets: bound, source: { studyRows }, kinds: sheetKinds }, byWord = { ...options, targets: bound };
      const sense = catalog && bound.some(t => t.senseId) ? await senseEngine().askable(activeBank, bySense) : null;
      // Phrases, and cells asked as a whole, belong to no single sense. The word-based
      // review asks them the way the quiz just did, so take the one that covers more.
      const plain = sense && sense.covered.length === targets.length ? null : await engine().askable(activeBank, byWord);
      const useSense = Boolean(sense?.covered.length) && !(plain?.covered.length > sense.covered.length);
      const other = new Set((useSense ? plain : sense)?.covered);
      return {
        ready: (useSense ? sense : plain).covered.length > 0,
        leftOut: (useSense ? sense : plain).leftOut,
        name: list => list.map(({index, reason}) => ({name: targets[index].english,
          reason: reason !== "limit" && other.has(index) ? "elsewhere" : reason})),
        begin: replacing => useSense ? senseEngine().start(activeBank, { ...bySense, replacing })
          : engine().start(activeBank, { ...byWord, replacing }),
      };
    };
    const explain = leftOut => {
      renderLeftOut(errorEl, "這次答錯的單字目前都無法加強，其他紀錄沒有變動。", plan.name(leftOut));
    };
    const started = await startReviewOrAsk(async replacing => {
      plan = await choose();
      return plan.ready ? plan.begin(replacing) : {status: "empty", leftOut: plan.leftOut};
    }, "本次錯題加強", () => resultScreen.hidden || Boolean(round));
    if (!started || resultScreen.hidden || round) return;
    const {saved, resumed} = started;
    if (resumed) return openReviewSession(saved);
    if (saved?.status !== "active") return explain(saved?.leftOut ?? plan.leftOut);
    openReviewSession(saved, "本次錯題加強", {leftOut: plan.name(saved.leftOut)});
  } catch (error) {
    errorEl.textContent = error.message;
    errorEl.hidden = false;
  } finally {
    openingReview = false;
    button.disabled = false;
    button.removeAttribute("aria-busy");
  }
}
document.querySelector("#result-drill-mistakes")?.addEventListener("click", () => void drillResultMistakes());
document.querySelector("#review-legacy-start")?.addEventListener("click", async () => {
  if (round || openingReview || !activeBank) return;
  const legacyWordIds = [...new Set((reviewReport?.senseLegacy ?? [])
    .filter(b => b.missCount > 0 && wordsById.has(b.wordId))
    .map(b => b.wordId))];
  if (!legacyWordIds.length) return;
  openingReview = true;
  const visit = reviewVisit;
  try {
    const started = await startReviewOrAsk(replacing => engine().start(activeBank, {
      mode: "smart",
      wordIds: legacyWordIds,
      limit: Math.min(200, legacyWordIds.length),
      fallback: reverseMode ? "en-zh" : "zh-en",
      replacing,
    }), "舊版未歸義錯題練習", () => leftReview(visit));
    if (!started || leftReview(visit)) return;
    const {saved, resumed} = started;
    if (saved?.status !== "active") throw Error(saved?.skipped?.[0]?.reason ?? "目前沒有可練習的舊版未歸義錯題。");
    openReviewSession(saved, resumed ? null : "舊版未歸義錯題");
  } catch (error) {
    reviewFailure(error);
  } finally {
    openingReview = false;
  }
});

function groupUnitsByBook(units) {
  const groups = new Map();
  for (const unit of units) {
    const level = Number.isInteger(unit.level) ? `Level ${unit.level}` : "";
    const groupName = [unit.textbook, level].filter(Boolean).join(" · ") || "單元";
    if (!groups.has(groupName)) groups.set(groupName, []);
    groups.get(groupName).push(unit);
  }
  return groups;
}

function createUnitRow(unit, count, ready, stats) {
  const item = document.createElement("li");
  item.className = "home-unit-item";

  const box = document.createElement("input");
  box.type = "checkbox";
  box.className = "mix-check";
  box.value = unit.id;
  box.dataset.count = ready;
  box.disabled = !ready;
  box.checked = Boolean(ready) && selectedUnits.has(unit.id);
  box.setAttribute("aria-label", `勾選 ${unit.name}`);
  item.classList.toggle("is-checked", box.checked);
  box.addEventListener("change", () => {
    if (box.checked) selectedUnits.add(unit.id);
    else selectedUnits.delete(unit.id);
    item.classList.toggle("is-checked", box.checked);
    updateMix();
  });

  const label = document.createElement("label");
  label.className = "unit-check-wrap";
  label.append(box);

  const row = document.createElement("button");
  row.className = "unit-row";
  row.classList.toggle("is-empty", count === 0);
  row.type = "button";
  row.dataset.unitId = unit.id;
  row.addEventListener("click", () => {
    if (selectingUnits) {
      if (!box.disabled) {
        box.checked = !box.checked;
        box.dispatchEvent(new Event("change"));
      }
      return;
    }
    selectedUnitId = row.dataset.unitId;
    wordSearch.value = "";
    showUnitDetail();
  });

  const main = document.createElement("span");
  main.className = "unit-main";

  const name = document.createElement("span");
  name.className = "unit-name";
  name.textContent = unit.name;

  const meta = document.createElement("span");
  meta.className = "unit-meta";
  const countSpan = document.createElement("span");
  countSpan.textContent = count === 0 ? "尚無單字"
    : typedDirection()
      ? (ready > 0 ? `${formatWordCount(count)} · ${numberFormat.format(ready)} 題` : unitWordCounts(count, 0))
    : count === ready ? formatWordCount(count)
      : unitWordCounts(count, ready);
  meta.append(countSpan);

  if (count > 0) {
    const masteryTag = document.createElement("span");
    masteryTag.className = "status-tag unit-mastery-tag";
    masteryTag.dataset.unitMastery = unit.id;
    applyUnitMasteryTag(masteryTag, unitMastery.get(unit.id));
    meta.append(masteryTag);
  }

  const missCount = unitMastery.has(unit.id)
    ? unitMastery.get(unit.id).unresolvedMistakes
    : (stats.pendingMistakes.get(unit.id) ?? 0);
  const missTag = document.createElement("span");
  missTag.className = "status-tag is-warn unit-mistake-tag";
  missTag.dataset.unitMistakes = unit.id;
  applyUnitMistakeTag(missTag, missCount);
  meta.append(missTag);

  main.append(name, meta);
  row.append(main, chevronIcon());
  item.append(label, row);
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
  if (typedDirection()) {
    for (const unit of units) {
      if (!unitQuizErrors.has(unit.id)) readyCounts.set(unit.id, unitSpellingCounts.get(unit.id) ?? 0);
    }
  } else {
    for (const word of quizReadyWords(words)) {
      if (!unitQuizErrors.has(word.unitId)) readyCounts.set(word.unitId, readyCounts.get(word.unitId) + 1);
    }
    for (const [id, count] of unitQuizCounts) if (readyCounts.has(id)) readyCounts.set(id, count);
  }
  for (const id of selectedUnits) if (!readyCounts.get(id)) selectedUnits.delete(id);

  const stats = computeUnitStats(studyCache);
  const groups = groupUnitsByBook(units);
  const groupContainer = document.querySelector("#unit-groups");
  groupContainer.replaceChildren();

  for (const [groupName, groupUnits] of groups) {
    const group = document.createElement("div");
    group.className = "group-section";
    const heading = document.createElement("p");
    heading.className = "group-header";
    heading.textContent = groupName;
    const list = document.createElement("ul");
    list.className = "group-list";
    list.setAttribute("role", "list");
    for (const unit of groupUnits) {
      list.append(createUnitRow(unit, counts.get(unit.id), readyCounts.get(unit.id), stats));
    }
    group.append(heading, list);
    groupContainer.append(group);
  }

  const readyTotal = [...readyCounts.values()].reduce((sum, count) => sum + count, 0);
  const summaryParts = [];
  if (units.length > 0) {
    summaryParts.push(`${numberFormat.format(units.length)} 單元`);
    summaryParts.push(`${numberFormat.format(readyTotal)} 可出題`);
  }
  document.querySelector("#home-summary").textContent = summaryParts.join(" · ");
  document.querySelector("#empty-bank").hidden = units.length > 0;
  document.querySelector("#settings-bank-count").textContent =
    `${numberFormat.format(units.length)} 單元 · ${formatWordCount(words.length)}`;
  renderHomeReviewCard();
  updateMix();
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
  try {
    return await response.json();
  } catch {
    throw new Error(`${path} 的 JSON 格式有誤。`);
  }
}

function showBankStatus(message, isError = false) {
  bankStatus.hidden = !message;
  bankStatus.classList.toggle("is-error-text", isError);
  bankStatus.textContent = message;
}

function applyBank(bank) {
  const bankChanged = bank !== activeBank;
  if (bankChanged) invalidateSenseCatalogCache();
  recomputeUnitQuizState(bank);
  activeBank = bank;
  unitNames.clear();
  wordsById.clear();
  const books = new Set(bank.units.map(u => u.textbook).filter(Boolean));
  for (const book of [control("book"), control("filter-book")]) {
    const chosen = book.value;
    book.replaceChildren(book.options[0], ...[...books].map(name => new Option(name, name)));
    if (books.has(chosen)) book.value = chosen;
  }
  for (const unit of bank.units) {
    unitNames.set(unit.id, unit.name);
  }
  for (const chosen of [selectedReviewUnits, listUnits]) {
    for (const id of [...chosen]) if (!unitNames.has(id)) chosen.delete(id);
  }
  for (const word of bank.words) wordsById.set(word.id, word);
  invalidateReviewReminder();
  renderReviewUnitsPicker();
  renderHome(bank.units, bank.words);
  if (!settingsUnitsScreen.hidden) renderSettingsUnits();
  if (!home.hidden && !reviewTab.disabled) void refreshReviewReminder();
  if (bankChanged && bank.units.length) void ensureSenseMigration(bank);
  if (!home.hidden || !detail.hidden) void renderQuizResume();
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
  form.querySelector("h1").focus();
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
  else if (editorReturn === "settings-units") showSettingsUnits();
  else if (editorReturn === "settings") showSettings();
  else if (selectedUnitId !== null) showUnitDetail();
  else showHome();
}

function openUnitEditor(unitId = null, returnTo = "detail") {
  editorReturn = returnTo;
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
  const { id } = current;
  const fields = unitForm.elements;
  const draft = {
    name: fields.name.value.trim(),
    textbook: fields.textbook.value.trim() || null,
    level: fields.level.value === "" ? null : fields.level.valueAsNumber,
    unitNumber: fields.unitNumber.value === "" ? null : fields.unitNumber.valueAsNumber,
  };
  const pending = current.pending = { cancelled: false };
  editorBusy(unitForm, true);
  try {
    const saved = await writeBank((storage, bank) => id === null ? storage.addUnit(bank, draft) : storage.updateUnit(bank, id, draft), pending);
    if (editor !== current) return;
    selectedUnitId = id ?? saved.units[saved.units.length - 1].id;
    wordSearch.value = "";
    applyBank(saved);
    finishEditor();
    if (editorReturn === "settings-units") showSettingsUnits();
    else showUnitDetail();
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
    description.className = "managed-word-main";
    const cw = senseCatalogCache.catalogByWord.get(word.id);
    const view = cw ? senseView(cw, senseCatalogCache.states) : null;
    if (view?.isPolysemous) {
      const head = document.createElement("div");
      head.className = "managed-word-head";
      const english = document.createElement("strong");
      english.className = "managed-word-en";
      english.lang = "en";
      english.textContent = word.english;
      const polyBadge = document.createElement("span");
      polyBadge.className = "badge badge-neutral managed-word-poly";
      polyBadge.textContent = `${view.total} 義`;
      head.append(english, polyBadge);
      const mappedExamples = senseExampleRows.length ? senseExamplesFor(cw, senseExampleRows, aliases) : null;
      const senseList = document.createElement("ul");
      senseList.className = "managed-word-senses";
      senseList.setAttribute("role", "list");
      for (const s of view.senses) {
        const li = document.createElement("li");
        li.className = "managed-word-sense-item";
        const row = document.createElement("div");
        row.className = "managed-word-sense-row";
        const num = document.createElement("span");
        num.className = "learn-sense-num";
        num.textContent = String(s.index);
        const pos = document.createElement("span");
        pos.className = "learn-sense-pos";
        pos.textContent = s.pos;
        const zh = document.createElement("span");
        zh.className = "managed-word-sense-zh";
        zh.textContent = s.meaningZh;
        row.append(num, pos, zh);
        li.append(row);
        const ex = mergedSenseExamples(cw, s.senseId, mappedExamples)[0];
        if (ex?.sentence) {
          const details = document.createElement("details");
          details.className = "managed-word-example";
          const summary = document.createElement("summary");
          summary.className = "managed-word-example-summary";
          summary.textContent = "例句";
          if (ex.reviewed === false) {
            const tag = document.createElement("span");
            tag.className = "badge badge-neutral managed-word-example-tag";
            tag.textContent = "例句未核對";
            summary.append(tag);
          }
          const body = document.createElement("div");
          body.className = "managed-word-example-body";
          const en = document.createElement("p");
          en.className = "managed-word-example-en";
          en.lang = "en";
          en.textContent = ex.sentence;
          body.append(en);
          if (ex.translation) {
            const tr = document.createElement("p");
            tr.className = "managed-word-example-zh";
            tr.lang = "zh-Hant";
            tr.textContent = ex.translation;
            body.append(tr);
          }
          details.append(summary, body);
          li.append(details);
        }
        senseList.append(li);
      }
      description.append(head, senseList);
    } else {
      const english = document.createElement("strong");
      english.className = "managed-word-en";
      english.lang = "en";
      english.textContent = word.english;
      const part = document.createElement("span");
      part.className = "managed-word-pos";
      part.textContent = word.partOfSpeech + (word.pendingVerbForms ? " · 三態待補" : "");
      const meaning = document.createElement("span");
      meaning.className = "managed-word-zh";
      meaning.textContent = word.chineseMeanings.join("、");
      description.append(english, part, meaning);
    }
    const edit = document.createElement("button");
    edit.type = "button";
    edit.className = "text-btn";
    edit.textContent = "編輯";
    edit.setAttribute("aria-label", `編輯 ${word.english}`);
    edit.addEventListener("click", () => openWordEditor(word.id));
    item.append(description, edit);
    list.append(item);
  }
  const empty = document.querySelector("#word-list-empty");
  empty.textContent = words.length ? "找不到符合的單字。" : "這個單元還沒有單字。";
  empty.hidden = matches.length > 0;
  list.hidden = matches.length === 0;
}

function showWordManager() {
  document.querySelector("#word-manager-unit").textContent =
    `${unitNames.get(selectedUnitId)} · ${formatWordCount(selectedUnitWords().length)}`;
  renderManagedWords();
  showScreen(wordManager);
  window.scrollTo(0, 0);
  document.querySelector("#word-manager-title").focus();
  if (!senseCatalogCache.loaded) void refreshSenseCatalogUI();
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
  const meanings = data.getAll("linkedMeaning"), parts = data.getAll("linkedPart");
  return word.senses.map((sense, index) => ({ ...sense, meaning: meanings[index].trim(), partOfSpeech: parts[index] }));
}
function renderWordSenses(word) {
  const panel = document.querySelector("#word-senses"), rows = document.querySelector("#word-sense-rows");
  panel.hidden = !word?.senses?.length;
  panel.open = false;
  rows.replaceChildren(...(word?.senses ?? []).map(sense => {
    const row = document.createElement("div");
    row.className = "field-columns";
    const meaning = document.createElement("input"), part = document.createElement("select");
    meaning.name = "linkedMeaning"; meaning.required = true; meaning.value = sense.meaning;
    part.name = "linkedPart";
    for (const value of formParts) part.add(new Option(value, value));
    part.value = sense.partOfSpeech;
    for (const [labelText, control] of [["詞性", part], ["詞義", meaning]]) {
      const wrapper = document.createElement("label");
      wrapper.className = "stacked-label";
      const cap = document.createElement("span");
      cap.textContent = labelText;
      wrapper.append(cap, control);
      row.append(wrapper);
    }
    return row;
  }));
}
function draftLexicalFields(data, word) {
  const senses = editedSenses(data, word);
  return {
    senses,
    parts: [...new Set([...data.getAll("part"), ...senses?.map(sense => sense.partOfSpeech) ?? []])],
    meanings: [...new Set([...wordMeanings(data), ...senses?.map(sense => sense.meaning).filter(Boolean) ?? []])],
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
  const linked = new Set(word?.senses?.map(sense => sense.meaning));
  fields.meanings.value = word?.chineseMeanings.filter(meaning => !linked.has(meaning)).join("\n") ?? "";
  fields.meanings.required = !word?.senses?.length;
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
  updateQuizChoices();
  fields.quizPart.value = setting?.sense?.partOfSpeech ?? "";
  fields.quizMeaning.value = setting?.sense?.meaning ?? "";
  wordAdvanced.open = false;
  document.querySelector("#word-editor-title").textContent = word ? "編輯單字" : "新增單字";
  startEditor(wordEditor, wordForm, wordId);
}

function buildWordDraft(isEditing) {
  const data = new FormData(wordForm);
  const value = field => String(data.get(field) ?? "").trim();
  const { parts, meanings, senses } = draftLexicalFields(data, wordsById.get(editor?.id));
  const partOfSpeech = value("quizPart");
  const meaning = value("quizMeaning");
  const forms = { base: value("base"), past: value("past"), pastParticiple: value("pastParticiple") };
  const hasForms = Object.values(forms).some(Boolean);
  const word = {
    english: value("english"), chineseMeanings: meanings, partOfSpeech: parts.join(" & "),
    ...(senses ? { senses } : {}),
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
  const pending = Boolean(wordsById.get(editor?.id)?.pendingVerbForms) && !isBaseOnlyVerb(word.english) && !hasForms && verbParts.has(partOfSpeech || parts[0]);
  if (isEditing && wordsById.get(editor?.id)?.pendingVerbForms) word.pendingVerbForms = pending ? true : null;
  const needsForms = hasForms || (!pending && !isBaseOnlyVerb(word.english) && verbParts.has(partOfSpeech || parts[0]));
  if (missingSense || (needsForms && !Object.values(forms).every(Boolean))) {
    wordAdvanced.open = true;
    throw new Error(missingSense ? "請完整選擇出題詞性與對應的中文意思。"
      : "請完整填寫動詞原形、過去式和過去分詞。");
  }
  if (hasForms && (forms.base !== word.english || !parts.some(part => verbParts.has(part)))) {
    wordAdvanced.open = true;
    throw new Error("動詞原形須與英文單字完全相同，並勾選至少一個動詞詞性。");
  }
  if (hasSense && senses && senses.some(sense => sense.meaning === meaning) &&
      !senses.some(sense => sense.meaning === meaning && sense.partOfSpeech === partOfSpeech)) {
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
  const { id } = currentEditor;
  const pending = currentEditor.pending = { cancelled: false };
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
        const { bank } = await learning().bankSnapshot(activeBank);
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
    // Before applyBank, which starts a migration that needs these rows.
    loadSyncCaches();
    applyBank(snapshot.bank ?? await loadDefaultBank());
    home.classList.add("is-arriving");
    home.hidden = false;
    currentScreen = home;
    void renderQuizResume();
    setTimeout(showArrivedHome, HOME_WAIT);
    reviewTab.disabled = false;
    settingsTab.disabled = false;
    try {
      await readMistakes();
      renderHome(activeBank.units, activeBank.words);
      void refreshReviewReminder({ force: true });
      void showHomeWhenRead();
    } catch (error) {
      showArrivedHome();
      showRecovery(error.message);
    }
  } catch (error) {
    showArrivedHome();
    showRecovery(error.message);
    loadStatus.hidden = false;
    loadStatus.classList.add("is-error");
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
  if (file) void previewBankSource(() => file.text(), file.name);
}

async function previewBankSource(read, filename = "") {
  dismissBankPreview();
  const sequence = bankReadSequence;
  showBankStatus("正在核對題庫…");
  try {
    const source = await read();
    const bank = parseBank(source);
    if (sequence !== bankReadSequence) return;
    // Preserve non-overwriting merge semantics if a previously exported official JSON is selected.
    const official = /^GSAT-Vocabulary-official-v[\d.]+(?: \(\d+\))?\.json$/i.test(filename);
    const plan = official ? planOfficialImport(activeBank, bank) : null;
    if (!plan) mergeBanks(activeBank, bank);
    pendingBank = { bank, plan, expected: JSON.stringify(activeBank) };
    const units = numberFormat.format(bank.units.length);
    const words = numberFormat.format(bank.words.length);
    const touchesExisting = bank.units.some(unit => activeBank.units.some(local => local.id === unit.id));
    bankPreviewSummary.textContent = official
      ? `將新增 ${plan.addedUnits} 個單元、${plan.addedWords} 個單字，保留本機 ${plan.keptUnits} 個同 ID 單元與 ${plan.keptWords} 個同 ID 單字。`
      : `此檔案包含 ${units} 個單元、${words} 個單字。${touchesExisting ? "確認匯入會依 ID 更新既有單元、單字或出題設定。" : ""}`;
    document.querySelector("#confirm-bank").disabled = Boolean(plan && !plan.addedUnits && !plan.addedWords);
    showBankStatus("");
    bankPreview.hidden = false;
    bankPreviewSummary.focus();
  } catch (error) {
    if (sequence === bankReadSequence) showBankStatus(`無法匯入。 ${error.message}`, true);
  }
}

async function confirmBankImport() {
  if (!pendingBank || bankSubmission || round || settingsScreen.hidden) return;
  const { bank: incoming, plan, expected } = pendingBank;
  if (plan && !plan.addedWords && !plan.addedUnits) return;
  const pending = bankSubmission = { cancelled: false };
  const button = document.querySelector("#confirm-bank");
  button.disabled = true;
  showBankStatus("等待儲存鎖，可在寫入前取消。");
  try {
    const saved = await writeBank((storage, bank) => plan
      ? storage.commitBatch(bank, expected, plan.candidate)
      : storage.importBank(bank, incoming), pending);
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

function downloadPrivateJSON(value, filename) {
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
  if (activeBank) downloadPrivateJSON(activeBank, "GSAT-Vocabulary-private.json");
}

async function backupLearning() {
  try {
    const { bank, history } = await learning().snapshot(activeBank);
    downloadPrivateJSON(makeLearningBackup(bank, history), "GSAT-Vocabulary-backup.json");
  } catch (error) {
    showRecovery("備份失敗。" + error.message);
  }
}
document.querySelector("#backup-learning").addEventListener("click", backupLearning);

const senseBackupStatus = document.querySelector("#sense-backup-status");
const senseRestoreFile = document.querySelector("#sense-restore-file");
document.querySelector("#backup-sense-private")?.addEventListener("click", async () => {
  try {
    await ensureSenseMigration(activeBank);
    const backup = await learning().withSense(null, tx => tx.capture());
    const stamp = new Date().toISOString().slice(0, 10);
    downloadPrivateJSON(backup, `GSAT-Sense-Private-${stamp}.json`);
    if (senseBackupStatus) senseBackupStatus.textContent = "已匯出詞義私人備份 JSON。";
  } catch (error) {
    if (senseBackupStatus) senseBackupStatus.textContent = "匯出詞義私人備份失敗：" + error.message;
  }
});
document.querySelector("#restore-sense-private")?.addEventListener("click", () => {
  senseRestoreFile?.click();
});
senseRestoreFile?.addEventListener("change", async () => {
  const file = senseRestoreFile.files?.[0];
  senseRestoreFile.value = "";
  if (!file) return;
  try {
    const text = await file.text();
    const nextRevision = await learning().withSense(null, tx => restoreSenseBackup(tx, text));
    revision = nextRevision;
    cachedSenseEngine = null;
    if (senseBackupStatus) senseBackupStatus.textContent = "已還原詞義私人備份，正在重新載入…";
    location.reload();
  } catch (error) {
    if (senseBackupStatus) senseBackupStatus.textContent = "還原詞義私人備份失敗：" + error.message;
  }
});
document.querySelector("#rollback-sense-migration")?.addEventListener("click", async () => {
  if (!window.confirm("確定要回滾最近一次詞義遷移嗎？已作答的紀錄都會完整保留。")) return;
  try {
    const res = await learning().withSense(null, async tx => {
      const rows = await tx.metadata();
      const head = rows.find(r => r.id[0] === "sense-v1" && r.id[2] === "head" && r.id[3] === "current")?.value;
      if (!head?.backupId) throw new Error("目前沒有可回滾的詞義遷移快照。");
      return rollbackSenseMigration(tx, head.backupId);
    });
    cachedSenseEngine = null;
    syncSenseEnableButton(true);
    if (senseBackupStatus) {
      senseBackupStatus.textContent = res.changed
        ? `已回滾詞義遷移（epoch ${res.epoch}），既有作答紀錄均已保留。`
        : "目前已經是回滾後的狀態。";
    }
  } catch (error) {
    if (senseBackupStatus) senseBackupStatus.textContent = "回滾失敗：" + error.message;
  }
});
document.querySelector("#enable-sense-migration")?.addEventListener("click", async () => {
  try {
    const res = await ensureSenseMigration(activeBank, { forceEnable: true });
    cachedSenseEngine = null;
    invalidateReviewReminder();
    void refreshReviewReminder({ force: true });
    if (senseBackupStatus) {
      senseBackupStatus.textContent = res
        ? `已重新啟用詞義學習系統（generation ${res.generation}）。`
        : "無法重新啟用，請確認目前沒有進行中的複習。";
    }
  } catch (error) {
    if (senseBackupStatus) senseBackupStatus.textContent = "重新啟用失敗：" + error.message;
  }
});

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
restoreOrphans.addEventListener("change", updateRestoreApply);

let restoreDraft, restoreBusy = false, restoreRead = 0;
const describeBackup = ({ bank, history }) =>
  `${bank.units.length} 個單元、${bank.words.length} 個單字、${history.mistakes.length} 筆錯題（其中 ${history.mistakes.filter(row => row.familiar).length} 筆已熟悉）、${history.quizResults.length} 筆成績`;

function chooseRestore() {
  try {
    if (activeBank && settingsScreen.hidden && recoveryPanel.hidden) {
      throw new Error("請先結束目前操作，再至設定還原備份。");
    }
    if (!learning().available) throw new Error("此瀏覽器不支援安全的跨分頁還原。請使用新版 Safari 或 Chrome。");
    restoreFile.click();
  } catch (error) {
    showRecovery(error.message);
  }
}

document.querySelector("#choose-restore").addEventListener("click", chooseRestore);
document.querySelector("#storage-restore").addEventListener("click", chooseRestore);
document.querySelector("#storage-reload").addEventListener("click", () => location.reload());
document.querySelector("#storage-rescue").addEventListener("click", async () => {
  try { downloadPrivateJSON(await learning().rescue(), "GSAT-Vocabulary-private-rescue.json"); }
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
    const current = await learning().snapshot(activeBank, { allowDamaged: true });
    if (sequence !== restoreRead || (settingsScreen.hidden && (activeBank || recoveryPanel.hidden))) return;
    restoreDraft = { source, current, backupRequested: false };
    document.querySelector("#restore-current").textContent = current.damaged
      ? "目前資料損毀，比對筆數不可用。請先下載私人原值，僅能用有效的完整備份復原。"
      : "目前資料：" + describeBackup(current) + orphanSummary(current.orphaned);
    restoreOrphans.checked = false;
    orphanNote.hidden = !orphanSummary(incoming.orphaned);
    restoreBackup.textContent = current.damaged ? "下載私人原值" : "先備份目前資料";
    document.querySelector("#restore-incoming").textContent =
      `備份資料（${incoming.appVersion} · ${incoming.createdAt}）：${describeBackup(incoming)}${orphanSummary(incoming.orphaned)}`;
    restoreStatus.textContent = "";
    restoreApply.disabled = true;
    restoreBackup.disabled = false;
    if (!restoreDialog.open) restoreDialog.showModal();
  } catch (error) {
    if (sequence === restoreRead) (settingsScreen.hidden ? showRecovery : showBankStatus)("無法預覽還原。 " + error.message, true);
  }
});

function orphanSummary({ mistakes, quizResults }) {
  return mistakes || quizResults ? `。其中 ${mistakes} 筆錯題及 ${quizResults} 筆成績缺少歷史對應` : "";
}

restoreBackup.addEventListener("click", async () => {
  const draft = restoreDraft;
  if (!draft || restoreBusy) return;
  restoreBusy = true;
  restoreBackup.disabled = true;
  try {
    if (draft.current.damaged) {
      downloadPrivateJSON(await learning().rescue(), "GSAT-Vocabulary-private-rescue.json");
    } else {
      const { bank, history } = draft.current;
      downloadPrivateJSON(makeLearningBackup(bank, history), "GSAT-Vocabulary-before-restore.json");
    }
    draft.backupRequested = true;
    restoreStatus.textContent = "已啟動下載。請先存妥檔案並關閉同網站舊版頁面，再確認還原。";
  } catch (error) {
    restoreStatus.textContent = error.message;
  } finally {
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
    const saved = await learning().restore(restoreDraft.source, restoreDraft.current.token, { keepOrphans: restoreOrphans.checked });
    revision = saved.revision;
    dismissBankPreview();
    selectedUnitId = null;
    applyBank(saved.bank);
    await refreshStudyCache();
    invalidateReviewReminder();
    await refreshReviewReminder({ force: true });
    recoveryPanel.hidden = loadStatus.hidden = true;
    reviewTab.disabled = false;
    settingsTab.disabled = false;
    showScreen(settingsScreen);
    closeRestoreDialog();
    showBankStatus("完整備份已還原。");
  } catch (error) {
    restoreDraft.backupRequested = false;
    restoreStatus.textContent = error.message;
  } finally {
    restoreBusy = false;
    restoreBackup.disabled = false;
    updateRestoreApply();
  }
});

let checkingRevision = false;
let storageRefreshTimer = null;
let storageRefreshBank = false;
let storageRefreshStudy = false;

async function flushCrossTabRefresh() {
  storageRefreshTimer = null;
  const checkBank = storageRefreshBank;
  const checkStudy = storageRefreshStudy;
  storageRefreshBank = storageRefreshStudy = false;
  if (!activeBank || round || !studyScreen.hidden) return;
  if (!reviewScreen.hidden && !openingReview) {
    void renderReview();
    return;
  }
  if (checkBank) {
    try {
      const latest = await learning().open();
      requireRevision(latest.revision);
      if (latest.bank && JSON.stringify(activeBank) !== JSON.stringify(latest.bank)) {
        applyBank(latest.bank);
      }
    } catch {}
  }
  if (checkStudy) {
    await refreshStudyCache({ render: false });
  }
  if (!round && studyScreen.hidden && activeBank) {
    void refreshReviewReminder({ force: true });
  }
}

window.addEventListener("storage", async event => {
  if (event.key === BANK_STORAGE_KEY || event.key === STORAGE_KEY) {
    const sameContent = typeof event.newValue === "string" && typeof event.oldValue === "string"
      && event.newValue.trim() === event.oldValue.trim();
    if (!sameContent) {
      if (!reviewScreen.hidden && !openingReview) {
        void renderReview();
      } else if (activeBank) {
        senseSyncDue = true;
        invalidateReviewReminder();
        if (event.key === BANK_STORAGE_KEY) storageRefreshBank = true;
        else storageRefreshStudy = true;
        if (!round && studyScreen.hidden) {
          clearTimeout(storageRefreshTimer);
          storageRefreshTimer = setTimeout(() => void flushCrossTabRefresh(), 150);
        }
      }
    }
  }
  if (event.key !== RESTORE_REVISION && event.key !== RESTORE_JOURNAL) return;
  if (checkingRevision || !activeBank) return;
  checkingRevision = true;
  try {
    const latest = await learning().open();
    requireRevision(latest.revision);
  } catch (error) {
    reviewRead++;
    clearReview();
    reviewLoaded = false;
    reviewContent.hidden = true;
    showRecovery(error.message);
  } finally {
    checkingRevision = false;
  }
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
  const unavailable = "需使用 HTTPS 或 localhost";
  if (!window.isSecureContext || !navigator.serviceWorker) {
    status.textContent = unavailable;
    return;
  }
  status.textContent = "準備中…";
  try {
    const scope = new URL("./", location.href).href;
    const existing = await navigator.serviceWorker.getRegistration(scope);
    const registration = existing?.scope === scope && existing.active
      ? existing
      : await retryDevUpdate(() => navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" }));
    swUpdater.watchRegistration(registration);
    if (existing?.scope === scope && existing.active && navigator.onLine !== false) {
      registration.update().catch(() => {});
    }
    const worker = registration.active ?? registration.installing ?? registration.waiting;
    await waitForOfflineWorker(worker);
    if (!await hasOfflineCache(worker)) throw new Error("離線資源不完整。");
    status.replaceChildren(checkIcon("status-tag-icon"), document.createTextNode("可離線使用"));
    status.classList.add("is-ready");
  } catch {
    status.textContent = "未就緒（可連網使用）";
  }
}

function waitForInstall(worker) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish("下載尚未完成，請稍後再檢查。"), 45000);
    function finish(error) {
      clearTimeout(timer);
      worker.removeEventListener("statechange", check);
      if (error) reject(new Error(error));
      else resolve();
    }
    function check() {
      if (worker.state === "redundant") finish("安裝失敗，仍保留原版。請稍後再試。");
      else if (["installed", "activated"].includes(worker.state)) finish();
    }
    worker.addEventListener("statechange", check);
    check();
  });
}

async function retryDevUpdate(operation) {
  if (location.hostname !== "gsat-vocab-dev-ccc8fd7.fizzybasin512.chatgpt.site") return operation();
  for (let attempt = 1; ; attempt++) {
    try {
      return await operation();
    } catch (error) {
      if (attempt >= 5 || navigator.onLine === false || error.name === "SecurityError") {
        throw new Error("DEV 更新檢查失敗，請確認網路後再試。原有資料會保留。", {cause:error});
      }
      await new Promise(resolve => setTimeout(resolve, 400 * attempt));
    }
  }
}

async function checkAppUpdate() {
  if (round || editor) return;
  const button = document.querySelector("#check-update"), status = document.querySelector("#update-status");
  button.disabled = true;
  status.textContent = "正在檢查更新…";
  try {
    if (!navigator.serviceWorker || !window.isSecureContext) throw new Error("請使用 HTTPS 或 localhost。");
    const scope = new URL("./", location.href).href;
    let registration = await navigator.serviceWorker.getRegistration(scope);
    if (!registration || registration.scope !== scope) {
      registration = await retryDevUpdate(() => navigator.serviceWorker.register("./sw.js", {updateViaCache:"none"}));
    } else if (!registration.installing && !registration.waiting) {
      swUpdater.watchRegistration(registration);
      const failure = await swUpdater.retry(reg => retryDevUpdate(() => reg.update()), { announce: false });
      if (failure) throw new Error(UPDATE_FAILED_DESC[failure]);
    }
    swUpdater.watchRegistration(registration, { force: true });
    if (registration.installing) {
      status.textContent = "正在安裝更新…";
      await waitForInstall(registration.installing);
    }
    if (registration.waiting) {
      swUpdater.watchRegistration(registration, { force: true });
      status.textContent = "有新版本可更新，請點擊上方「立即更新」套用並重新載入。";
      return;
    }
    if (!registration.active || !await hasOfflineCache(registration.active)) {
      throw new Error("離線資源尚未就緒，無法確認更新。請連網後再試。");
    }
    await prepareOffline();
    if (location.hostname === "gsat-vocab-dev-ccc8fd7.fizzybasin512.chatgpt.site") {
      const info = await retryDevUpdate(async () => {
        const response = await fetch("./dev-version.json", {cache:"no-store"});
        if (!response.ok) throw new Error("HTTP " + response.status);
        return response.json();
      });
      status.textContent = info.connected
        ? "DEV 站版本 " + info.commit.slice(0, 7) + "，目前沒有待安裝的更新。"
        : "DEV 站暫時無法確認 GitHub 版本，請稍後再試。";
    } else {
      status.textContent = "網站目前沒有待安裝的更新。";
    }
  } catch (error) {
    status.textContent = error.message;
  } finally {
    button.disabled = false;
  }
}

function createSwUpdateController({
  serviceWorker,
  onInstalling = () => {},
  onReady,
  onClear,
  onApplying,
  onError,
  onFailed = () => {},
  onSlow = () => {},
  reload,
  confirmApply = () => true,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
}) {
  const watchedRegs = new WeakSet();
  const watchedWorkers = new WeakSet();
  let registration = null;
  let installingWorker = null;
  let waitingWorker = null;
  let dismissedWorker = null;
  let applying = false;
  let reloaded = false;
  let controllerBound = false;
  let fallbackTimer = null;
  let slowTimer = null;
  let slowWorker = null; // still downloading after a long time, which is not a failure
  let failed = null; // why the last download failed, while nothing newer is ready
  let quiet = false; // closed by the learner: later automatic tries stay silent until one is ready

  function clearSlow() {
    if (slowTimer !== null) {
      clearTimer(slowTimer);
      slowTimer = null;
    }
  }

  function fail(reason) {
    if (applying || waitingWorker || !serviceWorker?.controller) return;
    failed = reason;
    if (!quiet) onFailed(reason);
  }

  function watchSlow(worker) {
    clearSlow();
    slowTimer = setTimer(() => {
      slowTimer = null;
      if (worker.state !== "installing") return;
      slowWorker = worker;
      if (!failed && !quiet && dismissedWorker !== worker) onSlow();
    }, 90000);
  }

  function clearFallback() {
    if (fallbackTimer !== null) {
      clearTimer(fallbackTimer);
      fallbackTimer = null;
    }
  }

  function triggerReload() {
    if (reloaded) return;
    reloaded = true;
    clearFallback();
    reload();
  }

  function bindControllerChange() {
    if (controllerBound || !serviceWorker?.addEventListener) return;
    controllerBound = true;
    serviceWorker.addEventListener("controllerchange", () => {
      if (applying) triggerReload();
    });
  }

  function notifyInstalling(worker, { force = false } = {}) {
    if (!worker || !serviceWorker?.controller) return false;
    if (installingWorker !== worker) watchSlow(worker);
    installingWorker = worker;
    if (force) { failed = null; quiet = false; }
    // After a failure the notice stays as it is while the app tries again by itself.
    if (!failed && !quiet && (force || dismissedWorker !== worker)) {
      dismissedWorker = null;
      if (slowWorker === worker) onSlow();
      else onInstalling(worker);
    }
    return true;
  }

  function notifyWaiting(worker, { force = false } = {}) {
    if (!worker || !serviceWorker?.controller) return false;
    if (installingWorker === worker) installingWorker = null;
    waitingWorker = worker;
    clearSlow();
    failed = null;
    quiet = false;
    if (force || dismissedWorker !== worker) {
      dismissedWorker = null;
      onReady(worker);
    }
    return true;
  }

  function watchInstalling(worker, reg, { force = false } = {}) {
    if (!worker) return;
    if (worker.state === "installing" && serviceWorker?.controller) {
      notifyInstalling(worker, { force });
    }
    if (watchedWorkers.has(worker)) return;
    watchedWorkers.add(worker);
    let downloaded = worker.state !== "installing";
    worker.addEventListener("statechange", () => {
      if (worker.state !== "installing" && worker.state !== "redundant") downloaded = true;
      if (worker.state === "installed" && serviceWorker?.controller) {
        notifyWaiting(reg.waiting ?? worker);
      } else if (worker.state === "redundant") {
        if (installingWorker === worker) installingWorker = null;
        if (waitingWorker === worker) waitingWorker = null;
        if (waitingWorker || installingWorker) return;
        clearSlow();
        if (!downloaded && serviceWorker?.controller) fail("download");
        else onClear();
      }
    });
  }

  function watchRegistration(reg, { force = false } = {}) {
    if (!reg) return false;
    registration = reg;
    bindControllerChange();
    if (!watchedRegs.has(reg)) {
      watchedRegs.add(reg);
      reg.addEventListener("updatefound", () => {
        if (reg.installing) watchInstalling(reg.installing, reg);
      });
    }
    if (reg.installing) watchInstalling(reg.installing, reg, { force });
    if (reg.waiting && serviceWorker?.controller) {
      return notifyWaiting(reg.waiting, { force });
    }
    return false;
  }

  function dismiss() {
    dismissedWorker = waitingWorker ?? installingWorker;
    if (!waitingWorker) quiet = true;
    onClear();
  }

  // Only downloads again. The installed version and everything stored stay as they are.
  // Resolves to why it failed, or null.
  async function retry(check, { announce = true } = {}) {
    const reg = registration;
    if (!reg) return null;
    failed = null;
    quiet = false;
    if (reg.waiting || reg.installing) {
      watchRegistration(reg, { force: true });
      return null;
    }
    if (announce) onInstalling();
    try {
      await check(reg);
    } catch {
      fail("check");
      return failed;
    }
    watchRegistration(reg);
    if (!failed && !reg.installing && !reg.waiting) onClear(); // nothing newer any more
    return failed;
  }

  function apply() {
    if (applying || !confirmApply()) return false;
    const target = registration?.waiting ?? waitingWorker;
    if (!target && (registration?.installing ?? installingWorker)) return false;
    applying = true;
    onApplying();
    bindControllerChange();
    if (!target || target.state === "activated") {
      triggerReload();
      return true;
    }
    fallbackTimer = setTimer(() => {
      if (reloaded) return;
      if (target.state === "activated") {
        triggerReload();
        return;
      }
      applying = false;
      onError("更新套用逾時，請再點一次「立即更新」或重新整理頁面。");
    }, 6000);
    try {
      target.postMessage({ type: "GSAT_SKIP_WAITING" });
    } catch {
      clearFallback();
      applying = false;
      onError("無法套用更新，請重新整理頁面。");
      return false;
    }
    return true;
  }

  return {
    watchRegistration,
    dismiss,
    apply,
    retry,
    hasFailed: () => Boolean(failed) && !(registration?.waiting ?? waitingWorker),
    hasWaiting: () => Boolean(registration?.waiting ?? waitingWorker),
    isUpdating: () => Boolean(registration?.waiting ?? waitingWorker ?? registration?.installing ?? installingWorker),
  };
}

const updateBanner = document.querySelector("#update-banner");
const updateBannerTitle = document.querySelector("#update-banner-title");
const updateBannerDesc = document.querySelector("#update-banner-desc");
const updateApplyButton = document.querySelector("#update-apply");
const updateDismissButton = document.querySelector("#update-dismiss");
const DEFAULT_UPDATE_DESC = "點擊立即更新以套用最新內容並重新載入。";
const UPDATE_FAILED_DESC = {
  download: "新版本下載失敗，目前仍使用原來的版本，學習紀錄不受影響。請確認網路後按「再試一次」，App 稍後也會自動重試。",
  check: "暫時連不上更新伺服器，目前仍使用原來的版本，學習紀錄不受影響。請確認網路後按「再試一次」。",
};
const UPDATE_SLOW_DESC = "下載比平常久，仍在進行，完成後按鈕會變成「立即更新」。這段時間可以照常使用，學習紀錄不受影響。若一直沒有完成，請完全關閉 App 再打開。";
const setUpdateTitle = text => { if (updateBannerTitle) updateBannerTitle.textContent = text; };
const SW_UPDATE_COOLDOWN_MS = 5000;
const SW_UPDATE_POLL_MS = 30000;

const swUpdater = createSwUpdateController({
  serviceWorker: navigator.serviceWorker,
  onInstalling: () => {
    if (!updateBanner) return;
    setUpdateTitle("有新版本可更新");
    if (updateBannerDesc) updateBannerDesc.textContent = "正在下載新版本，完成後即可點擊更新…";
    if (updateApplyButton) {
      updateApplyButton.disabled = true;
      updateApplyButton.textContent = "下載中…";
    }
    if (updateDismissButton) updateDismissButton.disabled = false;
    updateBanner.hidden = false;
  },
  onSlow: () => {
    if (!updateBanner) return;
    setUpdateTitle("新版本仍在下載");
    if (updateBannerDesc) updateBannerDesc.textContent = UPDATE_SLOW_DESC;
    if (updateApplyButton) {
      updateApplyButton.disabled = true;
      updateApplyButton.textContent = "下載中…";
    }
    if (updateDismissButton) updateDismissButton.disabled = false;
    updateBanner.hidden = false;
  },
  onReady: () => {
    if (!updateBanner) return;
    setUpdateTitle("有新版本可更新");
    if (updateBannerDesc) updateBannerDesc.textContent = DEFAULT_UPDATE_DESC;
    if (updateApplyButton) {
      updateApplyButton.disabled = false;
      updateApplyButton.textContent = "立即更新";
    }
    if (updateDismissButton) updateDismissButton.disabled = false;
    updateBanner.hidden = false;
  },
  onClear: () => {
    if (updateBanner) updateBanner.hidden = true;
  },
  onApplying: () => {
    if (updateApplyButton) {
      updateApplyButton.disabled = true;
      updateApplyButton.textContent = "更新中…";
    }
    if (updateDismissButton) updateDismissButton.disabled = true;
    setUpdateTitle("有新版本可更新");
    if (updateBannerDesc) updateBannerDesc.textContent = "正在套用新版本並重新載入…";
  },
  onError: message => {
    if (updateApplyButton) {
      updateApplyButton.disabled = false;
      updateApplyButton.textContent = "立即更新";
    }
    if (updateDismissButton) updateDismissButton.disabled = false;
    setUpdateTitle("更新失敗");
    if (updateBannerDesc) updateBannerDesc.textContent = message;
  },
  onFailed: reason => {
    if (!updateBanner) return;
    setUpdateTitle("更新失敗");
    if (updateBannerDesc) updateBannerDesc.textContent = UPDATE_FAILED_DESC[reason];
    if (updateApplyButton) {
      updateApplyButton.disabled = false;
      updateApplyButton.textContent = "再試一次";
    }
    if (updateDismissButton) updateDismissButton.disabled = false;
    updateBanner.hidden = false;
  },
  confirmApply: () => confirmLeaveRound() && confirmLeaveEditor(),
  reload: () => location.reload(),
});

let lastBackgroundSwCheck = 0;
async function checkSwUpdateInBackground({ force = false } = {}) {
  if (!window.isSecureContext || !navigator.serviceWorker || navigator.onLine === false) return;
  if (round || editor || swUpdater.isUpdating()) return;
  const now = Date.now();
  if (!force && now - lastBackgroundSwCheck < SW_UPDATE_COOLDOWN_MS) return;
  lastBackgroundSwCheck = now;
  try {
    const scope = new URL("./", location.href).href;
    const registration = await navigator.serviceWorker.getRegistration(scope);
    if (!registration || registration.scope !== scope) return;
    swUpdater.watchRegistration(registration);
    if (!registration.installing && !registration.waiting) {
      await registration.update();
    }
  } catch {}
}

if (window.isSecureContext && navigator.serviceWorker) {
  window.addEventListener("online", () => void checkSwUpdateInBackground({ force: true }));
  window.addEventListener("pageshow", () => void checkSwUpdateInBackground());
  setInterval(() => {
    if (document.visibilityState === "visible") void checkSwUpdateInBackground();
  }, SW_UPDATE_POLL_MS);
}

updateApplyButton?.addEventListener("click", () => {
  if (swUpdater.hasFailed()) void swUpdater.retry(reg => retryDevUpdate(() => reg.update()));
  else swUpdater.apply();
});
updateDismissButton?.addEventListener("click", () => swUpdater.dismiss());

// Event bindings
document.querySelector("#check-update").addEventListener("click", () => void checkAppUpdate());
document.querySelector("#empty-go-settings").addEventListener("click", showSettings);
document.querySelector("#back-button").addEventListener("click", showHome);
document.querySelector("#add-unit").addEventListener("click", () => openUnitEditor(null, "settings"));
document.querySelector("#settings-manage-units").addEventListener("click", showSettingsUnits);
document.querySelector("#settings-units-back").addEventListener("click", showSettings);
document.querySelector("#settings-units-add").addEventListener("click", () => openUnitEditor(null, "settings-units"));
document.querySelector("#edit-unit").addEventListener("click", () => openUnitEditor(selectedUnitId, "detail"));
document.querySelector("#manage-words").addEventListener("click", () => {
  wordManagerReturn = "detail";
  showWordManager();
});
document.querySelector("#back-from-words").addEventListener("click", () => {
  if (wordManagerReturn === "settings-units") showSettingsUnits();
  else showUnitDetail();
});
document.querySelector("#add-word").addEventListener("click", () => openWordEditor());
wordSearch.addEventListener("input", renderManagedWords);

for (const button of document.querySelectorAll("[data-cancel-editor]")) {
  button.addEventListener("click", cancelEditor);
}
for (const form of [unitForm, wordForm]) {
  form.addEventListener("input", event => {
    if (form === wordForm) {
      if (["part", "meanings", "linkedPart", "linkedMeaning"].includes(event.target.name)) updateQuizChoices();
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

unitsTab.addEventListener("click", () => { if (currentScreen !== home) showHome(); });
reviewTab.addEventListener("click", () => { if (currentScreen !== reviewScreen) showReview(); });
settingsTab.addEventListener("click", () => { if (currentScreen !== settingsScreen) showSettings(); });

reviewStart.addEventListener("click", () => startReviewQuiz());
sheetStart.addEventListener("click", () => {
  closeReviewSheets();
  void startReviewQuiz();
});

startQuizButton.addEventListener("click", () => startQuiz());
document.querySelector("#retry-quiz").addEventListener("click", () => {
  if (lastResultWasReview) startReviewQuiz();
  else if (lastMix) startMix(lastMix, lastMixLimit);
  else startQuiz(lastResultWasAdvanced, lastMixLimit);
});
resultBack.addEventListener("click", () => {
  if (lastResultWasReview && !lastResultFromHome) showReview();
  else showHome();
});
// Leaving usually only pauses. Tells whether something would be lost instead: the stored
// place decides, read after an answer that is still being saved.
async function leavingEnds(ending) {
  const typed = document.querySelector("#quiz-options input")?.value.trim();
  const started = () => ending.index > 0 || ending.answer !== null;
  if (!started() && !typed) return false;
  const place = ending.isReview ? senseEngine().activeSession() : engine().loadQuiz().then(saved =>
    saved?.answers.length ? saved.plan : null);
  const slow = new Promise(resolve => setTimeout(resolve, 1500));
  // Without an answer in time, ask rather than lose the round silently.
  const stored = await Promise.race([place, slow]).catch(() => null);
  if (stored?.id === ending.id) return false;
  // Every question is answered: only the result was left to show.
  return !(ending.index + 1 >= ending.questions.length && ["correct", "wrong", "read"].includes(ending.answer));
}
let leaving = false;
document.querySelector("#leave-quiz").addEventListener("click", async event => {
  if (leaving) return;
  const ending = round, button = event.currentTarget;
  if (ending) {
    leaving = true;
    let ends;
    try {
      ends = await leavingEnds(ending);
      if (round !== ending) return;
      if (ends && (!await confirmEnd(ending.isReview ? "複習" : "測驗", button, "離開並結束") || round !== ending)) return;
    } finally {
      leaving = false;
    }
    // The button said that it ends, even if the place could not be read in time. Only this
    // round, compared inside the lock, and before the next page reads what is unfinished.
    if (ends) {
      const {id, isReview, senseMode} = ending;
      void (isReview ? (senseMode ? senseEngine() : engine()).abandon(id) : engine().abandonQuiz(id))
        .catch(error => console.warn("無法結束這一輪：", error));
    }
  }
  if (round?.isReview) {
    discardRound();
    await engine().pause().catch(() => {});
    invalidateReviewReminder();
    showReview();
  } else if (round?.mixed) {
    invalidateReviewReminder();
    showHome();
  } else if (confirmLeaveRound()) {
    invalidateReviewReminder();
    void refreshReviewReminder();
    showUnitDetail();
  }
});
unsureButton.addEventListener("click", () => {
  if (round) answerQuestion(round, round.index, UNSURE);
});
replayButton.addEventListener("click", replayQuestion);
// A second tap right after 下一題 would land on whatever the next question has there.
// Only the same spot counts as a second tap. Keys and screen readers give no spot (detail 0).
let nextTap = null;
const TAP_AGAIN_MS = 350, TAP_AGAIN_PX = 24;
document.addEventListener("click", event => {
  if (!nextTap || !event.detail) return;
  const again = performance.now() - nextTap.at < TAP_AGAIN_MS &&
    Math.hypot(event.clientX - nextTap.x, event.clientY - nextTap.y) <= TAP_AGAIN_PX;
  if (!again) { nextTap = null; return; }
  nextTap.at = performance.now();
  event.preventDefault();
  event.stopPropagation();
}, true);
nextButton.addEventListener("click", event => {
  if (!waitsForNext()) return;
  if (showsTypedMeaning() && event.detail) nextTap = {x: event.clientX, y: event.clientY, at: performance.now()};
  advanceQuestion();
});

// Keyboard shortcuts in focus quiz mode
document.addEventListener("keydown", event => {
  if (!round || quizScreen.hidden || endSheet.open) return;
  const tag = event.target?.tagName;
  if (tag === "SUMMARY" || tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
  if (event.metaKey || event.ctrlKey || event.altKey) return;

  const key = event.key.toLowerCase();
  // The Enter that sent the answer, or picked its last characters, must not press anything
  // on the answer too, however long it is held.
  if (key === "enter" && showsTypedMeaning() && (event.repeat || event.isComposing || event.keyCode === 229)) {
    event.preventDefault();
    return;
  }
  if (event.target === replayButton && (key === "enter" || key === " ")) return;
  if (round.answer === null && !["spelling", "meaning"].includes(round.questions[round.index].skill)) {
    const map = { "1": 0, "2": 1, "3": 2, "4": 3, a: 0, b: 1, c: 2, d: 3 };
    if (Object.hasOwn(map, key)) {
      event.preventDefault();
      answerQuestion(round, round.index, map[key]);
    }
  } else if (!event.target?.closest?.(".quiz-claim-choices") && waitsForNext() && (key === "enter" || key === " ")) {
    event.preventDefault();
    advanceQuestion();
  }
});

window.addEventListener("pagehide", () => {
  if (!round) return;
  const { isReview, mixed } = round;
  discardRound();
  invalidateReviewReminder();
  if (mixed && !isReview) showScreen(home);
  else if (isReview) {
    showScreen(reviewScreen);
    renderReview();
  } else {
    showUnitDetail();
  }
});

let lastForegroundCheck = 0;
function onAppForeground() {
  if (document.visibilityState === "hidden" || !activeBank || round) return;
  const now = Date.now();
  if (now - lastForegroundCheck < 2000) return;
  lastForegroundCheck = now;
  void checkSwUpdateInBackground();
  if (!reviewScreen.hidden && !openingReview) return void renderReview();
  invalidateReviewReminder();
  void refreshReviewReminder({ force: true });
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") onAppForeground();
});
window.addEventListener("focus", onAppForeground);

document.querySelector(".app-version").textContent = "v" + APP_VERSION;
start().then(setupSync);
prepareOffline();

// ==========================================================================
// Device Registration & Automatic Google Sheets Sync (v0.13.0 contract)
// ==========================================================================
const syncStatus = document.querySelector("#sync-status");
const clientField = document.querySelector("#google-id");
const clientKey = "gsat:sheets-client";
const studyRowsKey = "gsat:sheets-study:v1";
const kindsKey = "gsat:sheets-kinds:v1";
let studyRows = new Map();
// Re-downloaded on sync, so it stays out of backups that older versions must read.
const senseExamplesKey = "gsat:sheets-sense-examples:v1";
let senseExampleRows = [];
let sheetKinds = new Map();
const aliasKey = "gsat:sheets-aliases";
function loadSyncCaches() {
  const map = key => new Map(JSON.parse(localStorage.getItem(key) || "[]"));
  try { aliases = map(aliasKey); } catch {}
  try { studyRows = map(studyRowsKey); } catch {}
  // The same content stays the same object, so that the next answer need not check the bank again.
  try {
    const next = map(kindsKey);
    if (JSON.stringify([...next]) !== JSON.stringify([...sheetKinds])) sheetKinds = next;
  } catch {}
  // Damaged approvals count as none.
  try { senseExampleRows = parseStoredSenseExamples(localStorage.getItem(senseExamplesKey)); }
  catch { senseExampleRows = []; }
}
const studyRowCount = column =>
  [...studyRows.values()].filter(row => typeof row[column] === "string" && row[column].trim()).length;
let nextPull = 0;
const syncButton = document.querySelector("#sync-now");
const syncButtonLabel = syncButton.querySelector(".row-label");
const disconnect = document.querySelector("#disconnect");
const connect = document.querySelector("#connect");
const deviceChannel = typeof BroadcastChannel === "function" ? new BroadcastChannel("gsat-device-sync") : null;

function setDevice(value) {
  token = value;
  if (!production) {
    syncButtonLabel.textContent = "登入 Google 並讀取題庫";
    connect.textContent = "Google 唯讀授權";
    connect.closest("details").querySelector(".footnote").textContent = "開發版僅讀取題庫，不上傳作答。";
    document.querySelector("#auto-state").textContent = "DEV 僅手動同步，關閉網頁後需重新授權。";
    return;
  }
  syncButtonLabel.textContent = value ? "立即同步" : "連結並自動同步";
  disconnect.hidden = !value;
  connect.hidden = Boolean(value);
  if (value) document.querySelector("#auto-state").textContent = "自動同步題庫與作答。按「立即同步」並授權 Google，即可一起更新 KK 音標、例句與搭配詞。";
  else document.querySelector("#auto-state").textContent = "首次連結後會記住此裝置，開啟時更新題庫並上傳待傳作答。僅限私人裝置使用。";
}

async function forgetDevice(old) {
  if (!old || old !== token) return;
  connection++;
  setDevice(null);
  await navigator.locks.request("gsat:enroll", async () => { if (await deviceStore() === old) await deviceStore(null); });
  localStorage.removeItem(clientKey);
  deviceChannel?.postMessage("changed");
}

let token, aliases = new Map(), syncing = false, sending = false, connection = 0;

async function showQueue() {
  const label = document.querySelector("#queue-status");
  try {
    const [waiting, held] = await Promise.all([pendingCount(), heldCount()]);
    label.textContent = (production ? "待上傳作答 " : "本機待傳紀錄（DEV 不上傳）") + waiting + " 筆" +
      (held ? `。另有 ${held} 筆拼字、填中文或不確定的作答先存在本機${production ? "，同步服務支援後會自動補傳" : ""}。` : "");
  }
  catch { label.textContent = "無法讀取逐題紀錄，請確認瀏覽器儲存空間。"; }
}

// Spelling and unsure answers wait until the service says it accepts them. An
// older service answers "check" without this field. Ask again later, not every time.
let blanksAccepted = false, nextBlankCheck = 0;
async function serviceAcceptsBlanks(key) {
  if (blanksAccepted || Date.now() < nextBlankCheck) return blanksAccepted;
  nextBlankCheck = Date.now() + 600000;
  try { blanksAccepted = (await syncService(key, "check"))?.answers >= 2; }
  catch (error) { if (error.revoked) throw error; }
  return blanksAccepted;
}

async function flushEvents() {
  if (!production || !token || !navigator.onLine || sending || disconnect.disabled) return;
  const status = document.querySelector("#upload-status");
  status.hidden = true;
  const key = token;
  sending = true;
  try {
    while (token === key && !disconnect.disabled) {
      let batch = await pendingEvents();
      const waiting = !batch.length;
      if (waiting) {
        batch = await heldEvents(round?.appeal);
        if (!batch.length || !await serviceAcceptsBlanks(key)) break;
      }
      if (token !== key || disconnect.disabled) break;
      try { await syncService(key, "append", batch.map(e => e.row)); }
      catch (error) {
        // The service may have gone back to an older version: ask before the retry.
        if (waiting) { blanksAccepted = false; nextBlankCheck = 0; }
        throw error;
      }
      // Nothing left the queue: what is stored is no longer what was sent. Never send it in a circle.
      if (!await learning().writeStudy(revision, () => markSent(batch))) break;
    }
  } catch (e) {
    if (e.revoked) await forgetDevice(key);
    status.hidden = false;
    status.textContent = "作答紀錄待重送。" + e.message;
  } finally {
    sending = false;
    showQueue();
  }
}

async function synchronize(snapshot = false, login = false, withStudy = false) {
  if (syncing || !activeBank) return;
  const generation = connection;
  let current = token;
  syncing = true;
  try {
    syncStatus.textContent = "正在核對題庫…";
    if (!snapshot && !localStorage.getItem("gsat:sheet")) {
      throw Error("請用私人連結或試算表 ID 連結題庫，也可以載入私人題庫 JSON。");
    }
    let fullData, access;
    if (!snapshot && (!production || withStudy)) {
      syncStatus.textContent = "等待 Google 授權…";
      access = await authorize(clientField.value.trim(), true);
      syncStatus.textContent = "已取得唯讀授權，正在下載題庫…";
      fullData = await readSheets(access);
      syncStatus.textContent = "已下載，正在核對單字與單元…";
    } else if (!snapshot && (!token || login)) {
      const id = clientField.value.trim();
      syncStatus.textContent = "等待 Google 授權…";
      access = await authorize(id);
      if (generation !== connection) return;
      const key = await navigator.locks.request("gsat:enroll", async () => {
        const existing = await deviceStore();
        if (existing) return existing;
        const issued = await registerDevice(access);
        try { await deviceStore(issued); }
        catch (error) {
          await syncService(issued, "disconnect").catch(() => {});
          throw error;
        }
        return issued;
      });
      if (generation !== connection) return;
      setDevice(key);
      current = key;
      deviceChannel?.postMessage("changed");
      localStorage.setItem(clientKey, id);
      syncStatus.textContent = "已登入，正在讀取 Google 題庫…";
      fullData = await readSheets(access);
    }
    const newExamples = fullData ? await readSenseExamples(access) : null;
    if (snapshot) await verifySource(snapshot.sheet);
    const data = snapshot ? snapshot.data : fullData ?? await syncService(token, "read");
    const withRows = fullData || (!snapshot && completeStudyColumns(data[1]));
    if (generation !== connection) return;
    if (round || (home.hidden && settingsScreen.hidden) || editor || pendingBank || !recoveryPanel.hidden) {
      nextPull = 0;
      syncStatus.textContent = "回到單元首頁或設定頁後更新題庫，作答會繼續同步。";
      return;
    }
    const baselineKey = "gsat:sheets-imported";
    const baseline = new Map(JSON.parse(localStorage.getItem(baselineKey) || "[]"));
    const result = prepareSheets(activeBank, data, baseline);
    const expected = JSON.stringify(activeBank);
    const bankChanged = JSON.stringify(result.bank) !== expected;
    const unread = fullData?.[3] ?? [];
    // Atomic sync write with two-pass shrink-first rollback on failure.
    const saved = await writeBank((_bankStorage, bank) => {
      let nextBank = bank;
      const entries = [];
      if (bankChanged) {
        let nextRaw = null;
        const staging = {
          getItem: key => key === BANK_STORAGE_KEY ? expected : null,
          setItem: (key, value) => { if (key === BANK_STORAGE_KEY) nextRaw = value; },
        };
        nextBank = createBankStorage(staging).commitBatch(bank, expected, result.bank);
        entries.push([BANK_STORAGE_KEY, nextRaw]);
      }
      entries.push([aliasKey, JSON.stringify([...result.aliases])]);
      entries.push([baselineKey, JSON.stringify([...result.imported])]);
      if (unread.length) {
        // Another tab may have synced since this one read its copy.
        let previous = studyRows;
        try { previous = new Map(JSON.parse(localStorage.getItem(studyRowsKey) || "[]")); } catch {}
        keepUnreadStudy(result, previous, unread);
      }
      if (withRows) entries.push([studyRowsKey, JSON.stringify([...result.studyRows])]);
      if (result.kinds) entries.push([kindsKey, JSON.stringify([...result.kinds])]);
      if (newExamples) entries.push([senseExamplesKey, JSON.stringify(newExamples)]);
      writeSyncStorageAtomically(localStorage, entries);
      return nextBank;
    }, {});
    if (snapshot) {
      localStorage.setItem("gsat:sheet", snapshot.sheet);
      document.querySelector("#pair-panel").hidden = true;
    }
    aliases = result.aliases;
    if (withRows) studyRows = result.studyRows;
    if (result.kinds) sheetKinds = result.kinds;
    if (newExamples) senseExampleRows = newExamples;
    if (bankChanged) applyBank(saved);
    if (!snapshot) nextPull = Date.now() + 300000;
    syncStatus.textContent = (snapshot ? "私人快照" : "Google 題庫") + "已核對 " + aliases.size + " 筆。" +
      (withRows ? `其中含例句的單字有 ${studyRowCount(1)} 筆，有 KK 音標的有 ${studyRowCount(7)} 筆。` : "") +
      (unread.length ? `找不到唯一的「${unread.join("」「")}」欄，沿用上次的內容，請檢查試算表標題。` : "") +
      (fullData && !newExamples ? "無法讀取「詞義例句」分頁，沿用上次的詞義例句。" : "");
  } catch (e) {
    syncStatus.textContent = production || snapshot ? e.message : syncStatus.textContent + " " + e.message;
    if (e.revoked) await forgetDevice(current);
  } finally {
    syncing = false;
    if (!snapshot) await flushEvents();
  }
}

async function setupSync() {
  const panel = document.querySelector("#pair-panel");
  const input = document.querySelector("#pair-source");
  const save = document.querySelector("#pair-save");
  const linked = new URLSearchParams(location.hash.slice(1)).get("sheet");
  if (linked) {
    history.replaceState(null, "", location.pathname + location.search);
    try {
      await verifySource(linked);
      localStorage.setItem("gsat:sheet", linked);
      syncStatus.textContent = "已連結私人試算表，請按同步並選擇 Google 帳號。";
    } catch {
      syncStatus.textContent = "無法連結私人試算表，請確認連結或載入私人題庫檔。";
    }
  }
  if (defaultSheet && !localStorage.getItem("gsat:sheet")) {
    await verifySource(defaultSheet);
    localStorage.setItem("gsat:sheet", defaultSheet);
  }
  panel.hidden = !!localStorage.getItem("gsat:sheet");
  if (panel.hidden && navigator.onLine) prepareIdentity().catch(() => {});
  save.onclick = async () => {
    save.disabled = true;
    try {
      const text = input.value.trim();
      let id = text;
      if (text.startsWith("https://")) {
        const url = new URL(text);
        id = new URLSearchParams(url.hash.slice(1)).get("sheet") || url.pathname.split("/d/")[1]?.split("/")[0];
      }
      if (!id) throw Error();
      await verifySource(id);
      localStorage.setItem("gsat:sheet", id);
      input.value = "";
      panel.hidden = true;
      syncStatus.textContent = "已連結私人試算表，請按下方同步。";
      prepareIdentity().catch(() => {});
    } catch {
      syncStatus.textContent = "無法連結，請確認試算表 ID 或私人連結，並允許儲存網站資料。";
    } finally {
      save.disabled = false;
    }
  };
  if (!activeBank) return;
  try {
    clientField.value = localStorage.getItem(clientKey) || clientField.defaultValue;
  } catch {}
  try { setDevice(production ? await deviceStore() : null); }
  catch { syncStatus.textContent = "無法讀取裝置授權，請檢查網站儲存空間。"; }
  const picker = document.querySelector("#snapshot-file");
  document.querySelector("#snapshot").onclick = () => picker.click();
  picker.onchange = async () => {
    const file = picker.files[0];
    picker.value = "";
    if (!file) return;
    try {
      if (file.size > 5000000) throw Error();
      const snapshot = JSON.parse(await file.text());
      if (!snapshot?.sheet || !Array.isArray(snapshot.data)) throw Error();
      await synchronize(snapshot);
    } catch {
      syncStatus.textContent = "請選取正確的私人題庫快照檔。";
    }
  };
  syncButton.onclick = () => synchronize(false, false, Boolean(token));
  connect.onclick = () => synchronize(false, true);
  disconnect.onclick = async () => {
    const old = token;
    if (!old) return;
    disconnect.disabled = true;
    try {
      await syncService(old, "disconnect");
      await forgetDevice(old);
      syncStatus.textContent = "已撤銷此裝置，待傳作答保留在本機。";
    } catch (error) {
      if (error.revoked) await forgetDevice(old);
      syncStatus.textContent = error.revoked ? error.message : "撤銷未確認，請連網後再試。";
    } finally {
      disconnect.disabled = false;
    }
  };
  document.querySelector("#export-events").onclick = async () => {
    try {
      const rows = await historyRows();
      downloadJSONBlob(new Blob([JSON.stringify({ headers, rows })], { type: "application/json" }), "GSAT-attempts.json");
    } catch (e) {
      syncStatus.textContent = e.message;
    }
  };
  showQueue();
  const resume = (force = false) => {
    if (!navigator.onLine || !token || document.hidden) return;
    if (force && !syncing) nextPull = 0;
    if ((!home.hidden || !settingsScreen.hidden) && !editor && !pendingBank && !syncing && Date.now() >= nextPull) {
      nextPull = Date.now() + 60000;
      synchronize();
    }
    flushEvents();
  };
  if (production && deviceChannel) {
    deviceChannel.onmessage = async () => {
      const saved = await deviceStore();
      if (saved === token) return;
      connection++;
      setDevice(saved);
      if (!saved) syncStatus.textContent = "已停止自動同步。";
      else resume(true);
    };
  }
  window.setInterval(() => resume(), 60000);
  window.addEventListener("online", () => resume(true));
  window.addEventListener("pageshow", e => { if (e.persisted) resume(true); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) resume(true); });
  new MutationObserver(() => { if (!home.hidden) resume(); }).observe(home, { attributes: true, attributeFilter: ["hidden"] });
  if (token) resume(true);
  else if (localStorage.getItem(clientKey)) {
    syncStatus.textContent = "請再登入一次，啟用這台裝置的長期自動同步。";
    if (navigator.onLine) prepareIdentity().catch(() => {});
  }
}
