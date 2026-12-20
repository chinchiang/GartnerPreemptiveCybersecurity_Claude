// planning.test.mjs — 改善排程、人力預算及依回報計算的殘餘風險
import test from 'node:test';
import assert from 'node:assert/strict';
import demo from '../assets/demo.js';
import { prepare, scenarios } from './scenarios.mjs';

const sample = () => demo.analyze(prepare(scenarios[0]).data);
const choice = (id, hours, after = [], state = 'pending') => ({ id, hours, after, state });

const priced = (id, extra=0, after=[])=>({...choice(id,1,after),fit:'yes',extra});
const review = (rows,totalBudget,budget)=>demo.planRemediation(sample(),rows,{rate:100,budget,totalBudget}).budget_review;

test('可編列成本排除不適用、暫緩及缺成本的前置鏈，保留因預算跳過的可行鏈',()=>{
  const rows=[priced('F001',50),priced('F002',0,['F001']),{...priced('F003',700),fit:'no'},
    priced('F012',10,['F003']),priced('F009'),priced('F006',null),priced('F008',0,['F006'])];
  const r=review(rows,149,99);
  assert.deepEqual(r.funding,{eligible:2,excluded:5,labor_twd:200,extra_twd:50,total_twd:250,
    labor_gap_twd:101,total_gap_twd:101,reported_outside:0});
  assert.equal(r.scheduled.cost_twd,0);
  assert.deepEqual(r.alternative.included,[]);
  assert.equal(review(rows,250).funding.labor_gap_twd,null);
  assert.equal(review(rows,250,200).funding.total_gap_twd,0);
  assert.deepEqual(review(rows,250,200).alternative.included,['F001','F002']);
  assert.equal(review([{...priced('F001'),state:'reviewed',checked:true}],0).funding.reported_outside,1);
});

test('替代方案保留剩餘最高分的取捨，驗收失敗連同相依項目重算',()=>{
  const rows=[priced('F001',100),priced('F003'),priced('F012',0,['F003'])];
  const r=review(rows,200,200);
  assert.deepEqual(r.tradeoff,{added:['F003','F012'],removed:['F001'],extra_twd:0,extra_labor_twd:100,
    fewer_p1:1,fewer_p2:0,fewer_assets:2,higher_peak:true});
  assert.deepEqual(r.alternative.worst,{finding_id:'F003',lost_fixes:2,extra_p1:2,lost_assets:2});
  assert.equal(r.alternative.stress,'tested');
  assert.equal(review(rows,0,0).alternative.stress,'empty');
  assert.equal(review(rows,0,0).tradeoff.higher_peak,false);
});

test('相依措施組合以手列可行集合核對 256 種上限，成本和資產效益不重計',()=>{
  const data=sample();
  const rows=[priced('F001',20),priced('F002',0,['F001']),priced('F003',50),priced('F012',0,['F003'])];
  // 各組依 P1、完全解除的資產、P2、成本預先排好。未解除 F002 時 A01 仍有 P2。
  const options=[
    [470,400,3,3,1],[370,300,3,2,0],[370,300,2,2,1],[250,200,2,2,0],
    [270,200,2,1,0],[220,200,1,1,1],[150,100,1,1,0],[120,100,1,0,0],[0,0,0,0,0]
  ];
  const caps=[0,99,100,119,120,149,150,199,200,220,250,270,300,370,400,470];
  for (const budget of caps) for (const totalBudget of caps) {
    const {alternative:a,funding:f}=demo.planRemediation(data,rows,{rate:100,budget,totalBudget}).budget_review;
    const [cost,labor,p1,assets,p2]=options.find(([t,l])=>t<=totalBudget && l<=budget);
    assert.deepEqual([a.cost_twd,a.labor_twd,a.p1,a.fewer_assets,a.p2],[cost,labor,5-p1,assets,3-p2]);
    assert.deepEqual([f.total_twd,f.labor_twd,f.extra_twd],[470,400,70]);
  }
});

