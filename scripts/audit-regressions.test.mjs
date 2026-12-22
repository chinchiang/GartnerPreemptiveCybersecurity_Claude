// audit-regressions.test.mjs — 審查發現的輸出、授權及逐筆缺值回歸案例。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { acceptanceResults, loadAcceptanceContext } from './acceptance.mjs';
import { outputProblems } from './output-verdict.mjs';
import { fileURLToPath } from 'node:url';
const context = loadAcceptanceContext(fileURLToPath(new URL('..', import.meta.url)));
const fixture = () => JSON.parse(readFileSync(new URL('../examples/acceptance-fixture.json', import.meta.url)));
const demo = createRequire(import.meta.url)('../assets/demo.js');
const ctx = { window: {} }; vm.runInNewContext(readFileSync(new URL('../data/case.js', import.meta.url), 'utf8'), ctx);
test('不合法的巢狀輸出及空聲明不再被驗收放行，null 也能回報失敗', () => {
  for (const change of [o => o.exposure_priorities.items[0].score = '錯誤', o => o.exposure_priorities.items[0].score = 10000, o => o.exposure_priorities.confidence = '未知', o => o.exposure_priorities.requires_human = 'false', o => o.meta.disclaimer = '']) {
    const o = fixture(); change(o);
    assert.ok(acceptanceResults(o, context).some(r => !r.pass));
  }
  assert.ok(acceptanceResults(null, context).some(r => !r.pass));
});
test('輸出 schema 驗證拒絕未知規則', () => assert.throws(() => outputProblems({}, { notSupported: true }), /不支援/));
test('所有授權旗標組合：摘要只建議執行已授權且實際存在的計畫', () => {
  for (const active of [false, true]) for (const external of [false, true]) {
    const data = structuredClone(ctx.window.CASE_DATA);
    Object.assign(data.scope.authorized_scope, { active_testing_authorized: active, external_scanning_authorized: external });
    const r = demo.analyze(data);
    assert.equal(r.summary.decisions.some(d => d.includes('依既有書面授權')), active && external);
  }
  const data = structuredClone(ctx.window.CASE_DATA); data.topology.edges = [];
  data.scope.authorized_scope.active_testing_authorized = true;
  assert.equal(demo.analyze(data).summary.decisions.some(d => d.includes('依既有書面授權')), false);
});
test('逐筆 EPSS／KEV 缺值採 CVSS 替代並下修資料齊備程度；0 與 false 是有效值', () => {
  const data = structuredClone(ctx.window.CASE_DATA);
  for (const v of data.vulnerabilities) { delete v.epss; delete v.epss_sim; delete v.kev; delete v.kev_sim; }
  const missing = demo.analyze(data);
  assert.ok(missing.findings.every(f => f.confidence === '中' && f.missing.includes('EPSS/KEV（改用 CVSS 近似）')));
  for (const v of data.vulnerabilities) { v.epss = 0; v.kev = false; }
  assert.ok(demo.analyze(data).findings.every(f => f.confidence === '高'));
});

test('分級門檻缺少時：格式驗證回報必填，一致性檢查略過，不退回只比大小順序（#163）', async () => {
  const { outputConsistencyProblems } = await import('./output-verdict.mjs');
  // 以前的退回路徑會報「P1 的分數 86 低於 P2 的分數 90」；現在缺門檻由格式驗證擋下
  const o = fixture();
  delete o.exposure_priorities.thresholds;
  Object.assign(o.exposure_priorities.items[1], { priority: 'P2', score: 90 });
  assert.deepEqual(outputProblems(o, context.outputSchema), ['$.exposure_priorities.thresholds 必填']);
  assert.deepEqual(outputConsistencyProblems(o), []);
});

