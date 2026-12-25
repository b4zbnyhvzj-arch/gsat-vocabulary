# 錯題本與全庫掌握度檢視 · v0.16.1 DEV

以 `review.js` 為唯一查詢與選題入口。沿用 `app.js` 的 `activeBank`（已經 bank.js 驗證）、`learning()`、`revision`。所有報告、選項、事件與工作階段快照均唯讀。資料只在本機，DEV 不上傳。UI 只負責呈現、傳入條件和實際答案，不計分、不改資料、不自行算權重、等級或分母。

## 候選範圍

| 入口 | 資料與限制 |
| --- | --- |
| 首頁錯題智慧複習 | recommendReview(report, fallback) 回傳 picks、roundCount、stats、empty。數量直接取可出題且去重後的 picks.length。空集合隱藏開始鍵，stats.empty 表示沒有錯題，empty 也可能是錯題無法出題 |
| 錯題本預設 | filterReview(report) 只列 everWrong。Lv0–1 待加強、Lv2 鞏固中、Lv3 已掌握互斥，已熟悉及 Lv3 歷史錯題仍在列表 |
| 全部單字／尚未測驗 | view 設 all 或 untested，只影響列表、統計。切換時同一分類、單元及教材條件保留。題型、錯誤次數等練習條件不套用到全庫檢視 |
| 智慧複習、分類練習、自訂、弱點特訓、錯題卡及結果頁立即加強 | selectReview 和 api.start 固定從歷史錯題篩選，view 無法擴大候選。分類練習嚴格限制 category。誤選干擾字不因此變成錯題。對照卡及選擇題干擾選項可包含非錯題，不能作為該輪目標 |
| 一般測驗、單字學習 | 沿用原單元、混合、例句測驗和 openStudy。無須曾答錯。所有有效單字沿用同一掌握度演算法，閱讀不計分 |

錯題依當前還原版本有效的錯題摘要或明確答錯的逐題事件判定，以 wordId 比對。無錯誤紀錄的低等級字和新字均不得補位。智慧複習預設 20 字，依序安排待加強、鞏固中、已掌握各 12、6、2 個。餘額先給待加強再給鞏固中，Lv3 維持低頻上限。手動指定已掌握分類可練至 limit。舊 history="untested" 條件會與錯題資格取交集得到空集合，檢視請改傳 view。

## 查詢與啟動

```js
import {reviewEngine, filterReview, selectReview, recommendReview, REVIEW} from "./review.js";

const api = reviewEngine(learning(), revision);
const report = await api.query(activeBank);
const {total, strengthen, consolidating, mastered, untested, masteryRatio, empty} = report.stats;
const smart = {mode: "smart", limit: REVIEW.limit, retries: 2};
const reinforce = {...smart, category: "strengthen"};
const consolidate = {...smart, category: "consolidating"};
const verify = {...smart, category: "mastered"};
const errors = {...smart, history: "mistakes"};
const home = recommendReview(report);
const notebook = filterReview(report);
const all = filterReview(report, {view: "all"});
const unseen = filterReview(report, {view: "untested"});
const spelling = {...smart, skill: "spelling"};
const subset = filterReview(report, consolidate); // items + stats，未截斷
const preview = selectReview(report, consolidate); // 只含可出題項，附 target、score、components

async function enter(options = smart) {
  const prior = await api.resume();
  if (prior?.status === "incompatible") return prior;
  if (prior?.status === "active" && options.mode !== "study") {
    // 先顯示「繼續上次複習」，不可當作新篩選結果直接開始。
    return {resumeRequired: true, session: prior};
  }
  return api.start(activeBank, options);
}
// 首頁 await enter()，指定錯題分類 await enter(verify)。不要把檢視條件寫進練習設定。
```

- `report.items` 每個有效 wordId 一筆，包含未測驗、已熟悉、選項不足、三態待補的詞。已移除的詞只在 `missing` 保留歷史錯題，不列分母。缺少可出題方向時，顯示「不可評估」。`filterReview` 保留符合條件但不可出題的字。列表可分頁，統計用完整篩選結果，練習數用 preview.length。
- `stats` 各欄位皆為同一份列表的統計。strengthen（待加強 Lv0–1）＋ consolidating（鞏固中 Lv2）＋ mastered（已掌握 Lv3）＝ total。untested 是待加強的子集。masteryRatio 為 (mastered + consolidating / 2) / total，範圍 0–1。無單字時 empty 為 true，比例為 null，顯示「尚無資料」。首頁用 home.stats，全庫用 report.stats。分類按鈕計數用相同檢視移除 category 後的 stats，列表用 subset.items。
- `report.counts` 是事件統計（answers、correct、first、retries、unknown），不當成有效獨立樣本數。`report.pairs` 是歷史有向混淆。需要逐筆錯誤才用 `(await api.history()).filter(e => !e.isCorrect)`。只讀本還原版本，不將缺值補成首答。

