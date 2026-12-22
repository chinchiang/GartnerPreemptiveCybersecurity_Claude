---
title: Claude 平臺說明
role: readme
---

# Claude 平臺說明

> **資料保護**　聊天介面、知識庫及遠端代理僅限核准合成資料。請勿貼上或上傳企業資料、憑證或未分類檔案。正式資料須另走本機 API 腳本的核准流程。本機檢查通過不代表允許上傳。

## 模型 vs. 承載應用

| 層級 | 內容 | 查證狀態（2026-09-09） |
|---|---|---|
| 模型 | Claude Fable 5.2（`claude-fable-5-2`）、Claude Opus 5.5（`claude-opus-5-5`）、Claude Sonnet 5.5（`claude-sonnet-5-5`）、Claude Haiku 5.5（`claude-haiku-5-5`），都是 1M context；官方建議不確定時從 Opus 5.5 開始。Fable 5.1、Opus 5、Sonnet 5、Haiku 4.5 等列為舊版、仍可使用 | 已查證（platform.claude.com 模型總覽，2026-11-11） |
| 承載應用 | claude.ai（網頁／桌面／行動）、Claude Code（終端、IDE、桌面、瀏覽器）、Claude Developer Platform（Messages API + Skills API `/v1/skills`）、Claude Agent SDK | 已查證 |
| 原生技能機制 | **Agent Skills**（`SKILL.md` + 選用 `scripts/`、`references/`、`assets/`），遵循 agentskills.io 開放標準 | 已查證 |
| 技能可用位置 | claude.ai：Settings > Features 上傳 zip（Pro/Max/Team/Enterprise，需啟用 code execution，技能為個人所有）；API：`/v1/skills` 上傳，搭配 code execution 工具，工作區共用；Claude Code：`~/.claude/skills/`（個人）或 `.claude/skills/`（專案）；Agent SDK：`settingSources` 載入 | 已查證 |
| 跨介面限制 | 「Custom Skills do not sync across surfaces」；上傳到 claude.ai／API 時只有 `name`、`description`、`license`、`compatibility`、`metadata`、`allowed-tools` 六個欄位有效 | 已查證 |
| 專案（Projects） | claude.ai Projects 可設定專案指令與知識檔 | 部分查證（支援文章在沙箱內無法開啟） |

## 本目錄檔案

```
skills/claude/
├── README.md                          ← 本檔
├── api-workflow.py                    ← 本機 Messages API 腳本
├── requirements.txt                   ← 含雜湊的 SDK 鎖定檔
└── preemptive-exposure-analysis/      ← 可直接使用的 Agent Skill
    ├── SKILL.md                       ← 主指令（僅使用六個跨介面相容欄位）
    ├── references/
    │   ├── scoring-rules.md           ← 示範評分規則、路徑可行性、指標、缺漏替代
    │   ├── acceptance.md              ← 驗收清單
    │   ├── input-schema.json          ← 與 skills/shared 相同
    │   └── output-schema.json
    └── scripts/
        ├── validate_inputs.py         ← 輸入結構檢查（純標準函式庫；由 skills/shared/ 產生的複本，勿手改，見 docs/adr/0006）
        ├── scope_gate.py              ← 授權範圍守門（建置產生）
        └── analysis_workflow.py       ← validate_inputs.py 使用的分析工作流程核心（由 skills/shared/ 產生的複本，勿手改）
```

## 原生技能的三種使用方式

1. **Claude Code**：把 `preemptive-exposure-analysis/` 複製到 `.claude/skills/`（專案）或 `~/.claude/skills/`（個人），輸入 `/preemptive-exposure-analysis examples/synthetic-org`。
2. **claude.ai**：把 `preemptive-exposure-analysis/` 壓成 zip，在 Settings > Features 上傳；在對話中附上核准合成資料檔並要求進行先制型曝險分析。
3. **Anthropic Skills API**：這條路徑僅限核准合成資料。以 `POST /v1/skills` 上傳 zip，在 Messages API 的 `container.skills` 引用 `skill_id`，並啟用 code execution 工具。

詳細步驟、驗收與 FAQ 見網站「安裝與使用教學 → Claude」或 `docs/guides/claude.md`。

## 能力限制

- Skill 只是指令與參考檔；Claude 不會主動連到掃描器或情資平臺。此流程不接入企業即時資料。
- 不執行任何主動測試；驗證計畫只是提案。
- 同一個 skill 目錄可同時用於 Codex、Antigravity、Gemini CLI（都讀 `.agents/skills/`）與以 Claude Code 為宿主的 GLM／DeepSeek 後端，因為使用相同的開放標準。

## 本機 Python 腳本（Messages API）

批次分析請解壓完整下載包，在包含 `skills/` 的目錄執行。此路徑直接送出兩段訊息，不上傳技能、不啟用工具。第一段產生正體中文報告，通過檢查後才連同報告送出第二段，要求結構化 JSON。

```bash
python3 skills/claude/api-workflow.py --dry-run
```

離線預覽不需要金鑰或 SDK。若要連線，先在獨立的 Python 3.12 虛擬環境中安裝鎖定套件。

```bash
python3 -m pip install --require-hashes --only-binary=:all: -r skills/claude/requirements.txt
```

連線會產生費用。以受控方式設定環境變數 `ANTHROPIC_API_KEY`，依帳戶可用模型設定 `ANTHROPIC_MODEL`，命令列 `--model` 優先。預設模型為 `claude-sonnet-5-5`，請先核對帳戶權限。`--max-tokens` 預設每段 16000。移除 `--dry-run` 僅可直接送出核准合成資料。成功後檢查 `output/claude-report.md` 和 `output/claude-output.json`。

正式資料先依 `docs/guides/data-protection.md` 設定外傳、稽核及用量政策。供應商填 `claude`、路徑填 `native`。先以 `--production --dry-run --transfer-policy <政策檔> --input-dir <輸入目錄>` 預覽，核准後才可使用確認碼。固定連線到 https://api.anthropic.com，拒絕端點覆寫，不跟隨重新導向。每段逾時設定為 600 秒，自動重試次數為零。逾時後先查核費用，再重新申請核准。
