// verify-live.mjs — 僅由部署後的唯讀工作執行。預期值來自同一版原始碼及建置工作，站上資料不決定下載路徑。
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { expectedFiles, softwareBill } from './verify-publish.mjs';
import { verifyProof } from './release-proof.mjs';

async function download(url, limit, request) {
  const res = await request(url, { redirect: 'error', signal: AbortSignal.timeout(15000), cache: 'no-store' });
  if (res.status !== 200 || !res.body) {
    await res.body?.cancel();
    throw Error('HTTP ' + res.status);
  }
  const chunks = [];
  let size = 0;
  for await (const part of res.body) {
    size += part.length;
    if (size > limit) throw Error('檔案超過預期大小');
    chunks.push(part);
  }
  return Buffer.concat(chunks);
}

export function verifyAttestations(env, proof, bill, execute = execFileSync) {
  const repo = env.GITHUB_REPOSITORY;
  const dir = join(env.RUNNER_TEMP, 'release-evidence');
  mkdirSync(dir, { recursive:true });
  for (const [name, bytes] of [['provenance.json', proof], ['sbom.cdx.json', bill]]) {
    const path = join(dir, name);
    writeFileSync(path, bytes);
    execute('gh', ['attestation', 'verify', path, '--repo', repo,
      '--signer-workflow', repo + '/.github/workflows/pages.yml',
      '--source-ref', 'refs/heads/main', '--source-digest', env.GITHUB_SHA,
      '--predicate-type', 'https://slsa.dev/provenance/v1'], { timeout:30000, stdio:'inherit' });
  }
}

export async function verifyLive(env, files, request = fetch, attest = verifyAttestations) {
  const { GITHUB_REPOSITORY: repo, GITHUB_SHA: commit, GITHUB_RUN_ID: run,
    BUILD_ATTEMPT: attempt, PROOF_DIGEST: digest, BUILD_FINGERPRINT: fingerprint, PAGE_URL: base } = env;
  const [owner, name] = repo.split('/');
  if (!/^[\w-]+\/[\w.-]+$/.test(repo) || base !== 'https://' + owner.toLowerCase() + '.github.io/' + name + '/')
    throw Error('非預期的 Pages 網址');
  const read = async (path, limit) => {
    try { return await download(new URL(path, base), limit, request); }
    catch (e) { throw Error(path + ' 讀取失敗，' + e.message); }
  };
  const proof = await read('downloads/provenance.json', 16384);
  if ('sha256:' + createHash('sha256').update(proof).digest('hex') !== digest) throw Error('來源證明摘要不符');
  const source = verifyProof(proof, fingerprint, files.get('downloads/manifest.json'));
  if (source.repository !== repo || source.commit !== commit || source.run !== run || source.attempt !== attempt)
    throw Error('發布來源不符');
  const bill = files.get('downloads/sbom.cdx.json');
  if (env.SBOM_DIGEST !== 'sha256:' + source.sbomSHA256 ||
      source.sbomSHA256 !== createHash('sha256').update(bill).digest('hex')) throw Error('軟體物料清單摘要不符');
  const homepage = files.get('index.html');
  if (!(await read('', homepage.length)).equals(homepage)) throw Error('正式站首頁不符');
  let checked = 1;
  for (const [path, expected] of files) {
    if (path === '.nojekyll') continue; // 建置控制檔
    const actual = await read(path, expected.length);
    if (!actual.equals(expected)) throw Error('正式站內容不符 ' + path);
    checked++;
  }
  // 避免回讀期間另一版剛好上線，誤將混合版本判定為成功。
  const endProof = await read('downloads/provenance.json', 16384);
  if (!endProof.equals(proof)) throw Error('驗證期間發布來源變更');
  attest(env, proof, bill);
  return checked;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const env = process.env;
  const files = expectedFiles(process.argv[2], '/' + env.GITHUB_REPOSITORY.split('/')[1] + '/', true);
  files.set('downloads/sbom.cdx.json', softwareBill(env.GITHUB_SHA));
  for (let n = 1; n <= 5; n++) {
    try {
      const count = await verifyLive(env, files);
      const result = '正式站 ' + env.GITHUB_SHA + ' 核對通過，共 ' + count + ' 個檔案，含簽章、物料清單與全部下載包';
      console.log(result);
      const record = JSON.stringify({
        commit: env.GITHUB_SHA, run: env.GITHUB_RUN_ID, buildAttempt: env.BUILD_ATTEMPT,
        verificationAttempt: env.GITHUB_RUN_ATTEMPT, pass: n, digest: env.PROOF_DIGEST, sbomDigest: env.SBOM_DIGEST,
        files: count, archives: [...files.keys()].filter(path => path.endsWith('.zip')).length,
        stableProof: true, repository: env.GITHUB_REPOSITORY, fingerprint: env.BUILD_FINGERPRINT,
        attestations: ['provenance.json', 'sbom.cdx.json']
      });
      writeFileSync(join(env.RUNNER_TEMP, 'release-evidence', 'verification.json'), record + '\n');
      console.log('::notice::verify-live ' + record);
      appendFileSync(env.GITHUB_STEP_SUMMARY, result + '\n');
      break;
    } catch (e) {
      console.error('第 ' + n + ' 次驗證失敗，' + e.message);
      if (n === 5) throw e;
      await delay(15000);
    }
  }
}
