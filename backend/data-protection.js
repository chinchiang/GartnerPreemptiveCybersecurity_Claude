// 只接受管理者提供的政策。與 skills/shared/data_protection.py 共用保護案例。
const secret = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----|(?:sk-|gh[pousr]_|github_pat_|AKIA)[a-z0-9_-]{12,}|\bbearer\s+\S{6,}|(?:password|passwd|passphrase|api[_-]?key|token|secret|密碼|金鑰|權杖)["']?\s*[:=：]\s*\S+/iu;
const secretKey = /^(?:password|passwd|passphrase|api[_-]?key|(?:access|refresh|auth)?[_-]?token|secret|client[_-]?secret|private[_-]?key|authorization|密碼|金鑰|權杖)$/iu;

const rules = {
  credential: /-----BEGIN [A-Z0-9 ]{0,48}CERTIFICATE-----|(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis[s]?|amqp[s]?|mssql|jdbc|sqlserver):(?:\/\/|[a-z]+:)|(?:session[_-]?id|jsessionid|phpsessid|cookie|pwd|authorization)["']?\s*[:=]\s*\S|eyJ[\w-]{6,}\.[\w-]+\.[\w-]+/i,
  email: /[a-z0-9._%+-]{1,64}@[a-z0-9.-]{1,253}\.[a-z]{2,63}/i,
  phone: /(?<![0-9])(?:0|\+?886[- .]?)(?:9[0-9]{2}[- .]?[0-9]{3}[- .]?[0-9]{3}|[2-8]\)?[- .]?[0-9]{3,4}[- .]?[0-9]{4})(?![0-9])/i,
  host: /[a-z0-9_-]{1,63}\.(?:internal|intranet|corp|lan|local|home|private|localhost)(?![a-z0-9_-])/i,
  cloud: /arn:aws[a-z-]*:|\/subscriptions\/[a-z0-9-]+\/|projects\/[^\/\s]+\/(?:zones|locations|regions|global|datasets)\/|i-[a-f0-9]{17}(?![a-f0-9])/i,
  partner: /(?:customer|vendor|client|supplier|客戶|廠商|供應商)[_ -]?(?:id|編號|代碼)|(?:cust|vendor|vnd)[-_][a-z0-9]{3,}/i,
  tw_id: { test: text => Array.from(text.matchAll(/(?<![a-z0-9])([a-z])([1289][0-9]{8})(?![0-9])/gi)).some(([, letter, digits]) => {
    const n = 'ABCDEFGHJKLMNPQRSTUVXYWZIO'.indexOf(letter.toUpperCase()) + 10;
    return [...digits].reduce((sum, d, i) => sum + Number(d) * (8 - i || 1), Math.floor(n / 10) + n % 10 * 9) % 10 === 0;
  }) },
  ip: { test: text => (text.match(/(?<![\d.])\d{1,3}(?:\.\d{1,3}){3}(?!\d)/g) ?? [])
    .some(s => s.split('.').every(n => +n < 256)) || (text.match(/[a-f0-9:.]+/gi) ?? []).some(s => {
    s = s.replace(/\.$/, '');
    if (s.length > 45) return false;
    if (s.startsWith(':') && !s.startsWith('::')) s = s.slice(1);
    if (s.indexOf(':') === s.lastIndexOf(':')) return false;
    try { return !!new URL('http://[' + s + ']/'); } catch { return false; }
  }) }
};
const categories = Object.keys(rules);
const validCategories = list => Array.isArray(list) && list.every(k => categories.includes(k));

function check(text, blocked, key = false) {
  const normalized = s => s.normalize('NFKC').replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, '');
  const scan = s => {
    if (secret.test(s) || rules.credential.test(s) ||
        (key && (secretKey.test(s.trim()) || /^(?:session[_-]?id|cookie|certificate|pwd)$/i.test(s.trim()))) ||
        blocked.some(k => rules[k].test(s))) throw Error('疑似機敏內容');
  };
  const plain = normalized(text);
  scan(plain);
  const decoded = normalized(plain.replace(/(?:%[a-f0-9]{2})+|\\u[a-f0-9]{4}|&#(?:x[a-f0-9]{1,6}|[0-9]{1,7});/gi, v => {
    if (v.startsWith('%')) { try { return decodeURIComponent(v); } catch { return v; } }
    return String.fromCodePoint(v.startsWith('\\') ? parseInt(v.slice(2), 16) :
      v[2].toLowerCase() === 'x' ? parseInt(v.slice(3), 16) : parseInt(v.slice(2), 10));
  }));
  if (decoded !== plain) scan(decoded);
  for (const [token] of decoded.matchAll(/[a-z0-9+/_-]{8,}={0,2}/gi)) {
    let raw;
    try { raw = atob(token.replace(/-/g, '+').replace(/_/g, '/')); } catch { continue; }
    scan(normalized(new TextDecoder().decode(Uint8Array.from(raw, c => c.charCodeAt(0)))));
  }
}

export function inspectData(value, blocked = [], depth = 0) {
  if (blocked === 'all') blocked = categories;
  if (!validCategories(blocked)) throw Error('分類設定不合格');
  if (depth > 24) throw new Error('輸入巢狀過深');
  if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      check(key, blocked, true);
      inspectData(item, blocked, depth + 1);
    }
  } else if (typeof value === 'string') check(value, blocked);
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
    policy.approved_providers.includes(provider) &&
    (policy.blocked_categories === undefined || validCategories(policy.blocked_categories));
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
