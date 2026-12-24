// mutate.test.mjs — 突變工具的測試：CLI 以子行程跑暫存目錄底下的小專案
// 突變工具（scripts/mutate.mjs）：吃一份臨時的突變清單，逐一改壞、跑測試、一定還原。
// CLI 以子行程跑，對象是暫存目錄底下的小專案：calc.js 加一支會檢查它的 check.js；
// 從測試輸出找出失敗測試的 failingTests、產生突變紀錄表格的 markdownTable 直接呼叫。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { failingTests, markdownTable, expectProblems, asExpected, exitCode } from './mutate.mjs';
import { hangingServerSource, startWatchdog, waitUnreachable, stopHanging } from './hanging-process.mjs';

const MUTATE = fileURLToPath(new URL('./mutate.mjs', import.meta.url));
const CALC = 'module.exports = (a, b) => a + b;\n';
// 給預設測試指令（node --test scripts/*.test.mjs）跑的 node:test 檔
const CALC_TEST = "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\nimport { createRequire } from 'node:module';\n" +
  "test('1 + 2 = 3', () => assert.equal(createRequire(import.meta.url)('../calc.js')(1, 2), 3));\n" +
  "test('calc 是函式', () => assert.equal(typeof createRequire(import.meta.url)('../calc.js'), 'function'));\n";

// 回傳小專案的目錄；mutations 寫成 mutations.json；nodeTest 時多放給 node --test 跑的 scripts/calc.test.mjs
function project(mutations, { nodeTest = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'mutate-test-'));
  writeFileSync(join(dir, 'calc.js'), CALC);
  writeFileSync(join(dir, 'check.js'), "process.exit(require('./calc.js')(1, 2) === 3 ? 0 : 1);\n");
  writeFileSync(join(dir, 'mutations.json'), JSON.stringify(mutations));
  if (nodeTest) {
    mkdirSync(join(dir, 'scripts'));
    writeFileSync(join(dir, 'scripts', 'calc.test.mjs'), CALC_TEST);
  }
  return dir;
}
const run = (dir, ...args) => spawnSync(process.execPath, [MUTATE, 'mutations.json', '--test', 'node check.js', ...args], { cwd: dir, encoding: 'utf8' });