## 資料型別摘要

```ts
type Skill = "zh-en" | "en-zh" | "spelling"
type Category = "strengthen" | "consolidating" | "mastered"
type Assessment = "untested" | "insufficient" | "assessed" | "unavailable"
type Level = 0 | 1 | 2 | 3
type Options = {
  mode?: "smart" | "custom" | "weak" | "study" | "drill",
  view?: "mistakes" | "all" | "untested", category?: Category, history?: "mistakes" | "untested",
  textbook?: string, unitId?: string, unitIds?: string[], wordIds?: string[],
  skill?: Skill | "auto", fallback?: Skill, level?: Level,
  minErrors?: number, minErrorRate?: number, includePairs?: boolean,
  limit?: number, retries?: number, now?: number
}
type Stats = {total:number, strengthen:number, consolidating:number, mastered:number,
  untested:number, masteryRatio:number|null, empty:boolean}
type Mistake = {wordId:string, unitId:string, missCount:number, lastMissedAt:string, familiar:boolean}
type Mastery = {level:Level, assessed:boolean, accuracy:number|null, samples:number,
  valid:number, streak:number, days:number, total:number, errors:number,
  lastError:number|null, recentErrors:number, last:Attempt|null}
type Ability = {skill:Skill, partOfSpeech:string|null, meaning:string, available:boolean,
  assessment:Assessment, mastery:Mastery, schedule:Schedule|null}
type Item = {wordId:string, word:Word, textbook?:string, level:Level, category:Category,
  untested:boolean, everWrong:boolean, neverWrong:boolean, stable:boolean,
  complete:boolean, assessed:boolean, assessment:Assessment, abilities:Ability[],
  mistake?:Mistake, missCount:number, pairCount:number, last:Attempt|null, sessionsSince:number|null}
type Pair = {from:string, to:string, count:number, repeated:boolean, lastAt:number}
type Picked = Item & {target:Ability, score:number, components:Record<string,number>}
type Report = {items:Item[], stats:Stats, pairs:Pair[], missing:Mistake[],
  now:number, cooldown:string|null, counts:{answers:number,correct:number,first:number,retries:number,unknown:number}}
type Schedule = {policy:"interval-v1", rating:"Again"|"Practice"|"Hard"|"Good",
  at:number, due:number, lastCredit:number|null, stability:number, difficulty:number}
type Attempt = {version:2, id:string, sessionId:string, mode:string, wordId:string, unitId:string,
  textbook:string|null, material:string|null, partOfSpeech:string|null, meaning:string,
  skill:Skill|"cloze", first:boolean, attempt:number, hinted:boolean, isCorrect:boolean,
  at:string, elapsedMs:number, prompt:string, choices:string[], position:number|null,
  correct:number|null, userAnswer:string, correctAnswer:string, selectedWordId:string|null,
  order?:number, schedule?:Schedule}
type Question = {id:string, wordId:string, unitId:string, skill:Skill, attempt:number,
  meaning:string, partOfSpeech:string, english:string, prompt?:string,
  options?:{wordId:string,text:string,english:string,translation:string,isCorrect:boolean}[]}
type Session = {version:1, id:string, status:"active"|"completed", mode:string,
  questions:Question[], initial:number, index:number, retries:number, answers:Attempt[],
  skipped:{wordId:string,reason:string}[]}
type Target = {wordId:string, skill:Skill, level:Level, due:number}
type Summary = {firstAccuracy:number, retests:number, targets:Target[], unmastered:Target[]}
```

