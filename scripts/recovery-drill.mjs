// recovery-drill.mjs — 只讀取指定提交的公開檔案，在新目錄重建網站並核對封存證據
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, mkdirSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { renderSite, writeSite } from './verify-publish.mjs';
import { verifyProof, validateRecord } from './release-proof.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const git = (...args) => execFileSync('git', args, { cwd:root, maxBuffer:64 * 1024 * 1024 });
const hash = bytes => 'sha256:' + createHash('sha256').update(bytes).digest('hex');
const names = ['provenance.json', 'sbom.cdx.json', 'verification.json'];

export function checkEvidence(dir, record, manifest) {
  validateRecord(record, record.repository, record.commit);
  if (!lstatSync(dir).isDirectory() || readdirSync(dir).length !== names.length) throw Error('證據目錄不符');
  const bytes = names.map(name => {
    const path = join(dir, name);
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 8 * 1024 * 1024) throw Error('不接受連結或超大證據');
    return readFileSync(path);
  });
  const [proof, bill, notice] = bytes;
  if (!isDeepStrictEqual(JSON.parse(notice), record) ||
      hash(proof) !== record.digest || hash(bill) !== record.sbomDigest) throw Error('封存證據與獨立紀錄不符');
  const source = verifyProof(proof, record.fingerprint, manifest);
  if (source.repository !== record.repository || source.commit !== record.commit || source.run !== record.run ||
      source.attempt !== record.buildAttempt || 'sha256:' + source.sbomSHA256 !== record.sbomDigest ||
      JSON.parse(bill).metadata.component.version !== record.commit) throw Error('證據來源不符');
  return bytes;
}

export function historicalSite(record, signed = false) {
  validateRecord(record, record.repository, record.commit);
  const sha = record.commit;
  if (git('cat-file', '-t', sha).toString().trim() !== 'commit') throw Error('非提交物件');
  const iso = git('log', '-1', '--format=%cI', sha).toString().trim();
  const tree = new Map();
  for (const item of git('ls-tree', '-r', '-z', sha).toString().split('\0')) {
    const [meta, path] = item.split('\t');
    if (meta.startsWith('100644 blob ') || meta.startsWith('100755 blob ')) tree.set(path, meta.split(' ')[2]);
  }
  const read = path => {
    if (!tree.has(path)) throw Error('歷史提交缺少一般檔案 ' + path);
    return git('cat-file', 'blob', tree.get(path));
  };
  if (!read('scripts/public-files.txt').equals(readFileSync(join(root, 'scripts/public-files.txt'))))
    throw Error('歷史公開清單不同，須人工審查');
  const files = renderSite(iso, '/' + record.repository.split('/')[1] + '/', signed, read);
  if (files.size + 1 !== record.files || [...files.keys()].filter(k => k.endsWith('.zip')).length !== record.archives)
    throw Error('歷史檔案數不符');
  return files;
}

export function recover(record, target, evidence, prepare = historicalSite) {
  const files = prepare(record, Boolean(evidence));
  if (evidence) {
    const [proof, bill] = checkEvidence(evidence, record, files.get('downloads/manifest.json'));
    files.set('downloads/provenance.json', proof);
    files.set('downloads/sbom.cdx.json', bill);
  }
  writeSite(target, files);
  return { commit:record.commit, files:files.size, signed:Boolean(evidence),
    tree:hash(JSON.stringify([...files].map(([path, bytes]) => [path, hash(bytes)]))) };
}

export function archive(record, input, target, prepare = historicalSite) {
  const files = prepare(record);
  const bytes = checkEvidence(input, record, files.get('downloads/manifest.json'));
  const dir = join(target, record.commit + '-' + record.run + '-' + record.verificationAttempt);
  mkdirSync(dir);
  names.forEach((name, i) => writeFileSync(join(dir, name), bytes[i], { flag:'wx' }));
  checkEvidence(dir, record, files.get('downloads/manifest.json'));
  return dir;
}

export function selectRecord(history, commit) {
  const matches = history.filter(entry => entry.commit === commit);
  if (matches.length !== 1) throw Error('索引中找不到唯一的指定發布版本');
  return validateRecord(matches[0], matches[0].repository, commit);
}

export function compareReleases(before, after) {
  if (before.repository !== after.repository || before.commit === after.commit)
    throw Error('請選同一儲存庫的不同版本');
  const left = historicalSite(before);
  const right = historicalSite(after);
  return { from:before.commit, to:after.commit, sbomChanged:before.sbomDigest !== after.sbomDigest,
    changed:[...right.keys()].filter(path => !right.get(path).equals(left.get(path))) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [, , mode, commit, target, input] = process.argv;
  const history = JSON.parse(readFileSync(join(root, 'tests/release-history.json')));
  const record = selectRecord(history, commit);
  if (mode === 'compare') console.log(JSON.stringify(compareReleases(record, selectRecord(history, target))));
  else if (mode === 'recover') console.log(JSON.stringify(recover(record, target, input)));
  else if (mode === 'archive' && input) console.log(archive(record, input, target));
  else throw Error('請指定 recover 或 archive、完整提交碼、目標與證據目錄');
}
