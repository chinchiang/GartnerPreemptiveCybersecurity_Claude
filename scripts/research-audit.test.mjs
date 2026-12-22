// research-audit.test.mjs — 研究引文、門檻、權重與資料缺漏的可重現複查
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import vm from 'node:vm';
import demo from '../assets/demo.js';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const context = { window: {} };
for (const file of ['sources', 'case']) vm.runInNewContext(read('data/' + file + '.js'), context);
const analyze = params => demo.analyze(structuredClone(context.window.CASE_DATA), params);

test('核對 Gartner 來源、證據分級與長引文（離線）', () => {
  const chapters = readdirSync(new URL('../docs/research/', import.meta.url))
    .filter(f => f.endsWith('.md')).sort().map(f => read('docs/research/' + f));
  const refs = context.window.SOURCES.filter(s => s.type === 'gartner');
  const counts = {};
  assert.equal(new Set(refs.map(s => s.id)).size, 28);
  for (const ref of refs) {
    assert.ok(chapters.some(c => c.includes('[' + ref.id + ']')), ref.id);
    counts[ref.verification] = (counts[ref.verification] || 0) + 1;
  }
  assert.deepEqual(counts, { 'snippet-multi': 10, 'snippet-single': 7, summary: 9, full: 1, paraphrase: 1 });
  const evidence = read('docs/evidence/gartner-preemptive-cybersecurity-evidence.md').toLowerCase();
  // 人工核對 G00830315 的印刷頁碼。一般 CI 不讀取授權 PDF。
  const radar = new Map([
    ['accelerate one or more aspects of the continuous threat exposure management (CTEM) process', 12],
    ['AI and machine learning (ML) technologies must be used to anticipate attack paths', 1]
  ]);
  const found = new Set();
  const pending = [];
  for (const chapter of chapters.slice(1, 3)) {
    for (const line of chapter.split('\n')) {
      for (const [, raw] of line.matchAll(/"([A-Za-z][^"\n]{54,})"/g)) {
        const quote = raw.replaceAll('**', '');
        if (radar.has(quote)) {
          assert.ok(line.includes('[G-IR]（第 ' + radar.get(quote) + ' 頁）'), quote);
          found.add(quote);
        } else if (quote.split('...').some(part => !evidence.includes(part.trim().toLowerCase()))) {
          pending.push(quote);
        }
      }
    }
  }
  assert.deepEqual(found, new Set(radar.keys()));
  assert.deepEqual(pending, []);
  assert.ok(chapters[0].includes('正文 35 頁，另附 1A'));
  assert.doesNotMatch(chapters[0], /兩段長引文仍須回查/);
  for (const [percent, page] of [[40,8],[80,11],[45,13],[25,31]]) {
    assert.ok(chapters[1].split('\n').some(line => line.includes(percent + '%') &&
      line.includes('[G-IR]（第 ' + page + ' 頁）')), percent + '%');
  }
});

