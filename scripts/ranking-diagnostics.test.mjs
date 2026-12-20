// ranking-diagnostics.test.mjs — 核對訊號試算、缺值分級與候選排序。
import test from 'node:test';
import assert from 'node:assert/strict';
import demo from '../assets/demo.js';
import {prepare,scenarios} from './scenarios.mjs';

function run(data,params={}) {
  const result=demo.analyze(data,params);
  const report=result.report=demo.toSchema(result,data);
  const json=JSON.stringify(report);
  const review=report.data_quality.decision_review;
  const diagnostics=demo.rankingDiagnostics(review,result.thresholds);
  assert.equal(JSON.stringify(report),json);
  return {result,review,diagnostics};
}

test('候選清單含門檻同分，進出分開計數，反序與胃納不改正式評分',()=>{
  const {data}=prepare(scenarios[0]);
  const first=run(data);
  const {lists}=first.diagnostics;
  assert.deepEqual(lists.P1,{before:5,after:0,entered:0,left:5});
  assert.deepEqual(lists[5],{before:5,after:5,entered:1,left:1});
  assert.equal(lists[10].entered+lists[10].left,first.review.precision.top_changes);
  assert.deepEqual(lists[20],{before:14,after:14,entered:0,left:0});
  data.vulnerabilities.reverse();
  assert.deepEqual(run(data).diagnostics,first.diagnostics);
  const tied=run(data,{weights:{impact:0}}).diagnostics;
  assert.deepEqual(tied.lists[5],{before:14,after:14,entered:0,left:0});
  const empty=run(data,{inventoryCompleteness:0}).diagnostics;
  assert.deepEqual(empty.rows,[]);
  assert.equal(empty.lists.P1.before,0);
});

test('逐項排除訊號從上限前重算，保留正式分級與缺值跨級原因',()=>{
  const {data}=prepare(scenarios[0]);
  const {result,diagnostics}=run(data);
  const f=result.findings[0], row=diagnostics.rows[0];
  assert.deepEqual(diagnostics.pairs,{'exploit+epss':7,'exploit+kev':1,'exploit+intel':4,
    'epss+kev':1,'epss+intel':4,'kev+intel':1});
  assert.equal(f.score,86);
  assert.equal(row.without.intel,86);
  assert.equal(row.without.kev,86);
  assert.equal(diagnostics.rows[7].possibleP1,true);
  assert.equal(diagnostics.rows[5].possibleP1,false);
  const missing=run(data,{inputs:{epss:false}}).diagnostics.rows[0];
  assert.ok(missing.missing.includes('EPSS') && missing.missing.includes('KEV'));
  assert.ok(!('epss' in missing.without) && !('kev' in missing.without));
  assert.doesNotMatch(demo.shareReport(result),/逐項排除|first_seen|2026-09-03/);
});

test('多情境三種胃納，明細回算須符合正式分數與 P1 數量',()=>{
  for (const spec of scenarios) {
    const {data,inputs,bundle}=prepare(spec);
    if (!bundle) continue;
    for (const riskAppetite of ['strict','balanced','tolerant']) {
      const {result,diagnostics}=run(data,{inputs,riskAppetite});
      assert.deepEqual(diagnostics.rows.map(r=>r.baseline),result.findings.map(f=>f.score));
      assert.equal(diagnostics.lists.P1.before,result.findings.filter(f=>f.priority==='P1').length);
    }
  }
});

test('門檻等號列入 P1，零加分不算重疊，未達上限可見個別訊號差異',()=>{
  const row={inputs:{},likelihood:{exploit:4,epss:2,kev:0},impact:{base:10,crown:0,entry:0},rank:1};
  const precision={low:[59.9],high:[60],independent:[59.9],rank:[1]};
  const d=demo.rankingDiagnostics({precision,score_audit:{rows:[row]}},[60,40,20]);
  assert.deepEqual(d.lists.P1,{before:1,after:0,entered:0,left:1});
  assert.deepEqual(d.rows[0].without,{exploit:20,epss:40});
  assert.equal(d.rows[0].possibleP1,true);
  assert.equal(d.pairs['epss+kev'],0);
});
