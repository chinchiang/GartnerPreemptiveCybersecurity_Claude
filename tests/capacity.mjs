// 純合成分數表量測。不連線、不接受外部清冊。兩個引擎使用相同輸入。
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { strict as assert } from 'node:assert';
import demo from '../assets/demo.js';

function dataset(n) {
  const ids = Array.from({length:n}, (_, i) => 'S' + i);
  return {
    scope: {organization:'合成量測', analysis_date:'2026-10-16', reporting:{audience:['CISO']},
      authorized_scope:{in_scope_assets:ids, active_testing_authorized:false, external_scanning_authorized:false}},
    assets: ids.map(asset_id => ({asset_id, name:asset_id, type:'server', internet_exposed:true,
      business_criticality:3, data_classification:'Internal', environment:'IT'})),
    exposures:{exposures:ids.map(asset_id => ({asset_id, issues:['合成']}))},
    vulnerabilities: ids.flatMap(asset_id => [1,2,3,4].map(j => ({finding_id:asset_id+'-'+j, asset_id,
      vuln_id:'V'+j, cvss_base:j*2, exploit_public:j===4, epss_sim:0, kev_sim:false})))
  };
}

const python = `import json, sys, time
sys.path.insert(0, "skills/shared")
import analysis_workflow as aw
data = json.load(sys.stdin)
rules = aw.load_scoring_rules()
start = time.perf_counter()
table = aw.score_table(data, rules)
print(json.dumps([(time.perf_counter()-start)*1000, table["findings"]]))`;
for (const n of [100, 1000, 5000]) {
  const data = dataset(n);
  const start = performance.now();
  const { findings } = demo.scoreTable(data);
  const js = performance.now()-start;
  const result = spawnSync('python3', ['-c', python], {input:JSON.stringify(data), encoding:'utf8',
    timeout:120000, maxBuffer:64*1024*1024});
  if (result.status !== 0) throw result.error || Error(result.stderr);
  const [py, other] = JSON.parse(result.stdout);
  assert.equal(findings.length, n*4);
  assert.deepEqual(findings, other);
  console.log(JSON.stringify({assets:n, findings:n*4, js_ms:Math.round(js), python_ms:Math.round(py),
    sha256:createHash('sha256').update(JSON.stringify(findings)).digest('hex')}));
}

// 每個目標只需讀一條邊，獨立驗證結果筆數上限，不會觸及走訪次數上限。
const many = dataset(5001);
const targets = many.assets.map(a => a.asset_id);
many.topology = { crown_jewels: targets, edges: targets.map(to =>
  ({ from: 'internet', to, via: '合成量測', trust: 'exposed' })) };
many.vulnerabilities = many.vulnerabilities.slice(0, 1);
assert.throws(() => demo.analyze(many), { code: 'PATH_LIMIT' });
