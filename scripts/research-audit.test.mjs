// research-audit.test.mjs — 研究引文、門檻、權重與資料缺漏的可重現複查
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import vm from 'node:vm';
import demo from '../assets/demo.js';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const context = { window: {} };
for (const file of ['sources', 'case']) vm.runInNewContext(read('data/' + file + '.js'), context);
const analyze = params => demo.analyze(context.window.CASE_DATA, params);

test('核對 Gartner 來源、證據分級與長引文（離線）', () => {
  const chapters = readdirSync(new URL('../docs/research/', import.meta.url))
    .filter(f => f.endsWith('.md')).sort().map(f => read('docs/research/' + f));
  const refs = context.window.SOURCES.filter(s => s.type === 'gartner');
  const counts = {};
  assert.equal(new Set(refs.map(s => s.id)).size, 27);
  for (const ref of refs) {
    assert.ok(chapters.some(c => c.includes('[' + ref.id + ']')), ref.id);
    counts[ref.verification] = (counts[ref.verification] || 0) + 1;
  }
  assert.deepEqual(counts, { 'snippet-multi': 10, 'snippet-single': 7, summary: 8, full: 1, paraphrase: 1 });
  const evidence = read('docs/evidence/gartner-preemptive-cybersecurity-evidence.md').toLowerCase();
  const pending = [];
  for (const chapter of chapters.slice(1, 3)) {
    for (const [, quote] of chapter.matchAll(/"([A-Za-z][^"\n]{54,})"/g)) {
      if (quote.split('...').some(part => !evidence.includes(part.trim().toLowerCase()))) pending.push(quote);
    }
  }
  assert.deepEqual(pending, [
    'accelerate one or more aspects of the continuous threat exposure management (CTEM) process',
    'AI and machine learning (ML) technologies must be used to **anticipate attack paths**'
  ]);
});

const scenarios = [
  ['平衡', {}, [5,3,3,3,9]],
  ['嚴格', { riskAppetite: 'strict' }, [7,3,2,2,9]],
  ['寬鬆', { riskAppetite: 'tolerant' }, [2,5,4,3,9]],
  ['清冊不足', { inventoryCompleteness: 70 }, [4,3,1,2,5]],
  ...Object.entries({
    threatIntel: [4,3,4,3,9], identities: [4,2,5,3,9], controls: [4,5,2,3,9],
    misconfig: [4,4,3,3,9], epss: [5,4,2,3,9], topology: [2,5,4,3,0], exposures: [3,5,3,3,9]
  }).map(([key, expected]) => [key, { inputs: { [key]: false } }, expected])
];
for (const [name, params, expected] of scenarios) test('案例分級與路徑數 ' + name, () => {
  const { findings, hypotheses } = analyze(params);
  const totals = ['P1','P2','P3','P4'].map(p => findings.filter(f => f.priority === p).length);
  assert.deepEqual([...totals, hypotheses.length], expected);
  assert.ok(findings.every((f, i) => !i || findings[i-1].score >= f.score));
});
test('控制缺漏可雙向跨級，節點捨入不影響路徑重算', () => {
  const base = analyze({});
  const missing = analyze({ inputs: { controls: false } });
  for (const [id, before, after] of [['F006',54.8,66],['F012',64.4,58],['F005',63.4,56.5]]) {
    assert.deepEqual([base, missing].map(r => r.findings.find(f => f.finding_id === id).score), [before, after]);
  }
  assert.deepEqual([0,2,4].map(i => base.hypotheses[i].feasibility), [6.4,4.9,3.9]);
});
test('逐項將權重歸零的敏感度', () => {
  for (const [key, expected] of Object.entries({ exposure:2, exploit:0, identity:4, control:3, intel:4, impact:0 })) {
    const { findings } = analyze({ weights: { [key]: 0 } });
    assert.equal(findings.filter(f => f.priority === 'P1').length, expected, key);
  }
});

test('重複的連線只產生一組路徑，資訊相衝突時須先釐清', () => {
  const data = structuredClone(context.window.CASE_DATA);
  const first = data.topology.edges[0];
  data.topology.edges.push({ ...first });
  assert.equal(demo.analyze(data).hypotheses.length, 9);
  data.topology.edges.at(-1).via = '不同連線';
  const result = demo.analyze(data);
  assert.ok(result.missingSummary.some(s => s.includes('衝突')));
  assert.ok(result.hypotheses.length < 9);
});
