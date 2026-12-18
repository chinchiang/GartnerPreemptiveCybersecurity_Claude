// release-proof.mjs — 簽署下載清單與建置來源，依獨立取得的公鑰指紋離線驗證
import { createHash, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const hash = data => createHash('sha256').update(data).digest('hex');

const digest = /^sha256:[a-f0-9]{64}$/;
const positive = value => typeof value === 'string' && /^[1-9]\d*$/.test(value);

export function validateRecord(record, repo, commit) {
  if (!/^[\w-]+\/[\w.-]+$/.test(repo) || !/^[a-f0-9]{40}$/.test(commit) ||
      record.repository !== repo || record.commit !== commit || !positive(record.run) ||
      !positive(record.buildAttempt) || !positive(record.verificationAttempt) ||
      Number(record.buildAttempt) > Number(record.verificationAttempt) ||
      !digest.test(record.digest) || !digest.test(record.sbomDigest) || record.digest === record.sbomDigest ||
      !/^[a-f0-9]{64}$/.test(record.fingerprint) || record.stableProof !== true ||
      JSON.stringify(record.attestations) !== '["provenance.json","sbom.cdx.json"]' ||
      !Number.isSafeInteger(record.files) || record.files < 1 || record.archives !== 9 ||
      !Number.isInteger(record.pass) || record.pass < 1 || record.pass > 5)
    throw Error('發布驗證紀錄不完整或版本不符');
  return record;
}

function validateSource({ repository, commit, run, attempt, workflow }) {
  if (![repository, commit, run, attempt, workflow].every(x => typeof x === 'string') ||
      !/^[\w.-]+\/[\w.-]+$/.test(repository) || !/^[a-f0-9]{40}$/.test(commit) ||
      !/^[1-9]\d*$/.test(run) || !/^[1-9]\d*$/.test(attempt) ||
      workflow !== repository + '/.github/workflows/pages.yml@refs/heads/main')
    throw Error('發布來源必須是 main 的 Pages 工作流程');
}

export function releaseProof(manifest, env, sbom) {
  const { GITHUB_REPOSITORY: repository, GITHUB_SHA: commit, GITHUB_RUN_ID: run,
    GITHUB_RUN_ATTEMPT: attempt, GITHUB_WORKFLOW_REF: workflow } = env;
  validateSource({ repository, commit, run, attempt, workflow });
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const der = publicKey.export({ type: 'spki', format: 'der' });
  const payload = JSON.stringify({ repository, commit, run, attempt, workflow, manifestSHA256: hash(manifest),
    sbomSHA256: sbom && hash(sbom) });
  const signature = sign(null, Buffer.from(payload), privateKey).toString('base64');
  const proof = JSON.stringify({ payload, signature, publicKey: der.toString('base64') }) + '\n';
  return { proof, fingerprint: hash(der) };
}

export function verifyProof(proof, fingerprint, manifest) {
  const { publicKey, signature, payload } = JSON.parse(proof);
  const der = Buffer.from(publicKey, 'base64');
  if (typeof payload !== 'string' || der.toString('base64') !== publicKey ||
      Buffer.from(signature, 'base64').toString('base64') !== signature) throw Error('簽章編碼不符');
  if (hash(der) !== fingerprint) throw Error('公鑰指紋不符');
  const key = createPublicKey({ key: der, format: 'der', type: 'spki' });
  if (key.asymmetricKeyType !== 'ed25519' || !verify(null, Buffer.from(payload), key, Buffer.from(signature, 'base64')))
    throw Error('簽章不符');
  const source = JSON.parse(payload);
  validateSource(source);
  if (source.manifestSHA256 !== hash(manifest)) throw Error('下載清單不符');
  return source;
}

export function verifyDownload(file, fingerprint, expected = {}) {
  const read = name => readFileSync(join(dirname(file), name));
  const manifest = read('manifest.json');
  const source = verifyProof(read('provenance.json'), fingerprint, manifest);
  for (const [name, value] of Object.entries(expected))
    if (source[name] !== value) throw Error('指定發布來源不符');
  if (!source.sbomSHA256 || source.sbomSHA256 !== hash(read('sbom.cdx.json'))) throw Error('軟體物料清單不符');
  const { packages, version } = JSON.parse(manifest);
  if (hash(JSON.stringify(packages)) !== version || new Set(packages.map(p => p.name)).size !== packages.length)
    throw Error('下載清單版本不符');
  const target = packages.find(p => p.name === basename(file));
  const bytes = readFileSync(file);
  if (!target || target.bytes !== bytes.length || target.sha256 !== hash(bytes)) throw Error('下載檔不符');
  return source;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [, , file, fingerprint, repository, commit, run, attempt] = process.argv;
  if (!file || !fingerprint) throw Error('請指定 ZIP 路徑及從發布工作摘要取得的 SHA-256 公鑰指紋');
  if (process.argv.length !== 4 && process.argv.length !== 8) throw Error('來源須完整提供儲存庫、提交、執行編號、嘗試次數');
  console.log(verifyDownload(file, fingerprint, repository ? { repository, commit, run, attempt } : {}));
}
