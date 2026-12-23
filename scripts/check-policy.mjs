// check-policy.mjs — 讀取 GitHub 有效分支規則，列出未強制執行的必要檢查與 PR 核准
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
  // 有效規則可能來自多個 ruleset，GitHub 套用最嚴格的那一條，所以任一條 pull_request 規則滿足即可。
  // 不檢查 require_code_owner_review，理由見部署指南第 3 節（#414）。
  const reviews = rules.filter(r => r.type === 'pull_request').map(r => r.parameters ?? {});
  if (!reviews.length) missing.push('pull_request');
  else {
    if (!reviews.some(p => p.required_approving_review_count >= 1)) missing.push('pull_request.required_approving_review_count');
    if (!reviews.some(p => p.require_last_push_approval === true)) missing.push('pull_request.require_last_push_approval');
    if (!reviews.some(p => p.dismiss_stale_reviews_on_push === true)) missing.push('pull_request.dismiss_stale_reviews_on_push');
  }
  return missing;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const gaps = policyGaps(JSON.parse(readFileSync(0, 'utf8')).flat());
  console.log(JSON.stringify({ expected:required.length, missing:gaps }));
  if (gaps.length) {
    console.error('::error::main 必要檢查或 PR 核准未齊備，請管理員核對分支規則');
    process.exitCode = 1;
  }
}