- Word 沿用 bank.js。Attempt 列新事件，歷史 v1 另見 learning-record.js 的 readEvent，缺少的欄位可能為 null 或不存在。事件 at 是 ISO UTC，其餘絕對時間是 Unix 毫秒。手動熟悉只在 mistake.familiar，不覆蓋客觀等級。missCount 取歷史摘要與可讀錯誤事件數較大者，避免重複相加。無紀錄時 everWrong 與 neverWrong 均為 false。曾測且未觀察到錯誤時 neverWrong 為 true。
- 單字 complete 表示所有詞義的雙向翻譯都能出題，assessed 表示這些方向皆能出題且各有至少三筆有效首答。stable 對應整體 Lv3。untested 表示查無測驗紀錄和歷史錯題，與單一能力尚無紀錄不同。未測單字仍須看 complete。assessment 依序區分未測、資料限制、樣本足夠或證據不足。歷史答過但缺少對應詞義時，單字可有紀錄而能力未測。
- abilities 每個「wordId、詞性、詞義、題型」獨立列出。available=false 優先顯示「不可評估」，保留已有的歷史數字。mastery.total、errors 是該組 v2 全部嘗試與錯誤，valid 是有效首答累計，samples 是最近至多 20 筆。accuracy=null 不可顯示 0%。streak、days 計算上次有效錯誤後的連對與成功日。lastError 和 mastery.last 只看有效作答。item.last 包含其他嘗試。
- `category` 篩整字，`level` 篩目標能力，搭配 skill 可指定方向。auto 優先兩個翻譯方向，fallback 預設 zh-en，平手時優先。拼寫用 skill=spelling。minErrors 篩歷史次數，minErrorRate 篩樣本足夠的能力，值 0–1。條件取交集。unitIds 空陣列表示不限，wordIds 空陣列表示無候選。缺少選項不跨範圍補題。學習卡不需要四個選項。
- smart 預設 20 字，limit 為 1–200，重測上限 retries 為 0–3，預設 2。比例與補位見 [驗證報告](REVIEW-VERIFICATION.md)。components 是排序的各項加權分數，score 為總和，配額可改變順序。custom 只在條件內依分數選題。weak 沿用未標熟悉的錯題弱項與近期混淆，可用 includePairs=false 關閉配對擴充。study 只讀錯題卡。drill 限本次測驗結果傳入非空 wordIds，獨立計本輪成績，答對可進 Lv2，不額外累計 Lv3 證據。
- 舊 summarizeDue、status、statuses、ability.weakness 已退出前端契約。舊排程與 summary.targets[].due 僅供相容，不呈現日期、警示、數量或篩選。報告與選題不依賴截止日。

## 進度、錯誤與更新

```js
async function answer(view, value, hinted, elapsedMs) {
  const token = view.questions[view.index].id; // 在綁定當題時擷取
  const next = await api.submit(token, value, {hinted, elapsedMs});
  const feedback = next.answers.at(-1);
  const result = next.status === "completed" ? await api.finish(next.id) : null;
  return {next, feedback, result};
}
```

| 狀態 | 畫面處理 |
| --- | --- |
| Loading | 等待 query、resume、start、submit、finish 時停用重複操作。切畫面後捨棄晚到的回應 |
| Empty | 分開處理空題庫、篩選為空、只有無法出題的詞。start 回傳 status=empty，skipped 可能為空。可提示改選拼寫 |
| Incompatible | 舊版進行中快照若剩餘題目含非錯題，resume 回傳 {id, status:"incompatible"}。禁止續答，顯示原因，使用者選擇提前結束時才呼叫 await api.abandon(id)。保留所有已提交事件 |
| Active | 讀 questions[index]。選擇題傳 0–3，拼寫傳非空字串，最多 200 字元。未答前隱藏 isCorrect。若提供提示必傳 hinted=true |
| Feedback | 提交成功才顯示回饋。答對沿用發音前進，答錯顯示正解，手動下一題。重測最多穿插兩題，保留原選項，換題目 token |
| Paused | 每題已提交才移動游標。離開時停止發音並 await api.pause()。回來 await api.resume()，null 表示無快照。未送出的文字不保存 |
| Completed | await api.finish(id) 讀結算。firstAccuracy 是本輪首答比例，targets.level 與 unmastered 指本次考的能力。整字進度重新 query。下一輪取代上輪快照 |
| Study | start 回傳 status=study 與 words，交 app.js 的 studyMistakes，沿用 studyCard、openStudy 和獨立游標。對照用 confusion.js 的 contrast |
| Error | 捕捉拒絕，展示 error.message。先重讀進度，禁止盲目重送、清資料或將錯誤當空值。還原版本變更則重開 App |

每個 origin、revision 同時只有一輪複習。普通單元、混合及例句測驗由 questionSource 與 api.quiz 共用提交，沒有複習續答快照。開始、回到前景或重新進入複習時查詢最新資料。作答後快照以 submit 回傳為準，離開測驗或結算再取報告。切換條件只用原報告 filterReview、selectReview。開始時核心會在鎖內重新確認資料。

報告不自動推播。重用同一 learning() 實例，Web Lock 內比對 revision 與 IndexedDB sequence。任一分頁提交事件後，下一次 query/start 會重播。修改熟悉標記或換題庫後，傳入新的已驗證 bank 再 query；錯題摘要、可出題性及時間分數每次重新讀算。還原後不可重用舊 api、bank 或 report。v1 完整備份不含逐題事件、工作階段、排程；換 revision 後按新資料重新評估，原逐題列保留在原裝置。
