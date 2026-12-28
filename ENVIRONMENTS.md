# DEV 與 PROD

使用 Node 24，無需安裝套件。每次先執行 `git status -sb`。私人工作區和舊 public-deploy 快照都不能直接發布。

## DEV

在 develop 執行 `node --test tests/*.mjs` 及 `node scripts/dev.mjs`，開啟 http://127.0.0.1:18765/ 。程式啟動時載入白名單檔案。修改後重啟，關閉舊分頁再開啟。離線資源有變動時更新 sw.js 的快取版號，最後執行 `node scripts/asset-hashes.mjs` 更新 sw.js 內的檔案雜湊，未更新時測試會失敗。不要在這個 origin 執行其他專案。

本機從 .git/gsat-sheet 或 GSAT_SHEET_ID 讀取指定 ID，驗證後注入環境模組。ID 會對可讀取部署內容的人可見，禁止放入憑證、Token 或私人題庫。現有 Google OAuth 網頁用戶端須允許 DEV 的 JavaScript 來源（不含路徑）。DEV 每次手動同步僅要求唯讀權限，不登記裝置或傳送作答。原介面的自動同步說明只適用於 PROD。

需要跨裝置固定 HTTPS 網址時，可在 Cloudflare Pages 連結此 GitHub 儲存庫，將該站主分支指定為 develop，停用其他分支預覽，設定 Node 24、GSAT_SHEET_ID、建置命令 `node scripts/dev.mjs build` 和輸出目錄 dist。使用全新乾淨簽出，已有 dist 時會停止。先限制站點及別名存取並確認來源 ID 可見範圍，再設定 Google OAuth 來源及驗證真機。此方案尚未啟用。

## PROD

現行 GitHub Pages 從 main 根目錄自動發布，任何 main 推送都可能立即上線。取得發布授權前不得合併或變更 Pages。原始 environment.js 的預設 ID 為空，直接合併不會注入來源。

正式預設來源需要先取得允許讓網站訪客看見試算表 ID 的確認。若不可公開，保留原配置並另行評估受控來源。若可公開，先在 develop 的乾淨簽出用 build-prod 產生本機候選包，驗證來源、空題庫、同步失敗、舊版升級、離線快取及 iPhone。取得授權後才能設定僅 main、手動核准的 Pages Actions 工作流程，傳入 GSAT_SHEET_ID，執行 node scripts/dev.mjs build-prod，僅發布 dist。確認 Pages 來源已切換，審核 develop → main PR、合併、核准部署，核對部署 SHA、網址及既有紀錄。維持原 origin、路徑及儲存鍵。回退也需授權，以先前已驗證的正式產物回復，禁止清除網站資料。

## 現行手機 DEV

https://gsat-vocab-dev-ccc8fd7.fizzybasin512.chatgpt.site/ 沿用 Sites 原站。站端 Worker 在請求時查 GitHub 公開 develop 的 SHA，每個執行個體快取 90 秒，GitHub 也可能有延遲。查詢 /dev-version.json 可比對 commit。sw.js 使用 SHA 分隔快取。更新完成後關閉所有同站視窗再開啟。不要清除網站資料。

這是按需同步，推送前必須先測試。公開的 develop 變更會直接影響 DEV。只同步封裝白名單內的 JS、HTML、CSS、webmanifest 和 study-content.json。environment.js、空題庫、其他資料與圖示、音效沿用封裝版本。新路徑、Worker 或以上固定檔案變更需重新打包 Sites。GitHub 版本查詢失敗時保留該執行個體上次版本或封裝基準；單檔抓取失敗回 503。推送後約 90 秒內，各執行個體可能分別回新舊 commit。sw.js 自 v0.19.30 起逐檔核對 X-DEV-Commit，不符就重試，仍不符則安裝失敗並保留原版，避免快取混版。回退用 git revert 後推 develop。

重新封裝時確認乾淨 develop，執行 `node scripts/dev.mjs build --blank-source`，直接使用與 HEAD 一致的空白來源 environment.js，不讀取本機題庫設定。此旗標僅限 DEV build，其他模式和預設建置仍需驗證來源。接著執行 node scripts/dev-site/package.mjs <Sites獨立簽出路徑>。僅發布到既有 DEV Site。禁止將本機注入的題庫 ID 發布到原站。
