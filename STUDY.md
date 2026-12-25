# 單字學習 V1

從教材單元開啟「單字學習」。每個單元記住一個位置、順序與顯示及語音偏好。切換隨機順序會從新順序第一張開始。再次按朗讀可重播。隱藏中文也會隱藏例句與搭配詞翻譯。

進度以本機單元 ID 存於 gsat-vocabulary:reading:v1: 前綴的鍵，由 learning-data.js 使用共用鎖寫入。只記卡片位置，不計入成績、錯題、熟練度或作答同步。進度不含於既有題庫備份。不同 origin 各自保存。

## 補充內容

data/study-content.json 是可離線快取的靜態內容，僅可放獲准發布的資料。維持 schemaVersion 1。entries 的鍵使用 Sheets 單字 ID，舊本機 ID 透過既有 aliases 對應。未綁定 Sheets 的單字使用本機 ID。

每個 entries[wordId].examples 物件以穩定例句 ID 為鍵，值包含 sentence 英文全文、可選 translation 中文翻譯、可選 senseId 義項識別碼。批次更新時依 wordId 和例句 ID 合併，只覆寫指定例句，保留其他鍵。每次內容發布需更新 sw.js 快取版號並重建。現階段沒有線上編輯或上傳介面。

每個 entry 可並列 ipa、wordFamily、collocations、phrases、patterns、synonyms、antonyms、confusables、morphemes、hints、senses 等未來欄位。學習頁會合併顯示靜態內容與本機 learning 欄位。另讀取 advanced-examples.json，以 choices[0] 還原填空句，缺少資料時不補造翻譯。

## DEV 試算表同步

在設定中手動同步 Google 題庫，唯讀取得「單字總表」L 至 O 欄的英文例句、常用搭配詞、同義字與反義字，以及 Q、R 欄的例句中文翻譯與搭配詞中文翻譯。中文依序對應英文，缺譯時保留空位。例句以換行分隔，詞組以半形或全形分號、換行分隔。空白與「無合適常用詞」不顯示。下次同步會更新或移除舊內容。

補充資料依同步配對後的本機單字 ID 與英文詞形顯示，只快取在 DEV 來源的 gsat:sheets-study:v1。保留原有卡片內容，不寫入題庫、備份或進階測驗。私人 JSON 快照不更新此快取。

## 驗證

執行 node --test tests/*.mjs 與 node scripts/dev.mjs build。實機需再確認首次點擊與自動朗讀、快速切換、鎖屏、離線語音、完全關閉後續讀，以及主畫面 PWA 更新。
