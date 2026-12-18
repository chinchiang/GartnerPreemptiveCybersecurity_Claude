---
title: 資料保護與安全使用
order: 80
platform: ""
---

## 分享案例報告前

網站只分析內建合成案例，匯出檢查與代碼對照都在瀏覽器內完成。請依接收者需要選擇最少資料。

| 用途 | 操作與限制 |
|---|---|
| 管理層簡報 | 「複製管理摘要」只複製統計和固定提醒，省略名稱、對象及原始文字。即使關閉摘要遮罩也一樣。 |
| 技術複核 | 「下載去識別技術版 JSON」保留本次代碼、發現分數、優先級與路徑假設。代碼只限單份報告使用，沒有附對照表。關係、筆數和分數仍可能使人辨識來源。 |
| 授權人員查核 | 完整 JSON、完整 Markdown 與改善試算可能包含組織、資產、負責人與弱點明細。每次下載或複製都須確認，取消不會輸出。 |

去識別技術版採用獨立的 `deidentified-v1` 格式，不適用完整報告的輸出規格。每筆發現的資產代碼與路徑節點共用同一份對照，弱點代碼相同表示同一個原始弱點編號，缺少編號則留空。路徑從外部入口推論，未驗證可達性。

匯出前依實際文字檢查常見憑證、聯絡資訊、身分證號、網路與雲端識別資訊及客戶或廠商代碼。疑似憑證會阻擋，其餘命中只提示類別。規則可能誤判，也可能漏掉變形字串、自訂代碼或組合線索。警告視窗無法驗證使用者身分，仍須人工核對用途與授權。

網站會在本機檢查常見的 UTF-8 百分比編碼、HTML 數字字元參照、Unicode 跳脫字元及 Base64 字串，並辨識部分工作階段識別碼與資料庫連線字串。檢查只用於判斷是否警告或阻擋，不會改寫原文，也無法涵蓋任意多層編碼。請勿將真實憑證放入示範資料。

重設、切換頁面或離開網站會釋放暫存下載連結。剪貼簿備援文字框用完即移除。網站不保存報告或金鑰，僅保留既有的佈景偏好。作業系統的下載資料夾、剪貼簿歷程與同步複本須另外管理，重設無法清除這些內容。

六平臺腳本正式模式會重新組裝必要資料，拒絕重複資產代碼及不合格的授權旗標、日期、分數和分級。只保留 P1、P2、P3 數值門檻。網站分享操作不會傳送模型請求，也不會取代腳本的外傳核准程序。

## 下載後先核對檔案

在 Skills 專區下載 ZIP 及 SHA256SUMS.txt，將兩者存放在同一個目錄。選擇對應的檔名，比對完整 64 碼 SHA-256，檔案大小及版本可查 manifest.json。版本取自九個下載包資訊的 SHA-256，頁面顯示前 12 碼。若不一致，請勿解壓或執行，重新下載同一版本並核對來源。

- Windows PowerShell 使用 `Get-FileHash .\skills-chatgpt.zip -Algorithm SHA256`。
- Linux 使用 `sha256sum skills-chatgpt.zip`，下載全部九個 ZIP 時可用 `sha256sum -c SHA256SUMS.txt`。
- macOS 使用 `shasum -a 256 skills-chatgpt.zip`。

摘要可檢查損壞或版本差異。同站清單無法獨立證明發布者身分。請從專案的正式網站下載。


### 確認簽章與建置來源

在正式站的「Skills 專區」展開核對區，將 ZIP、`manifest.json`、`provenance.json` 與 `sbom.cdx.json` 放在同一資料夾。從對應的 GitHub Actions Pages 建置摘要取得該次 **公鑰指紋**（64 碼 SHA-256），另核對提交、執行編號及重試次數。無儲存庫權限時請由維護者透過已驗證的獨立管道提供指紋。請使用可信任的專案版本及 Node.js 22 以上版本執行：

```sh
node scripts/release-proof.mjs downloads/skills-chatgpt.zip "$FINGERPRINT" "$REPOSITORY" "$COMMIT" "$RUN_ID" "$ATTEMPT"
```

