// release-evidence.test.mjs — 正式站來源、跨系統測試與截圖證據驗收
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { verifyLive, verifyAttestations } from './verify-live.mjs';
import { verifyProof } from './release-proof.mjs';
import { assemble, expectedFiles, softwareBill } from './verify-publish.mjs';
import { evidence } from './ci-unit.mjs';
import { visualEvidence } from './screenshot-diff.mjs';
import { reviewAnnotations } from '../tests/visual-annotations.mjs';

test('截圖註記須來自同一提交的兩種事件，拒絕缺圖、混搭、改圖、錯版及失敗工作', () => {
  const commit = 'b'.repeat(40);
  const ref = JSON.parse(readFileSync(new URL('../tests/fixtures/visual-reference.json', import.meta.url)));
  // 用獨立的成對樣本測試歷史格式，正式基準不必保留過期畫面。
  delete ref.pairedVariant;
  const pairedVariant = { commit: 'a'.repeat(40), files: Object.fromEntries(
    ['deploy.png', 'sources.png'].map(name => [name, ['f'.repeat(64), 'f'.repeat(64)]])) };
  const notes = {};
  for (const id of ['1', '2']) {
    const path = 'actions/runs/' + id;
    notes[path] = {id, head_sha:commit, path:'.github/workflows/ci.yml', conclusion:'success',
      event:id === '1' ? 'push' : 'pull_request'};
    notes[path + '/jobs?per_page=100'] = {jobs:[{id, name:'browser', head_sha:commit, conclusion:'success',
      steps:[{name:'Require approved screenshot hashes', conclusion:'success'}]}]};
    notes['check-runs/' + id + '/annotations?per_page=100'] = Object.keys(ref.files).map(name => {
      const base = id === '2' && pairedVariant.files[name] ? pairedVariant : ref;
      return {annotation_level:'notice', message:'screenshots ' + JSON.stringify([{name, width:1280, height:900,
        reference:base.commit, status:'兩次皆相同', current:base.files[name][0]}])};
    });
  }
  const check = (source = notes) => reviewAnnotations(commit, ['1','2'], key => source[key], { ...ref, pairedVariant });
  assert.deepEqual(check().map(r => r.paired), [false,true]);
  const key = 'check-runs/2/annotations?per_page=100';
  const other = 'check-runs/1/annotations?per_page=100';
  const single = structuredClone(notes);
  single[key] = single[other];
  assert.deepEqual(reviewAnnotations(commit, ['1','2'], k => single[k], ref).map(r => r.paired), [false,false]);
  assert.throws(() => reviewAnnotations(commit, ['1','2'], k => notes[k], ref));
  const index = Object.keys(ref.files).indexOf('deploy.png');
  for (const change of [
    d => d[key].pop(),
    d => { d[key][index] = d[other][index]; },
    d => { d[key][0].message = d[key][0].message.replace(/"current":"\w+"/, '"current":"abc"'); },
    d => { d[key][0].message = d[key][0].message.replace('1280', '640'); },
    d => { d['actions/runs/2'].event = 'push'; },
    d => { d['actions/runs/2'].head_sha = 'c'.repeat(40); },
    d => { d['actions/runs/2/jobs?per_page=100'].jobs[0].steps[0].conclusion = 'skipped'; }
  ]) {
    const bad = structuredClone(notes);
    change(bad);
    assert.throws(() => check(bad));
  }
});

