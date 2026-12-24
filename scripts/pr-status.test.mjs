// pr-status.test.mjs — PR 收尾的狀態工具（scripts/pr-status.mjs）的單元測試
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mergeReadiness, keepWaiting, runnerImage, crosscheckSection, readSettledView, settledReadiness } from './pr-status.mjs';

// gh pr view --json number,title,state,mergeStateStatus,headRefOid 與 gh pr checks --json name,bucket 的手寫輸入
const SHA = '52205a52ca7e83e20b70f5049443854f1cf2e02a';
const view = (over = {}) => ({ number: 314, title: 'Playwright 升級到 1.65.0（#312）', state: 'OPEN', mergeStateStatus: 'CLEAN', headRefOid: SHA, ...over });
const check = (name, bucket = 'pass') => ({ name, bucket });
const allPass = () => [check('unit (ubuntu-latest, 22)'), check('verify'), check('browser'), check('unit (ubuntu-latest, 22)'), check('verify'), check('browser')];

test('mergeReadiness：OPEN、檢查全過、browser 兩次都過、CLEAN 時，印出 workflow.md 格式的合併指令（完整 SHA）', () => {
  assert.deepEqual(mergeReadiness({ view: view(), checks: allPass() }), {
    reasons: [],
    command: 'gh pr merge 314 --merge --subject "Merge pull request #314: Playwright 升級到 1.65.0（#312）" --body "Playwright 升級到 1.65.0（#312）" --match-head-commit 52205a52ca7e83e20b70f5049443854f1cf2e02a'
  });
});

test('mergeReadiness：browser 只出現 1 次（pull_request 那次還沒排進來）時不印合併指令', () => {
  const checks = [check('unit (ubuntu-latest, 22)'), check('verify'), check('browser')];
  assert.deepEqual(mergeReadiness({ view: view(), checks }), { reasons: ['browser 只出現 1 次，要 2 次（push 與 pull_request）'], command: null });
});

test('mergeReadiness：browser 還沒出現時不印合併指令', () => {
  assert.deepEqual(mergeReadiness({ view: view(), checks: [check('unit (ubuntu-latest, 22)'), check('verify')] }),
    { reasons: ['browser 還沒出現'], command: null });
});

test('mergeReadiness：有檢查還在跑、有檢查失敗時，各自列出檢查名稱', () => {
  const checks = [check('unit (ubuntu-latest, 22)', 'fail'), check('verify', 'pending'), check('browser'), check('browser', 'cancel')];
  assert.deepEqual(mergeReadiness({ view: view(), checks }), {
    reasons: ['還有檢查在跑：verify', '有檢查沒通過：unit (ubuntu-latest, 22)（fail）、browser（cancel）'], command: null });
});

test('mergeReadiness：browser 出現 2 次但有 skipping 時不印合併指令（每次都要 pass）；其他檢查 skipping 不擋', () => {
  const checks = [check('unit (ubuntu-latest, 22)', 'skipping'), check('verify'), check('browser', 'skipping'), check('browser')];
  assert.deepEqual(mergeReadiness({ view: view(), checks }), { reasons: ['browser 有 1 次是 skipping，每次都要 pass'], command: null });
  const both = [check('verify'), check('browser', 'skipping'), check('browser', 'skipping')];
  assert.deepEqual(mergeReadiness({ view: view(), checks: both }), { reasons: ['browser 有 2 次是 skipping，每次都要 pass'], command: null });
  const otherSkipped = [check('unit (ubuntu-latest, 22)', 'skipping'), check('verify'), check('browser'), check('browser')];
  assert.equal(mergeReadiness({ view: view(), checks: otherSkipped }).reasons.length, 0);
});

test('mergeReadiness：mergeStateStatus 是 BEHIND 時，寫出要先跟上 main', () => {
  assert.deepEqual(mergeReadiness({ view: view({ mergeStateStatus: 'BEHIND' }), checks: allPass() }),
    { reasons: ['mergeStateStatus 是 BEHIND：先 git merge main 再 push，等 CI 重跑'], command: null });
});

