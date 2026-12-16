/**
 * Cloudflare Worker：模型 API 代理（範例）。
 * 環境變數：必填 ACCESS_GRANTS 或 IDENTITY_POLICY（secret）、MODEL、PROVIDER_API_KEY（secret）、ALLOWED_ORIGIN；選用 PROVIDER（openai|anthropic|xai|glm|deepseek|gemini，預設 openai；
 * 其他值要有 BASE_URL）、BASE_URL（覆寫端點）、MAX_OUTPUT_TOKENS（輸出上限，預設 8000）、UPSTREAM_TIMEOUT_MS（上游逾時，毫秒，預設 60000、最大 2147483647）。
 * 供應商設定不合格回 500，存取設定不合格回 503，不呼叫上游。
 * 安全：固定 system prompt；來源限制；請求大小上限 512 KB（以實際讀到的位元組計算）；上游逾時回 504、上游錯誤回 502 且不轉發上游的內容；
 * 模型輸出不符合 output-schema.json、內容不一致、跟分數表不一致、無法檢查或回覆不完整時也回 502（不附上游原文，#247、#252）；
 * 簡易速率限制（每 IP 每分鐘 5 次，超過回 429；缺 cf-connecting-ip 時回 400；紀錄只在單一實例的記憶體裡、過期的會清掉，僅示範，#158）。
 * 這是範例，不可直接上線（缺的部分見 backend/README.md 的「不可直接上線」）。
 */
// 授權範圍守門：規則只來自 schema，由 assets/scope-gate.js 判定（與網站示範引擎共用，見 docs/adr/0004）；
// 部署用的 dist/worker.js 由 scripts/build-worker.mjs 把它內嵌，仍是單一檔案
import GATE from '../assets/scope-gate.js';
// 示範引擎：算分數表（ADR 0010、#230），跟 API 腳本附在提示詞裡的「腳本預先計算的曝險分數」相同；dist/worker.js 也由 build-worker.mjs 內嵌
import DEMO from '../assets/demo.js';
// 輸出 schema 驗證與內容一致性（#252）：重用驗收也在用的判定與 schema 母本；dist/worker.js 由 build-worker.mjs 內嵌這兩行
import { outputVerdict } from '../scripts/output-verdict.mjs';
import OUTPUT_SCHEMA from '../skills/shared/output-schema.json' with { type: 'json' };
// 速率限制（每 IP 每分鐘 5 次，#158）：紀錄只在這個實例的記憶體裡，過期的會清掉；dist/worker.js 由 build-worker.mjs 內嵌這一行
import { createRateLimiter } from './rate-limit.js';
import { UsageLedger, usageConfig, ledgerCall, measuredUsage } from './usage.js';
export { UsageLedger };
import { authenticate, permits } from './access.js';
import { approved, digest, inspectData, project } from './data-protection.js';

const CORE_PROMPT = `（部署時以 build 步驟把 skills/shared/core-prompt.md 的提示詞區塊貼入此處）`;
// 已知的供應商：預設端點（不帶尾端斜線，下面接 /chat/completions 或 /v1/messages）與 OpenAI 相容端點的輸出上限參數。
// 參數依各供應商官方文件：OpenAI、xAI 用 max_completion_tokens（max_tokens 已 deprecated），GLM、DeepSeek 用 max_tokens；
// Gemini 的 OpenAI 相容端點（官方標示 beta）官方未說明參數名稱，與 BASE_URL 指定的其他端點一樣用 max_tokens（待驗證）。
// Anthropic 走自己的 Messages API，用 max_tokens。
const PROVIDERS = {
  openai: { base: 'https://api.openai.com/v1', outputParam: 'max_completion_tokens' },
  xai: { base: 'https://api.x.ai/v1', outputParam: 'max_completion_tokens' },
  glm: { base: 'https://api.z.ai/api/paas/v4' },
  deepseek: { base: 'https://api.deepseek.com' },
  gemini: { base: 'https://generativelanguage.googleapis.com/v1beta/openai' },
  anthropic: { base: 'https://api.anthropic.com' }
};
const MAX_BODY = 512 * 1024; // 請求內容上限（位元組）
const MAX_TIMER_MS = 2 ** 31 - 1; // 計時器的上限；超過時 Node 會改成 1 毫秒（實測），等於每次都立刻逾時
const limiter = createRateLimiter({ limit: 5, windowMs: 60000 });

