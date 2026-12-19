// 純合成分數表量測。不連線、不接受外部清冊。兩個引擎使用相同輸入。
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { strict as assert } from 'node:assert';
import { fileURLToPath } from 'node:url';
import demo from '../assets/demo.js';

import { dataset, complete } from './capacity-data.mjs';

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
  checkSelectedReports();
}

// 另以明列授權參照的兩份合成報告驗證跨期比較。預設範例保留空參照拒絕案例。
function checkSelectedReports() {
  const folder = mkdtempSync(join(tmpdir(),'report-capacity-'));
  try {
    for (const day of ['2026-10-15','2026-10-16','2026-10-17']) {
      const input = complete(1000);
      input.threatIntel = input.threat_intel;
      // 只填中斷等級，另兩項未知。補證清單與新增欄位都必須計入上限。
      if (day==='2026-10-17') for (const a of input.assets) a.outage_impact = 4;
      input.scope.analysis_date = day;
      input.scope.authorized_scope.authorization_reference = 'SYN-CAPACITY';
      const r = demo.analyze(input);
      r.report = demo.toSchema(r,input,'demo-engine (website) / skill 1.0.0');
      const rows = r.recs.map(f=>({id:f.finding_id,state:'pending',hours:5,after:[]}));
      assert.equal(rows.length,1003);
      demo.applyDecision(r,demo.planRemediation(r,rows,{rate:800,budget:900000}));
      const json = demo.exportJSON(r.report);
      assert.ok(Buffer.byteLength(json) <= 16*1024*1024);
      if (day==='2026-10-16') {
        assert.equal(Buffer.byteLength(json),8603954);
        assert.equal(createHash('sha256').update(json).digest('hex'),
          'ff96e2b305c295e375fb428da2bc84b527e26df26e72697a1561161a5afccc9d');
        assert.ok(Buffer.byteLength(json) < 9*1024*1024);
        assert.equal(createHash('sha256').update(JSON.stringify(JSON.parse(json),null,2)).digest('hex'),
          'b8531ee567b6ebcb7542f8d0e213f099c83b09b933d16a903bcd2d02216ec025');
      }
      if (day==='2026-10-17') {
        assert.equal(Buffer.byteLength(json),8679945);
        assert.equal(createHash('sha256').update(json).digest('hex'),
          '085809bacb350fbf0d8dd3003e882002e24c34f7f4665a747afb9a139c593eca');
        assert.ok(Buffer.byteLength(json) < 9*1024*1024);
        assert.equal(createHash('sha256').update(JSON.stringify(JSON.parse(json),null,2)).digest('hex'),
          'cf89e5faa814c8575c4e297f6ac6cfc67074377e0d731ce13c4c722c7fca5758');
        const rich = rows.map(row=>({...row,fit:'yes',extra:1000000}));
        demo.applyDecision(r,demo.planRemediation(r,rich,{rate:800,budget:900000,totalBudget:1000000}));
        const assessed = demo.exportJSON(r.report);
        assert.equal(Buffer.byteLength(assessed),8708900);
        assert.ok(Buffer.byteLength(assessed)<16*1024*1024);
        assert.equal(createHash('sha256').update(assessed).digest('hex'),
          '1b046ae9fbf635fa27e66a6f5d55fcad8eb141cf2e6c3e18963b22c2fc0d50c1');
        assert.ok(Buffer.byteLength(assessed) < 9*1024*1024);
        const priorAssessment = JSON.parse(assessed);
        const lines = priorAssessment.executive_summary.decision.lines;
        const main = lines.findIndex(line=>line.startsWith('主要效益試算'));
        assert.ok(main>=0 && lines[main+1].startsWith('以下僅比較人力方案'));
        lines.splice(main,2);
        priorAssessment.data_quality.traceability.allocation.assessment.version=1;
        assert.equal(createHash('sha256').update(JSON.stringify(priorAssessment)).digest('hex'),
          '4163905c41e40475a958028c1d6bb8d518c88987df919136e48763661acf9b59');
        assert.equal(createHash('sha256').update(JSON.stringify(priorAssessment,null,2)).digest('hex'),
          '7aacdc443b727a69a8a40b7380b53163451da88e4df3ec8fd6beadeb00127253');
        assert.ok(r.report.data_quality.decision_review.score_audit.rows.every(row=>row.inputs.consequences==='4--'));
        continue;
      }
      writeFileSync(join(folder,day+'.json'),json);
    }
    const result = spawnSync('python3',['-c',`
import sys
from pathlib import Path
sys.path.insert(0,'scripts')
import compare_reports as c
old,new = [c.load(p) for p in sorted(Path(sys.argv[1]).glob('*.json'))]
summary = c.compare(old,new)
assert summary['持續出現']==4000 and summary['本期新增']==summary['本期未見']==0
assert '路徑比較限制' in summary and '清冊限制' not in summary
effect = new['data_quality']['traceability']['allocation']['effects']['scheduled']
assert (effect['p2'],effect['fewer_assets'],effect['partial_assets'])==(778,224,1)
def rejected():
    try:
        c.snapshot(new)
    except ValueError:
        return
    raise AssertionError('應拒絕不完整或矛盾的報告')
effect['p2'] = 0
rejected()
effect['p2'] = 778
new['meta']['scope_reference'] = ''
rejected()
`,folder],{encoding:'utf8',timeout:120000});
    if (result.status!==0) throw result.error || Error(result.stderr);
    console.log(JSON.stringify({mode:'comparison',selected:1003,common:4000,bytes:8603954}));
  } finally {
    rmSync(folder,{recursive:true,force:true});
  }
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
