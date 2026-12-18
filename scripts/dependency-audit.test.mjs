// dependency-audit.test.mjs — 離線驗證相依套件稽核與工作流程權限
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dependencies, inspectRelease } from './dependency-audit.mjs';
import { drill } from './dependency-drill.mjs';

test('六平臺鎖定版本去重並保留發行檔雜湊', () => {
  const list = dependencies();
  assert.equal(new Set(list.map(p => p.name + '@' + p.version)).size, list.length);
  for (const sdk of ['openai', 'anthropic', 'google-genai']) assert.ok(list.some(p => p.name === sdk));
  for (const { hashes } of list) {
    assert.ok(hashes.size);
    for (const hash of hashes) assert.match(hash, /^[a-f0-9]{64}$/);
  }
});

test('拒絕錯誤版本、缺漏通報、已撤回發行檔與有效弱點', () => {
  const sha256 = 'a'.repeat(64);
  const pkg = { name:'test-sdk', version:'1', hashes:new Set([sha256]) };
  const info = { name:'Test_SDK', version:'1', yanked:false };
  const file = { digests:{ sha256 }, yanked:false };
  const check = overrides => inspectRelease(pkg, { info, urls:[file], vulnerabilities:[], ...overrides });
  assert.deepEqual(check({ vulnerabilities:[{ id:'PYSEC-1', withdrawn:'2025-01-01' }] }), []);
  assert.deepEqual(check({ vulnerabilities:[{ id:'PYSEC-1' }] }), ['PYSEC-1']);
  assert.throws(() => check({ info:{ ...info, version:'2' } }), /不符/);
  assert.throws(() => check({ vulnerabilities:null }), /不完整/);
  assert.ok(check({ info:{ ...info, yanked:true } }).length);
  assert.ok(check({ urls:[{ ...file, yanked:true }] }).length);
  pkg.hashes.add('b'.repeat(64));
  assert.ok(check({}).length);
});

test('相依稽核僅讀取原始碼且兩項稽核皆須成功', () => {
  const yaml = readFileSync(new URL('../.github/workflows/dependency-audit.yml', import.meta.url), 'utf8');
  for (const expected of ['schedule:', 'pull_request:', 'workflow_dispatch:', 'contents: read',
    'persist-credentials: false', 'npm audit --include=dev --audit-level=low', 'node scripts/dependency-audit.mjs'])
    assert.ok(yaml.includes(expected), expected);
  assert.doesNotMatch(yaml, /: write|pull_request_target|continue-on-error|secrets\.|\|\| true/);
  for (const step of yaml.match(/uses: .*/g)) assert.match(step, /@[a-f0-9]{40} /);
  assert.ok(yaml.indexOf('node scripts/build-data.mjs') > 0);
  assert.ok(yaml.indexOf('git diff --binary') > yaml.indexOf('node scripts/build-data.mjs'));
  assert.ok(yaml.indexOf('exit 1') > yaml.indexOf('git diff --binary'));
  assert.match(yaml, /dependency-sync\.patch/);
  assert.doesNotMatch(yaml, /git push|git apply/);
});

test('演練拒絕任意參照、無版本切換及錯版套件', () => {
  const read = path => readFileSync(new URL('../' + path, import.meta.url));
  const commit = 'a'.repeat(40);
  assert.throws(() => drill('main', read, read), /完整提交碼/);
  assert.throws(() => drill(commit, read, read), /相同/);
  const wrong = path => path.endsWith('-requirements.txt')
    ? Buffer.concat([read(path), Buffer.from('\n# drill\n')]) : Buffer.from('bad');
  assert.throws(() => drill(commit, wrong, read), /內容不符/);
});
