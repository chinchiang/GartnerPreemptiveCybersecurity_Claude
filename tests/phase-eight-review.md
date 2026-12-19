# 第八階段正式結案審查

## 審查結論

P7-01 至 P7-25 已正式發布。P7-26 至 P7-30 已完成程式、文件、本機可執行的回歸及本次審查。第六批採下列發布條件，全部達成後第八階段正式結案。最終狀態、合併提交與發布證據見[第六批發布 PR](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/pulls?q=is%3Apr+head%3Areview%2Fp7-26-30) 的結案紀錄。各項明細見[第八階段計畫](phase-eight-plan.md)。

## 發布與證據保存

逐批重查 GitHub 的部署提交、四項工作狀態、verify-live 註記與發布證據產物摘要。五批均在首次驗證核對 40 個檔案、9 個 ZIP、provenance.json 與 sbom.cdx.json 兩份簽證。每批三份證據均有保存及回讀成功紀錄，產物 SHA-256 符合原紀錄。五份產物預定於 2027-03-19 UTC 到期。這項核對不涵蓋站外復原。

| 範圍 | PR | 部署提交 | GitHub Pages |
|---|---|---|---|
| P7-01 至 P7-05 | #381 | 109b5c3 | [50437785203](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50437785203) |
| P7-06 至 P7-10 | #382 | f89d46f | [50439982987](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50439982987) |
| P7-11 至 P7-15 | #383 | f3ea49f | [50442172450](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50442172450) |
| P7-16 至 P7-20 | #384 | 18480af | [50447530506](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50447530506) |
| P7-21 至 P7-25 | [#385](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/pull/385) | 39ec654 | [50450689548](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50450689548) |

第五批的[推送](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50450335836)及 [PR 驗證](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50450343436)各 14 項通過。兩輪來源及部署頁採用已核准的不同配對，其餘 11 張相同。合併後檔案與驗收提交 9213522 一致。

## 管理決策仍須注意的限制

| 項目 | 證據與限制 |
|---|---|
| 報告完整性 | 第 2 版可核對清冊、排序、追溯與配置。舊版缺欄時不能回推逐項成本或走訪限制 |
| 分級 | 保留組仍有 11/30 筆分歧，聯合試算有 20/30 筆分歧，維持預設規則。合成標記不能推算現場機率 |
| 路徑 | 151 組對照保留誤判、漏判各 1 例。清冊過期或平行關係無代碼時須補證。未列出不代表已阻斷 |
| 效益 | 76 組完整性案例含 24 組預算與回報組合。超過 16 項不保證最佳配置，超過 64 項不做單項失敗試算。效益仍待驗收 |
| 六平臺 | 18 組合成回覆符合固定基準。自然語言、真實模型判斷與非標準編碼仍需人工複核 |

## 第六批回歸證據

- Node.js 22、24 各通過 801 項，各略過 7 項 Windows 專屬測試。Python 3.11、3.12 各通過 268 項。靜態檢查 46 項、Chromium 124 項、六平臺 SDK 與 18 組情境、151 組路徑、6 組容量、39 個檔案與 9 個 ZIP 均通過。本機 13 張畫面與第五批完全一致。
- 五種匯出檢查失敗時均未下載、複製或要求確認。攔下五種突變，涵蓋兩輪文字解碼、Base64 內層、統計上限、最高分及追溯表外洩。分享版仍保留分數及關聯，須人工評估重新識別風險。
- 第四批全選報告只做檔案讀取，空白授權參照無法通過跨期比較。已更正原紀錄。第六批另以 2026-10-15 及 2026-10-16 兩期合成清冊與相同授權參照產生檔案，實際比對 4,000 筆持續發現，無新增或未見項目。兩期均缺連線期間，依規則暫停路徑比較。移除授權參照或改動剩餘 P2 均會被拒絕。

| 報告 | UTF-8 位元組 | SHA-256 |
|---|---:|---|
| Chromium 未選排程 | 15,819,459 | `9fc62e6c7bee32cb92e9a70cf1f1683fcb8d2158f624504b8e385c45f601b2ca` |
| Chromium 全選 1,003 項 | 16,017,084 | `980ee185eb4dd53521951394c9588ae86c42658b2209cede329960754b1a0441` |
| 有合成授權參照的本期全選報告 | 16,017,096 | `ab64f8a8f24a8859c15544b9cee876434c8ee41045b5cb7128e6d3a3b485dcbf` |

完整 JSON 在 16 MiB 上限前一位元組及恰等於上限可下載，超過一位元組即停止。長名稱、大量相依仍可能超限。離線子目錄通過，直接開啟 file:// 受本機瀏覽器管理政策阻擋。

## 正式結案條件與紀錄

最後一批須在同一提交取得兩輪 CI、Windows、六平臺離線驗收、直接開啟、正式視覺基準與三引擎兩種下載摘要。合併後核對 GitHub Pages、雙重簽證、verify-live 與發布證據保存。前五批的結果不能代替這些驗證。

## 獨立列管

- 分支保護只列 10 項必要檢查，缺 Firefox、WebKit、Claude SDK、供應鏈稽核。發布時仍人工確認全部 14 項。
- Dependabot 弱點警示查詢為未啟用，自動安全更新設定回傳 HTTP 403，狀態未知。
- 七份歷史發布證據的長期站外復原、六平臺真實付費模型及 P2-01 Gartner 原文核實持續獨立追蹤。
