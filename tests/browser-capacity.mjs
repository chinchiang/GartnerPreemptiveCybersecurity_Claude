// 只替換本機案例，所有請求均在瀏覽器內攔截。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { complete } from './capacity-data.mjs';

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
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
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ assets:1000, findings:items.length, ...measure,
    renderAndWait:measure.total - measure.analyze - measure.toSchema, download, bytes:bytes.length }));
} finally {
  await browser.close();
}
