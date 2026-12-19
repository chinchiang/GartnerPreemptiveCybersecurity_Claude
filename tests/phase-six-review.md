# 第六階段全面複查與結案審查

## 功能結案決議（2026-12-19 UTC）

**第六階段功能正式結案。** 以 [PR #376](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/pull/376) 合併提交 `80924a18af51b1ab63fbf8136cee0bf1c10a6fe3` 為結案版本。P5-01 至 P5-33 的程式功能已發布，P5-36 功能複審完成。P5-34 的儲存庫管制與 P5-35 的站外復原驗證依維護者決議另案追蹤。保留現有檢查、稽核失敗紀錄及後續發布要求。

功能驗收涵蓋純靜態發布與線上復原、風險分級與排序試算、路徑假設補證、有限預算改善排程及跨期驗收。清冊換機或證據不足時，兩項未見統計均回傳空值。正式版兩輪 CI 各 14 項成功，Windows 各 784 項，三種瀏覽器的完整報告摘要一致，離線開啟與正式視覺基準通過。正式站回讀及 41 個檔案的線上來源復原成功。合成測試未驗證真實事件預測能力。

### 獨立列管清單

| 項目 | 最近狀態 | 建議負責角色與解除條件 |
|---|---|---|
| P5-34a 分支保護 | 10/14，手動稽核失敗 | 儲存庫管理員補齊四項，確認有效規則 14/14 且手動稽核成功 |
| P5-34b Dependabot | 弱點警示查詢回傳 false，自動安全更新未確認 | 儲存庫管理員提供兩項功能均已啟用的可核對紀錄 |
| P5-35 站外復原 | 七版均僅完成無簽章重建，最早兩份產物於臺灣時間 2027-01-17 到期 | 發布維護者於到期前保存七組原件與 Git 歷史，從獨立備份取回並逐版通過簽章、摘要與復原驗證 |
| 真實付費模型 | 六平臺僅完成離線驗收 | 另行核定受保護環境、費用及模型後取得真實驗收紀錄 |
| P2-01 | Gartner 外部原文待重新核實 | 內容維護者逐條核對可取得的原文、出處及日期 |

後續開發見[第七階段修正計畫](phase-seven-plan.md)。下列時間點的審查保留當時的結論，現行功能狀態以上述決議為準。

## 結案前複驗（2026-12-19 01:17 UTC）

**暫緩正式結案。** 本次核對 main 提交 `80924a18af51b1ab63fbf8136cee0bf1c10a6fe3`，未變更遠端設定。

- P5-34　[相依稽核](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50424186122)只在分支規則比對失敗。有效規則 26537215 已啟用，直接強制 10/14 項，缺 Firefox、WebKit、Claude SDK 與供應鏈稽核。GitHub GraphQL 的 `hasVulnerabilityAlertsEnabled` 回傳 `false`。兩項 Dependabot 管理端點均回傳 HTTP 403，自動安全更新狀態無法確認。
- P5-35　七份產物尚未過期，最早一份於臺灣時間 2027-01-17 16:16 到期。兩次下載七份原件均遭拒，未取得站外複本。補充包 315 個檔案摘要相符，七筆發布紀錄、七份物料清單摘要與 14 份簽證內容已對照 GitHub。七版各重建 39 個檔案，與補充包逐檔相同，均未帶原始簽章。待從站外取回七組原件並驗證簽章與復原。
- P5-36　[正式站巡檢](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50424188678)核對 40 個檔案含 9 份 ZIP，線上來源的簽證復原共 41 個檔案，目錄摘要與前次相同。本機相依、復原及詞彙測試 14 項與靜態檢查 46 項均通過。

## P5-34 至 P5-36 結案複審（2026-12-19 UTC）

**應用程式發布驗收通過，正式結案待補證。** 以下結果接續先前的本機審查。P5-32 至 P5-33 已由 [PR #376](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/pull/376) 合併至 `80924a18af51b1ab63fbf8136cee0bf1c10a6fe3`。第一項跨期清冊問題已解除。

- P5-34　[手動稽核](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50423144367) 的 npm、Python 直接相依、重建及 PyPI 查驗全部成功。唯一失敗步驟是必要檢查比對。規則 26537215 仍直接要求 10/14 項。GitHub 拒絕整合帳號更新規則及啟用、查詢兩項 Dependabot 設定（HTTP 403）。管理員應保留原有規則，補入下列四項並綁定 GitHub Actions，確認弱點警示與自動安全更新兩者都已啟用。再執行手動稽核，保存成功的執行紀錄。
- P5-35　[發布索引](release-history.json)七筆逐一與 GitHub 部署核對，七份物料清單摘要相符。另保存 14 份簽證套件，逐份核對主體摘要、來源提交及執行身分。工作區無法初始化 Sigstore 驗證器，實際簽證驗證由發布工作流程執行。七個版本分別在新目錄重建 39 個檔案，未帶原始簽章。最新版本的[遠端巡檢](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50422886219)已復原含簽章與控制檔的 41 個檔案。發布工作流程回讀三份證據成功，工作區另行下載時遭拒。產物 17282497138 保存至 2027-03-19 01:04 UTC。須於各版到期前依[部署指南](../docs/guides/deployment.md)在受保護的站外位置保存三份原件，再從該位置執行含簽章復原並留存結果。
- P5-36　[分支](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50422296275)及 [PR](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50422300619) 各 14 項工作全數通過，Windows 各 784 項，含離線開啟與五組容量測試。兩輪各 13 張截圖符合正式基準，分支採用核准的雙圖變體。工作區以註記交叉核對摘要，未下載原圖。三種瀏覽器各兩次下載的 7,955,506 位元組報告皆符合[新版摘要](static-analysis-validation.md)。[正式站回讀](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50422720946/job/155577031757)首次成功，40 個檔案含 9 份 ZIP。索引更新後重新執行相依、復原與詞彙測試 14 項及靜態檢查 46 項，全部通過。

## PR #375 時點的審查紀錄

審查範圍為 PR #369 至 #375。P5-27 至 P5-31 已正式發布。第六階段暫緩結案，須先處理跨期清冊比對及 GitHub 管制缺口，補齊佐證後再審。查核日期為 2026-12-19（UTC）。

## 本次發布證據

- [PR #375](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/pull/375) 合併至 `79c959802a92586bfb150b4cb5c01ca389bd5362`。[推送](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50419067701)與 [PR](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50419072479) 各 14 項工作成功。Windows 各通過 784 項。兩輪各 5 組容量測試符合預期。
- Chromium、Firefox、WebKit 各兩次匯出 1,000 項資產與 4,000 筆發現，完整報告皆為 7,939,583 位元組，SHA-256 為 `ec5192d8703add24aea5f02862a50986d666985209f8c6a0c431e115acfcbaa7`。兩輪 13 張截圖均符合正式基準，sources.png 與 deploy.png 同時採用核准變體。工作區下載遭拒，交叉核對採用 GitHub Actions 註記中的逐檔摘要，未另行目視原圖。
- [正式站回讀](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50419542263/job/155566453334) 首次即通過，40 個檔案含 9 份 ZIP。核對兩份 GitHub 簽證的摘要、提交與建置身分，另重建並驗證 CycloneDX 1.6 物料清單。三份證據經工作流程重新下載核對，產物 17280667251 保存至 2027-03-19 00:38 UTC。[手動巡檢](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50419727373) 在隔離目錄復原含控制檔的 41 個檔案，未切換正式站。

## 各批次複查

| 範圍 | 核對結果與限制 |
|---|---|
| P5-01 至 P5-05 | 六平臺離線 SDK 與供應鏈檢查通過，雙重簽證生效。弱點警示及安全更新狀態待查。 |
| P5-06 至 P5-09 | 相依同步、回復測試與證據查驗通過。GitHub 保存期限為 90 天，未取得長期站外保存佐證。 |
| P5-10 至 P5-14 | 物料清單摘要吻合，分支規則檢查未通過。 |
| P5-15 至 P5-18 | [發布索引](release-history.json)六筆紀錄逐筆與 GitHub 查驗結果相符。手動巡檢成功，排程仍須持續監看。 |
| P5-19 至 P5-23 | 重跑 `node tests/path-review.mjs`。原 12 例真陽性 4、真陰性 4、誤判與漏判各 1、未知 2。新增 52 例真陽性 15、真陰性 14、暫不判定 11、未知 12。兩組判定條件不同，不能據此推算現場準確率。 |
| P5-24 至 P5-26 | 分級敏感度、逐段補證與改善效益測試通過。預設 9 條路徑仍須補證，試算效益須經現場驗收。 |
| P5-27 至 P5-31 | 18 筆固定影響值的合成標記各核對三種風險胃納。排序試算不改原始分級。有限預算試算通過獨立對照。跨期驗收存在下述例外。 |

發布後本機重跑 Node.js 22、24，各通過 777 項，分別略過 7 項 Windows 專屬測試。Python 3.11、3.12 各通過 256 項。靜態檢查 46 項、六平臺共 18 組離線情境及 5 組容量測試通過。獨立預算對照使用預設 8 筆建議，依序給 1 至 8 小時、無相依、時薪 1 元。逐一檢查 0 至 36 元預算下的 256 個子集合，排除 F009、F005 暫時緩解後，37 組最優目標值均與引擎一致。超過 16 個候選項目仍不提供最佳組合。

## P5-32、P5-33 複驗進度

下列第一項已在本機修正，[跨期驗收紀錄](static-analysis-validation.md)列出測試條件。實際執行命令列比對兩份完整報告及對應摘要，換機後兩個未見驗收欄位均為空值。Node.js 22、24 各通過 777 項，各略過 7 項 Windows 測試。Python 3.11、3.12 各通過 257 項，靜態檢查 46 項、Chromium 124 項、六平臺離線 SDK 與 18 組情境、5 組容量測試均通過。本機 Chromium 的 13 張截圖與同環境重跑的 PR #375 合併版逐檔相同。本機雜湊與遠端視覺基準不同，須由遠端再次核對。靜態子目錄驗證通過，直接開啟 file:// 受瀏覽器管理政策阻擋。尚未發布本次修正。

## 結案審查原始發現

1. **跨期誤列未見項目**。沿用 [兩期測試](python/test_compare_reports.py) 的 test_two_local_runs，第二期保留日期變更，改為移除 A01 的全部發現，將剩餘輸入的 A01 一致替換為 X99，再產生完整報告。兩期授權與分析均為 12 項，F001 回報通過時，`scripts/compare_reports.py` 的 follow_up 仍計入「回報通過且本期未見」1 筆，另有未通過或未回報且未見 1 筆。程式已提醒未見不等於修復，但清冊數量不足以證明成員相同。修正前應先人工逐筆核對資產。建議本機核對範圍內穩定資產代碼集合，成員不同或無憑據時兩欄均回傳空值並提示原因。補測同數換機、清冊重排、舊版缺資料及相同清冊真正移除發現，避免將識別碼寫入分享摘要。
2. **分支保護**。規則 26537215 直接強制 10/14 項。補入 `compatibility (firefox)`、`compatibility (webkit)`、`real-sdk (claude)`、`supply-chain / audit`。本次四項都成功，browser 亦彙整上游結果。管理員補齊後，重跑 `gh api repos/{owner}/{repo}/rules/branches/main --paginate --slurp | node scripts/check-policy.mjs` 及手動 Dependency audit，確認缺項為零。
3. **安全設定佐證**。本次讀取弱點警示與自動安全更新均回傳 HTTP 403。依[先前紀錄](supply-chain-review.md)弱點警示曾關閉。須由有權限的管理員核對兩項設定並留存啟用證據。另在期限前確認發布證據的站外保存與還原責任。

真實付費模型驗收與 P2-01 Gartner 外部原文重新核實獨立列管。未呼叫付費模型，維持純靜態架構。
