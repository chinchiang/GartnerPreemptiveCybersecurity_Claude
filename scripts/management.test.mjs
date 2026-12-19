// management.test.mjs — 管理摘要去識別化、決策及同分重排
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prepare, scenarios } from './scenarios.mjs';
import demo from '../assets/demo.js';

const sample = () => prepare(scenarios[0]).data;

test('完整精度重算與單筆順位對照，分享摘要不含識別碼或輸入明細', () => {
  const data = sample();
  for (const weights of [{}, {control:0, impact:1.8, identity:0.32}, {impact:0}]) {
    const result = demo.analyze(data, {weights});
    result.report = demo.toSchema(result, data);
    const review = result.report.data_quality.decision_review;
    const audit = review.score_audit;
    const bounded = terms => Math.min(10, Math.max(0, Object.values(terms).reduce((a,b) => a+b, 0)));
    for (const [i, row] of audit.rows.entries()) {
      const f = result.findings[i];
      assert.equal(row.finding_id, f.finding_id);
      assert.equal(row.impact.base, (row.business + row.data) * audit.weights.impact);
      assert.equal(demo.round1(bounded(row.likelihood) * bounded(row.impact)), f.score);
      const trial = review.rank_review.find(m => m.finding_id === row.finding_id);
      const next = trial?.score ?? f.score;
      assert.equal(row.solo_rank, 1 + result.findings.filter(x => x !== f && x.score > next).length);
      assert.equal(row.adjusted_rank, trial?.to ?? row.rank);
      assert.equal(Boolean(row.drivers.length), review.calibration[i].crosses);
      if (weights.impact === 0) assert.deepEqual([row.rank,row.tied,row.adjusted_tied], [1,14,14]);
    }
    if (!Object.keys(weights).length) {
      const row = audit.rows.find(r => r.finding_id === 'F009');
      assert.deepEqual([row.rank,row.solo_rank,row.adjusted_rank,row.cause], [3,3,1,'其他項目移動']);
      assert.deepEqual(audit.rows.find(r => r.finding_id === 'F006').drivers, ['權重','訊號重疊','控制折抵']);
      assert.match(demo.shareReport(result), /4 項分數不變/);
    }
    for (const technical of [true,false])
      assert.doesNotMatch(JSON.stringify(demo.shareReport(result,technical)), /score_audit|F009|inventory_ids|intel_hits/);
  }
});

test('逐入口複核保留有獨立證據的路線，另列分數未變但名次改變的發現', () => {
  const data = sample();
  function run() {
    const r = demo.analyze(data);
    r.report = demo.toSchema(r, data);
    return r;
  }
  const r = run(), review = r.report.data_quality.decision_review;
  assert.deepEqual(review.rank_review.find(f => f.finding_id === 'F009'),
    {finding_id:'F009', from:3, to:1, score:72.5, priority:'P1', crosses:false});
  assert.deepEqual(review.rank_review.filter(f => f.crosses).map(f => f.finding_id), ['F003','F012','F005']);
  assert.deepEqual(r.report.executive_summary.evidence_review, {priority_changes:3, paths_to_check:9});
  assert.match(demo.shareReport(r), /3 項可能跨級。9 條假設待補證/);
  assert.doesNotMatch(demo.shareReport(r), /F009|A01|vpn-gw/);
  const day = data.scope.analysis_date;
  const fresh = {valid_from:day, valid_until:day, last_observed:day, via:'紀錄', trust:'network'};
  data.topology = {crown_jewels:['A06'], edges:[
    {...fresh,from:'internet',to:'A01'}, {...fresh,from:'A01',to:'A06'},
    {...fresh,from:'A01',to:'A04',trust:'identity'}, {...fresh,from:'A04',to:'A06'},
    {...fresh,from:'internet',to:'A02'}, {...fresh,from:'A02',to:'A06',trust:'identity'}
  ]};
  const mixed = run();
  const changed = mixed.report.data_quality.decision_review.rank_review;
  const at = id => changed.find(f => f.finding_id === id)?.score ?? mixed.findings.find(f => f.finding_id === id).score;
  assert.equal(at('F001'), mixed.findings.find(f => f.finding_id === 'F001').score);
  assert.ok(at('F003') < mixed.findings.find(f => f.finding_id === 'F003').score);
  data.topology.edges.splice(1,1);
  assert.ok(run().report.data_quality.decision_review.rank_review.some(f => f.finding_id === 'F001'));
});

