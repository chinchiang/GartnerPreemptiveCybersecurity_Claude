// scenarios.mjs — 從內建合成資料建立八種驗收情境，供網站與本機流程共用
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { strict as assert } from 'node:assert';
import demo from '../assets/demo.js';
import gate from '../assets/scope-gate.js';
import { outputVerdict } from './output-verdict.mjs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const schema = JSON.parse(read('skills/shared/output-schema.json'));
export const scenarios = JSON.parse(read('tests/fixtures/scenarios.json'));

export function prepare(spec) {
  const raw = read('data/case.js').match(/^window\.CASE_DATA = ([\s\S]+);\s*$/m);
  if (!raw) throw Error('無法讀取合成資料，請先執行建置');
  const data = JSON.parse(raw[1]);
  delete data.expectedOutput;
  const auth = data.scope.authorized_scope;
  if (spec.id !== 'enterprise') data.scope.organization = spec.label + '（合成）';
  if (spec.assets) auth.in_scope_assets = spec.assets;
  if (spec.exclude) auth.excluded_assets = spec.exclude;
  if (spec.mask) data.scope.reporting.mask_identifiers = true;
  for (const asset of data.assets) {
    if (spec.owner) asset.owner = spec.owner;
    if (asset.asset_id === spec.restricted) asset.data_classification = 'Restricted';
    if (asset.asset_id === spec.contradiction) asset.internet_exposed = false;
  }
  for (const key of spec.omit ?? []) delete data[key];
  const inputs = Object.fromEntries((spec.omit ?? []).map(key => [key, false]));
  if (gate.scopeProblems(data.scope).length || gate.authorizationProblems(data.scope, data.assets).length)
    return { data, inputs, bundle: null };
  const { threatIntel, ...rest } = data;
  const bundle = gate.scopedBundle(threatIntel ? { ...rest, threat_intel: threatIntel } : rest);
  const { threat_intel, ...scoped } = bundle;
  if (threat_intel) scoped.threatIntel = threat_intel;
  return { data: scoped, inputs, bundle };
}

export function runScenario(spec) {
  const { data, inputs, bundle } = prepare(spec);
  const result = demo.analyze(data, { inputs });
  const report = demo.toSchema(result, data);
  if (result.refused) {
    assert.deepEqual(spec.expected, ['refused']);
    assert.ok(report.refused && !bundle);
    for (const key of ['exposure_priorities','attack_path_hypotheses','remediation','validation_plan','metrics'])
      assert.deepEqual(report[key].items, []);
    return { data, report, totals: ['refused'] };
  }
  const verdict = outputVerdict(report, schema, demo.scoreTable(bundle), bundle);
  assert.equal(verdict, null, spec.id + ' ' + JSON.stringify(verdict));
  const totals = [result.findings.length, result.findings.filter(f => f.priority === 'P1').length,
    result.recs.length, result.hypotheses.length, report.exposure_priorities.confidence];
  assert.deepEqual(totals, spec.expected, spec.id);
  assert.ok(report.validation_plan.items.every(v => v.authorization_status === '尚未授權主動測試'));
  return { data, report, totals };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const runs = scenarios.map(spec => ({ id: spec.id, ...runScenario(spec) }));
  if (process.argv.includes('--json')) console.log(JSON.stringify(runs.map(({ id, report }) => ({ id, report }))));
  else {
    console.log('情境｜發現｜P1｜改善｜路徑｜資料齊備程度');
    for (const run of runs) console.log([run.id, ...run.totals].join('｜'));
  }
}
