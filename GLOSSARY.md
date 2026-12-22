# 先制型曝險分析：六平臺技能與互動網站

把 Gartner Preemptive Cybersecurity 研究轉成可在六個 AI 平臺上執行的「先制型曝險分析」技能，並以靜態網站發布研究、技能與示範案例。

## Language

### 技能與發布

**先制型曝險分析**：
英文：Preemptive Exposure Analysis，簡稱 PEA。本專案的任務與技能：依使用者提供、授權範圍內的資料，產出曝險優先序、攻擊路徑假設、改善建議與驗證計畫（見 `skills/shared/task-spec.md`）。它和 Gartner 的 preemptive exposure assessment（[G32]，曝險管理的一類產品能力，也縮寫為 PEA）是不同的東西，只是縮寫相同；提到 Gartner 的那一類時寫全名，不要單寫「PEA」。
_Avoid_: 先制型曝險評估

**平臺**：
英文：Platform。技能要在上面執行的 AI 產品：Claude、ChatGPT、Grok、GLM、DeepSeek、Gemini。文件裡「曝險管理平臺」「PTI 平臺」這類指資安產品的「…平臺」只是一般用語，不屬於此詞條。
_Avoid_: 供應商、模型、後端

**技能包**：
英文：Skill package。某個平臺解壓縮後即可使用的完整檔案集合，包含該平臺自己的檔案，以及它執行時依賴的母本與合成資料。
_Avoid_: skill 資料夾、平臺目錄

**母本**：
英文：Canonical source。`skills/shared/` 裡、所有平臺共用內容的唯一來源檔案。
_Avoid_: 單一來源檔、原始檔、主檔

**複本**：
英文：Generated copy。由建置從母本產生、放在各平臺技能包內並提交進儲存庫的檔案，讓技能包脫離儲存庫時仍可讀。
_Avoid_: 副本、拷貝、鏡像

**嵌入區塊**：
英文：Embedded block。由建置從母本寫進某個手寫檔案裡的一段內容（例如各平臺系統提示詞與 SKILL.md 裡的核心提示詞）；檔案其餘部分是手寫的。
_Avoid_: 內嵌複本、注入區塊

**核心提示詞**：
英文：Core prompt。所有平臺共用的系統提示詞本文；各平臺的系統提示詞（以及部分平臺的 SKILL.md）由手寫內容加上它的嵌入區塊組成。
_Avoid_: 主提示詞、base prompt

**改寫版**：
英文：Rewritten variant。不嵌入核心提示詞、改用手寫方式重寫其內容的平臺指示：Custom GPT 指示、Project 短版，以及 Codex、Claude、Gemini 的 SKILL.md。除了建置寫入的規則說明行等少數幾行，措辭由各平臺自訂。
_Avoid_: 濃縮版、精簡版

**分析工作流程**：
英文：Analysis workflow。在授權範圍內，把輸入資料交給模型、取得報告與結構化輸出的一次執行；各平臺只在「怎麼呼叫模型」上不同。
_Avoid_: pipeline、腳本流程

