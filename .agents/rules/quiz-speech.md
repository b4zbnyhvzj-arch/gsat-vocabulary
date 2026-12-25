---
trigger: always_on
---

# Antigravity 必讀：保護自動發音與換題

修改任何功能前先讀 AGENTS.md 的「自動發音與換題」。即使只改 UI、抽題、儲存或複習，也不得讓朗讀完成後多等、漏念、重念、截斷發音或跳題。未經使用者明確要求，不得更動發音時機與等待規則。

提交前執行 `node --test tests/*.mjs` 和 `node scripts/test-review-browser.mjs`。發音回歸時先修復，禁止停用測試、放寬時間門檻或直接發布。回報測試結果並區分模擬與真機。
