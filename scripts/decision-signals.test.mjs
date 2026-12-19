// decision-signals.test.mjs — 決策訊號與改善分類的獨立性回歸測試。
import test from 'node:test';
import assert from 'node:assert/strict';
import {prepare,scenarios} from './scenarios.mjs';
import demo from '../assets/demo.js';
import {outputVerdict} from './output-verdict.mjs';
import {readFileSync} from 'node:fs';
const schema=JSON.parse(readFileSync(new URL('../skills/shared/output-schema.json',import.meta.url)));

test('EPSS 與 KEV 獨立，未知與零值分開',()=>{
  const {data}=prepare(scenarios[0]), v=data.vulnerabilities[1];
  for(const epss of [undefined,0,0.25]) for(const kev of [undefined,false,true]){
    v.epss_sim=epss;
    v.kev_sim=kev;
    const r=demo.analyze(data), f=r.findings.find(x=>x.finding_id===v.finding_id);
    const {inputs,likelihood}=f.calculation;
    assert.equal(inputs.kev,kev);
    assert.equal(inputs.epss,epss);
    assert.equal(likelihood.kev,kev===undefined?undefined:kev?3:0);
    assert.equal(likelihood.cvss,epss===undefined?v.cvss_base/10*1.5:undefined);
    assert.equal(outputVerdict(demo.toSchema(r,data),schema),null);
  }
});

test('標題、翻譯及備註不改變結構化分類及預估剩餘風險',()=>{
  const {data}=prepare(scenarios[0]), v=data.vulnerabilities[8];
  v.patch_available=false;
  for(const [type,kind,count] of [[undefined,'暫時緩解',5],['configuration','根本修正',4],['other','暫時緩解',5]]){
    v.remediation_type=type;
    for(const title of ['缺少 MFA','缺少 MFA（without MFA）','lacks MFA']){
      v.title=title;
      const r=demo.analyze(data);
      assert.equal(r.recs.find(x=>x.finding_id===v.finding_id).plan.kind,kind);
      assert.equal(demo.planRemediation(r,[{id:v.finding_id,hours:1,state:'pending',after:[]}]).effects.planned.p1,count);
    }
  }
});

test('重疊、營運衝擊與缺值分開試算，明確零值不擴大範圍',()=>{
  const row={rank:1,inputs:{criticality:2,exposed:true,consequences:'342'},
    likelihood:{exposure:3,easm:0.5,exploit:2,epss:0,kev:0,identity:0,config:0,credit:0,gap:0,intel:1},
    data:1,internal_default:false,impact:{base:3.8,crown:0,entry:2}};
  const run=()=>demo.precisionReview({rows:[row],weights:{impact:1,exploit:1}},[60,40,20]);
  const p=run();
  assert.deepEqual(p.independent,[19]);
  assert.deepEqual(p.business,[55.9]);
  assert.deepEqual(p.low,p.high);
  assert.deepEqual(p.fill,[]);
  delete row.likelihood.kev;
  delete row.likelihood.epss;
  row.likelihood.cvss=1.5;
  assert.deepEqual(run().low,[55.9]);
  assert.deepEqual(run().high,[86]);
  assert.deepEqual(run().fill,[0]);
  row.inputs.consequences='3-2';
  row.internal_default=true;
  assert.deepEqual(run().high,[100]);
  assert.deepEqual(run().low,[40.3]);
});

test('提高單一營運衝擊不降低試算分數，正式分數及分享報告不變',()=>{
  const {data}=prepare(scenarios[0]);
  const baseline=demo.analyze(data);
  let previous;
  for (let level=1;level<=5;level++) {
    for (const asset of data.assets) asset.safety_impact=level;
    const r=demo.analyze(data), report=demo.toSchema(r,data);
    assert.deepEqual(r.findings.map(f=>f.score),baseline.findings.map(f=>f.score));
    const p=report.data_quality.decision_review.precision;
    assert.ok(!previous || previous.every((s,i)=>s<=p.business[i]));
    previous=p.business;
    assert.equal(outputVerdict(report,schema),null);
    assert.doesNotMatch(JSON.stringify(demo.shareReport(Object.assign(r,{report}),true)),/consequences|safety_impact|precision-1/);
  }
});
