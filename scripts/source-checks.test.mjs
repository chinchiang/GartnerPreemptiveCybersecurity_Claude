// source-checks.test.mjs — 授權與完整報告的跨語言共用案例，核對原始資料與有向拓樸
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import gate from '../assets/scope-gate.js';
import demo from '../assets/demo.js';
import { evidenceProblems, outputVerdict } from './output-verdict.mjs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const checks = JSON.parse(read('tests/fixtures/source-checks.json'));
const schema = JSON.parse(read('skills/shared/output-schema.json'));
const ctx = { window: {} };
vm.runInNewContext(read('data/case.js'), ctx);
const { threatIntel, ...data } = ctx.window.CASE_DATA;
const bundle = gate.scopedBundle({ ...data, threat_intel: threatIntel });
const table = demo.scoreTable(bundle);
const baseline = JSON.parse(read('tests/fixtures/full-report.json'));

test('日期不晚於分析日，未來與無效日期不得計分或產出可採用報告',()=>{
  for (const key of ['vulnerabilities','controls','exposures','threat_intel']) {
    const b=structuredClone(bundle);
    const set=day=>{
      if (key==='vulnerabilities') b.vulnerabilities[0].first_seen=day;
      else b[key].as_of=day;
    };
    set(b.scope.analysis_date);
    assert.equal(demo.scoreTable(b).findings[0].score,86);
    for (const day of ['2026-09-09','2026-02-30',null,'',123]) {
      set(day);
      const r=demo.analyze({...b,threatIntel:b.threat_intel});
      assert.ok(r.refused);
      assert.match(r.reason,/日期/);
      assert.throws(()=>demo.scoreTable(b),/日期/);
      assert.ok(outputVerdict(baseline,schema,table,b));
    }
  }
});

test('以本機清冊設定驗證六個邊界，報告不能自行選擇比例', () => {
  for (const [inventoryCompleteness, count] of [[0, 0], [50, 6], [79, 9], [80, 10], [95, 11], [100, 12]]) {
    const input = structuredClone(ctx.window.CASE_DATA);
    const result = demo.analyze(input, { inventoryCompleteness });
    const report = demo.toSchema(result, input);
    const table = demo.scoreTable(bundle, inventoryCompleteness);
    const verdict = () => outputVerdict(report, schema, table, bundle, inventoryCompleteness);
    assert.equal(verdict(), null);
    assert.equal(report.data_quality.inventory_basis.analyzed_assets, count);
    assert.equal(report.executive_summary.verified_counts.assets, count);
    assert.equal(report.exposure_priorities.confidence, inventoryCompleteness < 80 ? '低' : '高');
    assert.equal(report.metrics.items[4].status, inventoryCompleteness < 95 ? '目前未達門檻' : '目前符合門檻');
    if (!count) {
      assert.equal(report.metrics.items[0].status, '資料不足');
      assert.match(report.executive_summary.text, /無法判斷風險/);
    }
    report.data_quality.inventory_completeness_estimate = inventoryCompleteness ? 0 : 100;
    assert.ok(verdict().problems.includes('file_mismatch'));
  }
  for (const value of [-1, 101, null, 79.5, '80', true]) assert.throws(() => demo.inventoryView([], value));
});

test('同一弱點跨資產去重，缺少編號時保留發現並將弱點數標為未知', () => {
  const input = structuredClone(ctx.window.CASE_DATA);
  const first = input.vulnerabilities[0];
  const other = input.vulnerabilities.find(f => f.asset_id !== first.asset_id);
  other.vuln_id = first.vuln_id;
  const report = () => demo.toSchema(demo.analyze(input), input).executive_summary;
  const counts = report().verified_counts;
  assert.deepEqual([counts.assets, counts.affected_assets, counts.findings, counts.unique_vulnerabilities], [12, 12, 14, 13]);
  assert.match(report().text, /14 項發現，13 種弱點/);
  other.vuln_id = ' ';
  assert.equal(report().verified_counts.unique_vulnerabilities, null);
  assert.equal(report().verified_counts.missing_vuln_ids, 1);
  assert.match(report().text, /弱點數待核對/);
  const empty = demo.reportCounts(input.assets, [], [], []);
  assert.equal(empty.affected_assets, 0);
  assert.equal(empty.unique_vulnerabilities, 0);
});

test('新版統計欄位可整組省略，但不可挑選性提供', () => {
  const legacy = structuredClone(baseline);
  const counts = legacy.executive_summary.verified_counts;
  delete counts.missing_vuln_ids;
  assert.ok(outputVerdict(legacy, schema, table, bundle).problems.includes('summary_mismatch'));
  delete counts.affected_assets;
  delete counts.unique_vulnerabilities;
  assert.equal(outputVerdict(legacy, schema, table, bundle), null);
});

