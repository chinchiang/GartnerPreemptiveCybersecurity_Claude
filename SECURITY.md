# 安全政策（Security policy）

## 通報漏洞

請用 GitHub 的私下漏洞通報（Private vulnerability reporting）：到 repo 的 **Security** 分頁，選 **Report a vulnerability**，或直接開啟：

<https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/security/advisories/new>

請不要用公開議題、PR 或討論區回報漏洞，也不要在任何公開的地方貼出漏洞細節或可重現的步驟。如果頁面顯示私下通報尚未開啟，可以先開一則公開議題，請維護者提供私下聯絡方式；議題裡只寫「有安全問題要通報」，不寫細節。

通報內容請盡量包含：

- 受影響的檔案、下載包或網站頁面，以及版本（提交編號或下載包的版本）。
- 重現步驟與實際看到的結果。
- 可能的影響，例如資料外流、繞過授權範圍守門、下載包遭竄改。

請只用合成資料重現問題，不要附上真實的組織資料、API 金鑰或憑證。

## 範圍

範圍內：

- 靜態網站（`index.html`、`assets/`、`data/`）。
- 六個平臺的 API 腳本（`skills/<平臺>/api-workflow.py`）與 `skills/shared/` 的母本，包括分析工作流程、授權範圍守門、資料保護與用量帳本。
- 建置與發布流程（`scripts/` 與 `.github/workflows/`）。
- 下載包的完整性：SHA-256 摘要、簽章與建置來源證明。

範圍外：

- 合成資料的內容本身（`examples/` 裡的組織、資產與弱點都是虛構的）。
- 各平臺服務本身的漏洞，請直接向該平臺回報。
- 只有在使用者自行修改本專案的程式碼之後才會成立的問題。

## 支援版本

只支援 `main` 分支的最新部署，也就是正式網站上目前提供的下載包。舊版下載包與舊提交不另外修補，修正會出現在下一次部署。

## 預期回應

目標是在 7 天內初次回覆，確認收到並說明是否屬於範圍內。這是目標，不是保證。確認屬實後，修正與公開說明的時程會在通報裡另外討論。

## 驗證下載包

下載包的 SHA-256 核對、簽章與建置來源的驗證方式，見資料保護指引的[下載後先核對檔案](docs/guides/data-protection.md#下載後先核對檔案)與[確認簽章與建置來源](docs/guides/data-protection.md#確認簽章與建置來源)。
