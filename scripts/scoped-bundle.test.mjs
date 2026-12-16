// scoped-bundle.test.mjs — 授權資料篩選的跨語言共用邊界案例。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const gate = createRequire(import.meta.url)('../assets/scope-gate.js');
const cases = JSON.parse(readFileSync(new URL('../tests/fixtures/scoped-bundle-cases.json', import.meta.url)));
test('JS 與 Python 共用篩選案例：形狀、空值、關聯、缺漏、未知頂層鍵、排除清單格式與不修改輸入', () => {
  for (const c of cases) {
    const original = structuredClone(c.bundle);
    assert.deepEqual(gate.scopedBundle(c.bundle), c.expected, c.name);
    assert.deepEqual(gate.excludedAssetsProblems(c.bundle.scope.authorized_scope), c.excludedAssetsProblems ?? [], c.name);
    assert.deepEqual(c.bundle, original, c.name);
  }
});

test('篩選的類別＝輸入 schema 頂層 properties 的鍵（INPUT_CATEGORIES 是它的複本，#164）', () => {
  const schema = JSON.parse(readFileSync(new URL('../skills/shared/input-schema.json', import.meta.url), 'utf8'));
  assert.deepEqual(gate.INPUT_CATEGORIES, Object.keys(schema.properties));
});

test('excluded_assets 的規則說明由嵌入的 schema 定義產生', () => {
  assert.equal(gate.excludedAssetsRuleNote(), '須為陣列，且每項為非空白字串');
});
