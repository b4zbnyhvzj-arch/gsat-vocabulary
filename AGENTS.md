## DEV／PROD
- 每次修改前確認目前 Git 分支。所有日常開發、除錯與實驗預設在 develop 進行。
- main 僅用於正式穩定版本。未經使用者明確授權，不得合併至 main、推送修改至 main 或部署正式版。
- DEV 與 PROD 共用同一份 Google Sheets 單字庫，學習資料必須隔離。DEV 使用獨立 origin，只讀題庫，不得回傳作答。
- 不得為測試功能而影響正式環境。禁止 force push、改寫歷史或刪除既有分支。
