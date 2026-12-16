# 選用後端：安全的模型 API 代理（Cloudflare Worker 範例）

**預設不放行外傳。** 服務權杖模式以 `ACCESS_GRANTS` 辨識呼叫端，示範需設定 `SYNTHETIC_SHA256`。正式模式另須 `TRANSFER_POLICY`、`USAGE_POLICY` 及 `USAGE_LEDGER`。服務以 `TRANSFER_APPROVAL` 提供一次性核准，企業身分模式改由核准人員在線上簽核。見[資料保護指引](../docs/guides/data-protection.md)。

網站預設**不需要任何 API 金鑰**：案例互動展示使用確定性的示範規則在瀏覽器內執行。若你想在網站上加一個「用真實語言模型跑 skill」的按鈕，**不要**把金鑰放進前端。本目錄提供一個最小的代理範例，金鑰只存在伺服器端環境變數。

**這是範例，不可直接上線。** 部署前須核實以下條件。

- **使用者身分管理**。多人使用時請在內部閘道串接單一登入（SSO），採下方企業身分模式。禁止把權杖放入靜態網頁、瀏覽器儲存空間或網址。
- **前置速率限制**。單一執行個體每個 IP 每分鐘 5 次，適用未登入請求。正式模式另在共用帳本檢查 IP、服務、組織及全域速率。
  - IP 取自 `cf-connecting-ip`，只有部署在 Cloudflare 上才可信；部署在別的地方時這個標頭由用戶端自己帶，每次換一個值就能繞過限制。
  - 以完整的 IP 當 key，IPv6 的用戶端可以在同一個網段（例如 /64）裡換位址繞過限制。
  - 一分鐘內沒有再來的 IP 會清掉，但一分鐘內來了大量不同的 IP 時，紀錄數跟著請求量增加，單一實例的記憶體會被吃掉。

  部署者仍須保護入口，並考慮 IPv6 網段限制。
- **費用邊界**。正式模式依核准費率預留額度並核銷，非正式示範另用限額金鑰。請於模型供應商端設定獨立費用上限。
- **下游處理**。正式輸出限制 24 層，示範模式可保留深層合成資料。請以純文字呈現模型資料，不要直接插入 HTML、當成指令或交由工具執行。

## 企業身分與職責分離

僅用於 `PRODUCTION=true`。企業身分提供者透過 OpenID Connect（OIDC）完成登入及多因素驗證（MFA），由 OAuth 2.0 授權伺服器或受信任閘道簽發符合下列契約的存取權杖。代理只負責驗章與授權。請勿直接轉送登入用的 ID Token。若 Microsoft Entra ID、Google Workspace 或 Cloudflare Access 的原生權杖格式不同，須在閘道完成驗證與權杖交換。

以機密設定 `IDENTITY_POLICY` 取代 `ACCESS_GRANTS`。一旦設定，即使空白或錯誤也不回退。以下公鑰及代號是佔位值。

```json
{
  "issuer": "https://sso.example.org",
  "audience": "analysis-api",
  "keys": [{"kid":"key-1","kty":"RSA","e":"AQAB","n":"請換成公鑰模數的 Base64URL"}],
  "revoked": [],
  "members": [
    {"sub":"u01","role":"analyst","references":["DOC-1"]},
    {"sub":"u02","role":"approver","references":["DOC-1"]},
    {"sub":"u03","role":"viewer","references":["DOC-1"]},
    {"sub":"u04","role":"auditor","references":["DOC-1"]},
    {"sub":"u05","role":"admin","references":[]}
  ]
}
```

使用 Bearer JWT，標頭須為 `typ=at+jwt`、`alg=RS256`，以 `kid` 選取至少 2048 位元的釘選公鑰。驗證 `iss`、單一 `aud`、唯一穩定的 `sub`、`iat`、`exp`、選填 `nbf`（秒）、`jti`、含 `mfa` 的 `amr` 陣列及含 `analysis` 的空格分隔 `scope`。有效期最多 15 分鐘。撤銷時把 `jti` 加入 `revoked` 或移除成員，更新設定並確認生效。定期先加新公鑰、切換簽章，再於舊權杖全數失效後移除舊公鑰。緊急事件立即移除受影響公鑰，另行撤銷尚未執行的核准。每人僅配置一個身分，禁止共用或別名帳號。

