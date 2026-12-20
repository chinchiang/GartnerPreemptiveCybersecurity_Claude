// check-static-site.mjs — 以離線瀏覽器驗證發布子目錄、錯誤頁及本機檔案導覽
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, firefox, webkit } from 'playwright';
import { outputVerdict } from './output-verdict.mjs';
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
  const confirmations = [];
  page.on('dialog', async dialog => {
    confirmations.push(dialog.message());
    await dialog.accept();
  });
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
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const region = page.getByRole('region', { name: /曝險優先序/ }).first();
    await region.focus();
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => document.activeElement.scrollLeft > 0);
    assert.ok(await region.evaluate(el => el.getBoundingClientRect().right <= innerWidth));
    await page.keyboard.press('Tab');
    assert.ok(await region.evaluate(el => el.contains(document.activeElement) && el !== document.activeElement));
    assert.ok(await page.locator('#reset').evaluate(el => el.offsetHeight >= 24 && el.offsetWidth >= 24));
  }
  for (const theme of ['dark', 'light']) {
    await page.click('#theme-btn');
    assert.equal(await page.getAttribute('html', 'data-theme'), theme);
  }
  assert.equal(await page.locator('[style], a[target="_blank"]:not([rel~="noopener"])').count(), 0);
  // 各引擎以實際下載檔核對，避免只驗證畫面是否載入。
  const download = async selector => {
    const [file] = await Promise.all([page.waitForEvent('download'), page.click(selector)]);
    assert.equal(await file.failure(), null);
    return JSON.parse(readFileSync(await file.path(), 'utf8'));
  };
  const original = await download('#dl-json');
  assert.equal(original.meta.path_version,1);
  assert.match(await page.textContent('#case-output'),/先核對第 [1-5] 段。未證實端到端可達/);
  const precision = original.data_quality.decision_review.precision;
  assert.equal(precision.version, 'precision-1');
  assert.ok((await page.textContent('#case-output')).includes('營運試算 '+precision.business[0]+' 分'));
  assert.match(confirmations.pop(), /完整技術報告/);
  await page.locator('#decision-toggle').press('Enter');
  assert.ok(await page.isVisible('#decision-lines'));
  assert.match(await page.locator('#decision-lines').textContent(), /前 5 名：正式 .*候選/);
  assert.deepEqual(await page.locator('#decision-lines p').allTextContents(), original.executive_summary.decision.lines);
  await page.locator('#decision-toggle').press('Enter');
  assert.match(await page.locator('#decision-lines').textContent(), /最多 5 跳.*共用節點/);
  const share = await download('#dl-safe');
  assert.doesNotMatch(JSON.stringify(share),/發現序號 .*正式分數|決策提醒/);
  assert.doesNotMatch(JSON.stringify(share), /briefing|action_findings|proposal_paths|path_assurance|共用節點|precision-1|consequences/);
  assert.match(confirmations.pop(), /去識別技術版/);
  assert.equal(share.format, 'deidentified-v1');
  assert.equal(share.findings.length, 14);
  assert.equal(share.paths.length, 9);
  const segments = original.data_quality.decision_review.evidence.segments;
  assert.equal(segments.rows.length, 19);
  assert.deepEqual(segments.supported_entries, []);
  assert.equal(original.executive_summary.evidence_review.paths_to_check, 9);
  assert.doesNotMatch(JSON.stringify(share), /segments|connection_id|last_observed/);
  const details = page.locator('#case-output details').filter({hasText:'核對拓樸與必要條件'});
  assert.equal(await details.count(), 9);
  for (const row of await details.allTextContents()) {
    assert.match(row, /第 1 段 topology.json.*觀測日 待補/);
    assert.match(row, /試算移除加分/);
    assert.match(row, /網路待查.*權限待核對授權範圍/);
  }
  assert.doesNotMatch(JSON.stringify(share), /vpn-gw-01|F001|A01|Northwind/);
  assert.equal(original.executive_summary.verified_counts.findings, 14);
  assert.doesNotMatch(original.executive_summary.text, /vpn-gw-01/);
  await page.locator('#weights > summary').click();
  await page.check('#paired-weights');
  await page.getByText(/共 60 次試算/).first().waitFor();
  await page.locator('#weights > summary').click();
  await page.check('[data-remedy][value="F001"]');
  const guarded = await page.evaluate(() => {
    const scan = window.DEMO.exportRisks, share = window.DEMO.shareReport;
    const original = URL.createObjectURL, confirm = window.confirm;
    const descriptor = Object.getOwnPropertyDescriptor(navigator,'clipboard');
    const calls = {downloads:0,copies:0,dialogs:0,messages:[]};
    try {
      URL.createObjectURL = () => { calls.downloads++; return 'blob:blocked'; };
      window.confirm = () => { calls.dialogs++; return true; };
      Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async()=>{ calls.copies++; }}});
      const click = id => {
        document.querySelector(id).click();
        calls.messages.push(document.querySelector('#toast').textContent);
      };
      window.DEMO.exportRisks = () => { throw Error('synthetic-marker'); };
      for (const id of ['#dl-json','#dl-safe','#dl-comparison','#copy-summary','#copy-md']) click(id);
      window.DEMO.exportRisks = scan;
      window.DEMO.shareReport = () => { throw Error('synthetic-marker'); };
      click('#dl-safe');
      window.DEMO.shareReport = () => ({padding:'臺'.repeat(1400000),tail:'密碼\n=合成資料'});
      click('#dl-safe');
      window.DEMO.shareReport = () => '臺'.repeat(5592406);
      click('#copy-summary');
      click('#dl-safe');
    } finally {
      window.DEMO.exportRisks = scan;
      window.DEMO.shareReport = share;
      URL.createObjectURL = original;
      window.confirm = confirm;
      if (descriptor) Object.defineProperty(navigator,'clipboard',descriptor);
      else delete navigator.clipboard;
    }
    return calls;
  });
  assert.equal(guarded.downloads+guarded.copies+guarded.dialogs,0);
  assert.ok(guarded.messages.slice(0,6).every(m=>m.includes('阻擋匯出') && !m.includes('synthetic-marker')));
  assert.match(guarded.messages[6],/疑似憑證/);
  assert.ok(guarded.messages.slice(7).every(m=>m.includes('超過 16 MiB')));
  const trial = await download('#dl-comparison');
  assert.match(confirmations.pop(), /改善試算/);
  assert.equal(trial.verified, false);
  assert.equal(trial.estimated.count, 13);
  assert.equal((await download('#dl-json')).executive_summary.decision.remaining_funded, null);
  assert.deepEqual(trial.groups[0].members.map(m => m.finding_id), ['F001']);
  assert.equal(trial.planned.snapshot.count, 13);
  assert.match(await page.textContent('#comparison-result'), /整併後的改善作業/);
  assert.equal(trial.reported.snapshot.count, 14);
  assert.equal(trial.resources.cost_twd, null);
  await page.fill('#plan-rate', '800');
  assert.equal(trial.assessment.estimate,null);
  assert.equal(trial.budget_review,null);
  assert.deepEqual(trial.assessment.outcomes,['unconfirmed']);
  await page.selectOption('[data-id="F001"] [data-fit]', 'yes');
  await page.fill('[data-id="F001"] [data-extra]', '321');
  await page.fill('#plan-total', '2721');
  await page.fill('#plan-budget', '2000');
  await page.fill('[data-id="F001"] [data-hours]', '3');
  await page.selectOption('[data-id="F001"] [data-state]', 'reviewed');
  assert.ok(await page.isDisabled('#dl-comparison'));
  await page.check('[data-id="F001"] [data-evidence]');
  const reviewed = await download('#dl-comparison');
  assert.equal(reviewed.resources.balance_twd, -400);
  const full = await download('#dl-json');
  const decision = full.executive_summary.decision;
  assert.equal(decision.remaining_funded, 8);
  assert.equal(decision.reported, 1);
  assert.equal(decision.remaining_reported, 7);
  assert.equal(decision.spent, 0);
  assert.equal(decision.cost, 2400);
  assert.equal(decision.verified, null);
  const trace = full.data_quality.traceability;
  assert.equal(full.meta.decision_version, 2);
  assert.equal(trace.reviews[0].state,'reviewed');
  assert.equal(trace.reviews[0].hours,3);
  assert.deepEqual(trace.allocation.assessment,reviewed.assessment);
  assert.equal(reviewed.assessment.total_twd,2721);
  assert.deepEqual(reviewed.assessment.outcomes,['labor_limit']);
  assert.equal(reviewed.budget_review.funding.labor_gap_twd,400);
  assert.equal(reviewed.budget_review.funding.total_gap_twd,0);
  assert.match(await page.innerText('#comparison-result'),/另有 1 項回報已改善但未納入總預算排程/);
  assert.deepEqual(reviewed.budget_review.alternative.included,[]);
  assert.equal(reviewed.budget_review.reported.p1,original.executive_summary.verified_counts.P1);
  assert.equal(trace.allocation.hourly_twd,800);
  assert.deepEqual(trace.allocation.effects,reviewed.effects);
  assert.equal(reviewed.effects.planned.worst.finding_id,'F001');
  assert.equal(reviewed.effects.scheduled.stress,'empty');
  assert.match(await page.innerText('#comparison-result'),/完整排程優先複核 F001/);
  assert.deepEqual(trace.allocation.scheduled,reviewed.budget_scenario.included);
  assert.deepEqual(trace.allocation.alternative.included,reviewed.alternative.included);
  assert.equal(outputVerdict(full, JSON.parse(readFileSync('skills/shared/output-schema.json'))),null);
  assert.deepEqual(await page.locator('#decision-lines p').allTextContents(),decision.lines);
  // 攔截剪貼簿，三種瀏覽器都核對實際交付的內容。
  await page.evaluate(() => Object.defineProperty(navigator,'clipboard',{
    configurable:true, value:{writeText:async text => { window.lastCopy = text; }}
  }));
  await page.click('#copy-md');
  const markdown = await page.evaluate(() => window.lastCopy);
  assert.match(markdown,/逐項排除正加分訊號/);
  assert.match(markdown,/快照日期：外部曝險/);
  assert.match(markdown,/同筆發現同時加分/);
  assert.match(markdown,/清冊判讀：.*未證實可達或阻斷/);
  assert.match(markdown,/逐段紀錄序號/);
  assert.match(markdown,/完整排程優先複核 F001/);
  assert.match(markdown,/替代方案相較原預算排程，人力成本不變/);
  assert.match(markdown,/最多 5 跳.*停止延伸/);
  assert.match(markdown,/共用節點 .* 涉及/);
  const panel = await page.textContent('#decision-lines');
  assert.ok([panel,markdown].every(text=>text.includes('決策提醒　P1 中僅列暫時緩解 2 項')));
  assert.match(markdown,/發現序號 1　P1，正式分數 86 分，計分明細 1，改善建議 1（根本修正）/);
  const brief = full.data_quality.decision_review.briefing;
  assert.ok(brief.lines.every(line=>markdown.includes(line) && panel.includes(line)));
  full.data_quality.decision_review.follow_up.forEach((f,i)=>
    assert.ok(markdown.includes('- 改善建議 '+(i+1)+'　建議 '+f.review_days+' 天內複核，'+f.checkpoint)));
  assert.match(markdown,/改善建議 1 → 發現 1/);
  assert.ok(decision.lines.every(line => markdown.includes(line)));
  assert.match(markdown,/僅折抵近期回報有效的控制為 69.2 分。再只留最強訊號為 45.2 分/);
  assert.match(await page.textContent('#case-output'),/距分級門檻不超過 1 分/);
  assert.match(markdown,/F001 · 人工回報已改善，證據待查/);
  await page.click('#copy-summary');
  const summary = await page.evaluate(() => window.lastCopy);
  const redacted = await download('#dl-safe');
  assert.equal(redacted.summary, summary);
  assert.ok(decision.lines.slice(1).filter(line => !/^(人力經費|適用性與總預算)/.test(line)).every(line => summary.includes(line)));
  assert.doesNotMatch(JSON.stringify(redacted), /2400|2000 元|F001|A01|traceability|evidence_ref|allocation|hourly_twd|hours/);
  assert.doesNotMatch(JSON.stringify(redacted),/2721|321 元|extra_twd|assessment|適用性與總預算/);
  assert.match(markdown,/F001 · 適用 · 其他費用 321 元 · 超出人力預算/);
  assert.match(summary,/以下僅比較人力方案，未套用適用性及其他費用，不得認列為可執行效益/);
  assert.match(await page.textContent('#comparison-status'), /已知成本超出預算/);
  const tables = page.locator('#comparison-result [role="region"][tabindex="0"]');
  assert.equal(await tables.count(), 3);
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.focus('#dl-comparison');
    for (const table of await tables.all()) {
      await page.keyboard.press('Tab');
      assert.ok(await table.evaluate(t => t === document.activeElement && t.getAttribute('aria-label')
        && t.getBoundingClientRect().right <= innerWidth + 1));
    }
  }
  const benefits = page.locator('#comparison-result summary').filter({ hasText:'仍有 P1 或 P2 發現的資產數試算' });
  await benefits.press('Enter');
  assert.match(await benefits.locator('..').innerText(), /依人工回報.*減少 0 筆/);
  assert.equal(reviewed.benefits.reported.fewer, 0);
  assert.deepEqual(reviewed.budget_scenario.deferred, ['F001']);
  assert.equal(reviewed.budget_scenario.estimated.count, 14);
  await page.check('[data-remedy][value="F009"]');
  assert.match(await page.innerText('#comparison-result'), /至少超出預算 400 元/);
  await page.uncheck('[data-remedy][value="F009"]');
  assert.equal(reviewed.reported.snapshot.count, 13);
  assert.equal(reviewed.reported.verified, false);
  await page.fill('#plan-budget','2400');
  const exact = await download('#dl-json');
  const breakdown = (await download('#dl-comparison')).budget_review;
  assert.equal(breakdown.verified,false);
  assert.equal(breakdown.scheduled.cost_twd,2721);
  assert.deepEqual(breakdown.alternative.included,['F001']);
  assert.equal(breakdown.alternative.labor_twd,2400);
  assert.equal(breakdown.marginal[0].remaining_on_asset,1);
  assert.equal(breakdown.scheduled.worst.lost_fixes,1);
  assert.equal(breakdown.scheduled.p1,exact.data_quality.traceability.allocation.assessment.estimate.p1);
  await page.click('#copy-md');
  const detailed = await page.evaluate(() => window.lastCopy);
  const displayed = await page.innerText('#comparison-result');
  for (const text of [displayed,detailed]) {
    assert.match(text,/全部納入需 2721 元，其中人力 2400 元、其他費用 321 元/);
    assert.match(text,/總預算缺口 0 元，人力預算缺口 0 元/);
  }
  for (const line of ['同資產仍有 1 筆高優先發現','總預算內優先複核 F001','替代納入 F001。預估支出 2721 元，其中人力 2400 元'])
    assert.ok(displayed.includes(line) && detailed.includes(line),line);
  assert.doesNotMatch(JSON.stringify(await download('#dl-safe')),/budget_review|替代納入|2721|F001/);
  assert.match(await page.textContent('#decision-lines'),/主要效益試算.*納入 1 項/);
  assert.equal(exact.data_quality.traceability.allocation.assessment.estimate.spent_twd,2721);
  await page.fill('#plan-total','2720');
  assert.match(await page.textContent('#comparison-result'),/超出總預算/);
  assert.match(await page.textContent('#comparison-result'),/總預算缺口 1 元，人力預算缺口 0 元/);
  await page.selectOption('[data-id="F001"] [data-fit]', 'no');
  assert.ok(await page.isDisabled('#dl-comparison'));
  await page.click('#clear-remedies');
  for (const key of ['F001','F003','F012']) {
    await page.check('[data-remedy][value="'+key+'"]');
    const row=page.locator('[data-id="'+key+'"]');
    await row.locator('[data-hours]').fill('1');
    await row.locator('[data-fit]').selectOption('yes');
    await row.locator('[data-extra]').fill(key==='F001'?'100':'0');
  }
  await page.fill('#plan-rate','100');
  await page.fill('#plan-budget','200');
  await page.fill('#plan-total','200');
  const option=(await download('#dl-comparison')).budget_review;
  assert.equal(option.tradeoff.higher_peak,true);
  assert.deepEqual(option.tradeoff.removed,['F001']);
  await page.click('#copy-md');
  for (const text of [await page.innerText('#comparison-result'),await page.evaluate(()=>window.lastCopy)]) {
    assert.match(text,/新增 F003、F012，移出 F001/);
    assert.match(text,/替代方案的剩餘最高分較高/);
    assert.match(text,/替代方案優先複核 F003/);
  }
  assert.doesNotMatch(JSON.stringify(await download('#dl-safe')),/tradeoff|funding|F003|替代方案優先複核/);
  await page.click('#clear-remedies');
  assert.equal(await tables.count(), 0);
  assert.equal(await page.inputValue('#plan-total'), '');
  assert.equal(await page.inputValue('#plan-budget'), '');
  assert.ok(await page.isDisabled('#dl-comparison'));
  assert.match(await page.textContent('#comparison-status'), /尚未選取/);
  assert.deepEqual(await download('#dl-json'), original);
  await page.fill('#inv', '0');
  await page.dispatchEvent('#inv', 'input');
  assert.equal((await download('#dl-json')).executive_summary.verified_counts.assets, 0);
  await page.click('#decision-toggle');
  assert.match(await page.innerText('#decision-lines'), /依授權資產代碼排序取樣/);
  assert.equal(await page.locator('#dl-comparison').count(), 0);
  await page.click('#reset');
  assert.equal(await page.isChecked('#paired-weights'), false);
  assert.deepEqual(await download('#dl-json'), original);
  const initial = files.get('data/case.js');
  // 使用合成文字確認攔截發生在確認視窗與下載之前，狀態訊息不得回顯原文。
  files.set('data/case.js', Buffer.from(initial.toString() +
    '\nwindow.CASE_DATA.vulnerabilities[0].title = "p%2577d%253Dsynthetic-marker";'));
  await page.reload();
  const dialogsBefore = confirmations.length;
  const unexpected = [];
  page.on('download', file => unexpected.push(file.suggestedFilename()));
  await page.click('#dl-json');
  assert.match(await page.textContent('#toast'), /阻擋匯出/);
  assert.doesNotMatch(await page.textContent('#toast'), /synthetic-marker/);
  assert.equal(confirmations.length, dialogsBefore);
  assert.deepEqual(await page.evaluate(() => Object.keys(localStorage).filter(k => k !== 'theme')), []);
  files.set('data/case.js', Buffer.from(initial.toString() + '\ndelete window.CASE_DATA.scope;'));
  await page.reload();
  await page.waitForSelector('#case-output [role="alert"]');
  for (const button of ['#dl-json', '#copy-md', '#dl-safe', '#copy-summary']) assert.ok(await page.isDisabled(button));
  assert.equal(await page.locator('#case-output table').count(), 0);
  files.set('data/case.js', initial);
  assert.deepEqual(unexpected, []);
  console.log(engine + ' 聯合權重、改善試算、清冊重設、JSON 與未授權阻擋通過');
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
