/* Preemptive Cybersecurity Playbook — 單頁應用程式（hash 路由，無框架、無外部相依） */
(function () {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const md = (s, opts) => window.MD.render(s || '', opts).html;
  const inline = (s) => window.MD.inline(s || '');
  const D = {
    research: window.RESEARCH_DOCS || [], guides: window.GUIDE_DOCS || [], skills: window.SKILL_FILES || [], caseData: window.CASE_DATA,
    stages: window.PROCESS_STAGES || [], io: window.IO_ITEMS || [], platforms: window.PLATFORMS || [], sources: window.SOURCES || [], todo: window.TODO_ITEMS || [],
    manifest: window.BUILD_MANIFEST || {}, extra: window.EXTRA_DOCS || {}
  };
  // 儲存庫已於 2026-09-14 轉為公開，因此指向 repo 的連結（topbar 按鈕、頁尾）預設顯示。
  // 若改回 private，把這裡改成 false 即會隱藏——Pages 站點是公開的，指向 private 儲存庫的
  // 連結對訪客一律是 404。預設值放在 HTML（可見），JS 只負責隱藏，這樣 JS 失效時連結仍在。
  const REPO_PUBLIC = true;
  // 平臺名稱照舊；「共用規格」依語言（字串表的 skills.shared）
  const PLATFORM_META = { claude: 'Claude', chatgpt: 'ChatGPT', grok: 'Grok', glm: 'GLM', deepseek: 'DeepSeek', gemini: 'Gemini', get shared() { return tx('skills.shared'); } };
  const PLATFORM_ORDER = ['shared', 'chatgpt', 'claude', 'grok', 'glm', 'deepseek', 'gemini'];
  // 介面字串一律從 assets/i18n.js 的字串表取（tx 回傳純文字，key 以 Html 結尾的除外）
  const tx = (key, vars) => window.I18N.t(key, vars);
  // 內容標記：還沒翻譯的頁面照舊用中文的 TAG；已翻譯的頁面（TRANSLATED_VIEWS）用 tags() 依目前語言產生
  const TAG = { fact: '<span class="pill fact">Gartner 明確陳述</span>', third: '<span class="pill">其他來源</span>', infer: '<span class="pill infer">本專案推論</span>', rec: '<span class="pill rec">建議</span>', todo: '<span class="pill todo">待驗證</span>' };
  const pill = (cls, key) => `<span class="pill${cls ? ` ${cls}` : ''}">${esc(tx(key))}</span>`;
  const tags = () => ({ fact: pill('fact', 'tag.fact'), third: pill('', 'tag.third'), infer: pill('infer', 'tag.infer'), rec: pill('rec', 'tag.rec'), todo: pill('todo', 'tag.todo') });
  // 查證等級 → pill 的 class；標籤在 assets/i18n.js 的 verification.<等級>（verLabelOf）
  const VERIFICATION = { full: 'fact', 'snippet-multi': 'fact', 'snippet-single': 'infer', paraphrase: 'infer', github: 'fact', blocked: 'todo', summary: 'infer', 'user-provided': 'todo' };
  const verLabelOf = (v) => tx(`verification.${v}`);
  // 目前是不是英文介面：語言的判斷都用這一個
  const isEn = () => window.I18N.getLang() === 'en';
  // 資料項目依目前語言取欄位：英文模式疊上 i18n.en（四頁資料）；中文模式原樣
  const localized = (item) => (item && isEn() && item.i18n?.en ? { ...item, ...item.i18n.en } : item);
  // 英文模式下，混有中文段落的文件內文：把含中文的最內層區塊（段落、列表項、表格儲存格、標題、程式碼區塊）標 lang="zh-Hant"。
  // 只看 .doc 裡的內文，不碰 summary：標題由 docDetails 處理，介面字串漏翻時語言切換情境才抓得到
  const BLOCKS = 'p, li, td, th, dt, dd, h1, h2, h3, h4, h5, h6, pre, blockquote';
  const markChinese = (root) => { for (const n of root.querySelectorAll(BLOCKS)) if (window.I18N.CJK.test(n.textContent) && !n.querySelector(BLOCKS)) n.setAttribute('lang', 'zh-Hant'); };
  // 英文模式下只有中文的長篇內文：包一層 lang="zh-Hant"（中文模式原樣輸出，不多包）
  const zhDoc = (html) => (isEn() ? `<div lang="zh-Hant">${html}</div>` : html);
  // 英文模式下只有中文的元素（目錄連結的章節標題、技能包檔案）：加 lang="zh-Hant"；中文模式不加屬性
  const zhAttr = () => (isEn() ? ' lang="zh-Hant"' : '');
  // 英文模式下，報告（標 zh-Hant）裡的介面文字（例如 details 的摘要標籤）：加 lang="en"；中文模式不加屬性
  const enAttr = () => (isEn() ? ' lang="en"' : '');
  // 英文模式下才多包一層 <span lang>（中文模式原樣輸出，DOM 不變）：en 是報告裡的介面文字，zh 是介面裡的報告文字
  const enSpan = (html) => (isEn() ? `<span lang="en">${html}</span>` : html);
  const zhSpan = (html) => (isEn() ? `<span lang="zh-Hant">${html}</span>` : html);
  // 整頁只有中文的長篇內文：英文模式下上方放「僅中文」標示、內文標 lang（中文模式原樣）
  const zhOnlyDoc = (html) => window.I18N.chineseOnly() + zhDoc(html);
  // 有英文版就用英文；英文模式下沒有英文版時退回中文並標 lang；中文模式用中文。回傳跳脫過的 HTML
  const enOrZh = (zh, en) => (!isEn() ? esc(zh) : en ? esc(en) : `<span lang="zh-Hant">${esc(zh)}</span>`);
  const localText = (name) => (isEn() && window[`${name}_I18N`]?.en) || window[name];

  // ---------- 工具 ----------
  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 1800);
  }
  let exportEpoch = 0;
  const pendingUrls = new Set();
  function discardExports() {
    exportEpoch++;
    for (const url of pendingUrls) URL.revokeObjectURL(url);
    pendingUrls.clear();
  }
  async function copyText(text) {
    const epoch = exportEpoch;
    try { await navigator.clipboard.writeText(text); if (epoch === exportEpoch) toast(tx('toast.copied')); }
    catch {
      if (epoch !== exportEpoch) return;
      const ta = document.createElement('textarea'); ta.value = text; ta.setAttribute('aria-hidden', 'true');
      ta.className = 'copy-buffer';
      try {
        document.body.appendChild(ta); ta.select();
        toast(tx(document.execCommand('copy') ? 'toast.copied' : 'toast.copyFailed'));
      } catch { toast(tx('toast.copyFailed')); }
      finally { ta.value = ''; ta.remove(); }
    }
  }
  function download(name, text, type = 'text/plain;charset=utf-8') {
    const blob = new Blob([text], { type });
    const url = URL.createObjectURL(blob);
    pendingUrls.add(url);
    const a = document.createElement('a');
    try { a.href = url; a.download = name; document.body.appendChild(a); a.click(); }
    finally {
      a.remove();
      setTimeout(() => { if (pendingUrls.delete(url)) URL.revokeObjectURL(url); }, 1000);
    }
    toast(tx('toast.download', { name }));
  }
  const srcLink = (id) => {
    const s = D.sources.find(x => x.id === id);
    return s ? `<a href="#/sources?focus=${encodeURIComponent(id)}" title="${esc(localized(s).title)}">[${esc(id)}]</a>` : `[${esc(id)}]`;
  };
  const srcLinks = (ids = []) => ids.map(srcLink).join(' ');
  /** 解析 #/route?a=b#anchor 的查詢字串（先去掉段落錨點） */
  const parseQuery = (hash) => {
    const q = {}; const noAnchor = hash.split('#').slice(0, 2).join('#'); const i = noAnchor.indexOf('?');
    if (i >= 0) for (const [k, v] of new URLSearchParams(noAnchor.slice(i + 1))) q[k] = v;
    return q;
  };
  /** 依 WAI-ARIA Tabs 模式接線：方向鍵切換、roving tabindex。tabs 內每個 button 需有 data-* 屬性供 onSelect 使用。 */
  function wireTabs(tablist, onSelect) {
    const tabs = $$('[role="tab"]', tablist);
    tabs.forEach((t, i) => {
      t.setAttribute('tabindex', t.getAttribute('aria-selected') === 'true' ? '0' : '-1');
      t.addEventListener('click', () => onSelect(t));
      t.addEventListener('keydown', e => {
        const dir = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1, Home: -i, End: tabs.length - 1 - i }[e.key];
        if (dir === undefined) return;
        e.preventDefault();
        const next = tabs[(i + dir + tabs.length) % tabs.length];
        next.focus(); onSelect(next);
      });
    });
  }
  const tabButton = (id, label, selected, dataKey, panelId) => `<button role="tab" id="tab-${esc(id)}" aria-selected="${selected}" aria-controls="${panelId}" data-${dataKey}="${esc(id)}">${label}</button>`;
  /** 可展開的文件區塊（附錄、證據檔等） */
  // opts.zhOnly：內容只有中文；英文模式下內文標 lang="zh-Hant" 並放「此區塊僅提供中文」標示。
  // opts.titleFromFile：標題取自文件本身（例如證據檔的第一個標題）而不是字串表；英文模式下標題含中文時標 lang。中文模式輸出不變
  const docDetails = (title, body, opts = {}) => {
    const zhOnly = opts.zhOnly && isEn(), zhTitle = opts.titleFromFile && isEn() && window.I18N.CJK.test(title);
    return `<details class="doc-details"><summary${zhTitle ? ' lang="zh-Hant"' : ''}>${esc(title)}</summary>${zhOnly ? window.I18N.chineseOnly('section') : ''}<div class="doc"${zhOnly ? ' lang="zh-Hant"' : ''}>${md(body, { shift: opts.shift ?? 1 })}</div></details>`;
  };

  // ---------- 路由 ----------
  const routes = {
    '/': viewHome, '/methodology': viewMethodology, '/process': viewProcess, '/io': viewIO, '/platforms': viewPlatforms,
    '/skills': viewSkills, '/guides': viewGuides, '/case': viewCase, '/sources': viewSources, '/data-protection': viewProtection, '/deploy': viewDeploy
  };
  // [路由, 名稱的 key（字串表的 nav.<key>，dock 另用 dock.<key>）, 側欄圖示（幾何符號，不用 emoji 以維持字型一致）, 英文 eyebrow]
  const NAV = [
    ['overview', [['/', 'home', '⌂', 'OVERVIEW'], ['/methodology', 'methodology', '◆', 'METHODOLOGY'], ['/process', 'process', '⇄', 'EXECUTABLE PROCESS'], ['/io', 'io', '▦', 'INPUTS & OUTPUTS']]],
    ['build', [['/platforms', 'platforms', '⬡', 'PLATFORM MATRIX'], ['/skills', 'skills', '✎', 'SKILLS LIBRARY'], ['/guides', 'guides', '▶', 'SETUP GUIDES'], ['/case', 'case', '◎', 'INTERACTIVE CASE']]],
    ['evidence', [['/data-protection', 'dataProtection', '◇', 'DATA PROTECTION'], ['/sources', 'sources', '≡', 'EVIDENCE & SOURCES'], ['/deploy', 'deploy', '⚙', 'DEPLOYMENT']]]
  ];
  // 行動版底部 dock 只放最常用的五個路由
  const DOCK = ['/', '/process', '/skills', '/case', '/sources'];
  const navItem = (path) => NAV.flatMap(g => g[1]).find(r => r[0] === path);
  const navName = (key) => tx(`nav.${key}`);
  const routeOf = (key) => NAV.flatMap(g => g[1]).find(r => r[1] === key)[0];
  /** 每頁標題上方的 eyebrow 小標（CRW 式區段標題） */
  // 頁面標題（h1）：eyebrow 取自導覽表；note 為右側說明（可省略）
  const heading = (path, h1, note) => `<div class="section-heading"><div><p class="eyebrow">${esc(navItem(path)?.[3] || '')}</p><h1>${h1}</h1></div>${note ? `<p class="section-note">${note}</p>` : ''}</div>`;
  // 頁內次級區段標題（h2）：eyebrow ＋ 大標 ＋ 可選的右側說明，標題層級維持 h2
  const subheading = (eyebrow, h2, note) => `<div class="section-heading"><div><p class="eyebrow">${esc(eyebrow)}</p><h2>${h2}</h2></div>${note ? `<p class="section-note">${note}</p>` : ''}</div>`;
  let lastPath = null;
  function render() {
    discardExports();
    const hash = location.hash || '#/';
    // 非路由 hash（例如 skip link 的 #main）：只移動焦點，不重新渲染
    if (!hash.startsWith('#/')) {
      const target = document.getElementById(hash.slice(1));
      if (target) { target.focus({ preventScroll: false }); target.scrollIntoView(); }
      if (lastPath === null) location.replace('#/');
      return;
    }
    const path = hash.slice(1).split('?')[0].split('#')[0] || '/';
    const view = routes[path] || viewNotFound;
    const main = $('#main');
    main.innerHTML = '';
    // 英文模式下，還沒翻譯的頁面內文只有中文：整個 main 標 lang="zh-Hant"（螢幕閱讀器才用中文念）；中文模式不加屬性
    if (isEn() && !TRANSLATED_VIEWS.has(view)) main.setAttribute('lang', 'zh-Hant'); else main.removeAttribute('lang');
    lastPath = path;
    const item = navItem(path);
    document.title = `${item ? navName(item[1]) : 'Preemptive Cybersecurity'} · ${tx('site.name')}`;
    $$('.sidebar nav a, .mobile-dock a').forEach(a => a.setAttribute('aria-current', a.getAttribute('href') === `#${path}` ? 'page' : 'false'));
    $('.sidebar').classList.remove('open'); $('#menu-btn').setAttribute('aria-expanded', 'false');
    try { view(main, parseQuery(hash)); } catch (e) { main.innerHTML = `<div class="callout danger"><strong>${esc(tx('shell.renderError'))}</strong>${esc(e.message)}</div>`; console.error(e); }
    $$('a[href*="data-protection.md"]', main).forEach(a => { if (/(^|\/)data-protection\.md$/.test(a.getAttribute('href'))) a.href = '#/data-protection'; });
    let anchor = hash.split('#')[2];
    if (anchor) { try { anchor = decodeURIComponent(anchor); } catch { } const el = document.getElementById(anchor); if (el) { el.scrollIntoView(); el.setAttribute('tabindex', '-1'); el.focus({ preventScroll: true }); return; } }
    window.scrollTo(0, 0);
    main.focus({ preventScroll: true });
  }

  // ---------- 首頁 ----------
  /** 主視覺：純 SVG 幾何圖（盾牌＋雷達環＋三節點攻擊路徑），顏色全部來自 token，淺／深色自動切換 */
  const heroSvg = () => `<svg viewBox="0 0 320 320" role="img" aria-label="${esc(tx('home.heroAlt'))}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="hg-shield" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="var(--violet)"/><stop offset=".55" stop-color="var(--pink)"/><stop offset="1" stop-color="var(--orange)"/></linearGradient>
      <linearGradient id="hg-path" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="var(--cyan)"/><stop offset="1" stop-color="var(--blue)"/></linearGradient>
      <radialGradient id="hg-sweep" cx="160" cy="160" r="140" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="var(--accent)" stop-opacity=".35"/><stop offset="1" stop-color="var(--accent)" stop-opacity="0"/></radialGradient>
    </defs>
    <g fill="none" stroke="var(--accent)" stroke-opacity=".28" stroke-width="1.2"><circle cx="160" cy="160" r="140"/><circle cx="160" cy="160" r="104"/><circle cx="160" cy="160" r="68"/><path d="M160 20v280M20 160h280"/></g>
    <path d="M160 160L160 20A140 140 0 0 1 281 90Z" fill="url(#hg-sweep)"/>
    <path d="M160 72l62 26v46c0 42-30 72-62 84-32-12-62-42-62-84V98z" fill="url(#hg-shield)" opacity=".95"/>
    <path d="M160 86l48 20v38c0 34-23 59-48 69-25-10-48-35-48-69v-38z" fill="var(--surface-solid)" fill-opacity=".92"/>
    <path d="M136 160l16 16 32-36" fill="none" stroke="url(#hg-shield)" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>
    <g stroke="url(#hg-path)" stroke-width="2.5" stroke-dasharray="6 5" fill="none"><path d="M40 262c40-18 54-70 96-84M262 236c-26-30-54-26-72-60"/></g>
    <g><circle cx="40" cy="262" r="9" fill="var(--pink)"/><circle cx="40" cy="262" r="16" fill="none" stroke="var(--pink)" stroke-opacity=".35" stroke-width="2"/><circle cx="262" cy="236" r="9" fill="var(--orange)"/><circle cx="262" cy="236" r="16" fill="none" stroke="var(--orange)" stroke-opacity=".35" stroke-width="2"/><circle cx="190" cy="176" r="6" fill="var(--cyan)"/></g>
    <g font-family="var(--mono)" font-size="10" font-weight="700" fill="var(--ink-3)" letter-spacing=".08em"><text x="56" y="266">ENTRY</text><text x="214" y="240">LATERAL</text><text x="114" y="300">EXPOSURE</text><text x="202" y="300">PRIORITY</text></g>
  </svg>`;
  function viewHome(el) {
    const gartnerCount = D.sources.filter(s => s.type === 'gartner').length;
    const inputs = D.io.filter(i => i.kind === 'input').length, outputs = D.io.filter(i => i.kind === 'output').length;
    const dirs = PLATFORM_ORDER.filter(p => D.skills.some(s => s.platform === p)).length;
    // 導覽表的 key → [連結, 名稱, 說明]：名稱沿用導覽（nav.<key>），說明是 home.tile.<key>
    const TILES = ['methodology', 'process', 'io', 'platforms', 'skills', 'guides', 'case', 'dataProtection', 'sources']
      .map(key => [`#${routeOf(key)}`, navName(key), tx(`home.tile.${key}`)]);
    const tag = tags();
    el.innerHTML = `
      <section class="hero">
        <div class="hero-copy">
          <p class="eyebrow">Gartner Preemptive Cybersecurity · Research &amp; Skills</p>
          <h1><span>Gartner Preemptive Cybersecurity</span><span class="gradient-text">${esc(tx('home.heroTitle'))}</span></h1>
          <p class="hero-lede">${esc(tx('home.lede'))}</p>
          <div class="btn-row hero-actions">
            <a class="btn" href="#/methodology">${esc(tx('home.ctaMethodology'))} <span aria-hidden="true">↘</span></a>
            <a class="btn secondary" href="#/skills">${esc(tx('home.ctaSkills'))}</a>
            <a class="btn secondary" href="#/case">${esc(tx('home.ctaCase'))}</a>
          </div>
        </div>
        <div class="hero-visual">
          <div class="orbit orbit-one" aria-hidden="true"></div>
          <div class="orbit orbit-two" aria-hidden="true"></div>
          ${heroSvg()}
          <div class="signal-card signal-top" aria-hidden="true"><span class="signal-dot"></span><span>GARTNER PUBLIC SOURCES</span></div>
          <div class="signal-card signal-bottom" aria-hidden="true"><span class="signal-dot verified"></span><span>SYNTHETIC DATA ONLY</span></div>
        </div>
      </section>
      <section class="metrics" aria-label="${esc(tx('home.metrics'))}">
        <a class="metric-card accent-violet" href="#/methodology"><div class="metric-topline"><span>Research</span><span class="metric-icon" aria-hidden="true">◆</span></div><strong>${D.research.length} <em>${esc(tx('home.metric.research.unit'))}</em></strong><small>${esc(tx('home.metric.research.note'))}</small></a>
        <a class="metric-card accent-orange" href="#/io"><div class="metric-topline"><span>Inputs / Outputs</span><span class="metric-icon" aria-hidden="true">▦</span></div><strong>${inputs} <em>IN</em> · ${outputs} <em>OUT</em></strong><small>${esc(tx('home.metric.io.note'))}</small></a>
        <a class="metric-card accent-blue" href="#/skills"><div class="metric-topline"><span>Skills</span><span class="metric-icon" aria-hidden="true">✎</span></div><strong>${D.skills.length} <em>${esc(tx('home.metric.skills.unit'))}</em></strong><small>${esc(tx('home.metric.skills.note', { dirs }))}</small></a>
        <a class="metric-card accent-pink" href="#/sources"><div class="metric-topline"><span>Sources</span><span class="metric-icon" aria-hidden="true">≡</span></div><strong>${D.sources.length} <em>${esc(tx('home.metric.sources.unit'))}</em></strong><small>${esc(tx('home.metric.sources.note', { gartner: gartnerCount }))}</small></a>
      </section>
      <div class="callout warn">${tx('home.disclaimerHtml', { fact: tag.fact, third: tag.third, infer: tag.infer, todo: tag.todo })}</div>
      <div class="section-heading"><div><p class="eyebrow">Site Map</p><h2 class="flush">${esc(tx('home.siteMap'))}</h2></div><span class="panel-note">${esc(tx('home.siteMapNote'))}</span></div>
      <div class="zone-tiles">
        ${TILES.map(([h, t, d], i) => `<a class="zone-tile c${i + 1}" href="${h}"><span class="scope-number">0${i + 1}</span><span class="zt-label">${esc(t)}</span><p class="zt-desc">${esc(d)}</p><span class="zt-arrow" aria-hidden="true">→</span></a>`).join('')}
      </div>
      <div class="section-heading"><div><p class="eyebrow">Summary</p><h2 class="flush">${esc(tx('home.summary'))}</h2></div></div>
      <div class="card"><ol>
        <li>${tx('home.summary1Html', { fact: tag.fact })}</li>
        <li>${tx('home.summary2Html', { infer: tag.infer })}</li>
        <li>${tx('home.summary3Html', { rec: tag.rec })}</li>
      </ol></div>
      <p class="small">${tx('home.fingerprintHtml', { hash: esc(D.manifest.contentHash || tx('home.unknownHash')) })}</p>`;
  }

  // ---------- 方法論（研究文件） ----------
  function viewMethodology(el, q) {
    // 英文模式的章節名稱與摘要取 frontmatter 的 title_en、summary_en（建置帶進 data/research.js）；沒寫時退回中文並標 lang
    const title = (d) => enOrZh(d.title, d.title_en);
    const summary = (d) => enOrZh(d.summary, d.summary_en);
    const docs = D.research;
    const cur = docs.find(d => d.id === q.doc) || docs[0];
    if (!cur) { el.innerHTML = `<p>${esc(tx('methodology.empty'))}</p>`; return; }
    const r = window.MD.render(cur.body, { shift: 1 });
    const tag = tags();
    // 英文模式的「僅中文」標示：內文是正體中文，並列出內容標記的中英對照，連到證據與來源頁
    const notice = isEn() ? window.I18N.notice(tx('methodology.noticeHtml', { pairs: Object.keys(TAG).map(k => `<span lang="zh-Hant">${TAG[k]}</span> = ${tag[k]}`).join(', ') })) : '';
    el.innerHTML = `
      ${heading('/methodology', esc(navName('methodology')))}
      <p class="lead">${tx('methodology.leadHtml', { tags: Object.keys(TAG).map(k => tag[k]).join('') })}</p>
      <div class="tabs" role="tablist" aria-label="${esc(tx('methodology.tabs'))}">${docs.map(d => tabButton(d.id, title(d), d.id === cur.id, 'doc', 'doc-panel')).join('')}</div>
      <div class="two-col">
        <article class="doc card" id="doc-panel" role="tabpanel" aria-labelledby="tab-${esc(cur.id)}"><h2 class="flush plain-title">${title(cur)}</h2>${cur.summary ? `<p class="lead">${summary(cur)}</p>` : ''}${notice}${zhDoc(r.html)}
          <div class="btn-row"><button class="btn small secondary" id="copy-doc">${esc(tx('methodology.copy'))}</button><button class="btn small secondary" id="dl-doc">${esc(tx('methodology.download', { name: `${cur.id}.md` }))}</button></div>
        </article>
        <aside><nav class="card doc-toc" aria-label="${esc(tx('methodology.toc'))}"><strong>${esc(tx('methodology.toc'))}</strong>${r.toc.map(t => `<a class="${t.level >= 3 ? 'l3' : ''}" href="#/methodology?doc=${cur.id}#${encodeURIComponent(t.id)}"${zhAttr()}>${esc(t.text)}</a>`).join('')}</nav></aside>
      </div>`;
    wireTabs($('[role="tablist"]', el), t => { location.hash = `#/methodology?doc=${t.dataset.doc}`; });
    $('#copy-doc', el).addEventListener('click', () => copyText(cur.body));
    $('#dl-doc', el).addEventListener('click', () => download(`${cur.id}.md`, cur.body, 'text/markdown;charset=utf-8'));
  }

  // ---------- 可執行流程 ----------
  function viewProcess(el, q) {
    const zh = !isEn(), tag = tags();
    const stages = D.stages.map(localized);
    const cur = stages.find(s => s.id === q.stage) || stages[0];
    const ioById = (id) => localized(D.io.find(i => i.id === id));
    const stagePill = (id) => { const s = stages.find(x => x.id === id); return s ? `<a href="#/process?stage=${id}" class="pill">S${s.n} ${esc(s.name)}</a>` : esc(id); };
    el.innerHTML = `
      ${heading('/process', `${esc(navName('process'))} <span class="small">${esc(tx('process.titleNote'))}</span>`)}
      <p class="lead">${tx('process.leadHtml', { infer: tag.infer })}</p>
      <div class="flow" role="group" aria-label="${esc(tx('process.steps'))}">${stages.map(s => `<button class="stage" aria-pressed="${s.id === cur.id}" data-stage="${s.id}"><div class="n">${esc(tx('search.step', { n: s.n }))}</div><div class="t">${esc(s.name)}</div>${zh ? `<div class="small">${esc(s.en)}</div>` : ''}</button>`).join('')}</div>
      ${cur ? `<div class="card">
        <h2 class="flush plain-title">${esc(tx('process.stepHeading', { n: cur.n }))}${esc(cur.name)}${zh ? ` <span class="small">${esc(cur.en)}</span>` : ''} ${cur.basis === 'gartner' ? tag.fact : cur.basis === 'ctem' ? `<span class="pill fact">${esc(tx('process.ctem'))}</span>` : tag.infer}</h2>
        <dl class="kv">
          <dt>${esc(tx('process.purpose'))}</dt><dd>${inline(cur.purpose)}</dd>
          <dt>${esc(tx('process.inputs'))}</dt><dd>${cur.inputs.map(id => { const i = ioById(id); return i ? `<a href="#/io?focus=${id}" class="pill ${i.necessity === 'required' ? 'req' : 'opt'}">${esc(i.name)}</a>` : esc(id); }).join(' ')}${(cur.derivedFrom || []).length ? `<br><span class="small">${esc(tx('process.derived'))}</span>${cur.derivedFrom.map(stagePill).join(' ')}` : ''}</dd>
          <dt>${esc(tx('process.processing'))}</dt><dd>${md(cur.processing)}</dd>
          <dt>${esc(tx('process.outputs'))}</dt><dd>${cur.outputs.map(id => { const i = ioById(id); return i ? `<a href="#/io?focus=${id}" class="pill rec">${esc(i.name)}</a>` : esc(id); }).join(' ')}${cur.outputNote ? `<br><span class="small">${inline(cur.outputNote)}</span>` : ''}</dd>
          <dt>${esc(tx('process.limits'))}</dt><dd>${md(cur.limits)}</dd>
          <dt>${esc(tx('process.human'))}</dt><dd>${md(cur.humanDecision)}</dd>
          <dt>${esc(tx('process.llm'))}</dt><dd>${inline(cur.llmRole)}</dd>
          <dt>${esc(tx('process.basis'))}</dt><dd>${inline(cur.basisNote)} ${srcLinks(cur.sources)}</dd>
        </dl></div>` : ''}
      ${subheading('LOOP', esc(tx('process.loop')))}
      <div class="card"><pre>${esc(stages.map(s => `S${s.n}  ${s.name}`).join('\n ↓\n'))}
 ↓
${esc(tx('process.loopEnd'))}</pre>
      <p class="small">${esc(tx('process.loopNote'))}</p></div>`;
    $$('[data-stage]', el).forEach(b => b.addEventListener('click', () => { location.hash = `#/process?stage=${b.dataset.stage}`; }));
  }

  // ---------- Inputs / Outputs ----------
  function viewIO(el, q) {
    const state = { kind: q.kind || 'all', stage: q.stage || 'all', necessity: q.necessity || 'all', audience: q.audience || 'all', text: q.text || '' };
    const items = D.io.map(localized), stages = D.stages.map(localized), tag = tags(), all = esc(tx('common.all'));
    const audiences = [...new Set(items.flatMap(i => i.audience || []))];
    el.innerHTML = `
      ${heading('/io', esc(navName('io')))}
      <p class="lead">${tx('io.leadHtml', { infer: tag.infer })}</p>
      <div class="filters" role="search" aria-label="${esc(tx('io.filters'))}">
        <label>${esc(tx('common.type'))} <select id="f-kind"><option value="all">${all}</option><option value="input">Inputs</option><option value="output">Outputs</option></select></label>
        <label>${esc(tx('io.stage'))} <select id="f-stage"><option value="all">${all}</option>${stages.map(s => `<option value="${s.id}">${s.n}. ${esc(s.name)}</option>`).join('')}</select></label>
        <label>${esc(tx('io.necessity'))} <select id="f-nec"><option value="all">${all}</option><option value="required">${esc(tx('io.required'))}</option><option value="recommended">${esc(tx('io.recommended'))}</option><option value="optional">${esc(tx('io.optional'))}</option></select></label>
        <label>${esc(tx('io.audience'))} <select id="f-aud"><option value="all">${all}</option>${audiences.map(a => `<option value="${esc(a)}">${esc(a)}</option>`).join('')}</select></label>
        <label>${esc(tx('common.keyword'))} <input type="text" id="f-text" placeholder="${esc(tx('io.placeholder'))}"></label>
        <span class="small" id="f-count" role="status"></span>
      </div>
      <div id="io-list"></div>`;
    const NEC = { required: `<span class="pill req">${esc(tx('io.required'))}</span>`, recommended: `<span class="pill rec">${esc(tx('io.recommended'))}</span>`, optional: `<span class="pill opt">${esc(tx('io.optional'))}</span>` };
    const stageName = (id) => { const s = stages.find(x => x.id === id); return s ? `${s.n}.${s.name}` : id; };
    const searchable = (i) => [i.name, i.en, i.purpose, i.sources, i.format, i.frequency, i.quality, i.sensitivity, i.fallback, i.structure, i.example, i.dependsOn, i.confidence, i.validation, ...(i.audience || [])].join(' ').toLowerCase();
    function draw() {
      const list = items.filter(i => (state.kind === 'all' || i.kind === state.kind) && (state.stage === 'all' || i.stages.includes(state.stage)) && (state.necessity === 'all' || i.necessity === state.necessity)
        && (state.audience === 'all' || (i.audience || []).includes(state.audience)) && (!state.text || searchable(i).includes(state.text.toLowerCase())));
      $('#f-count').textContent = tx('io.count', { n: list.length, total: items.length });
      $('#io-list').innerHTML = list.map(i => `
        <details id="io-${i.id}" ${q.focus === i.id ? 'open' : ''}>
          <summary>${esc(tx(i.kind === 'input' ? 'io.input' : 'io.output'))}${esc(i.name)} <span class="small">${esc(i.en)}</span> ${NEC[i.necessity] || ''} ${i.stages.map(s => `<span class="pill">${esc(stageName(s))}</span>`).join('')}</summary>
          <dl class="kv spaced">
            <dt>${esc(tx('io.purpose'))}</dt><dd>${md(i.purpose)}</dd>
            ${i.kind === 'input' ? `
            <dt>${esc(tx('io.sources'))}</dt><dd>${md(i.sources)}</dd>
            <dt>${esc(tx('io.format'))}</dt><dd>${md(i.format)}</dd>
            <dt>${esc(tx('io.frequency'))}</dt><dd>${inline(i.frequency)}</dd>
            <dt>${esc(tx('io.quality'))}</dt><dd>${md(i.quality)}</dd>
            <dt>${esc(tx('io.sensitivity'))}</dt><dd>${inline(i.sensitivity)}</dd>
            <dt>${esc(tx('io.fallback'))}</dt><dd>${md(i.fallback)}</dd>
            ${i.example ? `<dt>${esc(tx('io.example'))}</dt><dd>${md(i.example)}</dd>` : ''}` : `
            <dt>${esc(tx('io.structure'))}</dt><dd>${md(i.structure)}</dd>
            <dt>${esc(tx('io.outputExample'))}</dt><dd>${md(i.example)}</dd>
            <dt>${esc(tx('io.dependsOn'))}</dt><dd>${md(i.dependsOn)}</dd>
            <dt>${esc(tx('io.confidence'))}</dt><dd>${md(i.confidence)}</dd>
            <dt>${esc(tx('io.validation'))}</dt><dd>${md(i.validation)}</dd>`}
            <dt>${esc(tx('io.audience'))}</dt><dd>${(i.audience || []).map(a => `<span class="pill">${esc(a)}</span>`).join('')}</dd>
            ${i.sources_refs ? `<dt>${esc(tx('io.basis'))}</dt><dd>${srcLinks(i.sources_refs)}</dd>` : ''}
          </dl>
        </details>`).join('') || `<p>${esc(tx('io.none'))}</p>`;
      if (q.focus) { const f = document.getElementById(`io-${q.focus}`); if (f) f.scrollIntoView({ block: 'start' }); q.focus = null; }
    }
    $('#f-kind').value = state.kind; $('#f-stage').value = state.stage; $('#f-nec').value = state.necessity; $('#f-aud').value = state.audience; $('#f-text').value = state.text;
    $('#f-kind').addEventListener('change', e => { state.kind = e.target.value; draw(); });
    $('#f-stage').addEventListener('change', e => { state.stage = e.target.value; draw(); });
    $('#f-nec').addEventListener('change', e => { state.necessity = e.target.value; draw(); });
    $('#f-aud').addEventListener('change', e => { state.audience = e.target.value; draw(); });
    $('#f-text').addEventListener('input', e => { state.text = e.target.value; draw(); });
    draw();
  }

  // ---------- 平臺比較 ----------
  function viewPlatforms(el) {
    const ST = { verified: `<span class="pill fact">${esc(tx('platforms.verified'))}</span>`, partial: `<span class="pill infer">${esc(tx('platforms.partial'))}</span>`, unverified: `<span class="pill todo">${esc(tx('platforms.unverified'))}</span>` };
    const rows = ['models', 'hosting', 'mechanism', 'skillFormat', 'tools', 'files', 'limits', 'notes'].map(key => [esc(tx(`platforms.row.${key}`)), key]);
    const platforms = D.platforms.map(localized);
    el.innerHTML = `
      ${heading('/platforms', esc(navName('platforms')))}
      <p class="lead">${tx('platforms.leadHtml')}</p>
      <div class="table-wrap"><table class="matrix-table">
        <thead><tr><th>${esc(tx('platforms.aspect'))}</th>${platforms.map(p => `<th>${esc(p.name)}<br><span class="small">${esc(p.vendor)}</span><br>${ST[p.status] || ''}</th>`).join('')}</tr></thead>
        <tbody>${rows.map(([label, key]) => `<tr><th scope="row">${label}</th>${platforms.map(p => `<td>${md(p[key])}</td>`).join('')}</tr>`).join('')}
        <tr><th scope="row">${esc(tx('platforms.row.sources'))}</th>${platforms.map(p => `<td>${srcLinks(p.sources)}</td>`).join('')}</tr></tbody>
      </table></div>
      ${subheading('COMMON PRINCIPLES', esc(tx('platforms.common')))}
      <div class="card">${md(localText('PLATFORM_COMMON') || '')}</div>
      ${subheading('PLATFORM CARDS', esc(tx('platforms.cards')))}
      <div class="grid">${platforms.map(p => `<div class="card"><h3 class="flush">${esc(p.name)} ${ST[p.status] || ''}</h3><p class="small">${md(p.summary)}</p><div class="btn-row"><a class="btn small" href="#/skills?platform=${p.id}">${esc(tx('platforms.viewSkill'))}</a><a class="btn small secondary" href="#/guides?platform=${p.id}">${esc(tx('platforms.guide'))}</a></div></div>`).join('')}</div>`;
  }

  // ---------- Skills ----------
  function viewSkills(el, q) {
    const platforms = PLATFORM_ORDER.filter(p => D.skills.some(s => s.platform === p));
    const cur = platforms.includes(q.platform) ? q.platform : platforms[0];
    const files = D.skills.filter(s => s.platform === cur);
    const curFile = files.find(f => f.path === q.file) || files.find(f => /^SKILL\.md$/i.test(f.name)) || files.find(f => /task-spec\.md$|README\.md$/i.test(f.name)) || files[0];
    const dl = (D.manifest.downloads || []);
    // 檔案內容照原檔顯示（交給模型讀的文字，不翻譯）：英文模式下內容有中文時標 lang="zh-Hant"
    const fileLang = curFile && window.I18N.CJK.test(curFile.content) ? zhAttr() : '';
    el.innerHTML = `
      ${heading('/skills', esc(navName('skills')))}
      <p class="lead">${esc(tx('skills.lead'))}</p>
      <p class="callout">${tx('skills.calloutHtml')}</p>
      <div class="btn-row">
        ${dl.includes('downloads/skills-all-platforms.zip') ? `<a class="btn" href="downloads/skills-all-platforms.zip" download>${esc(tx('skills.dlAll'))}</a>` : ''}
        ${dl.includes('downloads/synthetic-example-data.zip') ? `<a class="btn secondary" href="downloads/synthetic-example-data.zip" download>${esc(tx('skills.dlSynthetic'))}</a>` : ''}
        <a class="btn secondary" href="https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/tree/main/skills" target="_blank" rel="noopener">${esc(tx('skills.github'))}</a>
      </div>
      <details class="card integrity">
        <summary>${esc(tx('skills.integrity'))}</summary>
        <p>${esc(tx('skills.version'))} <code>${esc(D.manifest.version?.slice(0, 12) || '')}</code> · <a download href="downloads/SHA256SUMS.txt">${esc(tx('skills.sums'))}</a> · <a download href="downloads/manifest.json">${esc(tx('skills.manifest'))}</a>${document.querySelector('meta[name="release-proof"]') ? ` · <a download href="downloads/provenance.json">${esc(tx('skills.provenance'))}</a> · <a download href="downloads/sbom.cdx.json">${esc(tx('skills.sbom'))}</a>` : ''}</p>
        <p>${tx('skills.compareHtml')}</p>
        ${(D.manifest.packages || []).map(p => `<div class="checksum"><strong>${esc(p.name)}</strong> · ${esc(tx('skills.bytes', { n: p.bytes.toLocaleString(isEn() ? 'en-US' : 'zh-TW') }))}
          <code>${esc(p.sha256)}</code><button type="button" class="btn small secondary" data-hash="${esc(p.sha256)}" aria-label="${esc(tx('skills.copyHashLabel', { name: p.name }))}">${esc(tx('skills.copyHash'))}</button></div>`).join('')}
      </details>
      <div class="tabs" role="tablist" aria-label="${esc(tx('common.platform'))}">${platforms.map(p => tabButton(p, PLATFORM_META[p] || p, p === cur, 'platform', 'skills-panel')).join('')}</div>
      <div class="two-col">
        <div id="skills-panel" role="tabpanel" aria-labelledby="tab-${esc(cur)}">
          <div class="card">
            <div class="btn-row"><strong class="file-path">${esc(curFile?.path || '')}</strong>
              <button class="btn small" id="copy-file">${esc(tx('skills.copy'))}</button>
              <button class="btn small secondary" id="dl-file">${esc(tx('skills.download'))}</button>
              ${dl.includes(`downloads/skills-${cur}.zip`) ? `<a class="btn small secondary" href="downloads/skills-${cur}.zip" download>${esc(tx('skills.zip', { platform: PLATFORM_META[cur] }))}</a>` : ''}
              <button class="btn small secondary" id="toggle-view" aria-pressed="false">${esc(tx('skills.toggle'))}</button>
            </div>
            ${window.I18N.notice(esc(tx('skills.filesNote')))}
            <div id="file-rendered" class="doc" hidden${fileLang}>${curFile && curFile.ext === 'md' ? md(curFile.content.slice(curFile.bodyStart || 0), { shift: 1 }) : ''}</div>
            <pre id="file-raw"${fileLang}><code>${esc(curFile?.content || '')}</code></pre>
          </div>
        </div>
        <aside><nav class="card file-list" aria-label="${esc(tx('skills.fileListLabel', { platform: PLATFORM_META[cur] }))}"><strong>${esc(tx('skills.fileListTitle', { platform: PLATFORM_META[cur], n: files.length }))}</strong><div class="doc-toc">${files.map(f => `<a href="#/skills?platform=${cur}&file=${encodeURIComponent(f.path)}" aria-current="${f === curFile}">${esc(f.path.replace(`skills/${cur}/`, ''))}</a>`).join('')}</div></nav></aside>
      </div>`;
    $$('[data-hash]', el).forEach(b => b.addEventListener('click', () => copyText(b.dataset.hash)));
    wireTabs($('[role="tablist"]', el), t => { location.hash = `#/skills?platform=${t.dataset.platform}`; });
    if (curFile) {
      $('#copy-file').addEventListener('click', () => copyText(curFile.content));
      $('#dl-file').addEventListener('click', () => download(curFile.name, curFile.content, curFile.ext === 'json' ? 'application/json' : 'text/plain;charset=utf-8'));
      $('#toggle-view').addEventListener('click', (e) => {
        const raw = $('#file-raw'), ren = $('#file-rendered');
        const showRen = raw.hidden === false && curFile.ext === 'md';
        raw.hidden = showRen; ren.hidden = !showRen; e.currentTarget.setAttribute('aria-pressed', String(showRen));
        if (curFile.ext !== 'md') toast(tx('toast.rawOnly'));
      });
    }
  }

  // ---------- 安裝與使用教學 ----------
  function viewGuides(el, q) {
    const platforms = PLATFORM_ORDER.filter(p => D.guides.some(g => g.platform === p));
    const cur = platforms.includes(q.platform) ? q.platform : platforms[0];
    const g = D.guides.find(x => x.platform === cur);
    const r = g ? window.MD.render(g.body, { shift: 0 }) : { html: `<p>${esc(tx('guides.empty'))}</p>`, toc: [] };
    el.innerHTML = `
      ${heading('/guides', esc(navName('guides')))}
      <p class="lead">${tx('guides.leadHtml')}</p>
      <div class="tabs" role="tablist" aria-label="${esc(tx('common.platform'))}">${platforms.map(p => tabButton(p, PLATFORM_META[p] || p, p === cur, 'platform', 'guide-panel')).join('')}</div>
      <div class="two-col">
        <article class="doc card" id="guide-panel" role="tabpanel" aria-labelledby="tab-${esc(cur)}">${g ? zhOnlyDoc(r.html) : r.html}<div class="btn-row"><button class="btn small secondary" id="copy-guide">${esc(tx('guides.copy'))}</button></div></article>
        <aside><nav class="card doc-toc" aria-label="${esc(tx('common.toc'))}"><strong>${esc(tx('common.toc'))}</strong>${r.toc.map(t => `<a class="${t.level >= 3 ? 'l3' : ''}" href="#/guides?platform=${cur}#${encodeURIComponent(t.id)}"${zhAttr()}>${esc(t.text)}</a>`).join('')}</nav></aside>
      </div>`;
    wireTabs($('[role="tablist"]', el), t => { location.hash = `#/guides?platform=${t.dataset.platform}`; });
    if (g) $('#copy-guide').addEventListener('click', () => copyText(g.body));
  }

  // ---------- 案例互動展示 ----------
  function comparisonPanel(R) {
    if (!R.recs.length) return `<p class="small">${esc(tx('case.noRecs'))}</p>`;
    return `<section class="card" aria-labelledby="compare-heading">
      <h3 id="compare-heading" class="card-h">${esc(tx('case.compare'))}</h3>
      <p>${esc(tx('case.compareNote'))}</p>
      <fieldset class="compare-options"><legend>${esc(tx('case.chooseRemedies'))}</legend>
        ${R.recs.map(r => `<label class="checkbox-row"><input type="checkbox" data-remedy value="${esc(r.finding_id)}">
          <span><strong>${esc(r.finding_id)}</strong> · ${esc(r.asset_id)} · ${esc(r.priority)} · ${zhSpan(esc(r.plan.kind))}</span></label>`).join('')}
      </fieldset>
      <div id="planning" hidden>
        <div class="plan-inputs"><label>${esc(tx('case.rate'))}<input id="plan-rate" type="number" min="0" max="1000000"></label>
          <label>${esc(tx('case.budget'))}<input id="plan-budget" type="number" min="0" max="1000000"></label>
          <label>${esc(tx('case.totalBudget'))}<input id="plan-total" type="number" min="0" max="1000000"></label></div>
        <p class="small">${esc(tx('case.planNote1'))}</p>
        <p class="small">${esc(tx('case.planNote2'))}</p>
        <div id="plan-rows"></div>
      </div>
      <div class="btn-row"><button class="btn small secondary" id="clear-remedies" disabled>${esc(tx('case.clearRemedies'))}</button>
        <button class="btn small" id="dl-comparison" disabled>${esc(tx('case.dlComparison'))}</button></div>
      <div id="comparison-status" class="sr-only" role="status"></div>
      <div id="comparison-result"></div></section>`;
  }

  function calibrationNote(row) {
    return `單項試算 ${row.low} 至 ${row.high} 分，原分數距最近門檻 ${row.margin} 分。${row.crosses ? '可能跨級，請先核對假設' : '本次試算未跨級'}。範圍僅供複核，無法推估發生機率。`;
  }

  const signalNames={exploit:'公開利用',epss:'EPSS',cvss:'CVSS 近似',kev:'KEV',intel:'情資'};
  // 不將來源文字或日期加入分享摘要。只呈現通過日期檢查的快照。
  function rankingNotes(R,diagnostics) {
    const source=(key,name)=>{
      const item=D.caseData[key];
      const status=!R.params.inputs[key]?'停用':!item?'未提供':item.as_of??'未註日期';
      return name+' '+status;
    };
    return [
      '候選排序僅供複核。曝露與利用各取最高，對外時不計入口。同名次全列，不改正式分級。進出為兩種算法的差異，不能認列為改善。',
      ...window.DEMO.rankingLines(diagnostics),
      '分析日 '+D.caseData.scope.analysis_date+'。快照日期：'+[source('exposures','外部曝險'),
        source('controls','控制措施'),source('threatIntel','威脅情資')].join('、')+'。日期不代表已驗證成效。',
      '同筆發現同時加分：'+Object.entries(diagnostics.pairs).map(([pair,n])=>
        pair.split('+').map(k=>signalNames[k]).join('＋')+' '+n+' 筆').join('、')+'。同時出現不代表重複計分或因果關係。',
      '來源對照：依資產代碼查 assets.csv 的曝露、業務與資料分級，核對 exposures.json、identities.csv、misconfigurations.csv、controls.json 的外部議題、身分、設定、控制涵蓋及缺口。依發現編號查 vulnerabilities.csv 的公開利用、EPSS、KEV 或 CVSS，依弱點代碼查 threat-intel.json。關鍵資產與入口查 topology.json 及逐段證據。未註日期者待補證。'
    ];
  }

  function diagnosticNote(f,row) {
    const trials=Object.entries(row.without).map(([k,v])=>signalNames[k]+' '+v+' 分').join('、');
    return '首次發現 '+(f.first_seen??'未註日期')+'。逐項排除正加分訊號後的分數：'+(trials||'無正加分訊號')+
      '。各自試算，分差不可相加。待補或未納入：'+(row.missing.join('、')||'無')+
      '。缺值情境分級 '+row.low+' 至 '+row.high+(row.possibleP1?'，可能跨越 P1 門檻':'')+'。';
  }

  function precisionNote(review,i) {
    const p = review.precision, row = review.score_audit.rows[i];
    const levels = Array.from(row.inputs.consequences??'---',n=>n==='-'?'未知':n).join('／');
    return `${p.version} 試算（不改分級）：曝露與利用各取最高，對外時不計入口，${p.independent[i]} 分，第 ${row.rank} → ${p.rank[i]} 名。中斷／安全／復原 ${levels}，營運試算 ${p.business[i]} 分，缺值情境 ${p.low[i]} 至 ${p.high[i]} 分。${p.fill[0]===i?'優先補證。':''}`;
  }

  function auditNote(audit, index) {
    const row = audit.rows[index];
    const names = { exposure:'對外曝露', easm:'外部議題', exploit:'公開利用', epss:'EPSS', kev:'KEV',
      cvss:'CVSS 近似', identity:'身分', config:'設定偏差', credit:'控制折抵', gap:'控制缺口', intel:'情資' };
    const show = n => Number(n.toPrecision(12));
    const terms = Object.entries(row.likelihood).map(([key, n]) => names[key] + ' ' + show(n));
    const w = audit.weights;
    const t = row.stability, b = row.control_basis;
    const flags = [t.capped && '可能性達上限',t.near && '距分級門檻不超過 1 分',
      row.tied > 1 && '同分並列', row.rank !== t.rank && '聯合試算順位改變'].filter(Boolean);
    return [
      window.DEMO.rankingNote(row),
      `原順位 ${row.rank}，只調整本筆為第 ${row.solo_rank} 名，全部調整為第 ${row.adjusted_rank} 名。同分筆數（含本筆）${row.tied} → ${row.adjusted_tied}。入口證據試算結果為${row.cause}`,
      '跨級因素（各自試算）為' + (row.drivers.join('、') || '無') + '。試算範圍不代表統計信賴區間',
      `權重依序為曝露 ${w.exposure}、利用 ${w.exploit}、身分 ${w.identity}、控制 ${w.control}、情資 ${w.intel}、影響 ${w.impact}`,
      '可能性各項加權後相加，' + terms.join('、'),
      `影響為（業務 ${show(row.business)} ＋ 資料 ${row.data}${row.internal_default ? '，未標或未知等級採 Internal' : ''}）× ${w.impact} ＋ 關鍵資產 ${show(row.impact.crown)} ＋ 入口 ${show(row.impact.entry)}`,
      '兩者各限於 0 至 10，使用未捨入值相乘後四捨五入至一位小數。完整精度見 JSON',
      `利用與情資有 ${t.signals} 項正加分，只留最大項時截斷前減少 ${t.overlap} 點。訊號可能相關，尚無法認定重複`,
      `控制涵蓋（去重）　部署 ${b.deployed||0}、近期回報有效 ${b.verified||0}、部分有效 ${b.partial||0}、失效 ${b.failed||0}、不明或不適用 ${b.unknown||0}。請另查控制證據`,
      `僅折抵近期回報有效的控制為 ${t.verified_only} 分。再只留最強訊號為 ${t.combined} 分（${t.priority}），第 ${row.rank} → ${t.rank} 名。保留基準分級`,
      '排序複核　'+(flags.join('、') || '未觸發門檻、封頂、並列或順位變動提示')
    ].join('。');
  }

  function rankNote(row) {
    return row ? `只採證據齊備的網路入口，順位 ${row.from} → ${row.to}，試算 ${row.score} 分（${row.priority}）` :
      '只採證據齊備的網路入口時，分數與順位不變';
  }

  function segmentNotes(segments) {
    const byPair = new Map();
    for (const row of segments.rows) {
      const key = JSON.stringify([row.from, row.to]);
      if (!byPair.has(key)) byPair.set(key, []);
      byPair.get(key).push([segments.source, row.connection_id || '無連線代碼',
        '觀測日 ' + (row.last_observed || '待補'), (row.valid_from || '待補') + ' 至 ' + (row.valid_until || '待補'),
        row.reason, '網路' + row.network, '身分' + row.identity, '權限' + row.permission].join(' · '));
    }
    const entries = new Set(segments.supported_entries);
    return h => [entries.has(h.entry) ? '入口試算保留加分，不得以其他路徑替本條補證' : '此入口缺完整網路紀錄，試算移除加分',
      ...h.edges.flatMap((e,i) => (byPair.get(JSON.stringify([e.from,e.to])) || [])
        .map(note => '第 ' + (i+1) + ' 段 ' + note))].join('。');
  }

  function pathScopeNotes(review) {
    const {max_hops,search,recorded,routes,points,support}=review.path_assurance;
    const conflicts = support.grades.filter(g=>g==='misaligned').length;
    const scope = search
      ? `最多 ${max_hops} 跳，走訪 ${search.visits}/${search.visit_limit} 次，列出 ${routes.length}/${search.path_limit} 條假設。因跳數限制停止延伸 ${search.depth_cuts} 次，次數不等於漏列條數。`
      : '缺少走訪統計，無法確認涵蓋範圍。';
    return [scope, ...window.DEMO.pathReviewNotes(review,D.caseData.scope.analysis_date),
      `全段有近期網路紀錄 ${recorded} 條。仍須逐段核對路由、身分授權與控制實效，未列出不代表已阻斷。共用節點的條數不可相加。`,
      ...(conflicts ? [`其中 ${conflicts} 條觀測早於共同有效期，僅 ${recorded-conflicts} 條符合網路紀錄與時序條件。時序不符者須補證。`] : []),
      ...points.map(({asset_id,paths,recorded,coverage,gaps})=>{
        const state = coverage ? `回報有效 ${coverage.verified||0}、已部署 ${coverage.deployed||0}、部分 ${coverage.partial||0}、失效 ${coverage.failed||0}、待查 ${coverage.unknown||0}、缺口 ${gaps}` : '缺少控制評分資料';
        const id = /^[a-zA-Z0-9-]+$/.test(asset_id) ? asset_id : '請依序對照完整 JSON';
        const caution = conflicts && recorded ? '全段有紀錄仍須排除時序不符的路徑。' : '';
        return `共用節點 ${id} 涉及 ${paths} 條，其中 ${recorded} 條全段有紀錄。${caution}${state}。`;
      })];
  }

  function evidenceNote(s,i) {
    const labels = {access:'另查存取條件', incomplete:'日期不足', partial:'平行紀錄不全',
      misaligned:'觀測早於共同有效期', distributed:'跨日觀測', same_day:'同日觀測'};
    const span = s.span_days[i], parallel = s.parallel_steps[i].join('、') || '無';
    return `${labels[s.grades[i]]}，觀測跨度${span===null?'未知':span+' 天'}，平行段次 ${parallel}，先核對第 ${s.first_check[i]} 段。未證實端到端可達。`;
  }

  function stepNote(route) {
    const labels = {record:'近期網路紀錄', dates:'補日期', access:'查存取條件', both:'補日期並查存取條件'};
    return route.steps.map((key,i)=>`第 ${i+1} 段${labels[key]}`).join('、');
  }

  function pathNote(row) {
    const gaps = [['期間不全', row.missing_period], ['缺觀測日', row.missing_observation], ['需另查存取條件', row.non_network]];
    return gaps.filter(([, steps]) => steps.length).map(([label, steps]) =>
      label + '（第 ' + steps.join('、') + ' 段）').join('。') || '各段均有近期網路紀錄，仍待核實';
  }

  function assessmentNotes(a,rows) {
    if (!a) return [];
    const fit = {unknown:'待確認',yes:'適用',no:'不適用'};
    const reason = {unsuitable:'改選其他措施',unconfirmed:'請確認適用性',temporary:'保留原風險',
      dependency:'前置未納入',cost:'請補成本',unknown_budget:'請補總預算',labor_limit:'超出人力預算',
      total_limit:'超出總預算',included:'納入試算，待驗收'};
    const lines = ['總預算按排程逐項檢查，另受已填的人力預算限制。跳過不符條件者，不保證最佳。以下人力方案未套用適用性與其他費用。'];
    if (a.minimum_shortfall_twd>0) lines.push('全選至少超出總預算 '+a.minimum_shortfall_twd+' 元。');
    if (a.estimate) lines.push('試算餘額 '+a.estimate.balance_twd+' 元。每減少一項高優先資產的平均成本'+
      (a.estimate.per_asset_twd==null ? '無法估算。' : '約 '+a.estimate.per_asset_twd+' 元（向上取整）。'));
    return lines.concat(rows.map((r,i)=>(r.id??r.finding_id)+' · '+fit[a.fit[i]]+' · 其他費用 '+
      (a.extra_twd[i]==null?'待補':a.extra_twd[i]+' 元')+' · '+reason[a.outcomes[i]]));
  }

  function budgetNotes(review) {
    if (!review) return [];
    const {marginal,scheduled,reported,alternative,funding:f,tradeoff:t} = review;
    const id = key=>/^[A-Za-z0-9_-]+$/.test(key) ? key : '請核對試算 JSON';
    const lines = [
      '符合條件且成本齊備的根本修正 '+f.eligible+' 項，排除 '+f.excluded+' 項。'+
        (f.eligible ? '全部納入需 '+f.total_twd+' 元，其中人力 '+f.labor_twd+' 元、其他費用 '+f.extra_twd+' 元。'+
          '總預算缺口 '+f.total_gap_twd+' 元，'+(f.labor_gap_twd==null?'未設人力上限':'人力預算缺口 '+f.labor_gap_twd+' 元')+
          '。人力已含在總額內，缺口不可相加。':'請先複核適用性、前置條件及成本。'),
      ...(f.reported_outside?['另有 '+f.reported_outside+' 項回報已改善但未納入總預算排程，請核對驗收與費用，不列入本方案效益。']:[]),
      '總預算內逐項試算，依排程假定根本修正成功。僅最後一筆高優先發現解除時，才計入一筆資產效益。',
      window.DEMO.budgetDecisionNote(review),
      ...marginal.map(m=>id(m.finding_id)+' · '+m.cost_twd+' 元 · 預估減少一筆 '+m.priority+
        (m.remaining_on_asset ? '，同資產仍有 '+m.remaining_on_asset+' 筆高優先發現。' : '，該資產不再有 P1 或 P2。')),
      '方案內僅依人工回報試算，剩餘 P1 '+reported.p1+' 筆、P2 '+reported.p2+' 筆。部分改善 '+
        marginal.filter(m=>m.partial).length+' 項不扣分。尚未查驗證據，不得與預估效益相加。'
    ];
    if (scheduled.stress==='limit') lines.push('總預算內超過 64 項，未試算單項驗收失敗。');
    function failure(label,w) {
      if (w) lines.push(label+'優先複核 '+id(w.finding_id)+'。若驗收失敗，含相依措施共 '+w.lost_fixes+
        ' 項無法認列，剩餘 P1 增加 '+w.extra_p1+' 筆，少解除 '+w.lost_assets+' 筆高優先資產。未假定可收回費用。');
    }
    failure('總預算內',scheduled.worst);
    if (alternative.status==='limit') lines.push('可選根本修正超過 16 項，沿用排程，未窮舉替代方案。');
    else if (alternative.included.length) {
      lines.push('總預算替代方案同時遵守已填的人力上限，依序優先減少 P1、高優先資產、P2，再比較總成本及工時。只比較所選措施，未自動改排。');
      lines.push('替代納入 '+alternative.included.map(id).join('、')+'。預估支出 '+alternative.cost_twd+
        ' 元，其中人力 '+alternative.labor_twd+' 元。剩餘 P1 '+alternative.p1+' 筆、P2 '+alternative.p2+
        ' 筆，減少高優先資產 '+alternative.fewer_assets+' 筆。剩餘最高分 '+(alternative.highest??'無剩餘發現')+
        '，原排程為 '+(scheduled.highest??'無剩餘發現')+'。');
      if (t.added.length || t.removed.length) {
        const change=n=>n===0?'不變':(n>0?'增加 ':'減少 ')+Math.abs(n);
        lines.push('相較總預算原排程，新增 '+(t.added.map(id).join('、')||'無')+'，移出 '+(t.removed.map(id).join('、')||'無')+
          '。總成本（元）'+change(t.extra_twd)+'，人力成本（元）'+change(t.extra_labor_twd)+
          '。剩餘 P1 筆數'+change(-t.fewer_p1)+'，剩餘 P2 筆數'+change(-t.fewer_p2)+
          '，仍有高優先發現的資產數'+change(-t.fewer_assets)+'。');
        if (t.higher_peak) lines.push('替代方案的剩餘最高分較高，改排前請複核移出項目與剩餘風險。');
        failure('替代方案',alternative.worst);
      } else lines.push('替代方案與總預算原排程納入相同項目，效益不可重複認列。');
    } else lines.push('目前條件下無可納入的根本修正。');
    return lines;
  }

  function effectNotes(allocation) {
    if (!allocation?.effects) return [];
    const {planned,reported,scheduled,alternative,delta} = allocation.effects;
    const lines = ['效益均待驗收。只移除假定成功的根本修正，保留其他發現原分數。部分改善的資產仍有 P1 或 P2，不計入減少數。'];
    for (const [label,row] of [['完整排程',planned],['人工回報',reported],['原預算排程',scheduled],['替代方案',alternative]]) {
      if (!row) continue;
      const expense = row===reported ? '' : '，人力成本' + (row.cost_twd==null ? '待補' : ' ' + row.cost_twd + ' 元');
      lines.push(`${label}預估剩餘 P1 共 ${row.p1} 筆、P2 共 ${row.p2} 筆，最高分 ${row.highest ?? '無剩餘發現'}。高優先資產減少 ${row.fewer_assets} 筆，另有 ${row.partial_assets} 筆僅部分改善${expense}。`);
      if (row.stress==='limit') lines.push(`${label}超過 64 項根本修正，未試算單項驗收失敗。`);
      if (row.worst) {
        const w = row.worst;
        const key = /^[A-Za-z0-9-]+$/.test(w.finding_id) ? w.finding_id : '完整 JSON 所列項目';
        lines.push(`${label}優先複核 ${key}。若該項驗收失敗，含相依項目共 ${w.lost_fixes} 項無法認列，剩餘 P1 增加 ${w.extra_p1} 筆，少解除 ${w.lost_assets} 筆高優先資產。`);
      }
    }
    if (delta) {
      const change = (n,unit)=>n===0?'不變':(n>0?'增加 ':'減少 ')+Math.abs(n)+unit;
      lines.push(`替代方案相較原預算排程，人力成本${change(delta.extra_twd,' 元')}，剩餘 P1 ${change(-delta.fewer_p1,' 筆')}、P2 ${change(-delta.fewer_p2,' 筆')}，仍有高優先發現的資產${change(-delta.fewer_assets,' 筆')}。`);
      if (allocation.alternative.status==='limit') lines.push('替代方案超過窮舉上限，無法證明最佳。');
    } else lines.push('預算方案無法比較，請補齊工時、時薪與預算。');
    lines.push('單項失敗依新增 P1、受影響資產、無法認列項數依序取最大值，同分取排程首項。不推估失敗機率或節省金額。');
    return lines;
  }

  function comparisonResults(c) {
    const score = f => f ? `${esc(f.finding_id)} · ${esc(f.priority)}（${esc(f.score)} 分）` : '無剩餘發現，風險未知';
    const summary = s => `<td>${s.count}</td><td>${s.priorities.P1} / ${s.priorities.P2}</td><td>${score(s.highest)}</td>`;
    const { resources: cost, reported } = c;
    const amount = (n, unit) => n == null ? '待補' : n.toLocaleString('zh-TW') + unit;
    const balance = cost.balance_twd == null ? (cost.minimum_shortfall_twd > 0
      ? '工時未齊，已知成本至少超出預算 ' + amount(cost.minimum_shortfall_twd, ' 元') : '預算差額待補') :
      (cost.balance_twd < 0 ? '超出預算 ' : '預算餘額 ') + amount(Math.abs(cost.balance_twd), ' 元');
    const paths = !c.topology_available ? '缺少可用拓樸，無法判斷路徑變化。'
      : `共 ${c.total_paths} 條路徑假設，${c.paths.length} 條經過所選資產，其中 ${c.paths.filter(p => p.before !== p.estimated).length} 條可行性改變。`;
    // 整份試算結果由引擎算出，歸為報告：英文模式下放「此區塊僅提供中文」並整段標 zh-Hant（中文模式原樣輸出）
    return window.I18N.chineseOnly('section') + zhDoc(`<p class="callout warn"><strong>僅供試算，尚未驗證。</strong>${esc(c.assumptions)}未知節點依示範規則取 ${c.unknown_node_likelihood} 分。${c.data_quality.limited ? '本次資料有限，請一併核對資料缺漏。' : ''}</p>
      <div class="table-wrap" tabindex="0" role="region" aria-label="整體曝險試算"><table><thead><tr><th>整體</th><th>發現數</th><th>P1 / P2</th><th>最高曝險</th></tr></thead>
        <tbody><tr><th scope="row">原始清冊</th>${summary(c.before)}</tr><tr><th scope="row">依人工回報試算</th>${summary(reported.snapshot)}</tr><tr><th scope="row">符合前置條件的根本修正成功（未限預算）</th>${summary(c.planned.snapshot)}</tr><tr><th scope="row">根本修正全數成功</th>${summary(c.estimated)}</tr></tbody></table></div>
      <p>回報已改善 ${reported.completed} 項、部分改善 ${reported.partial} 項、待驗證 ${reported.pending} 項。系統未查驗證據，部分改善與待驗證均保留原分數。</p>
      <h4>方案效益與驗收風險</h4>
      <h4>適用性與總預算複核</h4>
      <p>${esc(window.DEMO.assessmentLine(c.assessment))}</p>
      <ul>${[...assessmentNotes(c.assessment,c.order),...budgetNotes(c.budget_review)].map(line=>`<li>${esc(line)}</li>`).join('')}</ul>
      <h4>人力預算情境</h4>
      <ul>${effectNotes(c).map(line=>`<li>${esc(line)}</li>`).join('')}</ul>
      <h4>整併後的改善作業</h4>
      <p>所選 ${c.actions.length} 筆發現共 ${c.groups.length} 組。工時逐筆加總，驗收分開核對。因前置僅暫時緩解而暫緩的根本修正為 ${c.planned.blocked.map(esc).join('、') || '無'}。</p>
      <ol>${c.groups.map(g => `<li><strong>${esc(g.asset_id)} · ${esc(g.action)}</strong>（${esc(g.kind)}）<br>
        負責角色 ${esc(g.owner)}，核准 ${esc(g.approval)}，${amount(g.hours, ' 小時')}。建議 ${g.review_days} 天內複核。<br>
        ${g.members.map(m => esc(m.finding_id) + ' ' + esc(m.priority)).join('、')}<br>
        前置條件為${esc(g.prerequisite)}。驗收依據為${esc(g.verify)}。</li>`).join('')}</ol>
      <h4>建議執行順序與前置條件</h4>
      <ol>${c.order.map(row => `<li><strong>${esc(row.id)}</strong> · ${amount(row.hours, ' 小時')} · 前置項目 ${row.after.map(esc).join('、') || '未指定'}<br>${esc(row.prerequisite)}</li>`).join('')}</ol>
      <h4>人力成本與預估效益</h4>
      <p>總工時 ${amount(cost.hours, ' 小時')}，人力成本 ${amount(cost.cost_twd, ' 元')}，${balance}。若符合前置條件的根本修正均成功（未限預算），預估減少 P1 共 ${cost.estimated_removed.P1} 項、P2 共 ${cost.estimated_removed.P2} 項。每減少一項平均工時 ${cost.estimated_removed.P1 + cost.estimated_removed.P2 ? amount(cost.hours_per_removal, ' 小時') : '不適用'}。</p>
      ${c.budget_scenario ? `<p>依原排程及預算可納入 ${c.budget_scenario.included.length} 項，成本 ${amount(c.budget_scenario.cost_twd, ' 元')}。預估剩餘 P1 共 ${c.budget_scenario.estimated.priorities.P1} 項、P2 共 ${c.budget_scenario.estimated.priorities.P2} 項。暫緩項目：${c.budget_scenario.deferred.map(esc).join('、') || '無'}。<br>${esc(c.budget_scenario.assumptions)}</p>` : '<p>請補齊工時、時薪及預算後再評估可執行範圍。</p>'}
      <p>預算配置建議　${!c.alternative ? '請先補齊成本與預算' : `${esc(c.alternative.method)}（${c.alternative.candidates} 項）。${c.alternative.status === 'limit' ? '超過 16 項，以下僅為可行範例。' : '優先減少 P1，再減少仍有高優先發現的資產數，再比較 P2、成本與工時。'}建議依序納入 ${c.alternative.included.map(esc).join('、') || '無'}，預估減少 P1 共 ${c.alternative.p1} 項、P2 共 ${c.alternative.p2} 項、高優先資產 ${c.alternative.fewer_assets} 筆，成本 ${amount(c.alternative.cost_twd, ' 元')}。僅為全案試算，仍須核准。`}</p>
      <h4>所選資產的最高曝險</h4>
      <div class="table-wrap" tabindex="0" role="region" aria-label="所選資產的最高曝險"><table><thead><tr><th>資產</th><th>現況</th><th>預估剩餘</th></tr></thead><tbody>
        ${c.assets.map(a => `<tr><td>${esc(a.asset_id)}</td><td>${score(a.before)}</td><td>${score(a.estimated)}</td></tr>`).join('')}
      </tbody></table></div>
      <h4>攻擊路徑假設與可行性（0–10 分）</h4><p>${paths}</p>
      ${c.paths.length ? `<div class="table-wrap" tabindex="0" role="region" aria-label="路徑可行性試算"><table><thead><tr><th>路徑</th><th>節點</th><th>現況</th><th>預估</th></tr></thead><tbody>
        ${c.paths.map(p => `<tr><td>${esc(p.id)}</td><td>${esc(p.nodes.join(' → '))}${p.unknown_nodes.length ? `<br>可能性未知的節點　${esc(p.unknown_nodes.join('、'))}` : ''}</td><td>${p.before}</td><td>${p.estimated}</td></tr>`).join('')}
      </tbody></table></div>` : ''}
      <details><summary>仍有 P1 或 P2 發現的資產數試算</summary>
        <p>原有 ${c.benefits.planned.before} 筆資產。每筆資產只計一次，所有高優先發現都完成根本修正才計入減少數。暫時緩解及其尚未通過前置驗收的相依項目不計入。所有結果均未經驗收。</p>
        <ul>${[['依人工回報', c.benefits.reported], ['依預算', c.benefits.funded], ['依完整排程', c.benefits.planned]].map(([label, b]) =>
          `<li>${label}　${b ? '預估剩餘 ' + b.remaining + ' 筆，減少 ' + b.fewer + ' 筆' +
            (b.cost_per_asset_twd == null ? '' : '，每減少一筆平均人力成本 ' + amount(b.cost_per_asset_twd, ' 元')) : '請補工時、時薪與預算'}</li>`).join('')}</ul>
      </details>
      <h4>驗收與後續追蹤</h4>
      <ul>${c.actions.map(a => `<li><strong>${esc(a.finding_id)} · ${c.planned.blocked.includes(a.finding_id) ? '前置未完成，排程保留原分數' : a.assumed_removed ? '假設根本修正成功' : '暫時緩解，保留原分數'}</strong>
        <br>${esc(a.owner)} · ${esc(a.approval)}<br>${esc(a.verify)}。擬採措施生效後，${esc(a.follow_up)}。</li>`).join('')}</ul>
      <details><summary>依回報剩餘 ${reported.residual.length} 筆發現</summary>
        <ul>${reported.residual.map(f => `<li>${esc(f.asset_id)} · ${score(f)}</li>`).join('')}</ul></details>
      ${c.residual.length ? `<details><summary>根本修正成功後預估剩餘 ${c.residual.length} 筆發現</summary>
        <ul>${c.residual.map(f => `<li>${esc(f.asset_id)} · ${score(f)} · 資料齊備程度${esc(f.confidence)}</li>`).join('')}</ul></details>` : ''}`);
  }

  function exportReport(build, name, description) {
    let text, risks;
    try {
      const value = build();
      text = name ? window.DEMO.exportJSON(value) : value;
      if (typeof text !== 'string' || !text.trim()) throw Error();
      if (new Blob([text]).size > window.DEMO.exportLimit) {
        toast(tx('toast.exportTooLarge'));
        return;
      }
      risks = window.DEMO.exportRisks(text);
      if (!Array.isArray(risks)) throw Error();
    } catch {
      toast(tx('toast.exportCheckFailed'));
      return;
    }
    if (risks.includes('憑證')) {
      toast(tx('toast.exportCredential'));
      return;
    }
    const warning = risks.length ? tx('case.confirmRisks', { risks: risks.join('、') }) : '';
    if ((description || warning) && !window.confirm((description || '') + warning + tx(name ? 'case.confirmDownload' : 'case.confirmCopy'))) return;
    if (name) download(name, text, 'application/json');
    else copyText(text);
  }

  function renderDecision(R, el, expand) {
    const panel = $('#decision-lines', el);
    const diagnostics=window.DEMO.rankingDiagnostics(R.report.data_quality.decision_review,R.thresholds);
    const sampling = R.params.inventoryCompleteness < 100
      ? '<small>依授權資產代碼排序取樣，未納入的資產仍可能有風險。</small>' : '';
    panel.innerHTML = sampling + R.report.executive_summary.decision.lines.map(line => `<p>${esc(line)}</p>`).join('') +
      R.report.data_quality.decision_review.briefing.lines.map(line=>`<small>${esc(line)}</small><br>`).join('') +
      `<small>${esc(window.DEMO.reportTrace(R.report).headline)}</small><br>` +
      `<details><summary${enAttr()}>${isEn() ? 'Trace by full-JSON index' : '依完整 JSON 序號追溯'}</summary><ol>${window.DEMO.briefLinks(R.report.data_quality.decision_review.briefing).map(line=>`<li>${esc(line)}</li>`).join('')}</ol></details>` +
      pathScopeNotes(R.report.data_quality.decision_review).map(line=>`<small>${esc(line)}</small><br>`).join('') +
      rankingNotes(R,diagnostics).map(line=>`<small>${esc(line)}</small><br>`).join('');
    if (isEn()) panel.setAttribute('lang', 'zh-Hant'); else panel.removeAttribute('lang');
    if (expand) {
      panel.hidden = false;
      $('#decision-toggle', el).setAttribute('aria-expanded', 'true');
    }
  }

  function bindComparison(R, el) {
    const controls = $$('[data-remedy]', el);
    if (!controls.length) return;
    const clear = $('#clear-remedies', el), save = $('#dl-comparison', el);
    const planning = $('#planning', el), rows = $('#plan-rows', el);
    const rate = $('#plan-rate', el), budget = $('#plan-budget', el), total = $('#plan-total', el);
    const number = input => input.validity.badInput ? NaN : input.value === '' ? null : input.valueAsNumber;
    let comparison = null;
    function selectRows() {
      const active = new Set(controls.filter(c => c.checked).map(c => c.value));
      for (const row of $$('fieldset', rows)) if (!active.has(row.dataset.id)) row.remove();
      const present = new Set($$('fieldset', rows).map(row => row.dataset.id));
      for (const id of active) {
        if (present.has(id)) continue;
        const row = document.createElement('fieldset');
        row.dataset.id = id;
        row.innerHTML = `<legend>${esc(id)}</legend><div class="plan-inputs">
          <label>${esc(tx('case.hours'))}<input type="number" data-hours min="0" max="1000000"></label>
          <label>${esc(tx('case.fit'))}<select data-fit><option value="unknown">${esc(tx('case.fit.unknown'))}</option><option value="yes">${esc(tx('case.fit.yes'))}</option><option value="no">${esc(tx('case.fit.no'))}</option></select></label>
          <label>${esc(tx('case.extra'))}<input type="number" data-extra min="0" max="1000000"></label>
          <label>${esc(tx('case.state'))}<select data-state><option value="pending">${esc(tx('case.state.pending'))}</option><option value="partial">${esc(tx('case.state.partial'))}</option>
          ${R.recs.find(r => r.finding_id === id).plan.kind === '根本修正' ? `<option value="reviewed">${esc(tx('case.state.reviewed'))}</option>` : ''}</select></label>
          <label class="checkbox-row" hidden><input type="checkbox" data-evidence>${esc(tx('case.evidence'))}</label></div>
          <details><summary>${esc(tx('case.after'))}</summary><div class="plan-inputs">${controls.filter(c => c.value !== id).map(c =>
            `<label class="checkbox-row"><input type="checkbox" data-after value="${esc(c.value)}">${esc(c.value)}</label>`).join('')}</div></details>`;
        rows.append(row);
      }
      if (!active.size) rate.value = budget.value = total.value = '';
      planning.hidden = !active.size;
      update();
    }
    function update() {
      const choices = $$('fieldset', rows).map(row => {
        const state = $('[data-state]', row).value, evidence = $('[data-evidence]', row);
        evidence.parentElement.hidden = state !== 'reviewed';
        if (state !== 'reviewed') evidence.checked = false;
        return { id: row.dataset.id, hours: number($('[data-hours]', row)), state, checked: evidence.checked,
          fit: $('[data-fit]',row).value, extra: number($('[data-extra]',row)),
          after: $$('[data-after]:checked', row).map(c => c.value) };
      });
      const plan = window.DEMO.planRemediation(R, choices, { rate: number(rate), budget: number(budget), totalBudget:number(total) });
      comparison = plan?.error ? null : plan;
      window.DEMO.applyDecision(R, comparison, choices.length > 0 && !comparison);
      renderDecision(R, el, !!choices.length);
      clear.disabled = !controls.some(c => c.checked);
      save.disabled = !comparison;
      $('#comparison-status', el).textContent = comparison
        ? tx('case.selected', { n: choices.length, left: comparison.reported.snapshot.count }) +
          (comparison.resources.minimum_shortfall_twd > 0 ? tx('case.overBudget') : '')
        : clear.disabled ? tx('case.noneSelected') : '';
      // 錯誤訊息來自引擎（planRemediation）時維持中文；引擎沒給訊息時用介面字串
      $('#comparison-result', el).innerHTML = comparison ? comparisonResults(comparison)
        : clear.disabled ? '' : plan?.error ? `<p role="alert" class="callout warn"${zhAttr()}>${esc(plan.error)}</p>` : `<p role="alert" class="callout warn">${esc(tx('case.ambiguous'))}</p>`;
    }
    planning.addEventListener('input', update);
    controls.forEach(c => c.addEventListener('change', selectRows));
    clear.addEventListener('click', () => {
      discardExports();
      controls.forEach(c => { c.checked = false; });
      selectRows();
      controls[0].focus();
    });
    save.addEventListener('click', () => {
      if (comparison) exportReport(() => comparison, 'remediation-simulation.json', tx('case.comparisonNote'));
    });
  }

  function viewCase(el) {
    const data = D.caseData;
    if (!data) { el.innerHTML = `<p>${esc(tx('case.empty'))}</p>`; return; }
    const params = JSON.parse(JSON.stringify(window.DEMO.DEFAULTS));
    // 未提供的檔案不得在重設時重新啟用。
    const auth = data.scope?.authorized_scope;
    const optional = { identities: 'identities', controls: 'controls', exposures: 'exposures',
      threatIntel: 'threatIntel', misconfig: 'misconfigurations', topology: 'topology' };
    for (const [toggle, key] of Object.entries(optional)) params.inputs[toggle] = data[key] != null;
    // 權重名稱：WEIGHT_LABEL 是報告句子（權重敏感、穩定度）用的中文；滑桿的標籤用字串表的 case.weight.<key>
    const WEIGHT_LABEL = { exposure: '外部曝露', exploit: '利用可能性', identity: '身分弱點', control: '控制缺口', intel: '威脅情資', impact: '業務影響' };
    const yesNo = (v) => esc(tx(v ? 'case.yes' : 'case.no'));
    el.innerHTML = `
      ${heading('/case', esc(tx('case.titlePrefix')) + esc(typeof data.scope?.organization === 'string' ? data.scope.organization.replace(/（虛構）$/, '') : tx('case.noOrg')) + ` <span class="small">${esc(tx('case.synthetic'))}</span>`)}
      <div class="callout danger">${tx('case.rulesHtml')}</div>
      <div class="two-col">
        <div>
          <div class="card">
            <h2 class="case-title">${esc(tx('case.inputs'))}</h2>
            <div id="input-toggles">${['exposures', 'epss', 'identities', 'misconfig', 'controls', 'threatIntel', 'topology'].map(k => `<label class="checkbox-row"><input type="checkbox" data-input="${k}" ${params.inputs[k] ? 'checked' : 'disabled'}> ${esc(tx(`case.input.${k}`))}</label>`).join('')}</div>
            <div class="range-row"><label for="inv">${esc(tx('case.inventory'))}</label><input type="range" id="inv" min="0" max="100" step="1" value="100"><span id="inv-v">100%</span></div>
            <label class="checkbox-row">${esc(tx('case.appetite'))} <select id="appetite"><option value="strict">${esc(tx('case.appetite.strict'))}</option><option value="balanced" selected>${esc(tx('case.appetite.balanced'))}</option><option value="tolerant">${esc(tx('case.appetite.tolerant'))}</option></select></label>
            <details id="weights"><summary>${esc(tx('case.weights'))}</summary>${Object.keys(params.weights).map(k => `<div class="range-row"><label for="w-${k}">${esc(tx(`case.weight.${k}`))}</label><input type="range" id="w-${k}" data-weight="${k}" min="0" max="2" step="0.1" value="${params.weights[k]}"><span id="w-${k}-v">${params.weights[k]}</span></div>`).join('')}<label class="checkbox-row"><input type="checkbox" id="paired-weights">${esc(tx('case.paired'))}</label><div class="small" id="stability"${zhAttr()}></div></details>
            <h3>${esc(tx('case.share'))}</h3>
            <p class="small">${esc(tx('case.shareNote'))}</p>
            <div class="btn-row"><button class="btn small" id="copy-summary">${esc(tx('case.copySummary'))}</button><button class="btn small secondary" id="dl-safe">${esc(tx('case.dlSafe'))}</button></div>
            <h3>${esc(tx('case.full'))}</h3>
            <p class="small">${esc(tx('case.fullNote'))}</p>
            <div class="btn-row"><button class="btn small secondary" id="reset">${esc(tx('case.reset'))}</button><button class="btn small secondary" id="dl-json">${esc(tx('case.dlJson'))}</button><button class="btn small secondary" id="copy-md">${esc(tx('case.copyMd'))}</button></div>
          </div>
          <div id="case-progress" role="status"></div>
          <button id="case-cancel" hidden>${esc(tx('case.cancel'))}</button>
          <button id="case-retry" hidden>${esc(tx('case.retry'))}</button>
          <div id="case-output"></div>
        </div>
        <aside>
          <div class="card"><strong>${esc(tx('case.files'))}</strong><div class="doc-toc">${['assets.csv', 'vulnerabilities.csv', 'identities.csv', 'misconfigurations.csv', 'controls.json', 'threat-intel.json', 'topology.json', 'exposures.json', 'scope.json'].map(f => `<a href="https://github.com/chinchiang/GartnerPreemptiveCybersecurity_Claude/blob/main/examples/synthetic-org/${f}" target="_blank" rel="noopener">${f}</a>`).join('')}</div>
          <p class="small">${esc(tx('case.scope'))}${esc(auth?.authorization_reference || tx('case.notGiven'))}${esc(tx('case.activeTesting'))}<strong>${yesNo(auth?.active_testing_authorized === true)}</strong>${esc(tx('case.externalScanning'))}<strong>${yesNo(auth?.external_scanning_authorized === true)}</strong>${esc(tx('case.masking'))}<strong>${data.scope?.reporting?.mask_identifiers === false ? yesNo(false) : esc(tx('case.yesDefault'))}</strong></p></div>
          <div class="card" id="rules-card"><strong>${esc(tx('case.rulesSummary'))}</strong><p class="small"${zhAttr()}>${window.DEMO.rulesSummary().map(esc).join('<br>')}</p></div>
        </aside>
      </div>
      ${subheading('APPENDIX', esc(tx('case.appendix')))}
      ${data.expectedOutput ? docDetails(tx('case.expectedOutput'), data.expectedOutput, { shift: 2, zhOnly: true }) : ''}
      ${D.extra.syntheticReadme ? docDetails(tx('case.syntheticReadme'), D.extra.syntheticReadme, { shift: 2, zhOnly: true }) : ''}`;
    let last;
    // 資產名稱：讀 analyze() 結果裡正規化過的資產（R.rows，#262），清單裡有 null 時不出錯
    const assetName = (R) => (id) => R.rows.assets.find(a => a.asset_id === id)?.name || id;
    const categoryName = { assets: '資產', vulnerabilities: '弱點', identities: '身分', misconfigurations: '設定基準',
      exposures: '外部曝險', controls: '控制措施', threatIntel: '威脅情資', topology: '拓樸', epss: 'EPSS/KEV' };
    function changeLabel(c) {
      return WEIGHT_LABEL[c.key] + '調至 ' + c.weight + ' → ' + c.priority;
    }

    function weightNote(R, index) {
      const changes = R.report.exposure_priorities.items[index].weight_changes;
      if (!changes.length) return R.report.data_quality.decision_review.weight_trials ? '<br>本次未跨級' : '';
      return `<details><summary${enAttr()}>${esc(tx('case.weightSensitive'))}</summary>` + changes.map(c => esc(changeLabel(c))).join('<br>') + '</details>';
    }

    function showStability() {
      const target = $('#stability');
      target.textContent = '';
      if (!last || !$('#weights').open) return;
      const paired = $('#paired-weights').checked;
      const trials = window.DEMO.weightStability(data, params, paired);
      if (!trials.length) {
        target.textContent = '沒有可比較的發現。';
        return;
      }
      const changed = trials.filter(t => t.changes.length);
      const p1 = changed.filter(t => t.changes.some(c => (c.before.priority === 'P1') !== (c.after.priority === 'P1')));
      const label = t => Object.entries(t.update ?? { [t.key]: t.weight })
        .map(([key, value]) => esc(WEIGHT_LABEL[key]) + '調至 ' + value).join('、');
      target.innerHTML = `每次調整${paired ? '兩項' : '一項'}權重，各 ±0.1，同分並列。共 ${trials.length} 次試算，其中 ${changed.length} 次改變優先級或名次，${p1.length} 次改變 P1 名單。<details><summary>查看變動明細</summary><ul>${changed.map(t =>
        `<li>${label(t)}，${t.changes.map(({ id, before, after }) =>
          `${esc(id)}（${before.priority} 第 ${before.rank} 名 → ${after.priority} 第 ${after.rank} 名）`).join('、')}</li>`).join('')}</ul></details>`;
    }
    $('#paired-weights').addEventListener('change', showStability);
    $('#weights').addEventListener('toggle', showStability);
    const output = $('#case-output'), progress = $('#case-progress');
    const cancel = $('#case-cancel'), retry = $('#case-retry');
    const large = [data.assets, data.vulnerabilities, data.topology?.edges].some(list => list?.length >= 200);
    let generation = 0;
    function stop(message) {
      generation++;
      last = null;
      output.replaceChildren();
      output.setAttribute('aria-busy', 'false');
      progress.classList.remove('sr-only');
      progress.textContent = message;
      cancel.hidden = true;
      retry.hidden = false;
    }
    cancel.addEventListener('click', () => {
      stop(tx('case.cancelled'));
      retry.focus();
    });
    retry.addEventListener('click', draw);
    async function draw() {
      const run = ++generation;
      const stage = async message => {
        progress.textContent = message;
        await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
        return generation === run && output.isConnected;
      };
      discardExports();
      last = null;
      const buttons = $$('#dl-json, #copy-md, #dl-safe, #copy-summary', el);
      buttons.forEach(b => { b.disabled = true; });
      output.replaceChildren();
      output.setAttribute('aria-busy', 'true');
      progress.classList.remove('sr-only');
      showStability();
      cancel.hidden = !large;
      if (document.activeElement === retry) (large ? cancel : $('#reset')).focus();
      retry.hidden = true;
      let R;
      try {
        if (large && !await stage(tx('case.progress1'))) return;
        R = window.DEMO.analyze(data, params);
        if (!R.refused) {
          if (large && !await stage(tx('case.progress2'))) return;
          R.report = window.DEMO.toSchema(R, data, 'demo-engine (website) / skill 1.0.0');
          if (large && !await stage(tx('case.progress3'))) return;
          renderResults(R);
          last = R;
          showStability();
        }
      } catch (error) {
        if (error?.code !== 'PATH_LIMIT') {
          stop(tx('case.failed'));
          return;
        }
        R = { refused: true, reason: error.message };
      }
      output.setAttribute('aria-busy', 'false');
      progress.classList.add('sr-only');
      progress.textContent = R.refused ? '' : tx('case.done', { n: R.findings.length });
      if (document.activeElement === cancel) $('#reset').focus();
      cancel.hidden = true;
      buttons.forEach(b => { b.disabled = !!R.refused; });
      if (R.refused) {
        $('#case-output').innerHTML = `<p role="alert" class="callout danger"${zhAttr()}>${esc(R.reason)}</p>`;
      }
    }
    function renderResults(R) {
      // 僅分頁顯示，保留原始索引及完整的試算、匯出資料。
      const pages = [];
      function rows(list, label, format) {
        const size = 50;
        const html = start => list.slice(start, start + size).map((item, i) => format(item, start + i)).join('');
        if (list.length > size) pages.push({ label, size, count: list.length, html });
        return html(0);
      }
      const review = R.report.data_quality.decision_review;
      const evidence = review.evidence;
      const diagnostics=window.DEMO.rankingDiagnostics(review,R.thresholds);
      const ranks = new Map(review.rank_review.map(r => [r.finding_id,r]));
      const segmentNote = segmentNotes(evidence.segments);
      const trial = new Map(evidence.without_entry.map(f => [f.finding_id, f]));
      const inventory = window.DEMO.inventoryView(R.rows.assets, R.params.inventoryCompleteness).basis;
      const z = zhAttr(), en = enAttr(), th = (keys) => keys.map(k => `<th>${esc(tx(`case.col.${k}`))}</th>`).join('');
      $('#case-output').innerHTML = `${window.I18N.notice(esc(tx('case.reportNote')))}
        <p id="inventory-summary"${z}>模擬清冊完整度 ${R.params.inventoryCompleteness}%，授權清冊共 ${inventory.authorized_assets} 筆，本次納入 ${inventory.analyzed_assets} 筆。${inventory.analyzed_assets ? '' : '沒有可分析的資產，無法判斷風險。'}</p>
        <div class="card" id="decision-review"><button type="button" id="decision-toggle" aria-expanded="false" aria-controls="decision-lines" title="${esc(tx('case.decisionToggle'))}"><strong>${esc(tx('case.decisionReview'))}</strong></button> ${zhSpan(`${esc(R.report.executive_summary.decision_note)}
          <br>空白或停用 ${review.empty_or_disabled.map(key => categoryName[key]).join("、") || "無"}，連線期間不全 ${review.incomplete_periods} 筆。單項權重各調整 ±0.1，共 ${review.weight_trials} 次，僅比較優先級。`)}<div id="decision-lines" hidden></div></div>
        ${evidence.rejected_observations || evidence.ambiguous_pairs || evidence.conflicting_pairs ? `<p${z}>觀測日不符 ${evidence.rejected_observations} 筆，缺獨立代碼或說明 ${evidence.ambiguous_pairs} 組，信任或同碼描述矛盾 ${evidence.conflicting_pairs} 組。請核對觀測日、連線代碼及原始紀錄。</p>` : ''}
        ${R.missingSummary.length ? `<div class="callout warn"${z}><strong>資料缺漏影響：</strong>${R.missingSummary.map(esc).join('；')}。請依各筆發現的資料齊備程度判讀，輸出應視為「初步」。</div>` : `<div class="callout ok">${esc(tx('case.reviewOk'))}</div>`}
        <div class="card"><h2 class="card-h">${esc(tx('case.o1.title'))}</h2>
        <p class="small">${esc(tx('case.o1.note'))}</p>
        <div class="table-wrap"><table><thead><tr>${th(['priority', 'asset', 'finding', 'score', 'likelihood', 'impact', 'confidence', 'basis'])}</tr></thead>
        <tbody${z}>${rows(R.findings, tx('case.o1'), (f, index) => `<tr><td><span class="score ${f.priority}">${f.priority}</span>${weightNote(R, index)}</td><td>${esc(f.asset.name)}<br><span class="small">${esc(f.asset.type)}${f.asset.internet_exposed ? enSpan(esc(tx('case.internetExposed'))) : ''}</span></td><td>${esc(f.title)}<br><span class="small">${esc(f.vuln_id)} · CVSS ${f.cvss_base}</span></td><td><strong>${f.score}</strong><progress class="bar" aria-hidden="true" value="${f.score}" max="100"></progress></td><td>${window.DEMO.format1(f.likelihood)}</td><td>${window.DEMO.format1(f.impact)}</td><td>${f.confidence}${f.missing.length ? `<br><span class="small">${enSpan(esc(tx('case.missing')))}${f.missing.map(esc).join('、')}</span>` : ''}</td><td class="small">${f.factors.map(esc).join('；')}<details><summary${en}>${esc(tx('case.checkSources'))}</summary>vulnerabilities.csv · ${esc(f.finding_id)}<br>assets.csv · ${esc(f.asset_id)}
          <br>${esc(calibrationNote(review.calibration[index]))}
          <br>${esc(rankNote(ranks.get(f.finding_id)))}
          <br>${esc(auditNote(review.score_audit, index))}<br>${esc(precisionNote(review,index))}
          <br>${esc(diagnosticNote(f,diagnostics.rows[index]))}
          <br>不計入口加分 → ${trial.get(f.finding_id)?.score ?? f.score}（${trial.get(f.finding_id)?.priority ?? f.priority}），僅供試算
          <br>限制範圍前的可能性 × 影響為 ${f.sensitivity.raw_likelihood} × ${f.sensitivity.raw_impact}（顯示至一位小數）
          <br>利用與情資加分 ${f.sensitivity.signal_sum}，控制減分 ${f.sensitivity.control_credit}
          <br>相關訊號只取最高項 → ${f.sensitivity.strongest_only.score}（${f.sensitivity.strongest_only.priority}）
          <br>保留缺口但不扣控制分 → ${f.sensitivity.without_credit.score}（${f.sensitivity.without_credit.priority}）</details>
          ${[f.sensitivity.strongest_only, f.sensitivity.without_credit].some(s => s.priority !== f.priority) ? `<strong${en}>${esc(tx('case.crossesLevel'))}</strong>` : ''}
          ${f.score === 0 ? enSpan(esc(tx('case.zeroScore'))) : ''}</td></tr>`)}</tbody></table></div>
        <p class="small">${esc(tx('case.thresholds'))}${[0, 1, 2].map(i => `P${i + 1} ≥ ${R.thresholds[i]}`).join(isEn() ? ', ' : '、')}${esc(tx('case.thresholdsAppetite', { appetite: tx(`case.appetite.${R.params.riskAppetite}`) }))}</p></div>
        <div class="card"><h2 class="card-h">${esc(tx('case.o2.title'))}</h2>
        ${R.hypotheses.length ? `<div class="table-wrap"><table><thead><tr><th>#</th>${th(['path', 'hops', 'feasibility', 'hypothesisBasis', 'coverage', 'status'])}</tr></thead><tbody${z}>${rows(R.hypotheses, tx('case.o2'), (h, i) => `<tr><td>${esc(h.id)}</td><td>internet → ${h.nodes.map(assetName(R)).map(esc).join(' → ')}</td><td>${h.hops}</td><td><strong>${h.feasibility}</strong><progress class="bar" aria-hidden="true" value="${h.feasibility * 10}" max="100"></progress></td><td class="small">${h.edges.map(e => esc(e.via)).join(' → ')}<details><summary${en}>${esc(tx('case.checkTopology'))}</summary>${esc(evidence.path_basis[i])}<br>${esc(pathNote(review.path_checks[i]))}<br>${esc(evidenceNote(review.path_assurance.support,i) + stepNote(review.path_assurance.routes[i]))}<br>${esc(segmentNote(h))}<br>topology.json · internet → ${h.nodes.map(esc).join(' → ')}（待驗證）<br>${h.conditions.map(esc).join('<br>')}</details></td><td class="small">${h.coverage.map(esc).join('<br>') || enSpan(esc(tx('case.noCoverage')))}</td><td><span class="pill">${esc(h.status)}</span><br>${esc(R.report.attack_path_hypotheses.items[i].period_review)}</td></tr>`)}</tbody></table></div>` : R.params.inputs.topology ? `<p>${esc(tx('case.noPaths'))}</p>` : `<p>${esc(tx('case.noTopology'))}</p>`}
        <p class="small">${tx('case.o2.noteHtml')}</p></div>
        <div class="card"><h2 class="card-h">${esc(tx('case.o3.title'))}</h2>
        <div class="table-wrap"><table><thead><tr>${th(['prio', 'asset', 'action', 'owner', 'effort', 'verify', 'approval'])}</tr></thead><tbody${z}>${rows(R.recs, tx('case.o3'), (r, i) => `<tr><td><span class="score ${r.priority}">${r.priority}</span></td><td>${esc(r.asset)}<br>${esc(r.finding_id)}</td><td>${esc(r.plan.kind)} · ${esc(r.action)}
          <details><summary${en}>${esc(tx('case.changeTracking'))}</summary>建議 ${review.follow_up[i].review_days} 天內複核，${esc(review.follow_up[i].checkpoint)}<br>${esc(r.plan.impact)}<br>${esc(r.plan.dependency)}<br>補償措施建議：${esc(r.plan.compensation)}<br>殘餘風險：${esc(r.plan.residual)}</details></td><td>${esc(r.owner)}</td><td>${esc(r.effort)}</td><td class="small">${esc(r.verify)}</td><td class="small">${esc(r.approval)}</td></tr>`)}</tbody></table></div>
        ${R.compensating.length ? `<h3>${esc(tx('case.compensating'))}</h3><ul${z}>${R.compensating.map(c => `<li><strong>${esc(c.control)}</strong>：缺口 ${esc(c.gaps)}${c.note ? `（${esc(c.note)}）` : ''}</li>`).join('')}</ul>` : ''}</div>
        ${comparisonPanel(R)}
        <div class="card"><h2 class="card-h">${esc(tx('case.o4.title'))}</h2>
        <div class="table-wrap"><table><thead><tr><th>#</th>${th(['hypothesis', 'method', 'authorization', 'exclusions', 'success'])}</tr></thead><tbody${R.validation.length ? z : ''}>${rows(R.validation, tx('case.o4'), v => `<tr><td>${v.id}</td><td>${esc(v.hypothesis)}</td><td>${esc(v.method)}</td><td>${esc(v.requires)}</td><td class="small">${v.scope_exclusions.map(esc).join('；') || '—'}</td><td>${esc(v.success)}</td></tr>`) || `<tr><td colspan="6">${esc(tx('case.noValidation'))}</td></tr>`}</tbody></table></div></div>
        <div class="card"><h2 class="card-h">${esc(tx('case.o6title'))}</h2><ol class="steps"${z}>${R.reviewPoints.map(p => `<li><strong>${esc(p.stage)}</strong>（${esc(p.who)}）：${esc(p.what)}</li>`).join('')}</ol></div>
        <div class="card"><h2 class="card-h">${esc(tx('case.o5title'))}</h2>${zhDoc(`${md(R.summary.header)}<p>${esc(R.report.executive_summary.decision_note)}</p>${md(R.summary.text)}`)}<p class="small">${R.summary.masked ? esc(tx('case.maskedNote')) : ''}${esc(tx('case.summaryLength', { n: R.summary.length }))}</p></div>
        <div class="card"><h2 class="card-h">${esc(tx('case.o8title'))}</h2><div class="table-wrap"><table><thead><tr>${th(['metric', 'current', 'target', 'judgement'])}</tr></thead><tbody${z}>${R.metrics.map(m => `<tr><td>${esc(m.name)}</td><td>${esc(m.value)}</td><td>${esc(m.target)}</td><td>${esc(m.status)}</td></tr>`).join('')}</tbody></table></div>
        <h3>${esc(tx('case.timeline'))}</h3><div class="timeline">${[['T+0', 'case.t0'], [tx('case.days2'), 'case.t2'], [tx('case.days7'), 'case.t7'], [tx('case.days14'), 'case.t14'], [tx('case.weekly'), 'case.tWeekly']].map(([t, d]) => `<div class="ev"><strong>${esc(t)}</strong> ${esc(tx(d))}</div>`).join('')}</div></div>`;
      const tables = $$('.table-wrap', output);
      for (const wrap of tables) {
        wrap.tabIndex = 0;
        wrap.setAttribute('role', 'region');
        wrap.setAttribute('aria-label', wrap.closest('.card').querySelector('h2').textContent);
      }
      for (const { label, size, count, html } of pages) {
        const wrap = tables.find(t => t.getAttribute('aria-label').includes(label));
        const controls = document.createElement('div');
        controls.className = 'btn-row';
        controls.innerHTML = `<button class="btn small" aria-label="${esc(tx('case.prevLabel', { label }))}">${esc(tx('case.prev'))}</button>
          <span role="status"></span><button class="btn small" aria-label="${esc(tx('case.nextLabel', { label }))}">${esc(tx('case.next'))}</button>`;
        const [prev, next] = $$('button', controls);
        let start = 0;
        function move(delta) {
          start += delta;
          if (delta) $('tbody', wrap).innerHTML = html(start);
          prev.disabled = start === 0;
          next.disabled = start + size >= count;
          $('span', controls).textContent = tx('case.pageStatus', { label, from: start + 1, to: Math.min(start + size, count), count });
          if (delta && (prev.disabled || next.disabled)) (prev.disabled ? next : prev).focus();
        }
        prev.onclick = () => move(-size);
        next.onclick = () => move(size);
        wrap.before(controls);
        move(0);
      }
      renderDecision(R, el, false);
      $('#decision-toggle', el).onclick = event => {
        const panel = $('#decision-lines', el);
        panel.hidden = !panel.hidden;
        event.currentTarget.setAttribute('aria-expanded', String(!panel.hidden));
      };
      bindComparison(R, el);
    }
    function reportMd(R) {
      const review = R.report.data_quality.decision_review;
      const diagnostics=window.DEMO.rankingDiagnostics(review,R.thresholds);
      const { evidence, follow_up, calibration, path_checks } = review;
      const ranks = new Map(review.rank_review.map(r => [r.finding_id,r]));
      const segmentNote = segmentNotes(evidence.segments);
      const trial = new Map(evidence.without_entry.map(f => [f.finding_id, f]));
      const trace = R.report.data_quality.traceability;
      const states = {pending:'待驗證',partial:'部分改善',reviewed:'人工回報已改善，證據待查'};
      const links = trace.assets.map(row => [
        row.asset_id, '發現 ' + (row.findings.join('、') || '無'),
        '假設 ' + (row.paths.join('、') || '無'), '措施 ' + (row.actions.join('、') || '無')
      ].join(' · '));
      const checks = (trace.reviews || []).map(row =>
        row.finding_id + ' · ' + states[row.state] + (row.blocked ? ' · 前置受阻' : '') +
        ' · 前置 ' + (row.after.join('、') || '無'));
      const proposals = trace.proposals.map(row => row.path_id + ' · 驗證提案 ' + row.validation_id + '，尚未執行');
      const budget = window.DEMO.budgetReview(R.findings,trace.reviews,trace.allocation?.assessment,
        trace.allocation?.hourly_twd,R.report.executive_summary.decision.budget);
      const reportTrace=window.DEMO.reportTrace(R.report);
      const crosswalk = [...rankingNotes(R,diagnostics),...window.DEMO.briefLinks(review.briefing),...reportTrace.links,
        ...review.follow_up.map((f,i)=>'改善建議 '+(i+1)+'　建議 '+f.review_days+' 天內複核，'+f.checkpoint),
        ...assessmentNotes(trace.allocation?.assessment,trace.reviews),...budgetNotes(budget),
        ...effectNotes(trace.allocation),...links,...proposals,...checks].map(line => '- ' + line).join('\n');
      return `# 先制型曝險分析報告（合成示範）\n\n## 管理摘要\n\n${R.summary.header}\n\n${R.report.executive_summary.decision.lines.join('\n\n')}\n\n${review.briefing.lines.join('\n\n')}\n\n${reportTrace.headline}\n\n${R.report.executive_summary.decision_note}\n\n${window.DEMO.decisionBrief(review)}。詳見曝險優先序與路徑段次。\n\n模擬清冊完整度 ${R.params.inventoryCompleteness}%，授權清冊共 ${R.rows.assets.length} 筆，本次納入 ${R.rows.assets.length - R.hidden.length} 筆。\n\n${R.summary.text}\n\n## 技術追溯\n\n依同一資產關聯，不能據此推定因果。措施及驗收依發現編號核對。\n\n${crosswalk || '無可對照項目'}\n\n## 曝險優先序\n\n| 優先序 | 資產 | 發現 | 分數 | 資料齊備程度 | 依據 |\n|---|---|---|---|---|---|\n${R.findings.map((f, i) => `| ${f.priority} | ${f.asset.name} | ${f.finding_id} · ${f.title} (${f.vuln_id}) | ${f.score} | ${f.confidence} | ${[...f.factors, rankNote(ranks.get(f.finding_id)), calibrationNote(calibration[i]), auditNote(review.score_audit, i), precisionNote(review,i), diagnosticNote(f,diagnostics.rows[i]), ...(trial.has(f.finding_id) ? ['不計入口加分試算 ' + trial.get(f.finding_id).score + ' ' + trial.get(f.finding_id).priority] : []), ...R.report.exposure_priorities.items[i].weight_changes.map(changeLabel)].join('；')} |`).join('\n')}\n\n## 攻擊路徑假設（status: hypothesis，未驗證）\n\n${pathScopeNotes(review).join('\n\n')}\n\n${R.hypotheses.map((h, i) => `${h.id}. ${R.report.attack_path_hypotheses.items[i].period_review} · ${evidence.path_basis[i]} · ${pathNote(path_checks[i])} · ${evidenceNote(review.path_assurance.support,i) + stepNote(review.path_assurance.routes[i])} · ${segmentNote(h)} · internet → ${h.nodes.map(assetName(R)).join(' → ')}（可行性 ${h.feasibility}/10）`).join('\n')}\n\n## 改善建議\n\n${R.recs.map((r, i) => `- ${r.finding_id} [${r.priority}] ${r.asset}：${r.action}（負責：${r.owner}；核准：${r.approval}）。建議 ${follow_up[i].review_days} 天內複核，${follow_up[i].checkpoint}。${r.plan.dependency}。驗收方式為${r.verify}。${r.plan.residual}。`).join('\n')}\n\n## 安全驗證計畫（提案）\n\n${R.validation.map(v => `- ${v.id} ${v.hypothesis}：${v.method}；${v.requires}`).join('\n')}\n\n## 人工審查點\n\n${R.reviewPoints.map(p => `- ${p.stage}（${p.who}）：${p.what}`).join('\n')}\n\n## 追蹤指標\n\n${R.metrics.map(m => `- ${m.name}：${m.value}（示範目標 ${m.target}，${m.status}）`).join('\n')}\n\n> 所有資料為合成；評分規則為本專案示範用簡化規則，非 Gartner 公式；語言模型或引擎皆未驗證實際曝險。`;
    }
    const setParamsFromUI = () => {
      $$('[data-input]', el).forEach(c => { params.inputs[c.dataset.input] = c.checked; });
      params.inventoryCompleteness = Number($('#inv').value); $('#inv-v').textContent = `${$('#inv').value}%`;
      params.riskAppetite = $('#appetite').value;
      $$('[data-weight]', el).forEach(r => { params.weights[r.dataset.weight] = Number(r.value); $(`#w-${r.dataset.weight}-v`).textContent = r.value; });
    };
    $$('[data-input]', el).forEach(c => c.addEventListener('change', () => { setParamsFromUI(); draw(); }));
    $('#inv').addEventListener('input', () => { setParamsFromUI(); draw(); });
    $('#appetite').addEventListener('change', () => { setParamsFromUI(); draw(); });
    $$('[data-weight]', el).forEach(r => r.addEventListener('input', () => { setParamsFromUI(); draw(); }));
    $('#reset').addEventListener('click', () => {
      $('#paired-weights').checked = false;
      const def = window.DEMO.DEFAULTS;
      $$('[data-input]', el).forEach(c => { c.checked = !c.disabled; });
      $('#inv').value = def.inventoryCompleteness; $('#appetite').value = def.riskAppetite;
      $$('[data-weight]', el).forEach(r => { r.value = def.weights[r.dataset.weight]; });
      setParamsFromUI(); draw(); toast(tx('toast.paramsReset'));
    });
    const restricted = () => tx('case.restricted');
    $('#dl-json').addEventListener('click', () => last && exportReport(() => last.report, 'preemptive-analysis-output.json', restricted() + tx('case.restrictedJson')));
    $('#copy-md').addEventListener('click', () => last && exportReport(() => reportMd(last), null, restricted()));
    $('#dl-safe').addEventListener('click', () => last && exportReport(() => window.DEMO.shareReport(last, true),
      'deidentified-analysis.json', tx('case.safeNote')));
    $('#copy-summary').addEventListener('click', () => last && exportReport(() => window.DEMO.shareReport(last)));
    draw();
  }

  // ---------- 證據與來源 ----------
  function viewSources(el, q) {
    const TYPE = Object.fromEntries(['gartner', 'third-party', 'vendor', 'platform-doc', 'standard'].map(k => [k, esc(tx(`sources.type.${k}`))]));
    const sources = D.sources.map(localized), all = esc(tx('common.all'));
    const state = { type: q.type || 'all', verification: q.verification || 'all', text: '' };
    const evidence = D.extra.evidence || [];
    // 待處理與已完成分開呈現：混在一起時「（已完成）」前綴會被當成還沒做的事。
    const todo = D.todo.map(localized);
    const pendingTodo = todo.filter(t => t.status !== 'done');
    const doneTodo = todo.filter(t => t.status === 'done');
    const todoTable = (items, heads, withDate = false) => `<div class="table-wrap"><table><thead><tr>${heads.map(h => `<th>${esc(tx(h))}</th>`).join('')}${withDate ? `<th>${esc(tx('sources.done.date'))}</th>` : ''}</tr></thead><tbody>${items.map(t => `<tr><td>${md(t.item)}</td><td>${md(t.why)}</td><td>${md(t.how)}</td>${withDate ? `<td>${esc(t.resolvedAt || '')}</td>` : ''}</tr>`).join('')}</tbody></table></div>`;
    el.innerHTML = `
      ${heading('/sources', esc(navName('sources')))}
      <p class="lead">${tx('sources.leadHtml', { levels: Object.entries(VERIFICATION).map(([k, c]) => `<span class="pill ${c}">${esc(verLabelOf(k))}</span>`).join('') })}</p>
      <div class="filters" role="search" aria-label="${esc(tx('sources.filters'))}"><label>${esc(tx('common.type'))} <select id="s-type"><option value="all">${all}</option>${Object.entries(TYPE).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label><label>${esc(tx('sources.verification'))} <select id="s-ver"><option value="all">${all}</option>${Object.keys(VERIFICATION).map(k => `<option value="${k}">${esc(verLabelOf(k))}</option>`).join('')}</select></label><label>${esc(tx('common.keyword'))} <input type="text" id="s-text" placeholder="${esc(tx('sources.placeholder'))}"></label><span class="small" id="s-count" role="status"></span></div>
      <div id="src-list"></div>
      ${subheading('OPEN ITEMS', esc(tx('sources.openItems', { n: pendingTodo.length })))}
      ${todoTable(pendingTodo, ['sources.todo.item', 'sources.todo.why', 'sources.todo.how'])}
      ${doneTodo.length ? `<h3>${esc(tx('sources.done'))}</h3>${todoTable(doneTodo, ['sources.todo.item', 'sources.done.result', 'sources.done.followUp'], true)}` : ''}
      ${subheading('LINK CHECK', esc(tx('sources.linkCheck')))}
      <div class="card">${md(localText('LINK_CHECK_NOTE') || tx('sources.linkCheckNone'))}${D.extra.linkCheck ? docDetails(tx('sources.linkCheckTable'), D.extra.linkCheck, { shift: 2, zhOnly: true }) : ''}</div>
      ${evidence.length ? `${subheading('RAW EVIDENCE', esc(tx('sources.evidence')))}<p class="small">${tx('sources.evidenceNoteHtml')}</p>${evidence.map(e => docDetails(e.title, e.body, { shift: 2, zhOnly: window.I18N.mostlyChinese(e.body), titleFromFile: true })).join('')}` : ''}`;
    if (isEn()) $$('.doc-details .doc', el).forEach(markChinese);
    const verLabel = (s) => { const v = s.verification || (s.paywalled ? 'summary' : undefined); const c = VERIFICATION[v]; return c ? `<span class="pill ${c}">${esc(verLabelOf(v))}</span>` : `<span class="pill">${esc(tx('sources.notStated'))}</span>`; };
    const searchable = (s) => [s.id, s.title, s.publisher, s.url, s.note, s.date].join(' ').toLowerCase();
    function draw() {
      const list = sources.filter(s => (state.type === 'all' || s.type === state.type) && (state.verification === 'all' || (s.verification || (s.paywalled ? 'summary' : '')) === state.verification) && (!state.text || searchable(s).includes(state.text.toLowerCase())));
      $('#s-count').textContent = tx('sources.count', { n: list.length, total: sources.length });
      const col = (key) => `<th>${esc(tx(key))}</th>`;
      $('#src-list').innerHTML = `<div class="table-wrap"><table class="src-table"><thead><tr><th>ID</th>${['sources.col.title', 'sources.col.publisher', 'sources.col.date', 'sources.col.accessed', 'common.type', 'sources.col.verification', 'sources.col.paywall', 'sources.col.note'].map(col).join('')}</tr></thead><tbody>${list.map(s => `<tr id="src-${esc(s.id)}" ${q.focus === s.id ? 'class="is-focus"' : ''}><td>${esc(s.id)}</td><td>${s.url ? `<a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.title)}</a>` : `${esc(s.title)} <span class="pill">${esc(tx('sources.noLink'))}</span>`}</td><td>${esc(s.publisher)}</td><td>${esc(s.date || tx('sources.notStated'))}</td><td>${esc(s.accessed)}</td><td>${TYPE[s.type] || esc(s.type)}</td><td>${verLabel(s)}</td><td>${s.paywalled ? (s.readFull ? `<span class="pill fact">${esc(tx('sources.paywallFull'))}</span>` : `<span class="pill todo">${esc(tx('sources.paywallSummary'))}</span>`) : esc(tx('sources.no'))}</td><td class="small">${md(s.note)}</td></tr>`).join('')}</tbody></table></div>`;
      if (q.focus) { const f = document.getElementById(`src-${q.focus}`); if (f) f.scrollIntoView({ block: 'center' }); q.focus = null; }
    }
    $('#s-type').value = state.type; $('#s-ver').value = state.verification;
    $('#s-type').addEventListener('change', e => { state.type = e.target.value; draw(); });
    $('#s-ver').addEventListener('change', e => { state.verification = e.target.value; draw(); });
    $('#s-text').addEventListener('input', e => { state.text = e.target.value; draw(); });
    draw();
  }

  // ---------- 部署 ----------
  function viewProtection(el) {
    const guide = D.guides.find(g => g.id === 'data-protection');
    // 英文模式的標題用導覽名稱（指南本身的標題是中文）
    el.innerHTML = heading('/data-protection', isEn() ? esc(navName('dataProtection')) : guide.title) + '<article id="protection" class="doc card">' + zhOnlyDoc(md(guide.body)) + '</article>';
  }
  function viewDeploy(el) {
    const g = D.guides.find(x => x.id === 'deployment') || D.guides.find(x => x.platform === '' && /deploy/i.test(x.id));
    el.innerHTML = `${heading('/deploy', esc(navName('deploy')))}<p><a href="#/data-protection">${esc(navName('dataProtection'))}</a></p><article class="doc card">${g ? zhOnlyDoc(md(g.body, { shift: 0 })) : `<p>${esc(tx('deploy.empty'))}</p>`}</article>
      ${subheading('APPENDIX', esc(tx('deploy.appendix')))}
      ${D.extra.verifyReport ? docDetails(tx('deploy.verifyReport'), D.extra.verifyReport, { shift: 2, zhOnly: true }) : ''}
      ${D.extra.readme ? docDetails(tx('deploy.readme'), D.extra.readme, { shift: 2, zhOnly: true }) : ''}`;
  }
  // 已經改用字串表的頁面；其他頁面在中英雙語的後續議題完成前照舊中文
  const TRANSLATED_VIEWS = new Set([viewHome, viewNotFound, viewProcess, viewIO, viewPlatforms, viewSources, viewMethodology, viewSkills, viewGuides, viewProtection, viewDeploy, viewCase]);
  function viewNotFound(el) { el.innerHTML = `<h1>${esc(tx('notFound.title'))}</h1><p><a href="#/">${esc(tx('notFound.home'))}</a></p>`; }

  // ---------- 全站搜尋 ----------
  function buildIndex() {
    const idx = [];
    for (const d of D.research) {
      const sections = d.body.split(/\n(?=#{1,3} )/);
      for (const s of sections) {
        const t = (s.match(/^#{1,3}\s+(.*)/) || [])[1] || d.title;
        idx.push({ kind: tx('search.kind.research'), title: `${d.title} › ${t}`, text: s.replace(/[#*`>|]/g, ' '), href: `#/methodology?doc=${d.id}#${encodeURIComponent(window.MD.render(`# ${t}`).toc[0]?.id || '')}` });
      }
    }
    for (const i of D.io) idx.push({ kind: tx(i.kind === 'input' ? 'search.kind.input' : 'search.kind.output'), title: `${i.name} ${i.en}`, text: [i.purpose, i.sources, i.format, i.fallback, i.structure, i.example].join(' '), href: `#/io?focus=${i.id}` });
    for (const s of D.stages) idx.push({ kind: tx('search.kind.process'), title: `${tx('search.step', { n: s.n })} ${s.name}`, text: [s.purpose, s.processing, s.limits, s.humanDecision].join(' '), href: `#/process?stage=${s.id}` });
    for (const p of D.platforms) idx.push({ kind: tx('search.kind.platform'), title: p.name, text: [p.models, p.hosting, p.mechanism, p.limits, p.notes].join(' '), href: '#/platforms' });
    for (const f of D.skills) idx.push({ kind: tx('search.kind.skill'), title: f.path, text: f.content, href: `#/skills?platform=${f.platform}&file=${encodeURIComponent(f.path)}` });
    for (const g of D.guides) idx.push({ kind: tx('search.kind.guide'), title: g.title, text: g.body, href: g.platform ? `#/guides?platform=${g.platform}` : g.id === 'data-protection' ? '#/data-protection' : '#/deploy' });
    for (const s of D.sources) idx.push({ kind: tx('search.kind.source'), title: s.title, text: [s.url, s.publisher, s.note].join(' '), href: `#/sources?focus=${s.id}` });
    for (const e of (D.extra.evidence || [])) idx.push({ kind: tx('search.kind.evidence'), title: e.title, text: e.body, href: '#/sources' });
    return idx;
  }
  // 索引依目前語言建立（種類標籤會變）；內容本身只有中文，英文模式下照樣可以用中文搜到
  let INDEX, indexLang;
  function search(qs) {
    if (indexLang !== window.I18N.getLang()) { INDEX = buildIndex(); indexLang = window.I18N.getLang(); }
    const terms = qs.toLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.length) return [];
    return INDEX.map(e => {
      const hay = (e.title + ' ' + e.text).toLowerCase();
      let score = 0;
      for (const t of terms) { if (!hay.includes(t)) return null; score += e.title.toLowerCase().includes(t) ? 5 : 1; }
      const textLower = e.text.toLowerCase();
      const pos = Math.max(0, textLower.indexOf(terms[0]));
      const snippet = e.text.slice(Math.max(0, pos - 40), pos + 80).replace(/\s+/g, ' ');
      return { ...e, score, snippet };
    }).filter(Boolean).sort((a, b) => b.score - a.score).slice(0, 12);
  }
  function setupSearch() {
    const input = $('#search'), box = $('#search-results');
    const hl = (s, terms) => {
      // 先切割再逐段 escape，避免 <mark> 切進 HTML entity
      if (!terms.length) return esc(s);
      const re = new RegExp(`(${terms.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi');
      return s.split(re).map((part, i) => (i % 2 ? `<mark>${esc(part)}</mark>` : esc(part))).join('');
    };
    let active = -1;
    const options = () => $$('a', box);
    const setActive = (i) => { const opts = options(); if (!opts.length) return; active = (i + opts.length) % opts.length; opts.forEach((o, k) => o.setAttribute('aria-selected', String(k === active))); input.setAttribute('aria-activedescendant', opts[active].id); opts[active].scrollIntoView({ block: 'nearest' }); };
    const close = () => { box.innerHTML = ''; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); active = -1; };
    input.addEventListener('input', () => {
      const terms = input.value.toLowerCase().split(/\s+/).filter(Boolean);
      const res = search(input.value);
      box.innerHTML = res.map((r, i) => `<a href="${r.href}" role="option" id="search-opt-${i}" aria-selected="false"><div class="kind">${esc(r.kind)}</div><div lang="zh-Hant">${hl(r.title, terms)}</div><div class="small" lang="zh-Hant">…${hl(r.snippet, terms)}…</div></a>`).join('') || (input.value.trim() ? `<a href="#/" role="option" id="search-opt-0" aria-selected="false">${esc(tx('search.none'))}</a>` : '');
      input.setAttribute('aria-expanded', String(box.children.length > 0)); active = -1;
    });
    input.addEventListener('keydown', e => {
      if (e.key === 'Escape') { close(); input.blur(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); setActive(active + 1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(active - 1); }
      else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); options()[active].click(); }
    });
    box.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown') { e.preventDefault(); setActive(active + 1); options()[active].focus(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(active - 1); options()[active].focus(); }
      else if (e.key === 'Escape') { close(); input.focus(); }
    });
    box.addEventListener('click', () => { close(); input.value = ''; });
    document.addEventListener('click', e => { if (!e.target.closest('.search-box')) close(); });
  }

  // ---------- 初始化 ----------
  function init() {
    // 網站外框（側欄、行動版 dock、最後更新時間）：依目前語言產生，切換語言時重跑
    const updatedAt = $('meta[name="last-updated"]')?.content || '';
    const renderShell = () => {
      $('.sidebar nav').innerHTML = `<div class="side-title">COMMAND CENTER</div>` + NAV.map(([g, items]) => `<div class="group">${esc(tx(`nav.group.${g}`))}</div>${items.map(([h, key, icon]) => `<a href="#${h}" data-icon="${icon}">${esc(navName(key))}</a>`).join('')}`).join('');
      const dock = $('#mobile-dock');
      if (dock) dock.innerHTML = DOCK.map(navItem).filter(Boolean).map(([h, key, icon]) => `<a href="#${h}"><span aria-hidden="true">${icon}</span><small>${esc(tx(`dock.${key}`))}</small></a>`).join('');
      // 最後更新時間：部署時才寫進 <meta name="last-updated">（repo 裡是空的，空的就維持 hidden），中英格式見 assets/last-updated.js
      const updatedText = window.LAST_UPDATED?.formatLastUpdated(updatedAt, window.I18N.getLang());
      if (updatedText) for (const id of ['#last-updated', '#last-updated-footer']) { const n = $(id); if (n) { n.innerHTML = `${esc(tx('shell.updated'))}<time datetime="${esc(updatedAt)}" title="${esc(updatedAt)}">${esc(updatedText)}</time>`; n.hidden = false; } }
    };
    renderShell();
    if (!REPO_PUBLIC) for (const id of ['#repo-link', '#repo-footer']) { const n = $(id); if (n) n.hidden = true; }
    $('#menu-btn').addEventListener('click', () => { const s = $('.sidebar'); s.classList.toggle('open'); $('#menu-btn').setAttribute('aria-expanded', s.classList.contains('open')); });
    const themeBtn = $('#theme-btn');
    // 主題 → [按鈕圖示, 按鈕文字的 key, aria-label 裡「目前」的 key]；null 是跟隨系統
    const THEME_BUTTON = { dark: ['☀︎', 'theme.button.toLight', 'theme.current.dark'], light: ['☾', 'theme.button.toDark', 'theme.current.light'],
      system: ['◐', 'theme.button.system', 'theme.current.system'] };
    const applyTheme = (t) => {
      if (t) document.documentElement.setAttribute('data-theme', t); else document.documentElement.removeAttribute('data-theme');
      const [icon, label, current] = THEME_BUTTON[t] || THEME_BUTTON.system;
      themeBtn.innerHTML = `<span aria-hidden="true">${icon}</span><span class="btn-text"> ${esc(tx(label))}</span>`;
      themeBtn.setAttribute('aria-label', tx('theme.label', { current: tx(current) }));
    };
    let theme = null; try { theme = localStorage.getItem('theme'); } catch { }
    applyTheme(theme);
    themeBtn.addEventListener('click', () => { theme = theme === 'dark' ? 'light' : theme === 'light' ? null : 'dark'; try { theme ? localStorage.setItem('theme', theme) : localStorage.removeItem('theme'); } catch { } applyTheme(theme); });
    // 介面語言：切換後重填靜態文字（I18N.apply）、外框與目前頁面，路由與捲動位置不變
    const langBtn = $('#lang-btn');
    // 目前語言 → [按下後切換成的語言, 按鈕文字（切換後的語言）的 <span lang>]
    const LANG_TOGGLE = { zh: ['en', 'en'], en: ['zh', 'zh-Hant'] };
    const applyLangButton = () => {
      langBtn.innerHTML = `<span aria-hidden="true" lang="${LANG_TOGGLE[window.I18N.getLang()][1]}">${esc(tx('lang.button'))}</span>`;
      langBtn.setAttribute('aria-label', tx('lang.label'));
    };
    applyLangButton();
    langBtn.addEventListener('click', () => {
      window.I18N.setLang(LANG_TOGGLE[window.I18N.getLang()][0]);
      window.I18N.apply();
      renderShell(); applyTheme(theme); applyLangButton();
      // 重新渲染會先清空 main 再回到頂端；之後立刻回到原位（styles.css 的 scroll-behavior: smooth 會讓一般的 scrollTo 慢慢捲）
      const y = window.scrollY;
      render();
      window.scrollTo({ top: y, behavior: 'instant' });
    });
    setupSearch();
    window.addEventListener('hashchange', render);
    window.addEventListener('pagehide', discardExports);
    window.addEventListener('pageshow', event => { if (event.persisted) render(); });
    render();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  window.APP = { search, copyText, download };
})();
