# 智慧複習開發驗證 · v0.15.0

2026-12-25，develop 工作區，基準 0785a13。沒有發布、推送、改動 main、連線私人 Sheets 或操作使用者實際瀏覽器資料。介面實作見 [Antigravity 契約](ANTIGRAVITY-REVIEW.md)。

## 原因與決策

- 原錯題以 wordId 去重，familiar 是手動標記，首頁最佳成績採單元分數。舊有模式沒有個別能力或跨日證據，逐題列也無法證明是否重測。保留這些既有用途，將掌握度從事件獨立計算。
- 原作答在 app.js 同時發起 IndexedDB 和多次 localStorage 寫入，失敗時沒有共同提交點。現在事件 ID 預先配置，計分後由同一 Web Lock 串行提交。UI 在取得成功結果前停用作答，不再先遞增總分。
- 原本同一 ID 轉移單元會觸發錯題寫入例外，缺字會阻止整批出題。現在以當前題庫決定顯示單元，保留歷史事件來源。缺字保留為 missing。Sheets 仍以新增及更新為主，遠端消失的列不會觸發本機自動刪除。未編輯的匯入詞條可隨 ID 移動。保留既有本機編輯與設定。
- Sheets 優先採原 ID、舊 ID。舊題庫缺對應 ID 時，僅在雙方同單元同拼字各一筆且詞性相容時沿用舊對應，保留原詞條。不同詞性、同名多列不以拼字合併。單一舊詞條缺詞性及明確 ID 時，仍有舊對應歧義風險。新事件按 wordId、詞性、中文詞義、能力分組。題庫文字變更不把舊義的表現直接計入新義。
- 同單字不同能力獨立統計最近 20 筆無提示首次作答。首次錯誤和其他失敗保留於歷史。少於三筆不提供準確率。連續成功先進 Lv1。Lv2 至少三筆、兩個有效日、連對兩次、近期正確率至少 65%。Lv3 需近期至少 85%、連對五次、四個有效日，歷史錯誤較密集時需五日，且距離最近錯誤至少三天。有效日必須跨臺灣日界並間隔至少 12 小時。門檻尚未經長期個人資料校準。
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
