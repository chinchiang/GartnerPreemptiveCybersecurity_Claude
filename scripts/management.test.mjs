// management.test.mjs — 管理摘要去識別化、決策及同分重排
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prepare, scenarios } from './scenarios.mjs';
import demo from '../assets/demo.js';

const sample = () => prepare(scenarios[0]).data;

test('觀測時效、關係識別與網路依據分開判斷，保持順序無關', () => {
  const data = sample();
  const valid = { valid_from:'2026-01-01', valid_until:'2026-12-31', last_observed:'2026-06-10' };
  const start = { ...valid, from:'internet', to:'A01', trust:'exposed', via:'入口' };
  const a = { ...valid, from:'A01', to:'A06', via:'甲', trust:'network', connection_id:'A' };
  const b = { ...a, via:'乙', connection_id:'B' };
  const examine = (...edges) => {
    data.topology = { crown_jewels:['A06'], edges:[start, ...edges] };
    const result = demo.analyze(data);
    return demo.toSchema(result, data).data_quality.decision_review.evidence;
  };
  assert.equal(examine(a, b).network_basis, 'candidate');
  assert.deepEqual(examine(a, b), examine(b, a));
  for (const missing of [undefined, '', ' ', 'a!']) {
    const other = {...b, connection_id:missing};
    assert.equal(examine(a, other).ambiguous_pairs, 1);
    assert.equal(examine(other, a, {...b, connection_id:'A'}).conflicting_pairs, 1);
    assert.equal(examine(a, other).without_entry.length, 0);
  }
  assert.equal(examine(a, {...b, trust:'identity'}).conflicting_pairs, 1);
  assert.equal(examine({...a, trust:'identity'}).network_basis, 'unknown');
  for (const last_observed of [null, 123, '2026-06-09', '2026-09-09', '2026-02-29']) {
    const review = examine({...a, last_observed});
    assert.equal(review.rejected_observations, 1);
    assert.equal(review.network_basis, 'unknown');
    assert.deepEqual(review.without_entry, []);
    assert.deepEqual(review.path_basis, []);
  }
});

test('入口試算只移除入口因子，改善複核期限不代表已完成', () => {
  for (const inventoryCompleteness of [50, 100]) for (const riskAppetite of ['strict', 'balanced', 'tolerant']) {
    const data = sample();
    const params = { inventoryCompleteness, riskAppetite, weights:{impact:1.1} };
    const result = demo.analyze(data, params);
    const review = demo.toSchema(result, data).data_quality.decision_review;
    const trial = demo.analyze({...data, topology:{...data.topology, edges:[]}}, params);
    const byId = new Map(trial.findings.map(f => [f.finding_id, f]));
    const delta = new Map(review.evidence.without_entry.map(f => [f.finding_id, f]));
    for (const f of result.findings) {
      const before = byId.get(f.finding_id);
      assert.equal(delta.has(f.finding_id), before.score !== f.score);
      assert.equal(delta.get(f.finding_id)?.priority ?? f.priority, before.priority);
      assert.ok(before.score <= f.score);
    }
    assert.equal(review.follow_up.length, result.recs.length);
    for (const [i, rec] of result.recs.entries()) {
      const row = review.follow_up[i];
      assert.equal(row.finding_id, rec.finding_id);
      assert.equal(row.review_days, rec.priority === 'P1' ? 1 : 7);
      assert.match(row.checkpoint, /未驗收前保留原風險/);
      assert.ok(rec.owner && rec.verify && rec.plan.dependency && rec.plan.residual && rec.approval);
    }
  }
});
const marker = 'vpn-gw-01 192.0.2.8 2001:db8::1 alice@example.org DOMAIN\\alice';
const exposed = /vpn-gw-01|192\.0\.2|2001:db8|alice|PRIVATE/;

test('遮罩預設啟用，摘要所有欄位都不引用輸入的識別資訊', () => {
  for (const mask of [undefined, true]) {
    const data = sample();
    data.scope.reporting.mask_identifiers = mask;
    data.scope.reporting.audience.push(marker);
    data.vulnerabilities[0].title = marker;
    data.assets[0].type = marker;
    const input = JSON.parse(JSON.stringify(data).replaceAll('"A01"', '"PRIVATE-HOST"'));
    input.assets.push({ ...input.assets[0], asset_id: 'PRIVATE-OUTSIDE' });
    const r = demo.analyze(input);
    assert.ok(r.summary.masked);
    assert.doesNotMatch(JSON.stringify(r.summary), exposed);
    assert.doesNotMatch(JSON.stringify(demo.toSchema(r, input).executive_summary), exposed);
  }
});

test('明確關閉遮罩只顯示範圍內的資訊，超長名稱仍保留決策與限制', () => {
  const data = sample();
  data.scope.reporting.mask_identifiers = false;
  assert.match(demo.analyze(data).summary.text, /vpn-gw-01/);
  data.assets[0].name = '長'.repeat(500);
  data.assets.push({ ...data.assets[0], asset_id: 'PRIVATE-OUTSIDE' });
  const r = demo.analyze(data);
  assert.ok(r.summary.length <= 300);
  assert.match(r.summary.text, /決策請求[\s\S]*所有路徑為假設/);
  assert.doesNotMatch(r.summary.text, /PRIVATE/);
});