// 讀設定並檢查：必填的沒設（或是空字串）、PROVIDER 不認得又沒有 BASE_URL、選用的數值不是正整數（或超過上限）時，
// 都列進 problems，呼叫端一律拒絕、不放行。選用的數值沒設或是空字串時用預設值
function readConfig(env) {
  const problems = ['ALLOWED_ORIGIN', 'MODEL', 'PROVIDER_API_KEY'].filter(k => !env[k]);
  const provider = env.PROVIDER || 'openai';
  const known = Object.hasOwn(PROVIDERS, provider) ? PROVIDERS[provider] : null;
  if (!known && !env.BASE_URL) problems.push('PROVIDER');
  const positiveInt = (key, fallback, max = Infinity) => {
    if (env[key] === undefined || env[key] === '') return fallback;
    const n = /^[1-9]\d*$/.test(String(env[key])) ? Number(env[key]) : NaN;
    if (!(n <= max)) problems.push(key);
    return n;
  };
  return {
    problems, provider, base: env.BASE_URL || known?.base, outputParam: known?.outputParam || 'max_tokens',
    maxOutput: positiveInt('MAX_OUTPUT_TOKENS', 8000), timeoutMs: positiveInt('UPSTREAM_TIMEOUT_MS', 60000, MAX_TIMER_MS)
  };
}

// 以實際讀到的位元組計算請求大小：content-length 可能沒有或不正確，所以逐塊累計；超過 limit 就停止讀取、回 null
async function readLimited(request, limit) {
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks = []; let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) { await reader.cancel(); return null; }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const c of chunks) { bytes.set(c, offset); offset += c.byteLength; }
  return new TextDecoder().decode(bytes);
}

