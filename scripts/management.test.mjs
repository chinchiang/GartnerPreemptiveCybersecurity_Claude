// management.test.mjs — 管理摘要去識別化、決策及同分重排
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prepare, scenarios } from './scenarios.mjs';
import demo from '../assets/demo.js';

const sample = () => prepare(scenarios[0]).data;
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