test('總預算邊際效益只在最後一筆高優先發現解除時計入，部分改善與已回報分開',()=>{
  const rows=[{...priced('F001',20),state:'reviewed',checked:true},
    {...priced('F002',30,['F001']),state:'partial'}];
  const r=review(rows,250);
  assert.deepEqual(r.marginal.map(m=>[m.finding_id,m.cost_twd,m.remaining_on_asset,m.partial]),
    [['F001',120,1,false],['F002',130,0,true]]);
  assert.deepEqual([r.scheduled.fewer_assets,r.reported.fewer_assets,r.reported.partial_assets],[1,0,1]);
  assert.equal(r.verified,false);
  assert.match(demo.budgetDecisionNote(r),/仍有 0 筆.*可再解除 1 筆.*不得重複認列/);
  assert.match(demo.budgetDecisionNote(review(rows,249)),/仍有 1 筆.*可再解除 0 筆/);
  const done=review(rows.map(r=>({...r,state:"reviewed",checked:true})),250);
  assert.equal(done.reported.fewer_assets,1);
  assert.equal(done.funding.reported_outside,0);
  assert.match(demo.budgetDecisionNote(done),/可再解除 0 筆/);
  assert.equal(review(rows,249).scheduled.fewer_assets,0);
  assert.equal(review(rows,null),null);
  assert.equal(review(rows,250,0).reported.p1,5);
});

test('總預算替代方案列出取捨，重排前置與相依項目，不能超出任一上限',()=>{
  const rows=[priced('F001',100),priced('F003'),priced('F012',0,['F003'])];
  for (const cap of [0,99,100,199,200,299,300,399,400]) {
    for (const labor of [null,0,99,100,199,200,300]) {
      const {scheduled,alternative:a}=review(rows,cap,labor);
      const n=Math.min(labor==null?3:Math.floor(labor/100),cap>=400?3:Math.min(2,Math.floor(cap/100)));
      assert.deepEqual(a.included,n===3?['F001','F003','F012']:['F003','F012'].slice(0,n));
      assert.equal(a.cost_twd,n===3?400:100*n);
      assert.equal(a.labor_twd,100*n);
      assert.equal(a.p1,5-n);
      assert.equal(a.fewer_assets,Math.min(n,2));
      if (cap===200 && labor===200) {
        assert.equal(scheduled.highest,74.9);
        assert.equal(a.highest,86);
        assert.equal(scheduled.fewer_assets,0);
      }
    }
  }
});

test('成本缺漏、暫時緩解、不適用與未確認不可作為替代方案前置，零元可納入',()=>{
  for (const first of [priced('F009'),priced('F001',null),{...priced('F001'),hours:null},
    {...priced('F001'),fit:'no'},{...priced('F001'),fit:'unknown'}]) {
    const r=review([first,priced('F003',0,[first.id]),{...priced('F012'),hours:0}],500);
    assert.deepEqual(r.alternative.included,['F012']);
    assert.equal(r.alternative.cost_twd,0);
    assert.equal(r.scheduled.cost_twd,0);
  }
  const r=demo.planRemediation(sample(),[priced('F003')],{totalBudget:100}).budget_review;
  assert.deepEqual(r.alternative.included,[]);
  assert.equal(r.scheduled.stress,'empty');
});

test('總預算單項失敗沿相依關係去重，未排入者不認列損失',()=>{
  const rows=[priced('F001'),priced('F003',0,['F001']),priced('F012',5,['F001','F003'])];
  assert.deepEqual(review(rows,305).scheduled.worst,{finding_id:'F001',lost_fixes:3,extra_p1:3,lost_assets:2});
  assert.equal(review(rows,304).scheduled.worst.lost_fixes,2);
});

test('預算最佳組合可跳過首筆超支，遵守前置、成本、資產去重及上限', () => {
  const result = sample();
  const run = (rows, budget) => demo.planRemediation(result, rows, {rate:100, budget});
  const rows = [choice('F001', 6), choice('F003', 2), choice('F012', 2), choice('F009', 0)];
  const plan = run(rows, 400);
  assert.deepEqual(plan.budget_scenario.included, []);
  assert.deepEqual(plan.alternative.included, ['F003','F012']);
  assert.equal(plan.alternative.p1, 2);
  assert.equal(plan.alternative.fewer_assets, 2);
  assert.equal(plan.alternative.cost_twd, 400);
  assert.equal(plan.alternative.verified, false);
  rows[1].after = ['F001'];
  assert.deepEqual(run(rows, 400).alternative.included, ['F012']);
  rows[2].after = ['F009'];
  assert.deepEqual(run(rows, 400).alternative.included, []);
  assert.deepEqual(run([choice('F001',1), choice('F003',2)],200).alternative.included, ['F003']);
  assert.deepEqual(run([choice('F003',2), choice('F012',1)],200).alternative.included, ['F012']);
  assert.equal(run([choice('F003',null)],100).alternative, null);
  assert.deepEqual(run([choice('F003',0)],0).alternative.included, ['F003']);
  const many = Array.from({length:17}, (_, i) => choice('new' + i, 1));
  for (const row of many) {
    result.findings.push({...result.findings[0], finding_id:row.id});
    result.recs.push({...result.recs[0], finding_id:row.id});
  }
  assert.equal(run(many, 100).alternative.status, 'limit');
});

