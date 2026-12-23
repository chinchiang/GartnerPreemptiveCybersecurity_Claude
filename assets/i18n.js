/* 介面字串表：網站介面字串的唯一來源（single source of truth），app.js、index.html、404.html 都從這裡取字串，不另寫一份英文。
   預設中文、不跟隨瀏覽器語言、網址不帶語言；使用者的選擇存在 localStorage 的 lang，讀寫失敗時照主題切換的作法略過（只在這一頁生效）。
   長篇文件與示範引擎報告維持中文：英文模式下以 chineseOnly() 標示。改了介面字串時，zh 與 en 一起改（scripts/i18n.test.mjs 檢查 key 與變數一致）。 */
(function () {
  const STRINGS = Object.freeze({
    zh: Object.freeze({
      'nav.home': '首頁',
      'toast.download': '已開始下載 {name}',
      'notice.chineseOnly': '此頁內容僅提供中文。',
    }),
    en: Object.freeze({
      'nav.home': 'Home',
      'toast.download': 'Download started: {name}',
      'notice.chineseOnly': 'This page is available in Chinese only.',
    }),
  });
  // <html lang> 的值：介面的 zh 是正體中文
  const HTML_LANG = { zh: 'zh-Hant', en: 'en' };
  const isLang = (value) => Object.hasOwn(STRINGS, value);

  let lang = 'zh';
  try { const saved = localStorage.getItem('lang'); if (isLang(saved)) lang = saved; } catch { }

  function getLang() { return lang; }

  function htmlLang() { return HTML_LANG[lang]; }

  function setLang(next) {
    if (!isLang(next)) throw new Error(`不支援的語言：${next}`);
    lang = next;
    try { localStorage.setItem('lang', next); } catch { }
  }

  /** 取目前語言的字串，{name} 代入 vars 自己的屬性。回傳純文字：放進 HTML 前由呼叫端跳脫。
      缺 key 或缺變數都丟錯，漏翻、漏傳才會被測出來，不會把 key 或 {name} 顯示在畫面上。 */
  function t(key, vars = {}) {
    const value = STRINGS[lang][key];
    if (value === undefined) throw new Error(`缺少介面字串：${key}`);
    return value.replace(/\{(\w+)\}/g, (placeholder, name) => {
      if (!Object.hasOwn(vars, name)) throw new Error(`介面字串 ${key} 缺少變數：${name}`);
      return String(vars[name]);
    });
  }

  /** 英文模式下，只有中文內容的頁面放在內文上方的標示（HTML，字串是常數）；中文模式不需要，回傳空字串。 */
  function chineseOnly() {
    return lang === 'zh' ? '' : `<p class="callout lang-note" lang="en">${t('notice.chineseOnly')}</p>`;
  }

  window.I18N = { STRINGS, getLang, setLang, htmlLang, t, chineseOnly };
})();