test('共用輸出案例在 JS 與 Python 使用同一份規格', () => {
  const cases = JSON.parse(readFileSync(new URL('../tests/fixtures/output-cases.json', import.meta.url)));
  for (const c of cases) {
    let output = fixture(), node = output;
    for (const key of c.path.slice(0, -1)) node = node[key];
    // delete：刪掉 path 指的鍵；problems：有寫就逐字比對（#163）；nest：把 value 包成這麼多層陣列，JSON 檔放不下這麼深（#281）
    let value = c.value;
    for (let i = 0; i < (c.nest ?? 0); i++) value = [value];
    if (c.delete) delete node[c.path.at(-1)]; else if (c.path.length) node[c.path.at(-1)] = value; else output = value;
    assert.equal(outputProblems(output, context.outputSchema).length === 0, c.valid, c.name);
    if (c.problems) assert.deepEqual(outputProblems(output, context.outputSchema), c.problems, c.name);
  }
});
test('授權範圍篩選排除範圍外資產、身分、控制與路徑，且不改動原始資料', () => {
  const gate = createRequire(import.meta.url)('../assets/scope-gate.js');
  const bundle = { scope: { authorized_scope: { in_scope_assets: ['A01'] } }, assets: [{ asset_id: 'A01' }, { asset_id: 'A02', name: '排除主機' }], vulnerabilities: [{ asset_id: 'A02' }], identities: [{ linked_assets: 'A01;A02' }, { linked_assets: 'A02' }], controls: { controls: [{ coverage_assets: ['A02'], gaps: [] }] }, exposures: { exposures: [{ asset_id: null }, { asset_id: 'A02' }] }, topology: { crown_jewels: ['A02'], edges: [{ from: 'internet', to: 'A01' }, { from: 'A01', to: 'A02' }] } };
  const result = gate.scopedBundle(bundle);
  assert.equal(JSON.stringify(result).includes('A02'), false);
  assert.equal(result.identities[0].linked_assets, 'A01');
  assert.equal(result.topology.edges.length, 1);
  assert.equal(bundle.assets.length, 2);
});
test('稽核 1（#146）：excluded_assets 排除優先，示範引擎不分析被排除的資產並另行記錄；文字 excluded 不參與篩選', () => {
  const data = structuredClone(ctx.window.CASE_DATA);
  assert.ok(data.scope.authorized_scope.in_scope_assets.includes('A01'));
  data.scope.authorized_scope.excluded_assets = ['A01'];
  const r = demo.analyze(data);
  assert.equal(r.findings.filter(f => f.asset_id === 'A01').length, 0);
  assert.deepEqual(r.excludedByList, ['A01']);
  assert.ok(r.missingSummary.some(m => m.startsWith('依排除清單排除：A01')));
  assert.ok(!r.outOfScope.includes('A01'), '被排除的資產不算範圍外，分開記錄');
  assert.ok(demo.toSchema(r, data).data_quality.out_of_scope_excluded.includes('A01'));
  assert.ok(r.hypotheses.every(h => !h.nodes.includes('A01')), '被排除的資產不出現在攻擊路徑假設');
  const text = structuredClone(ctx.window.CASE_DATA);
  text.scope.authorized_scope.excluded = ['A01'];
  assert.equal(demo.analyze(text).findings.filter(f => f.asset_id === 'A01').length, 2, '文字 excluded 只是限制事項');
});
test('稽核 3（#148）：格式合格但內容不一致的輸出被第二層擋下；共用案例逐字相同', async () => {
  const { outputConsistencyProblems } = await import('./output-verdict.mjs');
  const { cases } = JSON.parse(readFileSync(new URL('../tests/fixtures/consistency-cases.json', import.meta.url)));
  for (const c of cases) {
    const o = JSON.parse(readFileSync(new URL('../tests/fixtures/verdict-base.json', import.meta.url)));
    for (const [path, value] of c.changes) path.slice(0, -1).reduce((n, k) => n[k], o)[path.at(-1)] = value;
    assert.deepEqual(outputProblems(o, context.outputSchema), [], `${c.name}：每例都要符合 schema，才證明這是 schema 擋不到的問題`);
    assert.deepEqual(outputConsistencyProblems(o), c.problems, c.name);
  }
  const ctxDemo = { window: {} }; vm.runInNewContext(readFileSync(new URL('../data/case.js', import.meta.url), 'utf8'), ctxDemo);
  assert.deepEqual(outputConsistencyProblems(demo.toSchema(demo.analyze(ctxDemo.window.CASE_DATA), ctxDemo.window.CASE_DATA)), [], '示範引擎的輸出必須一致');
});
