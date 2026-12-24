// i18n.test.mjs — 介面字串表（assets/i18n.js）：中英 key 一致、沒有空值、缺 key 丟錯、語言的讀寫、「僅中文」標示與 dock 短標籤
// assets/i18n.js 是瀏覽器用的 IIFE（掛在 window.I18N），這裡以 vm 載入；localStorage 用假的物件代替。
// 預期值是手寫的字面值（CODING_STANDARDS §2）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const SOURCE = readFileSync(new URL('../assets/i18n.js', import.meta.url), 'utf8');

/** 每次載入一份新的 I18N。saved 是假 localStorage 裡已經存的值；storageFails 為 true 時每個操作都丟錯（例如瀏覽器封鎖儲存）。 */
function load({ saved = {}, storageFails = false } = {}) {
  const store = { ...saved };
  const localStorage = storageFails
    ? { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } }
    : { getItem: (k) => (Object.hasOwn(store, k) ? store[k] : null), setItem: (k, v) => { store[k] = String(v); } };
  const context = { window: {}, localStorage };
  vm.runInNewContext(SOURCE, context);
  return { I18N: context.window.I18N, store };
}

test('zh 與 en 的 key 集合完全相同', () => {
  const { STRINGS } = load().I18N;
  assert.deepEqual(Object.keys(STRINGS.en).sort(), Object.keys(STRINGS.zh).sort());
  assert.ok(Object.keys(STRINGS.zh).length > 0);
});

test('沒有值是空字串（也不是只有空白）', () => {
  const { STRINGS } = load().I18N;
  for (const lang of ['zh', 'en']) {
    for (const [key, value] of Object.entries(STRINGS[lang])) {
      assert.equal(typeof value, 'string', `${lang}.${key}`);
      assert.notEqual(value.trim(), '', `${lang}.${key}`);
    }
  }
});

test('t() 遇到不存在的 key 丟出錯誤，不回傳 key 本身', () => {
  const { I18N } = load();
  assert.throws(() => I18N.t('no.such.key'), /no\.such\.key/);
});

test('t() 第三個參數指定語言：不管目前語言，取那個語言的字串；缺 key、不支援的語言照樣丟錯', () => {
  const { I18N } = load({ saved: { lang: 'en' } });
  assert.equal(I18N.t('nav.home', {}, 'zh'), '首頁');
  assert.equal(I18N.t('toast.download', { name: 'skills.zip' }, 'zh'), '已開始下載 skills.zip');
  assert.equal(I18N.t('nav.home'), 'Home');
  assert.throws(() => I18N.t('no.such.key', {}, 'zh'), /no\.such\.key/);
  assert.throws(() => I18N.t('nav.home', {}, 'fr'), /fr/);
});

test('預設是中文：沒存過、存的值不認得時都是 zh', () => {
  assert.equal(load().I18N.getLang(), 'zh');
  assert.equal(load({ saved: { lang: 'fr' } }).I18N.getLang(), 'zh');
  assert.equal(load().I18N.t('nav.home'), '首頁');
});

test('setLang("en") 存進 localStorage 的 lang，t() 改回英文；重新載入後仍是英文', () => {
  const { I18N, store } = load();
  I18N.setLang('en');
  assert.equal(store.lang, 'en');
  assert.equal(I18N.getLang(), 'en');
  assert.equal(I18N.t('nav.home'), 'Home');
  assert.equal(load({ saved: { lang: 'en' } }).I18N.t('nav.home'), 'Home');
  I18N.setLang('zh');
  assert.equal(store.lang, 'zh');
  assert.equal(I18N.t('nav.home'), '首頁');
});

test('setLang 只收 zh 與 en', () => {
  const { I18N, store } = load();
  assert.throws(() => I18N.setLang('fr'), /fr/);
  assert.equal(store.lang, undefined);
  assert.equal(I18N.getLang(), 'zh');
});

