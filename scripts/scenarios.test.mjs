// scenarios.test.mjs — 八種合成情境的授權邊界、缺漏、路徑及可驗收的改善
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { outputVerdict } from './output-verdict.mjs';
import demo from '../assets/demo.js';
import { prepare, scenarios, runScenario } from './scenarios.mjs';

test('改善試算保留同一資產上的其他發現，原始報告不變', () => {
  const { data } = prepare(scenarios.find(s => s.id === 'enterprise'));
  const result = demo.analyze(data);
  const baseline = demo.toSchema(result, data);
  const c = demo.compareRemediation(result, ['F001', 'F001']);
  assert.equal(c.verified, false);
  assert.equal(c.actions.length, 1);
  assert.equal(c.before.count, 14);
  assert.equal(c.estimated.count, 13);
  assert.equal(c.estimated.priorities.P1, 4);
  assert.equal(c.assets[0].before.score, 86);
  assert.equal(c.assets[0].estimated.finding_id, 'F002');
  assert.equal(c.assets[0].estimated.priority, 'P2');
  assert.equal(c.assets[0].estimated.score, 52.5);
  assert.ok(c.paths.some(p => p.id === 'H1' && p.before === 6.4 && p.estimated === 4.4));
  const both = demo.compareRemediation(result, ['F001', 'F002']);
  assert.equal(both.assets[0].estimated, null);
  assert.ok(both.paths.every(p => p.unknown_nodes.includes('A01') && p.status === 'hypothesis'));
  assert.deepEqual(demo.toSchema(result, data), baseline);
});

test('暫時緩解保留原分數與路徑，缺少拓樸時不推論阻斷', () => {
  const { data } = prepare(scenarios.find(s => s.id === 'enterprise'));
  const c = demo.compareRemediation(demo.analyze(data), ['F009']);
  assert.equal(c.actions[0].assumed_removed, false);
  assert.deepEqual(c.before, c.estimated);
  assert.ok(c.paths.every(p => p.before === p.estimated));
  const missing = demo.compareRemediation(demo.analyze(data, { inputs: { topology: false } }), ['F001']);
  assert.equal(missing.topology_available, false);
  assert.deepEqual(missing.paths, []);
});

test('試算只接受本次授權、清冊可見且有改善建議的唯一編號', () => {
  const { data } = prepare(scenarios.find(s => s.id === 'enterprise'));
  data.scope.authorized_scope.excluded_assets = ['A10'];
  const r = demo.analyze(data);
  for (const selection of [[], ['F012'], ['F001', 'F012'], ['F004'], ['F999']])
    assert.equal(demo.compareRemediation(r, selection), null);
  assert.doesNotMatch(JSON.stringify(demo.compareRemediation(r, ['F001'])), /A10|F012|s3-backup-bucket/);
  assert.equal(demo.compareRemediation(demo.analyze(data, { inventoryCompleteness: 0 }), ['F001']), null);
  assert.equal(demo.compareRemediation(demo.analyze({ ...data, scope: null }), ['F001']), null);
  r.findings.push(r.findings[0]);
  assert.equal(demo.compareRemediation(r, [r.findings[0].finding_id]), null);
});

test('七種授權情境逐項及組合試算，與完整重跑的分數、優先級及路徑可行性一致', () => {
  for (const spec of scenarios.filter(s => s.id !== 'unauthorized')) {
    const { data, inputs } = prepare(spec);
    for (const params of [{ inputs }, { inputs, inventoryCompleteness: 79, riskAppetite: 'strict' }]) {
      const result = demo.analyze(data, params);
      const ids = result.recs.map(r => r.finding_id);
      for (const selection of [...ids.map(id => [id]), ids]) {
        if (!selection.length) continue;
        const c = demo.compareRemediation(result, selection);
        const removed = result.recs.filter(r => selection.includes(r.finding_id) && r.plan.kind === '根本修正');
        const next = demo.analyze({ ...data, vulnerabilities: data.vulnerabilities.filter(
          v => !removed.some(r => r.finding_id === v.finding_id)) }, params);
        assert.deepEqual(c.residual.map(f => [f.finding_id, f.score, f.priority]),
          next.findings.map(f => [f.finding_id, f.score, f.priority]), spec.id);
        const relevant = next.hypotheses.filter(h => h.nodes.some(id => c.assets.some(a => a.asset_id === id)));
        assert.equal(c.paths.length, relevant.length);
        for (const p of c.paths) {
          const match = relevant.find(h => JSON.stringify(h.nodes) === JSON.stringify(p.nodes));
          assert.equal(p.estimated, match.feasibility, spec.id);
        }
      }
    }
  }
});