test('同資產高優先發現全部移除才計一次，人工回報、預算與完整排程分開估算', () => {
  const result = sample();
  const first = choice('F001', 2);
  const second = choice('F002', 2, ['F001']);
  const run = () => demo.planRemediation(result, [first, second], {rate:800, budget:2000}).benefits;
  const b = run();
  assert.deepEqual(b.planned, {before:7, remaining:6, fewer:1, assumed_fixes:2, cost_per_asset_twd:3200, verified:false});
  assert.deepEqual(b.funded, {before:7, remaining:7, fewer:0, assumed_fixes:1, cost_per_asset_twd:null, verified:false});
  assert.equal(b.reported.fewer, 0);
  Object.assign(first, {state:'reviewed', checked:true});
  assert.equal(run().reported.fewer, 0);
  Object.assign(second, {state:'reviewed', checked:true});
  assert.equal(run().reported.fewer, 1);
  assert.equal(run().reported.verified, false);
  first.hours = null;
  assert.equal(run().planned.cost_per_asset_twd, null);
  assert.equal(run().funded, null);
  assert.equal(result.findings.length, 14);
});

test('暫時緩解及尚未能完成的相依項目不可提前認列效益', () => {
  const b = demo.planRemediation(sample(), [choice('F009', 1), choice('F003', 1, ['F009']),
    choice('F006', 1, ['F003'])], {rate:100, budget:900}).benefits;
  for (const value of Object.values(b)) {
    assert.equal(value.assumed_fixes, 0);
    assert.equal(value.fewer, 0);
    assert.equal(value.cost_per_asset_twd, null);
  }
});

test('已知成本已超支時仍警示最低缺口，不把未知當零或承諾全部效益', () => {
  const result = sample();
  const choices = [choice('F001', 4), choice('F002', null, ['F001'])];
  const run = budget => demo.planRemediation(result, choices, {rate:800, budget});
  const unknown = run(2000);
  assert.equal(unknown.resources.known_cost_twd, 3200);
  assert.equal(unknown.resources.minimum_shortfall_twd, 1200);
  assert.equal(unknown.resources.balance_twd, null);
  assert.equal(unknown.budget_scenario, null);
  choices[1].hours = 2;
  assert.deepEqual(run(0).budget_scenario.estimated, unknown.before);
  assert.deepEqual(run(3200).budget_scenario.included, ['F001']);
  assert.deepEqual(run(3200).budget_scenario.deferred, ['F002']);
  assert.equal(run(3200).budget_scenario.estimated.count, 13);
  assert.deepEqual(run(4800).budget_scenario.estimated, run(4800).estimated);
  assert.deepEqual(run(4800).reported.snapshot, unknown.before);
  assert.equal(run(null).budget_scenario, null);
});

test('暫時緩解列為前置時，不計入相依項目及後續排程的效益', () => {
  const plan = demo.planRemediation(sample(), [choice('F001', 1, ['F009']), choice('F009', 2)],
    {rate:500, budget:2000});
  assert.deepEqual(plan.budget_scenario.included, ['F009']);
  assert.deepEqual(plan.budget_scenario.deferred, ['F001']);
  assert.equal(plan.budget_scenario.cost_twd, 1000);
  assert.deepEqual(plan.budget_scenario.estimated, plan.before);
  assert.equal(plan.budget_scenario.verified, false);
});

test('先完成所有前置項目再排程，預算超支與預期收益分開列示', () => {
  const result = sample();
  const plan = demo.planRemediation(result, [choice('F001', 3, ['F002','F003']), choice('F002', 1, ['F003']),
    choice('F003', 2)], { rate: 800, budget: 4000 });
  assert.deepEqual(plan.order.map(a => a.id), ['F003','F002','F001']);
  assert.equal(plan.resources.hours, 6);
  assert.equal(plan.resources.cost_twd, 4800);
  assert.equal(plan.resources.balance_twd, -800);
  assert.deepEqual(plan.resources.estimated_removed, { P1: 2, P2: 1 });
  assert.equal(plan.resources.hours_per_removal, 2);
  assert.deepEqual(plan.reported.snapshot, plan.before);
  assert.deepEqual(plan.reported.residual.map(f => f.finding_id), result.findings.map(f => f.finding_id));
  assert.equal(plan.verified, false);
});

