# 第五階段全面回歸與結案審查

**送審時 P4-01 至 P4-23 已發布，P4-24 至 P4-26 本機驗收通過。** 最終結案判定、合併提交及部署後的驗證證據記錄於本文件首次合併的「P4-24 至 P4-26」拉取請求說明。本次審查涵蓋純靜態網站與六平臺本機技能。未使用企業清冊、真實金鑰或付費模型。

## 正式發布證據

| 範圍 | 發布紀錄 | 內容 |
|---|---|---|
| P4-01 至 P4-04 | [PR #362](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/pull/362) | 資料品質、路徑證據、權重與決策複核 |
| P4-05 至 P4-08 | [PR #363](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/pull/363) | 去識別與匯出保護 |
| P4-09 至 P4-12 | [PR #364](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/pull/364) | 改善排程、資源、殘餘風險與跨期比較 |
| P4-13 至 P4-16 | [PR #365](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/pull/365) | 大型案例、取消復原、鍵盤與視覺基準 |
| P4-17 至 P4-20 | [PR #366](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/pull/366) | 容量證據、跨瀏覽器與發布來源核對 |
| P4-21 至 P4-23 | [PR #367](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/pull/367) | 評分界限、路徑序列與預算內試算 |

[推送](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50241556400)及 [PR](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50241564074) 各 13 項工作成功，Windows 各 765 項通過，未略過。兩組各 13 張視覺註記符合基準，來源與部署頁同時符合已複核的成對版本。Chromium、Firefox、WebKit 各兩份 4,000 筆發現的 JSON 均為 5,695,944 位元組，SHA-256 為 `c96ad6948c3bb20a353ae526b426d9f232af8e1dccd9762e1c057f3b4e02fcf5`。

合併提交 `96f17f61b727a7899a42140f0885ffcc99cddde0` 與測試版本檔案相同。[正式站回讀](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50242004965/job/154956916517) 首次通過，40 個檔案含 9 個 ZIP，前後來源證明一致。選用的 GitHub 產物證明工作 attest 略過，站內 Ed25519 來源證明已驗證。

## P4-24　資安與供應鏈

- **匯出防護缺口，已在本機修正。** 網站原先漏掉部分 UTF-8 百分比編碼與 HTML 字元參照、PHP 工作階段識別碼及 JDBC 連線字串，部分內網主機、雲端與供應商代碼也未警告。新增 16 組共用分類案例，包含正常輸入。以合成案例確認阻擋發生在確認視窗與下載之前，畫面提示不含原文。刻意移除工作階段、百分比編碼、等號解碼、內網或供應商判定，5 種突變均被攔下。仍可能漏掉多層編碼與新格式。
- **外傳與資料處理。** 檢查首頁及錯誤頁內容安全政策、站外請求、瀏覽器儲存與匯出流程。網站只保留佈景偏好，未新增金鑰或報告儲存。離線發布測試攔截 HTTP 請求，僅允許記憶體中的發布檔案。六平臺缺授權均中止。去識別技術版仍有關聯辨識風險，下載與剪貼簿須另行管理。
- **輸入與輸出。** 六平臺各跑標準、缺情資、提示詞注入三種合成情境，合計 18 組通過。六個 SDK 都使用模擬回覆，涵蓋截斷與輸出判定。此結果無法證明真實模型會遵守指令。
- **供應鏈。** GitHub Actions 外部動作使用完整提交識別碼。npm audit 未回報已知弱點。依六平臺 requirements.txt 合併相同版本，查詢 PyPI 版本資料，51 組套件版本的 1,699 筆 SHA-256 均符合發布紀錄，未見撤回版本或未撤銷的已知弱點通報。這是當次查詢結果，並未逐一下載所有發行檔。GitHub 回報 Dependabot 警示未啟用，建議儲存庫管理者啟用持續監控。

## P4-25　操作與文件

動態試算的整體曝險、所選資產及路徑表格已加入鍵盤焦點與名稱。選擇、超支及清除結果可由狀態區讀取。Chromium 在 320、390 像素寬度依序檢查焦點、表格邊界、清除預算及停用下載。修正靜態架構紀錄的平臺數量，補充編碼辨識限制、試算操作及部署後來源複核。對六份教學檢查對應腳本路徑、離線參數、環境變數、套件雜湊與資料限制，並解壓實跑六支腳本的離線預覽。

## P4-26　最終本機回歸

| 項目 | 結果 |
|---|---|
| Node.js 22、24 | 各 758 項通過，各略過 Windows 專屬 7 項 |
| Python 3.11、3.12 | 各 252 項通過 |
| 靜態檢查與 Chromium | 46 及 121 項通過，13 張本機截圖與發布版一致 |
| 容量、完整性 | 5 組容量通過，Chromium 大型報告符合上述雜湊 |
| 發布包 | 本機發布檢查 39 個檔案，9 個 ZIP 均符合更新後摘要 |

路徑標記案例為真陽性 4、真陰性 4、誤判 1、漏判 1、證據不足 2。清冊未更新可能保留失效關係，缺少連線代碼可能排除合法平行連線。請補有效日期與獨立連線代碼，再由授權人員複核。這 12 組是刻意挑選的測試案例，不能據此估計實際環境準確率。

最後一批須再確認 Windows、三種瀏覽器與正式視覺基準，核對重建下載包及部署後的 verify-live。P2-01 Gartner 外部原文、六平臺付費模型、實機與螢幕閱讀器另行追蹤。本次無障礙檢查不構成全站 WCAG 2.2 AA 合規聲明。
