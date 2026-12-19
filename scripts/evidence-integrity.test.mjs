// evidence-integrity.test.mjs — 跨語言證據去重、資料齊備及排列順序驗證
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import demo from '../assets/demo.js';
import {readFileSync} from 'node:fs';
import {outputVerdict} from './output-verdict.mjs';
import {prepare,scenarios} from './scenarios.mjs';

const {bundle} = prepare(scenarios[0]);
const rows = b => demo.scoreDetails(b).map(f=>[f.finding_id,f.score,f.priority,f.confidence,
  [...f.missing].sort(),[...f.factors].sort()]);
const baseline = rows(bundle);
const change = fn => { const b=structuredClone(bundle); fn(b); return b; };
const empty = b=>{b.identities=[];};
const other = {...bundle.exposures.exposures[2],hostname:'second.example',issues:[]};
const duplicate = b=>{
  for(const list of [b.identities,b.misconfigurations,b.controls.controls,b.exposures.exposures])
    list.push(...structuredClone(list));
};
const conflict = b=>{
  const i=b.identities[0], m=b.misconfigurations[0];
  b.identities.push({...i,mfa_enabled:true});
  b.misconfigurations.push({...m,status:'pass'});
};

test('相同資產不同服務的曝險與重複紀錄不改變正式計分',()=>{
  for(const b of [change(b=>b.exposures.exposures.unshift(other)),change(duplicate)]){
    assert.deepEqual(rows(b),baseline);
    for(const [id,n,p] of [['F005',63.4,'P1'],['F004',38.7,'P3'],['F006',59.6,'P2']])
      assert.deepEqual(rows(b).find(f=>f[0]===id).slice(1,3),[n,p]);
  }
});

test('空白資料及矛盾紀錄須補證，不能默認為無風險',()=>{
  const b=change(empty), data={...b,threatIntel:b.threat_intel};
  const r=demo.toSchema(demo.analyze(data),data);
  assert.equal(r.data_quality.confidence,'中');
  assert.equal(r.metrics.items[3].value,'0% 為高');
  assert.equal(r.metrics.items[3].status,'目前未達門檻');
  const c=rows(change(conflict));
  for(const label of ['身分','設定']) assert.ok(c.some(f=>f[4].some(x=>x.includes(label)&&x.includes('衝突'))));
});

test('不同服務合併議題，過期紀錄不加分，無可用清單時不宣稱零筆',()=>{
  const b=change(b=>b.exposures.exposures.push({...other,issues:['新增','新增']}));
  const f=demo.scoreDetails(b).find(f=>f.finding_id==='F005');
  assert.equal(f.score,63.4);
  assert.deepEqual(f.factors.filter(x=>x.startsWith('EASM')),['EASM 議題：auth-bypass-advisory、新增']);
  const expired=change(b=>{b.exposures.exposures[2].last_observed='2020-01-01';});
  const stale=demo.scoreDetails(expired).find(f=>f.finding_id==='F005');
  assert.equal(stale.score,59.8);
  assert.equal(stale.confidence,'中');
  const schema=JSON.parse(readFileSync(new URL('../skills/shared/output-schema.json',import.meta.url)));
  for(const key of ['identities','controls','topology','misconfigurations','exposures','threat_intel']){
    const b=change(b=>{
      const nested={controls:'controls',topology:'edges',exposures:'exposures',threat_intel:'actors'};
      if(nested[key]) b[key][nested[key]]=[]; else b[key]=[];
    });
    const data={...b,threatIntel:b.threat_intel};
    const report=demo.toSchema(demo.analyze(data),data);
    assert.notEqual(report.data_quality.confidence,'高',key);
    if(key==='exposures') assert.equal(report.metrics.items.at(-1).value,'未知');
    assert.equal(outputVerdict(report,schema,demo.scoreTable(b),b),null,key);
  }
});

test('兩套引擎逐組核對 1,000 組排列，涵蓋重複與衝突',()=>{
  const cases=[bundle,change(empty),change(duplicate),change(conflict),
    change(b=>b.exposures.exposures.push({...other,issues:['另一項','另一項']})),
    change(b=>b.exposures.exposures.push({...other,last_observed:'2020-01-01',issues:['舊紀錄']})),
    change(b=>b.exposures.exposures.push({...b.exposures.exposures[2],issues:[]})),
    change(b=>b.controls.controls[0].coverage_assets.push(...b.controls.controls[0].gaps)),
    change(b=>{b.misconfigurations=[{asset_id:'A01',status:'fail'},{asset_id:'A01',status:'fail'}];}),
    change(b=>{b.exposures.exposures=[];})];
  const expected=cases.map(rows), trials=[];
  let seed=1005;
  const pick=n=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0) % n);
  for(let i=0;i<1000;i++){
    const idx=i%cases.length, b=structuredClone(cases[idx]), permutations=[];
    for(const list of [b.identities,b.misconfigurations,b.exposures.exposures,b.controls.controls]){
      const order=list.map((_,i)=>i);
      if(i%3===0 && list.length) order.push(pick(list.length));
      for(let n=order.length-1;n>0;n--){
        const j=pick(n+1);
        [order[n],order[j]]=[order[j],order[n]];
      }
      permutations.push(order);
      list.splice(0,list.length,...order.map(j=>list[j]));
    }
    assert.deepEqual(rows(b),expected[idx]);
    trials.push([idx,permutations]);
  }
  const actual=execFileSync(process.platform==='win32'?'python':'python3',['-c',`
import sys,json,copy
sys.path.insert(0,'skills/shared')
import analysis_workflow as w
cases,expected,trials=json.load(sys.stdin.buffer)
for n,(idx,orders) in enumerate(trials):
    b=copy.deepcopy(cases[idx])
    for records,order in zip([b['identities'],b['misconfigurations'],b['exposures']['exposures'],b['controls']['controls']],orders):
        records[:]=[records[j] for j in order]
    result=[[f['finding_id'],f['score'],f['priority'],f['confidence'],sorted(f['missing']),sorted(f['factors'])]
            for f in w.score_findings(w._scoring_data(b))]
    if result!=expected[idx]:
        raise ValueError((n,idx))
print(len(trials))
`],{input:JSON.stringify([cases,expected,trials])});
  assert.equal(Number(actual),1000);
});
