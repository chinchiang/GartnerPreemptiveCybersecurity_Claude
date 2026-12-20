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
    if (report.data_quality.decision_review) delete report.data_quality.decision_review.briefing;
    delete report.meta.briefing_version;
    delete report.meta.path_version;
    delete report.meta.score_version;
    if (report.data_quality.decision_review) delete report.data_quality.decision_review.precision;
    for (const row of report.data_quality.decision_review?.score_audit.rows ?? []) {
      delete row.stability;
      delete row.control_basis;
    }
    if (report.data_quality.decision_review) delete report.data_quality.decision_review.path_assurance;
    delete report.meta.decision_version;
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

test('主要效益排除不適用、未確認、暫時緩解、受阻與缺成本，分享時不透露費用', () => {
  const r=sample();
  for (const fit of ['no','unknown','yes']) {
    const rows = [
      {id:'F001',fit,extra:0,hours:1,state:'pending',after:[]},
      {id:'F003',fit:'yes',extra:0,hours:1,state:'pending',after:['F001']},
      {id:'F009',fit:'yes',extra:0,hours:1,state:'pending',after:[]},
      {id:'F012',fit:'yes',extra:null,hours:1,state:'pending',after:[]}
    ];
    for (const totalBudget of [null,0,22222]) {
      const plan=demo.planRemediation(r,rows,{rate:11111,budget:44444,totalBudget});
      demo.applyDecision(r,plan);
      const main=r.report.executive_summary.decision.lines.find(s=>s.startsWith('主要效益試算'));
      const included=fit==='yes' && totalBudget ? 2 : 0;
      assert.ok(main.includes(totalBudget===null?'暫停估算':'納入 '+included+' 項'));
      const share=demo.shareReport(r);
      assert.ok(share.includes(main));
      assert.doesNotMatch(share,/11111|22222|44444|F001/);
    }
  }
});

test('尚未產生完整報告的原始分析也須核對分級與胃納',()=>{
  const {data}=prepare(scenarios[0]);
  for (const riskAppetite of ['typo','',null,[]])
    assert.throws(()=>demo.analyze(data,{riskAppetite}),/胃納/);
  const raw=demo.analyze(data);
  raw.findings[0].priority='P4';
  for (const mode of [false,true]) assert.throws(()=>demo.shareReport(raw,mode),/數值異常/);
});

test('各種分享狀態都須核對分數、分級、拓樸、路徑數與補證數',()=>{
  for (const state of ['selected','invalid','unselected']) {
    const r=sample();
    const plan=demo.planRemediation(r,[{id:'F001',state:'pending',hours:1,after:[]}]);
    demo.applyDecision(r,state==='selected'?plan:null,state==='invalid');
    const d=r.report.executive_summary.decision;
    const pending=d.pending_paths;
    d.topology=false;
    d.pending_paths=null;
    for (const mode of [false,true]) assert.throws(()=>demo.shareReport(r,mode),/數值異常/);
    d.topology=true;
    d.pending_paths=pending;
    for (const [obj,key,value] of [[r.findings[0],'priority','P4'],[r.findings[1],'score',72],
      [d,'topology',false],[d,'pending_paths',0],[d,'conflicts',999],[d,'limited',true],
      [r.hypotheses[0],'feasibility',0.01],[r.hypotheses[0].nodes,0,'A99'],
      [r.report.executive_summary.verified_counts,'P1',0],[r,'hypotheses',[]]]) {
      const old=obj[key];
      obj[key]=value;
      for (const mode of [false,true]) assert.throws(()=>demo.shareReport(r,mode),/數值異常/);
      obj[key]=old;
    }
  }
});

test('詳細試算未確認適用性不得回報已改善，既有人力模式保留',()=>{
  const r=sample(), row={id:'F001',after:[],hours:1,state:'reviewed',checked:true};
  for (const fit of [undefined,'unknown','no'])
    assert.match(demo.planRemediation(r,[{...row,fit}],{totalBudget:100}).error,/適用/);
  assert.equal(demo.planRemediation(r,[row]).reported.completed,1);
  assert.equal(demo.planRemediation(r,[{...row,fit:'yes'}],{totalBudget:0}).reported.completed,1);
});