// 不將輸出當成可執行指令或 HTML。檢查解碼後的字串，合成資料也不可夾帶主動內容。
function safeOutput(root) {
  const pending = [root];
  while (pending.length) {
    const value = pending.pop();
    if (typeof value === 'string') {
      inspectData(value);
      if (/<[!/?a-z]|(?:https?|javascript|data|file|vbscript):|!\s*\[|\]\s*\(|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/iu.test(value)) return false;
    } else if (typeof value === 'number' && !Number.isFinite(value)) return false;
    else if (value && typeof value === 'object') {
      for (const [key, item] of Object.entries(value)) {
        if (/^(?:__proto__|constructor|prototype|tool_calls?|tool_use|function_call)$/i.test(key)) return false;
        pending.push(key, item);
      }
    }
  }
  return true;
}

// 只傳回通過判定的內容或固定的錯誤代號。
// 只送一輪，所以從模型的文字裡取「最後一個」JSON 區塊（lastJsonBlock；核心提示詞要求報告最後附一個 JSON 區塊，本文可能有別的區塊或大括號）。
// 回覆不完整（被輸出上限截斷、被內容過濾或拒答，見 INCOMPLETE）時不拿它對照；取不到文字、上游回應形狀不對、找不到或解析不了 JSON，一律不放行。
// 取出的 JSON 交給輸出判定（scripts/output-verdict.mjs 的 outputVerdict）：依序對照 output-schema.json、內容一致性與分數表，
// 回報第一個失敗的（output_schema_invalid／output_inconsistent／score_table_mismatch）；跟 API 腳本的 output_verdict 同一個判定，由共用案例守住
const UNPARSEABLE = { error: 'output_unparseable' };
// 回覆不完整的結束原因（chat 就是 Python 核心的 chat_completions）：跟 Python 核心的 INCOMPLETE 由共用案例
// tests/fixtures/incomplete-cases.json 守住，兩邊的測試都讀它（執行時兩邊都不讀）；改這裡時共用案例與 Python 要一起改。
// 這裡多加一個案例裡沒有的值，測試抓不到（#276）
const INCOMPLETE = { chat: ['length', 'content_filter'], anthropic: ['max_tokens', 'model_context_window_exceeded', 'refusal'] };
// 最後一個 JSON 區塊的內容：逐行找 ``` 圍起來的區塊（開頭的 ``` 可以帶語言、前後可以有空白，結尾是單獨一行的 ```），
// 沒標語言或標 json（不分大小寫）的才算；沒結尾的區塊不算。逐行解析，前面別的區塊的結尾不會被誤認成新的開頭
function lastJsonBlock(text) {
  let last = null, open = null;
  for (const line of text.split(/\r?\n/)) {
    const fence = line.match(/^\s*```\s*(\S*)\s*$/);
    if (!open) { if (fence) open = { tag: fence[1].toLowerCase(), lines: [] }; }
    else if (fence && fence[1] === '') { if (open.tag === '' || open.tag === 'json') last = open.lines.join('\n'); open = null; }
    else open.lines.push(line);
  }
  return last;
}
function upstreamVerdict(provider, content, table, scoped, production) {
  let body;
  try { body = JSON.parse(content); } catch { return UNPARSEABLE; }
  let text, demo;
  if (provider === 'anthropic') {
    if (INCOMPLETE.anthropic.includes(body?.stop_reason)) return { error: 'output_incomplete' };
    const blocks = Array.isArray(body?.content) ? body.content.filter(b => b?.type === 'text' && typeof b.text === 'string') : [];
    if (!blocks.length) return UNPARSEABLE;
    if (production && (!['end_turn', 'stop_sequence'].includes(body.stop_reason) || blocks.length !== body.content.length))
      return { error: 'output_unsafe' };
    text = blocks.map(b => b.text).join('');
    demo = { content: [{ type: 'text', text }], stop_reason: safeReason(body.stop_reason) };
  } else {
    const choice = Array.isArray(body?.choices) ? body.choices[0] : undefined;
    if (INCOMPLETE.chat.includes(choice?.finish_reason)) return { error: 'output_incomplete' };
    text = choice?.message?.content;
    if (typeof text !== 'string') return UNPARSEABLE;
    if (production && (choice.finish_reason !== 'stop' || choice.message.tool_calls || choice.message.function_call ||
        choice.message.refusal || body.choices.length !== 1)) return { error: 'output_unsafe' };
    demo = { choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: safeReason(choice.finish_reason) }] };
  }
  if (!safeOutput(text)) return { error: 'output_unsafe' };
  const last = lastJsonBlock(text);
  if (last === null) return UNPARSEABLE;
  let output;
  try { output = JSON.parse(last); } catch { return UNPARSEABLE; }
  if (production) inspectData(output, 'all');
  if (!safeOutput(output)) return { error: 'output_unsafe' };
  // 輸出判定（scripts/output-verdict.mjs，跟 API 腳本的 output_verdict 同一個判定）；回應沿用 error 欄位，kind 對應回 error
  const verdict = outputVerdict(output, OUTPUT_SCHEMA, table, scoped);
  if (verdict) return { error: verdict.kind };
  return { result: production ? { output } : demo };
}

function safeReason(reason) {
  return typeof reason === 'string' && /^[a-z_]{1,48}$/.test(reason) ? reason : null;
}

export default {
  async fetch(request, env) {
    if (request.method !== 'POST') return handle(request, env, {});
    const context = { event: 'request', trace: crypto.randomUUID() };
    let response;
    try { response = await handle(request, env, context); }
    catch { response = new Response('服務暫時無法使用', { status: 503 }); }
    const entry = { ...context, status: response.status };
    console.info(JSON.stringify({ at: Date.now(), ...entry }));
    if (env.PRODUCTION === 'true' && env.USAGE_LEDGER) {
      try { await ledgerCall(env, { action: 'event', ...entry }); }
      catch { console.error(JSON.stringify({ event: 'audit_failure', trace: context.trace })); }
    }
    return response;
  }
};

async function handle(request, env, ctx) {
  const config = readConfig(env);
  if (config.problems.length) return new Response(`後端代理的設定不完整或不合格：${config.problems.join('、')}`, { status: 500 });
  const origin = request.headers.get('origin') || '';
  const cors = { 'access-control-allow-origin': env.ALLOWED_ORIGIN, 'access-control-allow-methods': 'POST, OPTIONS',
    'access-control-allow-headers': 'content-type, authorization', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
  if (request.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (request.method !== 'POST' || new URL(request.url).pathname !== '/api/analyze') return new Response('Not found', { status: 404 });
  if (origin !== env.ALLOWED_ORIGIN) return new Response('Forbidden origin', { status: 403 });
  // 部署在 Cloudflare 上時，cf-connecting-ip 由 Cloudflare 填入用戶端 IP，每個請求都有；沒有就無法依 IP 限制，一律拒絕（fail-closed，#158）。
  // 這個標頭只有在 Cloudflare 上才可信：部署在別的地方時它由用戶端自己帶，可以任意輪換（見 backend/README.md 的「不可直接上線」）。
  // 速率限制在讀內容之前計數，回 413 或 400 的請求也算一次，避免繞過限制去消耗解析與檢查的成本
  const ip = request.headers.get('cf-connecting-ip');
  if (!ip) return new Response('缺少 cf-connecting-ip（用戶端 IP），無法套用速率限制', { status: 400, headers: cors });
  if (!limiter.hit(ip, Date.now())) return new Response('Rate limited', { status: 429, headers: { ...cors, 'retry-after': '60' } });
  ctx.event = 'authentication';
  const auth = await authenticate(request, env.ACCESS_GRANTS, env.IDENTITY_POLICY);
  if (auth.status === 503) return new Response('存取設定不合格', { status: 503, headers: cors });
  if (!auth.grant) return new Response('需要有效的存取權杖', {
    status: 401, headers: { ...cors, 'www-authenticate': 'Bearer' }
  });
  const enterprise = !!auth.grant.role;
  const scopeKey = ref => digest([auth.grant.issuer, ref]);
  ctx.actor = enterprise ? auth.grant.subject : await digest(auth.grant.subject);
  const audit = { actor: ctx.actor, trace: ctx.trace };
  if (enterprise && env.PRODUCTION !== 'true') return new Response('需要正式模式', { status: 503, headers: cors });
  if (env.PRODUCTION === 'true' && env.USAGE_LEDGER) {
    const fingerprint = await digest([env.IDENTITY_POLICY, env.ACCESS_GRANTS, env.USAGE_POLICY, env.TRANSFER_POLICY, env.RETENTION_POLICY]);
    await ledgerCall(env, { action: 'event', ...audit, fingerprint, event: 'authenticated', status: 200 });
  }
  ctx.event = 'input';
  const tooLarge = () => new Response('Payload too large', { status: 413, headers: cors });
  // 宣告的大小超過就不讀內容；宣告的不一定正確，實際位元組仍由 readLimited 數
  if (Number(request.headers.get('content-length') || 0) > MAX_BODY) return tooLarge();
  const text = await readLimited(request, MAX_BODY);
  if (text === null) return tooLarge();
  let body; try { body = JSON.parse(text); } catch { return new Response('Bad JSON', { status: 400, headers: cors }); }
  const action = body?.action;
  const denied = () => new Response('權限不足或申請不合格', { status: 403, headers: cors });
  if (action !== undefined) {
    ctx.event = 'access';
    if (!enterprise || !auth.grant.permissions.includes(action) || body.preview !== undefined ||
        !['report', 'review', 'publish', 'audit', 'settings', 'approve', 'revoke'].includes(action)) return denied();
    if (!['approve', 'revoke'].includes(action)) {
      if (!['audit', 'settings'].includes(action) &&
          (!auth.grant.references.includes(body.reference) || typeof body.id !== 'string')) return denied();
      const after = body.after ?? 0;
      if (!Number.isSafeInteger(after) || after < 0) return denied();
      ctx.event = action;
      const result = await ledgerCall(env, { action, ...audit, id: body.id, ref: await scopeKey(body.reference ?? ''), after });
      return result.status === 200 ? Response.json(result, { headers: cors }) : denied();
    }
  }
  ctx.event = 'scope';
  const problems = GATE.scopeProblems(body?.bundle?.scope);
  if (problems.length) return new Response(`缺少 scope 或必填欄位不合格：${problems.join('、')}；無授權範圍不得分析`, { status: 400, headers: cors });
  // 排除清單格式不合格時，排除不會生效；代理沒有警告管道，照常送出會讓使用者以為已經排除的資產（例如 OT）被送往模型，所以拒絕（#164）
  const excludedProblems = GATE.excludedAssetsProblems(body.bundle.scope.authorized_scope);
  if (excludedProblems.length) return new Response(`excluded_assets 格式不合格（${GATE.excludedAssetsRuleNote()}）；格式不符時排除不會生效，為避免把要排除的資產送往模型，不送出`, { status: 400, headers: cors });
  if (env.PRODUCTION !== undefined && !['true', 'false'].includes(env.PRODUCTION))
    return new Response('PRODUCTION 須為 true 或 false', { status: 503, headers: cors });
  const production = env.PRODUCTION === 'true';
  // 預覽旗標錯誤或部署模式設定不符時，絕不降級成實際送出。
  if (body.preview !== undefined && (typeof body.preview !== 'boolean' || (body.preview && !production)))
    return new Response('預覽僅適用正式模式，preview 須為布林值', { status: 400, headers: cors });
  const invalid = GATE.authorizationProblems(body.bundle.scope, body.bundle.assets, production);
  if (invalid.length) return new Response('授權資料不合格：' + invalid.join('、'), { status: 400, headers: cors });
  const blocked = () => new Response('資料外傳未核准或資料不合格', { status: 403, headers: cors });
  ctx.event = 'access';
  if (!permits(auth.grant, production, body)) return blocked();
  ctx.event = 'sensitive_input';
  let policy;
  try {
    if (production) {
      policy = JSON.parse(env.TRANSFER_POLICY || '{}');
      if (!approved(policy, config.provider) || env.BASE_URL || !Object.hasOwn(PROVIDERS, config.provider)) return blocked();
    } else if (env.SYNTHETIC_SHA256 !== await digest(body.bundle)) return blocked();
    inspectData(body.bundle, policy?.blocked_categories);
  } catch { return blocked(); }
  let scoped = GATE.scopedBundle(body.bundle);
  // 分數表只根據篩選後的資料計算；缺資產清冊或弱點、或算不出可信的分數時不附，照常送出（代理沒有警告管道）
  let table = null;
  try { table = DEMO.scoreTable(scoped); } catch { table = null; }
  if (production && scoped.vulnerabilities && !table)
    return new Response('無法核對分數，請先修正輸入', { status: 400, headers: cors });
  if (production) {
    try { [scoped, table] = project(scoped, table); } catch { return blocked(); }
  }
  const system = production ? CORE_PROMPT + '\n正式模式已由本機檢查授權欄位與期限，憑據及原始評分欄位不外傳。以代碼、本機算出的分數及關聯產出草稿，缺漏據實標明，不推測原文或授權。' : CORE_PROMPT;
  const instructions = production
    ? '只使用去識別化代碼。未提供的欄位不得推測。unlisted_count 是未納入清冊的對外資產數。限制代碼須交由本機人員核對。'
    : '請依系統指令進行先制型曝險分析。';
  const user = `${instructions}輸入：\n\`\`\`json\n${JSON.stringify(scoped)}\n\`\`\`` + (table ? `\n\n${DEMO.scoreTableSection(table)}` : '');
  if (production) {
    try { inspectData(user, 'all'); } catch { return blocked(); }
  }
  if (new TextEncoder().encode(user).length > MAX_BODY) return tooLarge();
  const { provider, base, outputParam, maxOutput, timeoutMs } = config;
  const [url, init] = provider === 'anthropic'
    ? [`${base}/v1/messages`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': env.PROVIDER_API_KEY, 'anthropic-version': '2023-06-01' }, body: JSON.stringify({ model: env.MODEL, max_tokens: maxOutput, system, messages: [{ role: 'user', content: user }] }) }]
    : [`${base}/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${env.PROVIDER_API_KEY}` }, body: JSON.stringify({ model: env.MODEL, [outputParam]: maxOutput, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }) }];
  let reservation;
  if (production) {
    try {
      const pricing = usageConfig(env.USAGE_POLICY, provider, env.MODEL, maxOutput);
      const estimate = new TextEncoder().encode(init.body).length + 256;
      if (estimate > pricing.p.input_limit) return tooLarge();
      const fields = [provider, base, env.MODEL, maxOutput, policy, pricing.p, system, user, await digest(body.bundle)];
      if (enterprise) fields.push(auth.grant.issuer);
      const hash = await digest(fields);
      const preview = body.preview === true;
      ctx.event = action ?? (preview ? 'preview' : 'reserve');
      if (enterprise && !preview && (typeof body.approval_id !== 'string' || (action && body.sha256 !== hash))) return denied();
      const records = preview || enterprise ? null : JSON.parse(env.TRANSFER_APPROVAL || 'null');
      const selected = (Array.isArray(records) ? records : [records]).filter(a => a &&
        (body.approval_id === undefined || body.approval_id === a.approval_id));
      if (!enterprise && !preview && selected.length !== 1) return blocked();
      const approval = selected[0];
      const operation = preview && auth.grant.role === 'analyst' ? 'submit' : ctx.event;
      const result = await ledgerCall(env, { ...pricing, ...audit, action: operation, enterprise,
        submission: enterprise ? body.approval_id : undefined,
        subject: auth.grant.subject, ip: await digest(ip), hash, approval, timeout: timeoutMs, id: crypto.randomUUID() });
      if (result.status === 429) return new Response('請求或預算超限', {
        status: 429, headers: { ...cors, 'retry-after': String(result.retry) }
      });
      if (result.status !== 200) return blocked();
      if (action) return Response.json({ status: 200 }, { headers: cors });
      if (preview) return Response.json({ provider, model: env.MODEL, user, sha256: hash, approval_id: result.submission,
        policy_version: pricing.p.version, estimated_input_tokens: estimate, reserve_nano_usd: pricing.hold }, { headers: cors });
      reservation = result.id;
      if (result.warning) {
        cors['x-budget-warning'] = 'true';
        ctx.warning = true;
      }
    } catch {
      return new Response('用量政策或帳本無法使用', { status: 503, headers: cors });
    }
  }
  ctx.event = 'upstream';
  const signal = AbortSignal.timeout(timeoutMs);
  // 上游的錯誤內容與例外訊息可能含帳號或金鑰的資訊，不轉發給用戶端；非 2xx 只附狀態碼數字方便除錯
  let status, content;
  try {
    const upstream = await fetch(url, { ...init, signal, redirect: 'error' });
    if (!upstream.ok) { await upstream.body?.cancel(); return new Response(`Upstream error: ${upstream.status}`, { status: 502, headers: cors }); }
    // 回應內容也在逾時內讀完，逾時就回 504，不會轉發讀到一半的內容
    status = upstream.status; content = await readLimited(upstream, 1024 * 1024);
    if (content === null) return new Response('模型回覆過大', { status: 502, headers: cors });
    ctx.event = 'model_output';
    inspectData(content, production ? 'all' : []);
  } catch {
    return signal.aborted ? new Response('Upstream timeout', { status: 504, headers: cors }) : new Response('Upstream error', { status: 502, headers: cors });
  } finally {
    if (reservation) {
      try {
        const settled = await ledgerCall(env, { action: 'settle', ...audit, id: reservation, usage: measuredUsage(content, provider) });
        ctx.cost = settled.cost;
      } catch { console.error(JSON.stringify({ event: 'settlement_failure', ...audit })); }
    }
  }
  // 所有模式皆不回傳原始錯誤回覆或含有模型輸入的診斷訊息。
  // 檢查本身丟出例外就算無法檢查，不讓 Worker 回執行錯誤。#281 之後判定的遞迴深度只受 schema 限制，模型輸出巢狀再深也不會超過呼叫堆疊，
  // 會走到這裡的主要是程式錯誤（例如 schema 用了不支援的規則）：這裡也回 502 output_unparseable，跟 API 腳本讓例外往外丟不同
  let verdict;
  try { verdict = upstreamVerdict(provider, content, table, scoped, production); } catch { verdict = UNPARSEABLE; }
  if (verdict.error) return Response.json({ error: verdict.error }, { status: 502, headers: cors });
  if (enterprise) {
    const ref = await scopeKey(body.bundle.scope.authorized_scope.authorization_reference);
    await ledgerCall(env, { ...audit, action: 'store', id: reservation, ref, output: verdict.result.output });
    verdict.result.report_id = reservation;
  }
  return Response.json(verdict.result, { status, headers: cors });
}
