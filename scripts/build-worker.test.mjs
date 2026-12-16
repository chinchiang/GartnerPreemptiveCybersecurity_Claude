// build-worker.test.mjs — 後端代理建置的測試：每個嵌入點都要恰好一處，產物不留 import 且內嵌的判定有效
// 後端代理建置（build-worker.mjs）的測試：實際執行 CLI，模板由這裡讀 backend/worker.js 再改字串，寫到暫存目錄傳進去。
// 每個嵌入點（CORE_PROMPT 佔位字串與模板裡的每一行 import）都要恰好一處，0 處或 2 處以上就中止，不默默只換第一處。
// 執行：node --test scripts/build-worker.test.mjs
import { createHash } from 'node:crypto';
import { authorization, ACCESS_GRANTS } from '../tests/worker-access.mjs';
const demoHash = bundle => createHash('sha256').update(JSON.stringify(bundle)).digest('hex');
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { extractCorePrompt } from './skill-packages.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SCRIPT = fileURLToPath(new URL('./build-worker.mjs', import.meta.url));
const TEMPLATE = readFileSync(join(ROOT, 'backend/worker.js'), 'utf8');

// 把模板寫進暫存目錄後建置；回傳結束碼、stderr、label（錯誤訊息裡顯示的模板路徑）與產物內容（失敗時是 null）
function build(template) {
  const dir = mkdtempSync(join(tmpdir(), 'pea-build-worker-'));
  try {
    const templatePath = join(dir, 'worker.js');
    const out = join(dir, 'dist.mjs');
    writeFileSync(templatePath, template);
    const r = spawnSync(process.execPath, [SCRIPT, out, templatePath], { encoding: 'utf8' });
    let built = null;
    try { built = readFileSync(out, 'utf8'); } catch {}
    return { status: r.status, stderr: r.stderr, label: relative(ROOT, templatePath) || templatePath, built };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('模板正常時建置成功：CORE_PROMPT 換成核心提示詞，scope-gate.js 內嵌，不留佔位字串與 import', () => {
  const r = build(TEMPLATE);
  assert.equal(r.status, 0, r.stderr);
  const embedded = r.built.match(/^const CORE_PROMPT = (.*);$/m);
  assert.ok(embedded, '產物裡找不到 CORE_PROMPT');
  const md = readFileSync(join(ROOT, 'skills/shared/core-prompt.md'), 'utf8').replace(/\r\n/g, '\n');
  assert.equal(JSON.parse(embedded[1]), extractCorePrompt(md));
  assert.doesNotMatch(r.built, /const CORE_PROMPT = `/);
  assert.doesNotMatch(r.built, /^import GATE from/m);
  assert.match(r.built, /^const GATE = \(\(\) => \{ const module = \{ exports: \{\} \};$/m);
});

test('模板有 2 個 CORE_PROMPT 佔位字串（第二個在另一層 scope）時中止，不只換第一個', () => {
  const r = build(`${TEMPLATE}\nfunction other() { const CORE_PROMPT = \`第二個佔位字串\`; return CORE_PROMPT; }\n`);
  assert.equal(r.status, 1);
  assert.equal(r.stderr, `${r.label} 內必須恰好有一個 CORE_PROMPT 佔位字串（const CORE_PROMPT = \`…\`;），找到 2 個\n`);
  assert.equal(r.built, null);
});

test('模板沒有 CORE_PROMPT 佔位字串時中止', () => {
  const r = build(TEMPLATE.replace('const CORE_PROMPT = `', 'const CORE_PROMPT = String.raw`'));
  assert.equal(r.status, 1);
  assert.equal(r.stderr, `${r.label} 內必須恰好有一個 CORE_PROMPT 佔位字串（const CORE_PROMPT = \`…\`;），找到 0 個\n`);
  assert.equal(r.built, null);
});

test("模板有 2 行 import GATE from '../assets/scope-gate.js'; 時中止", () => {
  const line = "import GATE from '../assets/scope-gate.js';";
  const r = build(TEMPLATE.replace(line, `${line}\n${line}`));
  assert.equal(r.status, 1);
  assert.equal(r.stderr, `${r.label} 內必須恰好有一行 ${line}，找到 2 行\n`);
  assert.equal(r.built, null);
});

test("模板沒有 import DEMO from '../assets/demo.js'; 時中止（#230）", () => {
  const r = build(TEMPLATE.replace("import DEMO from '../assets/demo.js';", ''));
  assert.equal(r.status, 1);
  assert.equal(r.stderr, `${r.label} 內必須恰好有一行 import DEMO from '../assets/demo.js';，找到 0 行\n`);
  assert.equal(r.built, null);
});

test('產物內嵌示範引擎（#230）：沒有任何 import，載入建置出的檔案送一次合成資料，上游收到的訊息附上分數表', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pea-build-worker-'));
  const realFetch = globalThis.fetch;
  try {
    const out = join(dir, 'dist.mjs');
    const r = spawnSync(process.execPath, [SCRIPT, out], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const built = readFileSync(out, 'utf8');
    assert.doesNotMatch(built, /^import /m, '部署的是單一檔案，不能留 import');
    // 內嵌的 module（輸出判定、速率限制）拿掉了 export；Cloudflare 會把 named export 當成進入點，產物只能有 export default（#158）
    assert.deepEqual(built.match(/^export .*$/gm), ['export default {']);
    const { default: worker } = await import(pathToFileURL(out).href);
    // 預期值取自共用分數表案例（手算，CODING_STANDARDS §2），不由被測的 scoreTable 推算
    const cases = JSON.parse(readFileSync(join(ROOT, 'tests/fixtures/score-table-cases.json'), 'utf8'));
    const { bundle, expected } = cases.cases[0];
    const sent = [];
    // 這裡只看送出的分數表；假的上游回 {}，不是模型回覆的形狀，代理回 502 的 output_unparseable（#247）。回應那一側見下一個測試
    globalThis.fetch = async (url, init) => { sent.push(init); return new Response('{}', { status: 200 }); };
    const env = { ACCESS_GRANTS, SYNTHETIC_SHA256: demoHash(bundle), ALLOWED_ORIGIN: 'https://allowed.example', PROVIDER: 'openai', MODEL: 'm', PROVIDER_API_KEY: 'k' };
    const res = await worker.fetch(new Request('https://worker.example/api/analyze', { method: 'POST',
      headers: { 'content-type': 'application/json', origin: env.ALLOWED_ORIGIN, authorization, 'cf-connecting-ip': '203.0.113.9' }, body: JSON.stringify({ bundle }) }), env);
    assert.equal(res.status, 502);
    assert.equal(JSON.parse(await res.text()).error, 'output_unparseable');
    const content = JSON.parse(sent[0].body).messages.at(-1).content;
    const table = JSON.parse(content.split('【腳本預先計算的曝險分數】')[1].split('```json\n')[1].split('\n```')[0]);
    assert.deepEqual(table, expected);
  } finally {
    globalThis.fetch = realFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('產物內嵌輸出 schema 與判定（#252）：合格的模型輸出照常轉回，不符合 schema 時回 output_schema_invalid', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pea-build-worker-'));
  const realFetch = globalThis.fetch;
  try {
    const out = join(dir, 'dist.mjs');
    const r = spawnSync(process.execPath, [SCRIPT, out], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(readFileSync(out, 'utf8'), /^import /m, '部署的是單一檔案，不能留 import');
    const { default: worker } = await import(pathToFileURL(out).href);
    // 合成資料當 bundle、以修正前的完整示範快照當模型輸出
    const ctx = { window: {} };
    vm.runInNewContext(readFileSync(join(ROOT, 'data/case.js'), 'utf8'), ctx);
    const { threatIntel, ...rest } = ctx.window.CASE_DATA;
    const bundle = { ...rest, threat_intel: threatIntel };
    const fixture = JSON.parse(readFileSync(join(ROOT, 'tests/fixtures/full-report.json'), 'utf8'));
    const replyWith = (output) => JSON.stringify({ choices: [{ message: { content: '報告\n\n```json\n' + JSON.stringify(output) + '\n```' }, finish_reason: 'stop' }] });
    const env = { ACCESS_GRANTS, SYNTHETIC_SHA256: demoHash(bundle), ALLOWED_ORIGIN: 'https://allowed.example', PROVIDER: 'openai', MODEL: 'm', PROVIDER_API_KEY: 'k' };
    let ip = 0;
    const send = async (upstreamReply) => {
      globalThis.fetch = async () => new Response(upstreamReply, { status: 200 });
      return worker.fetch(new Request('https://worker.example/api/analyze', { method: 'POST',
        headers: { 'content-type': 'application/json', origin: env.ALLOWED_ORIGIN, authorization, 'cf-connecting-ip': `203.0.113.${++ip}` }, body: JSON.stringify({ bundle }) }), env);
    };
    const ok = replyWith(fixture);
    let res = await send(ok);
    assert.equal(res.status, 200);
    assert.equal(JSON.parse(await res.text()).choices[0].message.content, JSON.parse(ok).choices[0].message.content);
    const incomplete = structuredClone(fixture);
    incomplete.exposure_priorities.items.pop();
    const invalid = await send(replyWith(incomplete));
    assert.equal(invalid.status, 502);
    assert.deepEqual(await invalid.json(), { error: 'output_inconsistent' });
    const { thresholds, ...withoutThresholds } = fixture.exposure_priorities;
    res = await send(replyWith({ ...fixture, exposure_priorities: withoutThresholds }));
    assert.equal(res.status, 502);
    assert.deepEqual(await res.json(), { error: 'output_schema_invalid' });
  } finally {
    globalThis.fetch = realFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});
