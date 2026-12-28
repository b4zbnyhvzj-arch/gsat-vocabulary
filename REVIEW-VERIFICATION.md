# 結算清單分組 · v0.19.32

- 測驗結算頁的單字清單分成「本輪答錯的單字（n）」與「本輪不確定的單字（n）」兩組，答錯在前，組內順序不變，空組不顯示。
- 只改顯示。作答紀錄、掌握度與重練順序不變。iPhone 真機未驗證。

# 等級說明 · v0.19.31

- 首頁建議複習卡、錯題本的掌握度旁、單字卡第一個等級旁的「？」與設定的「等級說明」都開啟同一個底部彈窗。只在點選時開啟，不改任何掌握規則。
- 內容寫在 index.html 的 #level-guide-sheet。改掌握規則時必須一併改寫，tests/level-guide.test.mjs 會逐條重算其中的規則與例子。
- App 沒有提示功能，所以說明不提提示。重測、立即加強錯題與進階學測型測驗答對會回到鞏固中，但不增加天數。

# DEV 更新失敗 · v0.19.30

- 根因一：DEV 站回應帶 no-store，sw.js 重試前沒有讀完或取消失敗的回應。Chrome 在安裝期間累積 3 個未讀回應後不再送出請求，安裝既不完成也不失敗，通知一直停在「下載中…」。自 faf12c8 加入重試後即存在。
- 根因二：DEV 站各執行個體各自快取 develop 的 SHA 90 秒。推送後這段時間，sw.js 可能來自新 commit，其他檔案卻來自舊 commit，而 sw.js 只看 HTTP 狀態就存入新快取。結果是更新後仍為舊版且檢查顯示沒有更新，或新舊模組混用而無法啟動。
- 兩者都以站端 worker.mjs 在 Chrome 重現，沒有取得回報者裝置的紀錄，不能確定當時是哪一種。
- 修正：sw.js 取消每個不採用的回應，並逐檔核對 X-DEV-Commit，不符就重試，仍不符則安裝失敗並保留原版。正式站等沒有這個標頭的來源，改以 sw.js 內的 SHA-256 核對每個檔案的內容，舊檔即使回 HTTP 200 也不採用。雜湊由 scripts/asset-hashes.mjs 寫入，dev.mjs 注入題庫 ID 時會重算。DEV 的 index.html 會被站方加入 script，因此 DEV 只核對 commit。
- 更新通知：下載失敗或連不上時顯示「更新失敗」與「再試一次」。超過 90 秒仍在下載不算失敗，只說明仍在進行，完成後照常轉為「立即更新」。只重新下載，不動 IndexedDB 與學習紀錄。按「稍後」後，自動重試不再跳出，直到新版可用。
- 已混版的裝置：下一次推送的 sw.js 不同，瀏覽器會重新安裝。仍能開啟者照常按「立即更新」，無法啟動者需完全關閉所有視窗再開。停在「下載中…」者需完全結束瀏覽器或 App 再開，只關分頁不一定有效。

# 掌握等級 · v0.19.29

以下取代本文件較早各版（含 v0.19.28）關於掌握等級升降的說明，其餘沿用。

每個詞義與單字的等級，取下列三者最高。對任何作答歷史，都不低於 v0.19.27 的等級。

1. v0.19.27 的規則，門檻與升降完全不變。
2. 鞏固中（Lv2）：沒有用提示答對 1 次就算，第一次作答、答錯後的錯題測驗、重測與本輪錯題加練都算，同一天也算。答錯 1 次不降。同一方向最近 3 次獨立作答錯 2 次降 Lv1，連錯 3 次以上降 Lv0，再答對 1 次即回鞏固中。單字版原本就是這樣，詞義版（mastery.js 的 practiceLevels）改為相同。
3. 已掌握（Lv3）：在 3 個不同的臺灣日期各答對 1 次，且最後一次算數的作答是對的。