test('單因子校準涵蓋未換順位的分數，跨級採原始門檻及含等號規則', () => {
  const data = sample();
  for (const [riskAppetite, thresholds] of [['strict', [50,30,15]], ['balanced',[60,40,20]], ['tolerant',[70,50,25]]]) {
    const params = { riskAppetite };
    const result = demo.analyze(data, params);
    const rows = demo.toSchema(result, data).data_quality.decision_review.calibration;
    const scoreMap = r => new Map(r.findings.map(f => [f.finding_id, f.score]));
    const variants = [scoreMap(demo.analyze({...data, topology:{...data.topology, edges:[]}}, params))];
    for (const key of ['exposure','exploit','identity','control','intel','impact']) {
      const weights = ['identity','control'].includes(key) ? [0.7, 0.9] : [0.9, 1.1];
      for (const value of weights) variants.push(scoreMap(demo.analyze(data, {...params, weights:{[key]:value}})));
    }
    assert.equal(rows.length, 14);
    for (const f of result.findings) {
      const scores = [f.score, f.sensitivity.strongest_only.score, f.sensitivity.without_credit.score,
        ...variants.map(m => m.get(f.finding_id))];
      const {low, high, margin, crosses} = rows.find(r => r.finding_id === f.finding_id);
      assert.deepEqual([low, high], [Math.min(...scores), Math.max(...scores)]);
      assert.equal(margin, Math.min(...thresholds.map(t => Math.abs(Math.round(f.score * 10) - 10 * t))) / 10);
      assert.equal(crosses, thresholds.some(t => low < t && high >= t));
    }
    if (riskAppetite === 'balanced') {
      assert.equal(rows.filter(r => r.crosses).length, 7);
      assert.deepEqual(rows.find(r => r.finding_id === 'F006'),
        {finding_id:'F006', low:35.6, high:69.2, margin:0.4, crosses:true});
    }
  }
});

test('路徑並存時逐段顯示所有證據缺口，不受另一條完整路線影響', () => {
  const data = sample();
  const day = data.scope.analysis_date;
  const e = {trust:'network', via:'合成', valid_from:day, valid_until:day, last_observed:day};
  const indirect = {from:'A01',to:'A04',trust:'identity',via:'信任'};
  data.topology = { crown_jewels:['A06'], edges:[
    {...e, from:'internet',to:'A01',trust:'exposed'}, {...e,from:'A01',to:'A06'},
    indirect, {...e,from:'A04',to:'A06'}
  ] };
  const report = demo.toSchema(demo.analyze(data), data);
  const review = report.data_quality.decision_review;
  assert.equal(review.evidence.network_basis, 'candidate');
  assert.equal(review.path_checks.length, 2);
  for (const [i, path] of report.attack_path_hypotheses.items.entries()) {
    const expected = path.node_ids.includes('A04') ? [2] : [];
    assert.deepEqual(review.path_checks[i], {missing_period:expected, missing_observation:expected, non_network:expected});
  }
  Object.assign(indirect, {valid_from:day, valid_until:day, last_observed:day});
  data.topology.edges.splice(1,1);
  const isolated = demo.toSchema(demo.analyze(data), data).data_quality.decision_review;
  assert.equal(isolated.evidence.network_basis, 'unknown');
  assert.deepEqual(isolated.path_checks, [{missing_period:[], missing_observation:[], non_network:[2]}]);
});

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

