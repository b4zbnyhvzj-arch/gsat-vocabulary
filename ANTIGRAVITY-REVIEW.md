# 錯題本介面契約 · v0.15.0 DEV

使用原生 ES Modules。沿用現有的 `learning()`、`revision` 和已驗證的 `activeBank`。所有時間預設取自裝置，API 接受 Unix 毫秒。讀取後可格式化顯示。畫面提供選項位置或輸入文字，計分與下一題由核心決定。

## 模組邊界

| 入口 | 責任及依賴 |
| --- | --- |
| app.js | DOM、分頁、方向切換、錯題列表、發音與動畫。沿用既有選項回饋 |
| review.js | reviewEngine、analyze、selectReview。整合資料、模式與排名，無 DOM |
| review-session.js | 從 quiz.js 組題、凍結本輪內容、檢查當前題號、插入重測、結算 |
| learning-record.js | recordAnswer 驗證及計分、skillKey、readEvent 舊版轉讀、exportRow |
| mastery.js | masteryIndex 分組、mastery 評估，不使用排程預測值 |
| review-scheduler.js | grade、schedule、dueStatus。可將相同簽章的排程函式傳為 reviewEngine 第三參數 |
| confusion.js | confusions 有向統計、contrast 依詞條 ID 取兩張卡 |
| learning-data.js、storage.js、attempts.js | Web Locks、還原版本、v1 錯題與成績、IndexedDB 作答和進度、失敗復原 |
| sheets.js、study.js、pronunciation.js | studyCard 合併唯讀教材、openStudy 呈現學習卡、readEnglish 發音 |

## 呼叫與生命週期

```js
import {reviewEngine, selectReview} from "./review.js";
import {contrast} from "./confusion.js";
import {studyCard} from "./sheets.js";
import {openStudy} from "./study.js";

// 以下使用 app.js 已有的依賴。跨還原版本須重新取 bank、revision 和 api。
const api = reviewEngine(learning(), revision);
const report = await api.query(activeBank);
const preview = selectReview(report, {mode: "smart", limit: 20});
const mistakes = report.items.filter(x => x.mistake);
const pending = mistakes.filter(x => !x.mistake.familiar);
const repeated = report.pairs.filter(p => p.repeated);
const cards = repeated.length ? contrast(repeated[0], activeBank.words,
  word => studyCard(word, studyRows.get(word.id))).filter(Boolean) : [];
const history = await api.history(); // 當前還原版本。大量資料只在必要時載入

const presets = {
  smart: {mode: "smart", limit: 20, retries: 2, fallback: "zh-en"},
  weak: {mode: "weak", includePairs: true, limit: 12},
  study: {mode: "study", limit: 50},
  custom: {mode: "custom", skill: "spelling", unitId: selectedUnitId,
           level: 1, minErrors: 2, minErrorRate: .25, status: "overdue", limit: 10},
};
async function openMode(options) {
  const saved = await api.resume();
  if (saved?.status === "active" && options.mode !== "study") return saved;
  const next = await api.start(activeBank, options);
  if (next.status === "study") {
    await openStudy({
      words: next.words.map(w => studyCard(w, studyRows.get(w.id))),
      title: "錯題學習", cursorId: "review:錯題學習",
      aliases, settings: activeBank.quizSettings.wordSettings,
      storage: learning(), revision, loadData,
      onEnter: () => showScreen(studyScreen), onExit: showReview,
    });
  }
  return next;
}
async function answer(view, value, hinted, elapsedMs) {
  const token = view.questions[view.index].id; // 在綁定該題時擷取
  const next = await api.submit(token, value, {hinted, elapsedMs});
  const feedback = next.answers.at(-1);
  const result = next.status === "completed" ? await api.finish(next.id) : null;
  return {next, feedback, result};
}
// 離開前可 await api.pause()。已提交的進度每題自動保存。
// 回來時 await api.resume()，用回傳快照重繪。
```

每個 origin、還原版本同時保留一輪。開始與每次提交會先保存再回傳，暫停時只須停止畫面互動及發音。未提交的輸入不保存。未完成時再次 start 會拒絕，錯題學習仍可開啟。最後一題自動結束，finish 只讀結算，下一輪會替換上一輪快照。完整作答事件持續保留。一般單元、混合和既有例句測驗沿用每題存分，可恢復的工作階段限複習。

| 畫面狀態 | 觸發與處理 |
| --- | --- |
| Loading | query、start、resume 或 submit 等待中，鎖住重複入口。畫面已切走時忽略晚到的回應 |
| Empty | start 回傳 status=empty，顯示 skipped 的原因。單元不足四個有效選項時可選拼寫 |
| Active | 取 questions[index]，只顯示題目與選項。選擇題傳 0–3，拼寫傳非空字串，最多 200 字元 |
| Feedback | submit 成功才顯示 feedback。錯題顯示正解及翻譯，按下一題後才呈現 next。答對沿用發音後前進 |
| Paused | UI 暫停，核心仍為 active。重新開啟以 resume 的最新 index 為準 |
| Study | 直接進入 openStudy。可傳兩張對照卡，使用獨立 cursorId。缺字卡回傳 null，缺補充欄位時隱藏 |
| Completed | finish 回傳首次正確率、重測次數、未掌握清單與各題下次時間。不可提前 finish |
| Error | Promise 拒絕或條件驗證拋錯，展示 error.message。先重讀進度，勿自動重送或清資料。其他分頁還原後整頁重開 |