- 第 3 項每個詞義每天只有第一次有效作答算數，題型不限，不需連續天。重測、加練、進階克漏字與用提示的作答不算，也不占用當天的名額。日期與先後依作答時間，不依寫入順序。
- 答錯不扣已累積的天數。已掌握者答錯降回鞏固中，另一天答對 1 次恢復。累積滿 3 天後不會低於鞏固中。
- 一格多義逐義累計。考整格時每一義都算，但錯誤不指派給特定詞義。每一義都達標，整字才算已掌握。
- 兩套都由 sense-model.js 的 senseMapping 決定一筆作答算哪些詞義。單一詞義的字，兩套只在 v0.19.27 的規則給出較高等級時不同。
- 智慧測驗依最終等級出題。Lv2 在答對未滿 2 天時沿用 Lv1 的中選英、英選中與情境題，之後混出拼字與情境題。Lv3 以情境題抽查。
- 等級由逐題紀錄重播得出，未寫入資料庫，更新或退回舊版都不需轉換資料。
- tests/v01927 是 v0.19.27 規則的凍結副本，供 tests/mastery-days.test.mjs 以隨機歷史比對，不可修改，也不隨網站發布。

# 錯題本選題範圍修正 · v0.16.1 DEV

2026-12-25，基準 develop c370d84，快取 shell-r40。以下取代 v0.16.0 的全庫選題、新字補位及交付狀態。其餘掌握度、研究依據、資料隔離與還原限制沿用。見 [整合契約](ANTIGRAVITY-REVIEW.md)。

- 根因為原本列表和選題共用篩選條件，預設從全庫排名並為新字保留名額。review.js 現在分開檢視與練習，所有錯題練習只接受有效錯題摘要或明確錯誤事件。Lv3、手動熟悉、距上次作答的時間均不會抹除錯題身分。
- 首頁 recommendReview 使用與 start 相同的 selectReview，預設 12／6／2，缺額由待加強、鞏固中依序補足。Lv3 不為湊數擴充，明確指定分類時只取該分類。舊混合快照尚有非錯題時禁止繼續或提交，由使用者提前結束，保留已作答紀錄。
- app.js、index.html 恢復錯題本定位，預設曾經答錯，全部單字與尚未測驗僅供檢視。learning-data.js、sw.js 同步版本。沒有修改學習演算法、儲存結構、共用 Sheets 或 PROD。
- Node 24 基準 56/56，新版 58/58。5,000 個 Lv0–1 非錯題含 3,000 新字時推薦為空，加入三個不同 ID 的錯誤紀錄後首頁和實際開局都只出這三字。涵蓋歷史錯題回升 Lv3、單字去重、誤選干擾字、補位不足、分類限制和舊混合快照。
- 隔離 Chrome 通過首頁推薦數及實際開局、切換檢視、一般測驗、重測、重新載入、提前結束、拼寫、復原、離線。DEV 隔離建置通過空題庫及 32 項 SW 資源檢查。私人副本舊套件基準與新版均為 160/167，同七項既有差異，984 題私人重播通過。
- scripts/benchmark-review.mjs 交錯五組，5,000 字／50,000 事件取 50 字。基準與新版首次中位數分別為 93.7、87.5 ms，重複查詢為 22.2、19.5 ms。均每八次查詢讀一次歷史。僅測 Node 記憶體，不代表真機速度或實際學習成效。
- 未驗證 iPhone Safari、主畫面 PWA、真機發音及真實同步。回退基準為 c370d84，應保留儲存及備份，舊版會重新啟用混合選題。

---

以下為歷史驗證紀錄，舊版選題範圍已失效。

# 全單字庫掌握度與智慧複習驗證 · v0.16.0 DEV

2026-12-25，僅在 develop 工作區實作。起點為已核對遠端的 `0f9a926aac9bb695b46502ba598fabd6bca063b0`，原版 v0.15.0 / shell-r34，新版 shell-r35。未推送、部署或切換 main，未連線私人 Sheets。整合見 [Antigravity 介面契約](ANTIGRAVITY-REVIEW.md)。本報告的結論限程式行為與合成資料。

## 原因與實作範圍

原 analyze 已走訪整個 bank.words，但只載入主要詞義與曾錯的部分詞義。smart 用排程與未熟悉錯題決定資格，首頁再限縮為到期集合。列表來自 mistakes，統計和徽章各自挑能力，無法代表整字。mastery 遇錯清空連勝後直接用連勝推等級，連一次重測失誤都可能影響首答等級。每題後更新隱藏首頁還會重讀全部事件。