test('逐段來源僅在本機可見範圍，停用拓樸及兩種分享版均不附上', () => {
  const data = sample();
  const marker = 'PrivateLink901';
  data.topology.edges[0].connection_id = marker;
  data.topology.edges.push({from:'internet', to:'OUTSIDE', connection_id:'FilteredLink', trust:'network', via:'外部'});
  for (const params of [{}, {inventoryCompleteness:0}, {inputs:{topology:false}}]) {
    const result = demo.analyze(data, params);
    result.report = demo.toSchema(result, data);
    const segments = result.report.data_quality.decision_review.evidence.segments;
    assert.ok(!JSON.stringify(segments).includes('FilteredLink'));
    if (Object.keys(params).length) assert.deepEqual(segments.rows, []);
    else assert.ok(segments.rows.some(row => row.connection_id === marker));
    for (const technical of [true,false])
      assert.doesNotMatch(JSON.stringify(demo.shareReport(result, technical)), /segments|PrivateLink901|FilteredLink|last_observed/);
  }
});

test('聯合試算只取最強訊號並只保留近期回報有效的控制折抵，原始分級不變',()=>{
  const data = sample();
  function run(params={}) {
    const result = demo.analyze(data, params);
    result.report = demo.toSchema(result,data);
    const rows = result.report.data_quality.decision_review.score_audit.rows;
    for (const row of rows) {
      assert.equal(row.stability.rank, 1+rows.filter(x=>x.stability.combined>row.stability.combined).length);
      assert.equal(row.stability.near, result.thresholds.some(t=>Math.abs(t-result.findings[row.rank-1].score)<=1));
    }
    assert.doesNotMatch(JSON.stringify(demo.shareReport(result,true)),/control_basis|verified_only|assessed_on|stability/);
    return Object.fromEntries(rows.map(row=>[row.finding_id,row]));
  }
  const base=run();
  assert.deepEqual(base.F006.stability,{signals:3,overlap:2.4,verified_only:69.2,combined:45.2,
    priority:'P2',capped:false,near:true,rank:9});
  assert.equal(base.F001.stability.capped,true);
  assert.equal(base.F001.stability.combined,76.2);
  assert.equal(base.F009.stability.priority,'P2');
  assert.equal(base.F009.rank,3);
  assert.equal(base.F009.stability.rank,8);
  assert.equal(run({weights:{impact:0}}).F009.stability.rank,1);
  const fallback = run({inputs:{epss:false}}).F001;
  assert.equal(fallback.stability.signals,3);
  assert.equal(fallback.likelihood.kev,undefined);
  assert.equal(fallback.likelihood.epss,undefined);
});

test('控制狀態矛盾、失效、僅偵測、過期與未來日期均不折抵',()=>{
  const data=sample();
  const control={name:'合成',control_id:'K',coverage_assets:['A01'],gaps:[],mode:'preventive',
    maturity:'managed',effectiveness:'verified',assessed_on:'2026-06-10'};
  function run(...controls) {
    data.controls={controls};
    const r=demo.analyze(data);
    return demo.toSchema(r,data).data_quality.decision_review.score_audit.rows.find(x=>x.finding_id==='F001');
  }
  const one=run(control,control);
  assert.deepEqual(one.control_basis,{verified:1});
  assert.equal(one.likelihood.credit,-0.48);
  for(const patch of [{mode:'detect_only'},{gaps:['A01']},{assessed_on:'2026-06-09'},
    {assessed_on:'2026-09-09'},{assessed_on:'2026-02-30'},{assessed_on:undefined},{effectiveness:'failed'},
    {effectiveness:'partial'},{effectiveness:'unknown'}]) {
    const other={...control,...patch};
    assert.equal(run(other).inputs.controls,0);
    assert.deepEqual(run(control,other).control_basis,{unknown:1});
    assert.deepEqual(run(other,control).control_basis,{unknown:1});
  }
});
