/* 介面字串表：網站介面字串的唯一來源（single source of truth），app.js、index.html、404.html 都從這裡取字串，不另寫一份英文。
   預設中文、不跟隨瀏覽器語言、網址不帶語言；使用者的選擇存在 localStorage 的 lang，讀寫失敗時照主題切換的作法略過（只在這一頁生效）。
   長篇文件與示範引擎報告維持中文：英文模式下以 chineseOnly() 標示，只有中文的區塊標 lang="zh-Hant"。
   改了介面字串時，zh 與 en 一起改（scripts/i18n.test.mjs 檢查 key 與變數一致）。zh 的值要跟 index.html、404.html 的中文原文一致，
   沒有 JS 時顯示的就是那份原文。key 以 Html 結尾的值含本檔寫死的標記，呼叫端原樣放進 HTML；其他 key 是純文字，放進 HTML 前要跳脫。 */
(function () {
  const STRINGS = Object.freeze({
    zh: Object.freeze({
      'site.name': '先制型資安 Playbook',
      'site.title': '先制型資安 Playbook · Gartner Preemptive Cybersecurity 研究與六平臺 Skills',
      'shell.skip': '跳至主要內容',
      'shell.menu': '開啟導覽選單',
      'shell.brandHome': '先制型資安 Playbook 首頁',
      'shell.chip': '公開資料 · 合成示範',
      'shell.repo': 'GitHub 儲存庫',
      'shell.sidebar': '主要導覽',
      'shell.dock': '行動版導覽',
      'shell.updated': '最後更新：',
      'shell.renderError': '頁面渲染錯誤：',
      'search.label': '全站搜尋',
      'search.placeholder': '搜尋研究、inputs/outputs、skills、來源…',
      'search.results': '搜尋結果',
      'search.none': '沒有結果',
      'search.step': '步驟 {n}',
      'search.kind.research': '研究',
      'search.kind.input': 'Input',
      'search.kind.output': 'Output',
      'search.kind.process': '流程',
      'search.kind.platform': '平臺',
      'search.kind.skill': 'Skill',
      'search.kind.guide': '教學',
      'search.kind.source': '來源',
      'search.kind.evidence': '證據檔',
      'theme.label': '切換色彩主題（目前：{current}）',
      'theme.current.dark': '深色',
      'theme.current.light': '淺色',
      'theme.current.system': '跟隨系統',
      'theme.button.system': '主題',
      'theme.button.toLight': '淺色',
      'theme.button.toDark': '深色',
      'lang.label': '切換介面語言（目前：中文，按下切換為 English）',
      'lang.button': 'EN',
      'nav.group.overview': '總覽',
      'nav.group.build': '實作',
      'nav.group.evidence': '證據',
      'nav.home': '首頁',
      'nav.methodology': '方法論導覽',
      'nav.process': '可執行流程',
      'nav.io': 'Inputs／Outputs 對照',
      'nav.platforms': '平臺比較',
      'nav.skills': 'Skills 專區',
      'nav.guides': '安裝與使用教學',
      'nav.case': '案例互動展示',
      'nav.dataProtection': '資料保護與安全使用',
      'nav.sources': '證據與來源',
      'nav.deploy': '部署與維護',
      // 行動版 dock 的短標籤：每個都是 2 個中文字（或對應的英文單字）的完整詞，不截斷導覽名稱。
      // 400px 以下 dock 只顯示圖示（assets/styles.css）；401–900px 才顯示標籤，「行動裝置」情境在最窄的 401px 檢查中英標籤都只占一行
      'dock.home': '首頁',
      'dock.process': '流程',
      'dock.skills': 'Skills',
      'dock.case': '案例',
      'dock.sources': '來源',
      'footer.repo': '儲存庫：',
      'footer.note': '本站內容以正體中文撰寫，保留必要英文專有名詞。Gartner 為 Gartner, Inc. 之商標；本站與 Gartner 無關，引用僅限公開資料並標示來源。所有示範資料皆為合成。',
      'tag.fact': 'Gartner 明確陳述',
      'tag.third': '其他來源',
      'tag.infer': '本專案推論',
      'tag.rec': '建議',
      'tag.todo': '待驗證',
      'toast.copied': '已複製到剪貼簿',
      'toast.copyFailed': '複製失敗，請手動選取',
      'toast.download': '已開始下載 {name}',
      'toast.rawOnly': '此檔案非 Markdown，僅提供原始檢視',
      'toast.exportTooLarge': '匯出內容超過 16 MiB，請縮小分析範圍後重新匯出。',
      'toast.exportCheckFailed': '無法完成報告或機敏資訊檢查，已阻擋匯出。請重新分析。',
      'toast.exportCredential': '偵測到疑似憑證，已阻擋匯出。請移除後重新分析。',
      'toast.paramsReset': '已重設為預設參數',
      'notFound.title': '找不到頁面',
      'notFound.home': '回首頁',
      'notFound.pageTitle': '找不到頁面 — 先制型資安研究',
      'notFound.redirect': '找不到頁面，正在導回首頁。若未自動跳轉，請前往 ',
      'notFound.redirectLink': '首頁',
      'notFound.redirectEnd': '。',
      'notice.chineseOnly': '此頁內容僅提供中文。',
      'home.heroTitle': '先制型資安 Playbook',
      'home.lede': '從 Gartner 公開資料出發，拆解先制型資安的必要輸入、處理流程與可能輸出；再將可驗證的概念轉為可在 ChatGPT、Claude、Grok、GLM、DeepSeek、Gemini 上執行的 skills 或等效工作流程，並以合成資料示範。',
      'home.ctaMethodology': '閱讀方法論研究',
      'home.ctaSkills': '取得六平臺 Skills',
      'home.ctaCase': '互動案例',
      'home.heroAlt': '先制型資安示意：雷達掃描中的盾牌與被標記的攻擊路徑',
      'home.metrics': '站點概況',
      'home.metric.research.unit': '章',
      'home.metric.research.note': '研究文件章節，全文呈現並標示來源或推論',
      'home.metric.io.note': '可依流程階段、必要性與使用對象篩選',
      'home.metric.skills.unit': '檔',
      'home.metric.skills.note': 'Skill 與等效檔案，分布於 {dirs} 個目錄，可複製與下載',
      'home.metric.sources.unit': '筆',
      'home.metric.sources.note': '引用來源，其中 {gartner} 筆為 Gartner 官方公開資料',
      'home.disclaimerHtml': '<strong>誠實聲明：</strong>本站區分四種內容標記：{fact}{third}{infer}{todo}。凡標示「本專案推論」的流程、分類與評分規則，均為本專案依證據整理的實作框架，<strong>不是 Gartner 官方方法論</strong>。付費牆內的 Gartner 研究僅引用公開摘要，未宣稱讀過全文；唯一讀過全文的 Gartner 文件是使用者提供的授權轉載版《Emerging Tech Impact Radar: Preemptive Cybersecurity》。',
      'home.siteMap': '本站導覽',
      'home.siteMapNote': '九個區域，點選即前往',
      'home.tile.methodology': '定義、目標、與傳統偵測回應的關係、與 CTEM／威脅情資／攻擊面管理等概念的關聯，每項標明來源或推論。',
      'home.tile.process': '八個步驟：目的、輸入、處理、輸出、限制與人工決策點。可點選步驟查看對應的 inputs/outputs。',
      'home.tile.io': '依流程階段、必要性、使用對象篩選；每項含來源、格式、頻率、品質、敏感度、範例與缺漏替代方案。',
      'home.tile.platforms': '六個平臺的模型、承載應用、自訂機制、工具呼叫、檔案與限制，含查證狀態。',
      'home.tile.skills': '共用任務規格 + 各平臺完整檔案，一鍵複製與下載（含 ZIP）。',
      'home.tile.guides': '切換平臺查看逐步設定、使用範例、驗收方式與常見問題。',
      'home.tile.case': '以合成資料示範輸入如何影響優先序、攻擊路徑假設與輸出；可切換輸入與權重。',
      'home.tile.dataProtection': '先確認哪些資料可外傳，了解本機預覽、核准流程、資料保存及清理方式。',
      'home.tile.sources': '所有引用連結、發布日期、查閱日期、查證等級、付費牆狀態、原始證據檔與待驗證清單。',
      'home.summary': '三句話總結',
      'home.summary1Html': '{fact} Gartner 將 preemptive cybersecurity 描述為在攻擊發生<strong>之前</strong>就預測、阻斷或轉移攻擊者的能力組合，並以 2030 年的市場預測凸顯其重要性。細節與原文引用見 <a href="#/methodology">方法論導覽</a>。',
      'home.summary2Html': '{infer} 本專案將其轉化為「授權範圍 → 資料匯集 → 曝險優先序 → 攻擊路徑假設 → 改善與驗證計畫 → 人工審查 → 追蹤」的可執行流程，並明確標示語言模型的能力邊界。',
      'home.summary3Html': '{rec} 六個平臺各有不同的自訂機制：Claude 有原生 Agent Skills（SKILL.md），Gemini 在 Antigravity 與 Gemini CLI 也支援；ChatGPT 以 Projects／Codex skills 承載（Custom GPT 僅供延期工作區）；Grok、GLM、DeepSeek 主要以系統提示詞與 API 工作流程實作。細節見 <a href="#/platforms">平臺比較</a>。',
      'home.unknownHash': '未知',
      'home.fingerprintHtml': '內容指紋：<code>{hash}</code>（由 <code>scripts/build-data.mjs</code> 依 <code>docs/</code>、<code>skills/</code>、<code>examples/</code> 的內容計算，同一份來源永遠得到同一個值；最後更新時間是內容最後一次合併進 <code>main</code> 的時間，部署時寫入，顯示在右上角（窄螢幕在頁尾））。所有內容以儲存庫為單一來源。',
    }),
    en: Object.freeze({
      'site.name': 'Preemptive Cybersecurity Playbook',
      'site.title': 'Preemptive Cybersecurity Playbook · Gartner Preemptive Cybersecurity research and Skills for six AI platforms',
      'shell.skip': 'Skip to main content',
      'shell.menu': 'Open navigation menu',
      'shell.brandHome': 'Preemptive Cybersecurity Playbook home',
      'shell.chip': 'Public sources · Synthetic demo',
      'shell.repo': 'GitHub repository',
      'shell.sidebar': 'Main navigation',
      'shell.dock': 'Mobile navigation',
      'shell.updated': 'Last updated: ',
      'shell.renderError': 'Page rendering error: ',
      'search.label': 'Search the site',
      'search.placeholder': 'Search research, inputs/outputs, skills, sources…',
      'search.results': 'Search results',
      'search.none': 'No results',
      'search.step': 'Step {n}',
      'search.kind.research': 'Research',
      'search.kind.input': 'Input',
      'search.kind.output': 'Output',
      'search.kind.process': 'Process',
      'search.kind.platform': 'Platform',
      'search.kind.skill': 'Skill',
      'search.kind.guide': 'Guide',
      'search.kind.source': 'Source',
      'search.kind.evidence': 'Evidence',
      'theme.label': 'Switch color theme (current: {current})',
      'theme.current.dark': 'dark',
      'theme.current.light': 'light',
      'theme.current.system': 'system',
      'theme.button.system': 'Theme',
      'theme.button.toLight': 'Light',
      'theme.button.toDark': 'Dark',
      'lang.label': 'Switch interface language (current: English; switch to Chinese)',
      'lang.button': '中',
      'nav.group.overview': 'Overview',
      'nav.group.build': 'Build',
      'nav.group.evidence': 'Evidence',
      'nav.home': 'Home',
      'nav.methodology': 'Methodology',
      'nav.process': 'Executable process',
      'nav.io': 'Inputs / Outputs',
      'nav.platforms': 'Platform comparison',
      'nav.skills': 'Skills library',
      'nav.guides': 'Setup guides',
      'nav.case': 'Interactive case',
      'nav.dataProtection': 'Data protection',
      'nav.sources': 'Evidence & sources',
      'nav.deploy': 'Deployment',
      'dock.home': 'Home',
      'dock.process': 'Process',
      'dock.skills': 'Skills',
      'dock.case': 'Case',
      'dock.sources': 'Sources',
      'footer.repo': 'Repository: ',
      'footer.note': 'Long-form content on this site is written in Traditional Chinese; the interface is also available in English. Gartner is a trademark of Gartner, Inc. This site is not affiliated with Gartner; citations are limited to public material and name their sources. All demo data is synthetic.',
      'tag.fact': 'Stated by Gartner',
      'tag.third': 'Other sources',
      'tag.infer': 'Project inference',
      'tag.rec': 'Recommendation',
      'tag.todo': 'To be verified',
      'toast.copied': 'Copied to clipboard',
      'toast.copyFailed': 'Copy failed; please select the text manually',
      'toast.download': 'Download started: {name}',
      'toast.rawOnly': 'This file is not Markdown; only the raw view is available',
      'toast.exportTooLarge': 'The export exceeds 16 MiB. Narrow the analysis scope and export again.',
      'toast.exportCheckFailed': 'The report or sensitive-data check could not be completed, so the export was blocked. Please run the analysis again.',
      'toast.exportCredential': 'A possible credential was detected, so the export was blocked. Remove it and run the analysis again.',
      'toast.paramsReset': 'Parameters reset to defaults',
      'notFound.title': 'Page not found',
      'notFound.home': 'Back to home',
      'notFound.pageTitle': 'Page not found — Preemptive Cybersecurity Playbook',
      'notFound.redirect': 'Page not found; returning to the home page. If nothing happens, go to the ',
      'notFound.redirectLink': 'home page',
      'notFound.redirectEnd': '.',
      'notice.chineseOnly': 'This page is available in Chinese only.',
      'home.heroTitle': 'Research & Skills Playbook',
      'home.lede': 'Starting from Gartner’s public material, this site breaks preemptive cybersecurity down into its required inputs, processing steps and possible outputs, then turns the verifiable concepts into skills or equivalent workflows that run on ChatGPT, Claude, Grok, GLM, DeepSeek and Gemini, demonstrated with synthetic data.',
      'home.ctaMethodology': 'Read the methodology research',
      'home.ctaSkills': 'Get the six-platform Skills',
      'home.ctaCase': 'Interactive case',
      'home.heroAlt': 'Preemptive cybersecurity illustration: a shield under radar sweep with a flagged attack path',
      'home.metrics': 'Site overview',
      'home.metric.research.unit': 'chapters',
      'home.metric.research.note': 'Research chapters, shown in full with sources or inferences marked (Chinese only)',
      'home.metric.io.note': 'Filter by process stage, necessity and audience',
      'home.metric.skills.unit': 'files',
      'home.metric.skills.note': 'Skill and equivalent files across {dirs} directories, ready to copy and download',
      'home.metric.sources.unit': 'sources',
      'home.metric.sources.note': 'Cited sources, {gartner} of them public material from Gartner',
      'home.disclaimerHtml': '<strong>Honesty statement:</strong> this site uses four content labels: {fact}{third}{infer}{todo}. Any process, classification or scoring rule labelled “Project inference” is an implementation framework this project assembled from the evidence; it is <strong>not Gartner’s official methodology</strong>. Paywalled Gartner research is cited only through public summaries, with no claim of having read the full text; the only Gartner document read in full is the licensed reprint of “Emerging Tech Impact Radar: Preemptive Cybersecurity” provided by the user.',
      'home.siteMap': 'Site map',
      'home.siteMapNote': 'Nine areas; select one to open it',
      'home.tile.methodology': 'Definition, goals, relation to traditional detection and response, and links to CTEM, threat intelligence and attack surface management, each marked as sourced or inferred.',
      'home.tile.process': 'Eight steps: purpose, inputs, processing, outputs, limits and human decision points. Select a step to see its inputs/outputs.',
      'home.tile.io': 'Filter by process stage, necessity and audience; each item lists sources, format, frequency, quality, sensitivity, an example and a fallback when missing.',
      'home.tile.platforms': 'Models, host apps, customization mechanisms, tool calling, files and limits for six platforms, with verification status.',
      'home.tile.skills': 'The shared task specification plus complete files for each platform, with one-click copy and download (including ZIP).',
      'home.tile.guides': 'Switch platforms to see step-by-step setup, usage examples, acceptance checks and FAQs.',
      'home.tile.case': 'Synthetic data showing how inputs shape priorities, attack path hypotheses and outputs; switch inputs and weights.',
      'home.tile.dataProtection': 'Check which data may leave your environment, and learn about local preview, approval, retention and cleanup.',
      'home.tile.sources': 'Every cited link with publication and access dates, verification level, paywall status, raw evidence files and the to-verify list.',
      'home.summary': 'Three-sentence summary',
      'home.summary1Html': '{fact} Gartner describes preemptive cybersecurity as a set of capabilities that predict, block or divert attackers <strong>before</strong> an attack happens, and highlights its importance with a market forecast for 2030. Details and original quotes are in the <a href="#/methodology">Methodology</a> section.',
      'home.summary2Html': '{infer} This project turns it into an executable process (authorized scope → data collection → exposure prioritization → attack path hypotheses → remediation and validation plan → human review → tracking) and states plainly what language models can and cannot do.',
      'home.summary3Html': '{rec} Each of the six platforms customizes differently: Claude has native Agent Skills (SKILL.md), which Gemini also supports in Antigravity and Gemini CLI; ChatGPT uses Projects and Codex skills (Custom GPTs only for deferred workspaces); Grok, GLM and DeepSeek mainly use system prompts and API workflows. Details are in the <a href="#/platforms">Platform comparison</a>.',
      'home.unknownHash': 'unknown',
      'home.fingerprintHtml': 'Content fingerprint: <code>{hash}</code> (computed by <code>scripts/build-data.mjs</code> from <code>docs/</code>, <code>skills/</code> and <code>examples/</code>; the same sources always give the same value. The last-updated time is when content was last merged into <code>main</code>; it is written at deploy time and shown at the top right, or in the footer on narrow screens). The repository is the single source for all content.',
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

  /** 取目前語言的字串，{name} 代入 vars 自己的屬性。回傳純文字：放進 HTML 前由呼叫端跳脫（key 以 Html 結尾的除外）。
      缺 key 或缺變數都丟錯，漏翻、漏傳才會被測出來，不會把 key 或 {name} 顯示在畫面上。 */
  function t(key, vars = {}) {
    const value = STRINGS[lang][key];
    if (value === undefined) throw new Error(`缺少介面字串：${key}`);
    return value.replace(/\{(\w+)\}/g, (placeholder, name) => {
      if (!Object.hasOwn(vars, name)) throw new Error(`介面字串 ${key} 缺少變數：${name}`);
      return String(vars[name]);
    });
  }

  const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  /** 英文模式下，只有中文內容的頁面放在內文上方的標示（HTML）；中文模式不需要，回傳空字串。 */
  function chineseOnly() {
    return lang === 'zh' ? '' : `<p class="callout lang-note" lang="en">${escapeHtml(t('notice.chineseOnly'))}</p>`;
  }

  /** 把 root 底下標了 data-i18n（文字）與 data-i18n-attr（「屬性:key」以分號分隔）的元素換成目前語言，並更新 <html lang>。
      index.html 與 404.html 的靜態文字都靠這個；app.js 切換語言時再呼叫一次。 */
  function apply(root = document) {
    root.documentElement?.setAttribute('lang', htmlLang());
    for (const el of root.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
    for (const el of root.querySelectorAll('[data-i18n-attr]')) {
      for (const pair of el.dataset.i18nAttr.split(';')) {
        const [attr, key] = pair.split(':');
        el.setAttribute(attr, t(key));
      }
    }
  }

  window.I18N = { STRINGS, getLang, setLang, htmlLang, t, chineseOnly, apply };
  // 以 defer 載入：執行時文件已解析完，直接套用（404.html 沒有 app.js，也靠這一行）
  if (typeof document !== 'undefined') apply();
})();
