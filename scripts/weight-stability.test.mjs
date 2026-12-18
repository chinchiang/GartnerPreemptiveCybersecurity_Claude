// weight-stability.test.mjs — 用完整報告獨立核對每次試算與同分名次
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prepare, scenarios } from './scenarios.mjs';
import demo from '../assets/demo.js';
import { spawnSync } from 'node:child_process';

test('無效權重與胃納不產生低風險假象，細分權重依原值調整', () => {
  const { data } = prepare(scenarios[0]);
  for (const impact of [NaN, Infinity, -0.01, 2.01, null, '1']) {
    assert.throws(() => demo.analyze(data, { weights:{ impact } }), /權重/);
  }
  for (const weights of [[], null, { impcat:1 }])
    assert.throws(() => demo.weightStability(data, { weights }), /權重/);
  for (const riskAppetite of ['constructor', 'other', undefined]) {
    assert.throws(() => demo.analyze(data, { riskAppetite }), /胃納/);
    const args = ['scripts/run-demo.mjs', '--json', '--appetite'];
    const run = spawnSync(process.execPath, riskAppetite ? [...args, riskAppetite] : args, {encoding:'utf8'});
    assert.equal(run.status, 2);
    assert.equal(run.stdout, '');
    assert.match(run.stderr, /--appetite/);
  }
  const trials = demo.weightStability(data, {weights:{ impact:0.99 }});
  assert.deepEqual(trials.filter(t => t.key === 'impact').map(t => t.weight), [0.89,1.09]);
});

test('六項權重的 64 組端點均有界，反轉弱點清單不改變同分排序或分級', () => {
  const { data } = prepare(scenarios[0]);
  const keys = Object.keys(demo.DEFAULTS.weights);
  const reversed = { ...data, vulnerabilities:[...data.vulnerabilities].reverse() };
  for (let mask = 0; mask < 2 ** keys.length; mask++) {
    const weights = Object.fromEntries(keys.map((k,i) => [k, mask & (1 << i) ? 2 : 0]));
    const run = input => demo.analyze(input, {weights}).findings.map(f => [f.finding_id, f.score, f.priority]);
    const rows = run(data);
    assert.equal(rows.length, 14);
    assert.deepEqual(run(reversed), rows);
    for (const [, score, priority] of rows) {
      assert.ok(score >= 0 && score <= 100);
      assert.equal(priority, score >= 60 ? 'P1' : score >= 40 ? 'P2' : score >= 20 ? 'P3' : 'P4');
      if (!weights.impact) assert.equal(score, 0);
    }
  }
});

function positions(findings) {
  return new Map(findings.map(f => [f.finding_id, {
    rank: 1 + findings.filter(g => g.score > f.score).length, priority: f.priority
  }]));
}

for (const spec of scenarios) test('權重敏感度 ' + spec.id, () => {
  const { data, inputs } = prepare(spec);
  const original = structuredClone(data);
  for (const riskAppetite of ['strict', 'balanced', 'tolerant']) {
    const params = { inputs, riskAppetite };
    const trials = demo.weightStability(data, params);
    if (spec.id === 'unauthorized') {
      assert.deepEqual(trials, []);
      continue;
    }
    const baseline = positions(demo.analyze(data, params).findings);
    assert.equal(trials.length, 12);
    const expected = Object.entries(demo.DEFAULTS.weights).flatMap(([key, w]) =>
      [-1, 1].map(step => [key, (10 * w + step) / 10]));
    assert.deepEqual(trials.map(t => [t.key, t.weight]), expected);
    for (const { key, weight, changes } of trials) {
      const next = positions(demo.analyze(data, { ...params, weights: { [key]: weight } }).findings);
      const diff = [];
      for (const [id, after] of next) {
        const before = baseline.get(id);
        if (before.priority !== after.priority || before.rank !== after.rank) diff.push({ id, before, after });
      }
      assert.deepEqual(changes, diff);
    }
  }
  assert.deepEqual(data, original);
});

test('權重上下限只往內試算，空清冊不顯示穩定結論', () => {
  const { data, inputs } = prepare(scenarios[0]);
  const weights = Object.freeze({ exposure: 0, control: 2 });
  const trials = demo.weightStability(data, { inputs, weights });
  assert.equal(trials.length, 10);
  assert.deepEqual(trials.filter(t => ['exposure', 'control'].includes(t.key)).map(t => t.weight), [0.1, 1.9]);
  assert.deepEqual(demo.weightStability(data, { inputs, inventoryCompleteness: 0 }), []);
  assert.ok(demo.weightStability(data, { inputs }).some(t => t.key === 'exposure' && t.weight === 1.1 &&
    t.changes.some(c => c.id === 'F004' && c.before.priority === 'P3' && c.after.priority === 'P2')));
});

test('兩項權重聯合試算逐筆核對完整報告、跨級、邊界與授權', () => {
  let trials = 0, transitions = 0;
  for (const spec of scenarios) {
    const { data, inputs } = prepare(spec);
    if (spec.id === 'unauthorized') {
      assert.deepEqual(demo.weightStability(data, { inputs }, true), []);
      continue;
    }
    for (const riskAppetite of ['strict', 'balanced', 'tolerant']) {
      const params = { inputs, riskAppetite };
      const baseline = positions(demo.analyze(data, params).findings);
      const pairs = demo.weightStability(data, params, true);
      assert.equal(new Set(pairs.map(t => JSON.stringify(Object.entries(t.update).sort()))).size, 60);
      for (const { update, changes } of pairs) {
        assert.equal(Object.keys(update).length, 2);
        for (const [k, v] of Object.entries(update))
          assert.equal(Math.abs(v * 10 - demo.DEFAULTS.weights[k] * 10), 1);
        const result = demo.analyze(data, { ...params, weights: update });
        const expected = [];
        for (const [id, after] of positions(result.findings)) {
          const before = baseline.get(id);
          if (before.priority !== after.priority || before.rank !== after.rank) expected.push({ id, before, after });
          if ((before.priority === 'P1') !== (after.priority === 'P1')) transitions++;
        }
        assert.deepEqual(changes, expected);
        trials++;
      }
      assert.deepEqual(positions(demo.analyze(data, params).findings), baseline);
    }
  }
  assert.equal(trials, 1260);
  assert.ok(transitions > 0);
  const { data } = prepare(scenarios[0]);
  const limits = demo.weightStability(data, { weights: { impact: 2, control: 0 } }, true);
  assert.equal(limits.length, 41);
  assert.ok(limits.every(t => Object.values(t.update).every(v => v >= 0 && v <= 2)));
});
