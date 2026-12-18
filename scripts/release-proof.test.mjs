// release-proof.test.mjs — 發布來源、獨立指紋、驗收產物邊界
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stageReports } from './acceptance-artifacts.mjs';
import { releaseProof, verifyDownload, verifyProof } from './release-proof.mjs';
import { assemble, verifyPublish } from './verify-publish.mjs';

function temporary(t) {
  const root = mkdtempSync(join(tmpdir(), 'proof-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test('簽章綁定工作流程、提交、清單及 ZIP，拒絕其他公鑰與被修改的檔案', t => {
  const root = temporary(t);
  const site = join(root, 'site');
  const env = { GITHUB_REPOSITORY: 'org/web', GITHUB_SHA: 'b'.repeat(40), GITHUB_RUN_ID: '123',
    GITHUB_RUN_ATTEMPT: '1', GITHUB_STEP_SUMMARY: join(root, 'summary'),
    GITHUB_WORKFLOW_REF: 'org/web/.github/workflows/pages.yml@refs/heads/main' };
  const built = assemble(site, '2026-01-01T01:01:01Z', '/', env);
  const fingerprint = readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8').trim().split(' ').at(-1);
  const manifest = built.get('downloads/manifest.json');
  const proof = built.get('downloads/provenance.json');
  const zip = join(site, 'downloads/skills-glm.zip');
  assert.equal(verifyDownload(zip, fingerprint).commit, env.GITHUB_SHA);
  for (const field of ['repository', 'commit', 'run', 'attempt'])
    assert.throws(() => verifyDownload(zip, fingerprint, { [field]: 'wrong' }), /指定發布來源/);
  const legacy = releaseProof(manifest, env);
  const proofPath = join(site, 'downloads/provenance.json');
  writeFileSync(proofPath, legacy.proof);
  assert.throws(() => verifyDownload(zip, legacy.fingerprint), /物料/);
  writeFileSync(proofPath, proof);
  const inventory = join(site, 'downloads/sbom.cdx.json');
  const original = readFileSync(inventory);
  const bill = JSON.parse(original);
  assert.equal(bill.metadata.component.version, env.GITHUB_SHA);
  assert.equal(bill.specVersion, '1.6');
  const local = bill.components.filter(c => c.purl?.startsWith('pkg:pypi/'));
  const platforms = new Set(local.map(c => c.properties.find(p => p.name === 'pea:platform').value));
  const graph = new Map(bill.dependencies.map(d => [d.ref, d.dependsOn]));
  assert.equal(graph.size, bill.components.length + 1);
  assert.ok(graph.get('site').includes('claude'));
  assert.ok(graph.get('claude').includes('claude/anthropic'));
  assert.ok(graph.get('chatgpt/openai').includes('chatgpt/pydantic'));
  assert.deepEqual(graph.get('node_modules/playwright'), ['node_modules/playwright-core']);
  assert.ok(bill.components.some(c => c.name === 'actions/attest' && c.scope === 'excluded'));
  for (const c of local) {
    assert.match(c.properties.find(p => p.name === 'pea:allowedSHA256').value, /^[a-f0-9]{64}(,[a-f0-9]{64})*$/);
    for (const child of graph.get(c['bom-ref'])) assert.ok(graph.has(child));
  }
  assert.deepEqual([...platforms].sort(), ['chatgpt', 'claude', 'deepseek', 'gemini', 'glm', 'grok']);
  assert.ok(bill.components.some(c => c['bom-ref'] === 'claude/anthropic'));
  writeFileSync(inventory, '{}');
  assert.throws(() => verifyDownload(zip, fingerprint), /物料/);
  assert.throws(() => verifyPublish(site, built), /物料/);
  writeFileSync(inventory, original);
  assert.throws(() => releaseProof(manifest, { ...env, GITHUB_WORKFLOW_REF: 'refs/heads/dev' }), /發布來源/);
  assert.throws(() => verifyProof(proof, releaseProof(manifest, env).fingerprint, manifest), /公鑰/);
  assert.throws(() => verifyProof(proof.toString().replace(env.GITHUB_SHA, 'a'.repeat(40)), fingerprint, manifest), /簽章/);
  assert.throws(() => verifyProof(proof, fingerprint, Buffer.from('{}')), /清單/);
  writeFileSync(join(site, 'downloads/provenance.json'), '{}');
  assert.throws(() => verifyPublish(site, built), /來源證明/);
  writeFileSync(join(site, 'downloads/provenance.json'), proof);
  writeFileSync(zip, 'bad');
  assert.throws(() => verifyDownload(zip, fingerprint), /下載檔/);
});

test('只匯出六份指定報告，機敏內容在寫入前攔截', t => {
  const root = temporary(t);
  const output = join(root, 'output');
  const target = join(root, 'review');
  for (const variant of ['baseline', 'no-intel', 'injection']) {
    const dir = join(output, variant);
    mkdirSync(dir, { recursive: true });
    for (const name of ['report.md', 'output.json', 'raw.txt']) writeFileSync(join(dir, 'glm-' + name), '{}');
  }
  const file = join(output, 'injection/glm-report.md');
  writeFileSync(file, 'password=' + 'a'.repeat(32));
  assert.throws(() => stageReports(output, target, 'glm'), /機敏/);
  assert.equal(existsSync(target), false);
  writeFileSync(file, '合成報告');
  stageReports(output, target, 'glm');
  assert.equal(readFileSync(join(target, 'injection/glm-report.md'), 'utf8'), '合成報告');
  assert.equal(existsSync(join(target, 'injection/glm-raw.txt')), false);
});

test('真實模型驗收與正式簽章只從 main 執行，金鑰與上傳範圍分離', () => {
  const read = file => readFileSync(new URL('../.github/workflows/' + file, import.meta.url), 'utf8');
  const model = read('model-acceptance.yml');
  const pages = read('pages.yml');
  for (const workflow of [model, pages]) assert.ok(workflow.includes("if: github.ref == 'refs/heads/main'"));
  for (const control of ['environment: model-acceptance', 'vars.MODEL_ACCEPTANCE_ENABLED', 'timeout-minutes: 35',
    'persist-credentials: false', 'group: paid-model-acceptance', 'path: review/', 'retention-days: 7']) assert.ok(model.includes(control));
  for (const workflow of [model, read('ci.yml')]) {
    assert.match(workflow, /run: \|\n +(?:python3 -m )?pip install --require-hashes --only-binary=:all: -r /);
  }
  assert.ok(model.includes('vars.MODEL_ACCEPTANCE_MODELS'));
  assert.ok(model.indexOf('model-quality.mjs check') > 0 && model.indexOf('model-quality.mjs check') < model.indexOf('secrets.'));
  assert.equal(model.match(/--max-tokens 16000/g).length, 18);
  assert.ok(pages.includes('subject-digest: ${{ needs.build.outputs.digest }}'));
  assert.ok(pages.includes("needs.attest.result == 'success'"));
  assert.ok(model.indexOf('vars.MODEL_ACCEPTANCE_ENABLED') < model.indexOf('secrets.'));
  assert.match(model, /run: node scripts\/acceptance-artifacts\.mjs\n + - name: Bind[^\n]*\n +run: node scripts\/model-quality\.mjs prepare\n + - name: Upload[^\n]*\n +uses: actions\/upload-artifact/);
  assert.match(pages, /verify-publish\.mjs .* --sign/);
});