test('回讀完整正式站，拒絕錯版、重導、缺檔、超量、竄改與錯誤的建置身分', async t => {
  const root = mkdtempSync(join(tmpdir(), 'live-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const iso = '2026-01-02T00:00:00Z';
  const env = { GITHUB_REPOSITORY: 'org/Site', GITHUB_SHA: 'c'.repeat(40), GITHUB_RUN_ID: '41',
    GITHUB_RUN_ATTEMPT: '2', GITHUB_OUTPUT: join(root, 'out'), BUILD_ATTEMPT: '2',
    GITHUB_WORKFLOW_REF: 'org/Site/.github/workflows/pages.yml@refs/heads/main',
    PAGE_URL: 'https://org.github.io/Site/' };
  const site = assemble(join(root, 'site'), iso, '/Site/', env);
  const proof = site.get('downloads/provenance.json');
  env.BUILD_FINGERPRINT = readFileSync(env.GITHUB_OUTPUT, 'utf8').trim().split('=')[1];
  env.PROOF_DIGEST = 'sha256:' + createHash('sha256').update(proof).digest('hex');
  const expected = expectedFiles(iso, '/Site/', true);
  expected.set('downloads/sbom.cdx.json', softwareBill(env.GITHUB_SHA));
  const calls = new Set();
  const mock = (path, status, replacement) => (url, options) => {
    assert.equal(options.redirect, 'error');
    assert.ok(url.href.startsWith(env.PAGE_URL));
    const name = url.href.slice(env.PAGE_URL.length);
    calls.add(name);
    return name === path ? new Response(replacement, { status }) : new Response(site.get(name || 'index.html'));
  };
  env.SBOM_DIGEST = 'sha256:' + createHash('sha256').update(expected.get('downloads/sbom.cdx.json')).digest('hex');
  for (const SBOM_DIGEST of [undefined, env.PROOF_DIGEST])
    await assert.rejects(verifyLive({ ...env, SBOM_DIGEST }, expected, mock()), /物料清單摘要/);
  env.RUNNER_TEMP = root;
  const commands = [];
  const capture = (...args) => verifyAttestations(...args, (cmd, argv) => {
    assert.equal(cmd, 'gh');
    commands.push(argv);
  });
  assert.equal(await verifyLive(env, expected, mock(), capture), site.size - 1);
  assert.equal(commands.length, 2);
  for (const [i, name] of ['provenance.json', 'sbom.cdx.json'].entries()) {
    const file = join(root, 'release-evidence', name);
    assert.ok(readFileSync(file).equals(site.get('downloads/' + name)), name + ' 查驗內容不符');
    assert.deepEqual(commands[i], ['attestation', 'verify', file, '--repo', 'org/Site',
      '--signer-workflow', 'org/Site/.github/workflows/pages.yml', '--source-ref', 'refs/heads/main',
      '--source-digest', env.GITHUB_SHA, '--predicate-type', 'https://slsa.dev/provenance/v1']);
    await assert.rejects(verifyLive(env, expected, mock(), (...args) =>
      verifyAttestations(...args, (_, argv) => { if (argv.includes(file)) throw Error('簽證失敗'); })), /簽證失敗/);
  }
  let reads = 0;
  await assert.rejects(verifyLive(env, expected, (url, options) => {
    if (url.pathname.endsWith('/provenance.json') && ++reads === 2) return new Response('另一版');
    return mock()(url, options);
  }), /驗證期間發布來源變更/);
  assert.equal(reads, 2);
  assert.deepEqual(calls, new Set(['', ...[...site.keys()].filter(p => p !== '.nojekyll')]));
  for (const [key, wrong] of Object.entries({ PAGE_URL: 'https://other.invalid/', BUILD_ATTEMPT: '1',
    GITHUB_RUN_ID: '99', GITHUB_SHA: 'd'.repeat(40), PROOF_DIGEST: '', BUILD_FINGERPRINT: '0'.repeat(64) }))
    await assert.rejects(verifyLive({ ...env, [key]: wrong }, expected, mock()), /不符|非預期/);
  for (const [name, status, body] of [['', 200, 'old'], ['index.html', 302], ['assets/demo.js', 404],
    ['downloads/skills-glm.zip', 200, 'bad'], ['downloads/SHA256SUMS.txt', 200, 'bad'],
    ['downloads/sbom.cdx.json', 200, 'bad']])
    await assert.rejects(verifyLive(env, expected, mock(name, status, body)), /不符|讀取失敗/);
  await assert.rejects(verifyLive(env, expected, mock('downloads/provenance.json', 200, 'x'.repeat(16385))), /超過預期大小/);
  const parsed = JSON.parse(proof);
  parsed.signature += '!';
  assert.throws(() => verifyProof(JSON.stringify(parsed), env.BUILD_FINGERPRINT, site.get('downloads/manifest.json')), /編碼/);
  expected.set('downloads/sbom.cdx.json', Buffer.from('{}'));
  await assert.rejects(verifyLive(env, expected, mock()), /物料清單摘要/);
});

test('測試證據保留 Windows 略過原因，拒絕零測試、非零結束碼與不完整計數', () => {
  const tap = 'ok 1 - A\r\nok 2 - B # SKIP reason\r\n# tests 2\n# pass 1\n# fail 0\n# skipped 1\n# cancelled 0\n# todo 0\n';
  assert.deepEqual(evidence(tap, 0).skipped, ['B # reason']);
  assert.ok(evidence(tap, 0).ok);
  assert.ok(!evidence(tap, 1).ok);
  for (const text of ['', tap.replace('SKIP', 'missing'), tap.replace('tests 2', 'tests 3'),
    tap.replace('tests 2', 'tests 0').replace('pass 1', 'pass 0').replace('skipped 1', 'skipped 0').slice(tap.indexOf('# tests'))])
    assert.ok(!evidence(text, 0).ok);
});

test('視覺證據包含相同、新增及消失的圖與執行身分', () => {
  const old = new Map([['old', 'x'], ['same', 'y']]);
  const now = new Map([['new', 'z'], ['same', 'y']]);
  const result = visualEvidence(old, now, [['new', '-', '-', '新增']], { GITHUB_RUN_ID: '7' });
  assert.equal(result.run, '7');
  const [added, gone, same] = result.files;
  assert.equal(added.baseline, null);
  assert.deepEqual(added.difference, ['新增']);
  assert.equal(gone.current, null);
  assert.equal(same.baseline, same.current);
  assert.equal(same.current.length, 64);
});

test('部署後工作僅讀取建置證據，測試與截圖失敗時仍保留可用紀錄', () => {
  const read = name => readFileSync(new URL('../.github/workflows/' + name + '.yml', import.meta.url), 'utf8');
  const pages = read('pages');
  const live = pages.split('\n  verify-live:\n')[1];
  assert.match(live, /needs: \[build, deploy\]/);
  assert.match(live, /permissions:\s+contents: read/);
  for (const field of ['attestations: read', 'GH_TOKEN: ${{ github.token }}', 'retention-days: 90',
    'if-no-files-found: error', 'runner.temp }}/release-evidence/']) assert.ok(live.includes(field));
  assert.doesNotMatch(live, /: write|secrets\./);
  assert.match(live, /actions: read/);
  assert.ok(live.indexOf('gh run download "$GITHUB_RUN_ID"') > live.indexOf('uses: actions/upload-artifact@'));
  assert.match(live, /for file in provenance\.json sbom\.cdx\.json verification\.json/);
  assert.ok(live.includes('cmp "$RUNNER_TEMP/release-evidence/$file" "$file"'));
  assert.doesNotMatch(live, /continue-on-error|\|\| true/);
  for (const field of ['needs.build.outputs.digest', 'needs.build.outputs.fingerprint',
    'needs.build.outputs.attempt', 'needs.deploy.outputs.page_url', 'persist-credentials: false',
    'needs.deploy.result == \'success\'', 'node scripts/verify-live.mjs']) assert.ok(live.includes(field), field);
  assert.match(live, /SBOM_DIGEST: .*needs\.build\.outputs\.sbom_digest/);
  assert.match(pages, /subject-name: sbom\.cdx\.json\s+subject-digest: .*needs\.build\.outputs\.sbom_digest/);
  assert.doesNotMatch(pages, /PAGES_ATTESTATION_ENABLED|needs\.attest\.result == 'skipped'/);
  const ci = read('ci');
  for (const field of ['node scripts/ci-unit.mjs', 'path: unit-results.json', '/visual-results.json',
    'node scripts/check-static-site.mjs --file']) assert.ok(ci.includes(field), field);
  for (const script of ['scripts/screenshot-diff.mjs', 'tests/visual-review.mjs', 'tests/browser-capacity.mjs']) {
    const steps = ci.split('\n      - name:').filter(block => block.includes('run: node ' + script));
    assert.equal(steps.length, script === 'tests/browser-capacity.mjs' ? 2 : 1);
    for (const step of steps) assert.doesNotMatch(step, /continue-on-error|\|\| true/);
  }
});
