#!/usr/bin/env node
/**
 * mutate.mjs — 突變測試：逐一改壞實作、確認測試會失敗、一定還原
 * 突變測試：逐一把實作改壞，確認測試會失敗（「抓到」），然後一定還原。
 *
 *   node scripts/mutate.mjs <mutations.json> [--test "<測試指令>"] [--timeout <秒>] [--json | --markdown]
 *
 * mutations.json 是臨時寫的清單（不提交）：[{ "file": "scripts/x.mjs", "from": "原文", "to": "改成", "note": "說明", "expect": "caught" }]，
 * 路徑相對於目前目錄。expect 是跑之前寫下的預測：caught（測試會抓到）或 survives（會存活），每一筆都要寫。測試指令預設 node --test scripts/*.test.mjs，以 shell 執行；結束碼非 0 視為「抓到」。
 * 每次跑測試（突變前的基準與每一筆突變）各自計時，--timeout 預設 600 秒，0 表示不限時，可以有小數。
 * 超過時間就結束整組測試行程（做法見 child-process.mjs 的 runWithTimeout），還原檔案，
 * 這一筆記成第三種結果「逾時」，再跑下一筆；逾時不列紅的測試（--json 是每筆的 timedOut 與頂層的逾時總數）。
 * 抓到時從測試輸出列出失敗的 node:test 測試（名稱與檔名，spec 與 TAP 格式都讀；--json 是每筆的 failed），
 * 測試指令不是 node:test 時就不列。每一筆比對結果與預測，逾時一律算不符預測；不符的另外列出（--json 是每筆的 asExpected
 * 與頂層的 unexpected）。--markdown 輸出總計一行加「突變｜預測｜結果｜紅的測試」表格，給 PR 說明的突變紀錄用。
 * 結束碼：0 每一筆都符合預測（預測存活而存活也算）；1 有不符預測或有逾時；2 參數或清單有誤（讀不到、不是 JSON、
 * 缺少 expect 或值不對、檔案不存在、原文不是恰好一處、--timeout 不是 0 或正數）或測試在突變前就失敗或逾時，這時一個檔案都不改。
 * Windows 上主流程（抓到／存活／逾時、預測、紅的測試、--json／--markdown）與 Linux 相同，測試指令由 cmd.exe 執行。
 * 可收尾取消支援終端機 SIGINT、Unix SIGTERM，以及 IPC { type: 'cancel' }；透過 child-process.mjs 結束測試行程樹後還原。
 * Windows 外部強制終止（SIGTERM、taskkill）會直接結束工具，無法執行收尾。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isAbsolute, relative } from 'node:path';
import { parseTimeout, runWithTimeout } from './child-process.mjs';

// 從測試輸出找出失敗的 node:test 測試 [{ name, file }]，父測試、describe、todo 不算；讀不到（例如不是 node:test）就是 []。
// 兩種格式都讀：spec（Node 24 非 TTY 的預設）讀結尾的 failing tests 那一段，TAP（Node 22 的預設）讀 not ok。
// 已知限制：名稱裡有換行的測試，spec 會漏掉，TAP 列出的名稱是字面的 \n。
export function failingTests(output, cwd = process.cwd()) {
  // 檔名一律用 /：Windows 的 node --test 與 relative() 給的是 \，突變紀錄才不會因平臺而不同
  const file = location => { const path = location.replace(/:\d+:\d+$/, ''); return (isAbsolute(path) ? relative(cwd, path) : path).replace(/\\/g, '/'); };
  const lines = output.split(/\r?\n/);
  const failed = [];
  const summary = lines.indexOf('✖ failing tests:');
  if (summary !== -1) {
    // 每個失敗的測試是「test at <檔>:<行>:<欄>」接「✖ <名稱> (<ms>ms)」，被取消的沒有耗時；todo 是 ⚠ 開頭
    for (let i = summary + 1; i < lines.length - 1; i++) {
      const at = lines[i].match(/^test at (.+)$/);
      const name = lines[i + 1].match(/^✖ (.*?)(?: \([\d.]+ms\))?$/);
      if (at && name) failed.push({ name: name[1], file: file(at[1]) });
    }
    return failed;
  }
  // TAP：每個 not ok 後面的 YAML 區塊有 location 與 failureType；父測試的 failureType 是 subtestsFailed
  let lastNotOk = null;
  for (const line of lines) {
    const notOk = line.match(/^\s*not ok \d+ - (.*)$/);
    if (notOk) {
      lastNotOk = / # TODO( .*)?$/.test(notOk[1]) ? null : { name: notOk[1].replace(/\\([\\#])/g, '$1'), file: null };
      if (lastNotOk) failed.push(lastNotOk);
    }
    const location = line.match(/^\s*location: '(.+)'$/);
    if (lastNotOk && location) lastNotOk.file = file(location[1]);
    if (lastNotOk && /^\s*failureType: 'subtestsFailed'$/.test(line)) failed.splice(failed.indexOf(lastNotOk), 1);
  }
  return failed;
}

// 清單每一筆的預測：expect 只能是 caught（測試會抓到）或 survives（會存活）。回傳問題的說明（第幾筆、哪個欄位），沒有問題是 []
const EXPECTS = ['caught', 'survives'];
export function expectProblems(mutations) {
  return mutations.flatMap((m, i) => EXPECTS.includes(m.expect) ? [] :
    [`第 ${i + 1} 筆（${m.note || m.from}）：${'expect' in m ? `expect 是 ${JSON.stringify(m.expect)}` : '缺少 expect'}，要寫 "caught" 或 "survives"`]);
}

// 這一筆的結果符不符合預測；逾時不管預測是什麼都算不符（測試沒有跑完，看不出會不會抓到）
export const asExpected = r => !r.timedOut && r.caught === (r.expect === 'caught');
// 結束碼：每一筆都符合預測是 0（預測存活而存活也算），有一筆不符或逾時是 1；清單或參數有誤的 2 在讀清單時就結束
export const exitCode = results => results.every(asExpected) ? 0 : 1;

// 紅的測試：「名稱［檔名］」，多個以「、」分隔；文字輸出與 markdownTable 共用
const redTests = failed => failed.map(t => `${t.name}［${t.file}］`).join('、');

// 每一筆的結果：逾時、抓到、存活三種；預測只有抓到、存活兩種。文字輸出與 markdownTable 共用
const outcome = r => r.timedOut ? '逾時' : r.caught ? '抓到' : '存活';
const prediction = r => r.expect === 'caught' ? '抓到' : '存活';

// 突變紀錄的 Markdown 表格（突變｜預測｜結果｜紅的測試）；儲存格裡的 | 跳脫、換行換成空白，表格才不會斷欄。逾時不列紅的測試，儲存格空白
export function markdownTable(results) {
  const cell = text => text.replace(/\r\n?|\n/g, ' ').replace(/\|/g, '\\|');
  const redCell = r => r.timedOut ? '' : !r.caught ? '—' : r.failed.length ? redTests(r.failed) : '（沒有 node:test 的名稱）';
  return ['| 突變 | 預測 | 結果 | 紅的測試 |', '|---|---|---|---|',
    ...results.map(r => `| ${cell(r.note || r.from)} | ${prediction(r)} | ${outcome(r)} | ${cell(redCell(r))} |`)].join('\n');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // 參數：<清單> [--test "<測試指令>"] [--timeout <秒>] [--json | --markdown]；參數或讀檔有誤一律結束碼 2，不和「不符預測」的 1 混在一起
  const fail = (message) => { console.error(message); process.exit(2); };
  const args = process.argv.slice(2);
  let listPath = null;
  let testCommand = 'node --test scripts/*.test.mjs';
  let timeoutArg = '600';   // 每次跑測試的時間上限（秒）；0 表示不限時
  const formats = new Set();   // 輸出格式：--json、--markdown 擇一，都沒給是文字輸出
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--test') testCommand = args[++i];
    else if (args[i] === '--timeout') timeoutArg = args[++i];
    else if (args[i] === '--json' || args[i] === '--markdown') formats.add(args[i]);
    else if (listPath === null) listPath = args[i];
  }
  const [format = 'text'] = formats;
  // --timeout 不合法（parseTimeout 回傳 null，規則見 child-process.mjs）就是參數有誤
  const timeoutSeconds = parseTimeout(timeoutArg);
  if (!listPath || !testCommand || timeoutSeconds === null || formats.size > 1) fail('用法：node scripts/mutate.mjs <mutations.json> [--test "<測試指令>"] [--timeout <秒>] [--json | --markdown]');
  let mutations;
  try { mutations = JSON.parse(readFileSync(listPath, 'utf8')); }
  catch (e) { fail(`無法讀取突變清單 ${listPath}：${e.message}`); }

  // 先檢查整份清單：每一筆都寫了預測、檔案都讀得到、原文都恰好出現一次，否則一個檔案都不改就中止
  const occurrences = (text, from) => text.split(from).length - 1;
  const problems = expectProblems(mutations);
  for (const m of mutations) {
    let text;
    try { text = readFileSync(m.file, 'utf8'); } catch (e) { problems.push(`${m.file}：無法讀取（${e.code || e.message}）`); continue; }
    const n = occurrences(text, m.from);
    if (n !== 1) problems.push(`${m.file}：原文${n === 0 ? '找不到' : `不只一處（${n} 處）`}：${m.from}`);
  }
  if (problems.length) fail(problems.join('\n'));

  // 測試以非同步子行程執行，這樣被中斷（SIGINT／SIGTERM）時訊號處理器才跑得到：結束測試、還原正在改的檔案再離開
  let current = null;   // 目前改壞的檔案 { file, original }
  let running = null;   // 目前的測試子行程（runWithTimeout 的回傳值），結束後設回 null
  // 回傳 { code, output, timedOut }：output 是 stdout（node --test 的報告寫在這裡），用來找出失敗的測試；等 close（輸出讀完）才算結束。
  // 測試指令以 shell 執行；超過 timeoutSeconds 就結束整組測試行程、記成逾時（做法見 child-process.mjs 的 runWithTimeout）
  const runTests = async () => {
    running = runWithTimeout({ command: testCommand, shell: true, timeoutSeconds });
    const { code, stdout, timedOut } = await running.result;
    running = null;
    return { code, output: stdout, timedOut };
  };
  const cancel = reason => {
    if (running) running.kill();
    if (current) writeFileSync(current.file, current.original);
    console.error(`\n收到 ${reason}：已還原 ${current ? current.file : '（沒有改動中的檔案）'}`);
    process.exit(130);
  };
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => cancel(signal));
  if (process.channel) process.on('message', message => { if (message?.type === 'cancel') cancel('IPC cancel'); });

  // 基準：測試在突變之前就必須通過，否則每一種突變都會被誤判成「抓到」；逾時也一樣，一個檔案都還沒改
  const baseline = await runTests();
  if (baseline.timedOut) {
    console.error(`測試在突變之前就逾時（超過 ${timeoutSeconds} 秒：${testCommand}），先讓測試能在時間內結束，或用 --timeout 調整`);
    process.exit(2);
  }
  if (baseline.code !== 0) {
    console.error(`測試在突變之前就失敗（${testCommand}），先讓測試通過再做突變`);
    process.exit(2);
  }

  const results = [];
  for (const m of mutations) {
    const original = readFileSync(m.file, 'utf8');
    current = { file: m.file, original };
    try {
      writeFileSync(m.file, original.replace(m.from, () => m.to));
      const { code, output, timedOut } = await runTests();
      const caught = !timedOut && code !== 0;
      const result = { ...m, caught, timedOut, failed: caught ? failingTests(output) : [] };
      results.push({ ...result, asExpected: asExpected(result) });
    } finally {
      writeFileSync(m.file, original);
      current = null;
    }
  }

  const timedOut = results.filter(r => r.timedOut).length;
  const survived = results.filter(r => !r.caught && !r.timedOut).length;
  const caught = results.length - survived - timedOut;
  const unexpected = results.filter(r => !r.asExpected);
  const summary = `突變 ${results.length} 種：抓到 ${caught}、存活 ${survived}、逾時 ${timedOut}、不符預測 ${unexpected.length}`;
  if (format === '--json') {
    console.log(JSON.stringify({ total: results.length, caught, survived, timedOut, unexpected: unexpected.length, results }, null, 2));
  } else if (format === '--markdown') {
    console.log(`${summary}\n\n${markdownTable(results)}`);
  } else {
    const red = r => r.failed.length ? `（紅：${redTests(r.failed)}）` : '';
    for (const r of results) console.log(`${outcome(r)}  ${r.file}  ${r.note || r.from}${red(r)}`);
    if (unexpected.length) {
      console.log(`\n不符預測（${unexpected.length} 筆）：`);
      for (const r of unexpected) console.log(`  ${outcome(r)}（預測${prediction(r)}）  ${r.file}  ${r.note || r.from}`);
    }
    console.log(`\n${summary}`);
  }
  process.exit(exitCode(results));
}
