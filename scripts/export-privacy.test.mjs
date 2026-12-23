// export-privacy.test.mjs — 去識別報告的代碼關聯與匯出前機敏資訊分類
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import demo from '../assets/demo.js';
import { prepare, scenarios } from './scenarios.mjs';

const fixture = name => JSON.parse(readFileSync(new URL('../tests/fixtures/' + name, import.meta.url), 'utf8'));

test('分享版不沿用識別資訊、自由文字或關閉遮罩的摘要，保留關聯', () => {
  const { data } = prepare(scenarios[0]);
  data.scope.reporting.mask_identifiers = false;
  data.assets[0].name = 'PRIVATE.example.org';
  data.vulnerabilities[0].title = 'PRIVATE';
  const result = demo.analyze(data);
  result.summary.text = 'PRIVATE';
  result.findings[0].extra = 'PRIVATE';
  const original = structuredClone(result);
  const report = demo.shareReport(result, true);
  assert.equal(report.summary, demo.shareReport(result));
  assert.equal(report.findings.length, 14);
  assert.equal(report.paths.length, 9);
  assert.ok(report.paths.every(p => p.status === 'hypothesis'));
  assert.doesNotMatch(JSON.stringify(report), /PRIVATE|A01|F001|Northwind|SYN-|vpn-gw|2026-/);
  assert.deepEqual(demo.exportRisks(JSON.stringify(report)), []);
  assert.deepEqual(result, original);
  const aliases = new Map();
  result.findings.forEach((f, i) => {
    const row = report.findings[i];
    assert.equal(row.score, f.score);
    assert.equal(row.priority, f.priority);
    if (aliases.has(f.asset_id)) assert.equal(row.asset, aliases.get(f.asset_id));
    aliases.set(f.asset_id, row.asset);
  });
  assert.equal(new Set(aliases.values()).size, 12);
  result.hypotheses.forEach((h, i) => assert.deepEqual(report.paths[i].nodes, h.nodes.map(id => aliases.get(id))));
  result.findings[0].score = 'PRIVATE';
  assert.throws(() => demo.shareReport(result, true), /數值/);
  delete data.scope;
  assert.throws(() => demo.shareReport(demo.analyze(data)), /授權/);
});

test('精簡門檻按 UTF-8 位元組判斷，保留字串空白與尾端機敏資訊檢查', () => {
  assert.equal(demo.exportLimit,16*1024*1024);
  for (const delta of [-1,0,1]) {
    const value = {note:'臺  灣\n',tail:'密碼\t=合成資料'};
    value.note += ' '.repeat(4*1024*1024 + delta - Buffer.byteLength(JSON.stringify(value)));
    const raw = demo.exportJSON(value);
    assert.equal(raw,JSON.stringify(value,null,delta<0 ? 2 : 0));
    assert.deepEqual(JSON.parse(raw),value);
    assert.deepEqual(demo.exportRisks(raw),['憑證']);
  }
});

test('匯出檢查與 Python 共用分類案例，警告不含比對原文', () => {
  const labels = { credential: '憑證', tw_id: '身分證號', phone: '聯絡資訊', email: '聯絡資訊',
    ip: '網路或雲端識別資訊', host: '網路或雲端識別資訊', cloud: '網路或雲端識別資訊', partner: '客戶或廠商識別資訊' };
  for (const [category, cases] of Object.entries(fixture('classification.json'))) {
    for (const sample of cases) {
      const result = demo.exportRisks(JSON.stringify(sample));
      assert.deepEqual(result, category === 'safe' ? [] : [labels[category]], category);
    }
  }
  for (const sample of fixture('data-protection-cases.json').denied)
    assert.deepEqual(demo.exportRisks(JSON.stringify(sample)), ['憑證']);
  assert.deepEqual(demo.exportRisks(Buffer.from('密碼=合成').toString('base64')), ['憑證']);
});

test('正規化與 Python 的 data_protection.normalize 共用案例', () => {
  for (const [text, expected] of fixture('normalize-cases.json').cases) assert.equal(demo.normalizeText(text), expected, JSON.stringify(text));
});

test('匯出檢查與 Python 共用金鑰案例的值', () => {
  const { values } = fixture('secret-cases.json');
  for (const value of values.blocked) assert.deepEqual(demo.exportRisks(JSON.stringify({ note: value })), ['憑證'], value);
  for (const value of values.allowed) assert.deepEqual(demo.exportRisks(JSON.stringify({ note: value })), [], value);
});

test('分享內容拒絕異常決策數值，忽略完整報告的識別資訊與效益明細', () => {
  const {data} = prepare(scenarios[0]);
  const r = demo.analyze(data);
  r.report = demo.toSchema(r,data);
  const rows = [{id:'F001',hours:1,state:'pending',after:[]}];
  demo.applyDecision(r,demo.planRemediation(r,rows,{rate:987654,budget:987655}));
  const d = r.report.executive_summary.decision;
  const q = r.report.data_quality;
  d.lines.push('PRIVATE');
  q.traceability.allocation.effects.planned.worst.finding_id='PRIVATE';
  q.decision_review.path_assurance.points[0].asset_id='PRIVATE';
  for (const mode of [true,false]) {
    assert.doesNotMatch(JSON.stringify(demo.shareReport(r,mode)),/PRIVATE|98765|F001|asset_id|effects|path_assurance/);
    for (const [key,value] of [['selected',-1],['reported',0.5],['pending_paths',10],['highest',99],
      ['remaining_funded',9],['unsupported',Infinity]]) {
      const old=d[key];
      d[key]=value;
      assert.throws(()=>demo.shareReport(r,mode),/數值異常/);
      d[key]=old;
    }
  }
});