test('相依循環、缺少前置項目、重複或超出授權範圍時不提供計畫', () => {
  const run = rows => demo.planRemediation(sample(), rows);
  const a = choice('F001', 2, ['F002']);
  assert.match(run([a]).error, /前置/);
  assert.match(run([a, choice('F002', 1, ['F001'])]).error, /循環/);
  assert.equal(run([a, a]), null);
  assert.equal(run([choice('UNKNOWN', 1)]), null);
  assert.equal(demo.planRemediation({refused:true}, [a]), null);
  for (const n of [-1, 0.1, Infinity, NaN, '1', 1000001]) assert.ok(run([choice('F001', n)]).error);
});

test('工時留白不當作零，部分改善不移除發現，根本修正須核對證據', () => {
  const result = sample();
  const original = structuredClone(result);
  const a = choice('F001', 0, [], 'reviewed'), b = choice('F009', null, [], 'partial');
  assert.match(demo.planRemediation(result, [a]).error, /證據/);
  a.checked = true;
  const plan = demo.planRemediation(result, [a, b], {rate: 500});
  assert.equal(plan.resources.cost_twd, null);
  assert.equal(plan.reported.snapshot.count, 13);
  assert.equal(plan.reported.completed, 1);
  assert.equal(plan.reported.partial, 1);
  assert.ok(plan.reported.residual.some(f => f.finding_id === 'F009'));
  assert.equal(demo.planRemediation(result, [a], {rate: 500}).resources.cost_twd, 0);
  assert.equal(demo.planRemediation(result, [b]).resources.hours_per_removal, null);
  assert.ok(demo.planRemediation(result, [{...a, after:['F009']}, b]).error);
  assert.ok(demo.planRemediation(result, [{...b, state:'reviewed', checked:true}]).error);
  assert.deepEqual(result, original);
});

test('第六階段獨立預算基準：每個預算均對照 256 種子集合', () => {
  const data = sample();
  const ids = ['F001','F003','F009','F012','F005','F006','F008','F002'];
  const rows = ids.map((id,i) => choice(id,i+1));
  for (let budget=0; budget<=36; budget++) {
    const values = [];
    for (let mask=0; mask<256; mask++) {
      const selected = ids.map((_,i) => (mask >> i) & 1);
      const cost = selected.reduce((sum,x,i) => sum + x*(i+1),0);
      if (cost > budget || selected[2] || selected[4]) continue;
      const [a,b,,c,,d,e,f] = selected;
      values.push([a+b+c,b+c+d+e+a*f,d+e+f,-cost,-cost]);
    }
    const best = values.sort((a,b) => {
      for (let i=0; i<a.length; i++) if (a[i] !== b[i]) return b[i]-a[i];
      return 0;
    })[0];
    const alt = demo.planRemediation(data, rows, {rate:1,budget}).alternative;
    assert.deepEqual([alt.p1,alt.fewer_assets,alt.p2,-alt.cost_twd,-alt.hours],best,'預算 '+budget);
  }
});

test('整併相同作業保留每筆期限、驗收、前置及未知工時，分開核對責任人', () => {
  const result = sample();
  const first = result.recs.find(r => r.finding_id === 'F001');
  const next = result.recs.find(r => r.finding_id === 'F002');
  Object.assign(next, { action:first.action, verify:first.verify, plan:{...first.plan} });
  const choices = [{...choice('F001',2,[],'reviewed'),checked:true}, choice('F002',3,['F001'])];
  const plan = () => demo.planRemediation(result,choices,{rate:100,budget:500});
  const p = plan();
  assert.equal(p.groups.length,1);
  const [g] = p.groups;
  assert.equal(g.hours,5);
  assert.equal(g.review_days,1);
  assert.equal(g.verify,first.verify);
  assert.deepEqual(g.members.map(m => [m.finding_id,m.review_days,m.after]),[['F001',1,[]],['F002',7,['F001']]]);
  assert.equal(p.reported.completed,1);
  assert.equal(p.benefits.reported.fewer,0);
  assert.equal(p.benefits.planned.fewer,1);
  choices[1].hours = null;
  assert.equal(plan().groups[0].hours,null);
  assert.equal(plan().alternative,null);
  next.owner = '不同單位';
  assert.equal(plan().groups.length,2);
});

