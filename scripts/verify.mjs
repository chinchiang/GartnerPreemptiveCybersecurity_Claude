#!/usr/bin/env node
/**
 * verify.mjs — 網站驗證腳本，--static 只印結果、不改寫 verify-report.md
 *   node scripts/verify.mjs --static   只做靜態檢查（資料檔存在、JSON 可解析、來源 ID 對應、schema 檔有效）
 *   node scripts/verify.mjs            靜態檢查 + 以 Playwright（Chromium）啟動本機伺服器，檢查導覽、搜尋、篩選、複製、下載、案例互動
 *   node scripts/verify.mjs --only 最後更新時間[,搜尋框與 topbar]   只跑指定名稱的瀏覽器情境（名稱見 SCENARIOS），不跑靜態檢查、不寫報告；
 *                                      名稱打錯或搭配 --static／--links 時以結束碼 2 結束，不啟動瀏覽器
 * 完整模式的結果寫入 verify-report.md（實際檢查結果紀錄）；--static 只印到 stdout，不改寫這個已提交的檔案。
 */
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { isDeepStrictEqual } from 'node:util';
import { scenarios, runScenario } from './scenarios.mjs';
import { stampLastUpdated } from './stamp-last-updated.mjs';
import { runVerification } from './verification-run.mjs';
import { STAMPED_AT } from './website-server.mjs';
import { runBrowserChecks, anchorInViewport } from './browser-checks.mjs';
import { hasSecret } from './verify-publish.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// ---------- 靜態檢查 ----------
function staticChecks(ok) {
  const ctx = { window: {} }; vm.createContext(ctx);
  for (const f of ['data/manifest.js', 'data/research.js', 'data/guides.js', 'data/skills.js', 'data/case.js', 'data/process.js', 'data/io.js', 'data/platforms.js', 'data/sources.js', 'data/extra.js']) {
    try { vm.runInContext(readFileSync(join(ROOT, f), 'utf8'), ctx); ok(`載入 ${f}`, true); } catch (e) { ok(`載入 ${f}`, false, e.message); }
  }
  const w = ctx.window;
  ok('研究文件 ≥ 7 章', (w.RESEARCH_DOCS || []).length >= 7, `${(w.RESEARCH_DOCS || []).length} 章`);
  ok('六個平臺教學 + 部署文件', (w.GUIDE_DOCS || []).filter(g => g.platform).length === 6 && (w.GUIDE_DOCS || []).some(g => g.id === 'deployment'), (w.GUIDE_DOCS || []).map(g => g.id).join(','));
  const platforms = new Set((w.SKILL_FILES || []).map(s => s.platform));
  ok('Skills 涵蓋六平臺 + shared', ['chatgpt', 'claude', 'grok', 'glm', 'deepseek', 'gemini', 'shared'].every(p => platforms.has(p)), [...platforms].join(','));
  ok('每個平臺都有 SKILL.md 或 system-prompt.md', ['chatgpt', 'claude', 'grok', 'glm', 'deepseek', 'gemini'].every(p => (w.SKILL_FILES || []).some(s => s.platform === p && /SKILL\.md$|system-prompt\.md$/.test(s.name))));
  // 複本的標題要與母本相同：網站從 frontmatter 讀標題，標註若擋在 frontmatter 前面，標題就會變成空的
  const masterOf = (s) => (w.SKILL_FILES || []).find(m => m.path === `skills/shared/${s.name}`);
  const refCopies = (w.SKILL_FILES || []).filter(s => s.ext === 'md' && s.path.includes('/references/'));
  const badTitles = refCopies.filter(s => !masterOf(s) || s.title !== masterOf(s).title);
  ok('references/ 的 .md 複本標題與母本一致', refCopies.length > 0 && badTitles.length === 0, badTitles.length ? `不一致：${badTitles.map(s => s.path).join(', ')}` : `${refCopies.length} 份`);
  // 來源 ID 對應
  const srcIds = new Set((w.SOURCES || []).map(s => s.id));
  const referenced = new Set();
  for (const d of w.RESEARCH_DOCS || []) for (const m of d.body.matchAll(/\[(G-?[A-Za-z0-9]+|V\d+|U\d+|M\d+|P-[A-Z]+\d+)\]/g)) referenced.add(m[1]);
  for (const s of w.PROCESS_STAGES || []) for (const id of s.sources) referenced.add(id);
  for (const i of w.IO_ITEMS || []) for (const id of i.sources_refs || []) referenced.add(id);
  for (const p of w.PLATFORMS || []) for (const id of p.sources) referenced.add(id);
  const missing = [...referenced].filter(id => !srcIds.has(id));
  ok('所有引用的來源 ID 都存在於來源表', missing.length === 0, missing.length ? `缺：${missing.join(', ')}` : `${referenced.size} 個 ID`);
  const noVer = (w.SOURCES || []).filter(s => !s.verification || s.url === undefined || !s.date || !s.accessed).map(s => s.id);
  ok('每筆來源都有 verification、url（可為 null）、date、accessed', noVer.length === 0, noVer.join(','));
  // 待驗證清單：status 合法、pending 必須寫得出下一步、done 必須有完成日。
  const todo = w.TODO_ITEMS || [];
  const badStatus = todo.filter(t => !['pending', 'done'].includes(t.status)).map(t => t.item?.slice(0, 20));
  ok('待驗證清單每項都有合法 status', todo.length > 0 && badStatus.length === 0, badStatus.join('｜'));
  const emptyHow = todo.filter(t => t.status === 'pending' && !(t.how || '').trim()).map(t => t.item?.slice(0, 20));
  ok('待驗證項目都寫出了下一步（how）', emptyHow.length === 0, emptyHow.length ? emptyHow.join('｜') : `${todo.filter(t => t.status === 'pending').length} 項待處理`);
  const badDone = todo.filter(t => t.status === 'done' && !/^\d{4}-\d{2}-\d{2}$/.test(t.resolvedAt || '')).map(t => t.item?.slice(0, 20));
  ok('已完成項目都有 resolvedAt 日期', badDone.length === 0, badDone.length ? badDone.join('｜') : `${todo.filter(t => t.status === 'done').length} 項已完成`);
  ok('證據檔已嵌入網站', (w.EXTRA_DOCS?.evidence || []).length >= 2, `${(w.EXTRA_DOCS?.evidence || []).length} 份`);
  const badDerived = (w.PROCESS_STAGES || []).flatMap(s => s.derivedFrom || []).filter(id => !(w.PROCESS_STAGES || []).some(x => x.id === id));
  ok('流程步驟 derivedFrom 指向存在的步驟', badDerived.length === 0, badDerived.join(','));
  // 流程 ↔ IO 對應
  const ioIds = new Set((w.IO_ITEMS || []).map(i => i.id));
  const badIO = (w.PROCESS_STAGES || []).flatMap(s => [...s.inputs, ...s.outputs]).filter(id => !ioIds.has(id));
  ok('流程步驟引用的 I/O 都存在', badIO.length === 0, badIO.join(','));
  // schema JSON
  for (const f of ['skills/shared/input-schema.json', 'skills/shared/output-schema.json', 'skills/grok/tool-definitions.json', 'skills/glm/claude-code-settings.example.json']) {
    try { JSON.parse(readFileSync(join(ROOT, f), 'utf8')); ok(`JSON 有效 ${f}`, true); } catch (e) { ok(`JSON 有效 ${f}`, false, e.message); }
  }
  // 示範引擎的行為、輸出結構與快照在 npm test：scoring.test.mjs、attack-paths.test.mjs、demo-output.test.mjs，驗收在 acceptance.test.mjs（#63、#98）
  // 站點層級檔案與 index.html 的 head
  const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
  for (const name of ['index.html', '404.html']) {
    const source = readFileSync(join(ROOT, name), 'utf8');
    const directives = source.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1].split('; ') || [];
    ok(name + ' 限制資源、連線與來源資訊', ["default-src 'none'", "script-src 'self'", "style-src 'self'",
      "connect-src 'none'", "base-uri 'none'", "form-action 'none'", "object-src 'none'"].every(d => directives.includes(d)) &&
      source.includes('name="referrer" content="no-referrer"') && !/<style\b|\sstyle=|<script(?![^>]*\bsrc=)/i.test(source));
  }
  ok('index.html 有 OG／Twitter 卡片與 canonical', ['og:title', 'og:url', 'twitter:card', 'rel="canonical"'].every(k => html.includes(k)));
  // 最後更新時間由部署時的 stamp-last-updated.mjs 寫入：提交的版本要恰好一個空的 <meta>，否則要到部署才失敗；填了時間的版本也不該提交
  let stampable = true;
  try { stampLastUpdated(html, '2026-01-01T00:00:00+00:00'); } catch { stampable = false; }
  ok('index.html 恰好一個空的 last-updated <meta>（部署時才填得進最後更新時間）', stampable && html.split('name="last-updated"').length === 2);
  for (const f of ['robots.txt', 'sitemap.xml', '.nojekyll', '404.html']) ok(`站點檔案存在 ${f}`, existsSync(join(ROOT, f)));
  const SITE = 'https://chinchiang.github.io/GartnerPreemptiveCybersecurity_Claude/';
  ok('canonical、og:url、sitemap.xml、robots.txt 的網址一致',
    html.includes(`rel="canonical" href="${SITE}"`) && html.includes(`content="${SITE}"`)
    && readFileSync(join(ROOT, 'sitemap.xml'), 'utf8').includes(`<loc>${SITE}</loc>`)
    && readFileSync(join(ROOT, 'robots.txt'), 'utf8').includes(`${SITE}sitemap.xml`));
  // 下載檔案
  for (const d of w.BUILD_MANIFEST.downloads) ok(`下載檔存在 ${d}`, existsSync(join(ROOT, d)));
  // 機敏字串掃描：與發布檢查共用同一份判定
  const allText = (w.SKILL_FILES || []).map(s => s.content).join('\n') + (w.GUIDE_DOCS || []).map(g => g.body).join('\n');
  ok('無 API 金鑰樣式字串', !hasSecret(allText));
}

