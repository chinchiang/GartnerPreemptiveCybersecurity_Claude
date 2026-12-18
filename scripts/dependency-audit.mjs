// dependency-audit.mjs — 核對六平臺 Python 鎖定檔、PyPI 發行雜湊及弱點通報
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { lockedSpecs } from './build-outputs.mjs';

export function dependencies() {
  const packages = new Map();
  for (const platform of ['chatgpt', 'claude', 'deepseek', 'gemini', 'glm', 'grok']) {
    const path = '.github/model-acceptance/' + platform + '-requirements.txt';
    const lock = readFileSync(new URL('../' + path, import.meta.url), 'utf8');
    if (lock !== readFileSync(new URL('../skills/' + platform + '/requirements.txt', import.meta.url), 'utf8'))
      throw Error(platform + ' 的鎖定檔尚未同步，請執行 npm run build');
    for (const spec of lockedSpecs(lock, path)) {
      const [pin, ...hashes] = spec.split(/\s+/);
      const [raw, version] = pin.split('==');
      const name = raw.split('[')[0].toLowerCase().replace(/[-_.]+/g, '-');
      const key = name + '==' + version;
      if (!packages.has(key)) packages.set(key, { name, version, hashes:new Set() });
      for (const hash of hashes) packages.get(key).hashes.add(hash.slice('--hash=sha256:'.length));
    }
  }
  return [...packages.values()];
}

export function inspectRelease({ name, version, hashes }, release) {
  const { info, urls, vulnerabilities } = release;
  if (info?.name?.toLowerCase().replace(/[-_.]+/g, '-') !== name || info.version !== version ||
      typeof info.yanked !== 'boolean' || !Array.isArray(urls) || !Array.isArray(vulnerabilities))
    throw Error('PyPI 版本資料不符或不完整');
  const issues = [];
  if (info.yanked) issues.push('版本已撤回');
  const valid = new Set(urls.filter(f => f.yanked === false).map(f => f.digests.sha256));
  if (!hashes.size || [...hashes].some(h => !valid.has(h))) issues.push('雜湊不符或發行檔已撤回');
  for (const item of vulnerabilities) {
    if (item.withdrawn != null) {
      if (typeof item.withdrawn !== 'string' || !Number.isFinite(Date.parse(item.withdrawn)))
        throw Error('PyPI 通報撤回資料不完整');
      continue;
    }
    issues.push(/^[A-Z0-9-]+$/.test(item.id) ? item.id : '未識別弱點通報');
  }
  return issues;
}

export function npmIssues(report) {
  if (report.error) return ['npm 服務異常'];
  const counts = report.metadata?.vulnerabilities;
  const levels = ['info', 'low', 'moderate', 'high', 'critical'];
  if (report.auditReportVersion !== 2 || !report.vulnerabilities ||
      typeof report.vulnerabilities !== 'object' || Array.isArray(report.vulnerabilities) ||
      !levels.every(k => Number.isSafeInteger(counts?.[k]) && counts[k] >= 0) ||
      levels.reduce((n,k) => n + counts[k], 0) !== counts.total ||
      Object.keys(report.vulnerabilities).length !== counts.total) return ['npm 資料不完整'];
  return counts.total ? ['npm 已知弱點套件 ' + counts.total] : [];
}

async function audit() {
  const packages = dependencies();
  let failed = 0;
  for (let i = 0; i < packages.length; i += 4) {
    await Promise.all(packages.slice(i, i + 4).map(async pkg => {
      const { name, version } = pkg;
      const url = 'https://pypi.org/pypi/' + name + '/' + encodeURIComponent(version) + '/json';
      let issues;
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          const res = await fetch(url, { redirect:'error', signal:AbortSignal.timeout(15000) });
          if (!res.ok) throw Error('PyPI 服務異常 HTTP ' + res.status);
          issues = inspectRelease(pkg, await res.json());
          break;
        } catch (error) {
          if (attempt === 3) issues = [error instanceof SyntaxError ? 'PyPI 資料無法解析' :
            error.message.startsWith('PyPI ') ? error.message : 'PyPI 服務異常或資料不完整'];
          else await new Promise(resolve => setTimeout(resolve, attempt * 1000));
        }
      }
      if (issues.length) {
        failed++;
        console.error(name + '==' + version, issues.join('、'));
      }
    }));
  }
  console.log(JSON.stringify({ versions:packages.length, hashes:packages.reduce((n,p) => n+p.hashes.size,0), failed }));
  if (failed) process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === 'npm') {
    let issues;
    try { issues = npmIssues(JSON.parse(readFileSync(process.argv[3], 'utf8'))); }
    catch { issues = ['npm 資料不完整或無法讀取']; }
    if (issues.length) throw Error(issues.join('、'));
    console.log('npm 未命中已知弱點');
  } else await audit();
}