test('突變被測試抓到：結束碼 0，檔案還原', () => {
  const dir = project([{ file: 'calc.js', from: 'a + b', to: 'a - b', note: '加法改減法', expect: 'caught' }]);
  try {
    const r = run(dir);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /抓到\s+calc\.js\s+加法改減法$/m);   // node check.js 不是 node:test：不列失敗的測試
    assert.equal(readFileSync(join(dir, 'calc.js'), 'utf8'), CALC);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('突變照字面寫入：to 裡的 $&、$$ 不當替換樣式展開（寫入的內容與清單、--json 紀錄一致）', () => {
  const dir = project([{ file: 'calc.js', from: 'a + b', to: 'a - b /* $& $$ */', note: '含替換樣式的字元', expect: 'caught' }]);
  try {
    // 測試指令先把它讀到的 calc.js 存成 seen.txt；最後一次執行是突變那一次
    writeFileSync(join(dir, 'save.js'), "require('fs').copyFileSync(__dirname + '/calc.js', __dirname + '/seen.txt');\n");
    const r = spawnSync(process.execPath, [MUTATE, 'mutations.json', '--test', 'node save.js && node check.js'], { cwd: dir, encoding: 'utf8' });
    assert.equal(readFileSync(join(dir, 'seen.txt'), 'utf8'), 'module.exports = (a, b) => a - b /* $& $$ */;\n', r.stdout + r.stderr);
    assert.equal(readFileSync(join(dir, 'calc.js'), 'utf8'), CALC);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('不給 --test：用預設測試指令 node --test scripts/*.test.mjs', () => {
  const dir = project([{ file: 'calc.js', from: 'a + b', to: 'a - b', note: '加法改減法', expect: 'caught' }], { nodeTest: true });
  try {
    const r = spawnSync(process.execPath, [MUTATE, 'mutations.json'], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /抓到\s+calc\.js\s+加法改減法/);
    assert.equal(readFileSync(join(dir, 'calc.js'), 'utf8'), CALC);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('被 node --test 啟動時（繼承了 NODE_TEST_CONTEXT）：預設測試指令的失敗照樣算抓到', () => {
  const dir = project([{ file: 'calc.js', from: 'a + b', to: 'a - b', note: '加法改減法', expect: 'caught' }], { nodeTest: true });
  try {
    const r = spawnSync(process.execPath, [MUTATE, 'mutations.json'], { cwd: dir, encoding: 'utf8', env: { ...process.env, NODE_TEST_CONTEXT: 'child-v8' } });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /抓到\s+calc\.js\s+加法改減法/);
    assert.equal(readFileSync(join(dir, 'calc.js'), 'utf8'), CALC);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('抓到時列出失敗的測試（附檔名）：只列紅的那個，--json 也有', () => {
  const dir = project([{ file: 'calc.js', from: 'a + b', to: 'a - b', note: '加法改減法', expect: 'caught' }], { nodeTest: true });
  try {
    const text = spawnSync(process.execPath, [MUTATE, 'mutations.json'], { cwd: dir, encoding: 'utf8' });
    assert.match(text.stdout, /抓到\s+calc\.js\s+加法改減法（紅：1 \+ 2 = 3［scripts\/calc\.test\.mjs］）$/m, text.stdout + text.stderr);
    assert.doesNotMatch(text.stdout, /calc 是函式/);
    const json = spawnSync(process.execPath, [MUTATE, 'mutations.json', '--json'], { cwd: dir, encoding: 'utf8' });
    assert.deepEqual(JSON.parse(json.stdout).results[0].failed, [{ name: '1 + 2 = 3', file: 'scripts/calc.test.mjs' }]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('測試指令結束後才寫完的輸出也讀得到：等輸出讀完（close）才判定，不是行程一結束（exit）', () => {
  const dir = project([{ file: 'calc.js', from: 'a + b', to: 'a - b', note: '加法改減法', expect: 'caught' }], { nodeTest: true });
  try {
    // late.js 帶著測試的結束碼先結束，報告由背景行程 0.3 秒後才寫出。用 node 寫而不是 shell，Windows 的 cmd.exe 也能跑；
    // 背景行程要 detached，否則在 Windows 會隨 late.js 一起被結束（libuv 把子行程放在父行程結束時一併結束的 job object）
    writeFileSync(join(dir, 'late.js'),
      "const fs = require('fs');\nconst { spawnSync, spawn } = require('child_process');\n" +
      "const { status } = spawnSync(process.execPath, ['--test', 'scripts/calc.test.mjs'], { stdio: ['ignore', fs.openSync('out.txt', 'w'), 'ignore'] });\n" +
      "spawn(process.execPath, ['-e', \"setTimeout(() => process.stdout.write(require('fs').readFileSync('out.txt')), 300)\"], { stdio: ['ignore', 'inherit', 'ignore'], detached: true }).unref();\n" +
      "process.exit(status);\n");
    const r = spawnSync(process.execPath, [MUTATE, 'mutations.json', '--test', 'node late.js'], { cwd: dir, encoding: 'utf8' });
    assert.match(r.stdout, /抓到\s+calc\.js\s+加法改減法（紅：1 \+ 2 = 3［scripts\/calc\.test\.mjs］）$/m, r.stdout + r.stderr);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('預測存活而存活：結束碼 0（每一筆都符合預測）', () => {
  const dir = project([
    { file: 'calc.js', from: 'a + b', to: 'a - b', note: '加法改減法', expect: 'caught' },
    { file: 'calc.js', from: '(a, b) =>', to: '(a, b, c) =>', note: '多一個參數', expect: 'survives' }   // 行為不變，預測存活
  ]);
  try {
    const r = run(dir);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /存活\s+calc\.js\s+多一個參數/);
    assert.match(r.stdout, /不符預測 0/);
    assert.doesNotMatch(r.stdout, /不符預測（/);
    assert.equal(readFileSync(join(dir, 'calc.js'), 'utf8'), CALC);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('預測抓到卻存活：結束碼 1，點名存活的那一種', () => {
  const dir = project([
    { file: 'calc.js', from: 'a + b', to: 'a - b', note: '加法改減法', expect: 'caught' },
    { file: 'calc.js', from: '(a, b) =>', to: '(a, b, c) =>', note: '多一個參數', expect: 'caught' }   // 行為不變，測試抓不到：不符預測
  ]);
  try {
    const r = run(dir);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /存活\s+calc\.js\s+多一個參數/);
    assert.match(r.stdout, /突變 2 種：抓到 1、存活 1、逾時 0、不符預測 1/);
    assert.match(r.stdout, /不符預測（1 筆）：\n\s+存活（預測抓到）\s+calc\.js\s+多一個參數$/m);
    assert.equal(readFileSync(join(dir, 'calc.js'), 'utf8'), CALC);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('原文找不到或不只一處：結束碼 2，一個檔案都不改', () => {
  for (const [from, label] of [['a * b', '找不到'], ['a', '不只一處']]) {
    const dir = project([{ file: 'calc.js', from: 'a + b', to: 'a - b', note: '正常的一筆', expect: 'caught' }, { file: 'calc.js', from, to: 'x', note: label, expect: 'caught' }]);
    try {
      const r = run(dir);
      assert.equal(r.status, 2, `${label}：${r.stdout}${r.stderr}`);
      assert.match(r.stderr, new RegExp(label));
      assert.equal(readFileSync(join(dir, 'calc.js'), 'utf8'), CALC);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
});

test('清單有一筆缺少 expect 或值不對：結束碼 2，寫出第幾筆，一個測試都不跑、一個檔案都不改', () => {
  for (const [bad, label] of [[{}, '缺少 expect'], [{ expect: 'bogus' }, 'expect 是 "bogus"']]) {
    const dir = project([{ file: 'calc.js', from: 'a + b', to: 'a - b', note: '正常的一筆', expect: 'caught' }, { file: 'calc.js', from: '(a, b)', to: '(a, c)', note: '有問題的一筆', ...bad }]);
    try {
      // 測試指令會留下 ran.txt：拒跑時連突變前的基準都不能跑
      const r = spawnSync(process.execPath, [MUTATE, 'mutations.json', '--test', "node -e \"require('fs').writeFileSync('ran.txt', '')\""], { cwd: dir, encoding: 'utf8' });
      assert.equal(r.status, 2, `${label}：${r.stdout}${r.stderr}`);
      assert.match(r.stderr, new RegExp(`第 2 筆（有問題的一筆）：${label}`));
      assert.equal(existsSync(join(dir, 'ran.txt')), false);
      assert.equal(readFileSync(join(dir, 'calc.js'), 'utf8'), CALC);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
});

test('測試在突變之前就失敗：結束碼 2，不做任何突變（否則每一種都會被誤判成抓到）', () => {
  const dir = project([{ file: 'calc.js', from: 'a + b', to: 'a * b', note: '加法改乘法', expect: 'caught' }]);
  try {
    writeFileSync(join(dir, 'check.js'), 'process.exit(1);\n');
    const r = run(dir);
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, /突變之前/);
    assert.doesNotMatch(r.stdout, /抓到/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// 卡住的測試子行程：check.js 符合 condition 時在專屬的控制通道監聽、把位址記到 check.addrs（一行一個，同一目錄跑兩次都記到），
// 監聽中的伺服器讓它永遠不結束（做法見 hanging-process.mjs）。清理在測試這一側（#141、#165）：withHangingCheck 的 finally
// 透過通道請記下的每一個結束，mutate.mjs 沒能結束測試行程時（例如突變）也不會留下；不對任何 pid 送訊號。
// 卡住時也連著這個測試行程的看守通道（#197）：外層工具在測試中途 SIGKILL 這個測試行程時，它自己結束。
// 回傳「看守位址 → check.js 原始碼」的函式，由 withHangingCheck 開好看守通道後產生；rest 接在 if 之後（例如 else 分支）
const hangWhen = (condition, rest = '') => watchdogAddr => "const fs = require('fs');\n" +
  `if (${condition}) { ${hangingServerSource({ dirExpr: '__dirname', recordFileExpr: "__dirname + '/check.addrs'", watchdogAddr })} }\n` + rest;
// calc.js 裡有 hang 時卡住；否則照常檢查 calc.js
const HANGING_CHECK = hangWhen("fs.readFileSync(__dirname + '/calc.js', 'utf8').includes('hang')",
  "else process.exit(require('./calc.js')(1, 2) === 3 ? 0 : 1);\n");
const HANG = { file: 'calc.js', from: '(a, b) =>', to: '(a, b, hang) =>', note: '留下計時器', expect: 'caught' };
const CAUGHT = { file: 'calc.js', from: 'a + b', to: 'a - b', note: '加法改減法', expect: 'caught' };
// 實作壞掉時測試會卡住：每次執行都設 30 秒的保險，讓它以失敗結束
const SAFETY = 30000;
// 逾時測試的 --timeout（秒），4 支共用這一個值。Windows 的 cmd.exe 與 Node 啟動也算在時限內（0.4～0.9 秒，#143），
// 用較寬的值；Linux／macOS 照舊用 1（逾時測試要等滿時限，值越大越慢）。真正卡住的測試仍要逾時。
const HANG_TIMEOUT_SECONDS = process.platform === 'win32' ? 3 : 1;
const HANG_TIMEOUT = String(HANG_TIMEOUT_SECONDS);
// 「突變之前就逾時」那支要測 --timeout 可以有小數：Linux 1.5、Windows 3.5
const DECIMAL_HANG_TIMEOUT = String(HANG_TIMEOUT_SECONDS + 0.5);

/** 比照 child-process.test.mjs 的 withHangingTree：建專案、開看守通道、寫入 check.js（check 是 hangWhen 回傳的函式）、執行 body(dir, addrs)；
    finally 透過 check.addrs 記下的每個通道請它結束（已經結束、連不上的略過），關掉看守通道，再刪目錄（Unix 的 socket 檔跟著刪）。
    正常時 mutate.mjs 早已結束它們，這段清理只在實作壞掉時才有作用。 */
async function withHangingCheck(mutations, check, body) {
  const dir = project(mutations);
  const addrFile = join(dir, 'check.addrs');
  const addrs = () => existsSync(addrFile) ? readFileSync(addrFile, 'utf8').split('\n').filter(Boolean) : [];
  let watchdog;
  try {
    watchdog = await startWatchdog(dir);   // 開在 try 裡：開不起來時專案目錄照樣刪掉
    writeFileSync(join(dir, 'check.js'), check(watchdog.addr));
    await body(dir, addrs);
  } finally {
    for (const addr of addrs()) await stopHanging(addr);
    await watchdog?.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

test('跑測試時取消（Windows 用 IPC，Unix 用 SIGTERM）：檔案還原且測試子行程停止', () =>
  // 突變後的測試卡住、通道監聽之後才取消；取消之後它的通道要連不上
  withHangingCheck([CAUGHT], hangWhen("fs.readFileSync(__dirname + '/calc.js', 'utf8').includes('a - b')"), async (dir, addrs) => {
    const child = spawn(process.execPath, [MUTATE, 'mutations.json', '--test', 'node check.js'], { cwd: dir, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
    const mutated = () => readFileSync(join(dir, 'calc.js'), 'utf8').includes('a - b');
    for (let i = 0; i < 100 && !(mutated() && addrs().length); i++) await new Promise(r => setTimeout(r, 50));
    assert.ok(mutated(), '突變沒有開始');
    const [addr] = addrs();
    assert.ok(addr, '突變後的測試沒有記下通道');
    const exited = new Promise(resolve => child.on('exit', (code, signal) => resolve({ code, signal })));
    if (process.platform === 'win32') child.send({ type: 'cancel' });
    else child.kill('SIGTERM');
    const { code } = await exited;
    assert.equal(code, 130);
    assert.equal(readFileSync(join(dir, 'calc.js'), 'utf8'), CALC);
    assert.ok(await waitUnreachable(addr, 2000), `測試子行程（通道 ${addr}）在取消之後還在執行`);
  }));

test('--timeout：測試超過時間就記成逾時、檔案還原，接著跑下一筆；有逾時就以結束碼 1 結束', () => withHangingCheck([HANG, CAUGHT], HANGING_CHECK, dir => {
  const r = spawnSync(process.execPath, [MUTATE, 'mutations.json', '--test', 'node check.js', '--timeout', HANG_TIMEOUT], { cwd: dir, encoding: 'utf8', timeout: SAFETY });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /逾時\s+calc\.js\s+留下計時器$/m);
  assert.match(r.stdout, /抓到\s+calc\.js\s+加法改減法$/m);
  assert.match(r.stdout, /突變 2 種：抓到 1、存活 0、逾時 1/);
  assert.equal(readFileSync(join(dir, 'calc.js'), 'utf8'), CALC);
}));

test('--timeout 的逾時在 --json 是 timedOut: true、caught: false，頂層有逾時的總數；--markdown 的結果欄寫「逾時」、紅的測試空白', () => withHangingCheck([HANG, CAUGHT], HANGING_CHECK, dir => {
  const runWith = format => spawnSync(process.execPath, [MUTATE, 'mutations.json', '--test', 'node check.js', '--timeout', HANG_TIMEOUT, format], { cwd: dir, encoding: 'utf8', timeout: SAFETY });
  const json = runWith('--json');
  assert.equal(json.status, 1, json.stdout + json.stderr);
  const parsed = JSON.parse(json.stdout);
  assert.deepEqual({ ...parsed, results: undefined }, { total: 2, caught: 1, survived: 0, timedOut: 1, unexpected: 1, results: undefined });
  assert.deepEqual(parsed.results[0], { ...HANG, caught: false, timedOut: true, failed: [], asExpected: false });
  assert.equal(parsed.results[1].timedOut, false);
  const markdown = runWith('--markdown');
  assert.equal(markdown.status, 1, markdown.stdout + markdown.stderr);
  assert.equal(markdown.stdout, '突變 2 種：抓到 1、存活 0、逾時 1、不符預測 1\n\n| 突變 | 預測 | 結果 | 紅的測試 |\n|---|---|---|---|\n' +
    '| 留下計時器 | 抓到 | 逾時 |  |\n| 加法改減法 | 抓到 | 抓到 | （沒有 node:test 的名稱） |\n');
  assert.equal(readFileSync(join(dir, 'calc.js'), 'utf8'), CALC);
}));

test('--timeout：測試在突變之前就逾時，以結束碼 2 結束、說明逾時的秒數與測試指令，一個檔案都不改', () => withHangingCheck([CAUGHT], hangWhen('true'), dir => {
  const r = spawnSync(process.execPath, [MUTATE, 'mutations.json', '--test', 'node check.js', '--timeout', DECIMAL_HANG_TIMEOUT], { cwd: dir, encoding: 'utf8', timeout: SAFETY });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, new RegExp(`突變之前.*逾時.*${DECIMAL_HANG_TIMEOUT.replace('.', '\\.')} 秒.*node check\\.js`));
  assert.doesNotMatch(r.stdout, /抓到/);
  assert.equal(readFileSync(join(dir, 'calc.js'), 'utf8'), CALC);
}));

test('--timeout 逾時之後，測試子行程已經結束，不會殘留（Linux／macOS 結束行程群組，Windows 用 taskkill 結束行程樹）', () =>
  // 讀到突變後的 calc.js 就在通道監聽、記下位址，不結束；逾時之後它的通道要連不上
  withHangingCheck([HANG], hangWhen("fs.readFileSync(__dirname + '/calc.js', 'utf8').includes('hang')"), async (dir, addrs) => {
    const r = spawnSync(process.execPath, [MUTATE, 'mutations.json', '--test', 'node check.js', '--timeout', HANG_TIMEOUT], { cwd: dir, encoding: 'utf8', timeout: SAFETY });
    assert.match(r.stdout, /逾時\s+calc\.js\s+留下計時器$/m, r.stdout + r.stderr);
    const [addr] = addrs();
    assert.ok(addr, '突變後的測試沒有記下通道');
    assert.ok(await waitUnreachable(addr, 2000), `測試子行程（通道 ${addr}）在逾時之後還在執行`);
  }));

test('--json：輸出可解析的紀錄（給 PR 說明用），結束碼照舊', () => {
  const dir = project([
    { file: 'calc.js', from: 'a + b', to: 'a - b', note: '加法改減法', expect: 'caught' },
    { file: 'calc.js', from: '(a, b) =>', to: '(a, b, c) =>', note: '多一個參數', expect: 'caught' }
  ]);
  try {
    const r = run(dir, '--json');
    assert.equal(r.status, 1);
    assert.deepEqual(JSON.parse(r.stdout), {
      total: 2, caught: 1, survived: 1, timedOut: 0, unexpected: 1,
      results: [
        { file: 'calc.js', from: 'a + b', to: 'a - b', note: '加法改減法', expect: 'caught', caught: true, timedOut: false, failed: [], asExpected: true },
        { file: 'calc.js', from: '(a, b) =>', to: '(a, b, c) =>', note: '多一個參數', expect: 'caught', caught: false, timedOut: false, failed: [], asExpected: false }
      ]
    });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('--markdown：總計一行（含不符預測的筆數）、空一行，再接「突變｜預測｜結果｜紅的測試」表格；旗標寫在清單前後都認得，結束碼照舊', () => {
  const dir = project([
    { file: 'calc.js', from: 'a + b', to: 'a - b', note: '加法改減法', expect: 'caught' },
    { file: 'calc.js', from: '(a, b) =>', to: '(a, b, c) =>', note: '多一個參數', expect: 'caught' }
  ], { nodeTest: true });
  try {
    const before = spawnSync(process.execPath, [MUTATE, '--markdown', 'mutations.json'], { cwd: dir, encoding: 'utf8' });
    assert.equal(before.status, 1, before.stdout + before.stderr);
    assert.equal(before.stdout, '突變 2 種：抓到 1、存活 1、逾時 0、不符預測 1\n\n| 突變 | 預測 | 結果 | 紅的測試 |\n|---|---|---|---|\n' +
      '| 加法改減法 | 抓到 | 抓到 | 1 + 2 = 3［scripts/calc.test.mjs］ |\n| 多一個參數 | 抓到 | 存活 | — |\n');
    const after = run(dir, '--markdown');   // node check.js：不是 node:test，讀不到名稱
    assert.equal(after.status, 1, after.stdout + after.stderr);
    assert.equal(after.stdout, '突變 2 種：抓到 1、存活 1、逾時 0、不符預測 1\n\n| 突變 | 預測 | 結果 | 紅的測試 |\n|---|---|---|---|\n' +
      '| 加法改減法 | 抓到 | 抓到 | （沒有 node:test 的名稱） |\n| 多一個參數 | 抓到 | 存活 | — |\n');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('--json 與 --markdown 一起給：結束碼 2，一個測試都不跑、一個檔案都不改', () => {
  const dir = project([{ file: 'calc.js', from: 'a + b', to: 'a - b', note: '加法改減法', expect: 'caught' }]);
  try {
    const r = spawnSync(process.execPath, [MUTATE, 'mutations.json', '--test', 'touch ran.txt', '--json', '--markdown'], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, /\[--json \| --markdown\]/);
    assert.equal(existsSync(join(dir, 'ran.txt')), false, '測試指令被執行了');
    assert.equal(readFileSync(join(dir, 'calc.js'), 'utf8'), CALC);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('--timeout 的值不是 0 或正數（負數、不是數字、空字串、沒給值）：結束碼 2 並印出用法，一個測試都不跑、一個檔案都不改', () => {
  const dir = project([{ file: 'calc.js', from: 'a + b', to: 'a - b', note: '加法改減法', expect: 'caught' }]);
  try {
    for (const value of [['-1'], ['abc'], [''], []]) {
      const r = spawnSync(process.execPath, [MUTATE, 'mutations.json', '--test', 'touch ran.txt', '--timeout', ...value], { cwd: dir, encoding: 'utf8', timeout: SAFETY });
      const label = value.length ? JSON.stringify(value[0]) : '沒給值';
      assert.equal(r.status, 2, `${label}：${r.stdout}${r.stderr}`);
      assert.match(r.stderr, /\[--timeout <秒>\]/, label);
      assert.equal(existsSync(join(dir, 'ran.txt')), false, `${label}：測試指令被執行了`);
      assert.equal(readFileSync(join(dir, 'calc.js'), 'utf8'), CALC);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('參數或讀檔錯誤（沒給清單、清單不是 JSON、清單裡的檔案不存在）：結束碼 2，不和「不符預測」的 1 混在一起', () => {
  const dir = project([{ file: 'calc.js', from: 'a + b', to: 'a - b', note: '加法改減法', expect: 'caught' }]);
  try {
    const noList = spawnSync(process.execPath, [MUTATE, '--test', 'node check.js'], { cwd: dir, encoding: 'utf8' });
    assert.equal(noList.status, 2, noList.stderr);
    assert.match(noList.stderr, /用法/);
    writeFileSync(join(dir, 'mutations.json'), '[{ not json');
    assert.equal(run(dir).status, 2);
    writeFileSync(join(dir, 'mutations.json'), JSON.stringify([{ file: 'missing.js', from: 'x', to: 'y', note: '檔案不存在', expect: 'caught' }]));
    const missing = run(dir);
    assert.equal(missing.status, 2, missing.stderr);
    assert.match(missing.stderr, /missing\.js/);
    assert.equal(readFileSync(join(dir, 'calc.js'), 'utf8'), CALC);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// 同一組失敗的兩種輸出（節錄自實際執行，cwd 是 /repo）：Node 24 非 TTY 預設 spec、Node 22 預設 TAP。
// scripts/a.test.mjs：通過的、失敗的 A、describe 一組 > 組內失敗、名稱有特殊字元的失敗、todo 失敗、
// before 失敗的 describe 有 before 的組 > 被取消（spec 不印耗時）；scripts/b.test.mjs 載入失敗
const SPEC = `✔ 通過的 (0.47ms)
✖ 失敗的 A (0.66ms)
▶ 一組
  ✖ 組內失敗 (6.28ms)
✖ 一組 (6.49ms)
✖ 有 # 與 \\ 還有 (括號) - 破折號 (0.39ms)
⚠ todo 失敗 (0.23ms) # TODO
▶ 有 before 的組
  ✖ 被取消
✖ 有 before 的組 (0.17ms)
✖ scripts/b.test.mjs (26.2ms)
ℹ tests 7
ℹ fail 5

✖ failing tests:

test at scripts/a.test.mjs:4:1
✖ 失敗的 A (0.66ms)
  AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:

test at scripts/a.test.mjs:5:24
✖ 組內失敗 (6.28ms)
  AssertionError [ERR_ASSERTION]: The expression evaluated to a falsy value:

test at scripts/a.test.mjs:6:1
✖ 有 # 與 \\ 還有 (括號) - 破折號 (0.39ms)
  AssertionError [ERR_ASSERTION]: The expression evaluated to a falsy value:

test at scripts/a.test.mjs:7:1
⚠ todo 失敗 (0.23ms) # TODO
  AssertionError [ERR_ASSERTION]: The expression evaluated to a falsy value:

test at scripts/a.test.mjs:8:74
✖ 被取消
  'test did not finish before its parent and was cancelled'

test at scripts/a.test.mjs:8:1
✖ 有 before 的組 (0.17ms)
  Error: x

test at scripts/b.test.mjs:1:1
✖ scripts/b.test.mjs (26.2ms)
  'test failed'
`;
const TAP = `TAP version 13
# Subtest: 通過的
ok 1 - 通過的
# Subtest: 失敗的 A
not ok 2 - 失敗的 A
  ---
  location: '/repo/scripts/a.test.mjs:4:1'
  failureType: 'testCodeFailure'
  ...
# Subtest: 一組
    # Subtest: 組內失敗
    not ok 1 - 組內失敗
      ---
      location: '/repo/scripts/a.test.mjs:5:24'
      failureType: 'testCodeFailure'
      ...
not ok 3 - 一組
  ---
  location: '/repo/scripts/a.test.mjs:5:1'
  failureType: 'subtestsFailed'
  ...
# Subtest: 有 \\# 與 \\\\ 還有 (括號) - 破折號
not ok 4 - 有 \\# 與 \\\\ 還有 (括號) - 破折號
  ---
  location: '/repo/scripts/a.test.mjs:6:1'
  failureType: 'testCodeFailure'
  ...
# Subtest: todo 失敗
not ok 5 - todo 失敗 # TODO
  ---
  location: '/repo/scripts/a.test.mjs:7:1'
  failureType: 'testCodeFailure'
  ...
# Subtest: 有 before 的組
    # Subtest: 被取消
    not ok 1 - 被取消
      ---
      location: '/repo/scripts/a.test.mjs:8:74'
      failureType: 'cancelledByParent'
      ...
not ok 6 - 有 before 的組
  ---
  location: '/repo/scripts/a.test.mjs:8:1'
  failureType: 'hookFailed'
  ...
# Subtest: scripts/b.test.mjs
not ok 2 - scripts/b.test.mjs
  ---
  location: '/repo/scripts/b.test.mjs:1:1'
  failureType: 'testCodeFailure'
  ...
# fail 5
`;
const FAILED = [
  { name: '失敗的 A', file: 'scripts/a.test.mjs' },
  { name: '組內失敗', file: 'scripts/a.test.mjs' },
  { name: '有 # 與 \\ 還有 (括號) - 破折號', file: 'scripts/a.test.mjs' },
  { name: '被取消', file: 'scripts/a.test.mjs' },
  { name: '有 before 的組', file: 'scripts/a.test.mjs' },
  { name: 'scripts/b.test.mjs', file: 'scripts/b.test.mjs' }
];

test('failingTests 讀 spec：只認 failing tests 那一段（父測試、describe、todo 不算，被取消的沒有耗時也算），附檔名不附行號', () => {
  assert.deepEqual(failingTests(SPEC, '/repo'), FAILED);
});

test('failingTests 讀 TAP：not ok 裡排除父測試（subtestsFailed）與 todo，名稱還原跳脫，位置換成相對 cwd 的檔名', () => {
  assert.deepEqual(failingTests(TAP, '/repo'), FAILED);
});

test('failingTests 的檔名一律用 /：Windows 的 node --test 印出的是 scripts\\a.test.mjs', () => {
  const windowsSpec = '✖ failing tests:\n\ntest at scripts\\a.test.mjs:1:65\n✖ 失敗的 A (0.66ms)\n';
  assert.deepEqual(failingTests(windowsSpec, 'D:\\repo'), [{ name: '失敗的 A', file: 'scripts/a.test.mjs' }]);
});

test('failingTests 讀不到 node:test 的失敗：回傳 []', () => {
  for (const output of ['', 'check.js 結束碼 1\n', '✖ 失敗的 A (0.66ms)\n', 'TAP version 13\nok 1 - 通過的\n']) {
    assert.deepEqual(failingTests(output, '/repo'), [], JSON.stringify(output));
  }
});

test('markdownTable：「預測」一欄寫抓到或存活；| 跳脫、換行（\\r\\n、\\n、單獨的 \\r）換成空白；沒有 note 用 from；讀不到名稱與存活各有寫法；多個紅的測試以「、」分隔', () => {
  const results = [
    { file: 'x.mjs', from: 'x', to: 'y', note: '把 (not ok|ok) 換成\r\n只認 not ok', expect: 'caught', caught: true,
      failed: [{ name: '讀 TAP | 子測試', file: 'scripts/a.test.mjs' }, { name: '端對端', file: 'scripts/b.test.mjs' }] },
    { file: 'x.mjs', from: 'a + b', to: 'a - b', expect: 'caught', caught: true, failed: [] },
    { file: 'x.mjs', from: '(a, b) =>', to: '(a, b, c) =>', note: '多一個參數', expect: 'survives', caught: false, failed: [] },
    { file: 'x.mjs', from: 'a', to: 'b', note: '只有\r的換行\n也換', expect: 'caught', caught: false, failed: [] }
  ];
  assert.equal(markdownTable(results), [
    '| 突變 | 預測 | 結果 | 紅的測試 |',
    '|---|---|---|---|',
    '| 把 (not ok\\|ok) 換成 只認 not ok | 抓到 | 抓到 | 讀 TAP \\| 子測試［scripts/a.test.mjs］、端對端［scripts/b.test.mjs］ |',
    '| a + b | 抓到 | 抓到 | （沒有 node:test 的名稱） |',
    '| 多一個參數 | 存活 | 存活 | — |',
    '| 只有 的換行 也換 | 抓到 | 存活 | — |'
  ].join('\n'));
});


test('expectProblems：每一筆都要有 expect，值只能是 caught 或 survives；問題寫出第幾筆與欄位', () => {
  const m = (expect) => ({ file: 'x.mjs', from: 'a', to: 'b', note: 'n', ...(expect === undefined ? {} : { expect }) });
  assert.deepEqual(expectProblems([m('caught'), m('survives')]), []);
  assert.deepEqual(expectProblems([m('caught'), m(undefined), m('bogus'), m('Caught'), m(null)]), [
    '第 2 筆（n）：缺少 expect，要寫 "caught" 或 "survives"',
    '第 3 筆（n）：expect 是 "bogus"，要寫 "caught" 或 "survives"',
    '第 4 筆（n）：expect 是 "Caught"，要寫 "caught" 或 "survives"',
    '第 5 筆（n）：expect 是 null，要寫 "caught" 或 "survives"'
  ]);
});

test('asExpected：抓到與存活各自對照預測；逾時不管預測是什麼都算不符', () => {
  const r = (expect, caught, timedOut = false) => ({ expect, caught, timedOut });
  assert.equal(asExpected(r('caught', true)), true);
  assert.equal(asExpected(r('survives', false)), true);
  assert.equal(asExpected(r('caught', false)), false);
  assert.equal(asExpected(r('survives', true)), false);
  assert.equal(asExpected(r('caught', false, true)), false);
  assert.equal(asExpected(r('survives', false, true)), false);
});

test('exitCode：每一筆都符合預測才是 0（預測存活而存活也算），有一筆不符或逾時就是 1', () => {
  const r = (expect, caught, timedOut = false) => ({ expect, caught, timedOut });
  assert.equal(exitCode([r('caught', true), r('survives', false)]), 0);
  assert.equal(exitCode([]), 0);
  assert.equal(exitCode([r('caught', true), r('caught', false)]), 1);
  assert.equal(exitCode([r('survives', true)]), 1);
  assert.equal(exitCode([r('caught', true), r('caught', false, true)]), 1);
});

for (const reporter of ['spec', 'tap']) test(`實際 ${reporter} 輸出：失敗名稱與檔名可跨平臺讀取`, () => {
  const dir = project([{ file: 'calc.js', from: 'a + b', to: 'a - b', expect: 'caught' }], { nodeTest: true });
  try {
    const r = spawnSync(process.execPath, [MUTATE, 'mutations.json', '--test', `node --test --test-reporter=${reporter} scripts/calc.test.mjs`, '--json'], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.deepEqual(JSON.parse(r.stdout).results[0].failed, [{ name: '1 + 2 = 3', file: 'scripts/calc.test.mjs' }]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