test('mergeReadiness：mergeStateStatus 是其他不是 CLEAN 的值時，寫出那個值', () => {
  assert.deepEqual(mergeReadiness({ view: view({ mergeStateStatus: 'BLOCKED' }), checks: allPass() }),
    { reasons: ['mergeStateStatus 是 BLOCKED，要是 CLEAN'], command: null });
});

test('mergeReadiness：重讀過 UNKNOWN 還是 UNKNOWN 時，原因寫明重查了幾次；沒給 unknownRetries 時跟原本一樣', () => {
  assert.deepEqual(mergeReadiness({ view: view({ mergeStateStatus: 'UNKNOWN' }), checks: allPass(), unknownRetries: 6 }),
    { reasons: ['mergeStateStatus 重查了 6 次仍是 UNKNOWN（GitHub 還沒算出能不能合併），要是 CLEAN；過一會兒再跑一次'], command: null });
  assert.deepEqual(mergeReadiness({ view: view({ mergeStateStatus: 'UNKNOWN' }), checks: allPass() }),
    { reasons: ['mergeStateStatus 是 UNKNOWN，要是 CLEAN'], command: null });
});

test('mergeReadiness：已經合併或已經關閉的 PR 不印合併指令，也不再檢查 mergeStateStatus（合併後是 UNKNOWN）', () => {
  assert.deepEqual(mergeReadiness({ view: view({ state: 'MERGED', mergeStateStatus: 'UNKNOWN' }), checks: allPass() }),
    { reasons: ['已經合併'], command: null });
  assert.deepEqual(mergeReadiness({ view: view({ state: 'CLOSED', mergeStateStatus: 'UNKNOWN' }), checks: allPass() }),
    { reasons: ['已經關閉，沒有合併'], command: null });
});

test('keepWaiting：還有檢查在跑，或 browser 不到 2 次時要再等；都跑完而且 browser 2 次時不等（不論通過與否）', () => {
  assert.equal(keepWaiting(allPass()), false);
  assert.equal(keepWaiting([check('unit (ubuntu-latest, 22)'), check('verify'), check('browser', 'pending'), check('browser')]), true);
  // unit 與 verify 都跑完了，browser 還沒排進來：gh pr checks 這時沒有 pending，--watch 會提早結束（workflow.md）
  assert.equal(keepWaiting([check('unit (ubuntu-latest, 22)'), check('verify'), check('browser')]), true);
  assert.equal(keepWaiting([check('unit (ubuntu-latest, 22)', 'fail'), check('verify'), check('browser', 'fail'), check('browser')]), false);
});

// 參數有誤時以 2 結束，不呼叫 gh 或 git（PATH 清空：真的去呼叫就會以 1 結束，跟 2 分得開）
const CLI = fileURLToPath(new URL('./pr-status.mjs', import.meta.url));
const cli = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env: { PATH: '' } });
test('pr-status CLI：缺 --pr、--pr 不是正整數、不認得的參數時以 2 結束並印出用法；--help 以 0 結束，並說明 UNKNOWN 的重讀', () => {
  for (const args of [[], ['--pr'], ['--pr', '0'], ['--pr', 'abc'], ['--pr', '314', '--bogus'], ['--wait']]) {
    const r = cli(...args);
    assert.equal(r.status, 2, `${JSON.stringify(args)}：${r.stderr}`);
    assert.match(r.stderr, /用法：node scripts\/pr-status\.mjs --pr <n>/);
  }
  const help = cli('--help');
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /用法：node scripts\/pr-status\.mjs --pr <n>/);
  assert.match(help.stdout, /UNKNOWN.*每 5 秒重讀.*最多 6 次/);
});

test('mergeReadiness：標題有反引號、雙引號、$ 或單引號時，合併指令用單引號包住，貼進 shell 不會被展開或斷掉', () => {
  const { command } = mergeReadiness({ view: view({ title: '`gh` 的 "--json" 與 $HOME、it\'s（#1）' }), checks: allPass() });
  assert.equal(command, `gh pr merge 314 --merge --subject 'Merge pull request #314: \`gh\` 的 "--json" 與 $HOME、it'\\''s（#1）' --body '\`gh\` 的 "--json" 與 $HOME、it'\\''s（#1）' --match-head-commit 52205a52ca7e83e20b70f5049443854f1cf2e02a`);
});