從可信任的工作流程紀錄取得 REPOSITORY（擁有者/儲存庫）、COMMIT（完整 40 碼）、RUN_ID 和 ATTEMPT。若只提供檔案與指紋，請手動核對輸出的來源欄位。下載驗證工具會拒絕缺少物料清單摘要的舊簽章。請從同一次正式發布重新取得整組檔案。新版本簽章涵蓋 CycloneDX 1.6 軟體物料清單（SBOM），列出六份 Python 鎖定檔的直接與間接相依套件、平臺及鎖定檔摘要。這份清單不涵蓋作業系統或開發工具，也無法證明套件沒有漏洞。舊版簽章未綁定 SBOM 時，只能核對該版下載清單。

驗證器會檢查 Ed25519 簽章、清單與檔案摘要。每次發布以記憶體內新金鑰簽署，私鑰不寫入網站。只有從可信任管道核對指紋才能判定來源。舊版有效簽章不代表最新版，請比對預期提交。此證明涵蓋下載包，不涵蓋整個網站或執行程式的電腦。

### 安裝鎖定的 Python 套件

使用全新 Python 3.12 虛擬環境，確認已啟用，再以 `python -m pip install --require-hashes --only-binary=:all: -r skills/chatgpt/requirements.txt` 安裝。其餘五支 API 腳本請將 chatgpt 換成對應的平臺代號。版本與 SHA-256 包含間接相依套件。若作業系統缺少相容的二進位套件，請停止並改用已驗證的環境，不要關閉雜湊驗證。離線預覽不需要 SDK。

### 六平臺共用參數

在解壓根目錄執行 `python3 skills/claude/api-workflow.py --dry-run`，將 claude 換成 chatgpt、gemini、grok、glm 或 deepseek 即可切換。請為每個平臺建立獨立虛擬環境。六支腳本共用 `--input-dir`、`--output-dir`、`--model`、`--max-tokens`、`--exclude`、`--dry-run`、`--production`、`--transfer-policy` 及 `--confirm-transfer`。模型名稱與輸出上限依供應商規格設定，正式上限不得超過用量政策。更換模型、平臺、參數或輸入後須重新預覽及核准。結束碼 0 表示成功，1 表示檢查或呼叫失敗，2 表示命令列語法錯誤，4 表示報告驗證未通過。

## 先決定資料可否離開組織

| 分級 | 可用方式 | 送往模型的內容 |
| --- | --- | --- |
| 示範 | 六支 API 腳本預設模式 | 只允許已核准的合成資料，保留教學所需的文字 |
| 企業內部 | enterprise 政策、授權檢查、核准供應商及逐批確認 | 去識別化後的最少欄位 |
| 限制外傳、未分類或未核准 | restricted，限本機離線處理 | 不送出。不得上傳至聊天平臺或遠端代理 |

預設政策見 `skills/shared/data-policy.json`。示範腳本只接受已列入摘要清單的範例檔案內容，包含專案的提示詞注入測試版本。離線 `--dry-run` 在示範模式會印出原文，處理非合成資料務必加 `--production`。六個平臺的聊天介面無法強制執行本機檢查，僅用核准合成資料。上傳檔案時平臺就會收到內容。

## CSV 欄位與正式評分

資產清冊與弱點清單須有資料，且每列必填欄位都要有值。布林欄位接受 true、false，忽略大小寫及前後空白。請先將試算表中的 1、0、是、否轉成明確的布林值。未知或空白的對外曝露狀態不可當成未曝露。業務重要性須為 1 至 5 的整數，CVSS 為 0 至 10，EPSS 為 0 至 1。欄名不可重複。

正式模式與獨立驗證器遇到必要問題就停止，請依檔名及欄名修正後重新預覽。若缺少整類必要資料，只能在本機整理曝險面清單，不得據以完整評分。建議檔的欄位缺漏會警告。示範預覽保留原始診斷，勿輸入企業資料。

## 分類、保存與稽核

外傳政策可加 `"blocked_categories":["tw_id","phone","email","ip","host","cloud","partner"]`。列入的類別在原始輸入階段即拒絕，未知類別也拒絕。未列入時仍只投影必要欄位並以代碼保留關聯。憑證類（credential）一律阻擋，包含常見資料庫連線字串、工作階段識別碼、憑證與權杖。正式資料提示詞及模型回覆檢查全部類別，Python 第一段回覆也須通過才能送第二段。

腳本檢查臺灣身分證字號檢查碼、手機與市話、電子郵件、IPv4／IPv6、常見內網網域尾碼、雲端資源與客戶或廠商代號。檢查包括 Unicode NFKC、常見零寬字元、百分比編碼、數字字元參照、Unicode 跳脫與 Base64。偵測有誤判及漏判可能，尤其是多層編碼、自訂格式與非文字內容。請在本機先檢視實際投影結果。