test('暫時緩解阻斷多層相依時，工時效益與剩餘風險使用同一排程', () => {
  const p = demo.planRemediation(sample(),[choice('F009',1),choice('F001',2,['F009']),
    choice('F002',3,['F001'])],{rate:1,budget:6});
  assert.deepEqual(p.resources.estimated_removed,{P1:0,P2:0});
  assert.equal(p.resources.hours_per_removal,null);
  assert.deepEqual(p.planned.blocked,['F001','F002']);
  assert.deepEqual(p.planned.snapshot,p.before);
  assert.equal(p.planned.residual.length,14);
  assert.equal(p.estimated.count,12);
  assert.equal(p.groups.flatMap(g=>g.members).some(m=>m.eligible),false);
});

test('十七項候選只列可行方案，跳過超支項與相依者，不宣稱最佳', () => {
  const data = sample();
  const rows = Array.from({length:17},(_,i)=>choice('N'+i,i===0 ? 3 : i===1 ? 0 : 1,i===1 ? ['N0'] : []));
  for (const r of rows) {
    data.findings.push({...data.findings[0],finding_id:r.id});
    data.recs.push({...data.recs[0],finding_id:r.id});
  }
  const run = budget => demo.planRemediation(data,rows,{rate:10,budget}).alternative;
  assert.deepEqual(run(0).included,[]);
  const alt = run(20);
  assert.equal(alt.status,'limit');
  assert.match(alt.method,/無法證明最佳/);
  assert.deepEqual(alt.included,['N2','N3']);
  assert.equal(alt.cost_twd,20);
  assert.equal(alt.fewer_assets,0);
  assert.equal(alt.p1,2);
  assert.equal(alt.deferred.length,15);
});

test('同一資產不重計，替代配置列出相對成本與剩餘發現，未核實回報不折抵', () => {
  const choices = [choice('F001',4),choice('F003',1),choice('F012',2)];
  const run = opts => demo.planRemediation(sample(),choices,opts).effects;
  const e = run({rate:800,budget:800});
  assert.equal(e.verified,false);
  assert.deepEqual(e.delta,{fewer_p1:1,fewer_p2:0,fewer_assets:1,extra_twd:800});
  assert.equal(e.planned.fewer_assets,2);
  assert.equal(e.planned.partial_assets,1);
  assert.equal(e.planned.highest,72.5);
  assert.equal(e.alternative.highest,86);
  assert.equal(e.scheduled.stress,'empty');
  assert.equal(e.reported.cost_twd,null);
  assert.equal(e.reported.p1,5);
  assert.equal(e.reported.fewer_assets,0);
  assert.equal(e.reported.highest,86);
  assert.equal(run({rate:0,budget:0}).scheduled.cost_twd,0);
  choices[0].hours=null;
  const missing=run({rate:800,budget:800});
  for (const key of ['delta','scheduled','alternative']) assert.equal(missing[key],null);
  assert.equal(missing.planned.cost_twd,null);
});

test('單一驗收失敗沿前置關係傳遞，重疊相依只算一次，未納入的項目不增加衝擊', () => {
  const rows=[choice('F001',1),choice('F003',1,['F001']),choice('F012',1,['F001','F003'])];
  const e=demo.planRemediation(sample(),rows,{rate:100,budget:200}).effects;
  assert.deepEqual(e.planned.worst,{finding_id:'F001',lost_fixes:3,extra_p1:3,lost_assets:2});
  assert.equal(e.scheduled.worst.lost_fixes,2);
  assert.deepEqual(e.scheduled.worst,e.alternative.worst);
  rows.unshift(choice('F009',0));
  rows[1].after=['F009'];
  const blocked=demo.planRemediation(sample(),rows,{rate:100,budget:300}).effects;
  assert.equal(blocked.planned.stress,'empty');
  assert.equal(blocked.planned.worst,null);
  assert.equal(blocked.planned.fewer_assets,0);
});