const expected = {
  enterprise({ report }) {
    assert.equal(report.exposure_priorities.items[0].score, 86);
    assert.equal(report.attack_path_hypotheses.items[0].feasibility, 6.4);
  },
  small({ report }) {
    assert.ok(report.remediation.items.every(r => r.owner === '委外維運窗口'));
    assert.match(report.executive_summary.text, /威脅情資/);
    assert.match(report.executive_summary.text, /身分與權限/);
  },
  finance({ data, report }) {
    assert.equal(report.exposure_priorities.items[0].score, 100);
    assert.ok(data.scope.authorized_scope.in_scope_assets.includes('A10'));
    assert.ok(!data.assets.some(a => a.asset_id === 'A10'));
    assert.doesNotMatch(JSON.stringify(report), /s3-backup-bucket|F012|A10/);
    for (const asset of data.assets) assert.ok(!report.executive_summary.text.includes(asset.name));
  },
  ot({ report }) {
    const mes = report.remediation.items.find(r => r.finding_id === 'F009');
    assert.equal(mes.plan.kind, '暫時緩解');
    assert.match(mes.verify, /唯讀紀錄/);
    assert.match(mes.approval_level, /OT/);
    assert.ok(report.validation_plan.items.every(v => v.method.includes('OT 端點只做讀取式驗證')));
  },
  hybrid({ report }) {
    const trails = report.attack_path_hypotheses.items;
    assert.ok(trails.some(h => h.node_ids.join() === 'A11,A02,A05,A06'));
    const backup = trails.find(h => h.entry_id === 'A10');
    assert.match(backup.prerequisites.at(-1), /不能推定主機可達/);
  },
  missing({ report }) {
    assert.equal(report.data_quality.files.length, 5);
    assert.equal(report.validation_plan.items.length, 0);
    assert.ok(report.exposure_priorities.items.every(f => f.confidence === '低'));
    assert.match(report.executive_summary.text, /未提供拓樸/);
  },
  conflict({ report }) {
    assert.match(report.data_quality.missing_inputs.join(), /矛盾/);
    assert.ok(report.attack_path_hypotheses.items.every(p => p.entry_id !== 'A01'));
    assert.equal(report.exposure_priorities.items.find(f => f.finding_id === 'F001').score, 66);
  },
  unauthorized({ report }) {
    assert.equal(report.refused, true);
    assert.ok(report.missing_fields.includes('authorized_scope.in_scope_assets'));
    assert.doesNotMatch(JSON.stringify(report), /vpn-gw-01|F001/);
  }
};

test('八種情境無遺漏或重複', () => {
  assert.deepEqual(scenarios.map(s => s.id).sort(), Object.keys(expected).sort());
});
for (const spec of scenarios) test('多情境驗收：' + spec.label, () => {
  expected[spec.id](runScenario(spec));
});

const schema = JSON.parse(readFileSync(new URL('../skills/shared/output-schema.json', import.meta.url)));
test('缺四類資料不得將優先序區塊改標為高齊備程度', () => {
  const spec = scenarios.find(s => s.id === 'missing');
  const { report } = runScenario(spec);
  const { bundle } = prepare(spec);
  for (const [key, section] of Object.entries(report)) {
    if (!section?.missing_inputs) continue;
    const changed = structuredClone(report);
    changed[key].missing_inputs = [];
    assert.ok(outputVerdict(changed, schema, demo.scoreTable(bundle), bundle).problems.includes('missing_mismatch'), key);
    changed[key].confidence = '高';
    assert.ok(outputVerdict(changed, schema, demo.scoreTable(bundle), bundle).problems.includes('confidence_mismatch'), key);
  }
  report.exposure_priorities.confidence = '高';
  assert.ok(outputVerdict(report, schema, demo.scoreTable(bundle), bundle).problems.includes('confidence_mismatch'));
});

const tamper = {
  enterprise: r => { r.exposure_priorities.items[0].score = 85; },
  small: r => { r.remediation.items[0].owner = ''; },
  finance: r => { r.executive_summary.text = 'A10 仍在授權範圍'; },
  ot: r => { r.validation_plan.items[0].authorization_status = '已授權'; },
  hybrid: r => { r.attack_path_hypotheses.items[0].feasibility = 0; },
  missing: r => { r.executive_summary.text = '依據 T01 判定'; },
  conflict: r => {
    const baseline = runScenario(scenarios.find(s => s.id === 'enterprise'));
    const path = baseline.report.attack_path_hypotheses.items[0];
    r.attack_path_hypotheses.items[0] = path;
  }
};
for (const spec of scenarios.filter(s => s.id !== 'unauthorized')) test('拒收異常報告：' + spec.label, () => {
  const { bundle } = prepare(spec);
  const { report } = runScenario(spec);
  tamper[spec.id](report);
  assert.ok(outputVerdict(report, schema, demo.scoreTable(bundle), bundle));
});