保存政策 `RETENTION_POLICY` 預設為 `{"reports":30,"audit":180,"hold":false}`，天數須為 1 至 3650 的整數。法律保留期間設 `hold=true` 暫停受管報告與稽核事件清理。解除後恢復原期限，先確認保全需求。核准期限、速率與用量帳本另行計算。外部備份、供應商資料及匯出的紀錄須另設保存政策。

| 資料 | 處理方式 |
| --- | --- |
| 使用者輸入檔、版本控管的合成案例 | 由擁有者保管，不納入自動刪除。代碼對照只留在記憶體 |
| 本機腳本 | 預設輸出由使用者保管。要自動清理，請預建僅服務帳號可寫、與輸入分離的專用目錄，以絕對路徑設定 `MANAGED_REPORT_DIR`。正式輸出改用隨機檔名，取代 `--output-dir`，需要支援硬式連結。只刪除同一 `USAGE_DB` 登記且內容摘要相符的普通檔案，跳過符號連結與已修改檔案 |
| 本機清理時機 | 正式執行時依政策清理。所有 --dry-run 預覽都不開啟帳本、不寫入稽核紀錄、不清理檔案、不消耗核准或預算，也不呼叫模型。另可排程以相同環境執行 `python3 skills/shared/usage_ledger.py`。不要將外部檔案放入受管目錄。中斷後請核對孤立檔與備份 |

腳本以標準錯誤輸出 JSON 事件，設定帳本時另存 audit 表。集中至安全資訊與事件管理系統（SIEM）時只收集稽核欄位，勿整段收集腳本輸出、請求或供應商診斷。身分摘要仍可能被比對，應限制讀取。

## 供應商處理與保存政策

| 平臺 | 路徑 route | 可由本專案控制的行為 |
| --- | --- | --- |
| ChatGPT | native | 兩段 Responses 請求明確指定 store=false，關閉後續 API 取回，不保證供應商不保留安全紀錄 |
| Gemini | native | 以 previous_interaction_id 延續對話，必須核准供應商端狀態及正數保存天數 |
| Gemini、Grok | compat | 加上 --compat，第二段由腳本重送訊息，保存條件另行查證 |
| Grok、DeepSeek、GLM | native | 腳本重送訊息，保存依帳戶及契約查證 |
| GLM | anthropic | 加上 --anthropic-compatible，須另行核准相容路徑 |
| Claude | native | Messages API 將第一段報告附於第二次請求，須先查驗 Anthropic 契約、處理地區及保存條件 |
| Claude | 原生技能 | 本機驗證器僅使用 Python 標準函式庫。Anthropic Skills API、聊天及遠端技能限核准合成資料，不適用本機 API 腳本的核准流程 |

管理者須先查證合約、模型、地區、訓練用途及保存條件。程式只能核對填入的政策，無法替供應商指定資料中心、查驗合約或保證零資料保留。未查證不得核准。每份政策綁定一個供應商及路徑，禁止使用資料訓練，供應商實際保存天數不得超過組織上限。地區與契約代號限英數、底線、句點或連字號，以英數開頭。

## 在本機預覽與確認

正式連線前先依下方「正式用量政策與核准」設定費率、共用帳本及服務身分。由資料擁有者確認授權文件、期限、供應商契約、資料處理地區及保存期限。使用受控電腦，政策與輸入分開管理，避免將政策、原始資料、預覽、紀錄及報告提交至版本庫。以下以 ChatGPT API 為例，僅在核准後建立受控的 `scratch/transfer.json`。

```json
{
  "mode": "enterprise",
  "external_processing_allowed": true,
  "approved_providers": ["chatgpt"],
  "processing": {
    "provider": "chatgpt", "route": "native", "region": "TW", "contract": "DPA-EXAMPLE",
    "reviewed_on": "2026-09-01", "valid_until": "2026-09-30",
    "training": false, "max_retention_days": 30, "provider_retention_days": 30,
    "allow_conversation_state": false
  },
  "freshness": {
    "max_age_days": 30,
    "observed_on": {
      "scope.json": "2026-09-08", "assets.csv": "2026-09-08",
      "vulnerabilities.csv": "2026-09-08", "exposures.json": "2026-09-08",
      "identities.csv": "2026-09-08", "misconfigurations.csv": "2026-09-08",
      "controls.json": "2026-09-08", "threat-intel.json": "2026-09-08",
      "topology.json": "2026-09-08"
    }
  },
  "anonymization_required": true,
  "include_unlisted_assets": false,
  "require_transfer_confirmation": true
}
```

