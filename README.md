# Gartner「Preemptive Cybersecurity（先制型資安）」研究與六平臺 Skills Playbook

研究 Gartner 的 Preemptive Cybersecurity 方法論，拆解其必要輸入、處理流程與可能輸出；據此建立可在 **ChatGPT、Claude、Grok、GLM、DeepSeek、Gemini** 上使用的 skills 或等效工作流程；並以合成資料示範。全部內容以正體中文撰寫，保留必要英文專有名詞，並以互動網站呈現。

> **誠實聲明**：本專案明確區分「Gartner 明確陳述」「其他來源」「本專案推論」「待驗證」。凡標示為本專案推論的流程、分類、評分規則，**不是 Gartner 官方方法論**。初次研究主要依搜尋索引摘錄交叉比對，後續公開頁面的核對進度見研究方法；唯一讀過全文的 Gartner 文件是使用者提供的《Emerging Tech Impact Radar: Preemptive Cybersecurity》授權轉載版。詳見網站「研究方法」章與「證據與來源」頁。

## 網站

- 網站網址（已由 GitHub Actions 部署，2026-09-13 確認可用）：`https://chinchiang.github.io/GartnerPreemptiveCybersecurity_Claude/`
- 建置及發布採 Node.js 24 LTS，使用 `nvm install && nvm use` 套用 `.nvmrc`。本機可執行 `node scripts/node-policy.mjs` 檢查版本。最低支援 24.24.0，另保留 22.24.0 起的 22.x 相容性測試。其他主版本、預發行版及已停止支援的版本會被建置程序拒絕。
- 本機預覽：`npm run build` 後直接開啟 `index.html`。建置與靜態驗證只用 Node 內建模組，不需要 `npm install`。

網站包含：方法論導覽（8 章研究文件全文）、可執行流程（8 步驟互動）、Inputs／Outputs 對照（可篩選，含合成範例）、平臺比較、Skills 專區（一鍵複製／下載／ZIP）、安裝與使用教學（切換平臺）、案例互動展示（合成資料，可切換輸入與權重；輸出 JSON 符合 output-schema）、證據與來源（查證等級可篩選、原始證據檔、待驗證清單、連結檢查表）、部署與維護（附驗證報告）。支援桌面與行動裝置、淺／深色主題、中英介面切換（頁首的語言鈕，預設中文；研究文件、教學、部署指南等長篇文件與示範引擎報告僅提供中文，英文模式下會標示）、全站搜尋、基本無障礙。

### 匯出與跨期比較

每份案例匯出內容上限為 16 MiB，依 UTF-8 位元組計算。疑似憑證、檢查失敗或超限會停止匯出。分享版仍保留分數與關聯，傳送前請核對接收者權限。跨期比較須使用有授權參照的完整 JSON，詳見[資料保護指引](docs/guides/data-protection.md)。

### 六平臺報告複核

合成案例的 Markdown 開頭會列出本機核對筆數。先對照 JSON 的分級、路徑與改善清單，再依[部署指南](docs/guides/deployment.md)複核提案、責任人、驗收條件與管理決策。離線對照只能驗證程式與合成回覆，真實模型品質仍待人工驗收。

### 如何判讀管理摘要

在案例選取改善項目，填妥工時、時薪與預算後，查看「方案效益與驗收風險」。先比較原排程與替代方案仍有多少 P1、P2，再看人力成本差額及哪一項驗收失敗影響最大。試算不代表已完成改善。

展開「決策前複核」可查看路徑走訪範圍、因跳數限制停止延伸的次數及共用節點。請優先複核多條假設共用的節點，逐段確認日期、身分授權與控制實效。共用條數有重疊，不能加總為可消除的風險。

在案例頁先看「決策前複核」，確認空白或停用的輸入、連線有效期間與單項權重試算結果。在曝險優先序表展開「權重敏感」，可查看哪個權重調到多少會改變優先級。若沒有發現或沒有路徑，先確認授權清冊與資料涵蓋。所有路徑仍待人工核實。

