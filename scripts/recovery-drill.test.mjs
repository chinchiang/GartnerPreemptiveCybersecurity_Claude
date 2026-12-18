// recovery-drill.test.mjs — 正式站複查、證據身分、跨版本隔離及復原失敗測試
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { archive, checkEvidence, compareReleases, recover, selectRecord } from './recovery-drill.mjs';
import { monitor, releaseRecord } from './release-history.mjs';
import { assemble, expectedFiles, verifyPublish } from './verify-publish.mjs';

const history = JSON.parse(readFileSync(new URL('../tests/release-history.json', import.meta.url)));
const record = history.at(-1);
const { repository, commit } = record;
const digest = bytes => 'sha256:' + createHash('sha256').update(bytes).digest('hex');

test('發布索引拒絕重複、錯版、不完整與同版本比較', () => {
  for (const row of history) assert.equal(selectRecord(history, row.commit), row);
  assert.throws(() => selectRecord([...history, record], commit), /唯一/);
  assert.throws(() => selectRecord(history, 'main'), /唯一/);
  assert.throws(() => compareReleases(record, record), /不同版本/);
  for (const patch of [{ stableProof:false }, { fingerprint:'' }, { attestations:[] },
    { buildAttempt:'99', verificationAttempt:'1' }, { sbomDigest:record.digest }, { archives:0 }])
    assert.throws(() => selectRecord([{ ...record, ...patch }], commit), /紀錄/);
});

test('定期查核只接受最新一次成功部署、雙簽證及同次證據回讀', () => {
  const run = { id:Number(record.run), run_attempt:Number(record.verificationAttempt), path:'.github/workflows/pages.yml',
    head_branch:'main', head_sha:commit, head_repository:{ full_name:repository }, event:'push', conclusion:'success' };
  const jobs = ['build', 'attest', 'deploy', 'verify-live'].map((name, id) => ({ id, name, head_sha:commit, conclusion:'success' }));
  const notes = ['verify-live ' + JSON.stringify(record),
    'Verified release evidence release-evidence-' + run.id + '-' + run.run_attempt + ' (3 files)']
    .map(message => ({ message, annotation_level:'notice' }));
  const lookup = (first = run, steps = jobs, messages = notes) => releaseRecord(repository, commit,
    path => path.includes('/workflows/') ? { workflow_runs:[first, run] } :
      path.includes('/jobs?') ? { jobs:steps } : messages);
  assert.deepEqual(lookup(), record);
  for (const patch of [{ head_branch:'other' }, { conclusion:'failure' }, { head_sha:history[0].commit },
    { event:'pull_request' }, { path:'other.yml' }])
    assert.throws(() => lookup({ ...run, ...patch }), /部署/);
  assert.throws(() => lookup(run, jobs.filter(j => j.name !== 'attest')), /部署工作/);
  assert.throws(() => lookup(run, jobs, notes.slice(0, 1)), /證據/);
  assert.throws(() => lookup(run, jobs, [...notes, notes[0]]), /證據/);
  assert.throws(() => lookup(run, jobs, [{ ...notes[0], message:'verify-live ' +
    JSON.stringify({ ...record, run:'7' }) }, notes[1]]), /身分/);
});

test('定期查核沿用發布端摘要與執行身分，拒絕不一致的數量或失敗的簽證', async () => {
  const env = { GITHUB_SHA:commit, GITHUB_REPOSITORY:repository, GITHUB_RUN_ID:'999' };
  const files = new Map(Array.from({ length:9 }, (_, i) => [i + '.zip', '']));
  const result = await monitor(env, record, files, async actual => {
    assert.equal(actual.GITHUB_RUN_ID, record.run);
    assert.equal(actual.PROOF_DIGEST, record.digest);
    assert.equal(actual.SBOM_DIGEST, record.sbomDigest);
    assert.equal(actual.BUILD_FINGERPRINT, record.fingerprint);
    return record.files;
  });
  assert.equal(result.deployment, record.run);
  await assert.rejects(monitor(env, record, files, async () => 0), /數量/);
  await assert.rejects(monitor(env, record, files, async () => { throw Error('簽證失敗'); }), /簽證失敗/);
});

test('合成簽章封存及復原可重現，拒絕覆蓋、錯版與竄改', t => {
  const root = mkdtempSync(join(tmpdir(), 'drill-'));
  t.after(() => rmSync(root, { recursive:true, force:true }));
  const dir = join(root, 'evidence');
  mkdirSync(dir);
  const iso = '2026-01-01T00:00:00Z';
  const env = { GITHUB_SHA:'a'.repeat(40), GITHUB_REPOSITORY:'org/test', GITHUB_RUN_ID:'55',
    GITHUB_WORKFLOW_REF:'org/test/.github/workflows/pages.yml@refs/heads/main', GITHUB_RUN_ATTEMPT:'1',
    GITHUB_OUTPUT:join(root, 'out') };
  const site = assemble(join(root, 'original'), iso, '/test/', env);
  const proof = site.get('downloads/provenance.json');
  const bill = site.get('downloads/sbom.cdx.json');
  const row = { ...record, repository:'org/test', commit:env.GITHUB_SHA, run:'55', buildAttempt:'1',
    verificationAttempt:'1', digest:digest(proof), sbomDigest:digest(bill),
    fingerprint:readFileSync(env.GITHUB_OUTPUT, 'utf8').trim().split('=')[1] };
  writeFileSync(join(dir, 'provenance.json'), proof);
  writeFileSync(join(dir, 'sbom.cdx.json'), bill);
  writeFileSync(join(dir, 'verification.json'), JSON.stringify(row));
  const prepare = (_, signed) => expectedFiles(iso, '/test/', signed);
  const saved = archive(row, dir, root, prepare);
  const target = join(root, 'restored');
  const result = recover(row, target, saved, prepare);
  assert.equal(result.files, site.size);
  assert.equal(result.signed, true);
  verifyPublish(target, site);
  assert.throws(() => recover(row, target, saved, prepare), /EEXIST/);
  assert.throws(() => archive(row, dir, root, prepare), /EEXIST/);
  const manifest = site.get('downloads/manifest.json');
  assert.throws(() => checkEvidence(saved, record, manifest), /獨立紀錄/);
  writeFileSync(join(saved, 'sbom.cdx.json'), '{}');
  assert.throws(() => checkEvidence(saved, row, manifest), /獨立紀錄/);
  verifyPublish(target, site);
});

test('正式站排程只有讀取權限，部署各階段提供失敗處理指引', () => {
  const read = name => readFileSync(new URL('../.github/workflows/' + name + '.yml', import.meta.url), 'utf8');
  const yaml = read('site-monitor');
  for (const text of ['schedule:', 'workflow_dispatch:', 'refs/heads/main', 'checks: read',
    'actions: read', 'attestations: read', 'persist-credentials: false', 'release-history.mjs monitor'])
    assert.ok(yaml.includes(text));
  assert.doesNotMatch(yaml, /: write|secrets\.|continue-on-error|deploy-pages|git push/);
  assert.equal(read('pages').match(/failure guidance\s+if: failure\(\)/g).length, 4);
});
