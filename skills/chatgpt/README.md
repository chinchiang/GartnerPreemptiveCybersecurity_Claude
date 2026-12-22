---
title: ChatGPT 平臺說明
role: readme
---

# ChatGPT（OpenAI）平臺說明：先制型曝險分析（PEA）

本目錄提供在 OpenAI 三種承載層上執行「先制型曝險分析」的檔案。任務定義、證據要求、評分規則與人工核准邊界一律以 `../shared/task-spec.md` 與 `../shared/core-prompt.md` 為準；本目錄的檔案只處理「怎麼把核心指令放進 ChatGPT／Codex／API」。

> **資料保護**　聊天介面、知識庫及遠端代理僅限核准合成資料。請勿貼上或上傳企業資料、憑證或未分類檔案。企業資料請先在受控本機使用 `--production --dry-run`，外傳須經獨立核准，僅由正式 API 腳本傳送去識別化後的必要欄位。

## 1. 先分清楚：模型 vs. 承載應用

| 層 | 名稱 | 說明 | 查證狀態（依 `docs/evidence/ai-platform-skills-evidence.md`，2026-09-09；模型依 `docs/evidence/openai-gpt-6-models-evidence.md`，2026-10-21） |
|---|---|---|---|
| 模型 | GPT-6 家族 | 官方模型頁建議不確定時從 `gpt-6-astra` 開始（腳本預設）；兼顧能力與成本選 `gpt-6.1-sol`，成本敏感選 `gpt-6-luna`；旗艦另有 `gpt-6.1-terra` | VERIFIED（developers.openai.com/api/docs/models，2026-11-11）；ChatGPT 選單內的模型顯示名稱 UNVERIFIED |
| 應用 | **ChatGPT app** | Custom Instructions、Projects、延期工作區的既有 Custom GPT | 詳見第 2 節及查證表 |
| 應用 | **Codex**（CLI／IDE／桌面／雲端） | 支援 Agent Skills 開放標準；從 repo 內各層的 `.agents/skills`、`$HOME/.agents/skills`（使用者層）與 `/etc/codex/skills`（admin 層）讀取 `SKILL.md`；`/skills` 或打 `$` 叫用 | Agent Skills 標準與 `openai/skills`、`openai/plugins` repo：VERIFIED；路徑細節：VERIFIED（2026-11-11，learn.chatgpt.com/docs/build-skills） |
| 應用 | **OpenAI API（Responses API）** | `client.responses.create(model=..., input=...)`，官方 SDK 建議優先於 Chat Completions | VERIFIED（SDK README） |

沒有證據顯示 ChatGPT 聊天應用（非 Codex）能直接讀取 `SKILL.md`；因此聊天應用一律以「貼入指令 + 上傳 Knowledge 檔案」的方式承載本任務。

## 2. 哪個情境用哪個檔案

> Custom GPT 一般帳號已於 2026-12-11 退場。FedRAMP 與獲准延期的 Enterprise 工作區可用至 2027-02-28，仍以工作區通知與編輯權限為準。已遷移的 GPT 僅能讀取。新設定請使用 Projects。見 [OpenAI 說明](https://help.openai.com/en/articles/8554397-creating-and-editing-gpts)。

| 你的情境 | 使用檔案 | 做法摘要 |
|---|---|---|
| 在 ChatGPT 裡反覆做分析，且要附上組織的檔案（**建議**） | `project-instructions.md` | 建立 Project，貼入較短指令，把輸入檔加入專案 |
| 延期工作區仍可編輯的既有 GPT | `custom-gpt-instructions.md` | 僅使用合成資料，停用 Actions |
| 在終端機／IDE 內以 Codex 針對資料夾內的 CSV/JSON 產生報告 | `preemptive-exposure-analysis/SKILL.md` | 複製到 `.agents/skills/preemptive-exposure-analysis/`，以 `$preemptive-exposure-analysis` 叫用 |
| 要自動化、可重現、可納入排程或 CI | `api-workflow.py` + `requirements.txt` | 設定 `OPENAI_API_KEY`，執行腳本；`--dry-run` 可離線檢查提示詞 |

## 3. 能力限制（三個承載層共通）

- 語言模型只做資料整合、規則化推理、假設生成與文件撰寫；**不能驗證實際曝險、不能執行掃描、不能保證防止攻擊**（task-spec 第 1 節）。
- Custom GPT 的 Actions 預設**不啟用**；本任務不需要瀏覽網頁，也不需要對外連線。啟用任何 Action 都等於把資料送往第三方端點，需另行核准。
- Codex skill 只在本機讀寫檔案並產出報告；不呼叫掃描器、不執行任何主動測試指令，即使使用者要求也只「提案」。
- 示範連線只接受核准合成檔。正式連線依資料保護指引辦理，保存期限另須核對供應商契約。

## 4. 查證狀態總覽

| 項目 | 狀態 | 依據 |
|---|---|---|
| Responses API 呼叫方式 | VERIFIED | https://github.com/openai/openai-python |
| 模型 ID `gpt-6-astra`（預設）、`gpt-6.1-sol`（在意成本時） | VERIFIED | https://developers.openai.com/api/docs/models |
| Codex 支援 Agent Skills；`openai/skills` 已標示 deprecated 並改指向 `openai/plugins` | VERIFIED | https://github.com/openai/skills 、https://github.com/openai/plugins |
| Codex 讀取 `.agents/skills` 與 `$HOME/.agents/skills`（另有 `/etc/codex/skills`；頁面沒有 `~/.codex/skills`） | VERIFIED（2026-11-11） | https://learn.chatgpt.com/docs/build-skills（原網址 developers.openai.com/codex/skills 轉到此頁） |
| Custom GPT 每個最多 20 檔，每檔最多 512 MB，文字與文件另限 200 萬 tokens，試算表不適用詞元限制 | VERIFIED | https://help.openai.com/en/articles/8555545-file-uploads-faq |
| [Projects](https://help.openai.com/en/articles/10169521-projects-in-chatgpt) 每專案 Free 5 檔、Go 與 Plus 25 檔、Edu、Pro、Business 與 Enterprise 40 檔，每次至多 10 檔。[Custom Instructions](https://help.openai.com/en/articles/8096356-chatgpt-custom-instructions) 的上限為 Free、Go 1,500 字元，Plus、Pro、Enterprise、Business 與 Education 5,000 字元。 | VERIFIED | 專案指令字數仍待驗證 |
| ChatGPT 選單內的模型名稱 | UNVERIFIED | 僅第三方來源；請以 platform.openai.com 與 ChatGPT 介面為準 |

介面名稱（按鈕、欄位標籤）以官方介面為準；本目錄若寫到 UI 名稱而未查證，會標示「待驗證」。

## 5. 目錄內容

```
skills/chatgpt/
├── README.md                     本檔
├── custom-gpt-instructions.md    延期工作區的既有 GPT 參考資料
├── project-instructions.md       ChatGPT Projects 的短版指令與附檔方式（建議做法）
├── preemptive-exposure-analysis/
│   └── SKILL.md                  Agent Skills 標準格式的 Codex skill
├── api-workflow.py               ChatGPT 的模型 adapter：Responses API 兩段式呼叫（含 --dry-run）；流程由 ../shared/analysis_workflow.py 負責
└── requirements.txt              含雜湊的 OpenAI SDK 鎖定檔
```

安裝與使用教學見 `docs/guides/chatgpt.md`。