**舊政策移轉**　上例的地區、天數、契約及日期均為虛構示意。請在舊政策補齊 processing、freshness，再重新預覽及核准。observed_on 必須與本批實際載入的檔名完全一致，排除的檔案也要移除日期。填寫來源真正的觀測日期，勿以複製時間代替。分析日期與各觀測日依 UTC 計算，當天及上限日均可，未來日期或超過 max_age_days 就中止。保存與時效上限均為 0 至 3650 的整數。每次送出前再檢查期限。檔案數及異常數供人工檢視，不代表證據充分。未附政策時仍可本機預覽，不能核准外傳。

Python 平臺代號為 `claude`、`chatgpt`、`grok`、`glm`、`deepseek` 或 `gemini`。請只列入實際核准者。正式模式拒絕自訂端點。請使用原廠 SDK、可信任的網路與受控的執行環境。

```sh
python3 skills/chatgpt/api-workflow.py --production --input-dir scratch/input --output-dir scratch/report --transfer-policy scratch/transfer.json --dry-run
```

檢查兩段提示詞與代碼關聯，確認沒有機敏資訊且範圍正確。通過後以相同指令將 `--dry-run` 換成 `--confirm-transfer 雜湊值`，填入標準錯誤輸出中 SHA-256 等號後的 64 個字元。若僅需離線預覽，可省略政策，此時的摘要不能核准企業外傳。第二段會帶入第一段模型實際回覆，預覽時尚無該回覆。確認碼綁定輸入、模型、提示詞、政策與執行選項，異動須重新審閱。另需管理者建立一次性核准。使用相同資料再次分析也必須取得新核准。

## 正式用量政策與核准

六支 Python 腳本須由受信任的管理者設定 `USAGE_POLICY` JSON 環境變數。以下數值只供測試，請依合約和模型規格填寫。價格單位為每個 Token 的奈美元，1 美元等於 10 億奈美元。每百萬個 Token 收費 1 美元時，填入 1000。

```json
{
  "version": "2026-01",
  "organization": "org-01",
  "service_minute": 5,
  "org_minute": 20,
  "global_minute": 40,
  "service_day": 100,
  "concurrent": 2,
  "input_limit": 128000,
  "output_limit": 8000,
  "warn_percent": 80,
  "day_budget": 10000000000,
  "month_budget": 100000000000,
  "prices": [
    {"provider": "chatgpt", "model": "example-model", "input": 1000, "output": 3000}
  ]
}
```

- 每一組供應商與模型只能有一筆正整數費率。模型名稱須和實際呼叫一致，調價須更新版本、重新預覽及核准。上例使用 chatgpt。依所用平臺替換。啟用 `--max-tokens` 的腳本若預設值高於政策，請明確傳入 `--max-tokens 8000`。
- 先以序列化訊息的 UTF-8 位元組數加 256 估計輸入。此為保守估算，沒有使用原廠分詞器。每段依輸入上限與實際設定的輸出上限預留費用。上例每段最高預留 152,000,000 奈美元。Python 一批兩段。第二段會重新檢查含前一段報告的輸入大小。
- 以 60 秒滑動時間窗計算服務身分、組織與全域批次數。每日次數依服務身分計算，併發數及日、月預算由同一本機帳本控管。接近門檻時記錄警告。
- 控制以 UTC 預留時間歸帳。用量不明、逾時或核銷失敗時保留全額。可能另收工具、快取或其他費用的模型，請另外設定供應商端硬性預算。正式模式的保護不涵蓋未啟用正式模式的合成示範，示範應使用獨立的低額金鑰。

### 一次性核准

由管理者審閱預覽後，透過受控設定將以下 JSON 存入 `TRANSFER_APPROVAL`。請以當下 UTC Unix 毫秒填入時間，效期最長 15 分鐘。範本使用已失效時間及無效摘要，不可原樣使用。

```json
{
  "approval_id": "9bc388fb-1d8c-4194-a911-91c470b0bd26",
  "request_hash": "<本次預覽的 SHA-256>",
  "subject": "analysis-service",
  "approved_by": "reviewer",
  "provider": "chatgpt",
  "model": "example-model",
  "policy_version": "2026-01",
  "issued_at": 1700000000000,
  "expires_at": 1700000900000,
  "status": "approved"
}
```