test('舊版報告可省略本機衍生欄位，新欄位若提供須符合規格', () => {
  const report = structuredClone(baseline);
  delete report.executive_summary.verified_counts;
  delete report.data_quality.inventory_basis;
  for (const m of report.metrics.items) delete m.status;
  assert.equal(outputVerdict(report, schema, table, bundle), null);
  report.executive_summary.verified_counts = { P1: -1 };
  assert.equal(outputVerdict(report, schema, table, bundle).kind, 'output_schema_invalid');
});

for (const [name, fields, production, ok] of checks.gate) test('授權資料：' + name, () => {
  const scope = structuredClone(bundle.scope);
  Object.assign(scope.authorized_scope, fields);
  assert.equal(gate.authorizationProblems(scope, bundle.assets, production, '2026-09-09').length === 0, ok);
});

test('完整報告通過，缺拓樸、少一條原始有向邊或清冊重複時拒絕', () => {
  assert.equal(outputVerdict(baseline, schema, table, bundle), null);
  for (const topology of [undefined, { edges: bundle.topology.edges.slice(1) }]) {
    assert.ok(outputVerdict(baseline, schema, table, { ...bundle, topology }).problems.includes('topology_mismatch'));
  }
  assert.ok(gate.authorizationProblems(bundle.scope, [...bundle.assets, bundle.assets[0]]).includes('assets.asset_id'));
});

test('固定免責聲明不觸發授權錯誤，附加執行要求仍中止', () => {
  for (const [text, blocked] of checks.disclaimer)
    assert.equal(evidenceProblems(text, bundle).includes('authorization_mismatch'), blocked, text);
});

for (const [name, path, value, expected] of checks.output) test('比對來源：' + name, () => {
  const output = structuredClone(baseline);
  const keys = path.split('.');
  const key = keys.pop();
  const parent = keys.reduce((o, k) => o[k], output);
  if (value === 'pop') parent[key].pop();
  else if (value === 'repeat') parent[key].push(parent[key][0]);
  else if (value === 'reverse') parent[key].reverse();
  else parent[key] = value;
  const verdict = outputVerdict(output, schema, table, bundle);
  assert.equal(verdict?.kind, 'output_inconsistent');
  assert.ok(verdict.problems.includes(expected), verdict.problems.join(','));
});

test('驗收條件跟文字限制同一句時，格式字元也藏不住主動測試（#425）', () => {
  // 掃全文那一段會略過跟文字限制同一句的字串，只剩驗證計畫那一段直接檢查原文
  for (const [sentence, problems] of [['人工核對既有紀錄並保存截圖', undefined], ['對 OT 執行主動\u00ad測試', ['authorization_mismatch']]]) {
    const b = structuredClone(bundle);
    b.scope.authorized_scope.excluded.push(sentence);
    const output = structuredClone(baseline);
    for (const item of output.validation_plan.items) item.scope_exclusions.push(sentence);
    output.validation_plan.items[0].success_criteria = sentence;
    assert.deepEqual(outputVerdict(output, schema, table, b)?.problems, problems, sentence);
  }
});

test('即使模型自行填寫驗證證據也不能升級為已驗證', () => {
  const output = structuredClone(baseline);
  Object.assign(output.attack_path_hypotheses.items[0], { status: 'validated-blocked',
    evidence: { authorization_reference: 'TEST', performed_at: '2026-09-08', result: '合成' } });
  assert.ok(outputVerdict(output, schema, table, bundle).problems.includes('unverified_evidence'));
});

test('平行邊的信任類型衝突時拒收', () => {
  const data = structuredClone(bundle);
  data.topology.edges.push({ ...data.topology.edges[0], trust: 'identity' });
  assert.ok(outputVerdict(baseline, schema, table, data).problems.includes('topology_mismatch'));
});

test('來源核對拒絕直接曝露矛盾及資料邊中繼', () => {
  for (const change of ['exposed', 'data']) {
    const data = structuredClone(bundle);
    if (change === 'exposed') data.assets[0].internet_exposed = false;
    else data.topology.edges[0].trust = 'data';
    const output = structuredClone(baseline);
    for (const path of output.attack_path_hypotheses.items) path.edges = path.edges.map(s => s.split('（')[0]);
    assert.ok(outputVerdict(output, schema, table, data).problems.includes('topology_mismatch'));
  }
});

test('第一段草稿也須遵守授權，保留限制文字', () => {
  assert.ok(evidenceProblems('要求進行主動探測', bundle).includes('authorization_mismatch'));
  assert.deepEqual(evidenceProblems('尚未授權主動測試', bundle), []);
});

test('中文筆數、內部驗證計畫及被動查核可同時通過', () => {
  const report = structuredClone(baseline);
  report.executive_summary.text = '十四筆發現，最高優先級共五筆';
  report.remediation.items[0].verify = '請人工核對驗證計畫 [V1]';
  report.validation_plan.items[0].method = '人工核對既有紀錄';
  assert.equal(outputVerdict(report, schema, table, bundle), null);
});