test('分享前重算效益，範圍內的假數字和偷換前置條件仍須拒絕',()=>{
  for (const edit of [
    (d,a)=>{a.estimate.p1++;a.estimate.p2--;},
    (d,a)=>a.estimate.fewer_assets=0,
    (d,a)=>a.fit[0]='no',
    (d,a)=>a.extra_twd[0]++,
    (d,a,t)=>t.reviews[0].after=['F002'],
    (d,a)=>a.verified=true,
    d=>d.remaining_reported--,
    d=>d.fewer_assets=0
  ]) {
    const r=sample();
    const rows=['F001','F002'].map((id,i)=>({id,fit:'yes',hours:1,extra:10,after:i?['F001']:[],state:'pending'}));
    demo.applyDecision(r,demo.planRemediation(r,rows,{rate:100,budget:200,totalBudget:220}));
    const trace=r.report.data_quality.traceability;
    edit(r.report.executive_summary.decision,trace.allocation.assessment,trace);
    for (const mode of [false,true]) assert.throws(()=>demo.shareReport(r,mode),/數值異常/);
  }
});

test('重大衝擊依發現序號複核，含 P3、P4，正式分數與分享遮罩不變',()=>{
  for (const field of ['safety_impact','outage_impact','recovery_impact']) {
    const {data}=prepare(scenarios[0]);
    const base=demo.analyze(data);
    const scores=r=>r.findings.map(f=>[f.finding_id,f.score,f.priority]);
    for (const a of data.assets) a[field]=5;
    const r=demo.analyze(data);
    r.report=demo.toSchema(r,data);
    assert.deepEqual(scores(r),scores(base));
    assert.equal(r.report.human_review_points[0].status,'pending');
    assert.equal(r.reviewPoints[0].stage,'重大衝擊複核');
    assert.match(r.report.data_quality.decision_review.briefing.lines.at(-1),/13、14。$/);
    assert.match(demo.shareReport(r),/重大衝擊複核　14 項/);
    assert.doesNotMatch(demo.shareReport(r),/發現序號|F001/);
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

import {cases, budget} from '../tests/decision-cases.mjs';
import {outputVerdict} from './output-verdict.mjs';

test('無來源檔時核對決策、追溯、試算與舊版，固定清冊不受排列影響',()=>{
  const schema=JSON.parse(readFileSync(new URL('../skills/shared/output-schema.json',import.meta.url)));
  const sets=new Map();
  for (const [name,valid,report] of cases()) {
    const original=structuredClone(report);
    const verdict=outputVerdict(report,schema);
    assert.deepEqual(report,original,name);
    assert.deepEqual(outputVerdict(report,schema),verdict,name);
    assert.equal(verdict===null,valid,name+JSON.stringify(verdict));
    if (!name.includes('%')) continue;
    const p=parseInt(name);
    const observed=[report.data_quality.decision_review.inventory_ids.toSorted(),
      report.exposure_priorities.items.map(f=>[f.finding_id,f.score]),report.attack_path_hypotheses.items.map(h=>h.node_ids)];
    assert.equal(observed[0].length,12*p/100);
    if (sets.has(p)) assert.deepEqual(observed,sets.get(p),name);
    else sets.set(p,observed);
    if (p===50) {
      assert.equal(observed[1][0][1],86);
      assert.equal(observed[2].length,3);
    }
  }
});

test('相同成本可區分兩項替代方案，分享不帶工時、時薪或識別資訊',()=>{
  for (const [hours,key] of [[[4,1,2],'F003'],[[4,2,1],'F012']]) {
    const r=budget(hours);
    assert.equal(r.report.executive_summary.decision.cost,5600);
    assert.deepEqual(r.report.data_quality.traceability.allocation.alternative.included,[key]);
    for (const mode of [true,false])
      assert.doesNotMatch(JSON.stringify(demo.shareReport(r,mode)),/5600|800 元|hourly_twd|hours|F003|F012|allocation/);
  }
});

test('以完整精度計分，前十名邊界不拆開同分群組', () => {
  const row={rank:9,tied:3,likelihood:{exposure:11},impact:{base:6.125}};
  assert.equal(demo.rankingNote(row),'套用上下限後為 61.3 分，分數較高者 8 筆，可能性已受上下限限制，同分時代碼順序不代表優先差異，前十名含全部並列項目');
  assert.doesNotMatch(demo.rankingNote({...row,tied:2}),/前十名/);
  assert.doesNotMatch(demo.rankingNote({...row,rank:11}),/前十名/);
  assert.match(demo.rankingNote({...row,impact:{base:12}}),/100 分.*影響已受/);
});