**授權範圍守門**：
英文：Scope gate。分析工作流程開始前，確認授權範圍（scope）的必填欄位、排除清單、有效期限與資產識別碼均合格；不合格就停止，說明缺少或不合格的欄位，不把任何資料交給模型。與只警告、不阻擋的腳本預檢不同。追查規則與實作時，見[授權範圍來源](docs/agents/domain.md#授權範圍來源)。
_Avoid_: scope 檢查、I1 驗證、預檢

**排除清單**：
英文：Exclusion list。授權範圍裡的 `excluded_assets`：不得分析、也不送往模型的資產識別碼。允許分析的資產是 `in_scope_assets` 減去排除清單，同一資產兩邊都有時排除優先。`excluded` 是文字限制事項，不屬於排除清單。
_Avoid_: 黑名單、排除資產列表

**資料列**：
英文：Row。輸入清單裡是物件的項目。清單不是陣列時沒有資料列；不是物件的項目跳過，不算資料列。授權範圍篩選與評分共用同一個判定。CSV 解析出來的一列不屬於此詞條。

**腳本預檢**：
英文：Script precheck。分析工作流程開始前，腳本對輸入資料的機械檢查：必要檔案、必填欄位與資料完整性。正式模式和獨立驗證器遇到必要問題就停止。示範預覽可顯示問題供修正，仍須通過授權範圍守門。
_Avoid_: 資料預檢、輸入驗證

**預檢發現**：
英文：Precheck finding。腳本預檢的一筆結果：哪個檔案、哪一種問題，以及它是必要問題、警告還是異常。
_Avoid_: 預檢警告、finding

**輸出判定**：
英文：Output verdict。模型輸出解析後，依序對照 output schema、內容一致性、分數表與送出前保留的資料，得出的第一個失敗或通過；API 腳本（Python 核心的 `output_verdict`）與 JavaScript 對等實作（`scripts/output-verdict.mjs` 的 `outputVerdict`）用同一個判定，由共用案例 `tests/fixtures/verdict-cases.json` 守住（ADR 0011）。失敗種類是 `output_schema_invalid`、`output_inconsistent`、`score_table_mismatch`。從模型回應抽出 JSON、檢查回覆完不完整都在判定之前，不屬於此詞條；驗收（`scripts/acceptance.mjs`）逐層列出所有問題，也不是輸出判定。
_Avoid_: 輸出驗證、輸出檢查

**模型側守門**：
英文：Model-side gate。在聊天介面上由模型依核心提示詞執行的授權範圍檢查，規則與授權範圍守門相同；資料已經交給模型，所以只能拒絕分析，擋不住資料送出。
_Avoid_: 提示詞守門、模型驗證

**規則說明行**：
英文：Rule note line。核心提示詞與各改寫版裡寫出授權範圍規則的那一行，由建置從授權範圍的定義產生，是模型側守門唯一的規則來源。追查產生方式時，見[授權範圍來源](docs/agents/domain.md#授權範圍來源)。
_Avoid_: 規則嵌入區塊、規則說明區塊

**契約條款**：
英文：Contract clause。核心提示詞與每一份適用的平臺指示（系統提示詞、SKILL.md、Custom GPT 與 Projects 的指示）都必須逐字包含的一句關鍵規定，例如「缺必要輸入時不等待回覆，直接降級」。只要求意思相同、各平臺可以用自己的話寫的規定不算。
_Avoid_: 平臺契約、共用規則、必要條款

**技能包組裝器**：
英文：Skill package assembler。決定每個技能包包含哪些母本、複本、嵌入區塊與依賴，並寫出規則說明行與其他嵌入區塊（例如授權範圍守門帶的 scope 定義）的 module。追查組裝方式時，見[技能包來源](docs/agents/domain.md#技能包來源)。
_Avoid_: 打包腳本、packager

### 網站示範

**示範引擎**：
英文：Demo engine。網站案例互動展示用的確定性分析程式：依示範評分規則，對合成資料算出與技能相同結構的輸出，不呼叫任何模型。
_Avoid_: demo engine、模擬器、評分引擎

**示範評分規則**：
英文：Demo scoring rules。本專案為示範「輸入如何影響輸出」而設計的簡化評分規則（可能性、影響、分數門檻、攻擊路徑可行性、資料齊備程度），不是 Gartner 的官方公式；示範引擎依它計算，母本以散文陳述同一套規則。文件裡「組織自己的風險模型」指使用者另行提供、用來取代它的規則，不屬於此詞條。
_Avoid_: Gartner 評分公式

**分數表**：
英文：Precomputed score table。腳本依示範評分規則，從授權範圍內的輸入預先算好的每項發現分數（likelihood、impact、score、priority、factors），附在送給模型的訊息裡；模型照用、不重新計算（ADR 0010）。合成示範以「腳本預先計算的曝險分數」標出，正式模式提供去識別化的 `scores`。GLM 單次模式可省略回覆裡的計分明細與門檻，由本機補入。

**資料齊備程度**：
英文：Data completeness（JSON 欄位 `confidence`，值為 高／中／低）。依缺少幾類建議輸入、資產清冊完整度判定的等級，是示範評分規則的一部分；只反映輸入是否齊全，**不代表**內容已經驗證、資料是新的或來源可信，「高」不等於已獲證實。舊稱「信心」（#152 改名）。資料新鮮度、來源可信度、實證驗證狀態另成面向，目前不納入。威脅情資裡行為者的 `confidence` 是情資來源的可信度，不是這個詞。
_Avoid_: 信心水準、信心

**合成資料**：
英文：Synthetic data。虛構組織 Northwind Precision 的一組輸入資料（授權範圍、資產、弱點等），是示範引擎、驗收與所有範例的共同輸入；不含任何真實客戶資料。查閱檔案清單時，見[合成資料說明](examples/synthetic-org/README.md)。
_Avoid_: 測試資料、範例資料、假資料

**驗收**：
英文：Acceptance。以合成資料執行技能後，對輸出逐項檢查的一組固定項目；可機器判定的部分由程式檢查，其餘由人工判讀並記錄在驗收報告。執行驗收時，以[驗收項目](skills/shared/acceptance.md)為準。
_Avoid_: 驗證、acceptance test、檢核
