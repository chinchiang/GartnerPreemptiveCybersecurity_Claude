// 純合成分數表量測。不連線、不接受外部清冊。兩個引擎使用相同輸入。
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { strict as assert } from 'node:assert';
import { fileURLToPath } from 'node:url';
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
      vuln_id:'V'+j, title:'合成弱點', patch_available:true, cvss_base:j*2, exploit_public:j===4, epss_sim:0, kev_sim:false})))
  };
}

function complete(n) {
  const data = dataset(n);
  const ids = data.assets.map(a => a.asset_id);
  data.identities = ids.map(id => ({ identity_id:'I'+id, account:'合成'+id, type:'user', privilege_level:'user',
    linked_assets:id, mfa_enabled:false, last_login_days:1 }));
  data.misconfigurations = ids.map(asset_id => ({ config_id:'C'+asset_id, asset_id, benchmark:'合成',
    control:'合成設定', severity:'medium', status:'fail' }));
  data.controls = { controls:ids.map(id => ({ control_id:'K'+id, name:'合成控制', coverage_assets:[id],
    gaps:[], maturity:'managed', notes:'待核對' })) };
  data.threat_intel = { actors:[{ actor_id:'T1', name:'合成情資', confidence:'medium',
    targets_sector:true, exploits_vuln_ids:['V4'] }] };
  data.topology = { crown_jewels:[ids[0]], edges:ids.flatMap(to => [
    { from:'internet', to, trust:'exposed', via:'合成' },
    ...(to === ids[0] ? [] : [{ from:to, to:ids[0], trust:'network', via:'合成' }])
  ]) };
  return data;
}

// 每組另開程序，峰值包含載入及序列化，不混入上一組的記憶體。
function worker(n, full) {
  const python = `import json, sys, time
sys.path.insert(0, "skills/shared")
import analysis_workflow as aw
data = json.load(sys.stdin)
rules = aw.load_scoring_rules()
start = time.perf_counter()
table = aw.score_table(data, rules)
elapsed = (time.perf_counter()-start)*1000
peak = None
if sys.platform.startswith("linux"):
    import resource
    peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
print(json.dumps([elapsed, peak, table["findings"]]))`;
  const data = full ? complete(n) : dataset(n);
  const start = performance.now();
  const { findings } = demo.scoreTable(data);
  const js = performance.now()-start;
  const result = spawnSync('python3', ['-c', python], {input:JSON.stringify(data), encoding:'utf8',
    timeout:120000, maxBuffer:64*1024*1024});
  if (result.status !== 0) throw result.error || Error(result.stderr);
  const [py, pyPeak, other] = JSON.parse(result.stdout);
  assert.equal(findings.length, n*4);
  assert.deepEqual(findings, other);
  const metrics = { mode:full ? 'complete' : 'score', assets:n, findings:n*4,
    js_ms:Math.round(js), python_ms:Math.round(py), python_peak_kib:pyPeak,
    sha256:createHash('sha256').update(JSON.stringify(findings)).digest('hex') };
  if (full) {
    const input = { ...data, threatIntel:data.threat_intel };
    const begin = performance.now();
    const report = demo.toSchema(demo.analyze(input), input);
    const json = JSON.stringify(report);
    metrics.report_ms = Math.round(performance.now()-begin);
    metrics.bytes = Buffer.byteLength(json);
    metrics.paths = report.attack_path_hypotheses.items.length;
    assert.equal(metrics.paths, n);
    assert.equal(report.exposure_priorities.items.length, n*4);
    assert.ok(report.remediation.items.length > 0);
    assert.equal(report.validation_plan.items.length, 3);
    assert.deepEqual(report.exposure_priorities.items.map(f => [f.finding_id, f.score, f.priority]),
      findings.map(f => [f.finding_id, f.score, f.priority]));
  }
  metrics.js_peak_kib = process.resourceUsage().maxRSS;
  console.log(JSON.stringify(metrics));
}

if (process.argv[2] === '--worker') {
  worker(Number(process.argv[3]), process.argv[4] === 'complete');
} else {
  const hashes = JSON.parse(readFileSync(new URL('./fixtures/capacity-hashes.json', import.meta.url), 'utf8'));
  for (const [mode, n] of [['score',100], ['score',1000], ['score',5000], ['complete',100], ['complete',1000]]) {
    const run = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--worker', String(n), mode],
      { encoding:'utf8', timeout:120000 });
    if (run.status !== 0) throw run.error || Error(run.stderr);
    const stats = JSON.parse(run.stdout);
    console.log(run.stdout.trim());
    assert.equal(stats.sha256, hashes[mode + '-' + n], '分數表與核准基準不符');
    assert.ok(Math.max(stats.js_ms, stats.python_ms, stats.report_ms ?? 0) <= 30000, '單項耗時超過 30 秒');
    if (process.platform === 'linux') assert.ok([stats.js_peak_kib, stats.python_peak_kib]
      .every(kib => kib > 0 && kib <= 512 * 1024), '程序峰值超過 512 MiB 或缺少量測');
  }
  checkPathLimit();
}

function checkPathLimit() {
  // 每個目標只需讀一條邊，獨立驗證結果筆數上限，不會觸及走訪次數上限。
  const many = dataset(5001);
  const targets = many.assets.map(a => a.asset_id);
  many.topology = { crown_jewels: targets, edges: targets.map(to =>
    ({ from: 'internet', to, via: '合成量測', trust: 'exposed' })) };
  many.vulnerabilities = many.vulnerabilities.slice(0, 1);
  assert.throws(() => demo.analyze(many), { code: 'PATH_LIMIT' });
}
