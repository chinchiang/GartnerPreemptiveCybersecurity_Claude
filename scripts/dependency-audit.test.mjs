// dependency-audit.test.mjs — 離線驗證相依套件稽核與工作流程權限
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dependencies, inspectRelease, npmIssues } from './dependency-audit.mjs';
import { policyGaps, required } from './check-policy.mjs';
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
  assert.throws(() => check({ vulnerabilities:[{ withdrawn:true }] }), /撤回資料/);
  assert.ok(check({ info:{ ...info, yanked:true } }).length);
  assert.ok(check({ urls:[{ ...file, yanked:true }] }).length);
  pkg.hashes.add('b'.repeat(64));
  assert.ok(check({}).length);
});

test('相依稽核僅讀取原始碼且兩項稽核皆須成功', () => {
  const yaml = readFileSync(new URL('../.github/workflows/dependency-audit.yml', import.meta.url), 'utf8');
  for (const expected of ['schedule:', 'workflow_call:', 'workflow_dispatch:', 'contents: read',
    'persist-credentials: false', 'npm audit --include=dev --audit-level=low', 'node scripts/dependency-audit.mjs'])
    assert.ok(yaml.includes(expected), expected);
  assert.doesNotMatch(yaml, /: write|pull_request_target|continue-on-error|secrets\.|\|\| true/);
  for (const step of yaml.match(/uses: .*/g)) assert.match(step, /@[a-f0-9]{40} /);
  assert.ok(yaml.indexOf('node scripts/build-data.mjs') > 0);
  assert.match(yaml, /git read-tree HEAD\s+git add -A -f .*downloads\/\s+git diff --cached --binary/);
  assert.ok(yaml.indexOf('exit 1') > yaml.indexOf('git diff --cached'));
  assert.match(yaml, /dependency-sync\.patch/);
  assert.doesNotMatch(yaml, /git push|git apply/);
});

// 14 個必要檢查都綁 GitHub Actions、嚴格模式的規則；每次呼叫都是新的物件，測試可以改它
const statusChecks = () => ({ strict_required_status_checks_policy:true,
  required_status_checks:required.map(context => ({ context, integration_id:15368 })) });
const review = { required_approving_review_count:1, require_last_push_approval:true, dismiss_stale_reviews_on_push:true };

test('必要工作涵蓋所有 PR，拒絕缺項、非嚴格模式及其他應用程式', () => {
  const ci = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
  assert.match(ci, /pull_request:\n  push:/);
  assert.match(ci, /supply-chain:\s+uses: \.\/\.github\/workflows\/dependency-audit.yml/);
  assert.match(ci, /needs: \[unit, verify, real-sdk, compatibility, supply-chain\]\s+if: .*always/);
  assert.ok(ci.includes('all(.[]; .result == "success")'));
  assert.equal(required.length, 14);
  const parameters = statusChecks();
  const rules = [{ type:'pull_request', parameters:review }, { type:'required_status_checks', parameters }];
  assert.deepEqual(policyGaps(rules), []);
  parameters.required_status_checks.find(c => c.context === 'real-sdk (claude)').integration_id = 0;
  assert.deepEqual(policyGaps(rules), ['real-sdk (claude)']);
  parameters.strict_required_status_checks_policy = false;
  assert.equal(policyGaps(rules).length, 14);
  assert.equal(policyGaps([]).length, 15);
});

test('PR 規則要求至少 1 個核准、最後一次 push 之後的核准，以及新 push 讓舊核准失效（#414）', () => {
  const checks = { type:'required_status_checks', parameters:statusChecks() };
  const gaps = (...reviews) => policyGaps([...reviews.map(parameters => ({ type:'pull_request', parameters })), checks]);
  assert.deepEqual(gaps({ required_approving_review_count:1, require_last_push_approval:true, dismiss_stale_reviews_on_push:true }), []);
  assert.deepEqual(gaps({ required_approving_review_count:2, require_last_push_approval:true, dismiss_stale_reviews_on_push:true }), []);
  assert.deepEqual(gaps({ required_approving_review_count:0, require_last_push_approval:true, dismiss_stale_reviews_on_push:true }),
    ['pull_request.required_approving_review_count']);
  assert.deepEqual(gaps({ required_approving_review_count:1, require_last_push_approval:false, dismiss_stale_reviews_on_push:true }),
    ['pull_request.require_last_push_approval']);
  assert.deepEqual(gaps({ required_approving_review_count:1, require_last_push_approval:true, dismiss_stale_reviews_on_push:false }),
    ['pull_request.dismiss_stale_reviews_on_push']);
  assert.deepEqual(gaps(undefined), ['pull_request.required_approving_review_count',
    'pull_request.require_last_push_approval', 'pull_request.dismiss_stale_reviews_on_push']);
  // 有效規則合併多個 ruleset 時，GitHub 每一條都套用，所以有一條夠嚴格就滿足
  assert.deepEqual(gaps({ required_approving_review_count:0 },
    { required_approving_review_count:1, require_last_push_approval:true, dismiss_stale_reviews_on_push:true }), []);
});

test('區分 npm 有效弱點、服務中斷、缺漏及矛盾資料', () => {
  const counts = { total:0, high:0, critical:0, moderate:0, info:0, low:0 };
  const report = { auditReportVersion:2, metadata:{ vulnerabilities:counts }, vulnerabilities:{} };
  assert.deepEqual(npmIssues(report), []);
  assert.match(npmIssues({ error:{} })[0], /服務/);
  assert.match(npmIssues({})[0], /不完整/);
  counts.total = counts.high = 1;
  assert.match(npmIssues(report)[0], /不完整/);
  report.vulnerabilities.example = {};
  assert.match(npmIssues(report)[0], /已知弱點/);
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

test('可匯入的 main 規則與正式稽核一致', () => {
  const policy = JSON.parse(readFileSync(new URL('../.github/rulesets/main.json', import.meta.url)));
  assert.equal(policy.enforcement, 'active');
  assert.deepEqual(policy.conditions.ref_name, {include:['~DEFAULT_BRANCH'], exclude:[]});
  assert.deepEqual(policy.bypass_actors, []);
  assert.deepEqual(policyGaps(policy.rules), []);
});

test('Pages 建置前須重新通過相依稽核', () => {
  const pages = readFileSync(new URL('../.github/workflows/pages.yml', import.meta.url), 'utf8');
  assert.match(pages, /  supply-chain:\s+uses: \.\/\.github\/workflows\/dependency-audit.yml\s+build:\s+needs: supply-chain/);
  assert.match(pages, /if: github.ref == 'refs\/heads\/main' && needs\.supply-chain\.result == 'success'/);
});

test('六平臺安裝指示須指向各自含雜湊的鎖定檔', () => {
  for (const platform of ['chatgpt','claude','deepseek','gemini','glm','grok']) {
    for (const path of ['skills/' + platform + '/api-workflow.py', 'skills/' + platform + '/README.md',
      'docs/guides/' + platform + '.md']) {
      const body = readFileSync(new URL('../' + path, import.meta.url), 'utf8');
      assert.doesNotMatch(body, /requirements\.txt[^\n]*>=/, path);
      const command = 'pip install --require-hashes --only-binary=:all: -r skills/' + platform + '/requirements.txt';
      if (path.endsWith('.py')) assert.ok(body.includes(command), path);
      assert.doesNotMatch(body.replaceAll(command, ''), /\bpip3?\s+install\b/, path);
    }
  }
});
