---
title: GLM 平臺說明
role: readme
---

# GLM（Zhipu AI / Z.ai）平臺說明：先制型曝險分析（PEA）

任務定義、證據要求、評分規則與人工核准邊界一律以 `../shared/task-spec.md` 與 `../shared/core-prompt.md` 為準；本目錄只處理「怎麼把核心指令放進 GLM 的各種承載方式」。

> **資料保護**　聊天介面、知識庫及遠端代理僅限核准合成資料。請勿貼上或上傳企業資料、憑證或未分類檔案。企業資料請先在受控本機使用 `--production --dry-run`，外傳須經獨立核准，僅由正式 API 腳本傳送去識別化後的必要欄位。

## 長篇報告與用量診斷

以核准合成資料測試單次生成模式，先執行 `python3 skills/glm/api-workflow.py --local-report --timing --dry-run`。確認預覽及端點後，移除 `--dry-run` 才會呼叫模型。

- `--local-report` 只請求一次 JSON。模型省略曝險清單與門檻，本機以授權範圍內的計分結果組裝，驗證後產生合成示範的 Markdown。若模型自行提供清單或門檻，仍須完整核對。正式模式只保存合格 JSON，需以相同選項重新預覽及核准。跨平臺兩段式品質評比仍用預設模式。
- `--timing` 顯示每次呼叫的耗時、輸出上限與端點提供的用量。推理欄位缺漏時顯示未知。輸出上限可能包含推理用量。若推理已耗盡上限，請核對部署端的推理預算與佇列。截斷或逾時均不採用部分回覆。
- 預設流程維持兩次請求。兩種模式都在每段模型呼叫前確認授權，無法計分時不送出。正式及付費驗收模式停用自動重試。一般合成示範的 SDK 內部重試不會重新檢查授權。

## 1. 模型 vs. 承載應用（查證日期 2026-09-09）

| 層 | 名稱 | 說明 | 查證狀態 |
|---|---|---|---|
| 模型 | GLM-5、5.1、5.2、5.3（744B-A40B）、GLM-5.3-Flash（320B-A18B） | 官方 `zai-org/GLM-5` README；GLM-5.2 具 1M context | **已查證**（GitHub） |
| 模型 | GLM-4.6／4.7 | Z.ai 價格頁的文字模型列有 GLM-4.7、GLM-4.6；Latest Models 是 GLM-5.3、GLM-5.3-Flash、GLM-5.3-FlashX（docs.z.ai/guides/overview/pricing，2026-11-11） | 已查證 |
| 應用 | **Z.ai API Platform**（docs.z.ai）／**BigModel**（open.bigmodel.cn） | OpenAI 相容端點 `https://api.z.ai/api/paas/v4/`、Function Call（docs.z.ai GLM-5 頁，2026-11-11）；BigModel 的文件沒寫 base URL | Z.ai **已查證**；BigModel 的 base URL 待驗證 |
| 應用 | **GLM Coding Plan + Claude Code** | Z.ai 官方維護 Claude Code 外掛市集 `zai-org/zai-coding-plugins`；Anthropic 相容端點 `https://api.z.ai/api/anthropic`（docs.z.ai/devpack/tool/claude，2026-11-11） | 外掛市集與端點**已查證** |
| 應用 | chat.z.ai／智譜清言（chatglm.cn） | 智能體、知識庫、檔案上傳 | **待驗證**（要登入） |
| 應用 | ZCode | 第三方報導的桌面 agentic IDE | 待驗證 |
| 技能格式 | SKILL.md（Agent Skills 開放標準） | Z.ai 在 `zai-org/GLM-5` 內發布 `skills/glm-master-skill/SKILL.md`，使用 `name`、`description`、`metadata` 欄位 → Z.ai 是 skill **發布者**，但未查證其聊天應用能**載入** SKILL.md | 已查證（發布者角色） |

## 2. 本專案採用的等效方案

| 情境 | 檔案 | 做法 |
|---|---|---|
| 在 Claude Code（或 OpenCode／OpenClaw）內以 GLM 為後端 | `preemptive-exposure-analysis/SKILL.md` + `claude-code-settings.example.json` | 與 Claude 版相同的標準 skill；透過 `ANTHROPIC_BASE_URL` 指向 Z.ai 的 Anthropic 相容端點（已查證） |
| 以 API 自動化 | `api-workflow.py` + `requirements.txt` | OpenAI 相容端點（預設）或 `--anthropic-compatible`。預設兩段，可選 `--local-report` 單次生成 |
| 在 chat.z.ai／智譜清言 對話中使用 | `system-prompt.md` | 貼入智能體指令（若存在，待驗證）或新對話第一則訊息 |

## 3. 能力限制與治理考量

- GLM 聊天應用是否支援自訂指令、知識庫檔案上限皆待驗證（要登入）；API 的 function calling 已在 2026-11-11 依 docs.z.ai 查證。
- Z.ai 與 BigModel 的 API 由中國大陸公司營運，須先審查資料出境、供應商契約及保存期限。正式模式不傳送清冊原文。
- 語言模型不能驗證實際曝險、不執行掃描、不保證防止攻擊。

## 4. 目錄內容

```
skills/glm/
├── README.md                          本檔
├── system-prompt.md                   可直接複製的系統提示詞
├── preemptive-exposure-analysis/SKILL.md         Agent Skills 標準 skill（GLM 後端標記）
├── claude-code-settings.example.json  Claude Code 使用 GLM 後端的環境變數範例（勿填入真實 token）
├── api-workflow.py                    OpenAI 相容／Anthropic 相容端點腳本（含 --dry-run）
└── requirements.txt                   openai、anthropic
```

安裝與使用教學見 `docs/guides/glm.md`。
