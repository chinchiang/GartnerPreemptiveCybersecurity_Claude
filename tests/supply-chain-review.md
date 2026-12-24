# 第六階段供應鏈複查

第五階段已於 [PR #368](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/pull/368) 合併後結案。提交 `33b7f78bd20c26a3157551573ed7477ca3b90017` 的 [正式站回讀](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50245533373/job/154968323694) 通過。該版使用 Ed25519，未執行選用的 GitHub 簽證。

## P5-01、P5-02 相依更新

| 原始 PR | 查核結果 | 本批次整合 |
|---|---|---|
| #334 | 26 項檢查通過 | 五個既有工作流程改用固定提交的 setup-node 7.2.0 |
| #341 | 建置產物未同步 | 五平臺 OpenAI 3.65.0 升至 3.72.0 |
| #342 | 建置產物未同步 | Gemini 的 google-genai 3.7.0 升至 3.11.1 |
| #343 | 建置產物未同步 | GLM 的 anthropic 2.17.0 升至 2.22.0，與 Claude 一致 |

三個 SDK 更新的遠端驗證均指出建置產物與來源不一致。合併套用差異後，以 `node --test scripts/build-outputs.test.mjs` 重現。執行 `node scripts/build-data.mjs` 同步鎖定檔、技能包、合併包與下載摘要。原始 PR 未另行合併或關閉。

每個平臺使用獨立 Python 3.12 環境，以 `pip install --require-hashes --only-binary=:all:` 安裝對應鎖定檔。六組均通過 `pip check`、`tests/python/real_sdk_smoke.py` 及 `tests/python/acceptance_matrix.py` 的基準、無情資與提示注入情境。僅使用模擬傳輸，真實付費驗收與 P2-01 仍獨立列管。

## P5-03、P5-04 弱點管理

本次查核時 GitHub 明確回報弱點警示關閉。整合帳號對警示及安全更新的寫入均收到 HTTP 403，安全更新狀態無法讀取。既有每月版本更新無法作為兩項功能已啟用的證據。2026-12-24 管理員依[部署指南](../docs/guides/deployment.md)啟用兩項功能（#415）。回讀 `vulnerability-alerts` 為 HTTP 204，`automated-security-fixes` 為 `{"enabled":true,"paused":false}`。

本機 npm 稽核涵蓋開發套件，查無已知弱點。PyPI 查核涵蓋六份鎖定檔，去重後共 50 個套件版本、1,697 筆 SHA-256，未發現有效通報或不符項目。網路查核只使用套件資訊，離線單元測試另以合成回應驗證失敗條件。

## P5-05 發布證據

儲存庫變數寫入遭拒，改由工作流程強制簽證兩份檔案。建置摘要、簽署的來源證明與回讀檔案必須一致。發布時需保留兩項 GitHub 簽證、部署及 verify-live 成功紀錄，再以同一提交驗證下載的兩份檔案。離線測試不涵蓋 GitHub 核發簽證的權限。

## 第一批次發布結果

[PR #369](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/pull/369) 的兩輪 CI 與相依稽核共 27 項通過。合併提交 `9fba510b30fd2a97e270145953c38c45c0a7eaf0` 的[正式部署](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50248549492) 取得兩份簽證，verify-live 第二次回讀通過 40 個檔案與 9 個 ZIP。依兩份回讀摘要從 GitHub 查核簽章、來源提交、工作流程與執行編號。工作區無法直接連線正式站，未能從工作區完成 GitHub CLI 的信任鏈查驗。四個原始 PR 均已關閉。

## P5-06 至 P5-09

- P5-06 將兩份檔案的 GitHub CLI 查驗移至正式站回讀工作。離線測試攔截命令，逐一模擬任一簽證失敗。
- P5-07 成功後保存公開證據與機器可讀紀錄。執行器會從同一次執行下載產物，核對三份檔案與原件逐位元組一致。請確認上傳、回讀步驟及保留期限。
- P5-08 重建後若有差異，要求修正並提供唯讀差異檔，不自動提交。
- P5-09 以第五階段結案提交演練相依回復。五份來源鎖定檔不同，舊版與目前版各 17 個檔案一致。正式回復須另行審查與發布。

## 第二批次發布結果

[PR #370](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/pull/370) 合併提交 `c95ee02bd31aacbb095c85b3afe1e9b453e47637`。[正式部署](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50254992354) 雙簽證查驗成功，第一次回讀通過 40 個檔案與 9 個 ZIP。三份證據在上傳後重新下載逐一比對，保留至 2027-01-17。

## 第三批次 P5-10 至 P5-14

| 項目 | 本機複查與驗收 | 待確認事項 |
|---|---|---|
| P5-10 | 有效規則要求 10 項。browser 先核對五組工作結果。實際執行工作流程中的 jq 判斷，五組各測成功、失敗、取消、略過與結果缺漏，25 組符合預期。 | 已補齊。2026-12-24 回讀正式 ruleset，14 個必要檢查都綁定 GitHub Actions（`integration_id` 15368），包含 Claude、Firefox、WebKit 與稽核。同日管理員套用核准設定（#415），`check-policy.mjs` 回讀 `{"expected":14,"missing":[]}`。 |
| P5-11 | 六平臺需求與鎖定版本通過。要求 openai>=999.0、衝突範圍、排除現有版本、缺少額外功能及重複需求均會被拒絕。 | 升級套件或切換 Python 版本時重跑。 |
| P5-12 | 暫存儲存庫重建差異測試涵蓋未追蹤 ZIP、刪除、修改及重新命名，原始索引不變。 | 有差異的 PR 須確認可下載差異檔。 |
| P5-13 | [手動稽核](https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/actions/runs/50257067452) 使用當時 main 版本並通過。新版在本機核對 npm、50 個 Python 套件版本及 1,697 筆相異雜湊。 | 警示與安全更新已於 2026-12-24 啟用，分支規則已補齊（見 P5-03、P5-04 與 P5-10，#415）。排程實跑及通知送達待查。 |
| P5-14 | 139 個元件，包含六平臺、123 筆分平臺 Python 套件、2 個 npm 套件及 8 個外部動作。219 條相依關係。逐一比對 Python 版本與發行檔雜湊，通過 CycloneDX 1.6 驗證。 | 新版正式發布時再核對雙簽證及三份發布證據。 |

**重現格式驗證**　使用隔離的驗收環境，需有 jsonschema 4.18 以上及 referencing。將 [官方 schema 目錄](https://github.com/CycloneDX/specification/tree/52dc6af1178c975df9b4e880ed34fee682daa7de/schema) 中的 bom-1.6.schema.json、jsf-0.82.schema.json、spdx.schema.json 放到 scratch/schema。驗證器會先確認三份檔案的 SHA-256，不從網路解析參照。以下命令以目前提交碼標示本機測試產物，不會簽證或部署。

```bash
node --input-type=module -e "import {softwareBill} from './scripts/verify-publish.mjs'; process.stdout.write(softwareBill(process.argv[1]))" "$(git rev-parse HEAD)" > scratch/bill.json
python3 tests/check-cyclonedx.py scratch/bill.json scratch/schema
```

**本機回歸**　Node.js 22、24 各 764 項通過，Windows 專屬 7 項各略過。Python 3.11、3.12 各 254 項通過。靜態檢查 46 項、Chromium 121 項通過。4,000 筆發現的完整報告共 5,695,944 位元組，SHA-256 與第二批次相同。九種突變均被偵測，包括略過版本、額外功能、發行檔摘要、間接關係、未追蹤檔案、規則來源、嚴格模式與兩種 npm 異常。Windows 與 Firefox、WebKit 尚待遠端執行。未進行付費模型或 P2-01 查證。
