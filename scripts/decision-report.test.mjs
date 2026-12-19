import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { scenarios, runScenario } from './scenarios.mjs';

test('移除新增決策與追溯欄位後，八種報告摘要符合 2212ea7', () => {
  const baseline = JSON.parse(readFileSync(new URL('../tests/fixtures/p613-reports.json',import.meta.url)));
  assert.equal(scenarios.length,8);
  for (const spec of scenarios) {
    const { report } = runScenario(spec);
    delete report.executive_summary.decision;
    delete report.data_quality.traceability;
    assert.equal(createHash('sha256').update(JSON.stringify(report)).digest('hex'),baseline[spec.id],spec.id);
  }
});
