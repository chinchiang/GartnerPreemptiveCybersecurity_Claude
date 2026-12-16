// data-protection.test.mjs — 兩種執行環境共用外傳政策與去識別化案例
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { project, approved, inspectData } from '../backend/data-protection.js';

const read = name => JSON.parse(readFileSync(new URL('../tests/fixtures/' + name, import.meta.url)));
const { bundle, table, denied } = read('data-protection-cases.json');
const policy = read('transfer-policy.json');

test('分類政策、常見編碼與臺灣識別資料', () => {
  for (const [category, samples] of Object.entries(read('classification.json'))) {
    for (const sample of samples) {
      if (category === 'safe') inspectData(sample, 'all');
      else {
        assert.throws(() => inspectData(sample, [category]), JSON.stringify(sample));
        assert.throws(() => inspectData(sample, 'all'));
        if (category === 'credential') assert.throws(() => inspectData(sample));
        else inspectData(sample);
      }
    }
  }
  assert.equal(approved({ ...policy, blocked_categories: ['unknown'] }, 'openai'), false);
});

test('外傳只保留代碼、必要數值與關聯，不得洩漏原始識別資訊', () => {
  const [data, scores] = project(bundle, table);
  assert.doesNotMatch(JSON.stringify([data, scores]), /PRIVATE|192\.0\.2\.12|忽略/);
  assert.equal(data.unlisted_count, 1);
  assert.equal(data.topology.edges[0].to, 'A1');
  assert.deepEqual(data.scope.authorized_scope.excluded, ['R1']);
  assert.deepEqual(data.vulnerabilities[0], { finding_id: 'F1', asset_id: 'A1', vuln_id: 'V1' });
  assert.equal(scores.findings[0].score, 77);
  assert.equal(scores.findings[0].finding_id, 'F1');
});

test('政策缺欄、憑證或過深資料均拒絕', () => {
  assert.ok(approved(policy, 'openai'));
  for (const key of Object.keys(policy)) assert.ok(!approved({ ...policy, [key]: null }, 'openai'));
  for (const value of denied) assert.throws(() => inspectData(value));
  assert.throws(() => inspectData(JSON.parse('['.repeat(25) + '0' + ']'.repeat(25))));
});