事件來源為各 Promise 的回傳值、answers 末筆及既有 RESTORE_REVISION 的 storage 事件。沒有背景推播。重新進入錯題本時重新 query。UI 禁止自行寫入 IndexedDB、localStorage、題序、選項、正誤、熟悉狀態、分數、排程或游標。勿把 isCorrect 暴露在未作答畫面。已有「已熟悉」操作經 learning().writeStudy 呼叫 markFamiliar，與 Lv0–3 分開。

## 型別摘要

以下為唯讀介面摘要，TypeScript 僅供閱讀。ID 都是字串。Bank、Word 與 QuizSettings 沿用 bank.js 驗證。歷史 v1 事件缺乏的屬性可能為 null 或不存在。

```ts
type Skill = "zh-en" | "en-zh" | "spelling"
type Due = "new" | "future" | "due" | "overdue"
type Mode = "smart" | "weak" | "study" | "custom"
type Options = {
  mode?: Mode, unitId?: string, textbook?: string, skill?: Skill|"auto",
  fallback?: Skill, level?: 0|1|2|3, status?: Due, minErrors?: number,
  minErrorRate?: number, limit?: number, retries?: number, includePairs?: boolean
}
type Schedule = {
  policy: "interval-v1", rating: "Again"|"Practice"|"Hard"|"Good",
  at: number, due: number, lastCredit: number|null, stability: number, difficulty: number
}
type Attempt = {
  version: 2, id: string, sessionId: string, mode: string, wordId: string, unitId: string,
  textbook: string|null, material: string|null, partOfSpeech: string|null, meaning: string,
  skill: Skill|"cloze", first: boolean, attempt: number, hinted: boolean, isCorrect: boolean,
  at: string, elapsedMs: number, prompt: string, choices: string[],
  position: number|null, correct: number|null, userAnswer: string, correctAnswer: string,
  selectedWordId: string|null, order?: number, schedule?: Schedule
}
type Question = {
  id: string, wordId: string, unitId: string, skill: Skill, attempt: number,
  meaning: string, partOfSpeech: string, english: string, prompt?: string,
  options?: {wordId:string, text:string, english:string, translation:string, isCorrect:boolean}[]
}
type Session = {
  version: 1, id: string, status: "active"|"completed", mode: "smart"|"weak"|"custom",
  questions: Question[], initial: number, index: number, retries: number, answers: Attempt[],
  skipped: {wordId:string, reason:string}[]
}
type Mastery = {
  level: 0|1|2|3, assessed: boolean, accuracy: number|null, samples: number,
  streak: number, days: number, errors: number, total: number, lastError: number|null,
  recentErrors: number, last: Attempt|null
}
type Ability = {skill:Skill, meaning:string, partOfSpeech:string, mastery:Mastery,
                schedule:Schedule|null, status:Due, weakness:number}
type Mistake = {wordId:string, unitId:string, missCount:number, lastMissedAt:string, familiar:boolean}
type Pair = {from:string, to:string, count:number, repeated:boolean, lastAt:number}
type Item = {wordId:string, word:Word, textbook?:string, mistake?:Mistake,
             abilities:Ability[], pairCount:number, last:Attempt|null}
type Report = {items:Item[], missing:Mistake[], pairs:Pair[], cooldown:string|null,
               counts:{answers:number, correct:number, first:number, retries:number, unknown:number}}
type Target = {wordId:string, skill:Skill, level:number, due:number}
type Summary = {firstAccuracy:number, retests:number, targets:Target[], unmastered:Target[]}
```

- selectReview 回傳附加 target 與 score 的 Item 陣列。預設 smart、auto、每輪 20 個不同詞條，可設 1–200。retries 預設 2，可設 0–3。當輪只用啟動時的題目與選項。重測沿用原選項並取得新 token，至多穿插兩題。
- smart 優先逾期與到期，兼顧待複習、最近錯誤及弱項。上輪剛出現的詞條短暫降權。weak 忽略到期限制，以近期平滑錯誤率、等級及近 30 日有混淆的配對排序。includePairs 控制是否納入未列錯題的配對字。study 只取有錯題歷史的字。custom 可以從整份題庫篩選。
- level 對應該詞義的指定能力。auto 從已有排程的能力中選，沒有時採 fallback。minErrors 使用累計錯誤，minErrorRate 接受 0–1，正值只篩至少三個樣本的近期表現。教材按 textbook、單元按穩定 unitId 比對。
- Lv0 尚未掌握、Lv1 初步掌握、Lv2 鞏固中、Lv3 已掌握。assessed=false 時優先顯示「尚未充分評估」，accuracy=null 不能呈現為 0%。日期顯示可轉本地時間，排程日界固定臺灣時間。stability 單位為日，difficulty 為 1–10。兩者均為啟發式排程參數。
- 記錄中的 at 是 ISO UTC，其他絕對時間是 Unix 毫秒。elapsedMs 是該次顯示到作答的耗時。若提供提示，提交必須帶 hinted=true。現有介面沒有提示按鈕。一般測驗由 questionSource 固定每題 ID、engine.quiz 提交，保留既有單元計分。cloze 單獨記錄，不加入複習出題。