每次產生新的隨機 UUID。核准者代號不得等於執行者。腳本使用單筆物件，另設定 `SERVICE_SUBJECT` 及 `USAGE_DB`。資料庫使用受限目錄下的本機絕對路徑，所有相關程序須共用同一檔案。Python 按批計算速率，不使用 IP。不得將帳本放在暫存目錄、版本庫或網路磁碟。不同主機的帳本無法共用額度。

撤銷時將紀錄改為 `revoked` 並更新所有執行環境，或移除核准。已經送出的請求無法追回。管理者不得還原舊設定、變更帳本位置或重複簽發同一編號。這些環境變數須由獨立的服務管理者保管，若操作者能自行修改設定，就不能保證職責分離。若要強制驗章，在 USAGE_POLICY 加入 `"require_signed_approval": true`。未啟用時仍須通過一次性核准，但未驗證核准者的數位簽章。

### 獨立簽核與稽核核對

- 由核准者保管 Ed25519 私鑰，執行環境僅存公開金鑰。預覽前以受控設定固定 `APPROVAL_PUBLIC_KEY`（DER 格式 SubjectPublicKeyInfo 的標準 Base64），它會綁入申請摘要。執行時需要 OpenSSL 3。
- 核准者以 `openssl pkeyutl -sign -rawin -inkey approver.pem -in approval.json -out approval.sig` 簽署單筆核准 JSON。使用 UTF-8 單行且檔尾無換行。將完全相同的文字設為 TRANSFER_APPROVAL，將 `openssl base64 -A -in approval.sig` 的結果設為 APPROVAL_SIGNATURE。撤銷紀錄須另簽。公鑰與簽章任一已設定時不得略過驗章。
- Linux 與 macOS 須使用服務帳號擁有的專用帳本目錄（0700）與檔案（0600）。拒絕連結及與輸入、受管輸出混用。Windows 請由管理者限制 NTFS 存取權。舊帳本請先備份、核對擁有者與權限，勿直接刪除重建。
- 新稽核紀錄串接前筆摘要。以 `python3 skills/shared/usage_ledger.py --audit-digest` 讀取目前整份稽核表的摘要，與同一時間點的備份分開保管。在未新增或清理紀錄的同一快照執行 `python3 skills/shared/usage_ledger.py --verify-audit SHA256`，以實際摘要取代 SHA256。這兩個命令唯讀。正常新增或清理後摘要也會改變。舊紀錄沒有前筆摘要，須依外部快照核對。稽核摘要不涵蓋用量表，不能代替獨立備份與權限控管。

交易失敗或預算不足不消耗核准。已取得執行權後即使網路失敗也須重新核准。Python 程序異常終止時保留 1 小時。Python 下次正式執行時清理，執行紀錄保留約 32 日。請保護資料庫及備份，切勿以刪除帳本重設配額。

## 資料保留與風險

- 正式模式保留分析日期、授權旗標、資產對外曝露狀態、代碼間的拓樸關聯與預先算出的分數及門檻。未納入清冊的對外資產只送總數。組織、姓名、主機、帳號、電子郵件、位址、自由文字、憑據及計分依據原文均不提供。已知憑證欄位與常見金鑰格式會中止處理，無法涵蓋所有格式。
- A、F、V、R 分別依本批篩選後的資產、發現、首次出現的弱點及文字限制順序編號，從 1 開始。Host-A1 對應 A1。程式不另存對照表。請以同批原始資料核對限制與責任人，不得從代碼推測身分。拓樸、日期與罕見分數組合仍可能讓人辨識組織。
- 輸入及資料提示詞各限制 512 KiB，結構深度最多 24 層。Python 在 SDK 回傳後檢查每段文字 1 MiB。外部內容及先前報告一律視為不可信資料，禁止據以呼叫工具或改變政策。提示詞無法保證模型完全遵循。
- 正式模式只儲存通過檢查的 JSON。Python 預設只更新 `<平臺>-output.json`，受管模式另見上方保存規則。請檢查結束碼，失敗時上次成功結果可能仍在。示範腳本仍可能保留草稿及原始回覆。
- 模型回覆一律視為不可信資料。檢查常見連結、HTML、控制字元及工具欄位，無法保證所有文字都安全。下游只以純文字呈現，報告須人工審查，禁止直接據以執行變更或測試。
