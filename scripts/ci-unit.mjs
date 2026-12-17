// ci-unit.mjs — 記錄各作業系統的單元測試計數與略過原因
import { spawnSync } from 'node:child_process';
import { appendFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { nodeSummary, skippedTests } from './full-check.mjs';

export function evidence(text, status) {
  const counts = nodeSummary(text);
  const skipped = skippedTests(text);
  const ok = Boolean(status === 0 && counts && counts.tests > 0 && !counts.fail && !counts.cancelled &&
    counts.tests === counts.pass + counts.todo + counts.skipped && counts.skipped === skipped.length);
  return { counts, skipped, status, ok };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const files = readdirSync('scripts').filter(name => name.endsWith('.test.mjs')).map(n => 'scripts/' + n);
  const result = spawnSync(process.execPath, ['--test', '--test-reporter=tap', ...files],
    { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  process.stdout.write(result.stdout || '');
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.error) console.error(result.error);
  const report = evidence(result.stdout || '', result.status);
  const { GITHUB_SHA: commit, GITHUB_RUN_ID: run, GITHUB_RUN_ATTEMPT: attempt, GITHUB_STEP_SUMMARY } = process.env;
  const runtime = process.platform + ' ' + process.version;
  writeFileSync('unit-results.json', JSON.stringify({ commit, run, attempt, runtime, ...report }, null, 2));
  const stats = report.counts ? Object.entries(report.counts).map(([k, n]) => k + ' ' + n).join(' / ') : '缺少計數';
  const title = runtime + ' ' + stats;
  console.log((report.ok ? '::notice::' : '::error::') + title);
  for (const name of report.skipped) console.log('::notice::skip ' + JSON.stringify(name).replaceAll('%', '%25'));
  if (GITHUB_STEP_SUMMARY) appendFileSync(GITHUB_STEP_SUMMARY, '### ' + title + '\n\n' +
    report.skipped.map(line => '    ' + line).join('\n') + '\n');
  if (!report.ok) process.exitCode = 1;
}
