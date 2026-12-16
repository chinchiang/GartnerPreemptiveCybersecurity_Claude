// backend-proxy.test.mjs — 選用後端代理的請求大小、完整的 JSON、輸出上限、上游逾時與錯誤、設定不完整時拒絕（#151）
// 以 ES module 載入 backend/worker.js，送真的 Request 給它的 fetch；上游的 globalThis.fetch 換成假的，記錄呼叫與內容。
import { createHash } from 'node:crypto';
import { authorization, ACCESS_GRANTS, grant } from '../tests/worker-access.mjs';
const demoHash = bundle => createHash('sha256').update(JSON.stringify(bundle)).digest('hex');
import { test, describe, beforeEach, afterEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import worker from '../backend/worker.js';
import { controls, approval, policy, store } from '../tests/ledger.mjs';

const gate = createRequire(import.meta.url)('../assets/scope-gate.js');
const DEMO = createRequire(import.meta.url)('../assets/demo.js');

const scope = JSON.parse(readFileSync(new URL('../examples/synthetic-org/scope.json', import.meta.url), 'utf8'));
const ORIGIN = 'https://allowed.example';
const ENV = { ACCESS_GRANTS, ALLOWED_ORIGIN: ORIGIN, PROVIDER: 'openai', MODEL: 'test-model', PROVIDER_API_KEY: 'test-key' };
const LIMIT = 524288; // 512 KB

let upstream = []; // 假上游收到的 [網址, fetch 的第二個參數]
let reply; // 假上游的回應：(url, init) => Response 或 Promise
let ip = 0; // worker 每個 IP 每分鐘只放行 5 次：request() 預設每個請求用不同的 IP；速率限制的測試另外指定固定的 IP（192.0.2.250、.251）
const request = (body, headers = {}, method = 'POST') => new Request('https://worker.example/api/analyze', {
  method, headers: { 'content-type': 'application/json', origin: ORIGIN, authorization, 'cf-connecting-ip': `198.51.100.${++ip}`, ...headers }, body
});
// 只為本檔的合成請求核准指紋；串流大小測試不可預讀。
const send = async (req, env = ENV) => {
  if (!env.PRODUCTION && req.method === 'POST' && !req.bodyUsed && req.headers.get('content-type') === 'application/json') {
    const value = await req.clone().json().catch(() => null);
    if (value?.bundle) env = { ...env, SYNTHETIC_SHA256: demoHash(value.bundle) };
  }
  return worker.fetch(req, env);
};
// 上游收到的提示詞裡、```json 區塊的內容（OpenAI 相容路徑是 messages[1]，Anthropic 路徑是 messages[0]）
// 第一個 ```json 區塊是資料；有分數表時後面還有第二個區塊（#230），所以用非貪婪比對
const sentText = ([, init]) => JSON.parse(init.body).messages.at(-1).content;
const sentJson = (call) => sentText(call).match(/```json\n([\s\S]*?)\n```/)[1];
const sentTable = (call) => { const m = sentText(call).match(/【腳本預先計算的曝險分數】[^\n]*\n```json\n([\s\S]*?)\n```/); return m && JSON.parse(m[1]); };
// 剛好 bytes 位元組、內容合法的請求：scope 合格，多出來的長度放在頂層的 padding 字串
const sized = (bytes) => {
  const head = JSON.stringify({ bundle: { scope }, padding: '' }).slice(0, -2);
  return `${head}${'x'.repeat(bytes - Buffer.byteLength(head) - 2)}"}`;
};

describe('後端代理（backend/worker.js）的請求與上游處理', () => {
  const realFetch = globalThis.fetch;
  beforeEach(() => {
    // 預設的上游回一份合格的模型輸出（#252）：預設只提供 scope，回覆不含分析項目，依端點用 Anthropic 或 OpenAI 相容的形狀
    upstream = []; reply = (url, init) => {
      const bundle = JSON.parse(sentJson([url, init]));
      const text = report(bundle.vulnerabilities ? modelOutput() : limitedOutput());
      return new Response(String(url).endsWith('/v1/messages') ? anthropicReply(text) : openaiReply(text), { status: 200 });
    };
    globalThis.fetch = async (url, init) => { upstream.push([url, init]); return reply(url, init); };
  });
  after(() => { globalThis.fetch = realFetch; });

  test('請求大小：不帶 content-length、實際 524,289 位元組的請求回 413，不呼叫上游', async () => {
    const body = sized(LIMIT + 1);
    assert.equal(Buffer.byteLength(body), LIMIT + 1);
    const req = request(body);
    assert.equal(req.headers.get('content-length'), null);
    const r = await send(req);
    assert.equal(r.status, 413);
    assert.equal(upstream.length, 0);
  });

  // Node 的 new Request 會保留手動設的 content-length（Workers 與 Fetch 規格不會），這條靠它做出「標頭比實際小」的請求
  test('請求大小：標頭寫 100、實際 524,289 位元組的請求回 413，不呼叫上游', async () => {
    const req = request(sized(LIMIT + 1), { 'content-length': '100' });
    assert.equal(req.headers.get('content-length'), '100');
    const r = await send(req);
    assert.equal(r.status, 413);
    assert.equal(upstream.length, 0);
  });

  test('請求大小：標頭寫 524,289 的請求回 413，不讀內容、不呼叫上游', async () => {
    const req = request(sized(LIMIT + 1), { 'content-length': String(LIMIT + 1) });
    const r = await send(req);
    assert.equal(r.status, 413);
    assert.equal(req.bodyUsed, false);
    assert.equal(upstream.length, 0);
  });

  test('請求大小：剛好 524,288 位元組、內容合法的請求不算超過，送往上游', async () => {
    const body = sized(LIMIT);
    assert.equal(Buffer.byteLength(body), LIMIT);
    const r = await send(request(body));
    assert.equal(r.status, 200);
    assert.equal(upstream.length, 1);
  });

  test('請求大小：4 MB 的串流，超過上限就停止讀取並回 413', async () => {
    const CHUNK = 64 * 1024, TOTAL = 4 * 1024 * 1024; let pulled = 0;
    const big = new ReadableStream({ pull(c) { if (pulled >= TOTAL) return c.close(); pulled += CHUNK; c.enqueue(new Uint8Array(CHUNK)); } });
    const r = await send(new Request('https://worker.example/api/analyze', {
      method: 'POST', headers: { origin: ORIGIN, authorization, 'cf-connecting-ip': `198.51.100.${++ip}` }, body: big, duplex: 'half'
    }));
    assert.equal(r.status, 413);
    assert.equal(upstream.length, 0);
    // 停在超過上限的那一塊；串流可能先預讀一塊
    assert.ok(pulled <= LIMIT + 2 * CHUNK, `讀了 ${pulled} 位元組`);
  });

  test('完整的 JSON：threat_intel 放 450,000 字時，上游收到的 JSON 可以解析，而且等於 scopedBundle(bundle)', async () => {
    const bundle = { scope, threat_intel: { actors: [{ name: 'APT-X', recent_activity: 'y'.repeat(450000) }] } };
    const r = await send(request(JSON.stringify({ bundle })));
    assert.equal(r.status, 200);
    assert.equal(upstream.length, 1);
    const sent = JSON.parse(sentJson(upstream[0]));
    assert.equal(sent.threat_intel.actors[0].recent_activity.length, 450000);
    assert.deepEqual(sent, gate.scopedBundle(bundle));
  });

  // #230：網站「AI 分析」經代理送出時，也附上示範引擎依授權範圍篩選後的資料算好的分數表，跟 API 腳本相同
  const SYNTHETIC = (() => {
    const ctx = { window: {} };
    vm.runInNewContext(readFileSync(new URL('../data/case.js', import.meta.url), 'utf8'), ctx);
    const { threatIntel, ...rest } = ctx.window.CASE_DATA;
    return { ...rest, threat_intel: threatIntel };
  })();

  // 預期值取自共用分數表案例（手算，CODING_STANDARDS §2），不由被測的 scoreTable 推算
  const TABLE_CASES = JSON.parse(readFileSync(new URL('../tests/fixtures/score-table-cases.json', import.meta.url), 'utf8'));

  test('分數表：送出時附上分數表，區塊跟共用案例的字面值逐字相同（#230）', async () => {
    reply = () => new Response('{}', { status: 200 }); // 不是模型回覆的形狀（#247）
    const r = await send(request(JSON.stringify({ bundle: TABLE_CASES.cases[0].bundle })));
    assert.equal(r.status, 502); // 假的上游回 {}，不是模型回覆的形狀，代理回 output_unparseable（#247）；這裡主要看送出的內容
    assert.equal(JSON.parse(await r.text()).error, 'output_unparseable');
    assert.deepEqual(sentTable(upstream[0]), TABLE_CASES.cases[0].expected);
    assert.ok(sentText(upstream[0]).endsWith(`\n\n${TABLE_CASES.section}`), '區塊格式跟 API 腳本相同');
    assert.deepEqual(JSON.parse(sentJson(upstream[0])), gate.scopedBundle(TABLE_CASES.cases[0].bundle), '第一個區塊仍是篩選後的資料');
  });

  test('分數表：合成資料的 F001 是 P1／86（示範快照 examples/demo-snapshot.txt，#230）', async () => {
    reply = () => new Response('{}', { status: 200 }); // 不是模型回覆的形狀（#247）
    const r = await send(request(JSON.stringify({ bundle: SYNTHETIC })));
    assert.equal(r.status, 502); // 假的上游回 {}，不是模型回覆的形狀，代理回 output_unparseable（#247）；這裡主要看送出的內容
    assert.equal(JSON.parse(await r.text()).error, 'output_unparseable');
    const top = sentTable(upstream[0]).findings[0];
    assert.deepEqual([top.finding_id, top.priority, top.score, top.likelihood, top.impact], ['F001', 'P1', 86, 10, 8.6]);
  });

  test('分數表：只根據授權範圍篩選後的資料計算，範圍外的資產與弱點不進分數表（#230）', async () => {
    const bundle = { ...SYNTHETIC, assets: [...SYNTHETIC.assets, { ...SYNTHETIC.assets[0], asset_id: 'A99', name: 'outside' }],
      vulnerabilities: [...SYNTHETIC.vulnerabilities, { ...SYNTHETIC.vulnerabilities[0], finding_id: 'F099', asset_id: 'A99' }] };
    reply = () => new Response('{}', { status: 200 }); // 不是模型回覆的形狀（#247）
    const r = await send(request(JSON.stringify({ bundle })));
    assert.equal(r.status, 502); // 假的上游回 {}，不是模型回覆的形狀，代理回 output_unparseable（#247）；這裡主要看送出的內容
    assert.equal(JSON.parse(await r.text()).error, 'output_unparseable');
    const ids = sentTable(upstream[0]).findings.map(f => f.finding_id);
    assert.equal(ids.length, 14);
    assert.ok(!ids.includes('F099'), 'A99 不在 in_scope_assets，F099 不能出現在分數表');
  });

  test('分數表：缺弱點時不附分數表，資料照常送出（#230）', async () => {
    const { vulnerabilities, ...bundle } = SYNTHETIC;
    const r = await send(request(JSON.stringify({ bundle })));
    assert.equal(r.status, 200);
    assert.equal(sentTable(upstream[0]), null);
    assert.ok(!sentText(upstream[0]).includes('【腳本預先計算的曝險分數】'));
  });

  test('分數表：算不出可信的分數（business_criticality 不是數字）時不附分數表，不擋送出（#230）', async () => {
    const bundle = { ...SYNTHETIC, assets: SYNTHETIC.assets.map(a => a.asset_id === 'A01' ? { ...a, business_criticality: 'high' } : a) };
    const r = await send(request(JSON.stringify({ bundle })));
    assert.equal(r.status, 200);
    assert.equal(sentTable(upstream[0]), null);
  });

  test('分數表：密集拓樸（40 個資產完全連通）2 秒內送出，附上分數表，每一項都有入口加分（#248）', async () => {
    // internet 連到每一個資產，資產之間兩兩互連，crown jewel 是 D0：每個資產都有一條直達 D0 的邊，所以每一項都是可達 crown jewel 之入口
    const ids = Array.from({ length: 40 }, (_, i) => `D${i}`);
    const bundle = {
      scope: { ...scope, authorized_scope: { ...scope.authorized_scope, in_scope_assets: ids, excluded_assets: [] } },
      assets: ids.map(id => ({ ...SYNTHETIC.assets[0], asset_id: id, name: id })),
      vulnerabilities: ids.map((id, i) => ({ ...SYNTHETIC.vulnerabilities[0], finding_id: `F${i}`, asset_id: id })),
      topology: { crown_jewels: ['D0'], edges: [
        ...ids.map(id => ({ from: 'internet', to: id, trust: 'network' })),
        ...ids.flatMap(from => ids.filter(to => to !== from).map(to => ({ from, to, trust: 'network' })))
      ] }
    };
    const started = performance.now();
    reply = () => new Response('{}', { status: 200 }); // 不是模型回覆的形狀（#247）
    const r = await send(request(JSON.stringify({ bundle })));
    const elapsed = performance.now() - started;
    assert.equal(r.status, 502); // 假的上游回 {}，不是模型回覆的形狀，代理回 output_unparseable（#247）；這裡主要看送出的內容
    assert.equal(JSON.parse(await r.text()).error, 'output_unparseable');
    assert.ok(elapsed < 2000, `代理花了 ${Math.round(elapsed)} 毫秒`);
    const table = sentTable(upstream[0]);
    assert.equal(table.findings.length, 40);
    assert.ok(table.findings.every(f => f.factors.includes('可達 crown jewel 之入口（blast radius）')), '每一項都有入口加分');
  });

  // 模型輸出的檢查（#247、#252）。送出的是合成資料，分數表的 F001 是 P1／86、F009 是 P1／72.5（示範快照 examples/demo-snapshot.txt）。
  // 模型輸出的 JSON 以 tests/fixtures/full-report.json 為基準：它的前兩項跟上面相同，而且符合 output-schema.json 與內容一致性。
  // edit 對複本做修改；要做出「跟分數表不同」又不違反內容一致性，priority 要跟著門檻（P1 60、P2 40、P3 20）改。
  const FIXTURE = JSON.parse(readFileSync(new URL('../tests/fixtures/full-report.json', import.meta.url), 'utf8'));
  const modelOutput = (edit = () => {}) => { const o = structuredClone(FIXTURE); edit(o); return o; };
  const limitedOutput = () => modelOutput(o => {
    for (const block of ['exposure_priorities', 'attack_path_hypotheses', 'remediation', 'validation_plan']) o[block].items = [];
    o.executive_summary.text = '缺必要資料，無法評分';
    o.metrics.items = o.metrics.items.map((_, i) => ({ name: '缺漏' + i, value: null, target: '待補', next_review: '每週' }));
  });
  const jsonBlock = (o = modelOutput()) => '```json\n' + JSON.stringify(o) + '\n```';
  const report = (o = modelOutput()) => `## 曝險優先序\n\n報告本文。\n\n${jsonBlock(o)}`;
  const item = (o, id) => o.exposure_priorities.items.find(i => i.finding_id === id);
  const F001_P2 = (o) => Object.assign(item(o, 'F001'), { priority: 'P2', score: 50 }); // 跟門檻一致、跟分數表不同

  test('模型輸出的基準：full-report.json 的第 0、1 項是 F001、F009（下面預期訊息裡的 items[0]、items[1] 依此）', () => {
    assert.deepEqual(FIXTURE.exposure_priorities.items.slice(0, 2).map(i => i.finding_id), ['F001', 'F009']);
  });
  const openaiReply = (text, finish = 'stop') => JSON.stringify({ choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: finish }] });
  const anthropicReply = (text, stop = 'end_turn') => JSON.stringify({ content: [{ type: 'text', text }], stop_reason: stop });
  const ANTHROPIC = { ...ENV, PROVIDER: 'anthropic' };
  test('讀取請求內容前驗證權杖，拒絕未設定、重複、過期、撤銷及無效權杖', async () => {
    for (const [config, credential, status] of [
      [undefined, authorization, 503], ['{', authorization, 503],
      [JSON.stringify([grant, grant]), authorization, 503],
      [JSON.stringify([{ ...grant, permissions: ['admin'] }]), authorization, 503],
      [JSON.stringify([{ ...grant, enabled: false }]), authorization, 503],
      [JSON.stringify([{ ...grant, expires_at: '2000-01-01T00:00:00Z' }]), authorization, 401],
      [JSON.stringify([{ ...grant, sha256: '1'.repeat(64) }]), authorization, 401],
      [ACCESS_GRANTS, '', 401], [ACCESS_GRANTS, 'Bearer ' + '2'.repeat(64), 401]
    ]) {
      const req = request('未解析的內容', { authorization: credential });
      const res = await worker.fetch(req, { ...ENV, ACCESS_GRANTS: config });
      assert.equal(res.status, status);
      assert.equal(req.bodyUsed, false);
      assert.equal(res.headers.get('cache-control'), 'no-store');
      if (status === 401) assert.equal(res.headers.get('www-authenticate'), 'Bearer');
    }
    assert.equal(upstream.length, 0);
  });

  test('模型輸出含主動內容、控制字元或工具指令時拒絕，錯誤不回顯原文', async () => {
    const cases = JSON.parse(readFileSync(new URL('../tests/fixtures/unsafe-output.json', import.meta.url)));
    for (const unsafe of cases) {
      const output = modelOutput(o => { o.metrics.items[3].value = unsafe; });
      reply = () => new Response(openaiReply(report(output)));
      assert.deepEqual(await rejected(await send(withTable())), { error: 'output_unsafe' });
    }
    reply = () => new Response(openaiReply('未通過驗證的原文'));
    assert.deepEqual(await rejected(await send(withTable())), { error: 'output_unparseable' });
  });

  test('授權異常或正式模式缺憑據時不得呼叫模型', async () => {
    for (const fields of [{ excluded_assets: 'A01' }, { expires_on: '2000-01-01' }, { excluded_assets: scope.authorized_scope.in_scope_assets }]) {
      const bundle = structuredClone(SYNTHETIC);
      Object.assign(bundle.scope.authorized_scope, fields);
      assert.equal((await send(request(JSON.stringify({ bundle })))).status, 400);
    }
    assert.equal((await send(withTable(), { ...ENV, PRODUCTION: 'true' })).status, 400);
    assert.equal((await send(withTable(), { ...ENV, PRODUCTION: 'typo' })).status, 503);
    assert.equal(upstream.length, 0);
  });

  test('正式代理缺帳本、無費率或輸入超限時不得外傳，跨服務額度拒絕回傳重試秒數', async () => {
    const bundle = structuredClone(SYNTHETIC);
    bundle.scope.authorized_scope.expires_on = '9999-12-31';
    const req = (preview = true) => request(JSON.stringify({ bundle, preview }));
    const env = { ...ENV, ...controls(), PRODUCTION: 'true', TRANSFER_POLICY: readFileSync(new URL('../tests/fixtures/transfer-policy.json', import.meta.url), 'utf8') };
    for (const bad of [{ USAGE_LEDGER: undefined }, { USAGE_POLICY: '{}' }, { MODEL: 'unknown' },
      { USAGE_LEDGER: { idFromName: () => 'x', get: () => ({ fetch: async () => Response.json({}) }) } }])
      assert.equal((await worker.fetch(req(), { ...env, ...bad })).status, 503);
    assert.equal((await worker.fetch(req(), { ...env, USAGE_POLICY: JSON.stringify({ ...policy, input_limit: 5 }) })).status, 413);
    env.USAGE_POLICY = JSON.stringify({ ...policy, service_minute: 1 });
    const preview = await (await worker.fetch(req(), env)).json();
    assert.equal(preview.reserve_nano_usd, 124000);
    env.TRANSFER_APPROVAL = JSON.stringify(approval(preview.sha256));
    const denied = await worker.fetch(req(false), env);
    assert.equal(denied.status, 429);
    assert.ok(Number(denied.headers.get('retry-after')) > 0);
    assert.equal((await worker.fetch(req(false), { ...env, USAGE_LEDGER: null })).status, 503);
    assert.equal(upstream.length, 0);
  });

  test('兩個代理爭同一核准只呼叫一次。上游逾時保留全額、釋放名額，成功時核銷實際用量', async () => {
    const { binding, db } = store();
    const bundle = structuredClone(SYNTHETIC);
    bundle.scope.authorized_scope.expires_on = '9999-12-31';
    const req = (preview = false) => request(JSON.stringify({ bundle, preview }));
    const env = { ...ENV, ...controls(), PRODUCTION: 'true', UPSTREAM_TIMEOUT_MS: '50', USAGE_LEDGER: binding,
      TRANSFER_POLICY: readFileSync(new URL('../tests/fixtures/transfer-policy.json', import.meta.url), 'utf8') };
    const { sha256 } = await (await worker.fetch(req(true), env)).json();
    const first = approval(sha256);
    env.TRANSFER_APPROVAL = JSON.stringify([first, approval(sha256)]);
    assert.equal((await worker.fetch(req(), env)).status, 403);
    const one = () => request(JSON.stringify({ bundle, approval_id: first.approval_id }));
    reply = hang;
    const results = await Promise.all([worker.fetch(one(), env), worker.fetch(one(), { ...env })]);
    assert.deepEqual(results.map(r => r.status).sort(), [403, 504]);
    assert.equal(upstream.length, 1);
    assert.equal((await worker.fetch(one(), env)).status, 403);
    assert.equal(db.prepare('SELECT cost FROM usage_log WHERE lease=0').get().cost, 124000);
    env.TRANSFER_APPROVAL = JSON.stringify(approval(sha256));
    reply = () => Response.json({ usage: { prompt_tokens: 11, completion_tokens: 5 } });
    assert.equal((await worker.fetch(req(), env)).status, 502);
    assert.equal(db.prepare('SELECT sum(cost) total FROM usage_log WHERE lease=0').get().total, 124026);
  });

  test('未核准、外傳目標更換及原始資料異動都不送出，兩種超限回覆皆拒絕', async () => {
    const bundle = structuredClone(SYNTHETIC);
    bundle.scope.authorized_scope.expires_on = '9999-12-31';
    bundle.scope.organization = 'PRIVATE-MARKER';
    const req = (preview = false) => request(JSON.stringify({ bundle, preview }));
    assert.equal((await worker.fetch(req(true), { ...ENV, SYNTHETIC_SHA256: demoHash(bundle) })).status, 400);
    const env = { ...ENV, ...controls(), PRODUCTION: 'true', TRANSFER_POLICY: readFileSync(new URL('../tests/fixtures/transfer-policy.json', import.meta.url), 'utf8') };
    for (const bad of [ENV, { ...env, TRANSFER_POLICY: '{}' }, { ...env, PROVIDER: 'anthropic' }, { ...env, BASE_URL: 'https://example.org' }])
      assert.equal((await worker.fetch(req(), bad)).status, 403);
    const { sha256, user } = await (await worker.fetch(req(true), env)).json();
    assert.match(user, /Host-A1/);
    assert.doesNotMatch(user, /PRIVATE-MARKER|vpn-gw-01|old-test\.northwind/);
    env.TRANSFER_APPROVAL = JSON.stringify(approval(sha256));
    const narrowed = (permissions, references = grant.references) => ({
      ...env, ACCESS_GRANTS: JSON.stringify([{ ...grant, permissions, references }])
    });
    assert.equal((await worker.fetch(req(true), narrowed(['preview']))).status, 200);
    assert.equal((await worker.fetch(req(), narrowed(['preview']))).status, 403);
    assert.equal((await worker.fetch(req(true), narrowed(['analyze']))).status, 403);
    assert.equal((await worker.fetch(req(), narrowed(['demo']))).status, 403);
    assert.equal((await worker.fetch(req(), narrowed(['analyze'], ['OTHER']))).status, 403);
    assert.equal((await worker.fetch(req(true), narrowed(['preview'], []))).status, 403);
    const other = { ...narrowed(['analyze']), PRODUCTION: 'false', SYNTHETIC_SHA256: demoHash(bundle) };
    assert.equal((await worker.fetch(req(), other)).status, 403);
    assert.equal((await worker.fetch(req('true'), env)).status, 400);
    bundle.scope.organization += '-2';
    assert.equal((await worker.fetch(req(), env)).status, 403);
    bundle.scope.organization = 'PRIVATE-MARKER';
    assert.equal(upstream.length, 0);
    for (const raw of ['x'.repeat(1048577), 'api_key=PRIVATE-MARKER']) {
      env.TRANSFER_APPROVAL = JSON.stringify(approval(sha256));
      reply = () => new Response(raw);
      const res = await worker.fetch(req(), env);
      assert.equal(res.status, 502);
      assert.doesNotMatch(await res.text(), /PRIVATE-MARKER/);
      assert.doesNotMatch(upstream.at(-1)[1].body, /PRIVATE-MARKER|vpn-gw-01|old-test\.northwind/);
    }
    assert.equal(upstream.length, 2);
    const scores = sentTable(upstream[0]);
    assert.equal(scores.findings[0].score, 86);
    const output = limitedOutput();
    output.executive_summary.text = '依本機計分，待人工核對';
    output.exposure_priorities.items = scores.findings.map(row =>
      ({ ...row, asset_name: 'Host-' + row.asset_id, confidence: '低' }));
    const envelope = JSON.parse(openaiReply(report(output)));
    envelope.extra = '不可回傳的欄位';
    reply = () => Response.json(envelope);
    env.TRANSFER_APPROVAL = JSON.stringify(approval(sha256));
    const success = await worker.fetch(req(), narrowed(['analyze']));
    assert.equal(success.status, 200);
    assert.deepEqual(await success.json(), { output });
    assert.equal(success.headers.get('x-content-type-options'), 'nosniff');
    assert.ok(!upstream.at(-1)[1].headers.authorization.includes(authorization));
    assert.equal((await worker.fetch(req(), env)).status, 403);
    env.TRANSFER_APPROVAL = JSON.stringify(approval(sha256));
    envelope.choices[0].message.tool_calls = [{ name: 'TEST_ONLY' }];
    assert.deepEqual(await rejected(await worker.fetch(req(), env)), { error: 'output_unsafe' });
  });

  test('企業登入、職責分離、撤銷、報告發布、稽核與保存期限', async () => {
    const { binding, db, ledger } = store();
    const bundle = structuredClone(SYNTHETIC);
    bundle.scope.authorized_scope.expires_on = '9999-12-31';
    bundle.scope.organization = 'PRIVATE-MARKER';
    const { privateKey, publicKey } = await crypto.subtle.generateKey({
      name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1,0,1]), hash: 'SHA-256'
    }, true, ['sign', 'verify']);
    const reference = grant.references[0];
    const identity = { issuer: 'https://issuer.example', audience: 'proxy', revoked: ['old'],
      keys: [{ ...await crypto.subtle.exportKey('jwk', publicKey), kid: 'current' }],
      members: ['analyst', 'approver', 'viewer', 'auditor', 'admin'].map(role => ({
        sub: role + '-PRIVATE', role, references: [reference]
      })) };
    const env = { ...ENV, ...controls(), USAGE_LEDGER: binding, PRODUCTION: 'true',
      TRANSFER_POLICY: readFileSync(new URL('../tests/fixtures/transfer-policy.json', import.meta.url), 'utf8') };
    const encode = v => Buffer.from(JSON.stringify(v)).toString('base64url');
    const call = async (role, body, overrides = {}, corrupt = false) => {
      const now = Math.floor(Date.now() / 1000);
      const value = encode({ alg: 'RS256', kid: 'current', typ: 'at+jwt' }) + '.' + encode({
        sub: role + '-PRIVATE', iss: identity.issuer, aud: identity.audience, iat: now, exp: now + 60,
        jti: 'new', amr: ['mfa'], scope: 'analysis', ...overrides
      });
      const signature = await crypto.subtle.sign(privateKey.algorithm.name, privateKey, Buffer.from(value));
      const token = value + '.' + Buffer.from(signature).toString('base64url') + (corrupt ? 'x' : '');
      return worker.fetch(request(JSON.stringify(body), { authorization: 'Bearer ' + token }),
        { ...env, IDENTITY_POLICY: JSON.stringify(identity) });
    };
    const preview = { bundle, preview: true };
    assert.equal((await worker.fetch(request(JSON.stringify(preview)), { ...env, IDENTITY_POLICY: '{}' })).status, 503);
    for (const claims of [{ amr: [] }, { jti: 'old' }, { exp: 1 }, { aud: 'other' }, { iss: 'other' }, { scope: '' }])
      assert.equal((await call('analyst', preview, claims)).status, 401);
    assert.equal((await call('analyst', preview, {}, true)).status, 401);
    assert.equal((await call('viewer', preview)).status, 403);
    const { approval_id, sha256 } = await (await call('analyst', preview)).json();
    const approve = { bundle, action: 'approve', approval_id, sha256 };
    assert.equal((await call('analyst', approve)).status, 403);
    identity.members[0].role = 'approver';
    assert.equal((await call('analyst', approve)).status, 403);
    identity.members[0].role = 'analyst';
    assert.equal((await call('approver', { ...approve, sha256: 'wrong' })).status, 403);
    assert.equal((await call('approver', approve)).status, 200);
    assert.equal((await call('approver', { ...approve, action: 'revoke' })).status, 200);
    assert.equal((await call('analyst', { bundle, approval_id })).status, 403);
    assert.equal(upstream.length, 0);
    const next = await (await call('analyst', preview)).json();
    assert.equal((await call('approver', { ...approve, approval_id: next.approval_id })).status, 200);
    reply = (url, init) => {
      const output = limitedOutput();
      output.executive_summary.text = '依本機計分，待人工核對';
      output.exposure_priorities.items = sentTable([url, init]).findings.map(row =>
        ({ ...row, asset_name: 'Host-' + row.asset_id, confidence: '低' }));
      return new Response(openaiReply(report(output)));
    };
    const run = { bundle, approval_id: next.approval_id };
    const result = await (await call('analyst', run)).json();
    assert.ok(result.report_id);
    assert.equal((await call('analyst', run)).status, 403);
    assert.equal(upstream.length, 1);
    const view = { action: 'report', reference, id: result.report_id };
    assert.equal((await call('viewer', view)).status, 403);
    assert.equal((await call('approver', { ...view, action: 'review' })).status, 200);
    assert.equal((await call('approver', { ...view, action: 'publish' })).status, 200);
    assert.equal((await call('viewer', { ...view, reference: 'other' })).status, 403);
    assert.deepEqual((await (await call('viewer', view)).json()).output, result.output);
    assert.equal((await call('admin', view)).status, 403);
    assert.equal((await call('admin', { action: 'settings' })).status, 200);
    assert.equal((await call('analyst', { action: 'audit' })).status, 403);
    const { events } = await (await call('auditor', { action: 'audit' })).json();
    assert.doesNotMatch(JSON.stringify(events), /PRIVATE|Host-A1|Bearer|授權範圍/);
    for (const name of ['authenticated', 'policy_change', 'revoke', 'settle', 'publish'])
      assert.ok(events.some(row => row.event === name));
    const count = table => db.prepare('SELECT count(*) AS n FROM ' + table).get().n;
    ledger.retention.hold = true;
    ledger.clean(Date.now() + 181 * 86400000);
    assert.equal(count('reports'), 1);
    assert.equal(count('submissions'), 0);
    ledger.retention.hold = false;
    ledger.clean(Date.now() + 31 * 86400000);
    assert.equal(count('reports'), 0);
    assert.ok(count('audit') > 10);
    ledger.clean(Date.now() + 212 * 86400000);
    assert.equal(count('audit'), 1);
  });

  test('正式模式有憑據，仍拒絕模型自行宣告已授權', async () => {
    const bundle = structuredClone(SYNTHETIC);
    bundle.scope.authorized_scope.expires_on = '9999-12-31';
    const env = { ...ENV, ...controls(), PRODUCTION: 'true', TRANSFER_POLICY: readFileSync(new URL('../tests/fixtures/transfer-policy.json', import.meta.url), 'utf8') };
    const preview = await send(request(JSON.stringify({ bundle, preview: true })), env);
    const { sha256 } = await preview.json();
    assert.equal(upstream.length, 0);
    const output = limitedOutput();
    output.exposure_priorities.items = [];
    output.validation_plan.items = [{ ...FIXTURE.validation_plan.items[0], authorization_status: '已授權', scope_exclusions: ['R1'] }];
    delete bundle.vulnerabilities;
    const changed = await send(request(JSON.stringify({ bundle })), { ...env, TRANSFER_APPROVAL: JSON.stringify(approval(sha256)) });
    assert.equal(changed.status, 403);
    const current = await send(request(JSON.stringify({ bundle, preview: true })), env);
    reply = () => new Response(openaiReply(report(output)));
    const res = await send(request(JSON.stringify({ bundle })), { ...env, TRANSFER_APPROVAL: JSON.stringify(approval((await current.json()).sha256)) });
    assert.deepEqual(await rejected(res), { error: 'output_inconsistent' });
    assert.equal(upstream.length, 1);
  });

  const withTable = () => request(JSON.stringify({ bundle: SYNTHETIC }));
  const rejected = async (r) => { assert.equal(r.status, 502); assert.equal(r.headers.get('access-control-allow-origin'), ORIGIN); return JSON.parse(await r.text()); };

  test('模型輸出：priority 與 score 跟分數表不同時回 502，僅回傳錯誤代號（#247）', async () => {
    const content = openaiReply(report(modelOutput(F001_P2)));
    reply = () => new Response(content, { status: 200 });
    const body = await rejected(await send(withTable()));
    assert.deepEqual(body, { error: 'score_table_mismatch' });
  });

  test('模型輸出：合格且跟分數表一致時，狀態碼與內容都跟上游逐字相同（OpenAI 相容與 Anthropic，#247）', async () => {
    for (const [env, content] of [[ENV, openaiReply(report())], [ANTHROPIC, anthropicReply(report())]]) {
      reply = () => new Response(content, { status: 200 });
      const r = await send(withTable(), env);
      assert.equal(r.status, 200, env.PROVIDER);
      assert.equal(await r.text(), content, env.PROVIDER);
    }
  });

  test('模型輸出：Anthropic 的回覆裡 finding_id 不在分數表時回 502（#247）', async () => {
    // 多一項 F099（P1／70，跟門檻一致），它不在分數表裡。
    // 文字分成兩個 text 區塊，中間夾一個不是文字的區塊：代理把 text 區塊接起來再取 JSON。
    // 最後還有一個不是 text、卻帶著 text 欄位的區塊（內容是一致的 JSON）：只接 type 是 text 的區塊，所以它不算
    const withExtra = modelOutput(o => o.exposure_priorities.items.push({ ...structuredClone(item(o, 'F009')), finding_id: 'F099', priority: 'P1', score: 70 }));
    const text = report(withExtra);
    const cut = text.indexOf('```json');
    const content = JSON.stringify({ content: [{ type: 'text', text: text.slice(0, cut) }, { type: 'tool_use', id: 't1', name: 'x', input: {} },
      { type: 'text', text: text.slice(cut) }, { type: 'tool_result', text: `\n\n${jsonBlock()}` }], stop_reason: 'end_turn' });
    reply = () => new Response(content, { status: 200 });
    const body = await rejected(await send(withTable(), ANTHROPIC));
    assert.deepEqual(body, { error: 'score_table_mismatch' });
  });

  test('模型輸出：回覆裡有兩個 ```json 區塊時，取最後一個（#247）', async () => {
    const wrong = modelOutput(F001_P2);
    // 前面的區塊不一致、最後的一致：照常轉回
    let content = openaiReply(`${jsonBlock(wrong)}\n\n${report()}`);
    reply = () => new Response(content, { status: 200 });
    let r = await send(withTable());
    assert.equal(r.status, 200);
    assert.equal(await r.text(), content);
    // 前面的區塊一致、最後的不一致：回 502
    content = openaiReply(`${jsonBlock()}\n\n${report(wrong)}`);
    r = await send(withTable());
    assert.equal((await rejected(r)).error, 'score_table_mismatch');
  });

  test('模型輸出：沒標語言、標大寫 JSON、結尾的 ``` 有縮排的區塊也算 JSON 區塊（#247 審查）', async () => {
    const output = JSON.stringify(modelOutput());
    for (const [name, text] of [['沒標語言', `報告\n\n\`\`\`\n${output}\n\`\`\``], ['大寫 JSON', `報告\n\n\`\`\`JSON\n${output}\n\`\`\``],
                                ['結尾有縮排', `報告\n\n  \`\`\`json  \n${output}\n   \`\`\`  `]]) {
      const content = openaiReply(text);
      reply = () => new Response(content, { status: 200 });
      const r = await send(withTable());
      assert.equal(r.status, 200, name);
      assert.equal(await r.text(), content, name);
    }
  });

  test('模型輸出：標別的語言的區塊不算 JSON 區塊，JSON 區塊後面接 ```text 也照樣取到 JSON（#247 審查）', async () => {
    // 不一致的 JSON 區塊後面接一個 ```text 區塊：取到的是 JSON 區塊，回 502 的 score_table_mismatch（不是 output_unparseable）
    const content = openaiReply(`${report(modelOutput(F001_P2))}\n\n\`\`\`text\n本分析由語言模型整理。\n\`\`\``);
    reply = () => new Response(content, { status: 200 });
    assert.equal((await rejected(await send(withTable()))).error, 'score_table_mismatch');
  });

  test('模型輸出：不符合 output-schema.json 時回 502 的 output_schema_invalid，不附模型原文（#252）', async () => {
    // 訊息的字面值同 scripts/audit-regressions.test.mjs（刪掉門檻）
    const content = openaiReply(report(modelOutput(o => { delete o.exposure_priorities.thresholds; })));
    reply = () => new Response(content, { status: 200 });
    assert.deepEqual(await rejected(await send(withTable())),
      { error: 'output_schema_invalid' });
  });

  test('模型輸出：符合 schema 但內容不一致時回 502 的 output_inconsistent，不附診斷文字，同時跟分數表不符也只回這一項（#252、#275）', async () => {
    // 訊息的字面值同 tests/fixtures/consistency-cases.json 的「分數 0 卻標 P1（有門檻）」：第 1 項（F009）分數改成 0、仍標 P1。
    // 分數表裡 F009 是 P1／72.5（最後一行斷言確認；示範快照 examples/demo-snapshot.txt 第 3 行的 mes-srv-01），所以這份輸出也跟分數表不符；輸出判定只回第一個失敗
    const content = openaiReply(report(modelOutput(o => { item(o, 'F009').score = 0; })));
    reply = () => new Response(content, { status: 200 });
    assert.deepEqual(await rejected(await send(withTable())),
      { error: 'output_inconsistent' });
    const f009 = sentTable(upstream[0]).findings.find(f => f.finding_id === 'F009');
    assert.deepEqual([f009.priority, f009.score], ['P1', 72.5]);
  });

  test('模型輸出：依序檢查 schema → 內容一致性 → 分數表，只回報第一個不合格的（#252）', async () => {
    // schema 與內容一致性都不合格（刪掉必填的 human_review_points；F009 分數 0 卻標 P1）：只回 schema。
    // 不用「刪掉門檻」：沒有門檻時內容一致性不比對分數與分級，兩項就不會同時不合格
    let content = openaiReply(report(modelOutput(o => { delete o.human_review_points; item(o, 'F009').score = 0; })));
    reply = () => new Response(content, { status: 200 });
    assert.deepEqual(await rejected(await send(withTable())),
      { error: 'output_schema_invalid' });
    // 內容一致性與分數表都不合格（F009 分數 0 卻標 P1，分數表是 P1／72.5）：只回內容一致性
    content = openaiReply(report(modelOutput(o => { item(o, 'F009').score = 0; })));
    assert.equal((await rejected(await send(withTable()))).error, 'output_inconsistent');
  });

  test('模型輸出：沒有型別限制的欄位巢狀很深但合格，照常轉回，不讓 Worker 回執行錯誤（#252 審查、#281）', async () => {
    // metrics.items[].value 在 schema 裡沒有型別限制。#281 之前，5000 層的陣列會讓遞迴的 schema 驗證超過呼叫堆疊；
    // 現在陣列沒有 items 限制時不逐項檢查，判定通過。JSON.stringify 一樣是遞迴的，這裡直接用字串組出那一段，不然先出錯的是測試自己
    const json = JSON.stringify(modelOutput(o => { o.metrics.items[3].value = '__DEEP__'; })).replace('"__DEEP__"', '['.repeat(5000) + ']'.repeat(5000));
    const content = openaiReply(`## 曝險優先序\n\n報告本文。\n\n\`\`\`json\n${json}\n\`\`\``);
    reply = () => new Response(content, { status: 200 });
    const r = await send(withTable());
    assert.equal(r.status, 200);
    assert.equal(await r.text(), content);
  });

  test('模型輸出：取不到文字、找不到或解析不了 JSON 時回 502 的 output_unparseable，不放行（#247）', async () => {
    const cases = [
      ['上游回應不是 JSON', ENV, '分析結果'],
      ['沒有 choices', ENV, JSON.stringify({ id: 'x' })],
      ['message.content 不是字串', ENV, JSON.stringify({ choices: [{ message: { content: null }, finish_reason: 'stop' }] })],
      ['沒有 ```json 區塊', ENV, openaiReply('## 報告\n\n只有本文，沒有 JSON。')],
      ['```json 區塊解析不了', ENV, openaiReply('## 報告\n\n```json\n{ "exposure_priorities": \n```')],
      ['Anthropic 沒有 text 區塊', ANTHROPIC, JSON.stringify({ content: [{ type: 'tool_use', id: 't1', name: 'x', input: {} }], stop_reason: 'end_turn' })]
    ];
    for (const [name, env, content] of cases) {
      reply = () => new Response(content, { status: 200 });
      assert.deepEqual(await rejected(await send(withTable(), env)), { error: 'output_unparseable' }, name);
    }
  });

  test('模型輸出：回覆不完整時回 502 的 output_incomplete，不拿截斷的內容對照；正常結束、缺值與不認得的值照常轉回（#247、#276）', async () => {
    // JSON 區塊本身合格且一致，只有結束原因不同。清單由共用案例 tests/fixtures/incomplete-cases.json 守住，
    // Python 核心的 INCOMPLETE／require_complete 讀同一份（tests/python/test_analysis_workflow.py 的 SharedIncompleteCasesTest）
    const cases = JSON.parse(readFileSync(new URL('../tests/fixtures/incomplete-cases.json', import.meta.url), 'utf8'));
    const interfaces = [['chat_completions', ENV, openaiReply], ['anthropic', ANTHROPIC, anthropicReply]];
    for (const [api, env, replyWith] of interfaces) {
      for (const finish of cases[api].incomplete) {
        const content = replyWith(report(), finish);
        reply = () => new Response(content, { status: 200 });
        assert.deepEqual(await rejected(await send(withTable(), env)), { error: 'output_incomplete' }, `${api} ${finish}`);
      }
      for (const finish of cases[api].pass) {
        const content = replyWith(report(), finish);
        reply = () => new Response(content, { status: 200 });
        const r = await send(withTable(), env);
        assert.equal(r.status, 200, `${api} ${finish}`);
        assert.equal(await r.text(), content, `${api} ${finish}`);
      }
    }
  });

  test('模型輸出：沒附分數表（缺弱點）時不對照分數表，但照樣檢查 schema 與內容一致性（#252）', async () => {
    const { vulnerabilities, ...bundle } = SYNTHETIC;
    const noTable = () => request(JSON.stringify({ bundle }));
    // 缺弱點時只能回傳降級報告
    let content = openaiReply(report(limitedOutput()));
    reply = () => new Response(content, { status: 200 });
    let r = await send(noTable());
    assert.equal(r.status, 200);
    assert.equal(await r.text(), content);
    content = openaiReply(report(modelOutput(F001_P2)));
    assert.equal((await rejected(await send(noTable()))).error, "output_inconsistent");
    // schema 不合格：502
    content = openaiReply(report(modelOutput(o => { delete o.exposure_priorities.thresholds; })));
    assert.equal((await rejected(await send(noTable()))).error, 'output_schema_invalid');
    // 內容不一致：502
    content = openaiReply(report(modelOutput(o => { item(o, 'F009').score = 0; })));
    assert.equal((await rejected(await send(noTable()))).error, 'output_inconsistent');
    // 找不到 JSON：502
    content = openaiReply('## 報告\n\n沒有 JSON 區塊。');
    assert.equal((await rejected(await send(noTable()))).error, 'output_unparseable');
  });

  // 參數名稱依各供應商的官方文件（OpenAI、xAI：max_completion_tokens；GLM、DeepSeek、Anthropic：max_tokens）；
  // Gemini 的 OpenAI 相容端點官方未說明，照 #151 的預設用 max_tokens，列為待驗證
  const OUTPUT_PARAM = { openai: 'max_completion_tokens', xai: 'max_completion_tokens', glm: 'max_tokens', deepseek: 'max_tokens', gemini: 'max_tokens', anthropic: 'max_tokens' };
  for (const [provider, param] of Object.entries(OUTPUT_PARAM)) {
    test(`輸出上限：PROVIDER=${provider} 帶 ${param}，沒設 MAX_OUTPUT_TOKENS 時是 8000，設成 1234 時是 1234`, async () => {
      for (const [extra, expected] of [[{}, 8000], [{ MAX_OUTPUT_TOKENS: '1234' }, 1234]]) {
        upstream = [];
        const r = await send(request(JSON.stringify({ bundle: { scope } })), { ...ENV, PROVIDER: provider, ...extra });
        assert.equal(r.status, 200);
        const sent = JSON.parse(upstream[0][1].body);
        assert.equal(sent[param], expected);
        const other = param === 'max_tokens' ? 'max_completion_tokens' : 'max_tokens';
        assert.equal(other in sent, false, `不應同時送 ${other}`);
      }
    });
  }

  // Node 的 AbortSignal.timeout 計時器不會讓事件迴圈保持運作（Node 22、24 實測），只剩它時 node:test 會判定測試卡住；
  // 假上游等待期間另放一個計時器撐住事件迴圈，中止時清掉（Workers 在等 fetch 時本來就讓請求存活）
  // 沒有 signal 就不撐（測試會因為卡住而失敗）；每條測試結束後清掉剩下的，不讓它留著讓行程結束不了
  const keepAlives = new Set();
  afterEach(() => { for (const t of keepAlives) clearInterval(t); keepAlives.clear(); });
  const untilAbort = (signal, onAbort) => {
    if (!signal) return;
    const keepAlive = setInterval(() => {}, 1000); keepAlives.add(keepAlive);
    signal.addEventListener('abort', () => { clearInterval(keepAlive); onAbort(signal.reason); });
  };
  // 假上游永遠不回應，但遵守 signal：中止時以 signal.reason 拒絕（和真的 fetch 一樣）
  const hang = (url, init) => new Promise((_, reject) => untilAbort(init.signal, reject));
  test('上游逾時：上游不回應、UPSTREAM_TIMEOUT_MS=50 時回 504', { timeout: 2000 }, async () => {
    reply = hang;
    const r = await send(request(JSON.stringify({ bundle: { scope } })), { ...ENV, UPSTREAM_TIMEOUT_MS: '50' });
    assert.equal(r.status, 504);
    assert.equal(upstream.length, 1);
  });

  test('上游逾時：上游回了 200 的標頭、回應內容卻一直不結束時，也回 504，不轉發讀到一半的內容', { timeout: 2000 }, async () => {
    reply = (url, init) => new Response(new ReadableStream({ start(c) {
      c.enqueue(new TextEncoder().encode('{"partial":'));
      untilAbort(init.signal, (reason) => c.error(reason));
    } }), { status: 200 });
    const r = await send(request(JSON.stringify({ bundle: { scope } })), { ...ENV, UPSTREAM_TIMEOUT_MS: '50' });
    assert.equal(r.status, 504);
    assert.equal((await r.text()).includes('partial'), false);
  });

  test('上游錯誤：上游回 401 時回 502，回應不含上游的回應內容', async () => {
    reply = () => new Response('{"error":"UPSTREAM-SECRET-MARKER"}', { status: 401 });
    const r = await send(request(JSON.stringify({ bundle: { scope } })));
    assert.equal(r.status, 502);
    assert.equal((await r.text()).includes('UPSTREAM-SECRET-MARKER'), false);
  });

  test('上游錯誤：呼叫上游時拋出例外就回 502，回應不含例外訊息', async () => {
    reply = () => { throw new TypeError('EXCEPTION-SECRET-MARKER'); };
    const r = await send(request(JSON.stringify({ bundle: { scope } })));
    assert.equal(r.status, 502);
    assert.equal((await r.text()).includes('EXCEPTION-SECRET-MARKER'), false);
  });

  test('上游錯誤：上游回 200 時，回應內容與上游相同', async () => {
    const content = openaiReply(report(limitedOutput())); // 合格的模型輸出（#252）
    reply = () => new Response(content, { status: 200 });
    const r = await send(request(JSON.stringify({ bundle: { scope } })));
    assert.equal(r.status, 200);
    assert.equal(await r.text(), content);
  });

  // 設定不完整或不合格：[說明, env, 回應要提到的變數]
  const without = (key) => { const env = { ...ENV }; delete env[key]; return env; };
  const BAD_CONFIG = [
    ['沒設 ALLOWED_ORIGIN', without('ALLOWED_ORIGIN'), 'ALLOWED_ORIGIN'],
    ['ALLOWED_ORIGIN 是空字串', { ...ENV, ALLOWED_ORIGIN: '' }, 'ALLOWED_ORIGIN'],
    ['沒設 MODEL', without('MODEL'), 'MODEL'],
    ['沒設 PROVIDER_API_KEY', without('PROVIDER_API_KEY'), 'PROVIDER_API_KEY'],
    ['PROVIDER=unknown 又沒有 BASE_URL', { ...ENV, PROVIDER: 'unknown' }, 'PROVIDER'],
    ['PROVIDER=toString（物件原型上的名稱）又沒有 BASE_URL', { ...ENV, PROVIDER: 'toString' }, 'PROVIDER'],
    ...['abc', '0', '-5', '1.5'].flatMap(v => [
      [`MAX_OUTPUT_TOKENS=${v}`, { ...ENV, MAX_OUTPUT_TOKENS: v }, 'MAX_OUTPUT_TOKENS'],
      [`UPSTREAM_TIMEOUT_MS=${v}`, { ...ENV, UPSTREAM_TIMEOUT_MS: v }, 'UPSTREAM_TIMEOUT_MS']
    ]),
    // 計時器上限是 2^31-1 毫秒，超過時 Node 會改成 1 毫秒（實測），每次都會立刻逾時
    ['UPSTREAM_TIMEOUT_MS=2147483648（超過計時器上限）', { ...ENV, UPSTREAM_TIMEOUT_MS: '2147483648' }, 'UPSTREAM_TIMEOUT_MS']
  ];
  for (const [name, env, key] of BAD_CONFIG) {
    test(`設定不完整：${name} 時，POST 與 OPTIONS 都回 500 並說明 ${key}，不呼叫上游`, async () => {
      for (const method of ['POST', 'OPTIONS']) {
        // 來源故意用不符的：設定不完整要先拒絕，不能因為沒設 ALLOWED_ORIGIN 就放行
        const r = await send(request(method === 'POST' ? JSON.stringify({ bundle: { scope } }) : null, { origin: 'https://evil.example' }, method), env);
        assert.equal(r.status, 500, method);
        assert.ok((await r.text()).includes(key), method);
      }
      assert.equal(upstream.length, 0);
    });
  }

  test('來源檢查：設定完整、origin 不等於 ALLOWED_ORIGIN 時回 403，不呼叫上游', async () => {
    const r = await send(request(JSON.stringify({ bundle: { scope } }), { origin: 'https://evil.example' }));
    assert.equal(r.status, 403);
    assert.equal(upstream.length, 0);
  });

  test('用戶端 IP：沒有 cf-connecting-ip 或是空字串時回 400，說明無法套用速率限制，不呼叫上游（#158）', async () => {
    const body = JSON.stringify({ bundle: { scope } });
    const missing = new Request('https://worker.example/api/analyze', { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN }, body });
    for (const [label, req] of [['沒有標頭', missing], ['空字串', request(body, { 'cf-connecting-ip': '' })]]) {
      const r = await send(req);
      assert.equal(r.status, 400, label);
      assert.match(await r.text(), /cf-connecting-ip/, label);
    }
    assert.equal(upstream.length, 0);
  });

  test('用戶端 IP：OPTIONS 不帶 cf-connecting-ip 照舊回 CORS 標頭（#158）', async () => {
    const r = await send(new Request('https://worker.example/api/analyze', { method: 'OPTIONS', headers: { origin: ORIGIN } }));
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('access-control-allow-origin'), ORIGIN);
  });

  test('速率限制：同一個 IP 一分鐘內第 6 次回 429，不呼叫上游；換一個 IP 照常送出（#158）', async () => {
    const body = JSON.stringify({ bundle: { scope } });
    const statuses = [];
    for (let i = 0; i < 6; i++) statuses.push((await send(request(body, { 'cf-connecting-ip': '192.0.2.250' }))).status);
    assert.deepEqual(statuses, [200, 200, 200, 200, 200, 429]);
    assert.equal(upstream.length, 5);
    assert.equal((await send(request(body, { 'cf-connecting-ip': '192.0.2.251' }))).status, 200);
  });

  test('設定完整：PROVIDER 不在預設清單、但有 BASE_URL 時照常送往 BASE_URL', async () => {
    const r = await send(request(JSON.stringify({ bundle: { scope } })), { ...ENV, PROVIDER: 'custom', BASE_URL: 'https://llm.example/v1' });
    assert.equal(r.status, 200);
    assert.equal(upstream[0][0], 'https://llm.example/v1/chat/completions');
  });

  test('設定完整：UPSTREAM_TIMEOUT_MS 剛好 2147483647（計時器上限）時照常送往上游', async () => {
    const r = await send(request(JSON.stringify({ bundle: { scope } })), { ...ENV, UPSTREAM_TIMEOUT_MS: '2147483647' });
    assert.equal(r.status, 200);
    assert.equal(upstream.length, 1);
  });

  test('設定完整：選用的數值是空字串時等於沒設定，用預設值', async () => {
    const r = await send(request(JSON.stringify({ bundle: { scope } })), { ...ENV, MAX_OUTPUT_TOKENS: '', UPSTREAM_TIMEOUT_MS: '' });
    assert.equal(r.status, 200);
    assert.equal(JSON.parse(upstream[0][1].body).max_completion_tokens, 8000);
  });
});