| 檔案 | 改動 |
| --- | --- |
| learning-record.js、mastery.js、review-scheduler.js | 統一獨立首答資格，按提交順序重播，分開升降級與整字聚合。保留 interval-v1 |
| quiz.js、review-session.js | 可用性預檢與實際組題共用四選一搜尋、詞義排除、同形字與動詞規則。保留工作階段、token、重測和結算 |
| review.js、confusion.js | 全庫報告與篩選、分類配額、排序診斷、有效混淆窗口與重播快取 |
| attempts.js、learning-data.js | 在共用鎖內讀原本與事件一起提交的 sequence。資料庫、儲存鍵與備份格式不變 |
| app.js、index.html、style.css、sw.js | 首頁建議與續答、分類和歷史篩選、全庫列表、逐義能力、移除期限、快取版本。單元錯題捷徑仍限該單元與曾錯字 |
| tests/review.test.mjs、scripts/test-review-browser.mjs、scripts/benchmark-review.mjs | 合成重播、瀏覽器整合、同資料基準對照 |

## 研究查核與採用範圍

| 來源 | 實際採用或保留的限制 |
| --- | --- |
| [Anki 統計](https://docs.ankiweb.net/manual/stats)、[排程](https://docs.ankiweb.net/manual/deck-options)、[FSRS Rust 推論](https://github.com/open-spaced-repetition/fsrs-rs/blob/main/src/inference.rs) | 區分穩定度與隨時間變化的提取可能性。interval-v1 只提供排序參考，不把啟發式 stability 當成 FSRS 的保留率估計 |
| [Quizlet Learn](https://help.quizlet.com/hc/en-us/articles/360030986971-Studying-with-Learn)、[Progress](https://help.quizlet.com/hc/en-us/articles/360048803491-Using-Progress-for-targeted-studying) | 借鏡全組詞條依熟悉程度練習、顯示進度與分組入口。分類名稱與門檻依本專案定義 |
| [Roediger 與 Karpicke 2006](https://pubmed.ncbi.nlm.nih.gov/16507066/)、[Cepeda 等 2006](https://pubmed.ncbi.nlm.nih.gov/16719566/) | 主動提取、分散練習。區分看卡、提示、重測和獨立成功，跨日證據與時間排序分開處理 |
| [Rawson 與 Dunlosky 2011](https://pubmed.ncbi.nlm.nih.gov/21707204/)、[後續連續再學習研究](https://pubmed.ncbi.nlm.nih.gov/23088488/) | 重複成功及往後多次再學習有價值。研究材料、短答與本專案四選一有差異，不直接複製實驗次數 |
| [Corbett 與 Anderson 的知識追蹤](https://doi.org/10.1007/BF01099821)、[pyBKT](https://github.com/CAHLR/pyBKT)、[Pavlik、Cen 與 Koedinger 的 PFA](https://digitalcommons.memphis.edu/facpubs/8350/) | 客觀正誤可供兩者建模。BKT 要估初始掌握、學習、猜對和失誤，PFA 可分成功與失敗估計效果。單人細分至詞義及方向後樣本稀疏，舊列缺關鍵欄位，未取得可校準及留出驗證的真實樣本。只採分開記錄成敗，未擬合模型或新增套件、服務 |

## 規則與工程取捨

以下數值與聚合都是可測試的工程預設，尚未由真實學習效果校準。

1. Lv3 與降級只用 v2、具工作階段、明確首答、無提示的有效正誤。一般練習每輪同一 wordId 最多一次。每日複習分中選英、英選中兩輪，每字每方向各計一次首答，分別結算，尚未掌握字數按 wordId 去重。提示不升級。錯題重測或 drill 無提示答對可進 Lv2，不增加獨立首答次數。例句 cloze 獨立記錄。新「本次錯題加強」用 drill 模式保留本輪計分，避免剛看完答案又賺到獨立成功。舊 custom 無法反推來源，維持原紀錄。選擇題有猜對可能，兩方向各自要求跨日連對，排程給 Hard；拼寫答對給 Good，另列能力。沒有把隨機猜測率當成個人正確率。
2. MASTERY 集中門檻。最近 20 筆有效首答算正確率，不滿 3 筆回傳 null。有效成功日從上次有效錯誤後首個成功開始，後續須跨臺灣日界且離上個計入的成功至少 12 小時。連對與成功日可超過窗口。首次無提示答對即可進 Lv2。Lv3 至少 5 筆、4 日、85%、連對 5 次，距上次有效錯誤至少 72 小時。最近 20 筆有至少 3 錯時另需第 5 日。錯誤移出窗口後不再加日。升級只發生在成功事件當下。
3. 有效答錯才降級，每次至多一級。Lv3 降 Lv2，Lv2 最近 3 筆含本次有至少 2 錯才降 Lv1，Lv1 連錯至少 3 次才降 Lv0。連錯可跨級累計。錯誤會重算連勝與成功日；單純經過時間不改等級。手動熟悉、終身錯誤次數都不修改客觀等級。
4. 依穩定 wordId、詞性、中文詞義及能力分組。收錄明確設定、逐義列及單一詞性的其他義，完全相同的對應去重。多詞性缺少對應時保留不可評估列，不猜詞性。兩方向所有詞義均能出題且全達 Lv3 才整體 Lv3，其餘按單字重播升降級。任一方向、拼寫或例句答對可進 Lv2。可識別題型且未標示提示的舊版逐題答對紀錄只計單字 Lv2。題庫改變可能改變可評估範圍，原證據保留。總掌握度為（Lv3 字數＋Lv2 字數 × 0.5）除以有效 ID 數。
5. REVIEW 控制智慧複習預設 20 字、60%／30%／10%，最大餘數法取整。從待加強預留最多整輪 20%（向下取整）給未測字。先補其他符合篩選的已測字，再放寬新字比例。只有新字或指定只練新字可全出新題。分類、教材、單元、能力與歷史範圍一律不放寬。先過濾無法出題的方向，再每字只取一題。自動模式以翻譯為主，拼寫可指定。每題最多重測 0–3 次，預設 2 次。
6. priority 合併能力等級、平滑近期失誤率、近期失誤量、最近失誤、有效樣本缺口、距上次有效作答相對於穩定度的時間、近 30 日混淆（每字最多計 4 次）、距前次出現的工作階段數。多方向受測時降低剛練過的方向分數，10 分鐘內練過的字降權，最近複習輪再降權。未用累積錯題次數排序。排序可由 components 檢視，沒有日期門檻。

## 相容性、效能與回退

- 不改原始事件、資料庫版本、歷史錯題、單元成績、原 ID、既有熟悉欄位、Sheets 欄位、既有 Web Lock 與還原日誌。v1 錯題或作答可證明曾測，不能推定某一詞義首答。已刪字歷史保留。既有工作階段按原題目與順序繼續。DEV 與 PROD 沿用獨立 origin，未加遠端寫入。
- 快取只保存目前資料實例、revision、sequence 對應的彙整索引，不持久化等級。切換條件只篩本次報告。事件提交後下次查詢重新讀取。每題不再觸發隱藏首頁的全庫分析。時間和題庫可用性每次查詢重算，列表每次顯示 50 字。
- 同事件重播與相同內容還原結果一致。實際替換 v1 備份會建立新 revision。該格式沒有逐題事件、排程或工作階段，不能完整還原 Lv1–3。保留前一版本原始列並隔離，不跨資料版本拼湊。資料改動前分別保存完整備份和逐題匯出。未提供逐題匯入。
- 回退時讓提交完成，備份後關閉同站分頁及 PWA，保留來源、鍵及資料，使用基準 commit 的整組資源與對應 SW。原版不認識新 drill 標籤，宜先完成該輪。未在實際站點部署或回退。

## 驗證結果

| 檢查 | 實測 |
| --- | --- |
| Node 24.24.0，`node --test tests/*.mjs` | 基準 43/43，新版 55/55。保留排程時間斷言，調整與新版直接衝突的歸零、到期限定及錯題限定預期。包括一般測驗、學習卡、語音模擬、DEV 唯讀 |
| 合成長期重播 | 未錯升級、75%／80% 邊界、臺灣日界與 12 小時、早期 75 錯後恢復、Lv3 偶錯、連錯、1,000 日後重測、拼寫與翻譯落差、多詞性多詞義。1,036 字含 1,000 新字驗證 12／6／2、嚴格分類、跨類補位、新字上限；8 輪單題輪替 |
| `node scripts/test-review-browser.mjs` | 隔離 Chrome、loopback、合成題庫與真 IndexedDB 通過。非空 v1 升級、待傳隔離、兩個瀏覽器文件查詢更新、分類與歷史篩選、無期限文案、選項回饋、重載續答、重測結算、學習卡、拼寫、寫入故障復原、競爭提交、同內容還原及換 revision 隔離、舊 DB 讀回、503 離線重開 |
| DEV 建置 | 隔離 develop 副本疊入本次程式後執行 `node scripts/dev.mjs build`，空 words、units、official-bank、32 項 SW 資源及模組依賴通過。未覆蓋原 dist |
| 私人舊專案 `node --test tests/*.test.js ocr-lab/tests/*.test.js` | 父目錄原版副本 167/167，疊入基準 develop 與本次程式各 160/167，失敗清單一致。含 984 題私人快照重播通過。舊斷言未刪改 |
| 7 項既有差異 | DEV 拒絕裝置登記、舊 Sheets mock 缺 localStorage、舊發音策略與靜音立即換題兩項、正式快取鍵、版本 HTML 匹配及舊 OCR Worker 三項。不能把舊套件列為全數通過 |

### 5,000 字、50,000 筆合成首答，取 50 字

`node scripts/benchmark-review.mjs <基準簽出目錄>` 與 `node scripts/benchmark-review.mjs` 交錯跑 5 組獨立 Node 行程。沿用原測試的單一大單元、每字 10 筆、每五筆錯一筆，時間序列只為壓測。首次為 analyze 加 selectReview。重複查詢為先 query 一次再量 7 次 query 加選題，取各行程中位數再取五組中位數。每輪檢查 50 個不同 ID。

| 指標 | 0f9a926 | v0.16.0 |
| --- | ---: | ---: |
| 首次分析中位數 | 101.9 ms | 123.4 ms |
| 首次範圍 | 97.3–102.1 ms | 121.7–206.1 ms |
| 重複查詢中位數 | 88.7 ms | 27.0 ms |
| 8 次查詢讀取完整歷史次數 | 8 | 1 |

冷查詢增加約 21%，包含全庫出題檢查和逐事件遲滯轉移。重複查詢減少約 70%。這是記憶體分析，不含資料建立、IndexedDB 反序列化、DOM、實際組題或真機延遲。長期事件仍需在失效後完整讀取，極端重複詞義與排除配對可能增加搜尋成本。未測 iPhone Safari、主畫面 PWA、真機發音、系統強制終止、跨裝置同步、OCR 原圖推論或真實學習成效。未改 OCR，無新增 OCR 品質指標。

---

以下保留舊版實作背景，現行介面與結果以上文為準。

# 智慧複習開發驗證 · v0.15.0

2026-12-25，develop 工作區，基準 0785a13。沒有發布、推送、改動 main、連線私人 Sheets 或操作使用者實際瀏覽器資料。介面實作見 [Antigravity 契約](ANTIGRAVITY-REVIEW.md)。

## 原因與決策

- 原錯題以 wordId 去重，familiar 是手動標記，首頁最佳成績採單元分數。舊有模式沒有個別能力或跨日證據，逐題列也無法證明是否重測。保留這些既有用途，將掌握度從事件獨立計算。
- 原作答在 app.js 同時發起 IndexedDB 和多次 localStorage 寫入，失敗時沒有共同提交點。現在事件 ID 預先配置，計分後由同一 Web Lock 串行提交。UI 在取得成功結果前停用作答，不再先遞增總分。
- 原本同一 ID 轉移單元會觸發錯題寫入例外，缺字會阻止整批出題。現在以當前題庫決定顯示單元，保留歷史事件來源。缺字保留為 missing。Sheets 仍以新增及更新為主，遠端消失的列不會觸發本機自動刪除。未編輯的匯入詞條可隨 ID 移動。保留既有本機編輯與設定。
- Sheets 優先採原 ID、舊 ID。舊題庫缺對應 ID 時，僅在雙方同單元同拼字各一筆且詞性相容時沿用舊對應，保留原詞條。不同詞性、同名多列不以拼字合併。單一舊詞條缺詞性及明確 ID 時，仍有舊對應歧義風險。新事件按 wordId、詞性、中文詞義、能力分組。題庫文字變更不把舊義的表現直接計入新義。
- 同單字不同能力獨立統計最近 20 筆無提示首次作答。首次錯誤和其他失敗保留於歷史。少於三筆不提供準確率。無提示答對即可進 Lv2。Lv3 需近期至少 85%、連對五次、四個有效日，歷史錯誤較密集時需五日，且距離最近錯誤至少三天。有效日必須跨臺灣日界並間隔至少 12 小時。門檻尚未經長期個人資料校準。
- 排程是可替換的 interval-v1。錯誤為 Again，十分鐘後再檢查。提示或重測答對為 Practice，不加穩定度。首次無提示選擇答對為 Hard，首次拼寫答對為 Good，首次間隔分別一日及兩日。其後增益受實際間隔、難度及穩定度限制，最多 180 日。不使用 Easy。時鐘倒退時排程不向過去移動，查詢列為到期。長期系統時間異常無外部校時。
- 選項錯誤以選中選項的 wordId 形成有向配對。歷史文字、拼寫、相似度不產生配對。錯題學習與混淆對照沿用原發音和例句。手動熟悉會移出待複習清單，已到期的記憶仍可被智慧複習選中。

## 開源與產品查核

查核當日的版本及活動為研究依據，均未引入原始碼、網路執行依賴或追蹤服務。

| 資料 | 判斷 |
| --- | --- |
| [Anki 授權](https://github.com/ankitects/anki/blob/main/LICENSE)、[Rust 複習狀態](https://github.com/ankitects/anki/blob/main/rslib/src/scheduler/states/review.rs)、[版本紀錄](https://github.com/ankitects/anki/releases)、[逾期排序修正 #5992](https://github.com/ankitects/anki/pull/5992) | AGPL-3.0-or-later，仍有 26.12b1 預發布活動。Rust 排程核心不直接載入原生瀏覽器模組。參考記憶狀態、重新學習和排序邊界 |
| [Open Spaced Repetition](https://github.com/open-spaced-repetition)、[Anki FSRS 手冊](https://docs.ankiweb.net/manual/deck-options) | 組織旗下授權各異，fsrs-rs 採 BSD-3-Clause。Hard 要求有成功回憶，錯誤不可給 Hard。歷史缺提示、首答或記憶品質時不能可靠回填 |
| [ts-fsrs](https://github.com/open-spaced-repetition/ts-fsrs)、[套件宣告](https://github.com/open-spaced-repetition/ts-fsrs/blob/main/packages/fsrs/package.json)、[排程測試](https://github.com/open-spaced-repetition/ts-fsrs/blob/main/packages/fsrs/src/legacy/__tests__/impl/basic_scheduler.test.ts)、[Issues](https://github.com/open-spaced-repetition/ts-fsrs/issues) | 查得 6.0.1、MIT、Node ≥24，具 ESM 建置選項，維護中。本機 Node 符合，iPhone Safari 直載與離線打包未驗證。四級自評與客觀選擇題仍需獨立驗證。未導入 FSRS，未產生記憶保留率 |
| [AnkiDroid](https://github.com/ankidroid/Anki-Android)、[Reviewer](https://github.com/ankidroid/Anki-Android/blob/main/AnkiDroid/src/main/java/com/ichi2/anki/Reviewer.kt)、[版本](https://github.com/ankidroid/Anki-Android/releases) | Android/Kotlin，主專案 GPL-3.0，部分後端 AGPL，API 為 LGPL。可見 2.26.0alpha19 活動。參考行動複習流程 |
| [Quizlet Learn](https://help.quizlet.com/hc/en-ca/articles/360030986971-Studying-with-Learn)、[Write](https://help.quizlet.com/hc/en-us/articles/360030990531-Studying-with-Write-mode)、[Duolingo Practice](https://blog.duolingo.com/guide-to-duolingo-practice-hub/) | 依官方產品說明參考錯題再練、分輪及主動選擇弱項。產品內部排程未公開驗證。本專案自行設定重測間隔、上限和首答計分 |

## 儲存、復原及回退

1. 原題庫、錯題和成績鍵、原 ID、標記與逐題列原樣保留。無原地批次改寫。readEvent 重複讀取 v1 時不捏造首次、工作階段或誤選 ID。缺必要鍵值的列不參與分析，原始列保留於逐題匯出。
2. 沿用 IndexedDB gsat-vocabulary:attempts 第 1 版 events。字串鍵為逐題紀錄，陣列鍵為本機狀態，不進入 pending 索引或新版逐題匯出。每個還原版本第一筆新作答在同一交易備份原學習鍵至 before-v2，原事件本身保留。v2 事件、序號、工作階段、排程及復原所需的新舊值一起提交。
3. localStorage 的 answer-redo 標記在交易前保存。交易完成後更新 v1 摘要，再移除標記。下次取得 Web Lock 時若遇中斷，依 ID 和新舊值比對補寫一次。若已有其他不一致寫入則停止覆寫。永久額度不足仍可能阻止復原，請保留資料，不要手動清除快取或網站儲存。
4. DEV 不上傳。已存在的待傳佇列不更動。舊正式站一般測驗的 15 欄契約仍保留，新複習明細和排程只存本機。完整 v1 備份維持題庫、錯題與測驗成績範圍。逐題資料可另下載，未新增匯入。還原若切換 revision，前一版事件仍留在原裝置，避免混入還原後的分析。
5. 回退前讓寫入完成、保存兩種匯出、關閉同站分頁及 PWA。恢復整組先前資源與 Service Worker，保留原 origin 和鍵值。舊程式無法呈現新排程，舊版原始事件匯出會含陣列鍵中繼資料。未在使用者真實站點執行回退。

## 證據與限制

| 檢查 | 實際結果 |
| --- | --- |
| Node 24.24.0，node --test tests/*.mjs | 33/33 通過，含既有 17 項 |
| node scripts/test-review-browser.mjs | 隔離桌面 Chrome 通過。非空 v1 舊列及待傳資料、快速連點、選項回饋、重載續答、重測與結算、學習不計分、KK/例句、拼寫、寫入失敗後重新開啟、競爭提交、還原隔離、以舊 DB 版本重開並讀回原列。測試伺服器回 503 後可重載及開啟弱點特訓 |
| node scripts/dev.mjs build | 通過，確認空 words/units、模組引用及 SW 清單。版本 v0.15.0、shell-r27。dist 含本機環境注入，不得直接公開 |
| 5,000 詞、50,000 合成事件、取前 50 | 一次桌面 Node 記憶體分析與選題 193.8 ms，不含資料建立、IndexedDB、DOM 或真機開銷。查詢仍需讀取歷史，總成本隨事件成長 |
| 私人副本的 node --test tests/*.test.js ocr-lab/tests/*.test.js | 父目錄舊專案 167/167。把相同 develop 模組覆入私人副本後，基準與本次各 162/167。984 詞私人快照重播通過。五項不相容均已在基準重現，未改舊斷言 |
| 五項既有不相容 | DEV 禁止裝置登記、舊 Sheets 模擬缺 localStorage、舊快取鍵固定於 v0.13.2、HTML 版本匹配要求單一 class、舊 OCR Worker 斷言與現行資源不符 |
| 未執行 | iPhone Safari、主畫面 PWA、真機語音、系統強制終止、真實雲端同步、長期學習效果、OCR 原圖推論及指標。這次沒有更動 OCR。沒有直接操作個人線上資料或發布 |

現有手機 DEV Sites 只會提供封裝過的路徑。新模組需按 ENVIRONMENTS.md 更新白名單封裝，先協調新路徑與 develop 切換，否則直接推送可能讓舊站缺檔。沒有變更任何遠端站點。