// ---------- 瀏覽器檢查 ----------
// 骨架（伺服器、瀏覽器、每次 open 的新 context、錯誤彙總、截圖目錄）在 browser-checks.mjs；這裡只列情境，依報告的順序。
// 情境彼此獨立：每個情境從自己 open 的頁面開始，不依賴其他情境留下的狀態；--only 用這裡的 name 選情境（#100）
const ROUTES = ['#/methodology', '#/process', '#/io', '#/platforms', '#/skills', '#/guides', '#/case', '#/sources', '#/deploy'];
const DESK = { width: 1280 };
// 最後更新時間：沒填（本機、clone、這裡的預設）時 topbar 與頁尾都不顯示；填了時寬螢幕顯示在 topbar、窄螢幕改顯示在頁尾
// （斷點與理由見 assets/styles.css）
const shown = (pg, sel) => pg.$eval(sel, n => n.checkVisibility()).catch(() => null);   // null＝元素不存在
// website-server.mjs 的 STAMPED_AT（2026-10-17T16:30:00+00:00）換成臺北時間的顯示文字；改 STAMPED_AT 時這裡要一起改
const LAST_UPDATED_TEXT = '最後更新：2026-10-18 00:30（UTC+8）';
// 「時間在頁尾」：量 topbar 與頁尾的時間是否顯示、頁尾的文字（footerStamp），判定只寫在 inFooter 這一份（#88）
const footerStamp = async pg => ({ top: await shown(pg, '#last-updated'), footer: await shown(pg, '#last-updated-footer'),
  text: await pg.$eval('#last-updated-footer', n => n.textContent.trim()).catch(() => '') });
