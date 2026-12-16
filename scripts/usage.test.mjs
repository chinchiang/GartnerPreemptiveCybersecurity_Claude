// usage.test.mjs — 正式代理的持久化、併發、核准與費用邊界
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { approval, policy, store } from '../tests/ledger.mjs';
import { usageConfig, measuredUsage, ledgerCall, UsageLedger } from '../backend/usage.js';

const now = Date.UTC(2026, 0, 31, 23, 59, 30);
function command(overrides = {}, at = now) {
  return { ...usageConfig(JSON.stringify({ ...policy, ...overrides }), 'openai', 'test-model', 8000),
    action: 'reserve', subject: 'test-service', hash: 'digest', ip: 'ip1', id: crypto.randomUUID(),
    approval: approval('digest', at), timeout: 10000 };
}

test('送審滿十五分鐘即失效，法律保留不延長核准且拒絕錯誤保存設定', () => {
  const { storage } = store();
  assert.throws(() => new UsageLedger({ storage }, { RETENTION_POLICY: '{"hold":true}' }));
  const ledger = new UsageLedger({ storage }, { RETENTION_POLICY: '{"hold":true,"reports":2,"audit":3}' });
  const q = { ...command(), enterprise: true, action: 'submit' };
  const { submission } = ledger.apply(q, now);
  assert.equal(submission, q.id);
  const review = { ...q, action: 'approve', subject: 'other', submission };
  assert.equal(ledger.apply({ ...review, hash: 'changed' }, now).status, 403);
  assert.equal(ledger.apply(review, now + 899999).status, 200);
  assert.equal(ledger.apply({ ...q, action: 'reserve', submission }, now + 900000).status, 403);
});

test('共用費率與預算上限，不接受未知、重複、零值或不安全的數字', () => {
  assert.equal(command().hold, 124000);
  for (const bad of [{ prices: [] }, { prices: policy.prices.concat(policy.prices) }, { service_day: 0 },
    { day_budget: '1' }, { warn_percent: 101 }, { output_limit: 7999 }, { input_limit: Number.MAX_SAFE_INTEGER }])
    assert.throws(() => command(bad));
  assert.deepEqual(measuredUsage('{"usage":{"input_tokens":15,"output_tokens":2}}', 'anthropic'), { input: 15, output: 2 });
  assert.deepEqual(measuredUsage('{"usage":{"prompt_tokens":5,"completion_tokens":3}}', 'openai'), { input: 5, output: 3 });
  for (const bad of ['{}', null, 'malformed', '{"usage":{"prompt_tokens":1,"completion_tokens":-2}}',
    '{"usage":{"prompt_tokens":1,"completion_tokens":2,"total_tokens":7}}']) assert.equal(measuredUsage(bad, 'openai'), null);
});

test('跨執行個體的同時請求只可用同一核准一次，重啟也不得重送', async () => {
  const { binding, storage } = store();
  const q = command({}, Date.now());
  const results = await Promise.all(Array.from({ length: 20 }, () =>
    ledgerCall({ USAGE_LEDGER: binding }, { ...q, id: crypto.randomUUID() })));
  assert.equal(results.filter(r => r.status === 200).length, 1);
  assert.equal(results.filter(r => r.status === 403).length, 19);
  assert.equal(new UsageLedger({ storage }).apply(q, Date.now()).status, 403);
});

test('服務切換 IP、組織與全域限制獨立計數，時間窗到期自動清除', () => {
  for (const key of ['service_minute', 'org_minute', 'global_minute', 'ip_minute']) {
    const { ledger } = store();
    const q = { ...command({ [key]: 1 }), action: 'preview' };
    assert.equal(ledger.apply(q, now).status, 200);
    if (key !== 'ip_minute') q.ip = 'ip2';
    if (key !== 'service_minute') q.subject = 'other';
    if (key === 'global_minute') q.p.organization = 'other';
    assert.deepEqual(ledger.apply(q, now + 1000), { status: 429, retry: 59 });
    assert.equal(ledger.apply(q, now + 60000).status, 200);
  }
});

test('錯誤身分、撤銷、過期及變更內容一律拒絕，不會占用額度', () => {
  const { ledger, db } = store();
  for (const fields of [{ subject: 'other' }, { approved_by: 'test-service' }, { expires_at: now },
    { issued_at: now + 1 }, { expires_at: now + 900001 }, { request_hash: 'other' },
    { model: 'other' }, { provider: 'other' }, { policy_version: 'other' }, { status: 'pending' }]) {
    const q = command();
    Object.assign(q.approval, fields);
    assert.equal(ledger.apply(q, now).status, 403);
  }
  const q = command();
  q.approval.status = 'revoked';
  assert.equal(ledger.apply(q, now).status, 403);
  q.approval.status = 'approved';
  assert.equal(ledger.apply(q, now).status, 403);
  assert.equal(db.prepare('SELECT count(*) n FROM usage_log').get().n, 0);
});

test('限額、核銷差額、用量未知、告警及跨月歸戶', () => {
  for (const key of ['day_budget', 'month_budget']) {
    const { ledger, db } = store();
    const q = command({ [key]: 124020 });
    assert.equal(ledger.apply(q, now).warning, true);
    const next = command({ [key]: 124020 });
    assert.deepEqual(ledger.apply(next, now), { status: 429, retry: 30 });
    const settle = { action: 'settle', id: q.id, usage: { input: 5, output: 4 } };
    assert.equal(ledger.apply(settle, now).cost, 17);
    assert.equal(ledger.apply(settle, now).status, 409);
    assert.equal(ledger.apply(next, now).status, 200);
    assert.equal(ledger.apply({ action: 'settle', id: next.id, usage: null }, now).cost, 124000);
    assert.equal(ledger.apply(command({ [key]: 124020 }), now + 30000).status, 200);
    ledger.clean(now + 33 * 86400000);
    for (const name of ['approvals', 'hits', 'usage_log']) assert.equal(db.prepare('SELECT count(*) n FROM ' + name).get().n, 0);
  }
});

test('併發槽逾期可回收，未核銷金額及服務每日上限仍保留', () => {
  const { ledger } = store();
  assert.equal(ledger.apply(command(), now).status, 200);
  assert.equal(ledger.apply(command({ concurrent: 1 }), now).status, 429);
  assert.equal(ledger.apply(command({ service_day: 1 }), now + 16000).status, 429);
  assert.equal(ledger.apply(command({ day_budget: 124000 }), now + 16000).status, 429);
  assert.equal(ledger.apply(command({ concurrent: 1 }), now + 16000).status, 200);
});

test('不同核准同時爭取最後一筆額度，僅一筆成功', async () => {
  const { binding } = store();
  const results = await Promise.all(Array.from({ length: 8 }, () =>
    ledgerCall({ USAGE_LEDGER: binding }, command({ day_budget: 124000, concurrent: 10 }, Date.now()))));
  assert.equal(results.filter(r => r.status === 200).length, 1);
  assert.equal(results.filter(r => r.status === 429).length, 7);
});