const scenarios = [
  ['平衡', {}, [5,3,3,3,9]],
  ['嚴格', { riskAppetite: 'strict' }, [8,2,2,2,9]],
  ['寬鬆', { riskAppetite: 'tolerant' }, [3,5,3,3,9]],
  ['清冊不足', { inventoryCompleteness: 70 }, [4,3,1,2,5]],
  ...Object.entries({
    threatIntel: [4,4,3,3,9], identities: [4,3,4,3,9], controls: [4,5,2,3,9],
    misconfig: [4,4,3,3,9], epss: [6,4,1,3,9], topology: [2,6,3,3,0], exposures: [3,5,3,3,9]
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
  for (const [id, before, after] of [['F006',59.6,66],['F012',64.4,58],['F005',63.4,56.5]]) {
    assert.deepEqual([base, missing].map(r => r.findings.find(f => f.finding_id === id).score), [before, after]);
  }
  assert.deepEqual([0,2,4].map(i => base.hypotheses[i].feasibility), [6.4,4.9,3.9]);
});
test('逐項將權重歸零的敏感度', () => {
  for (const [key, expected] of Object.entries({ exposure:2, exploit:1, identity:4, control:3, intel:4, impact:0 })) {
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

test('敏感度情境由未截斷的可能性重算，基準分級不變', () => {
  const base = analyze({});
  const report = JSON.parse(read('tests/fixtures/full-report.json'));
  assert.deepEqual(base.findings.map(f => f.sensitivity), report.exposure_priorities.items.map(f => f.sensitivity));
  for (const [id, expected] of [['F001',[86,76.2,86]],['F009',[72.5,46,72.5]],['F006',[59.6,35.6,69.2]],['F007',[2,2,11.6]]]) {
    const f = base.findings.find(row => row.finding_id === id);
    assert.deepEqual([f.score, f.sensitivity.strongest_only.score, f.sensitivity.without_credit.score], expected);
  }
  const fallback = analyze({ inputs: { epss: false } }).findings.find(f => f.finding_id === 'F001');
  assert.equal(fallback.sensitivity.signal_sum, 5.0);
  assert.ok(fallback.missing.some(x => x.includes('CVSS')));
});

test('直接公開與清冊矛盾、資料複本當成中繼時，排除路徑與入口加分', () => {
  for (const change of ['exposed','data']) {
    const data = structuredClone(context.window.CASE_DATA);
    if (change === 'exposed') data.assets.find(a => a.asset_id === 'A01').internet_exposed = false;
    else data.topology.edges.find(e => e.to === 'A01').trust = 'data';
    const result = demo.analyze(data);
    assert.ok(!result.hypotheses.some(h => h.entry === 'A01'));
    assert.ok(!result.findings.find(f => f.finding_id === 'F001').factors.some(s => s.includes('入口')));
    assert.ok(result.missingSummary.some(s => s.includes('排除')));
  }
});

test('缺身分與設定佐證時列未知，偵測覆蓋不能當成阻斷', () => {
  const { hypotheses } = analyze({ inputs: { identities: false, misconfig: false } });
  const conditions = hypotheses.flatMap(h => h.conditions).join(' ');
  assert.match(conditions, /權限未知/);
  assert.match(conditions, /適用性未知/);
  assert.match(conditions, /不能推定主機可達/);
  assert.ok(hypotheses.some(h => h.coverage.some(c => c.includes('WAF') && c.includes('偵測'))));
  assert.ok(hypotheses.every(h => !h.blockingControls.length));
});

test('每個門檻的高優先項都有可驗收的改善，無修補與 OT 分開處理', () => {
  for (const riskAppetite of ['strict', 'balanced', 'tolerant']) {
    const { recs, findings } = analyze({ riskAppetite });
    assert.deepEqual(recs.map(r => r.finding_id), findings.filter(f => ['P1','P2'].includes(f.priority)).map(f => f.finding_id));
    assert.ok(recs.every(r => r.owner && r.verify && r.approval && Object.values(r.plan).every(Boolean)));
    const ot = recs.find(r => r.finding_id === 'F009');
    assert.match(ot.verify, /唯讀紀錄/);
    assert.doesNotMatch(ot.verify, /弱掃|修補後/);
    assert.equal(ot.plan.kind, '暫時緩解');
    assert.match(ot.plan.residual, /複查期限/);
  }
  assert.match(analyze({}).recs.find(r => r.finding_id === 'F012').verify, /匿名列出權限已移除/);
});

test('G32 只確認 Gartner 索引的書目，不提升為全文證據', () => {
  const ref = context.window.SOURCES.find(s => s.id === 'G32');
  assert.equal(ref.url, 'https://www.gartner.com/en/documents/7683761');
  assert.equal(ref.date, '2026-04-03');
  assert.equal(ref.verification, 'snippet-single');
  assert.equal(context.window.TODO_ITEMS.find(t => t.item.startsWith('G32')).status, 'done');
});

test('ChatGPT 教學與下載包區分延期工作區、專案和全域偏好', () => {
  for (const path of ['docs/guides/chatgpt.md', 'skills/chatgpt/README.md']) {
    const body = read(path);
    for (const fact of ['2027-02-28','1,500','5,000','5 檔','25 檔','40 檔','10 檔']) {
      assert.ok(body.includes(fact), path + ' ' + fact);
    }
  }
  assert.match(read('skills/chatgpt/custom-gpt-instructions.md'), /2027-02-28/);
  assert.equal(context.window.SOURCES.find(s => s.id === 'P-O5').verification, 'full');
});

test('市場指南版次與產品涵蓋率預測各自對應正確書目', () => {
  for (const [id, doc, date] of [['G28c','7630529','2026-03-24'], ['G33','6064563','2025-01-08']]) {
    const ref = context.window.SOURCES.find(s => s.id === id);
    assert.equal(ref.url, 'https://www.gartner.com/en/documents/' + doc);
    assert.equal(ref.date, date);
  }
  assert.match(read('docs/research/01-definition.md'), /75%[^\n]*\[G33\]/);
});