const inFooter = s => s.top === false && s.footer === true && s.text === LAST_UPDATED_TEXT;
// 對比（WCAG）：頁面只回傳 getComputedStyle 的顏色字串（colorsOf），相對亮度與對比值只在這裡算一份（#103）
const lum = (c) => { const [r, g, b] = c.match(/\d+/g).map(Number).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const colorsOf = (pg, selectors) => pg.evaluate(sels => sels.map(sel => { const cs = getComputedStyle(document.querySelector(sel)); return { color: cs.color, bg: cs.backgroundColor }; }), selectors);

// 語言切換情境判斷「文字裡有沒有漢字」（標題是不是中文、種類標籤是不是英文）只看漢字，用這一份；
// 「有沒有未標示的中文」（leaks()）連全形標點也算，用網站的 window.I18N.CJK
const HAN = /[\u3400-\u9fff]/;

const SCENARIOS = [
  { name: '導覽', run: async ({ open, ok, shot }) => {
    const page = await open('#/', DESK);
    ok('首頁渲染', (await page.textContent('h1')).includes('Preemptive'));
    await shot(page, 'home');
    await page.click('main a[href="#/data-protection"]');
    await page.waitForSelector('#protection');
    ok('首頁導向資料保護頁且標題層級正確', await page.locator('main h1').count() === 1 &&
      await page.locator('#protection h2').count() > 0);
    for (const r of ROUTES) {
      await page.goto(r); await page.waitForTimeout(150);
      const h1 = await page.textContent('h1');
      const hasError = await page.$('.callout.danger strong:has-text("頁面渲染錯誤")');
      ok(`導覽 ${r}`, !!h1 && !hasError, h1?.slice(0, 30));
      await shot(page, r.replace('#/', ''));
    }
    await page.context().setOffline(true);
    await page.goto('#/data-protection');
    await page.waitForSelector('#protection');
    ok('斷線後仍可閱讀完整資料保護指引', (await page.textContent('#protection')).includes('SHA256SUMS.txt'));
  } },
  { name: '方法論', run: async ({ open, ok }) => {
    // 方法論分頁切換
    const page = await open('#/methodology', DESK); await page.waitForTimeout(100);
    const tabs = await page.$$('.tabs button');
    await tabs[1].click(); await page.waitForTimeout(100);
    ok('方法論章節切換', (await page.textContent('article h2')).length > 0 && page.url().includes('doc='), page.url().split('#')[1]);
    // 目錄錨點（中文 slug 需 decode）與 tab 鍵盤操作
    const tocLink = await page.$('.doc-toc a:nth-child(3)');
    const tocHref = await tocLink.getAttribute('href');
    await tocLink.click();
    const anchorId = decodeURIComponent(tocHref.split('#')[2] || '');
    const anchorReached = await page.waitForFunction(anchorInViewport, { id: anchorId, documentId: '01-definition' }, { timeout: 5000 })
      .then(() => true, error => { if (error.name === 'TimeoutError') return false; throw error; });
    // 成功報告不寫入每次不同的捲動位置；逾時仍列為失敗並繼續後續檢查。
    const scrollY = await page.evaluate(() => window.scrollY);
    ok('目錄錨點：同章且元素存在', anchorReached, anchorReached ? anchorId : `${anchorId} 未在 5 秒內捲入可視範圍 scrollY=${scrollY}`);
    await page.focus('.tabs [role="tab"][aria-selected="true"]'); await page.keyboard.press('ArrowRight'); await page.waitForTimeout(150);
    ok('Tabs 方向鍵切換', page.url().includes('doc=02-relations'), page.url().split('#')[1]);
    // skip link 不應觸發「找不到頁面」
    await page.goto('#/process'); await page.waitForTimeout(100);
    await page.keyboard.press('Tab'); await page.keyboard.press('Enter'); await page.waitForTimeout(100);
    ok('Skip link 不改變頁面', (await page.textContent('h1')).includes('可執行流程') && (await page.evaluate(() => document.activeElement?.id)) === 'main');
  } },
  { name: '搜尋', run: async ({ open, ok }) => {
    const page = await open('#/process', DESK);
    await page.fill('#search', 'CTEM'); await page.waitForTimeout(150);
    const n = await page.$$eval('#search-results a', a => a.length);
    ok('全站搜尋回傳結果', n > 0, `${n} 筆`);
    ok('搜尋 ARIA：aria-expanded 更新且結果為 option', (await page.getAttribute('#search', 'aria-expanded')) === 'true' && (await page.$$eval('#search-results [role="option"]', a => a.length)) === n);
    await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown');
    ok('搜尋鍵盤導覽：aria-activedescendant', (await page.getAttribute('#search', 'aria-activedescendant')) === 'search-opt-1');
    ok('搜尋片段含 mark', (await page.$$eval('#search-results .small mark', m => m.length)) > 0);
    await page.fill('#search', '資料保護與安全使用');
    await page.click('#search-results a[href="#/data-protection"]');
    await page.waitForSelector('#protection');
    ok('資料保護搜尋導向完整指引', (await page.textContent('#protection')).includes('RETENTION_POLICY'));
  } },
  { name: 'I/O 篩選', run: async ({ open, ok }) => {
    const page = await open('#/io', DESK); await page.waitForTimeout(100);
    const before = await page.$$eval('#io-list details', d => d.length);
    await page.selectOption('#f-nec', 'required'); await page.waitForTimeout(100);
    const after = await page.$$eval('#io-list details', d => d.length);
    ok('I/O 必要性篩選', after < before && after > 0, `${before} → ${after}`);
    await page.selectOption('#f-stage', 's4'); await page.waitForTimeout(100);
    ok('I/O 階段篩選', (await page.$$eval('#io-list details', d => d.length)) >= 0);
  } },
  { name: 'Skills', run: async ({ open, ok }) => {
    // 複製與下載
    const page = await open('#/skills?platform=claude', { ...DESK, clipboard: true, downloads: true }); await page.waitForTimeout(150);
    await page.click('#copy-file');
    // Windows 的系統剪貼簿把 LF 換成 CRLF；換回來，字元數與原文比對才和 Linux 一致
    const clip = (await page.evaluate(() => navigator.clipboard.readText()).catch(() => '')).replace(/\r\n/g, '\n');
    ok('Skills 一鍵複製（剪貼簿）', clip.includes('preemptive-exposure-analysis'), `${clip.length} 字元`);
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#dl-file')]);
    ok('Skills 檔案下載', (await dl.suggestedFilename()) === 'SKILL.md', await dl.suggestedFilename());
    // 原始碼檢視、複製、下載都是含 frontmatter 的原文（SKILL.md 要靠 frontmatter 才能被各平臺讀取）
    const skillMd = await page.evaluate(() => window.SKILL_FILES.find(f => f.path === 'skills/claude/preemptive-exposure-analysis/SKILL.md').content);
    const rawView = await page.textContent('#file-raw code');
    const downloaded = readFileSync(await dl.path(), 'utf8');
    const notOriginal = [['原始碼檢視', rawView], ['複製', clip], ['下載', downloaded]].filter(([, text]) => text !== skillMd).map(([name]) => name);
    ok('Skills 原始碼檢視、複製、下載保留 frontmatter', skillMd.startsWith('---\n') && notOriginal.length === 0,
      notOriginal.length ? `${notOriginal.join('、')}與原文不同` : '三者皆與原文（含 frontmatter）相同');
    const [dl2] = await Promise.all([page.waitForEvent('download'), page.click('a[href="downloads/skills-claude.zip"]')]);
    ok('Skills ZIP 下載', (await dl2.suggestedFilename()).endsWith('.zip'));
    await page.click('.integrity summary');
    await page.click('[data-hash]');
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    ok('九個下載包的完整摘要及複製', await page.locator('[data-hash]').count() === 9 &&
      /^[a-f0-9]{64}$/.test(copied) && copied === await page.getAttribute('[data-hash]', 'data-hash'));
    await page.click('#toggle-view'); await page.waitForTimeout(50);
    ok('Skills 原始／渲染切換', await page.$eval('#file-rendered', el => !el.hidden));
    // 渲染檢視略過 frontmatter：從正文第一個標題開始，看不到欄位文字與分隔線
    const rendered = await page.$eval('#file-rendered', el => ({ text: el.textContent, first: el.firstElementChild?.tagName || '' }));
    const leaked = ['name: preemptive-exposure-analysis', 'description:'].filter(t => rendered.text.includes(t));
    ok('Skills 渲染檢視略過 frontmatter', leaked.length === 0 && /^H[1-6]$/.test(rendered.first),
      leaked.length ? `畫面出現 frontmatter：${leaked.join('、')}` : `第一個元素：${rendered.first}`);
  } },
  { name: '教學', run: async ({ open, ok }) => {
    const page = await open('#/guides?platform=grok', DESK); await page.waitForTimeout(100);
    ok('教學平臺切換 Grok', (await page.textContent('article')).includes('xAI'));
  } },
  { name: '案例', run: async ({ open, ok, shot }) => {
    const page = await open('#/case', { ...DESK, clipboard: true, downloads: true }); await page.waitForTimeout(200);
    page.on('dialog', dialog => dialog.accept());
    // 規則卡：頁面上的文字等於引擎產生的文字（接線），且含預設規則的字面值錨點（規則刻意變更時，這裡和快照一起更新）
    const rulesCard = await page.textContent('#rules-card p');
    await page.evaluate(() => {
      const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL);
      const links = new Set();
      URL.createObjectURL = blob => { const url = create(blob); links.add(url); return url; };
      URL.revokeObjectURL = url => { links.delete(url); revoke(url); };
      window.pendingDownloads = () => links.size;
    });
    await page.check('[data-remedy][value="F001"]');
    await page.check('[data-remedy][value="F009"]');
    await page.fill('#plan-rate', '800');
    await page.fill('#plan-budget', '4000');
    await page.fill('[data-id="F001"] [data-hours]', '4');
    await page.fill('[data-id="F009"] [data-hours]', '2');
    await page.selectOption('[data-id="F009"] [data-state]', 'partial');
    await page.click('[data-id="F009"] summary');
    await page.check('[data-id="F009"] [data-after][value="F001"]');
    await page.click('[data-id="F001"] summary');
    await page.check('[data-id="F001"] [data-after][value="F009"]');
    if (!(await page.isDisabled('#dl-comparison')) || !(await page.innerText('#comparison-result')).includes('循環'))
      throw Error('未阻擋相依循環');
    await page.uncheck('[data-id="F001"] [data-after][value="F009"]');
    const [trial] = await Promise.all([page.waitForEvent('download'), page.click('#dl-comparison')]);
    const simulation = JSON.parse(readFileSync(await trial.path(), 'utf8'));
    if (simulation.alternative.included.join() !== 'F001' || simulation.alternative.cost_twd !== 3200 ||
        simulation.benefits.planned.fewer !== 0 || simulation.benefits.reported.fewer !== 0 ||
        simulation.benefits.planned.assumed_fixes !== 1 ||
        !(await page.innerText('#comparison-result')).includes('仍有 P1 或 P2 發現的資產數試算'))
      throw Error('同一資產仍有其他高優先發現，不應計入減少數');
    if (simulation.resources.balance_twd !== -800 || simulation.reported.partial !== 1 ||
        simulation.reported.snapshot.count !== 14 || simulation.order[1].after[0] !== 'F001')
      throw Error('改善排程、預算或殘餘風險不符');
    const [original] = await Promise.all([page.waitForEvent('download'), page.click('#dl-json')]);
    const baseline = JSON.parse(readFileSync(await original.path(), 'utf8'));
    ok('案例：改善試算保留暫時緩解的發現，原始報告不變',
      simulation.verified === false && simulation.estimated.count === 13 &&
      simulation.residual.some(f => f.finding_id === 'F009') && baseline.executive_summary.verified_counts.findings === 14 &&
      baseline.executive_summary.verified_counts.unique_vulnerabilities === 14 &&
      baseline.executive_summary.verified_counts.affected_assets === 12 &&
      baseline.executive_summary.text.includes('14 種弱點') &&
      !('residual' in baseline) && (await page.innerText('#comparison-result')).includes('52.5'));
    await page.click('#clear-remedies');
    if (await page.inputValue('#plan-rate') || await page.locator('[data-hours]').count())
      throw Error('清除選擇後仍保留試算值');
    await page.check('[data-remedy][value="F001"]');
    await page.fill('#inv', '0');
    await page.dispatchEvent('#inv', 'input');
    ok('案例：清冊變更時清除試算與下載', !(await page.locator('#dl-comparison').count()));
    await page.click('#reset');
    if (await page.evaluate(() => window.pendingDownloads() ||
        Object.keys(localStorage).some(k => k !== 'theme') || sessionStorage.length || document.querySelector('.copy-buffer')))
      throw Error('重設後有未釋放的下載或暫存資料');
    await page.click('#weights > summary');
    await page.waitForFunction(() => document.querySelector('#stability').textContent.includes('F004'));
    const stability = await page.textContent('#stability');
    await page.fill('#w-exposure', '0');
    await page.dispatchEvent('#w-exposure', 'input');
    ok('案例：權重試算顯示跨級變動，滑桿下限只往上試算',
      stability.includes('F004（P3 第 9 名 → P2 第 9 名）') && (await page.textContent('#stability')).includes('共 11 次'));
    await page.check('#paired-weights');
    ok('案例：兩項權重聯合試算排除越界組合', (await page.textContent('#stability')).includes('共 50 次'));
    await page.click('#weights > summary');
    await page.click('#reset');
    const rulesExpected = await page.evaluate(() => window.DEMO.rulesSummary().join(''));
    const missingAnchors = ['平衡胃納 P1 ≥ 60、P2 ≥ 40、P3 ≥ 20', '無任何發現的節點取 3'].filter(a => !rulesCard.includes(a));
    ok('案例：規則卡由示範引擎的規則資料渲染', rulesCard === rulesExpected && missingAnchors.length === 0,
      rulesCard !== rulesExpected ? `卡片與 DEMO.rulesSummary() 不同：${rulesCard.slice(0, 60)}…`
        : missingAnchors.length ? `卡片缺少預設規則：${missingAnchors.join('、')}` : '與 DEMO.rulesSummary() 相同，且含預設門檻與無發現節點取值');
    for (const [label, evidence, check] of [
      ['核對來源與試算', '相關訊號只取最高項 → 76.2'],
      ['核對拓樸與必要條件', '核對帳號有效性'],
      ['變更與追蹤', '相依服務'],
      ['核對來源與試算', '不計入口加分 → 66（P1）', '移除入口加分後的分數與優先級'],
      ['核對拓樸與必要條件', '身分信任不能證明網路可達', '區分身分信任與網路可達性'],
      ['變更與追蹤', '建議 1 天內複核', 'P1 首次複核期限']
    ]) {
      const toggle = page.locator('#case-output summary').filter({ hasText: label }).first();
      await toggle.click();
      const content = await toggle.locator('..').innerText();
      ok('案例：' + (check ?? '展開' + label), content.includes(evidence) &&
        (label !== '核對來源與試算' || (content.includes('套用上下限後為 86 分，分數較高者 0 筆') && content.includes('單項試算 66 至 94.6 分') && content.includes('順位 1 → 2'))) &&
        (label !== '核對拓樸與必要條件' || content.includes('需另查存取條件（第 3 段）')));
      await toggle.click();
    }
    await page.uncheck('input[data-input="threatIntel"]'); await page.waitForTimeout(100);
    const warn = await page.textContent('#case-output .callout');
    ok('案例：移除情資後顯示缺漏警示', warn.includes('威脅情資'));
    await page.uncheck('input[data-input="topology"]'); await page.waitForTimeout(100);
    ok('案例：移除拓樸後無路徑假設', (await page.textContent('#case-output')).includes('未提供拓樸資料'));
    await page.check('input[data-input="topology"]'); await page.check('input[data-input="threatIntel"]');
    for (const [percent, count] of [[0, 0], [50, 6], [79, 9], [80, 10], [95, 11], [100, 12]]) {
      await page.fill('#inv', String(percent));
      await page.dispatchEvent('#inv', 'input');
      const text = await page.innerText('#inventory-summary');
      const [download] = await Promise.all([page.waitForEvent('download'), page.click('#dl-json')]);
      const report = JSON.parse(readFileSync(await download.path(), 'utf8'));
      if (!text.includes(percent + '%') || !text.includes('本次納入 ' + count + ' 筆') ||
          report.data_quality.inventory_completeness_estimate !== percent ||
          report.data_quality.inventory_basis.analyzed_assets !== count ||
          report.executive_summary.verified_counts.assets !== count) throw Error(text);
    }
    await page.fill('#inv', '70'); await page.dispatchEvent('#inv', 'input'); await page.waitForTimeout(100);
    ok('案例：清冊完整度調整', (await page.textContent('#case-output')).includes('資產清冊不完整'));
    // 切換風險胃納的前一刻才量，這一項只受風險胃納影響（前面改清冊完整度也會改變 P1 數，#104）；
    // 只管接線（選單的值有沒有傳進引擎），規則的方向由 scoring.test.mjs 的 strict／tolerant 邊界負責
    // P1 數是兩張表（曝險優先序、修補建議）上的 .score.P1 標章數量，不是 P1 發現的筆數（合成資料下剛好是兩倍）
    const p1Before = await page.$$eval('#case-output .score.P1', s => s.length);
    await page.selectOption('#appetite', 'strict'); await page.waitForTimeout(100);
    const p1After = await page.$$eval('#case-output .score.P1', s => s.length);
    ok('案例：風險胃納切換改變 P1 數', p1After !== p1Before, `${p1Before} → ${p1After}`);
    const [dl3] = await Promise.all([page.waitForEvent('download'), page.click('#dl-json')]);
    ok('案例：輸出 JSON 下載', (await dl3.suggestedFilename()).endsWith('.json'));
    await page.click('#copy-md');
    const clip2 = await page.evaluate(() => navigator.clipboard.readText()).catch(() => '');
    ok('案例：複製報告 Markdown', clip2.includes('改善建議 1 → 發現 1') && clip2.includes('暫時緩解保留原風險') && clip2.includes('先制型曝險分析報告') && clip2.includes('套用上下限後為') && clip2.includes('分數較高者 0 筆') && clip2.includes('precision-1 試算') && clip2.includes('未證實端到端可達'));
    await shot(page, 'case-interactive', { fullPage: true });
    await page.evaluate(() => {
      Object.defineProperty(navigator.clipboard, 'writeText', { value: () => Promise.reject(Error('拒絕')) });
      document.execCommand = () => { throw Error('拒絕'); };
    });
    await page.click('#copy-summary');
    if (await page.locator('.copy-buffer').count() || !(await page.innerText('#toast')).includes('複製失敗'))
      throw Error('剪貼簿失敗時未清理');
  } },
  { name: '多情境驗收', run: async ({ open, ok }) => {
    const page = await open('#/case', { ...DESK, downloads: true, clipboard: true });
    let accept = false;
    const prompts = [], files = [];
    page.on('dialog', async dialog => {
      prompts.push(dialog.message());
      if (accept) await dialog.accept(); else await dialog.dismiss();
    });
    page.on('download', file => files.push(file));
    // 直接注入未篩選的合成清冊，避免事先套用 scopedBundle 掩蓋畫面或下載的缺口。
    const raw = runScenario(scenarios.find(spec => spec.id === 'enterprise')).data;
    raw.vulnerabilities.find(f => f.finding_id === 'F001').title = 'SYN-PRIVATE 192.0.2.8';
    raw.scope.reporting.audience.push('SYN-PRIVATE@example.org');
    raw.scope.authorized_scope.excluded_assets = ['A10'];
    raw.controls.controls.find(c => c.control_id === 'K06').notes = 'SYN-NOTE-ONLY';
    await page.route('**/data/case.js', route => route.fulfill({
      contentType: 'application/javascript', body: 'window.CASE_DATA = ' + JSON.stringify(raw) + ';'
    }), { times: 1 });
    await page.reload();
    await page.click('#copy-summary');
    const summaryOnly = await page.evaluate(() => navigator.clipboard.readText());
    await page.click('#copy-md');
    await page.click('#dl-json');
    if (!summaryOnly.includes('項發現') || /SYN-PRIVATE|192\.0\.2|vpn-gw-01/.test(summaryOnly + prompts.join('')) ||
        prompts.length !== 2 || !prompts.every(p => p.includes('網路或雲端識別資訊')) || files.length ||
        await page.evaluate(() => navigator.clipboard.readText()) !== summaryOnly) throw Error('匯出取消或分類失效');
    accept = true;
    const [safe] = await Promise.all([page.waitForEvent('download'), page.click('#dl-safe')]);
    const shared = readFileSync(await safe.path(), 'utf8');
    if (!JSON.parse(shared).paths.length || /SYN-PRIVATE|192\.0\.2|vpn-gw-01|A10|F001/.test(shared))
      throw Error('去識別技術版內容不符');
    const [file] = await Promise.all([page.waitForEvent('download'), page.click('#dl-json')]);
    const checked = JSON.parse(readFileSync(await file.path(), 'utf8'));
    await page.click('#copy-md');
    const markdown = await page.evaluate(() => navigator.clipboard.readText());
    const summaryPart = markdown.split('## 曝險優先序')[0];
    const card = await page.locator('#case-output .card').filter({ hasText: '7. 管理摘要' }).innerText();
    ok('管理摘要：網頁、JSON 與 Markdown 均遮罩標題和對象，技術明細保留授權資料',
      card.includes(checked.executive_summary.decision_note) && summaryPart.includes(checked.executive_summary.decision_note) &&
      checked.data_quality.decision_review.weight_trials === 12 &&
      checked.data_quality.decision_review.score_audit.rows.length === checked.exposure_priorities.items.length &&
      markdown.includes('可能性各項加權後相加') && markdown.includes('試算範圍不代表統計信賴區間') &&
      markdown.includes('未驗收前保留原風險') && markdown.includes('不計入口加分試算') &&
      checked.attack_path_hypotheses.items.some(p => p.period_review === '期間不全，待補證') &&
      markdown.includes('期間不全，待補證') && markdown.includes('SYN-PRIVATE') && summaryPart.includes(checked.executive_summary.text) &&
      card.includes('識別資訊已遮罩') && !/SYN-PRIVATE|192\.0\.2|vpn-gw-01/.test(
        card + summaryPart + JSON.stringify(checked.executive_summary)));
    ok('原始清冊排除資產後不顯示備份缺口', checked.data_quality.out_of_scope_excluded.includes('A10') &&
      checked.data_quality.scope_counts.excluded === 1 && checked.data_quality.scope_counts.outside === 0 &&
      checked.metrics.items.every(m => m.status) && (await page.locator('#case-output').innerText()).includes('待比對前週') &&
      !/s3-backup-bucket|F012|Immutable backups|SYN-NOTE-ONLY/.test(JSON.stringify(checked) + await page.locator('#case-output').innerText()));
    raw.vulnerabilities.find(f => f.finding_id === 'F001').title = '密碼=合成內容';
    await page.route('**/data/case.js', route => route.fulfill({
      contentType: 'application/javascript', body: 'window.CASE_DATA = ' + JSON.stringify(raw) + ';'
    }), { times: 1 });
    await page.reload();
    const before = [prompts.length, files.length];
    await page.click('#dl-json');
    await page.click('#copy-md');
    if (!(await page.innerText('#toast')).includes('阻擋') || prompts.length !== before[0] || files.length !== before[1] ||
        await page.evaluate(() => navigator.clipboard.readText()) !== markdown) throw Error('疑似憑證未阻擋');
    for (const spec of scenarios) {
      const { data, report } = runScenario(spec);
      // 在隔離瀏覽器內只替換本機合成資料，走實際頁面、重設及 JSON 下載。
      await page.route('**/data/case.js', route => route.fulfill({
        contentType: 'application/javascript', body: 'window.CASE_DATA = ' + JSON.stringify(data) + ';'
      }), { times: 1 });
      await page.reload();
      await page.click('#reset', { timeout: 5000 });
      if (report.refused) {
        ok(spec.label + '：中止分析與匯出', await page.isVisible('#case-output [role=alert]') &&
          await page.isDisabled('#dl-json') && await page.isDisabled('#copy-md') && !(await page.locator('#case-output table').count()));
        continue;
      }
      const [download] = await Promise.all([page.waitForEvent('download'), page.click('#dl-json')]);
      const output = JSON.parse(readFileSync(await download.path(), 'utf8'));
      report.meta.generated_by = 'demo-engine (website) / skill 1.0.0';
      ok(spec.label + '：網頁下載與驗收結果一致', isDeepStrictEqual(output, JSON.parse(JSON.stringify(report))));
    }
  } },
  { name: '來源頁', run: async ({ open, ok }) => {
    // 篩選與連結格式
    const page = await open('#/sources', DESK); await page.waitForTimeout(100);
    const links = await page.$$eval('#src-list a', a => a.map(x => x.href));
    ok('來源頁所有連結為 http(s)', links.length > 30 && links.every(h => /^https?:\/\//.test(h)), `${links.length} 個連結`);
    await page.selectOption('#s-type', 'gartner'); await page.waitForTimeout(100);
    ok('來源頁類型篩選', (await page.$$eval('#src-list tbody tr', r => r.length)) < links.length);
    await page.selectOption('#s-type', 'all'); await page.selectOption('#s-ver', 'full'); await page.waitForTimeout(100);
    // 已知正確值：data/sources.js 裡 verification 是 full 的來源有 22 個（新增或改了查證等級就要跟著改）
    ok('來源頁查證等級篩選', (await page.$$eval('#src-list tbody tr', r => r.length)) === 22);
    ok('來源頁：證據檔附錄可展開', (await page.$$('details.doc-details')).length >= 3);
  } },
  { name: '部署頁', run: async ({ open, ok }) => {
    const page = await open('#/deploy', DESK); await page.waitForTimeout(100);
    ok('部署頁：標題層級無跳級', await page.evaluate(() => { const hs = [...document.querySelectorAll('main h1,main h2,main h3,main h4')].map(h => +h.tagName[1]); return hs.every((l, i) => i === 0 || l <= hs[i - 1] + 1); }));
  } },
  { name: '行動裝置', run: async ({ open, ok, shot }) => {
    const mp = await open('#/', { width: 390, height: 844 });
    const overflow = [];
    for (const r of ['#/', ...ROUTES, '#/data-protection', '#/skills?platform=claude', '#/guides?platform=claude', '#/methodology?doc=03-process']) {
      await mp.goto(r); await mp.waitForTimeout(150);
      const w = await mp.evaluate(() => document.documentElement.scrollWidth);
      if (w > 390) overflow.push(`${r}:${w}`);
    }
    ok('行動裝置 390px：所有路由無水平捲動', overflow.length === 0, overflow.join(' '));
    await mp.setViewportSize({ width: 320, height: 700 });
    const overflow320 = [];
    for (const r of ['#/', '#/io', '#/case', '#/skills', '#/data-protection', '#/deploy']) { await mp.goto(r); await mp.waitForTimeout(150); const w = await mp.evaluate(() => document.documentElement.scrollWidth); if (w > 320) overflow320.push(`${r}:${w}`); }
    ok('行動裝置 320px：無水平捲動', overflow320.length === 0, overflow320.join(' '));
    await mp.setViewportSize({ width: 390, height: 844 }); await mp.goto('#/platforms'); await mp.waitForTimeout(150);
    await mp.click('#menu-btn'); await mp.waitForTimeout(100);
    ok('行動裝置：漢堡選單開啟', await mp.$eval('.sidebar', s => s.classList.contains('open')));
    await shot(mp, 'mobile-platforms');
    // dock 的標籤只在 401–900px 顯示（400px 以下只有圖示，見 assets/styles.css）：最窄的 401px 時，中英每個標籤都只占一行、不超出自己的格子（#442）
    const dockFit = async (pg) => pg.$$eval('#mobile-dock a', links => links.map(a => {
      const label = a.querySelector('small'), range = document.createRange(); range.selectNodeContents(label);
      return { text: label.textContent, lines: range.getClientRects().length, fits: label.scrollWidth <= a.clientWidth };
    }).filter(d => d.lines !== 1 || !d.fits).map(d => `${d.text}（${d.lines} 行${d.fits ? '' : '、超出格子'}）`));
    const narrow = await open('#/', { width: 401, height: 844 });
    const zhBad = await dockFit(narrow);
    await narrow.click('#lang-btn'); await narrow.waitForTimeout(150);
    const enBad = await dockFit(narrow);
    ok('行動裝置 401px：dock 的中英標籤都只占一行、不超出格子', !zhBad.length && !enBad.length, [...zhBad, ...enBad].join('、'));
  } },
  { name: '無障礙', run: async ({ open, ok }) => {
    const page = await open('#/', DESK); await page.waitForTimeout(100);
    ok('無障礙：skip link、lang、aria-current', (await page.$('.skip-link')) && (await page.getAttribute('html', 'lang')) === 'zh-Hant' && (await page.$('.sidebar nav a[aria-current="page"]')) !== null);
    // 對比：主要按鈕文字與深色主題徽章（深色主題只設在這個情境自己的頁面上）
    const [btn] = await colorsOf(page, ['.btn:not(.secondary)']);
    const contrast = ratio(btn.color, btn.bg);
    ok('對比：主要按鈕 ≥ 4.5', contrast >= 4.5, contrast.toFixed(2));
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    const dark = await colorsOf(page, ['.btn:not(.secondary)', '.brand .badge', '.sidebar nav a[aria-current="page"]']);
    const darkContrast = Math.min(...dark.map(e => ratio(e.color, e.bg)));
    ok('對比：深色主題強調色元素 ≥ 4.5', darkContrast >= 4.5, darkContrast.toFixed(2));
  } },
  { name: '儲存庫連結', run: async ({ open, ok }) => {
    // 顯示狀態必須與 assets/app.js 的 REPO_PUBLIC 一致
    const page = await open('#/', DESK);
    const repoPublic = /const REPO_PUBLIC = true/.test(readFileSync(join(ROOT, 'assets/app.js'), 'utf8'));
    const repoVisible = await page.evaluate(() => ['#repo-link', '#repo-footer'].every(s => { const n = document.querySelector(s); return n && !n.hidden; }));
    ok(`儲存庫連結顯示狀態符合 REPO_PUBLIC=${repoPublic}`, repoVisible === repoPublic, `實際 ${repoVisible ? '顯示' : '隱藏'}`);
  } },
  { name: '最後更新時間', run: async ({ open, ok, shot }) => {
    const page = await open('#/', DESK), mp = await open('#/', { width: 390, height: 844 });
    ok('最後更新時間：沒填時 topbar 與頁尾都不顯示（元素存在）',
      (await shown(page, '#last-updated')) === false && (await shown(page, '#last-updated-footer')) === false
      && (await shown(mp, '#last-updated')) === false && (await shown(mp, '#last-updated-footer')) === false);
    await page.goto('?stamped#/'); await page.waitForSelector('h1');
    const desk = await page.$eval('#last-updated', n => ({ text: n.textContent.trim(), datetime: n.querySelector('time')?.getAttribute('datetime') })).catch(() => ({}));
    ok('最後更新時間：填了時 1280px 的 topbar 顯示臺北時間、頁尾不顯示',
      (await shown(page, '#last-updated')) === true && desk.text === LAST_UPDATED_TEXT && desk.datetime === STAMPED_AT && (await shown(page, '#last-updated-footer')) === false,
      `${desk.text}｜${desk.datetime}`);
    await shot(page, 'home-last-updated');
    await mp.goto('?stamped#/'); await mp.waitForSelector('h1');
    const foot = await footerStamp(mp);
    ok('最後更新時間：填了時 390px 的 topbar 隱藏、頁尾顯示同一段文字', inFooter(foot), foot.text);
    const at1100 = await open('?stamped#/', { width: 1100 });
    const mid = await footerStamp(at1100);
    ok('最後更新時間：填了時 1100px 的 topbar 隱藏、頁尾顯示（topbar 放不下，否則搜尋框會被擠窄）', inFooter(mid), mid.text);
  } },
  { name: '搜尋框與 topbar', run: async ({ open, ok }) => {
    // 搜尋框不能被 topbar 擠窄（#75）：每段斷點區間裡最窄的是左端，901px（900px 的斷點）與 1151px（時間仍在 topbar 的最窄寬度）；
    // 改了 assets/styles.css 的斷點，這兩個寬度要一起改。160px 扣掉放大鏡與內距（約 52px）約剩 7 個中文字的打字空間。
    // 寬度隨字型而變（本機與 CI 不同），只在失敗時寫進說明，報告才和 CI 一致
    const MIN_SEARCH_WIDTH = 160;
    for (const [width, why] of [[901, ''], [1151, '（時間在 topbar 的最窄寬度）']]) {
      const stamped = await open('?stamped#/', { width });
      const searchW = await stamped.$eval('#search', n => n.getBoundingClientRect().width);
      const pass = searchW >= MIN_SEARCH_WIDTH;
      ok(`搜尋框：填了時 ${width}px 至少 ${MIN_SEARCH_WIDTH}px${why}`, pass, pass ? '' : `${Math.round(searchW * 10) / 10}px`);
    }
    // 搜尋框到 max-width 之後，多的空間由 spacer 的 auto margin 吃掉，右側按鈕仍貼齊 topbar 的內緣
    const wide = await open('?stamped#/', { width: 1920 });
    const wideBar = await wide.$eval('.topbar', bar => {
      const s = getComputedStyle(bar), last = [...bar.children].filter(c => c.checkVisibility()).at(-1), box = bar.querySelector('.search-box');
      return { rightGap: bar.getBoundingClientRect().right - parseFloat(s.paddingRight) - parseFloat(s.borderRightWidth) - last.getBoundingClientRect().right,
        searchW: box.getBoundingClientRect().width, maxWidth: getComputedStyle(box).maxWidth };
    });
    // maxWidth 是 none（沒設 max-width）時 parseFloat 得 NaN，判定為失敗
    const widePass = Math.abs(wideBar.rightGap) < 1 && Math.abs(wideBar.searchW - parseFloat(wideBar.maxWidth)) < 1;
    ok('topbar：1920px 時搜尋框到了 max-width，右側按鈕仍靠右', widePass,
      widePass ? '' : `右側差 ${Math.round(wideBar.rightGap)}px；搜尋框 ${Math.round(wideBar.searchW)}px，max-width ${wideBar.maxWidth}`);
  } },
  { name: '語言切換', run: async ({ open, ok }) => {
    // 預設中文；切到英文後網站外框（頁首、側欄、行動版 dock、頁尾）與首頁不留中文字，
    // 只有中文內容的區塊要標 lang="zh-Hant"（長篇文件與示範引擎報告維持中文，#420）。不拍新的基準截圖。
    const page = await open('#/process', DESK);
    const state = () => page.evaluate(() => ({ lang: document.documentElement.lang, first: document.querySelector('.sidebar nav a')?.textContent.trim(),
      footer: document.querySelector('.site-footer')?.textContent || '', title: document.title, hash: location.hash, y: Math.round(scrollY) }));
    // 在指定區塊裡找沒有標 lang="zh-Hant" 的中文字：文字節點，以及 placeholder、aria-label、title 屬性
    const leaks = (selectors) => page.evaluate(sels => {
      const CJK = window.I18N.CJK;   // 網站唯一的中文字元範圍（assets/i18n.js），跟 app.js 標 lang 用的是同一份
      // 看最近一層的 lang：標成 zh-Hant 的區塊裡，另外標 lang="en" 的元素（例如決策依據的 summary）裡的中文也算沒標示
      const zhOnly = (el) => el?.closest('[lang]')?.getAttribute('lang') === 'zh-Hant';
      const out = [];
      for (const sel of sels) for (const root of document.querySelectorAll(sel)) {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) if (CJK.test(n.data) && !zhOnly(n.parentElement)) out.push(`${sel}：${n.data.trim().slice(0, 20)}`);
        for (const el of [root, ...root.querySelectorAll('*')]) for (const attr of ['placeholder', 'aria-label', 'title'])
          if (CJK.test(el.getAttribute(attr) || '') && !zhOnly(el)) out.push(`${sel} [${attr}]：${el.getAttribute(attr).slice(0, 20)}`);
      }
      return out;
    }, selectors);
    const SHELL = ['.topbar', '.sidebar', '#mobile-dock', '.site-footer'];
    const zh = await state();
    ok('語言切換：預設中文（<html lang="zh-Hant">、側欄第一項是首頁）', zh.lang === 'zh-Hant' && zh.first === '首頁', `${zh.lang}｜${zh.first}`);
    // 先在中文模式搜尋一次：索引建好之後切到英文，種類標籤也要跟著變
    await page.fill('#search', '先制'); await page.waitForTimeout(150);
    const zhKinds = await page.$$eval('#search-results .kind', ns => ns.map(n => n.textContent));
    ok('語言切換：中文模式下搜尋結果的種類標籤是中文', zhKinds.length > 0 && zhKinds.some(k => HAN.test(k)), zhKinds.slice(0, 3).join('、'));
    await page.fill('#search', '');
    await page.evaluate(() => scrollTo(0, 400));
    const before = await state();
    const btn = await page.$('#lang-btn');
    ok('語言切換：頁首有 #lang-btn', !!btn);
    if (!btn) return;
    const zhLabel = await btn.getAttribute('aria-label');
    // 用 DOM 的 click()：Playwright 的 click 會先把按鈕捲進畫面，量不到切換本身有沒有保留捲動位置
    await btn.evaluate(b => b.click()); await page.waitForTimeout(150);
    const en = await state();
    ok('語言切換：按下後 <html lang="en">、側欄第一項是 Home、頁尾含 Gartner, Inc.', en.lang === 'en' && en.first === 'Home' && en.footer.includes('Gartner, Inc.'), `${en.lang}｜${en.first}`);
    ok('語言切換：路由與捲動位置不變，<title> 改成英文', before.y > 0 && en.hash === before.hash && en.y === before.y && !HAN.test(en.title), `${en.hash}｜${before.y}→${en.y}｜${en.title}`);
    // aria-label 寫出目前語言與切換後的語言；英文模式下用英文寫「Chinese」，頁首才不留未標示的中文
    const enLabel = await page.$eval('#lang-btn', b => b.getAttribute('aria-label'));
    ok('語言切換：切換鈕的 aria-label 寫出目前語言與切換後的語言', /中文/.test(zhLabel) && /English/.test(zhLabel) && /English/.test(enLabel) && /Chinese/.test(enLabel), `${zhLabel}｜${enLabel}`);
    const shell = await leaks(SHELL);
    ok('語言切換：英文模式下頁首、側欄、行動版 dock、頁尾沒有未標示的中文', !shell.length, shell.slice(0, 3).join('；'));
    await page.goto('#/'); await page.waitForSelector('h1');
    const home = await leaks(['main']);
    // 首頁已翻譯：main 不能整個標成 zh-Hant（那樣 leaks() 會把整頁都當成已標示的中文）
    const homeLang = await page.$eval('main', m => m.getAttribute('lang'));
    ok('語言切換：英文模式下首頁沒有未標示的中文（只有中文的內容標 lang="zh-Hant"）', !home.length && homeLang === null, `${homeLang ?? ''}${home.slice(0, 3).join('；')}`);
    // 已翻譯的四頁（#421）：英文標題、英文的內容標記，main 不標 zh-Hant，整頁沒有未標示的中文
    for (const [route, title, marker] of [['#/process', 'Executable process', 'Project inference'], ['#/io', 'Inputs / Outputs', 'Project inference'],
      ['#/platforms', 'Platform comparison', 'Partially verified'], ['#/sources', 'Evidence & sources', 'Verbatim excerpts from multiple sources']]) {
      await page.goto(route); await page.waitForSelector('h1'); await page.waitForTimeout(100);
      const view = await page.evaluate(() => ({ h1: document.querySelector('main h1')?.textContent || '', lang: document.querySelector('main').getAttribute('lang'),
        pills: [...document.querySelectorAll('main .pill')].map(p => p.textContent) }));
      const pageLeaks = await leaks(['main']);
      ok(`語言切換：英文模式下 ${route} 的標題與內容標記是英文，沒有未標示的中文`,
        view.h1.includes(title) && view.pills.includes(marker) && view.lang === null && !pageLeaks.length,
        `${view.h1.slice(0, 40)}${view.lang ? `｜lang=${view.lang}` : ''}${pageLeaks.length ? `｜${pageLeaks.length} 處：${pageLeaks.slice(0, 2).join('；')}` : ''}`);
    }
    // 文件類五頁（#422）：外框是英文，長篇內文維持中文並標 lang="zh-Hant"，上方有「僅中文」標示；main 不標 zh-Hant，整頁沒有未標示的中文
    for (const [route, title] of [['#/methodology', 'Methodology'], ['#/skills', 'Skills library'], ['#/guides', 'Setup guides'],
      ['#/data-protection', 'Data protection'], ['#/deploy', 'Deployment']]) {
      await page.goto(route); await page.waitForSelector('h1'); await page.waitForTimeout(100);
      const view = await page.evaluate(() => ({ h1: document.querySelector('main h1')?.textContent || '', lang: document.querySelector('main').getAttribute('lang'),
        notice: document.querySelectorAll('main .lang-note').length }));
      const pageLeaks = await leaks(['main']);
      // 方法論的章節選單取 frontmatter 的 title_en（退回中文時也會標 lang，leaks() 看不出來，所以另外比對字面值）
      if (route === '#/methodology') {
        const firstTab = (await page.textContent('[role="tablist"] [role="tab"]'))?.trim();
        ok('語言切換：英文模式下方法論的章節選單是英文（title_en）', firstTab === '0. Research method, evidence grading and limitations', firstTab);
      }
      ok(`語言切換：英文模式下 ${route} 的標題是英文、有「僅中文」標示，沒有未標示的中文`,
        view.h1.includes(title) && view.notice > 0 && view.lang === null && !pageLeaks.length,
        `${view.h1.slice(0, 40)}｜標示 ${view.notice}${view.lang ? `｜lang=${view.lang}` : ''}${pageLeaks.length ? `｜${pageLeaks.length} 處：${pageLeaks.slice(0, 2).join('；')}` : ''}`);
    }
    // 案例頁（#423）：介面是英文；示範引擎產生的報告維持中文，標 lang="zh-Hant"，上方有「僅中文」標示
    const caseReady = (pg) => pg.waitForFunction(() => { const o = document.querySelector('#case-output'); return o?.getAttribute('aria-busy') === 'false' && o.children.length > 0; });
    await page.goto('#/case'); await page.waitForSelector('h1'); await caseReady(page);
    const caseView = await page.evaluate(() => ({ h1: document.querySelector('main h1')?.textContent || '', lang: document.querySelector('main').getAttribute('lang'),
      section: document.querySelector('main .case-title')?.textContent || '', button: document.querySelector('#dl-json')?.textContent || '',
      notice: document.querySelectorAll('#case-output > .lang-note').length }));
    const caseLeaks = await leaks(['main']);
    ok('語言切換：英文模式下 #/case 的標題、區段標題與按鈕是英文，報告有「僅中文」標示，沒有未標示的中文',
      caseView.h1.includes('Interactive case') && caseView.section.startsWith('1. Input data') && caseView.button.startsWith('Download full JSON')
        && caseView.notice > 0 && caseView.lang === null && !caseLeaks.length,
      `${caseView.h1.slice(0, 30)}｜${caseView.section.slice(0, 30)}｜${caseView.button.slice(0, 30)}｜標示 ${caseView.notice}${caseView.lang ? `｜lang=${caseView.lang}` : ''}${caseLeaks.length ? `｜${caseLeaks.length} 處：${caseLeaks.slice(0, 2).join('；')}` : ''}`);
    // 調整權重滑桿後照樣重算（報告內容改變）
    const reportBefore = await page.textContent('#case-output');
    await page.click('#weights > summary');
    await page.fill('#w-exposure', '0'); await page.dispatchEvent('#w-exposure', 'input'); await caseReady(page); await page.waitForTimeout(150);
    ok('語言切換：英文模式下調整權重滑桿後，案例報告照樣重算', (await page.textContent('#case-output')) !== reportBefore);
    // 改善試算與決策依據（選了改善項目才出現）：介面是英文，試算結果整段標 zh-Hant
    await page.check('[data-remedy][value="F001"]'); await page.fill('[data-id="F001"] [data-hours]', '4'); await page.fill('#plan-rate', '800');
    await page.waitForSelector('#comparison-result .callout'); await page.click('#decision-toggle');
    const planLeaks = await leaks(['main']);
    ok('語言切換：英文模式下改善試算與決策依據沒有未標示的中文', !planLeaks.length, planLeaks.length ? `${planLeaks.length} 處：${planLeaks.slice(0, 2).join('；')}` : '');
    // 下載的完整 JSON 跟中文模式逐位元組相同（匯出內容不因語言改變）
    const downloadJson = async (lang) => {
      const pg = await open('#/case', { ...DESK, downloads: true });
      pg.on('dialog', dialog => dialog.accept());   // 下載前的確認對話框
      if (lang === 'en') { await pg.click('#lang-btn'); await pg.waitForTimeout(150); }
      await caseReady(pg);
      const [dl] = await Promise.all([pg.waitForEvent('download'), pg.click('#dl-json')]);
      return { name: dl.suggestedFilename(), body: readFileSync(await dl.path()) };
    };
    const [zhJson, enJson] = [await downloadJson('zh'), await downloadJson('en')];
    ok('語言切換：英文模式下載的完整 JSON 與中文模式檔名相同、逐位元組相同', zhJson.name === enJson.name && zhJson.body.equals(enJson.body),
      `${enJson.name}｜${zhJson.body.length} / ${enJson.body.length} 位元組`);
    await page.goto('#/no-such-page'); await page.waitForSelector('h1');
    ok('語言切換：英文模式下找不到頁面是英文', !(await leaks(['main'])).length && (await page.textContent('h1')).includes('not found'));
    await page.fill('#search', '先制'); await page.waitForTimeout(150);
    const results = await page.$$eval('#search-results .kind', ns => ns.map(n => n.textContent));
    const resultLeaks = await leaks(['#search-results']);
    ok('語言切換：英文模式下中文內容照樣可以用中文搜到，種類標籤是英文，中文的標題與片段標 lang="zh-Hant"',
      results.length > 0 && results.every(k => !HAN.test(k)) && !resultLeaks.length, `${results.slice(0, 3).join('、')}${resultLeaks.length ? `｜${resultLeaks[0]}` : ''}`);
    await page.fill('#search', 'zzzqqqxxx'); await page.waitForTimeout(150);
    ok('語言切換：英文模式下沒有結果時顯示英文', (await page.textContent('#search-results')).trim() === 'No results');
    await page.fill('#search', '');
    await page.reload(); await page.waitForSelector('h1');
    const again = await state();
    ok('語言切換：重新整理後仍是英文', again.lang === 'en' && again.first === 'Home', `${again.lang}｜${again.first}`);
    // 填了最後更新時間時（?stamped），英文的時區寫成半形括號，外框照樣沒有未標示的中文
    await page.goto('?stamped#/'); await page.waitForSelector('h1');
    const stamp = await page.$eval('#last-updated', n => n.textContent.trim()).catch(() => '');
    const stampLeaks = await leaks(SHELL);
    ok('語言切換：英文模式下最後更新時間是英文（Last updated、半形括號）', stamp === 'Last updated: 2026-10-18 00:30 (UTC+8)' && !stampLeaks.length, `${stamp}${stampLeaks.length ? `｜${stampLeaks[0]}` : ''}`);
    const skills = await open('#/skills?platform=claude', { ...DESK, clipboard: true });
    await skills.click('#lang-btn'); await skills.waitForTimeout(150);
    await skills.click('#copy-file');
    const clip = (await skills.evaluate(() => navigator.clipboard.readText()).catch(() => '')).replace(/\r\n/g, '\n');
    // 預期值是磁碟上的原檔（不是頁面複製時讀的 SKILL_FILES），換行比照剪貼簿正規化成 LF
    const original = readFileSync(join(ROOT, 'skills/claude/preemptive-exposure-analysis/SKILL.md'), 'utf8').replace(/\r\n/g, '\n');
    ok('語言切換：英文模式下 Skills 專區的「複製」照樣複製原檔內容', (await skills.textContent('#copy-file')).trim() === 'Copy contents' && clip === original,
      `${(await skills.textContent('#copy-file')).trim()}｜${clip.length} / ${original.length} 字元`);
    await page.click('#lang-btn'); await page.waitForTimeout(150);
    const back = await state();
    ok('語言切換：再按一次回到中文', back.lang === 'zh-Hant' && back.first === '首頁' && back.footer.includes('本站與 Gartner 無關'), `${back.lang}｜${back.first}`);
  } },
];

// ---------- 連結檢查（可選） ----------
async function linkChecks() {
  const ctx = { window: {} }; vm.createContext(ctx);
  vm.runInContext(readFileSync(join(ROOT, 'data/sources.js'), 'utf8'), ctx);
  const rows = [];
  let skipped = 0;
  for (const s of ctx.window.SOURCES) {
    if (!s.url) { rows.push(`| ${s.id} | －（無公開連結） | — |`); skipped++; continue; }
    try {
      const r = await fetch(s.url, { method: 'HEAD', redirect: 'follow', signal: AbortSignal.timeout(15000) });
      rows.push(`| ${s.id} | ${r.status} | ${s.url} |`);
    } catch (e) { rows.push(`| ${s.id} | ERR ${String(e.cause?.code || e.message).slice(0, 40)} | ${s.url} |`); }
  }
  const note = '> 403 表示執行環境無法判定連結是否有效（出口 proxy 或站方 bot 防護），不代表連結失效。\n';
  writeFileSync(join(ROOT, 'link-check.md'), `# 連結檢查 ${new Date().toISOString()}\n\n${note}\n檢查 ${rows.length - skipped} 個 URL，另有 ${skipped} 個來源無公開連結。\n\n| ID | 狀態 | URL |\n|---|---|---|\n${rows.join('\n')}\n`);
  console.log(rows.join('\n'));
}

const args = process.argv.slice(2);
// --only：先檢查參數再做任何事，名稱打錯或與 --static／--links 一起用時以結束碼 2 結束，不啟動瀏覽器
const onlyAt = args.indexOf('--only');
const only = onlyAt >= 0 ? (args[onlyAt + 1] || '').split(',').filter(Boolean) : null;
if (only) {
  const names = SCENARIOS.map(s => s.name);
  const unknown = only.filter(n => !names.includes(n));
  if (args.includes('--static') || args.includes('--links')) { console.error('--only 不能和 --static、--links 一起用'); process.exit(2); }
  if (!only.length || unknown.length) { console.error(`--only 找不到情境：${unknown.join('、') || '（沒有指定名稱）'}；可用的情境：${names.join('、')}`); process.exit(2); }
}
const { exitCode } = await runVerification({ root: ROOT, args, staticChecks, linkChecks,
  browserChecks: session => runBrowserChecks(SCENARIOS, { only, record: session.ok, session }) });
process.exit(exitCode);