test('沒有計畫不要求授權，零 P1 不核准空排程', () => {
  const data = sample();
  data.vulnerabilities = data.vulnerabilities.filter(v => v.finding_id === 'F004');
  const r = demo.analyze(data, { inputs: { topology: false } });
  assert.equal(r.validation.length, 0);
  assert.doesNotMatch(r.summary.decisions.join(''), /核准 P1|授權|外部掃描/);
  assert.match(r.summary.decisions.join(''), /定期複核/);
  data.vulnerabilities = [];
  assert.match(demo.analyze(data).summary.decisions.join(''), /涵蓋/);
});

test('同分發現及同可行性路徑換序不影響首要決策與前三條驗證計畫', () => {
  const data = sample();
  const first = data.vulnerabilities.find(v => v.finding_id === 'F001');
  data.vulnerabilities.push({ ...first, finding_id: 'F999', title: '並列' });
  const targets = ['A02', 'A03', 'A04', 'A05', 'A06'];
  data.topology = { crown_jewels: targets, edges: targets.map(to => ({ from: 'internet', to, via: '合成', trust: 'network' })) };
  data.vulnerabilities = data.vulnerabilities.filter(f => f.asset_id === first.asset_id);
  const snapshot = () => {
    const r = demo.analyze(data);
    assert.equal(r.validation.length, 3);
    assert.match(r.summary.text, /並列/);
    return [r.summary, r.findings.map(f => f.finding_id), r.recs, r.hypotheses, r.validation];
  };
  const base = snapshot();
  data.vulnerabilities.reverse();
  data.topology.edges.reverse();
  assert.deepEqual(snapshot(), base);
  data.topology.edges.push(data.topology.edges.shift());
  assert.deepEqual(snapshot(), base);
});

test('決策複核分開揭露缺漏、有效期間、身分權限及未驗證狀態', () => {
  const data = sample();
  const run = params => demo.toSchema(demo.analyze(data, params), data);
  const original = run();
  assert.equal(original.data_quality.decision_review.incomplete_periods, 19);
  assert.ok(original.attack_path_hypotheses.items.every(p => p.period_review === '期間不全，待補證'));
  const day = data.scope.analysis_date;
  for (const edge of data.topology.edges) Object.assign(edge, { valid_from: day, valid_until: day });
  const dated = run();
  assert.equal(dated.data_quality.decision_review.incomplete_periods, 0);
  const paths = dated.attack_path_hypotheses.items;
  assert.ok(paths.every(p => p.status === 'hypothesis'));
  assert.ok(paths.some(p => p.period_review === '期間齊備，待核對權限'));
  assert.ok(paths.some(p => p.period_review === '期間齊備，待核對可達性'));
  assert.deepEqual(dated.exposure_priorities.items, original.exposure_priorities.items);
  const edge = data.topology.edges.find(e => e.from === 'internet' && e.to === paths[0].entry_id);
  delete edge.valid_until;
  assert.equal(run().attack_path_hypotheses.items[0].period_review, '期間不全，待補證');
  data.topology.edges.push({...edge, via:'衝突描述'});
  assert.equal(run().data_quality.decision_review.conflict, true);
  edge.valid_until = '2026-09-07';
  assert.equal(run().data_quality.decision_review.inactive, 1);
  const empty = run({ inventoryCompleteness: 0, inputs: { topology: false } });
  assert.ok(empty.data_quality.decision_review.empty_or_disabled.includes('topology'));
  assert.equal(empty.data_quality.decision_review.omitted_assets, 12);
  assert.equal(empty.data_quality.decision_review.weight_trials, 0);
  assert.match(empty.executive_summary.decision_note, /無法判斷風險.*無路徑不代表已阻斷.*未能試算/);
  data.vulnerabilities = [];
  assert.match(run().executive_summary.decision_note, /無發現不代表零風險/);
});

test('單項權重只記錄跨級，保留原始優先級與授權守門', () => {
  const data = sample();
  const report = demo.toSchema(demo.analyze(data), data);
  const rows = report.exposure_priorities.items;
  assert.equal(report.data_quality.decision_review.weight_trials, 12);
  assert.equal(report.data_quality.decision_review.sensitive_findings, 3);
  assert.deepEqual(rows.filter(f => f.weight_changes.length).map(f => f.finding_id), ['F005','F006','F004']);
  const item = rows.find(f => f.finding_id === 'F005');
  assert.equal(item.priority, 'P1');
  assert.deepEqual(item.weight_changes, [{key:'impact', weight:0.9, priority:'P2'}]);
  assert.match(report.executive_summary.decision_note, /3 項跨級/);
  assert.equal(demo.toSchema(demo.analyze(data, {weights:{impact:2}}), data).data_quality.decision_review.weight_trials, 11);
  delete data.scope;
  assert.equal(demo.toSchema(demo.analyze(data), data).data_quality.decision_review, undefined);
});
