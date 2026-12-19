// node-policy.test.mjs — 驗證 Node.js 安全門檻、維護期限及工作流程覆蓋範圍
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {checkRuntime,reviewReleases} from './node-policy.mjs';

test('Node.js 只允許已修補且仍維護的指定發行線',()=>{
  const day='2026-12-19';
  for(const s of ['22.24.0','24.24.0','24.25.0']) assert.ok(checkRuntime(s,day));
  for(const s of ['22.23.5','24.22.3','24.23.9','24.24.0-rc.1','23.9.0','26.15.1'])
    assert.throws(()=>checkRuntime(s,day));
  assert.throws(()=>checkRuntime('22.24.0',day,'24'));
  assert.throws(()=>checkRuntime('22.24.0','2027-04-30'));
  const read=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8');
  assert.equal(read('.nvmrc').trim(),'24.24.0');
  assert.equal(JSON.parse(read('package-lock.json')).packages[''].engines.node,JSON.parse(read('package.json')).engines.node);
});

test('安全更新、支援期限異動與缺漏都能觸發通知',()=>{
  const schedule={v22:{end:'2027-04-30'},v24:{end:'2028-04-30'}};
  const index=['v22.24.0','v24.24.0'].map(version=>({version,security:true}));
  const next={version:'v24.24.1',security:false};
  const day='2026-12-19';
  assert.deepEqual(reviewReleases([...index,next],schedule,day),[]);
  assert.equal(reviewReleases(index,schedule,'2027-02-01').length,1);
  assert.equal(reviewReleases([...index,{...next,security:true}],schedule,day).length,1);
  assert.throws(()=>reviewReleases([],schedule,day));
  assert.throws(()=>reviewReleases(index,{},day));
});

test('各工作流程在安裝 Node.js 後檢查指定版本',()=>{
  const dir=new URL('../.github/workflows/',import.meta.url);
  for(const name of readdirSync(dir).filter(n=>n.endsWith('.yml'))){
    const steps=readFileSync(new URL(name,dir),'utf8').split('uses: actions/setup-node@').slice(1);
    for(const step of steps){
      const expected=step.includes('node-version: ${{ matrix.node }}')?'${{ matrix.node }}':'24';
      assert.ok(step.includes('check-latest: true'),name);
      assert.ok(step.includes('run: node scripts/node-policy.mjs '+expected),name);
    }
  }
});
