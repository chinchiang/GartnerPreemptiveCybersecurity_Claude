// check-static-site.mjs — 以離線瀏覽器驗證發布子目錄、錯誤頁及本機檔案導覽
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, firefox, webkit } from 'playwright';
import { assemble } from './verify-publish.mjs';

const base = 'https://pages.invalid/project/';
const temp = mkdtempSync(join(tmpdir(), 'static-check-'));
let browser;
try {
  const files = assemble(join(temp, 'site'), '2026-01-02T03:04:05+00:00', '/project/', {
    GITHUB_REPOSITORY: 'org/project', GITHUB_SHA: 'a'.repeat(40), GITHUB_RUN_ID: '1', GITHUB_RUN_ATTEMPT: '1',
    GITHUB_WORKFLOW_REF: 'org/project/.github/workflows/pages.yml@refs/heads/main'
  });
  const engine = process.env.PEA_BROWSER || 'chromium';
  const browserType = { chromium, firefox, webkit }[engine];
  browser = await browserType.launch(engine === 'chromium' ? { executablePath: process.env.CHROMIUM_PATH || undefined } : {});
  // 所有引擎的網路請求均經攔截，僅由記憶體提供發布檔案。Chromium 另開啟離線模式。
  const ctx = await browser.newContext({ offline: engine === 'chromium', serviceWorkers: 'block' });
  const errors = [];
  const page = await ctx.newPage();
  page.setDefaultTimeout(5000);
  page.on('pageerror', e => errors.push(e.name));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await ctx.route(/^https?:/, route => {
    const url = route.request().url().split('#')[0];
    const path = url.startsWith(base) ? url.slice(base.length) : '';
    const name = path === 'missing/nested' ? '404.html' : path;
    if (!files.has(name)) {
      errors.push('非預期請求 ' + (path || '站外'));
      return route.abort();
    }
    const type = { html: 'text/html', js: 'text/javascript', css: 'text/css', woff2: 'font/woff2' };
    return route.fulfill({ body: files.get(name), contentType: type[name.split('.').pop()] });
  });
  await page.goto(base + 'missing/nested#/data-protection', { waitUntil: 'commit' });
  await page.waitForSelector('#protection');
  assert.equal(page.url(), base + 'index.html#/data-protection');
  for (const platform of ['chatgpt', 'claude', 'gemini', 'deepseek', 'grok', 'glm']) {
    await page.goto(base + 'index.html#/guides?platform=' + platform);
    await page.waitForSelector('#guide-panel[aria-labelledby="tab-' + platform + '"]');
    await page.waitForSelector('main a[href="#/data-protection"]');
  }
  await page.goto(base + 'index.html#/skills');
  await page.locator('.integrity summary').click();
  await page.waitForSelector('a[download][href="downloads/provenance.json"]');
  await page.waitForSelector('a[download][href="downloads/sbom.cdx.json"]');
  assert.ok(files.has('downloads/provenance.json'));
  assert.equal(JSON.parse(files.get('downloads/sbom.cdx.json')).bomFormat, 'CycloneDX');
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.goto(base + 'index.html#/case');
  await page.waitForSelector('progress.bar');
  for (const theme of ['dark', 'light']) {
    await page.click('#theme-btn');
    assert.equal(await page.getAttribute('html', 'data-theme'), theme);
  }
  assert.equal(await page.locator('[style], a[target="_blank"]:not([rel~="noopener"])').count(), 0);
  if (process.argv.includes('--file')) {
    await page.goto(new URL('../index.html#/data-protection', import.meta.url).href);
    await page.waitForSelector('#protection');
    await page.goto(new URL('../index.html#/case', import.meta.url).href);
    await page.waitForSelector('progress.bar');
    console.log('file:// 本機指引與示範通過');
  }
  assert.deepEqual(errors, []);
  console.log('離線發布子目錄、錯誤頁、六平臺導覽及主題通過');
} catch (error) {
  if (process.env.GITHUB_ACTIONS === 'true') {
    const detail = String(error.stack).slice(0, 1400).replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
    console.error('::error file=scripts/check-static-site.mjs::' + detail);
  }
  throw error;
} finally {
  await browser?.close();
  rmSync(temp, { recursive: true, force: true });
}