網站下載的 JSON 與六平臺腳本的合格 JSON 都有本機產生的複核欄位。管理摘要可遮罩，技術明細仍可能含機敏資料。詳見[決策複核規則與驗收方法](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/blob/main/tests/static-analysis-validation.md#decision-review)。

### 改善排程與跨期追蹤

展開「核對來源與試算」查看僅採證據齊備的網路入口後，發現項目的分數、優先級及順位變動。複製管理摘要可取得跨級與待補證的統計。請用完整報告的 `rank_review` 追查發現代碼，再對照 `path_checks` 核實各段證據。

填妥工時、時薪與預算後，可比較原排程與預算配置建議。可用的根本修正最多 16 項時，會在相依條件與預算內依序優先減少 P1、高優先資產數及 P2，再比較成本與工時。原排程與回報狀態不會改寫。

若另有人工驗收紀錄，可執行 `python3 scripts/compare_reports.py 前期.json 本期.json --reviews 驗收.json`，比對前期建議及本期殘餘風險。請參閱[驗收紀錄格式與適用限制](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/blob/main/tests/static-analysis-validation.md#p5-follow-up)。

展開「核對來源與試算」查看單項試算的分數範圍、原分數距最近分級門檻幾分，以及是否可能跨級。六項權重各自調整，另試算相關訊號只取最高一項、取消控制減分、不計入口加分。這些範圍用於核對分級穩定性，無法估計真實事件機率。「核對拓樸與必要條件」會標明第幾段缺生效期間、缺觀測日或須另查存取條件，從入口算起。

選取改善項目後，展開「仍有 P1 或 P2 發現的資產數試算」。同一資產仍有其他高優先發現時，修正一項發現不會減少資產數。分別核對人工回報、預算可支應及完整排程的估算。人力成本僅供比較，不能推算避免的損失或認定已完成驗收。

在「適用性與總預算複核」填妥適用性、工時、時薪、其他費用與總預算，無其他費用請填 0。若另填人力上限，兩項預算都必須符合。依序查看每項修正後同一資產還有幾筆高優先發現、哪些措施驗收失敗會連帶影響其他項目，以及改排後的剩餘最高分。替代方案只供比較，不會自動變更排程。人工回報只計入方案內回報已改善的項目，部分改善保留原分數。

「下載試算 JSON」的 `budget_review` 和完整 Markdown 含方案明細，請限授權人員使用。完整報告 JSON 沿用既有排程與預算欄位，分享版不附替代清單與費用。詳見儲存庫內的 `tests/phase-ten-plan.md`。

先展開「核對來源與試算」，看不計入口加分時的分數與優先級。若跨級，請優先核實入口證據，再安排變更。「核對拓樸與必要條件」會區分身分信任與網路紀錄。可在每條關係填寫 `last_observed`，以分析日回溯 90 天。缺少觀測日的舊清冊仍能產生假設，須另查連線現況。

「變更與追蹤」列出建議的首次複核時間。P1 在分析後 1 天內、P2 在 7 天內確認負責人、依據及變更窗口。請依組織規定調整，完成複核仍須另行核准及驗收。詳見[路徑與評分的判讀範例](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/blob/main/tests/static-analysis-validation.md#p5-evidence)。

案例頁第 4 節可指定前置項目、估算人力成本與預算差額，並比較原始清冊、人工回報及全部根本修正成功時的剩餘發現。下載試算前請確認接收者有權查看成本與進度。

在儲存庫根目錄執行 `python3 scripts/compare_reports.py 前期.json 本期.json`，可在本機比較同一組織、同一授權範圍且代碼穩定的兩份完整分析報告。每期重新編號的去識別版不能配對。請參考[改善試算及跨期比較說明](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/blob/main/docs/guides/deployment.md#period-comparison)。

## 執行架構與資料流

先選擇執行方式。網站範例、直接對話與本機腳本各自獨立。只有本機 API 腳本支援正式模式。

```text
靜態網站（GitHub Pages）
  └─ 內建合成案例 → 瀏覽器守門與計分 → 本機檢視、下載
直接對話／技能
  └─ 核准合成資料 → 平臺收到資料 → 模型檢查範圍 → 人工複核
本機 Python API 腳本
  ├─ 核對授權、排除範圍、計分
  ├─ 正式模式另做去識別化、政策及一次性核准檢查
  ├─ 預設兩段 → 技術草稿 → 檢查草稿 → JSON
  │  GLM 可選 --local-report → 單次 JSON → 本機補入分數表
  └─ 核對結構、分數與來源 → 產生管理摘要 → 人工複核
```

網站不代送模型請求。聊天介面的範圍檢查發生在上傳後。使用腳本時，`--dry-run` 只在本機預覽。實際請求無法確認授權或計分時即停止。正式模式只保存核對合格的 JSON，合成示範另有 Markdown。主動驗證、修補與下次分析均由組織另行安排。

## 儲存庫結構

```
index.html, assets/, data/        靜態網站（無框架、無外部相依；assets/fonts/ 自載 Inter／JetBrains Mono，OFL）
docs/research/                    研究文件 00–07（方法、定義、關聯、流程、輸入、輸出、案例、平臺）
docs/guides/                      六平臺教學、資料保護、部署與維護
docs/evidence/                    研究及平臺查證、驗收紀錄與範本
skills/shared/                    任務規格、提示詞、JSON Schema、本機流程、授權、計分與帳本
skills/{chatgpt,claude,grok,glm,deepseek,gemini}/   各平臺 skill 或等效檔案（SKILL.md、提示詞、API 腳本）
examples/                         synthetic-org/ 合成資料（9 檔）；expected-output.md 預期輸出；demo-snapshot.txt 示範引擎黃金快照
scripts/                          build-data.mjs（產生 data/ 與 downloads/）、verify.mjs（驗證）、run-demo.mjs（示範引擎；--json 輸出 output-schema 格式、--no-scope 模擬缺授權）、check-acceptance.mjs（驗收真實模型輸出）
downloads/                        建置產生的 ZIP 下載包
.github/workflows/                pages.yml（部署）、ci.yml（分支推送與 PR 驗證）、dependency-audit.yml（相依套件稽核）、site-monitor.yml（正式站監測）、link-check.yml（來源連結檢查）、model-acceptance.yml（真實模型驗收，手動）、quarterly-review.yml（季度查證提醒）
```

## 快速使用 Skills

| 平臺 | 最快路徑 |
|---|---|
| Claude | `python3 skills/claude/api-workflow.py --dry-run`，或把 `skills/claude/preemptive-exposure-analysis/` 放進 `.claude/skills/`，在 Claude Code 輸入 `/preemptive-exposure-analysis examples/synthetic-org` |
| ChatGPT | Project 貼入 `skills/chatgpt/project-instructions.md`（建議；Custom GPT 僅供延期工作區，個人帳號已不能新建，`custom-gpt-instructions.md` 只給已經建好的 GPT）；或 Codex 使用 `skills/chatgpt/preemptive-exposure-analysis/` |
| Grok | `skills/grok/system-prompt.md` 貼入對話，或 `python3 skills/grok/api-workflow.py --dry-run` |
| GLM | Claude Code + GLM 後端使用 `skills/glm/preemptive-exposure-analysis/`；或 `python3 skills/glm/api-workflow.py --dry-run` |
| DeepSeek | `python3 skills/deepseek/api-workflow.py --dry-run`（版本無關）；或 `skills/deepseek/preemptive-exposure-analysis/` |
| Gemini | 把 `skills/gemini/preemptive-exposure-analysis/` 放進工作區的 `.agents/skills/`（Antigravity、Gemini CLI）；或 `python3 skills/gemini/api-workflow.py --dry-run` |

[資料保護與安全使用](https://chinchiang.github.io/GartnerPreemptiveCybersecurity_Claude/#/data-protection)提供九個 ZIP 的 SHA-256 核對方式。離線預覽不開啟帳本、不清除報告，也不消耗核准及預算。

八個技能 ZIP 均附 `docs/guides/data-protection.md`。聊天介面、知識庫及遠端代理僅限核准合成資料。請勿貼上或上傳企業資料、憑證或未分類檔案。正式評分前請檢查必填欄位，JSON 旗標使用布林值 true 或 false，不加引號。CSV 布林欄位可忽略大小寫與前後空白。

**外傳前請先閱讀[資料保護指引](docs/guides/data-protection.md)。** 示範連線限核准合成檔。企業資料請用 `--production --dry-run` 預覽，外傳另須獨立政策與本批確認碼。限制外傳的資料請留在本機。

**六個平臺各有一支 Python API 腳本。** Claude 與 Gemini 另附原生技能和本機驗證器。原生技能限核准合成資料。

所有 API 腳本都支援 `--dry-run`（不需 API 金鑰）。金鑰一律以環境變數提供，儲存庫不含任何金鑰或真實資料。

## 驗證

日常 CI 使用離線 SDK 測試及合成資料。付費模型須另行核准，完成三種變體與人工評分後才能記為通過。詳見[部署指南](docs/guides/deployment.md)及[驗收範本](docs/evidence/model-acceptance-template.md)。

```bash
npm run build
node scripts/scenarios.mjs  # 八種合成情境，核對授權、分數、路徑與改善建議
npm run verify:static   # 資料、來源 ID、schema、下載檔、機敏字串（驗收在 npm test）
npm run verify          # 加上 Playwright 瀏覽器檢查（導覽、搜尋、篩選、複製、下載、案例互動、行動裝置）；需先 npm ci
python3 skills/claude/preemptive-exposure-analysis/scripts/validate_inputs.py examples/synthetic-org
python3 skills/claude/api-workflow.py --dry-run
```

上面兩個指令驗的是專案本身（免金鑰、可重現）。**真實模型輸出**的驗收另用 `scripts/check-acceptance.mjs` 與 `.github/workflows/model-acceptance.yml`（手動觸發），人工判讀的部分記錄在 `docs/evidence/model-acceptance-template.md`；細節見 `docs/guides/deployment.md` 第 4.3 節。

執行 `node tests/browser-capacity.mjs` 可在 Playwright Chromium 離線量測大型合成案例，涵蓋取消、重試、明細分頁及完整下載。詳見[效能與操作驗收紀錄](tests/static-analysis-validation.md)。網頁仍只使用內建合成案例。

實際檢查結果記錄於 `verify-report.md`。`data/` 與 `downloads/` 為建置產物但有進版控，CI 會檢查它們與來源一致；修改 `docs/` 或 `skills/` 後請務必重新 `npm run build` 再提交。

## 安全邊界

正式連線須補齊供應商保存審查與各檔觀測日，舊政策請先依[資料保護指引](docs/guides/data-protection.md)移轉。六個平臺的 SDK 以 Python 3.12 鎖定版本及 SHA-256 安裝。正式發布時另產生 Python 相依套件的 CycloneDX 軟體物料清單，與下載清單一併納入 Ed25519 簽章，驗證需從獨立管道取得發布指紋。

正式分析須設定版本化費率、持久化帳本及一次性外傳核准。Python 腳本使用本機 SQLite，網站不提供模型 API 或帳號服務。請先閱讀[用量與核准說明](docs/guides/data-protection.md#正式用量政策與核准)。

示範預設使用合成資料。正式模式請先用 `--production --dry-run` 檢查授權人、文件編號、期限與清冊。排除清單錯誤會中止，API 腳本另核對完整報告及原始拓樸。詳見[部署指南](docs/guides/deployment.md#分析結果驗證與資料邊界)。啟用正式模式不代表已核准資料外傳。

本專案的工作流程以**授權範圍內的防禦分析**為目的。語言模型只做資料整合、規則化推理、假設生成與文件撰寫；不執行掃描或測試、不驗證實際曝險、不保證防止攻擊。對外掃描、主動安全驗證與正式環境變更在流程中設有明確的授權旗標與人工審查步驟。

## 授權與商標

- 本專案內容（文件、程式碼、合成資料）採 MIT License（見 `LICENSE`）。
- Gartner 為 Gartner, Inc. 之商標。本專案與 Gartner 無關；引用僅限公開資料與短句，並標示來源；唯一讀過全文的 Impact Radar 也以中文轉述為主，逐字引用只有少數短句。依 Gartner 使用政策，不在儲存庫內收錄任何 Gartner 文件全文。
