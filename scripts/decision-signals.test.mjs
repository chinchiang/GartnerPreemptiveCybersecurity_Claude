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
