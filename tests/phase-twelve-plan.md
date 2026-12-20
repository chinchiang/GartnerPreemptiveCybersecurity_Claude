# 第十二階段｜分析引擎精準化、證據可信度與管理決策品質

基準為 [PR #404](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/pull/404) 合併版本 `535ab35`。第十一階段[正式部署](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50522148119)已完成雙重產物簽證、verify-live 與三份發布證據回讀。第十二階段維持純靜態網站、GitHub Pages、六平臺本機腳本，以及[正式評分權重和門檻](../skills/shared/scoring-rules.md)。無付費請求。

## 第一批 P11-01 至 P11-05

| 項目 | 驗收案例及處理 |
|---|---|
| P11-01 弱點首次發現日 | 分析日 2026-09-08 的 F001 原為 86 分、P1。把 first_seen 改為翌日，保留來源並暫停整批分析，不產生當期分數。 |
| P11-02 資料快照 | 分別核對 exposures、controls、threat_intel 的 as_of。有效當日可用。明列空字串、空值、數字、不存在或未來日期均須攔截。六平臺預演應在提示詞輸出前停止。 |
| P11-03 改善欄位 | 兩套驗證器以共用輸出規格核對改善區塊、措施、計畫及補償措施。拒絕額外 ROI、actualCostTwd、status、巢狀 evidence 及自填實績。保留既有字串 id、選填計畫及明示未查驗的 verified=false。 |
| P11-04 分享完整性 | 分享摘要和去識別技術報告重算分數、分級及數量。比對本次分析的拓樸狀態、補證數、路徑節點、可行性及試算。選取、未選取、試算無效均要攔截矛盾，含同步竄改拓樸狀態及待補證數。 |
| P11-05 雙引擎一致性 | 省略胃納時維持 balanced。明列未知值、空字串、空值、陣列均拒絕。有效閏日改以 2028-02-29 測試，另驗證 2024-02-29 早於合成資料日期時停止分析。 |

### 判讀與相容性

日期異常時先校正檔案與分析基準日，再重跑。整批暫停可避免移除異常弱點後低估風險。選填日期未提供時保留原行為，不能據此認定證據新鮮。既有逐筆觀測、期間及控制成效規則仍適用。此批未新增統一的過期天數。

分享核對使用同一次分析的記憶體狀態。若只剩序列化的完整報告，請以原始輸入重新分析後分享。欄位核對不代表已核實自由文字、來源真偽、實付金額或現場驗收。

### 回歸證據

異常測試先在修改前重現，再以 JavaScript、Python 共用案例核對。完整測試執行方式見[工作流程](../docs/agents/workflow.md)。

- Node.js 22、24 各通過 842 項，各略過 7 項 Windows 專屬測試。Python 3.11、3.12 各通過 287 項。靜態檢查 46 項、Chromium 124 項、發布檢查、離線子目錄、六平臺 SDK 離線測試、18 組離線案例與六包解壓預演通過。資料與下載包重建一致。
- 同一環境分別在基準版和本次工作樹執行 `node scripts/scenarios.mjs --json`，八種情境的合併輸出逐位元組相同，含結尾換行的 SHA-256 為 `5a24b5c0b846d47efbc1d83685534da74d23931f09e14a474704e4d908b4cb94`。
- Chromium 三種大型報告 SHA-256 與上一批相同，13 張本機截圖逐像素一致。完整報告涵蓋 1,000 筆資產、4,000 筆發現。跨期測試含 1,003 筆選取項目及 4,000 筆共同發現。路徑 250 項交叉核對、64 組時序邊界通過。
- 首輪突變測試抓到 3 種，補上未建立完整報告時的分享分級及同步改寫拓樸與待補證數後，5 種均被攔截。未更動正式視覺基準。Windows、三種瀏覽器、離線直接開檔與正式視覺基準待發布時遠端驗證。

### 第一批發布驗收

[PR #405](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/pull/405) 的 [推送](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50558642586) 與 [PR 驗證](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50558646736) 各 14 項通過，含 Windows、離線直接開啟、三種瀏覽器、時序檢查及大型報告雜湊。截圖包下載失敗，改核對兩次 GitHub Checks 的 13 張截圖摘要。sources.png 與 deploy.png 分別符合既有成對變體及主基準，其餘 11 張一致。

合併版本 `41d59c6` 的 [Pages 部署](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50559122871) 已通過 provenance.json、sbom.cdx.json 雙重簽證與 verify-live。三份發布證據已回讀，GitHub 保存期限至 2027-03-20 00:24 UTC，站外封存另計。

## 第二批 P11-06 至 P11-10

維持既有權重、分級門檻、JSON 與分享摘要。網站和合成案例 Markdown 從同一批正式明細衍生複核資訊。操作見[部署指南](../docs/guides/deployment.md)。

| 項目 | 複核重點 |
|---|---|
| P11-06 訊號來源 | 逐筆明細對照清冊、弱點、身分、設定、外部議題、控制、情資及拓樸。列出分析日、首次發現與快照日期，停用或未註日期不得視為近期證據。去識別化投影不回填原始日期。 |
| P11-07 訊號重疊 | 公開利用、EPSS、KEV、情資六種配對統計同時正加分的發現數。逐項排除時含 CVSS 近似，重新限制上下限再計分。封頂時單項排除後可能仍為 86 分，不能推論訊號無用。 |
| P11-08 缺值影響 | EPSS、KEV、資料分級、中斷、安全、復原分開標示，對照原分數、缺值試算上下界與分級。下界低於 P1 且上界達 P1 時優先補證。 |
| P11-09 排序穩定性 | 前 5、10、20 名及 P1 各列正式、候選、進入與移出筆數。同分全列。預設示範前五名進出各一筆，正式 P1 五筆、減少重疊後的候選 P1 零筆。 |
| P11-10 候選驗證 | 七組授權情境與三種風險胃納核對正式分數，未授權案例仍拒絕。120 筆合成案例逐筆核對 JavaScript 與 Python。候選結果僅供複核。 |

平衡胃納下，既有 120 筆參考案例中有 30 筆標為 P1。正式評分找出 22 筆、另有 4 筆誤列。減少重疊的候選找出 6 筆、誤列 0 筆，漏列達 24 筆。營運衝擊候選找出 26 筆、誤列 7 筆。另看其中 36 筆保留案例，10 筆參考 P1 分別找出 8、3、9 筆。候選各有取捨，不採用於正式決策。這些是合成標記，仍需 P8-09 獨立盲評。

### 第二批本機回歸

- Node.js 22、24 各 846 項通過，Linux 各略過 Windows 專屬 7 項。Python 3.11、3.12 各 288 項通過。靜態檢查 46 項、Chromium 124 項、離線子目錄、六平臺離線 SDK、三情境矩陣及六份下載包解壓試跑均通過。五種突變均被攔截。
- 八組情境輸出與第一批逐位元組相同。Chromium 三種大型報告分別為 8,502,745、8,603,942、8,628,256 位元組，SHA-256 與第一批相同。本機 13 張截圖逐像素相同。路徑 250 項交叉核對與 64 組時序邊界通過。

### 第二批發布驗收

[PR #406](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/pull/406) 的 [推送](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50561197241) 與 [PR 驗證](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50561218878) 各 14 項成功。Windows 各 853 項全數通過。兩組離線開檔通過，Chromium、Firefox、WebKit 各三種大型報告共 18 次 SHA-256 比對一致。截圖包無法下載，改用 `tests/visual-annotations.mjs` 比對兩組各 13 張正式摘要。推送的 sources.png、deploy.png 符合已核准成對變體，PR 符合主基準。

合併版本 `542f8de` 的 [Pages 部署](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50561638826) 已完成雙重簽證、verify-live、三份證據保存與回讀。GitHub 產物 `release-evidence-50561638826-1` 預定於 2027-03-20 00:51 UTC 到期。

## 第三批 P11-11 至 P11-15

| 項目 | 變更與驗收 |
|---|---|
| P11-11 誤判與漏判複核 | 清冊未更新與真的有效、合法平行但無代碼與無法解釋的描述，各有相同輸入。保留原始標記，分開說明假設與證據判讀。 |
| P11-12 走訪涵蓋範圍 | 日期完整、第五段終止且未到目標時可列為未找到。尚有第六段卻達上限時，Python 修正前回傳 not_found，網站為 unknown。修正後兩者均為 unknown。沿用既有走訪檢查，上限與評分不變。 |
| P11-13 平行、矛盾及身分紀錄 | 依完整 JSON 逐段清單序號提供分類補證待辦。沒有列出假設也保留排除原因。每類最多顯示前五筆序號與總數，不回填原始描述。 |
| P11-14 時效與同入口證據 | 提醒觀測滿九十天及當日到期紀錄。分開計算同日、跨日及待補證假設，入口試算不能替另一條路徑補證。 |
| P11-15 報告一致性 | 網站決策複核、完整 Markdown 與六平臺本機合成報告對照。252 組跨引擎核對包含逐筆補證提示，另驗證 64 組共同有效期。分享摘要、正式權重及門檻維持原樣。 |

原 12 筆合成案例按「有無列出假設」計算，有 4 筆真陽性、4 筆真陰性、1 筆誤判、1 筆漏判及 2 筆真值未知。另 52 筆按「網路紀錄支持程度」計算，有 15 筆真陽性、14 筆真陰性、11 筆保留判斷、12 筆真值未知。兩組問題不同，不合併估算準確率。處理方式見[部署指南](../docs/guides/deployment.md)。

### 第三批本機回歸

- Node.js 22、24 各 846 項通過，Linux 各略過 Windows 專屬 7 項。Python 3.11、3.12 各 288 項通過。靜態檢查 46 項、Chromium 124 項、離線子目錄、六平臺 SDK 離線驗收、三情境矩陣及六份下載包解壓試跑通過。
- 八組情境輸出、13 張本機截圖及三種大型報告 SHA-256 均與第二批相同。1,000 筆資產、4,000 筆發現及跨期 1,003 筆選取項目通過容量驗證。
- 在隔離複本中逐一改壞截斷判讀、觀測末日、有效期末日、序號上限及同日計數，五種錯誤都被攔截。

### 第三批發布驗收

[PR #407](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/pull/407) 初次 CI 未通過，本機重現驗收紀錄的詞彙錯誤。修正後 `331ca91` 的[推送](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50563249882)及 [PR 驗證](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50563252556)各 14 項通過，Windows 各 853 項通過。離線直接開檔、路徑證據、三瀏覽器共 18 次大型報告 SHA-256 比對通過。截圖包無法下載，依工作註記核對兩組各 13 張摘要，全部符合正式主基準。

合併版本 `14edfb9` 的 [Pages 部署](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50563698230) 完成雙重簽證、verify-live、三份發布證據保存與回讀。GitHub 產物 `release-evidence-50563698230-1` 預定於 2027-03-20 01:13 UTC 到期。

## 第四批 P11-16 至 P11-20

| 項目 | 複核重點 |
|---|---|
| P11-16 適用性與前置 | 只估算適用、成本明確且前置均可執行的根本修正。預算延後仍保留需求，不適用或待補成本的相依項目排除。 |
| P11-17 雙重預算 | 分開計算人力與總預算缺口，未設人力上限保留空值。不加總兩個缺口。 |
| P11-18 替代方案與剩餘風險 | 對照新增與移出、兩種費用、P1、P2、高優先資產及剩餘最高分。超過 16 項候選不宣稱最佳。 |
| P11-19 驗收風險 | 替代方案單項失敗時連同相依措施去重。超過 64 項暫停壓力試算。另列已回報但未納入總預算排程的項數。 |
| P11-20 跨格式核對 | 網站、完整 Markdown 與改善試算 JSON 核對，分享摘要不帶出費用及逐筆資料。保留正式評分、門檻與完整報告格式。 |

雙重預算手算 120 組，另以 9 種可行組合核對 256 組人力及總預算上限。包含零元、未設上限、前置成本待補、部分改善及替代方案最高分上升。操作與反例見[部署指南](../docs/guides/deployment.md)。

### 第四批本機回歸

- Node.js 22、24 各 849 項通過，Linux 各略過 7 項 Windows 專屬測試。Python 3.11、3.12 各 288 項通過。靜態 46 項、Chromium 124 項、六平臺離線 SDK 與三情境矩陣、下載包解壓試跑通過。
- 逐一模擬漏計其他費用、誤列人力、反轉最高分警示、漏算驗收失敗與重計已納入回報，五種突變均被攔截。八組情境與三種大型報告 SHA-256 維持一致。
- 13 張本機截圖首輪有 12 張相同。case-interactive.png 差異僅在複製提示，單獨重跑案例 18 項通過，該圖雜湊與第三批相同。未改正式基準。

### 第四批發布驗收

[PR #408](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/pull/408) 的[推送](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50570075125)與 [PR 驗證](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50570092254)各 14 項通過，Windows 各 856 項全數通過。雙重預算、離線開啟、三瀏覽器共 18 次大型報告 SHA-256 比對通過。截圖包下載失敗，改依工作註記核對各 13 張，推送的來源頁及部署頁符合既有成對變體，PR 符合主基準。

合併版本 `9993a6b` 的 [Pages 部署](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50570583532) 完成雙重簽證、verify-live、三份證據保存與回讀。GitHub 產物 `release-evidence-50570583532-1` 預定於 2027-03-20 02:29 UTC 到期。

## 第五批 P11-21 至 P11-25

| 項目 | 驗收要點 |
|---|---|
| P11-21 管理摘要 | 提示 P1 暫時緩解、缺建議與類型待查數量，未驗收保留原風險。 |
| P11-22 技術追溯 | 依發現代碼連結正式分數、計分明細與改善建議，重排或缺項不錯配。 |
| P11-23 跨格式複核 | 成對核對 Markdown 與 JSON 的決策提醒、逐筆對照、排序與補證紀錄，分享版不列逐筆明細。 |
| P11-24 模型草稿 | 拒收明列錯誤分級、分數及冒用本機標題的草稿。合成基準 F001 為 P1、86 分，修正前寫成 P4 或 10 分仍能通過。 |
| P11-25 六平臺一致性 | 新驗收要求本機複核表與版本，使用合成回覆核對基準、缺情資、疑似注入三情境。操作見[部署指南](../docs/guides/deployment.md)。 |

### 第五批本機回歸

- Node.js 22、24 各 850 項通過，Linux 各略過 7 項 Windows 專屬測試。Python 3.11、3.12 各 288 項通過。靜態 46 項、Chromium 124 項、離線子目錄及六份下載包解壓試跑通過。
- 六平臺各三種合成回覆共 18 組通過。各有 14 筆發現、9 條假設及 8 項改善建議。基準與疑似注入各有 5 筆 P1，缺情資時為 4 筆。只核對離線流程，未呼叫付費模型。
- 逐一移除草稿分級與分數核對、排序核對、補證核對、逐筆追溯或錯配建議，五種突變均被攔截。八組既有情境、13 張本機截圖與三種大型報告 SHA-256 維持一致。路徑 252 組及時序 64 組通過。
- 新驗收會拒收缺少本機複核資料的舊草稿。標示編號及數值的格式檢查無法涵蓋所有自然語言，仍須人工複核。
- [PR #409](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/pull/409) 合併至 `448b047`。[推送](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50578650631)與 [PR 驗證](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50578669078) 各 14 項成功。Windows 各 857 項，離線開啟及三瀏覽器三種完整報告雜湊均通過。原始截圖包無法下載，兩組各 13 張以 CI 紀錄核對，來源與部署頁符合成對基準。
- [正式部署](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50579127580)完成雙重簽證及首次 verify-live，40 個檔案、9 個壓縮包。三份證據已回讀比對，`release-evidence-50579127580-1` 預定於 2027 年 3 月 20 日 04:07 UTC 到期。

## 第六批 P11-26 至 P11-30

| 項目 | 重現及處理 |
|---|---|
| P11-26 三期識別 | 原先只核對最近兩期，現在最早一期的發現編號即使隔期再現也須指向相同資產與弱點。路徑中繼節點須在該期提供的清冊內。 |
| P11-27 驗收證據 | 過去只有分隔符號或填入 UNKNOWN 也能作為證據及設備代號。現依[判讀規則](../docs/guides/deployment.md#判讀跨期驗收結果)拒收。代號有效仍不代表已查驗修復。 |
| P11-28 資料保護 | 補查跳脫斜線的含憑證網址、不可見字元及尾端壓縮 IPv6。保留原始輸出，只對檢查用文字正規化。 |
| P11-29 共用案例 | 網站與 Python 共用五筆新增合成案例。另以七種突變逐項確認三期識別、路徑、兩類代號、兩端不可見字元及網段檢查均能攔截。 |
| P11-30 回歸與結案 | 依下列測試及發布證據分別審查。正式權重與門檻不變，候選評分獨立驗證。 |

### 本機回歸與結案審查

- Python 3.11、3.12 各 289 項，靜態 46 項，六個下載包解壓試跑、離線子目錄、252 組路徑與 64 組時序核對通過。
- 八組情境與第五批逐位元組相同。Chromium 以 1,000 筆資產、4,000 筆發現驗證，三種報告分別為 8,502,745、8,603,942、8,628,256 位元組，SHA-256 均與第五批一致。

- Node.js 22、24 各 850 項通過，Linux 各略過 7 項 Windows 專屬測試。六平臺 SDK 離線試跑及合成驗收均通過。容量測試完成 4,000 筆持續發現的跨期比較。重新建置後資料與下載包均一致。
- Chromium 124 項通過。13 張本機截圖初比 12 張一致，互動案例有局部差異。兩版各重跑案例 18 項均成功，該圖 SHA-256 同為 `60135552d668c65b69abe26d922ecf539bc2950ad5e00233eb9b9057b1e8acb8`，未更換正式視覺基準。
- 本機功能審查通過。第十二階段正式結案以[第六批發布 PR](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/pulls?q=is%3Apr+head%3Areview%2Fp11-26-30) 的結案紀錄為準。結案條件包含遠端 CI、Windows、三瀏覽器、離線直接開啟、正式視覺基準、完整報告雜湊、部署、雙重簽證、verify-live 及發布證據回讀全部成功。

## 獨立列管

P2-01 Gartner 原文、P8-09 專家盲評與權重校準、六平臺付費驗收、分支保護、Dependabot 安全設定、七份歷史證據站外封存與復原演練及[季度查證 #8](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/issues/8) 持續獨立列管。既有路徑一例誤判、一例漏判及兩例未知仍須補證。第十一階段最後一份 GitHub 發布證據預定於 2027 年 3 月 19 日 18:14 UTC 到期。