所有操作均為 `POST /api/analyze`，沿用來源與大小限制。不接受用戶端指定角色。每個部署只服務單一組織，文件編號不可重複指派。

1. 分析人員（analyst）以 `{bundle, preview:true}` 送審，取得去識別化預覽、`sha256` 及 `approval_id`。送件後 15 分鐘失效。原始資料請透過受控管道提供給有權複核者。
2. 核准人員（approver）用相同資料預覽、核對摘要與費用，再送 `{action:"approve", bundle, approval_id, sha256}`。撤銷用 `revoke`。核准與撤銷均不可附帶 preview，也不呼叫模型。
3. 原送件人送 `{bundle, approval_id}` 執行一次，取得草稿與 `report_id`。核准人員以 `{action:"review", id:report_id, reference:"DOC-1"}` 讀取，完成人工檢查後將 action 改為 `publish` 發布。
4. 檢視者（viewer）、分析、核准與稽核人員可用相同編號及文件，以 `report` 讀取已發布報告。稽核人員（auditor）另可用 `{action:"audit", after:0}` 讀取部署全域事件，每次至多 100 筆，下一頁用末筆 seq。系統管理員（admin）僅能以 `{action:"settings"}` 查看保存設定，修改仍經部署流程。

## 設計原則

1. 供應商金鑰只保存在代理。內部服務另持自己的權杖，代理不會將呼叫端權杖送往模型。
2. 代理只允許固定的 system prompt（讀自 `skills/shared/core-prompt.md`），不讓前端覆蓋第 0 節。
3. 速率限制與來源限制（`ALLOWED_ORIGIN`）：每 IP（`cf-connecting-ip`）每分鐘 5 次，超過回 429；請求沒有 `cf-connecting-ip`（或是空字串）時回 400，不呼叫上游：部署在 Cloudflare 上時每個請求都會帶它，沒有就無法依 IP 限制。速率限制在讀請求內容之前計數，回 413 或 400 的請求也算一次。紀錄只在單一實例的記憶體裡，一分鐘內沒有再來的 IP 會清掉，記錄數不會隨見過的 IP 總數一直增加（`rate-limit.js`，#158）；請求體大小上限 512 KB，以實際讀到的位元組計算（不只看 `content-length`），超過就停止讀取並回 413；送往模型的 JSON 一律完整，不截斷。
4. 授權範圍守門：`bundle.scope` 缺少或必填欄位不合格就回 400 並列出缺少的欄位，不送往模型供應商；規則只來自 `skills/shared/input-schema.json` 的 scope 定義，由與網站示範引擎共用的 `assets/scope-gate.js` 判定（見 `docs/adr/0004-scope-gate-reads-the-schema-in-two-interpreters.md`）。`authorized_scope` 有 `excluded_assets` 而且不符合 schema 的定義（例如寫成字串）時也回 400，訊息寫明它的規則：格式不符時排除不會生效，照常送出會把要排除的資產送往模型（見 `docs/adr/0007-excluded-assets-take-precedence.md`）。送往模型的資料只保留輸入 schema 頂層定義的類別，不認得的鍵一律丟掉。
5. 在授權範圍內計算分數，正式模式無法可靠計分即停止。代理擷取報告最後一個 JSON 區塊，核對結構、內容一致性、分數及原始關聯（ADR 0012、0013）。額外檢查主動內容、控制字元與工具欄位。正式模式拒絕非預期結束原因、工具要求或多個候選回覆。
6. 正式分析成功回傳 `{ "output": … }`，企業身分模式另附 `report_id`。示範保留供應商文字回應格式，移除其他中繼資料。驗證失敗回 502 與固定錯誤代號，不附模型原文或診斷明細。回應禁止快取，正式送出紀錄包含服務代號、供應商與核准摘要。
7. 每次呼叫都帶輸出上限（`MAX_OUTPUT_TOKENS`，預設 8000）：`openai`、`xai` 用 `max_completion_tokens`，`anthropic`、`glm`、`deepseek`、`gemini` 與 `BASE_URL` 指定的其他端點用 `max_tokens`（`gemini` 的 OpenAI 相容端點官方未說明參數名稱，待驗證）。OpenAI 的 `max_completion_tokens` 包含推理 token，推理模型可能在產生可見輸出前就用完上限，需要時調高。
8. 設定不完整或不合格時拒絕，不放行：`ALLOWED_ORIGIN`、`MODEL`、`PROVIDER_API_KEY` 任一沒設定（或是空字串）、`PROVIDER` 不是已知的供應商又沒有 `BASE_URL`、`MAX_OUTPUT_TOKENS` 或 `UPSTREAM_TIMEOUT_MS` 有設定卻不是正整數（`UPSTREAM_TIMEOUT_MS` 另外不得超過計時器的上限 2147483647）時，所有請求（含 CORS 的 `OPTIONS` 請求）都回 500 並說明是哪個設定，不呼叫上游。這兩個選用的數值沒設定或是空字串時，用預設值。
9. 正式模式只送出核准的去識別化資料，缺少核准回 403：部署前確認資料處理協議，示範只用合成資料。

