// verify-publish.mjs — 組裝並核對靜態網站的最終發布檔案及技能包
import { releaseProof, verifyProof, verifyDownload } from './release-proof.mjs';
import { appendFileSync, lstatSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { inventory } from './inventory.mjs';
import { buildOutputs, inputFilesFrom } from './build-outputs.mjs';
import { stampLastUpdated } from './stamp-last-updated.mjs';
import { buildZip } from './zip-util.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const approved = new Set(readFileSync(join(root, 'scripts/public-files.txt'), 'utf8').trim().split(/\r?\n/));
for (const path of approved) {
  if (!/^(assets|data|docs|examples|skills)\//.test(path) ||
      path.split('/').some(part => !part || part.startsWith('.') || /[:\\]/.test(part)))
    throw Error('公開檔案清單路徑不合格');
}
const site = ['index.html', '404.html', 'robots.txt', 'sitemap.xml', '.nojekyll',
  ...[...approved].filter(p => /^(assets|data)\//.test(p))];
const names = ['chatgpt', 'claude', 'deepseek', 'gemini', 'glm', 'grok', 'shared', 'all-platforms']
  .map(p => 'skills-' + p + '.zip').concat('synthetic-example-data.zip');
const paths = [...site, ...[...names, 'manifest.json', 'SHA256SUMS.txt'].map(n => 'downloads/' + n)];
const hash = data => createHash('sha256').update(data).digest('hex');
const secret = /\b(?:sk-|gh[pousr]_|github_pat_|AKIA)[a-z0-9_-]{16,}|\bxai-[a-z0-9]{20,}|\bAIza[a-z0-9_-]{30,}|\b(?:[sr]k|sk_org)_live_[a-z0-9_]{16,}|\b(?:xox[abepr]|xapp)-[a-z0-9-]{10,}|(?<![a-z0-9])[0-9a-f]{32}\.[a-z0-9]{16,}|-----BEGIN [A-Z0-9 ]{0,32}PRIVATE KEY-----|(?:password|(?:api|access|secret|private)[_-]?key|access[_-]?token|client[_-]?secret)["']?\s*[:=]\s*["']?[a-z0-9_+/.-]{16,}|\bbearer\s+[a-z0-9_+./=-]{20,}/i;

// 金鑰樣式的判定；scanText 與 verify.mjs 的靜態檢查共用這一份
export const hasSecret = text => secret.test(text.normalize('NFKC').replace(/[\u200b-\u200f\ufeff]/g, ''));

export function scanText(bytes, path) {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  if (text.includes('\0') || hasSecret(text))
    throw Error('疑似機敏內容或非文字檔，停止發布：' + path);
}

// 僅接受本專案固定格式的無壓縮 ZIP。逐筆檢查後重建，連中央目錄、CRC、尾端都須完全一致。
export function inspectArchive(bytes) {
  if (bytes.length > 64 * 1024 * 1024) throw Error('ZIP 過大');
  const entries = [], seen = new Set();
  let pos = 0;
  while (pos + 30 <= bytes.length && bytes.readUInt32LE(pos) === 0x04034b50) {
    const size = bytes.readUInt32LE(pos + 18), start = pos + 30;
    const end = start + bytes.readUInt16LE(pos + 26);
    const name = bytes.toString('utf8', start, end);
    if (entries.length >= 512 || size > 8 * 1024 * 1024) throw Error('ZIP 項目超限');
    if (!approved.has(name) || (name !== 'docs/guides/data-protection.md' && !/^(skills|examples)\//.test(name)) || seen.has(name) || end + size > bytes.length)
      throw Error('ZIP 項目不在允許清單、重複或不完整');
    seen.add(name);
    const data = bytes.subarray(end, end + size);
    scanText(data, name);
    entries.push({ name, data });
    pos = end + size;
  }
  if (!entries.length || !buildZip(entries).equals(bytes)) throw Error('ZIP 格式或內容不符');
}

function checkTree(dir, prefix, allowed) {
  if (!lstatSync(dir).isDirectory()) throw Error('不接受連結或無效目錄：' + prefix);
  for (const name of readdirSync(dir)) {
    const path = prefix + name, full = join(dir, name), stat = lstatSync(full);
    if (stat.isDirectory() && allowed.some(p => p.startsWith(path + '/'))) checkTree(full, path + '/', allowed);
    else if (!stat.isFile() || stat.nlink !== 1 || !allowed.includes(path)) throw Error('不允許的發布檔案或連結：' + path);
  }
}

export function renderSite(iso, base, signed, read) {
  if (!/^\/(?:[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\/)*$/.test(base)) throw Error('網站根路徑不合格');
  const result = new Map();
  for (const path of paths) {
    let data = read(path);
    if (path === 'index.html') data = Buffer.from(stampLastUpdated(data.toString(), iso));
    if (path === '404.html') data = Buffer.from(data.toString().replaceAll('src="assets/', 'src="' + base + 'assets/')
      .replace('href="index.html"', 'href="' + base + 'index.html"'));
    if (signed && path === 'index.html') data = Buffer.from(data.toString()
      .replace('</head>', '<meta name="release-proof" content="ed25519">\n</head>'));
    result.set(path, data);
  }
  return result;
}

export function expectedFiles(iso, base, signed = false) {
  for (const dir of ['assets', 'data', 'downloads']) checkTree(join(root, dir), dir + '/', paths);
  // 拒絕從其他位置連結進來的文件或技能，即使檔名正好符合清單。
  for (const path of [...approved, 'README.md', 'verify-report.md', 'link-check.md']) {
    let full = root;
    for (const part of path.split('/')) {
      full = join(full, part);
      if (lstatSync(full).isSymbolicLink()) throw Error('發布來源不可使用連結：' + path);
    }
  }
  const sources = inputFilesFrom(root);
  for (const { path } of sources) {
    if (/^(docs|examples|skills)\//.test(path) && !approved.has(path)) throw Error('未核准的文件或技能：' + path);
  }
  const built = new Map(buildOutputs(sources).map(f => [f.path, Buffer.from(f.content)]));
  return renderSite(iso, base, signed, path => {
    const file = join(root, path);
    if (!lstatSync(file).isFile()) throw Error('不接受連結：' + path);
    const data = readFileSync(file);
    if (built.has(path) && !built.get(path).equals(data)) throw Error('須重建：' + path);
    return data;
  });
}

export function verifyPublish(dir, expected) {
  const signed = expected.has('downloads/provenance.json');
  checkTree(dir, '', signed ? [...paths, 'downloads/provenance.json', 'downloads/sbom.cdx.json'] : paths);
  if (signed) {
    if (!readFileSync(join(dir, 'downloads/sbom.cdx.json')).equals(expected.get('downloads/sbom.cdx.json')))
      throw Error('軟體物料清單不符');
    const proof = readFileSync(join(dir, 'downloads/provenance.json'));
    if (!proof.equals(expected.get('downloads/provenance.json'))) throw Error('來源證明不符');
  }
  for (const path of paths) {
    const bytes = readFileSync(join(dir, path));
    if (path.endsWith('.zip')) inspectArchive(bytes);
    else if (!path.endsWith('.woff2')) scanText(bytes, path);
    if (!bytes.equals(expected.get(path))) throw Error('發布內容不符：' + path);
  }
  const { version, packages } = JSON.parse(readFileSync(join(dir, 'downloads/manifest.json')));
  if (packages.length !== names.length || hash(JSON.stringify(packages)) !== version) throw Error('版本或檔案數不符');
  const sums = packages.map(p => {
    if (!names.includes(p.name)) throw Error('未知下載檔');
    const zip = readFileSync(join(dir, 'downloads', p.name));
    if (zip.length !== p.bytes || hash(zip) !== p.sha256) throw Error('大小或摘要錯誤：' + p.name);
    return p.sha256 + '  ' + p.name + '\n';
  });
  if (new Set(packages.map(p => p.name)).size !== names.length ||
      readFileSync(join(dir, 'downloads/SHA256SUMS.txt'), 'utf8') !== sums.join('')) throw Error('摘要清單不符');
}

export function softwareBill(commit) {
  return inventory(root, commit, [...approved].filter(p => p.endsWith('/requirements.txt')).sort());
}

export function assemble(dir, iso, base = '/', release = null) {
  const expected = expectedFiles(iso, base, Boolean(release));
  let fingerprint;
  if (release) {
    const manifest = expected.get('downloads/manifest.json');
    const sbom = softwareBill(release.GITHUB_SHA);
    expected.set('downloads/sbom.cdx.json', sbom);
    const signed = releaseProof(manifest, release, sbom);
    fingerprint = signed.fingerprint;
    verifyProof(signed.proof, fingerprint, manifest);
    expected.set('downloads/provenance.json', Buffer.from(signed.proof));
  }
  writeSite(dir, expected);
  if (release) {
    for (const name of names) verifyDownload(join(dir, 'downloads', name), fingerprint);
    const summary = '發布提交 ' + release.GITHUB_SHA + '，Ed25519 公鑰指紋（SHA-256） ' + fingerprint;
    console.log(summary);
    if (release.GITHUB_OUTPUT) appendFileSync(release.GITHUB_OUTPUT, 'fingerprint=' + fingerprint + '\n');
    if (release.GITHUB_STEP_SUMMARY) appendFileSync(release.GITHUB_STEP_SUMMARY, summary + '\n');
  }
  return expected;
}

export function writeSite(dir, expected) {
  mkdirSync(dir);
  for (const [path, data] of expected) {
    const file = join(dir, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, data, { flag: 'wx' });
  }
  verifyPublish(dir, expected);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [, , dir, iso, base] = process.argv;
  if (!dir || !iso) throw Error('請指定全新發布目錄及提交時間');
  const expected = assemble(resolve(dir), iso, base, process.argv[5] === '--sign' ? process.env : null);
  console.log('發布檢查通過，已核對 ' + expected.size + ' 個檔案及 ' + names.length + ' 個 ZIP');
}