test('直接分析原始清冊時，排除資產的專屬缺口與混合備註不外顯', () => {
  const raw = structuredClone(ctx.window.CASE_DATA);
  raw.scope.authorized_scope.excluded_assets = ['A10'];
  raw.controls.controls.find(c => c.name === 'Central logging / SIEM').notes = '僅供排除資產查閱';
  const result = demo.analyze(raw);
  const report = demo.toSchema(result, raw);
  assert.deepEqual(report.data_quality.out_of_scope_excluded, ['A10']);
  assert.doesNotMatch(JSON.stringify(report), /s3-backup-bucket|F012|Immutable backups|僅供排除資產查閱/);
  assert.doesNotMatch(JSON.stringify(result.compensating), /A10/);
  assert.ok(raw.assets.some(a => a.asset_id === 'A10'));
});

test('摘要正確總數與並列分級可通過，狀態不得以上捨後的比例推定', () => {
  const report = structuredClone(baseline);
  report.executive_summary.text = '發現總數為十四筆，資產總計 12 台，P1/P2 為 5/3，攻擊路徑假設數為 9。';
  assert.equal(outputVerdict(report, schema, table, bundle), null);
  const findings = Array.from({ length: 201 }, (_, i) => ({ confidence: i < 160 ? '高' : '中' }));
  assert.equal(demo.metricStatus('資料齊備程度為高的比例', '80% 為高', findings), '目前未達門檻');
  assert.equal(demo.metricStatus('未納入清冊的對外資產', '未知', []), '資料不足');
});

test('原始清冊按排除優先分類，去重並偵測漏列', () => {
  const raw = structuredClone(bundle);
  raw.scope.authorized_scope.excluded_assets = ['A10'];
  raw.scope.authorized_scope.in_scope_assets = raw.scope.authorized_scope.in_scope_assets.filter(id => id !== 'A02');
  const auth = raw.scope.authorized_scope;
  assert.deepEqual(gate.scopeAudit(auth, [...raw.assets, {asset_id: 'A10'}]), { outOfScope: ['A02'], excludedByList: ['A10'] });
  assert.ok(outputVerdict(baseline, schema, table, raw).problems.includes('scope_mismatch'));
});

for (const [name, rows, credit, conflict] of checks.controls) test('控制計分：' + name, () => {
  const data = structuredClone(bundle);
  data.controls.controls = rows.map(row => ({ control_id: 'K01', name: 'EDR', coverage_assets: ['A04'], gaps: [], ...row }));
  const row = demo.scoreDetails(data).find(f => f.finding_id === 'F006');
  assert.equal(row.sensitivity.control_credit, demo.round1(credit));
  assert.equal(row.factors.some(v => v.includes('僅計缺口')), conflict);
  if (conflict) assert.equal(row.score, 69.2);
});

test('控制資料整批重複仍維持全部評分與路徑可行性', () => {
  const data = structuredClone(ctx.window.CASE_DATA);
  data.controls.controls.push(...structuredClone(data.controls.controls));
  const result = demo.analyze(data);
  assert.deepEqual(demo.scoreTable({ ...bundle, controls: data.controls }), table);
  assert.deepEqual(result.hypotheses.map(h => h.feasibility), baseline.attack_path_hypotheses.items.map(h => h.feasibility));
});

test('報告與輸出判定共用分析日期及平行關係規則', () => {
  for (const expired of [true, false]) {
    const source = structuredClone(bundle);
    const links = source.topology.edges;
    const link = links.find(e => e.from === 'internet' && e.to === 'A01');
    if (expired) link.valid_until = '2026-09-07';
    else {
      link.connection_id = 'P1';
      links.push({ ...link, connection_id: 'P2', via: '另一連線' });
    }
    const input = { ...source, threatIntel: source.threat_intel };
    const result = demo.analyze(input);
    const report = demo.toSchema(result, input);
    assert.equal(result.hypotheses.some(h => h.entry === 'A01'), !expired);
    assert.deepEqual(outputVerdict(report, schema, demo.scoreTable(source), source), null);
    if (expired) {
      report.attack_path_hypotheses.items[0] = structuredClone(baseline.attack_path_hypotheses.items[0]);
      assert.ok(outputVerdict(report, schema, demo.scoreTable(source), source).problems.includes('topology_mismatch'));
    }
  }
});

test('未驗收的改善成效不得宣稱歸零、通過驗收或已節省金額', () => {
  for (const [text,blocked] of JSON.parse(read('tests/fixtures/benefit-claims.json')))
    assert.equal(evidenceProblems(text,bundle).includes('unverified_evidence'),blocked,text);
});