## 檔案

- `access.js` 驗證服務或企業權杖及權限，`data-protection.js` 檢查外傳政策並去識別化。
- `worker.js`：Cloudflare Worker **模板**，支援 `PROVIDER=openai|anthropic|xai|glm|deepseek|gemini`（皆為 OpenAI 相容或 Anthropic 相容端點；`gemini` 走 Gemini API 的 OpenAI 相容端點，官方標示 beta）。其中 `CORE_PROMPT` 是佔位字串、授權範圍守門與示範引擎以相對路徑 import `../assets/scope-gate.js`、`../assets/demo.js`，部署前必須先建置。
- `usage.js` 定義 SQLite Durable Object 的交易、速率、額度與核准狀態。
- `rate-limit.js`：速率限制（`createRateLimiter`），每個 key 在時間窗內的次數上限，過期的紀錄會清掉；時間由呼叫端傳入，測試在 `scripts/rate-limit.test.mjs`。只能有 `export function`、不能有 import：建置內嵌時拿掉 `export`，部署的單一檔案只留 `export default`（Cloudflare 會把 named export 當成進入點）。
- `package.json`：只宣告 `"type": "module"`，讓 Node 以 ES module 載入 `worker.js`（`scripts/scope-cases.test.mjs` 的守門測試）；根目錄的 `package.json` 不能這樣宣告，因為測試以 `require` 載入 `assets/demo.js`。
- `../scripts/build-worker.mjs`：把 `skills/shared/core-prompt.md` 的提示詞區塊嵌入模板，並內嵌模板 import 的 `access.js`、`usage.js`、`data-protection.js`、`assets/scope-gate.js`、`assets/demo.js`、`scripts/output-verdict.mjs`、`skills/shared/output-schema.json` 與 `rate-limit.js`（改了其中任何一個都要重新建置與部署），輸出單一檔案 `backend/dist/worker.js`（已列入 `.gitignore`）。
- `.env.example`：需要設定的變數清單（**不要**建立含真實值的 `.env` 並提交）。
## 部署（Cloudflare Workers）

正式部署請使用 [wrangler.example.toml](wrangler.example.toml) 作為範本，置於 backend 目錄。保留 `USAGE_LEDGER` 繫結、`UsageLedger` 類別及既有遷移歷程。相同預算的入口須共用同一命名空間與固定物件名稱 analysis-v1。首次部署使用 SQLite 類別遷移。已部署的 Worker 需合併現有設定，勿刪除或重新建立帳本。

管理者須設定內部路由與網域、供應商、模型、服務授權、外傳政策、用量政策及金鑰。以 Wrangler 的 secret put 管理敏感設定。核准前不要設定 `TRANSFER_APPROVAL`。服務更新後須重新預覽，先用合成資料驗證權限、429、503、核銷與重送拒絕。舊的 `APPROVED_TRANSFER_SHA256` 已失效。復原時先關閉正式入口，保留帳本並停止簽發核准。

以下指令只適用於示範環境，示範也須另外設定已審核合成資料的 `SYNTHETIC_SHA256`。
## 部署（Cloudflare Workers）

