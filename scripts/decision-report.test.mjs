// decision-report.test.mjs — 決策摘要、技術追溯與跨格式相容性
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import demo from "../assets/demo.js";
import { prepare, scenarios, runScenario } from './scenarios.mjs';

test('移除新增決策與追溯欄位後，八種報告摘要符合 2212ea7', () => {
  const baseline = JSON.parse(readFileSync(new URL('../tests/fixtures/p613-reports.json',import.meta.url)));
  assert.equal(scenarios.length,8);
  for (const spec of scenarios) {
    const { report } = runScenario(spec);
    delete report.executive_summary.decision;
    delete report.data_quality.traceability;
    assert.equal(createHash('sha256').update(JSON.stringify(report)).digest('hex'),baseline[spec.id],spec.id);
  }
});

function sample(spec = scenarios[0], params = {}) {
  const { data, inputs } = prepare(spec);
  const result = demo.analyze(data, { inputs, ...params });
  result.report = demo.toSchema(result, data);
  return result;
}

test('八種清冊按授權範圍核對每一筆發現、路徑、措施、驗證提案及分享內容', () => {
  for (const spec of scenarios) {
    const result = sample(spec);
    const { executive_summary:summary, data_quality:quality } = result.report;
    const trace = quality.traceability;
    if (spec.id === 'unauthorized') {
      assert.equal(summary.decision, undefined);
      assert.equal(trace, undefined);
      assert.throws(() => demo.applyDecision(result,null), /授權/);
      assert.throws(() => demo.shareReport(result,true), /授權/);
      continue;
    }
    const d = summary.decision;
    const text = demo.shareReport(result);
    assert.equal(d.status,'unselected');
    assert.equal(d.verified,null);
    assert.equal(d.selected,null);
    assert.equal(d.highest,result.findings[0].score);
    assert.match(text,/優先決策.*延後/);
    assert.ok(d.lines.slice(1).every(line => text.includes(line)));
    assert.equal(demo.shareReport(result,true).summary,text);
    assert.equal(trace.reviews,null);
    assert.equal(trace.assets.flatMap(row => row.findings).length,spec.expected[0]);
    assert.equal(trace.assets.flatMap(row => row.actions).length,spec.expected[2]);
    for (const row of trace.assets) {
      assert.ok(quality.decision_review.inventory_ids.includes(row.asset_id));
      assert.deepEqual(row.findings,result.findings.filter(f=>f.asset_id===row.asset_id).map(f=>f.finding_id));
      assert.deepEqual(row.paths,result.hypotheses.filter(h=>h.nodes.includes(row.asset_id)).map(h=>h.id));
      assert.deepEqual(row.actions,result.recs.filter(a=>a.asset_id===row.asset_id).map(a=>a.finding_id));
    }
    assert.deepEqual(trace.proposals.map(p=>p.path_id),result.hypotheses.slice(0,3).map(p=>p.id));
    if (spec.id === 'missing') {
      assert.equal(d.pending_paths,null);
      assert.match(text,/未提供或未啟用拓樸/);
    }
    if (spec.id === 'conflict') assert.match(text,/清冊不支持 1 筆/);
  }
});

test('預算零元、缺值、受阻、未驗收、輸入錯誤及取消試算彼此可區分', () => {
  const r = sample();
  const baseline = structuredClone(r.report);
  const current = () => r.report.executive_summary.decision;
  const selected = (hours,budget) => demo.planRemediation(r,[
    {id:'F009',hours:0,after:[],state:'partial'},
    {id:'F001',hours,after:['F009'],state:'pending'}
  ], {rate:777,budget});
  demo.applyDecision(r,selected(null,0));
  assert.equal(current().cost,null);
  assert.equal(current().budget,0);
  assert.equal(current().remaining_funded,null);
  assert.equal(current().blocked,1);
  assert.equal(current().reported,0);
  assert.equal(current().remaining_planned,8);
  assert.match(current().lines.join(''),/預算 0 元，全案成本 待補/);
  demo.applyDecision(r,selected(1,1000));
  assert.equal(current().fewer_assets,0);
  assert.equal(current().remaining_funded,8);
  assert.ok(r.report.data_quality.traceability.reviews.find(x=>x.finding_id==='F001').blocked);
  current().lines.push('PRIVATE');
  assert.doesNotMatch(JSON.stringify(demo.shareReport(r,true)),/PRIVATE|1000 元|777 元|F001|F009|A01|evidence_ref/);
  demo.applyDecision(r,null,true);
  assert.equal(current().status,'invalid');
  assert.equal(current().budget,null);
  assert.equal(r.report.data_quality.traceability.reviews,null);
  assert.match(demo.shareReport(r),/暫停列示/);
  demo.applyDecision(r,null);
  assert.deepEqual(r.report,baseline);
  const empty = sample(scenarios[0],{inventoryCompleteness:0});
  assert.equal(empty.report.executive_summary.decision.highest,null);
  assert.match(demo.shareReport(empty),/無法判定剩餘風險/);
});
