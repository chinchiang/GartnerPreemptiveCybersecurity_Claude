// 只接受管理者提供的政策。與 skills/shared/data_protection.py 共用保護案例。
const secret = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----|(?:sk-|gh[pousr]_|github_pat_|AKIA)[a-z0-9_-]{12,}|\bbearer\s+\S{6,}|(?:password|passwd|passphrase|api[_-]?key|token|secret|密碼|金鑰|權杖)["']?\s*[:=：]\s*\S+/iu;
const secretKey = /^(?:password|passwd|passphrase|api[_-]?key|(?:access|refresh|auth)?[_-]?token|secret|client[_-]?secret|private[_-]?key|authorization|密碼|金鑰|權杖)$/iu;

export function inspectData(value, depth = 0) {
  if (depth > 24) throw new Error('輸入巢狀過深');
  if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      if (secretKey.test(key.trim()) || secret.test(key)) throw new Error('不安全的欄位');
      inspectData(item, depth + 1);
    }
  } else if (typeof value === 'string' && secret.test(value)) throw new Error('疑似機敏內容');
}

export function digest(value) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  return crypto.subtle.digest('SHA-256', bytes).then(hash =>
    Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join(''));
}

export function approved(policy, provider) {
  return policy?.mode === 'enterprise' && policy.external_processing_allowed === true &&
    policy.anonymization_required === true && policy.include_unlisted_assets === false &&
    policy.require_transfer_confirmation === true && Array.isArray(policy.approved_providers) &&
    policy.approved_providers.includes(provider);
}

export function project(bundle, table) {
  const auth = bundle.scope.authorized_scope;
  const ids = new Map(bundle.assets.map((a, i) => [a.asset_id, 'A' + (i + 1)]));
  const findings = new Map(), vulns = new Map();
  const safe = {
    scope: { organization: 'ORG', analysis_date: bundle.scope.analysis_date, reporting: { audience: ['Reviewer'] },
      authorized_scope: { in_scope_assets: [...ids.values()], active_testing_authorized: auth.active_testing_authorized,
        external_scanning_authorized: auth.external_scanning_authorized, excluded: (auth.excluded ?? []).map((_, i) => 'R' + (i + 1)) } },
    assets: bundle.assets.map(a => ({ asset_id: ids.get(a.asset_id), name: 'Host-' + ids.get(a.asset_id),
      internet_exposed: a.internet_exposed === true }))
  };
  if (bundle.vulnerabilities) safe.vulnerabilities = bundle.vulnerabilities.map(v => {
    const { finding_id: f, vuln_id: vId, asset_id: a } = v;
    if (![f, vId].every(k => typeof k === 'string' && k.trim()) || findings.has(f) || !ids.has(a)) throw new Error('發現關聯不明確');
    findings.set(f, 'F' + (findings.size + 1));
    if (!vulns.has(vId)) vulns.set(vId, 'V' + (vulns.size + 1));
    return { finding_id: findings.get(f), asset_id: ids.get(a), vuln_id: vulns.get(vId) };
  });
  if (bundle.exposures) safe.unlisted_count = bundle.exposures.exposures.filter(e => e.asset_id == null).length;
  if (bundle.topology) safe.topology = {
    crown_jewels: bundle.topology.crown_jewels.filter(k => ids.has(k)).map(k => ids.get(k)),
    edges: bundle.topology.edges.filter(e => (e.from === 'internet' || ids.has(e.from)) && ids.has(e.to))
      .map(e => ({ from: e.from === 'internet' ? 'internet' : ids.get(e.from), to: ids.get(e.to) }))
  };
  const scores = table && { risk_appetite: 'balanced', thresholds: table.thresholds,
    findings: table.findings.map(f => ({ likelihood: f.likelihood, impact: f.impact, priority: f.priority, score: f.score,
      finding_id: findings.get(f.finding_id), asset_id: ids.get(f.asset_id), vuln_id: vulns.get(f.vuln_id),
      factors: ['本機預先計分，原始依據未外傳'] })) };
  return [safe, scores];
}