test('localStorage 讀寫丟錯時照主題切換的作法略過：預設中文，切換仍在這一頁生效', () => {
  const { I18N } = load({ storageFails: true });
  assert.equal(I18N.getLang(), 'zh');
  I18N.setLang('en');
  assert.equal(I18N.getLang(), 'en');
  assert.equal(I18N.t('nav.home'), 'Home');
});

test('t() 代入 {name} 這類變數，值照原樣放進去', () => {
  const { I18N } = load({ saved: { lang: 'en' } });
  assert.equal(I18N.t('toast.download', { name: 'skills.zip' }), 'Download started: skills.zip');
  I18N.setLang('zh');
  assert.equal(I18N.t('toast.download', { name: 'skills.zip' }), '已開始下載 skills.zip');
});

test('chineseOnly()：中文模式是空字串；英文模式產生標示，標明英文、說明內容僅提供中文', () => {
  assert.equal(load().I18N.chineseOnly(), '');
  const html = load({ saved: { lang: 'en' } }).I18N.chineseOnly();
  assert.equal(html, '<p class="callout lang-note" lang="en">This page is available in Chinese only.</p>');
});

test('t() 缺少字串要的變數時丟錯，不把 {name} 原樣留在畫面上；原型鏈上的名稱不算有給', () => {
  const { I18N } = load();
  assert.throws(() => I18N.t('toast.download'), /toast\.download.*name/);
  assert.throws(() => I18N.t('toast.download', {}), /toast\.download.*name/);
  assert.throws(() => I18N.t('toast.download', { other: 'x' }), /toast\.download.*name/);
  assert.throws(() => I18N.t('toast.download', Object.create({ name: 'inherited' })), /toast\.download.*name/);
});