```bash
node scripts/build-worker.mjs               # 在儲存庫根目錄執行，產生 backend/dist/worker.js
npm i -g wrangler
cd backend
wrangler secret put PROVIDER_API_KEY        # 互動輸入，不會寫入檔案
wrangler secret put ACCESS_GRANTS           # 服務模式。企業模式改設 IDENTITY_POLICY
wrangler deploy dist/worker.js --name pea-proxy --compatibility-date 2026-01-01 \
  --var PROVIDER:openai --var MODEL:<供應商官方模型 ID> --var ALLOWED_ORIGIN:https://<你的 GitHub Pages 網域> \
  --var MAX_OUTPUT_TOKENS:8000 --var UPSTREAM_TIMEOUT_MS:60000
```

`MODEL`、`PROVIDER_API_KEY`、`ALLOWED_ORIGIN` 是必填，少一個 Worker 就對所有請求回 500。`PROVIDER` 預設 `openai`；`MAX_OUTPUT_TOKENS`（預設 8000）與 `UPSTREAM_TIMEOUT_MS`（毫秒，預設 60000）是選用，上面寫出預設值方便調整，不需要時可以拿掉。

`MODEL` 請以各供應商官方模型列表為準。代理尚未在正式環境連線至真實模型進行驗收。

## 服務身分與權限

每個內部服務使用獨立的 32 位元組密碼學隨機值，以 64 個小寫十六進位字元表示。透過機密管理服務將原始權杖交給呼叫端。計算權杖文字的 SHA-256（UTF-8，不含換行），只將小寫十六進位摘要放入 Worker 的 `ACCESS_GRANTS`。範本中的摘要及到期時間必須替換。

```json
[
  {
    "subject": "review-service",
    "sha256": "<權杖文字的 SHA-256>",
    "expires_at": "2030-01-01T00:00:00Z",
    "permissions": ["preview"],
    "references": ["AUTH-001"]
  }
]
```

| 權限 | 允許的操作 | 文件編號限制 |
| --- | --- | --- |
| demo | 已核准合成資料分析 | references 可用空陣列 |
| preview | 正式預覽 | 必須逐字符合 references 的一項 |
| analyze | 已核准的正式分析 | 同上，另核對一次性核准及用量額度 |

三項權限分開授予，彼此不繼承。正式模式以 `bundle.scope.authorized_scope.authorization_reference` 比對。文件編號由請求提供，仍須由管理者驗證文件與資料的真實性。建議分開預覽與執行服務。服務無法透過請求修改外傳政策或核准摘要。

到期時間採 UTC，精確至秒，到期即失效。輪替時先加入新摘要，切換呼叫端後移除舊項目。緊急撤銷直接移除該項並更新機密設定。設定缺漏、空清單、摘要重複或格式錯誤回 503。權杖缺漏、不符或過期回 401。權限、文件或外傳核准不符回 403。OPTIONS 僅用於確認跨來源請求的允許條件。不把來源標頭當成身分證明。

以下示範內部服務如何透過 HTTPS 預覽，`token` 須由服務端的機密管理系統取得。

```js
const r = await fetch('https://<worker>/api/analyze', {
  method: 'POST',
  headers: { 'content-type': 'application/json', origin: allowedOrigin, authorization: 'Bearer ' + token },
  body: JSON.stringify({ bundle, preview: true })
});
```

## 其他選項

- Vercel／Netlify Functions：同樣邏輯，金鑰放環境變數。這些平臺不會帶 `cf-connecting-ip`，代理會對每個請求回 400：移植時要改成讀該平臺提供的用戶端 IP，並確認那個值不能由用戶端偽造。
- 企業內部：以既有 API gateway 承載，並加上 SSO。

## 正式授權檢查

由部署者設定 `PRODUCTION=true`，預設關閉。正式模式要求授權人、授權文件編號、有效期限及範圍內清冊，算分失敗也會拒絕請求。期限以 UTC 當日為準，含到期日。所有模式下兩旗標同為真都要有授權人和文件編號。詳見[部署指南](../docs/guides/deployment.md#分析結果驗證與資料邊界)。即使啟用這項檢查，也要補齊本文件開頭列出的上線條件。
