// inventory.mjs — 依鎖定檔、pip-compile 來源註記及工作流程產生 CycloneDX 1.6 清單
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { lockedSpecs } from './build-outputs.mjs';

const normalize = raw => raw.split('[')[0].toLowerCase().replace(/[-_.]+/g, '-');
const property = (name, value) => ({ name:'pea:' + name, value });

export function inventory(root, commit, paths) {
  const read = path => readFileSync(join(root, path), 'utf8');
  const components = [];
  const graph = new Map([['site', new Set()]]);
  function add(ref, kind, fields, props = []) {
    if (graph.has(ref)) throw Error('重複的套件識別碼 ' + ref);
    graph.set(ref, new Set());
    components.push({ 'bom-ref':ref, ...fields, properties:[property('usage', kind), ...props] });
  }
  function edge(parent, child) {
    if (!graph.has(parent) || !graph.has(child)) throw Error('相依關係缺少元件 ' + parent + ' ' + child);
    graph.get(parent).add(child);
  }
  if (paths.length !== 6) throw Error('必須包含六平臺');
  for (const path of paths) {
    const platform = path.split('/')[1];
    const lock = read(path);
    const prefix = '.github/model-acceptance/' + platform + '-requirements';
    if (lock !== read(prefix + '.txt')) throw Error('下載包與驗收鎖定檔不一致');
    add(platform, 'local', { type:'application', name:platform, version:commit });
    edge('site', platform);
    const digest = createHash('sha256').update(lock).digest('hex');
    for (const spec of lockedSpecs(lock, path)) {
      const [pin, ...hashes] = spec.split(/\s+/);
      const [raw, version] = pin.split('==');
      const name = normalize(raw);
      // 同一版本允許多種作業系統的發行檔，不能把它們誤標為單一檔案的摘要。
      const allowed = hashes.map(h => h.slice('--hash=sha256:'.length)).sort().join(',');
      add(platform + '/' + name, 'local', { type:'library', name, version,
        purl:'pkg:pypi/' + name + '@' + encodeURIComponent(version) },
      [property('platform', platform), property('lockSHA256', digest), property('allowedSHA256', allowed)]);
    }
    for (const line of read(prefix + '.in').split('\n')) {
      const req = line.split('#')[0].trim();
      if (req) edge(platform, platform + '/' + normalize(req.match(/^[\w.-]+/)[0]));
    }
    for (const block of lock.split(/\n(?=\S)/)) {
      if (!/^[\w.-]+(?:\[.*?\])?==/.test(block)) continue;
      const child = platform + '/' + normalize(block.split('==')[0]);
      for (const [, parent] of block.matchAll(/^ +# (?:via |  )([\w.-]+)(?:\[.*?\])? *$/gm)) {
        if (parent !== '-') edge(platform + '/' + normalize(parent), child);
      }
    }
  }
  const packages = JSON.parse(read('package-lock.json')).packages;
  for (const [path, pkg] of Object.entries(packages)) {
    if (!path) continue;
    const name = path.slice('node_modules/'.length);
    const digest = Buffer.from(pkg.integrity.slice(7), 'base64');
    if (!pkg.integrity.startsWith('sha512-') || digest.length !== 64) throw Error('npm 摘要不完整');
    add(path, 'test', { type:'library', name, version:pkg.version, scope:'excluded',
      hashes:[{ alg:'SHA-512', content:digest.toString('hex') }],
      ...(pkg.license ? { licenses:[{ expression:pkg.license }] } : {}) });
  }
  for (const [path, pkg] of Object.entries(packages)) {
    for (const name of Object.keys(path ? pkg.dependencies ?? {} : pkg.devDependencies))
      edge(path || 'site', 'node_modules/' + name);
  }
  const actions = new Map();
  for (const file of readdirSync(join(root, '.github/workflows')).sort()) {
    if (!/\.ya?ml$/.test(file)) continue;
    for (const [, use] of read('.github/workflows/' + file).matchAll(/^ *(?:- )?uses:\s*(\S+)/gm)) {
      if (use.startsWith('./')) continue;
      if (!/^[\w.-]+\/[\w./-]+@[a-f0-9]{40}$/.test(use)) throw Error('工作流程未固定提交 ' + file);
      if (!actions.has(use)) actions.set(use, new Set());
      actions.get(use).add(file);
    }
  }
  for (const [ref, files] of actions) {
    const [name, version] = ref.split('@');
    add(ref, 'automation', { type:'application', name, version, scope:'excluded' },
      [property('workflows', [...files].join(','))]);
    edge('site', ref);
  }
  const seen = new Set(['site']);
  for (const ref of seen) for (const child of graph.get(ref)) seen.add(child);
  if (seen.size !== graph.size) throw Error('缺少相依來源 ' + [...graph.keys()].filter(x => !seen.has(x)).join(','));
  const dependencies = [...graph].map(([ref, links]) => ({ ref, dependsOn:[...links].sort() }));
  return Buffer.from(JSON.stringify({ bomFormat:'CycloneDX', specVersion:'1.6', version:1,
    metadata:{ component:{ 'bom-ref':'site', type:'application', name:'PEA static site and skills', version:commit } },
    components, dependencies }, null, 2) + '\n');
}