// gh run view <run> --job <job> --log 的手寫片段（格式取自 PR #314 的 browser job 43450561668 的 Set up job）
const LOG = [
  'browser\tSet up job\t2026-11-13T15:15:07.0488012Z ##[group]Runner Image Provisioner',
  'browser\tSet up job\t2026-11-13T15:15:07.0494824Z ##[group]Runner Image',
  'browser\tSet up job\t2026-11-13T15:15:07.0495235Z Image: ubuntu-26.04',
  'browser\tSet up job\t2026-11-13T15:15:07.0497892Z Image Release: https://github.com/actions/runner-images/releases/tag/ubuntu26%2F20261111.82',
].join('\n');
test('runnerImage：抓內容以 Image: 起頭的整行（不含 job 名稱、步驟與時間戳），不誤抓 Runner Image、Image Release:', () => {
  assert.equal(runnerImage(LOG), 'Image: ubuntu-26.04');
});
test('runnerImage：Image: 後面有空白時抓到行尾，不只第一個字；CRLF 的 \\r 去掉', () => {
  assert.equal(runnerImage('browser\tSet up job\t2026-11-13T15:15:07.0495235Z Image: Ubuntu 26.04 LTS (preview)\r\nbrowser\tSet up job\t2026-11-13T15:15:07.0497892Z next'),
    'Image: Ubuntu 26.04 LTS (preview)');
});
test('runnerImage：Image: 出現在內容中間的行（例如前面步驟印出的指令）不算，只認內容以 Image: 起頭的', () => {
  assert.equal(runnerImage(`browser\tSet up job\t2026-11-13T15:15:07.0400000Z ##[debug]grep -m1 'Image: '\n${LOG}`), 'Image: ubuntu-26.04');
});
test('runnerImage：log 裡沒有 Image: 那一行時回傳 null', () => {
  assert.equal(runnerImage(LOG.split('\n').filter(l => !l.endsWith('Image: ubuntu-26.04')).join('\n')), null);
  assert.equal(runnerImage(''), null);
});

test('crosscheckSection：screenshot-crosscheck 成功時原樣附上 stdout（去掉頭尾空白）', () => {
  assert.equal(crosscheckSection({ status: 0, signal: null, stdout: '- **截圖交叉比對**：相同\n', stderr: '下載中…\n' }), '- **截圖交叉比對**：相同');
});
test('crosscheckSection：失敗時附上結束碼與完整的多行 stderr（縮排的程式碼區塊），不只最後一行', () => {
  assert.equal(crosscheckSection({ status: 1, signal: null, stdout: '', stderr: 'screenshot-crosscheck：gh run download 失敗\nHTTP 404: Not Found\nartifact verification-run 已過期\n' }),
    '- **截圖交叉比對**：沒有完成（結束碼 1），stderr：\n  ```\n  screenshot-crosscheck：gh run download 失敗\n  HTTP 404: Not Found\n  artifact verification-run 已過期\n  ```');
});
test('crosscheckSection：被訊號結束時寫出訊號；stderr 沒有輸出時照實寫', () => {
  assert.equal(crosscheckSection({ status: null, signal: 'SIGTERM', stdout: '', stderr: '' }), '- **截圖交叉比對**：沒有完成（訊號 SIGTERM），stderr 沒有輸出');
});

// readSettledView 用的假讀取：依序回傳手寫的 mergeStateStatus（state 預設 OPEN），記下讀了幾次、等了哪些毫秒數、印了哪些進度
function fakeReads(statuses, state = 'OPEN') {
  const calls = { reads: 0, sleeps: [], logs: [] };
  const read = () => view({ state, mergeStateStatus: statuses[Math.min(calls.reads++, statuses.length - 1)] });
  return { calls, read, sleep: (ms) => calls.sleeps.push(ms), log: (msg) => calls.logs.push(msg) };
}