test('zh 與 en 同一個 key 用到的變數（{name} 這類）完全相同', () => {
  const { STRINGS } = load().I18N;
  const placeholders = (s) => [...s.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort();
  for (const key of Object.keys(STRINGS.zh)) {
    assert.deepEqual(placeholders(STRINGS.en[key]), placeholders(STRINGS.zh[key]), key);
  }
  assert.deepEqual(placeholders(STRINGS.zh['toast.download']), ['name']);
});

test('htmlLang()：<html lang> 用的語言代碼，中文是 zh-Hant、英文是 en', () => {
  const { I18N } = load();
  assert.equal(I18N.htmlLang(), 'zh-Hant');
  I18N.setLang('en');
  assert.equal(I18N.htmlLang(), 'en');
});

test('行動版 dock 的短標籤：中英五個字面值（#442）', () => {
  const { STRINGS } = load().I18N;
  const dock = (lang) => ['home', 'process', 'skills', 'case', 'sources'].map(k => STRINGS[lang][`dock.${k}`]);
  assert.deepEqual(dock('zh'), ['首頁', '流程', 'Skills', '案例', '來源']);
  assert.deepEqual(dock('en'), ['Home', 'Process', 'Skills', 'Case', 'Sources']);
});

// ---------- 四頁資料的英文欄位（#421）：流程、Inputs／Outputs、平臺比較、證據與來源 ----------
const DATA_FILES = { process: ['PROCESS_STAGES'], io: ['IO_ITEMS'], platforms: ['PLATFORMS'], sources: ['SOURCES', 'TODO_ITEMS'] };
// 中文字元的範圍用字串表的 I18N.CJK（含全形標點，跟瀏覽器情境的 leaks() 同一份）：只有全形標點的欄位也要有英文版
const { CJK } = load().I18N;
// 英文值裡允許出現 CJK 的專有名詞：[檔名.陣列, 項目 id 或序號, 欄位, 允許的原文, 理由]。目前沒有；要加時每一項寫出理由
const CJK_ALLOWED = [];
function loadData(file) {
  const w = {};
  vm.runInNewContext(readFileSync(new URL(`../data/${file}.js`, import.meta.url), 'utf8'), { window: w });
  return w;
}
// 四頁資料的每個項目：callback(item, where)，where 是錯誤訊息用的位置（檔名.陣列[id 或序號]）
function eachItem(callback) {
  for (const [file, arrays] of Object.entries(DATA_FILES)) {
    const w = loadData(file);
    for (const name of arrays) w[name].forEach((item, i) => callback(item, `${file}.${name}[${item.id ?? i}]`, `${file}.${name}`, item.id ?? i));
  }
}
const hasCjk = (v) => (typeof v === 'string' ? CJK.test(v) : Array.isArray(v) && v.some(x => typeof x === 'string' && CJK.test(x)));

test('四頁資料：每個項目凡有中文的欄位，i18n.en 都有同名、同型別、非空的英文值', () => {
  const problems = [];
  eachItem((item, where) => {
    const en = item.i18n?.en;
    for (const [key, value] of Object.entries(item)) {
      if (key === 'i18n' || !hasCjk(value)) continue;
      const v = en?.[key];
      if (typeof value === 'string' ? typeof v !== 'string' || !v.trim()
        : !Array.isArray(v) || v.length !== value.length || v.some(x => typeof x !== 'string' || !x.trim())) problems.push(`${where}.${key}`);
    }
    for (const key of Object.keys(en || {})) if (!(key in item)) problems.push(`${where}.i18n.en.${key}（中文沒有這個欄位）`);
  });
  assert.deepEqual(problems.slice(0, 20), [], `${problems.length} 處缺英文`);
});

test('四頁資料：英文值不含 CJK（只有 CJK_ALLOWED 列出、寫了理由的專有名詞例外）', () => {
  const problems = [];
  eachItem((item, where, array, id) => {
    for (const [key, v] of Object.entries(item.i18n?.en || {})) {
      for (const s of [v].flat()) {
        const allowed = CJK_ALLOWED.filter(a => a[0] === array && a[1] === id && a[2] === key).map(a => a[3]);
        const rest = allowed.reduce((acc, word) => acc.replaceAll(word, ''), String(s));
        if (CJK.test(rest)) problems.push(`${where}.${key}：${String(s).slice(0, 30)}`);
      }
    }
  });
  assert.deepEqual(problems.slice(0, 20), []);
  for (const a of CJK_ALLOWED) assert.ok(a[4] && a[4].trim(), `CJK_ALLOWED ${a.slice(0, 3).join('.')} 要寫理由`);
});

test('四頁資料與查證等級：抽樣的英文值是手寫的字面值', () => {
  const stage = loadData('process').PROCESS_STAGES.find(s => s.id === 's1');
  assert.equal(stage.i18n.en.name, 'Scoping');
  const scope = loadData('io').IO_ITEMS.find(x => x.id === 'i1');
  assert.equal(scope.i18n.en.name, 'Authorized scope and analysis parameters');
  const g1 = loadData('sources').SOURCES.find(s => s.id === 'G1');
  assert.equal(g1.i18n.en.title, 'Gartner Says that in the Age of GenAI, Preemptive Capabilities, not Detection and Response, are the Future of Cybersecurity (press release)');
  const { I18N } = load({ saved: { lang: 'en' } });
  assert.equal(I18N.t('verification.snippet-multi'), 'Verbatim excerpts from multiple sources');
  assert.equal(I18N.t('verification.full'), 'Full text read');
});

test('四頁資料：獨立的說明字串（平臺共通原則、連結檢查說明）也有英文版，而且不含 CJK', () => {
  for (const [file, name] of [['platforms', 'PLATFORM_COMMON'], ['sources', 'LINK_CHECK_NOTE']]) {
    const w = loadData(file);
    const en = w[`${name}_I18N`]?.en;
    assert.equal(typeof en, 'string', `${name}_I18N.en`);
    assert.ok(en.trim(), `${name}_I18N.en 是空的`);
    assert.ok(!CJK.test(en), `${name}_I18N.en 含 CJK`);
    // 條列的項目數要跟中文一樣：漏翻一條時抓得到
    assert.equal(en.split('\n').length, w[name].split('\n').length, `${name} 的行數`);
  }
});

test('I18N.CJK：網站唯一的「中文字元」範圍（漢字、相容漢字、全形標點），app.js、這支測試與瀏覽器情境共用', () => {
  const { CJK } = load().I18N;
  for (const ch of ['中', '㐀', '鿿', '豈', '（', '：', '、', '。', '「']) assert.ok(CJK.test(ch), ch);
  for (const ch of ['a', 'Z', '0', '(', ':', ',', '—', '’', '“', '→', '≤', '×', '…']) assert.ok(!CJK.test(ch), ch);
});

test('I18N.mostlyChinese：漢字占一成以上才算只有中文；空字串、純英文不算', () => {
  const { mostlyChinese } = load().I18N;
  assert.equal(mostlyChinese(''), false);
  assert.equal(mostlyChinese('English only, with (parentheses).'), false);
  assert.equal(mostlyChinese('中文說明'), true);
  assert.equal(mostlyChinese('一' + 'a'.repeat(9)), true);    // 1/10：剛好一成
  assert.equal(mostlyChinese('一' + 'a'.repeat(10)), false);  // 1/11：不到一成
});

test('chineseOnly("section")：文件中只有中文的一個區塊，標示說「這個區塊」而不是整頁', () => {
  assert.equal(load({ saved: { lang: 'en' } }).I18N.chineseOnly('section'), '<p class="callout lang-note" lang="en">This section is available in Chinese only.</p>');
  assert.equal(load().I18N.chineseOnly('section'), '');
});

test('內容標記的英文：推論標成本專案的推論，不寫成 Gartner 的主張（手寫字面值）', () => {
  const { I18N } = load({ saved: { lang: 'en' } });
  assert.deepEqual(['fact', 'third', 'infer', 'rec', 'todo'].map(k => I18N.t(`tag.${k}`)),
    ['Stated by Gartner', 'Other sources', 'Project inference', 'Recommendation', 'To be verified']);
});

// ---------- 研究 8 章的英文章節名稱（#422）：frontmatter 的 title_en、summary_en ----------
test('研究 8 章：frontmatter 都有非空、不含中文字元的 title_en 與 summary_en（內文維持中文）', async () => {
  const { parseFrontmatter } = await import('./frontmatter.mjs');
  const { readdirSync } = await import('node:fs');
  const { CJK } = load().I18N;
  const chapters = readdirSync(new URL('../docs/research/', import.meta.url)).filter(f => /^\d{2}-.+\.md$/.test(f)).sort();
  assert.equal(chapters.length, 8);
  const problems = [], metaOf = {};
  for (const f of chapters) {
    const { meta } = parseFrontmatter(readFileSync(new URL(`../docs/research/${f}`, import.meta.url), 'utf8'));
    metaOf[f] = meta;
    for (const key of ['title_en', 'summary_en']) {
      if (!meta[key] || !meta[key].trim()) problems.push(`${f}：缺 ${key}`);
      else if (CJK.test(meta[key])) problems.push(`${f}：${key} 含中文字元`);
    }
  }
  assert.deepEqual(problems, []);
  assert.equal(metaOf['00-method.md'].title_en, '0. Research method, evidence grading and limitations');
});

test('I18N.notice(html)：英文模式的語言標示元件只有這一份（chineseOnly 與各頁的說明都用它）；中文模式是空字串', () => {
  const en = load({ saved: { lang: 'en' } }).I18N;
  assert.equal(en.notice('Read <a href="#/x">this</a>.'), '<p class="callout lang-note" lang="en">Read <a href="#/x">this</a>.</p>');
  assert.equal(load().I18N.notice('Read this.'), '');
});
