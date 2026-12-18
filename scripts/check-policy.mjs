// check-policy.mjs — 讀取 GitHub 有效分支規則，列出未由 GitHub Actions 強制執行的檢查
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const required = [
  'unit (ubuntu-latest, 22)', 'unit (ubuntu-latest, 24)', 'unit (windows-latest, 24)',
  'verify', 'browser', 'compatibility (firefox)', 'compatibility (webkit)', 'supply-chain / audit',
  ...['chatgpt', 'claude', 'deepseek', 'gemini', 'glm', 'grok'].map(p => 'real-sdk (' + p + ')')
];

export function policyGaps(rules) {
  const checks = rules.filter(r => r.type === 'required_status_checks')
    .flatMap(r => r.parameters.strict_required_status_checks_policy === true ? r.parameters.required_status_checks : []);
  const missing = required.filter(name => !checks.some(c => c.context === name && c.integration_id === 15368));
  if (!rules.some(r => r.type === 'pull_request')) missing.push('pull_request');
  return missing;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const gaps = policyGaps(JSON.parse(readFileSync(0, 'utf8')).flat());
  console.log(JSON.stringify({ expected:required.length, missing:gaps }));
  if (gaps.length) {
    console.error('::error::main 必要檢查未齊備，請管理員核對分支規則');
    process.exitCode = 1;
  }
}
