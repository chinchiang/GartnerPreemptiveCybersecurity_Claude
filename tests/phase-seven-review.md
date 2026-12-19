# 第七階段結案審查

## 已發布範圍

前三批已正式部署。第三批 [PR #379](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/pull/379) 合併至 `2212ea7df67042d29ca8da9a9bb72a51f64b7a41`。[推送](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50431716079)與 [PR](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50431722621) 各通過 14 項。兩輪 Windows、離線開啟、三引擎 13,941,987 位元組下載與第二批 SHA-256 一致。截圖產物無法在本機下載，依正式視覺驗證及檢查註記核對，11 張一致，來源頁和部署頁符合核准的配對版本。

[Pages](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50432123194) 首次回讀核對 40 個檔案、9 個壓縮檔、來源證明與軟體物料清單兩份簽證。GitHub 產物 `release-evidence-50432123194-1` 三檔已回讀。此紀錄僅涵蓋第三批。

## 決策品質與限制

| 項目 | 驗收依據 | 判讀限制 |
|---|---|---|
| P6-01 至 P6-05 | 48 組標記、三種風險胃納、144 組跨引擎對照 | 合成案例通過只能確認已測規則。實際風險仍需企業資料與專家校準 |
| P6-06 至 P6-09 | 64 組既有路徑、15 組配對案例及逐段補證 | 原始案例仍有誤判、漏判各 1 例。預設 9 條均未驗證 |
| P6-10 至 P6-13 | 37 組預算與前置、剩餘風險及設備識別測試 | 超過 16 項不宣稱最佳。設備對照與驗收證據須人工核對 |
| P6-14 | 最高分依據、延後影響、複核期限、原排程預算及人工回報分列 | 預估效益不能認列為已修復 |
| P6-15 | 清冊內資產連結發現、路徑、措施，驗證提案連結假設，回報依發現編號核對 | 共用節點無法證明因果。外部證據不載入網站 |
| P6-16 | 畫面、Markdown、完整 JSON 共用決策明細。複製摘要與去識別版移除金額及原始識別資訊 | 去識別版仍可由關係推測來源，僅限核准用途 |

### 決策範例

企業合成案例最高 86 分，有對外曝露與已知利用訊號。5 項 P1 建議一天內複核，3 項 P2 建議七天內複核。9 條假設待補證。選取 F001，3 小時乘以時薪 800 元，超過 2,000 元預算 400 元。原排程無法納入，預估剩餘高優先發現 8 項。即使人工回報完成使回報情境降至 7 項，仍需查核證據。此處計算的是發現筆數，同資產的 F002 仍存在，不能宣稱減少一筆高優先資產。

### 跨版本與格式

以 `node scripts/scenarios.mjs --json` 在正式版產生八組摘要，保存在 `tests/fixtures/p613-reports.json`。新版僅新增 `executive_summary.decision` 和 `data_quality.traceability`。移除兩個欄位後，八組報告均可還原舊摘要。拒絕分析時不建立這兩欄。完整報告讀取另保留舊版跨期測試。

1,000 項資產、4,000 筆發現的完整 JSON 為 14,246,938 位元組，SHA-256 為 `d82253293ed2ff0b2c5e70cb6269bb09d3c2167ae56a6096d116c2522d2dd5d0`。移除新增欄位後須復原第三批完整摘要。16 MiB 上限含端點，超出 1 位元組須拒絕，剩餘容量 2,530,278 位元組。

突變測試誤把缺拓樸記作零筆、關聯錯誤、分享金額及誤認驗收完成，四項皆被偵測。模型品質測試另核對刪除路徑後仍有引用時須拒收。

## P6-17 結案條件

本機回歸通過。Node.js 22、24 各 786 項，另各略過 7 項 Windows 專屬測試。Python 3.11、3.12 各 261 項。靜態 46 項、Chromium 124 項、離線子目錄、六平臺 SDK 與 18 組離線情境、79 組路徑對照、5 組容量、完整報告下載及邊界、39 個發布檔案與 9 包 ZIP 均通過。乾淨目錄重跑的 13 張截圖均與第三批同環境結果一致。曾因突變測試與瀏覽器共用暫存目錄及建置時同時讀取 ZIP 造成比對失敗。複驗時隔離突變目錄，待建置結束後再執行回歸。

正式結案須核對最後一批提交的兩輪 GitHub CI、Windows、Chromium、Firefox、WebKit、離線開啟、正式視覺基準、完整報告摘要、容量邊界與 Pages 部署後的雙重簽證及正式站回讀。前三批的證據不能替代本批結果。正式結案以[第四批發布 PR](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/pulls?q=is%3Apr+head%3Areview%2Fp6-14-17) 的部署後紀錄為準。紀錄須列出合併提交、兩輪 CI、正式站驗證、兩份簽證及三個證據檔的保存與回讀結果。

## 獨立列管

分支保護仍缺 Firefox、WebKit、供應鏈稽核及 Claude SDK 四項必要檢查。Dependabot 弱點警示查詢仍為停用，自動安全更新查詢回傳 403。七份發布證據的站外復原、六平臺付費模型驗收、P2-01 Gartner 外部原文重新核實繼續獨立追蹤。詳見[第六階段審查](phase-six-review.md)、[分析驗收紀錄](static-analysis-validation.md)及[操作指南](../docs/guides/deployment.md)。
