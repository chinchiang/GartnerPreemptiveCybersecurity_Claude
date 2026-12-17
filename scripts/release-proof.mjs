// release-proof.mjs — 簽署下載清單與建置來源，依獨立取得的公鑰指紋離線驗證
import { createHash, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const hash = data => createHash('sha256').update(data).digest('hex');

export function releaseProof(manifest, env) {
  const { GITHUB_REPOSITORY: repository, GITHUB_SHA: commit, GITHUB_RUN_ID: run,
    GITHUB_RUN_ATTEMPT: attempt, GITHUB_WORKFLOW_REF: workflow } = env;
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository) || !/^[a-f0-9]{40}$/.test(commit) ||
      !/^\d+$/.test(run) || !/^\d+$/.test(attempt) ||
      workflow !== repository + '/.github/workflows/pages.yml@refs/heads/main')
    throw Error('發布來源必須是 main 的 Pages 工作流程');
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const der = publicKey.export({ type: 'spki', format: 'der' });
  const payload = JSON.stringify({ repository, commit, run, attempt, workflow, manifestSHA256: hash(manifest) });
  const signature = sign(null, Buffer.from(payload), privateKey).toString('base64');
  const proof = JSON.stringify({ payload, signature, publicKey: der.toString('base64') }) + '\n';
  return { proof, fingerprint: hash(der) };
}

export function verifyProof(proof, fingerprint, manifest) {
  const { publicKey, signature, payload } = JSON.parse(proof);
  const der = Buffer.from(publicKey, 'base64');
  if (hash(der) !== fingerprint) throw Error('公鑰指紋不符');
  const key = createPublicKey({ key: der, format: 'der', type: 'spki' });
  if (key.asymmetricKeyType !== 'ed25519' || !verify(null, Buffer.from(payload), key, Buffer.from(signature, 'base64')))
    throw Error('簽章不符');
  const source = JSON.parse(payload);
  if (source.manifestSHA256 !== hash(manifest)) throw Error('下載清單不符');
  return source;
}

export function verifyDownload(file, fingerprint) {
  const read = name => readFileSync(join(dirname(file), name));
  const manifest = read('manifest.json');
  const source = verifyProof(read('provenance.json'), fingerprint, manifest);
  const target = JSON.parse(manifest).packages.find(p => p.name === basename(file));
  if (!target || target.sha256 !== hash(readFileSync(file))) throw Error('下載檔不符');
  return source;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [, , file, fingerprint] = process.argv;
  if (!file || !fingerprint) throw Error('請指定 ZIP 路徑及從發布工作摘要取得的 SHA-256 公鑰指紋');
  console.log(verifyDownload(file, fingerprint));
}
