// 只替換本機案例，所有請求均在瀏覽器內攔截。
import assert from 'node:assert/strict';
import { readFile, appendFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { chromium, firefox, webkit } from 'playwright';
import { complete } from './capacity-data.mjs';

const engine = process.env.PEA_BROWSER || 'chromium';
assert.ok(['chromium', 'firefox', 'webkit'].includes(engine));
const browser = await ({ chromium, firefox, webkit })[engine].launch(
  engine === 'chromium' ? { executablePath: process.env.CHROMIUM_PATH } : {});
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => { errors.push(e.message); console.error(e.message); });
  page.on('dialog', dialog => dialog.accept());
  const data = complete(1000);
  data.threatIntel = data.threat_intel;
  const origin = 'https://capacity.invalid/';
  await page.route('**/*', async route => {
    const url = route.request().url();
    if (!url.startsWith(origin)) return route.abort();
    const path = new URL(url).pathname.slice(1);
    if (path === 'data/case.js') return route.fulfill({ contentType:'application/javascript',
      body:'window.CASE_DATA=' + JSON.stringify(data) });
    if (!/^(index\.html|(?:assets|data)\/[\w./-]+)$/.test(path)) return route.abort();
    return route.fulfill({ path });
  });
  await page.goto(origin + 'index.html#/case');
  const ready = () => page.waitForSelector('#dl-json:enabled');
  await ready();
  await page.evaluate(() => {
    const run = window.DEMO.analyze;
    window.DEMO.analyze = (...args) => {
      window.DEMO.analyze = run;
      const result = run(...args);
      queueMicrotask(() => document.querySelector('#case-cancel').click());
      return result;
    };
    document.querySelector('#reset').click();
  });
  await page.waitForSelector('#case-retry');
  assert.match(await page.textContent('#case-progress'), /取消/);
  assert.equal(await page.getAttribute('#case-output', 'aria-busy'), 'false');
  await page.evaluate(() => {
    const run = window.DEMO.toSchema;
    window.DEMO.toSchema = () => {
      window.DEMO.toSchema = run;
      throw Error('private-detail');
    };
    document.querySelector('#case-retry').click();
  });
  await page.waitForSelector('#case-retry');
  assert.match(await page.textContent('#case-progress'), /未完成/);
  assert.doesNotMatch(await page.textContent('body'), /private-detail/);
  assert.equal(await page.locator('#case-output table').count(), 0);
  assert.equal(await page.locator('#dl-json:disabled,#dl-safe:disabled,#copy-summary:disabled,#copy-md:disabled').count(), 4);
  await page.click('#case-retry');
  await ready();
  await page.evaluate(() => {
    const inv = document.querySelector('#inv');
    for (const value of [100, 0]) {
      inv.value = value;
      inv.dispatchEvent(new Event('input'));
    }
  });
  await ready();
  assert.match(await page.textContent('#inventory-summary'), /本次納入 0 筆/);
  const measure = await page.evaluate(async () => {
    const times = {};
    for (const method of ['analyze', 'toSchema']) {
      const run = window.DEMO[method];
      window.DEMO[method] = (...args) => {
        const start = performance.now();
        const result = run(...args);
        if (method === "toSchema") {
          window.testReport = result;
          window.testResult = args[0];
        }
        times[method] = performance.now() - start;
        return result;
      };
    }
    const start = performance.now();
    document.querySelector('#reset').click();
    while (document.querySelector('#dl-json').disabled) {
      if (performance.now() - start > 30000) throw Error('分析逾時');
      await new Promise(requestAnimationFrame);
    }
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return { ...times, total: performance.now() - start, rows: document.querySelectorAll('#case-output tbody tr').length };
  });
  assert.ok(measure.rows <= 210 && measure.total < 30000);
  const rows = page.locator('#case-output table').first().locator('tbody tr');
  assert.equal(await rows.count(), 50);
  await page.getByRole('button', {name:'曝險優先序下一頁'}).press('Enter');
  const start = performance.now();
  const [file] = await Promise.all([page.waitForEvent('download'), page.click('#dl-json')]);
  const bytes = await readFile(await file.path());
  const download = performance.now() - start;
  const items = JSON.parse(bytes).exposure_priorities.items;
  assert.equal(items.length, 4000);
  assert.equal(new Set(items.map(i => i.finding_id)).size, 4000);
  assert.ok((await rows.first().textContent()).includes('· ' + items[50].finding_id));
  assert.ok(download < 30000);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  // 完整合成輸出以發布版 Node.js 引擎獨立產生，不能只靠筆數判斷。
  assert.ok(bytes.length < 16 * 1024 * 1024);
  assert.equal(bytes.length, 8502745);
  assert.equal(sha256, '43b42db222d781c3da8cae960435697a53d472b80e3ca83cea217e8e4130d54e');
  assert.ok(bytes.length < 9*1024*1024);
  assert.equal(createHash('sha256').update(JSON.stringify(JSON.parse(bytes),null,2)).digest('hex'),
    'b1bed12a2a1e7a1d93c5f528f3631a627461748f663f666115d23c35495c2ae8');
  const legacy = JSON.parse(bytes);
  delete legacy.meta.briefing_version;
  delete legacy.data_quality.decision_review.briefing;
  assert.equal(createHash('sha256').update(JSON.stringify(legacy,null,2)).digest('hex'),'8b32a7cbd010d6ff04f0bdab5b76ade88a80f1372032be1b3bd1f28aef7ca18a');
  delete legacy.meta.path_version;
  delete legacy.data_quality.decision_review.path_assurance.support;
  assert.equal(createHash('sha256').update(JSON.stringify(legacy,null,2)).digest('hex'),
    '8044e38a24cff00cfadcea17324fc08fa51b06396fa20bfba302b4e1b9aa2f5b');
  delete legacy.meta.score_version;
  delete legacy.data_quality.decision_review.precision;
  assert.equal(createHash('sha256').update(JSON.stringify(legacy,null,2)).digest('hex'),
    '9fc62e6c7bee32cb92e9a70cf1f1683fcb8d2158f624504b8e385c45f601b2ca');
  assert.equal(legacy.data_quality.decision_review.path_assurance.routes.length, 1000);
  delete legacy.data_quality.decision_review.path_assurance;
  const second = JSON.stringify(legacy, null, 2);
  assert.equal(Buffer.byteLength(second), 15686028);
  assert.equal(createHash('sha256').update(second).digest('hex'), '2f16f304c349ce05469b8ff09f5b0c38ae2db3173167bf147ad989517620f27e');
  for (const row of legacy.data_quality.decision_review.score_audit.rows) {
    assert.ok(row.control_basis && row.stability.rank >= 1);
    delete row.control_basis;
    delete row.stability;
  }
  const previousReport = JSON.stringify(legacy, null, 2);
  assert.equal(Buffer.byteLength(previousReport), 14247031);
  assert.equal(createHash('sha256').update(previousReport).digest('hex'), '748c0f5a96eddd12a29cd742c96b840538a86580f20a1e02c603238b99e3623d');
  assert.equal(legacy.data_quality.traceability.version, 2);
  delete legacy.meta.decision_version;
  delete legacy.data_quality.traceability.version;
  delete legacy.data_quality.traceability.allocation;
  delete legacy.executive_summary.decision.version;
  assert.equal(Buffer.byteLength(JSON.stringify(legacy, null, 2)), 14246938);
  assert.equal(createHash('sha256').update(JSON.stringify(legacy, null, 2)).digest('hex'), 'd82253293ed2ff0b2c5e70cb6269bb09d3c2167ae56a6096d116c2522d2dd5d0');
  assert.equal(legacy.data_quality.traceability.assets.length, 1000);
  assert.equal(legacy.data_quality.traceability.assets.flatMap(a => a.findings).length, 4000);
  assert.equal(legacy.executive_summary.decision.status, 'unselected');
  delete legacy.data_quality.traceability;
  delete legacy.executive_summary.decision;
  const prior = JSON.stringify(legacy, null, 2);
  assert.equal(Buffer.byteLength(prior), 13941987);
  assert.equal(createHash('sha256').update(prior).digest('hex'),
    '5804d5d70c1a58ec2a381564cb80a17a7b2a1384b9ec1179f6724eaaf3b59b2d');
  const review = legacy.data_quality.decision_review;
  assert.equal(review.evidence.segments.rows.length, 1999);
  delete review.evidence.segments;
  assert.equal(createHash('sha256').update(JSON.stringify(legacy, null, 2)).digest('hex'), 'f72469e603ed8027c1e0bcd43d51852672a89d340530d6bc38a12098e9727dbe');
  assert.equal(review.score_audit.rows.length, 4000);
  delete review.score_audit;
  assert.equal(createHash('sha256').update(JSON.stringify(legacy, null, 2)).digest('hex'),
    '0301dd341c1b966c2be5c59597fb69d5caacf10f7366054ebc02f567d2de39d9');
  assert.deepEqual(review.inventory_ids, data.assets.map(a => a.asset_id));
  delete review.inventory_ids;
  assert.equal(createHash('sha256').update(JSON.stringify(legacy, null, 2)).digest('hex'),
    'ec5192d8703add24aea5f02862a50986d666985209f8c6a0c431e115acfcbaa7');
  assert.equal(legacy.executive_summary.evidence_review.paths_to_check, review.path_checks.length);
  assert.equal(legacy.executive_summary.evidence_review.priority_changes, review.rank_review.filter(r => r.crosses).length);
  delete legacy.executive_summary.evidence_review;
  delete review.rank_review;
  assert.equal(createHash('sha256').update(JSON.stringify(legacy, null, 2)).digest('hex'),
    'ac8f5dc6c88d34b25deb3a556cecece421829922314eee9c51739da3f82a2ca8');
  assert.equal(review.calibration.length, 4000);
  assert.equal(review.path_checks.length, legacy.attack_path_hypotheses.items.length);
  delete review.calibration;
  delete review.path_checks;
  assert.equal(createHash('sha256').update(JSON.stringify(legacy, null, 2)).digest('hex'),
    'dde63f2778c83bd950888296767874161da96fed6feeb9bfe09ef1a92885e3b3');
  assert.equal(review.evidence.observation_gaps, 1999);
  assert.equal(review.follow_up.length, legacy.remediation.items.length);
  delete review.evidence;
  delete review.follow_up;
  assert.equal(createHash('sha256').update(JSON.stringify(legacy, null, 2)).digest('hex'),
    'c96ad6948c3bb20a353ae526b426d9f232af8e1dccd9762e1c057f3b4e02fcf5');
  const previous = page.getByRole('button', {name:'曝險優先序上一頁'});
  await previous.press('Enter');
  assert.ok(await previous.isDisabled());
  assert.ok((await rows.first().textContent()).includes('· ' + items[0].finding_id));
  // 切到其他頁後，舊工作不能把分析結果寫回新的頁面。
  // 在實際下載流程測量 UTF-8 位元組，含多位元組字元，超限不得截斷或下載。
  for (const delta of [-1, 0, 1]) {
    const size = 16 * 1024 * 1024 + delta;
    await page.evaluate(limit => {
      const report = window.testReport;
      report.padding = '臺';
      report.padding += ' '.repeat(limit - new Blob([JSON.stringify(report)]).size);
    }, size);
    if (delta <= 0) {
      const [downloaded] = await Promise.all([page.waitForEvent('download'), page.click('#dl-json')]);
      const raw = await readFile(await downloaded.path());
      assert.equal(raw.length, size);
      assert.equal(JSON.parse(raw).exposure_priorities.items.length, 4000);
    } else {
      const links = await page.evaluate(() => {
        let created = 0;
        const original = URL.createObjectURL;
        URL.createObjectURL = blob => { created++; return original.call(URL, blob); };
        try { document.querySelector('#dl-json').click(); } finally { URL.createObjectURL = original; }
        return created;
      });
      assert.equal(links, 0);
      assert.match(await page.textContent('#toast'), /超過 16 MiB/);
    }
  }
  // 全選時仍使用網站下載按鈕與相同的機敏資訊檢查，不以記憶體物件代替檔案。
  const selected = await page.evaluate(() => {
    const r = window.testResult;
    delete r.report.padding;
    const rows = r.recs.map(f=>({id:f.finding_id,state:'pending',hours:5,after:[]}));
    window.DEMO.applyDecision(r,window.DEMO.planRemediation(r,rows,{rate:800,budget:900000}));
    return rows.length;
  });
  assert.equal(selected,1003);
  const [planned] = await Promise.all([page.waitForEvent('download'),page.click('#dl-json')]);
  const full = await readFile(await planned.path());
  const selectedSha256 = createHash('sha256').update(full).digest('hex');
  assert.equal(full.length,8603942);
  assert.equal(selectedSha256,'ba651eb180090281c85ac3dfd561cff3a3b66d5ad212c440d1ef23fbec4f4d48');
  assert.ok(full.length < 9*1024*1024);
  assert.equal(createHash('sha256').update(JSON.stringify(JSON.parse(full),null,2)).digest('hex'),
    '3b2b03c88acd52ee70a9340a9b67674e763588a679e5076500a5c2fd37575659');
  // 保留原人力方案摘要，另以真實下載檔核對逐項適用性與其他費用。
  await page.evaluate(() => {
    const r = window.testResult;
    const rows = r.recs.map(f=>({id:f.finding_id,state:'pending',hours:5,after:[],fit:'yes',extra:500}));
    window.DEMO.applyDecision(r,window.DEMO.planRemediation(r,rows,{rate:800,budget:900000,totalBudget:945000}));
  });
  const [combined] = await Promise.all([page.waitForEvent('download'),page.click('#dl-json')]);
  const detailed = await readFile(await combined.path());
  const assessmentSha256 = createHash('sha256').update(detailed).digest('hex');
  assert.equal(detailed.length,8628256);
  assert.equal(assessmentSha256,'63aeab687e74f4a88c9857d0b7b152d56208da596c22f509cd745b641f835d25');
  assert.ok(detailed.length < 9*1024*1024);
  const priorAssessment = JSON.parse(detailed);
  const lines = priorAssessment.executive_summary.decision.lines;
  const main = lines.findIndex(line=>line.startsWith('主要效益試算'));
  assert.ok(main>=0 && lines[main+1].startsWith('以下僅比較人力方案'));
  lines.splice(main,2);
  priorAssessment.data_quality.traceability.allocation.assessment.version=1;
  assert.equal(createHash('sha256').update(JSON.stringify(priorAssessment)).digest('hex'),
    '783411b4242e96badae2c82f41c42319e41454788c66a17678114f8d256e8628');
  assert.equal(createHash('sha256').update(JSON.stringify(priorAssessment,null,2)).digest('hex'),
    'c34ab59f6298f87fe5480932e2a61594c16904de9237be73e4692b6a5be05983');
  const estimate = JSON.parse(detailed).data_quality.traceability.allocation.assessment.estimate;
  assert.deepEqual(estimate,{included:210,labor_twd:840000,spent_twd:945000,balance_twd:0,
    p1:0,p2:793,fewer_assets:209,per_asset_twd:4522});
  assert.equal(JSON.parse(full).data_quality.traceability.allocation.effects.scheduled.p2,778);
  await page.evaluate(() => {
    document.querySelector('#reset').click();
    location.hash = '#/skills';
  });
  await page.waitForSelector('.integrity summary');
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await page.locator('#case-output, #dl-json').count(), 0);
  assert.deepEqual(errors, []);
  const evidence = { engine, version: browser.version(), commit: process.env.GITHUB_SHA,
    run: process.env.GITHUB_RUN_ID, attempt: process.env.GITHUB_RUN_ATTEMPT,
    assets:1000, findings:items.length, selected, selectedBytes:full.length, selectedSha256, assessmentBytes:detailed.length, assessmentSha256, ...measure,
    renderAndWait:measure.total - measure.analyze - measure.toSchema, download, bytes:bytes.length, sha256 };
  for (const key of ['analyze', 'toSchema', 'total', 'download'])
    assert.ok(Number.isFinite(evidence[key]) && evidence[key] > 0, key);
  const record = JSON.stringify(evidence);
  console.log('::notice::browser-capacity ' + record);
  if (process.env.GITHUB_STEP_SUMMARY)
    await appendFile(process.env.GITHUB_STEP_SUMMARY, '### 大型合成案例（時間單位為毫秒）\n\n    ' + record + '\n');
} finally {
  await browser.close();
}
