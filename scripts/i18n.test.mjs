// i18n.test.mjs — 介面字串表（assets/i18n.js）：中英 key 一致、沒有空值、缺 key 丟錯、語言的讀寫與「僅中文」標示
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

test('行動版 dock 的短標籤：每個都是完整的 2 字詞（或對應的英文單字），不是導覽名稱截斷的結果（#442）', () => {
  const { STRINGS } = load().I18N;
  const dock = (lang) => ['home', 'process', 'skills', 'case', 'sources'].map(k => STRINGS[lang][`dock.${k}`]);
  assert.deepEqual(dock('zh'), ['首頁', '流程', 'Skills', '案例', '來源']);
  assert.deepEqual(dock('en'), ['Home', 'Process', 'Skills', 'Case', 'Sources']);
});