test('64 項根本修正仍逐項複核，65 項保留剩餘風險並標示未做單項試算', () => {
  const data=sample(), rows=[];
  for(let i=1;i<=65;i++){
    const id='X'+i;
    rows.push(choice(id,1,i===1?[]:['X'+(i-1)]));
    data.findings.push({...data.findings[0],finding_id:id});
    data.recs.push({...data.recs[0],finding_id:id});
  }
  const e=demo.planRemediation(data,rows,{rate:1,budget:64}).effects;
  assert.equal(e.planned.stress,'limit');
  assert.equal(e.planned.worst,null);
  assert.equal(e.scheduled.worst.lost_fixes,64);
  assert.equal(e.planned.p1+1,e.scheduled.p1);
  for (const n of [16,17,64,65]) {
    const budget=demo.planRemediation(data,rows.slice(0,n).map(r=>({...r,fit:'yes',extra:0})),
      {rate:1,totalBudget:n}).budget_review;
    assert.equal(budget.alternative.status,n>16?'limit':'optimal');
    assert.equal(budget.scheduled.stress,n>64?'limit':'tested');
    assert.equal(budget.alternative.stress,n>64?'limit':'tested');
    assert.equal(budget.tradeoff===null,n>16);
    assert.equal(budget.alternative.included.length,n);
  }
});

test('措施適用性、其他費用與總預算分開，未確認及前置受阻均不認列',()=>{
  const r=sample();
  const rows=[
    {...choice('F003',1,['F001']),fit:'yes',extra:5},
    {...choice('F001',1),fit:'unknown',extra:null},
    {...choice('F009',1),fit:'yes',extra:0},
    {...choice('F012',1),fit:'no',extra:1},
    {...choice('F006',0),fit:'yes',extra:0}
  ];
  const run=totalBudget=>demo.planRemediation(r,rows,{rate:100,totalBudget}).assessment;
  const a=run(0);
  assert.deepEqual(a.outcomes,['unconfirmed','dependency','temporary','unsuitable','included']);
  assert.equal(a.known_twd,406);
  assert.equal(a.total_twd,null);
  assert.equal(a.minimum_shortfall_twd,406);
  assert.deepEqual(a.estimate,{included:1,labor_twd:0,spent_twd:0,balance_twd:0,p1:5,p2:2,
    fewer_assets:1,per_asset_twd:0});
  assert.equal(run(null).estimate,null);
  rows[1].fit='yes';
  assert.equal(run(500).outcomes[0],'cost');
  rows[1].extra=10;
  assert.equal(run(109).outcomes[0],'total_limit');
  assert.deepEqual(run(110).outcomes.slice(0,2),['included','total_limit']);
  assert.equal(run(215).estimate.per_asset_twd,108);
  rows[1].fit='no';
  rows[1].checked=true;
  rows[1].state='reviewed';
  assert.match(demo.planRemediation(r,rows,{rate:100}).error,/不適用/);
});

test('雙重預算以手算門檻核對 120 組情境，同資產只在最後一筆移除時減少',()=>{
  const r=sample();
  for (const fit of ['yes','no','unknown']) for (const budget of [0,99,100,199,200])
    for (const totalBudget of [0,149,150,151,249,250,251,1000000]) {
      const rows=[{...choice('F002',1,['F001']),extra:0,fit:'yes'},{...choice('F001',1),fit,extra:50}];
      const plan=demo.planRemediation(r,rows,{rate:100,budget,totalBudget});
      const e=plan.assessment.estimate;
      const first=fit==='yes' && budget>=100 && totalBudget>=150;
      const both=fit==='yes' && budget>=200 && totalBudget>=250;
      assert.equal(e.spent_twd,both?250:first?150:0);
      assert.equal(e.fewer_assets,Number(both));
      assert.equal(e.per_asset_twd,both?250:null);
      assert.equal(e.p1,5-Number(first));
      assert.equal(e.p2,3-Number(both));
      assert.equal(plan.assessment.verified,false);
      const funding=plan.budget_review.funding;
      assert.equal(funding.eligible,fit==='yes'?2:0);
      assert.equal(funding.labor_gap_twd,fit==='yes'?200-budget:0);
      assert.equal(funding.total_gap_twd,fit==='yes'?Math.max(0,250-totalBudget):0);
    }
});

test('總預算與其他費用拒絕無效金額，缺人力成本保留已知費用',()=>{
  const r=sample(), row={...choice('F003',null),fit:'yes',extra:501};
  const a=demo.planRemediation(r,[row],{totalBudget:500}).assessment;
  assert.equal(a.minimum_shortfall_twd,1);
  assert.equal(a.estimate.included,0);
  assert.equal(a.outcomes[0],'cost');
  for (const n of [-1,0.1,1000001,true,NaN,Infinity,'0']) {
    assert.ok(demo.planRemediation(r,[row],{totalBudget:n}).error);
    assert.ok(demo.planRemediation(r,[{...row,extra:n}]).error);
  }
  assert.ok(demo.planRemediation(r,[{...row,fit:'approved'}]).error);
});