test('readSettledView：OPEN 而 mergeStateStatus 是 UNKNOWN 時等 5 秒重讀，讀到別的值就停', () => {
  const { calls, read, sleep, log } = fakeReads(['UNKNOWN', 'BEHIND']);
  const { view: settled, retries } = readSettledView(read, { sleep, log });
  assert.equal(settled.mergeStateStatus, 'BEHIND');
  assert.equal(retries, 1);
  assert.equal(calls.reads, 2);
  assert.deepEqual(calls.sleeps, [5000]);
  assert.deepEqual(calls.logs, ['mergeStateStatus 是 UNKNOWN（GitHub 還在計算）：5 秒後重讀（第 1/6 次）']);
});

test('readSettledView：一直是 UNKNOWN 時重讀 6 次就停（讀 7 次、等 6 次），回傳最後一次的 view', () => {
  const { calls, read, sleep, log } = fakeReads(['UNKNOWN']);
  const { view: settled, retries } = readSettledView(read, { sleep, log });
  assert.equal(settled.mergeStateStatus, 'UNKNOWN');
  assert.equal(retries, 6);
  assert.equal(calls.reads, 7);
  assert.deepEqual(calls.sleeps, [5000, 5000, 5000, 5000, 5000, 5000]);
  assert.deepEqual(calls.logs, [1, 2, 3, 4, 5, 6].map(n => `mergeStateStatus 是 UNKNOWN（GitHub 還在計算）：5 秒後重讀（第 ${n}/6 次）`));
});

test('readSettledView：已經合併或關閉的 PR 是 UNKNOWN 也不重讀；OPEN 而不是 UNKNOWN（例如 BLOCKED）也不重讀', () => {
  for (const [state, status] of [['MERGED', 'UNKNOWN'], ['CLOSED', 'UNKNOWN'], ['OPEN', 'BLOCKED'], ['OPEN', 'CLEAN']]) {
    const { calls, read, sleep, log } = fakeReads([status], state);
    assert.equal(readSettledView(read, { sleep, log }).retries, 0, `${state} ${status}`);
    assert.equal(calls.reads, 1, `${state} ${status}`);
    assert.deepEqual(calls.sleeps, [], `${state} ${status}`);
    assert.deepEqual(calls.logs, [], `${state} ${status}`);
  }
});

// 呼叫 fn 期間攔下 process.stdout.write，回傳 fn 的結果與攔到的內容：重讀的進度只能走注入的 log（stderr），不能寫進 stdout 的報告
function captureStdout(fn) {
  const written = [], original = process.stdout.write;
  process.stdout.write = (chunk, ...rest) => { written.push(String(chunk)); const cb = rest.find(a => typeof a === 'function'); if (cb) cb(); return true; };
  try { return { result: fn(), written }; } finally { process.stdout.write = original; }
}

test('settledReadiness：UNKNOWN 重讀後是 BEHIND 時，原因是 BEHIND 那一條；進度只印到注入的 log，不寫 stdout', () => {
  const { calls, read, sleep, log } = fakeReads(['UNKNOWN', 'BEHIND']);
  const { result, written } = captureStdout(() => settledReadiness(read, allPass(), { sleep, log }));
  assert.equal(result.view.mergeStateStatus, 'BEHIND');
  assert.deepEqual(result.reasons, ['mergeStateStatus 是 BEHIND：先 git merge main 再 push，等 CI 重跑']);
  assert.equal(result.command, null);
  assert.deepEqual(calls.sleeps, [5000]);
  assert.equal(calls.logs.length, 1);
  assert.deepEqual(written, []);
});

test('settledReadiness：重讀 6 次仍是 UNKNOWN 時，原因寫明重查了 6 次；UNKNOWN 之後是 CLEAN 就印合併指令', () => {
  const stuck = fakeReads(['UNKNOWN']);
  assert.deepEqual(settledReadiness(stuck.read, allPass(), stuck).reasons,
    ['mergeStateStatus 重查了 6 次仍是 UNKNOWN（GitHub 還沒算出能不能合併），要是 CLEAN；過一會兒再跑一次']);
  const settles = fakeReads(['UNKNOWN', 'CLEAN']);
  const ready = settledReadiness(settles.read, allPass(), settles);
  assert.deepEqual(ready.reasons, []);
  assert.match(ready.command, /^gh pr merge 314 --merge /);
});
