/* 授權範圍守門的 JS schema 解讀（見 GLOSSARY.md「授權範圍守門」、docs/adr/0004）。
   規則只來自 skills/shared/input-schema.json 的 scope 定義：建置把它以嵌入區塊寫在下面，這個檔案本身就帶著規則，
   瀏覽器（file://）與 Node 的 require／vm 都不用另外供應 schema。
   示範引擎（assets/demo.js）使用；Python 分析工作流程核心是另一份對等的解讀。 */
(function () {
  // 以下區塊由 scripts/build-data.mjs 從 skills/shared/input-schema.json 的 properties.scope 產生，請改母本後執行 npm run build，勿手動編輯
  const SCOPE_SCHEMA = {
    "type": "object",
    "required": [
      "organization",
      "analysis_date",
      "authorized_scope",
      "reporting"
    ],
    "properties": {
      "organization": {
        "type": "string",
        "minLength": 1,
        "pattern": "[^\\u0009-\\u000d\\u001c-\\u0020\\u0085\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]"
      },
      "analysis_date": {
        "type": "string",
        "minLength": 1,
        "format": "date"
      },
      "authorized_scope": {
        "type": "object",
        "required": [
          "in_scope_assets",
          "active_testing_authorized",
          "external_scanning_authorized"
        ],
        "properties": {
          "in_scope_assets": {
            "type": "array",
            "items": {
              "type": "string",
              "pattern": "[^\\u0009-\\u000d\\u001c-\\u0020\\u0085\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]"
            },
            "minItems": 1
          },
          "excluded_assets": {
            "type": "array",
            "items": {
              "type": "string",
              "pattern": "[^\\u0009-\\u000d\\u001c-\\u0020\\u0085\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]"
            },
            "description": "排除的資產識別碼（asset_id）。允許分析的資產＝in_scope_assets 減去本清單：同一資產兩邊都有時，排除優先。"
          },
          "excluded": {
            "type": "array",
            "items": {
              "type": "string"
            },
            "description": "文字限制事項（例如不得對 OT 主動測試）。只供報告與驗證計畫引用，不參與資產篩選；要排除特定資產請用 excluded_assets。"
          },
          "active_testing_authorized": {
            "type": "boolean"
          },
          "external_scanning_authorized": {
            "type": "boolean"
          },
          "expires_on": {
            "type": "string",
            "format": "date",
            "description": "授權有效期限，含當日（UTC）。正式模式必填。"
          },
          "authorizer": {
            "type": "string"
          },
          "authorization_reference": {
            "type": "string"
          }
        }
      },
      "risk_appetite": {
        "type": "object"
      },
      "reporting": {
        "type": "object",
        "required": [
          "audience"
        ],
        "properties": {
          "audience": {
            "type": "array",
            "minItems": 1,
            "items": {
              "type": "string",
              "pattern": "[^\\u0009-\\u000d\\u001c-\\u0020\\u0085\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]"
            }
          },
          "language": {
            "type": "string",
            "default": "zh-TW"
          },
          "mask_identifiers": {
            "type": "boolean",
            "default": true
          },
          "cadence": {
            "type": "string"
          }
        }
      }
    }
  };

  const join = (prefix, key) => (prefix ? `${prefix}.${key}` : key);

  /** 必填的末端欄位與它們的 schema 節點 [[路徑, 節點]]（物件往下展開其 required），順序同 schema。 */
  function requiredLeafNodes(node, prefix) {
    if (node.type !== 'object' || !node.required) return [[prefix, node]];
    return node.required.flatMap(key => requiredLeafNodes((node.properties || {})[key] || {}, join(prefix, key)));
  }
  const requiredLeaves = (node, prefix) => requiredLeafNodes(node, prefix).map(([path]) => path);

  // 兩份解讀（這裡與 Python 核心）只認得同一組關鍵字；註記關鍵字不影響判定，放行
  const RULE_KEYWORDS = ['type', 'required', 'properties', 'minLength', 'minItems', 'format', 'pattern', 'items'];
  const NOTE_KEYWORDS = ['default', 'description', 'title', '$comment'];

  /** 整個節點（含 properties、items 底下）只能用認得的關鍵字，format 只支援 date；否則丟出錯誤，避免規則被默默略過。 */
  function assertSupported(node, path) {
    for (const key of Object.keys(node)) {
      if (!RULE_KEYWORDS.includes(key) && !NOTE_KEYWORDS.includes(key)) {
        throw new Error(`授權範圍守門不認得 schema 關鍵字 ${key}（${path || 'scope'}）；兩份解讀都要實作它，見 docs/adr/0004`);
      }
    }
    if ('format' in node && node.format !== 'date') {
      throw new Error(`授權範圍守門不支援 schema 關鍵字 format: ${node.format}（${path || 'scope'}），只支援 date；見 docs/adr/0004`);
    }
    for (const [key, child] of Object.entries(node.properties || {})) assertSupported(child, join(path, key));
    if (node.items) assertSupported(node.items, path);
  }

  const isPlainObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
  const TYPE_CHECKS = {
    string: (v) => typeof v === 'string',
    boolean: (v) => typeof v === 'boolean',
    array: (v) => Array.isArray(v),
    object: isPlainObject,
    integer: (v) => Number.isInteger(v),
    number: (v) => typeof v === 'number'
  };

  // RFC 3339 full-date（format: date）：恰好 YYYY-MM-DD，而且是存在的日期。不用 Date：它會把 2026-02-30 換算成 3 月 2 日；
  // 年份從 1 起算，與 Python 的 date 一致
  const isFullDate = (s) => {
    const m = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(s);
    if (!m) return false;
    const [y, mo, d] = m.slice(1).map(Number);
    const days = [31, (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    return y >= 1 && mo >= 1 && mo <= 12 && d >= 1 && d <= days[mo - 1];
  };

  // 與 Python 核心的 _check 對等：缺少或型別不對時回報底下所有必填末端欄位；字串長度以 Unicode 碼位計算（同 Python 的 len）；
  // pattern 不錨定（JSON Schema 的語意）；陣列任一項目不合格就回報陣列欄位本身
  function check(value, node, path) {
    if (value === undefined || value === null) return requiredLeaves(node, path);
    const type = node.type;
    if (type && TYPE_CHECKS[type] && !TYPE_CHECKS[type](value)) return requiredLeaves(node, path);
    if (type === 'string') {
      if ([...value].length < (node.minLength || 0)) return [path];
      if (node.format === 'date' && !isFullDate(value)) return [path];
      if ('pattern' in node && !new RegExp(node.pattern).test(value)) return [path];
    }
    if (type === 'array') {
      if (value.length < (node.minItems || 0)) return [path];
      if (node.items && value.some(item => check(item, node.items, path).length)) return [path];
    }
    if (type === 'object') {
      const own = (key) => (Object.prototype.hasOwnProperty.call(value, key) ? value[key] : undefined);
      return (node.required || []).flatMap(key => check(own(key), (node.properties || {})[key] || {}, join(path, key)));
    }
    return [];
  }

  /** 依 schema 節點檢查一個值，回傳缺少或不合格的欄位路徑（空陣列＝合格）。 */
  function problemsAgainst(value, node, path = '') {
    assertSupported(node, path);
    return check(value, node, path);
  }

  /** 授權範圍守門：回傳缺少或不合格的必填欄位路徑；scope 不是物件時回報全部必填欄位（同 Python 的 scope_problems）。 */
  const scopeProblems = (scope) => problemsAgainst(isPlainObject(scope) ? scope : {}, SCOPE_SCHEMA);

  /** 授權範圍的必填欄位，順序與 Python 的 required_scope_fields 相同。 */
  const requiredScopeFields = () => requiredLeaves(SCOPE_SCHEMA, '');

  // schema 的「至少一個非空白字元」（與 Python 核心的 NON_BLANK_PATTERN 相同），規則說明寫成「非空白」
  const NON_BLANK_PATTERN = '[^\\u0009-\\u000d\\u001c-\\u0020\\u0085\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]';

  /** 一個必填欄位的 schema 節點寫成給人看的規則（與 Python 核心的 _rule_text 相同）。說明必須涵蓋節點的每一條規則：
      寫不出來的就丟出錯誤，不退回比較寬鬆的說明——模型側守門只看得到這段說明（見 docs/adr/0005）。 */
  function ruleText(node, path) {
    const unsupported = (keyword) => {
      throw new Error(`授權範圍的規則說明寫不出 schema 關鍵字 ${keyword}（${path}）；兩份規則說明都要實作它，見 docs/adr/0005`);
    };
    if (node.type === 'string') {
      if (node.minLength > 1) unsupported(`minLength: ${node.minLength}`);
      if (node.format === 'date') return 'pattern' in node ? unsupported('pattern') : '須為 YYYY-MM-DD 的有效日期';
      if ('pattern' in node) return node.pattern === NON_BLANK_PATTERN ? '須含非空白字元' : unsupported('pattern');
      return node.minLength ? '須為非空字串' : '須為字串';
    }
    if (node.type === 'array') {
      if (node.minItems > 1) unsupported(`minItems: ${node.minItems}`);
      return (node.minItems ? '須為非空陣列' : '須為陣列') + (node.items ? itemsText(node.items, unsupported) : '');
    }
    if (node.type === 'boolean') return '須為布林值';
    if (node.type === undefined) return '須提供';
    return unsupported(`type: ${node.type}`);
  }
  function itemsText(items, unsupported) {
    if (items.type !== 'string') unsupported('items');
    if (items.minLength > 1) unsupported(`minLength: ${items.minLength}`);
    if ('format' in items) unsupported('format');
    if ('pattern' in items) return items.pattern === NON_BLANK_PATTERN ? '，且每項為非空白字串' : unsupported('pattern');
    return items.minLength ? '，且每項為非空字串' : '，且每項為字串';
  }

  /** 依 scope 定義寫出規則說明：規則相同的欄位併成一組，欄位只寫最後一段名稱（與 Python 的 scope_rule_note 相同，不加括號）。 */
  function ruleNoteAgainst(node) {
    assertSupported(node, ''); // 守門不認得的關鍵字，說明也寫不出來：先擋下，不讓建置寫出比較寬鬆的規則說明行
    const groups = new Map();
    for (const [path, leaf] of requiredLeafNodes(node, '')) {
      const rule = ruleText(leaf, path);
      groups.set(rule, [...(groups.get(rule) || []), path.split('.').pop()]);
    }
    return [...groups].map(([rule, names]) => `${names.join('、')} ${rule}`).join('；');
  }

  /** 模型側守門的規則說明（嵌入的 scope 定義寫成給人看的句子；建置把它寫進核心提示詞，見 docs/adr/0005）。 */
  const scopeRuleNote = () => ruleNoteAgainst(SCOPE_SCHEMA);

  /** 嵌入的 scope 定義（複本，改了也不影響守門）。 */
  const scopeSchema = () => JSON.parse(JSON.stringify(SCOPE_SCHEMA));

  /** 排除清單的格式問題：authorized_scope 有 excluded_assets 時，依嵌入的 schema 定義檢查（null 也算有、也不合格）；沒有這個鍵就是合格。
      回傳不合格的欄位路徑（空陣列＝合格）。與 Python 核心的 excluded_assets_problems 相同，兩邊由 tests/fixtures/scoped-bundle-cases.json
      的 excludedAssetsProblems 守住一致（#164）。授權範圍守門（scopeProblems）只看必填欄位，不含這一項（ADR 0004）。 */
  function excludedAssetsProblems(authorized) {
    if (!isPlainObject(authorized) || !Object.prototype.hasOwnProperty.call(authorized, 'excluded_assets')) return [];
    return problemsAgainst(authorized.excluded_assets, SCOPE_SCHEMA.properties.authorized_scope.properties.excluded_assets, 'authorized_scope.excluded_assets');
  }

  /** excluded_assets 的規則說明（給拒絕的訊息用，從嵌入的 schema 定義產生）。 */
  const excludedAssetsRuleNote = () => ruleText(SCOPE_SCHEMA.properties.authorized_scope.properties.excluded_assets, 'authorized_scope.excluded_assets');

  /** 排除清單：excluded_assets 裡的字串（不是陣列就是空的）。與 Python 核心的 excluded_asset_ids 相同。 */
  const excludedAssets = (authorized) => new Set(Array.isArray(authorized && authorized.excluded_assets)
    ? authorized.excluded_assets.filter(v => typeof v === 'string') : []);

  /** 允許分析的資產＝in_scope_assets 減去 excluded_assets（排除優先，見 docs/adr/0007）；與 Python 核心的 allowed_asset_ids 相同。 */
  function allowedAssets(authorized) {
    const excluded = excludedAssets(authorized);
    return new Set(authorized.in_scope_assets.filter(id => !excluded.has(id)));
  }

  // 輸入的類別：input-schema.json 頂層 properties 的鍵（測試比對兩者相同）。送往模型的資料只含這些鍵，不認得的一律丟掉（#164）
  const INPUT_CATEGORIES = ['scope', 'assets', 'vulnerabilities', 'exposures', 'identities', 'misconfigurations', 'controls', 'threat_intel', 'topology'];

  /** 一般物件（不是 null、不是陣列）：scopedBundle 篩選資料列與 isUnlistedExposure 共用 */
  const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  /** 資料列：陣列裡是一般物件的項目；不是陣列時是空的。scopedBundle 與示範引擎評分入口的正規化（assets/demo.js 的 scoringRows，#262）共用（#243）；
   *  Python 核心的 object_list 是同一條規則（篩選與 scoring_rows 共用，#245），由共用篩選案例 tests/fixtures/scoped-bundle-cases.json、
   *  共用評分案例 tests/fixtures/scoring-cases.json 與共用正規化案例 tests/fixtures/scoring-rows-cases.json 守住 */
  const rows = v => Array.isArray(v) ? v.filter(object) : [];
  /** 身分關聯的資產：linked_assets 以分號分隔的字串切開；不是字串時當成沒有關聯任何資產（#256）。scopedBundle 與示範引擎共用；
   *  Python 核心的 linked_asset_ids 是同一條規則，由共用篩選案例與共用評分案例守住 */
  const linkedAssets = (row) => typeof row.linked_assets === 'string' ? row.linked_assets.split(';') : [];

  /** 未納入清冊的對外資產：EASM 清單裡 asset_id 是 null 或沒有這個欄位的物件；空字串是字串，照範圍規則處理（ADR 0009）。
   *  scopedBundle 與示範引擎（assets/demo.js）共用這個判定；Python 的 is_unlisted_exposure 是同一條規則，由 tests/fixtures/scoped-bundle-cases.json 守住。 */
  function isUnlistedExposure(row) {
    return object(row) && row.asset_id == null;
  }

  // 只從本機清冊重建排除紀錄。未列冊的對外資產另由曝險資料統計。
  function scopeAudit(auth, assets) {
    const allowed = allowedAssets(auth), excluded = excludedAssets(auth);
    const outOfScope = [], excludedByList = [];
    for (const id of new Set(rows(assets).map(a => a.asset_id))) {
      if (typeof id !== 'string' || !id || allowed.has(id)) continue;
      (excluded.has(id) ? excludedByList : outOfScope).push(id);
    }
    return { outOfScope, excludedByList };
  }

  /** 送往模型前依授權清單排除資產與結構化關聯；只保留已知的輸入類別。不修改原始資料。 */
  function scopedBundle(bundle) {
    const data = Object.fromEntries(Object.entries(JSON.parse(JSON.stringify(bundle))).filter(([key]) => INPUT_CATEGORIES.includes(key)));
    const allowed = allowedAssets(data.scope.authorized_scope);
    const inScope = v => typeof v === 'string' && allowed.has(v);
    const refs = v => Array.isArray(v) ? v.filter(inScope) : [];
    const limited = excludedAssets(data.scope.authorized_scope).size > 0 || rows(data.assets).some(a => !inScope(a.asset_id));
    const keep = (row, fields) => Object.fromEntries(Object.entries(row).filter(([k]) => fields.includes(k)));
    const outage = data.scope.risk_appetite?.max_tolerable_outage_hours;
    if (object(outage)) data.scope.risk_appetite.max_tolerable_outage_hours =
      Object.fromEntries(Object.entries(outage).filter(([id]) => inScope(id)));
    for (const key of ['assets', 'vulnerabilities', 'misconfigurations']) if (key in data) data[key] = rows(data[key]).filter(r => inScope(r.asset_id));
    if ('identities' in data) data.identities = rows(data.identities).flatMap(r => {
      const original = linkedAssets(r);
      const linked = original.filter(inScope);
      if (limited || linked.length !== original.length)
        r = keep(r, ['identity_id', 'account', 'type', 'privilege_level', 'mfa_enabled', 'last_login_days']);
      return linked.length ? [{ ...r, linked_assets: linked.join(';') }] : [];
    });
    if ('exposures' in data) {
      data.exposures = object(data.exposures) ? data.exposures : {};
      // 未納入清冊的對外資產照常送出（ADR 0009）
      data.exposures.exposures = rows(data.exposures.exposures).filter(e => inScope(e.asset_id) || isUnlistedExposure(e));
    }
    if ('controls' in data) {
      data.controls = object(data.controls) ? data.controls : {};
      data.controls.controls = rows(data.controls.controls).flatMap(c => {
        const coverage_assets = refs(c.coverage_assets), gaps = refs(c.gaps);
        if (!coverage_assets.length && !gaps.length) return [];
        const mixed = [c.coverage_assets, c.gaps].some(ids => Array.isArray(ids) && ids.some(id => !inScope(id)));
        if (limited || mixed) {
          const detect = /僅偵測|未啟用阻擋|detect[-_ ]only/i.test(c.notes);
          c = keep(c, ['control_id', 'name', 'maturity', 'mode', 'effectiveness', 'assessed_on']);
          if ('effectiveness' in c && !['deployed','verified','partial','failed','unknown'].includes(c.effectiveness))
            c.effectiveness = 'unknown';
          if (typeof c.assessed_on !== 'string' || !isFullDate(c.assessed_on)) delete c.assessed_on;
          if (detect) c.mode = 'detect_only';
        }
        return [{ ...c, coverage_assets, gaps }];
      });
    }
    if ('topology' in data) {
      data.topology = object(data.topology) ? data.topology : {};
      data.topology.crown_jewels = refs(data.topology.crown_jewels);
      data.topology.edges = rows(data.topology.edges).filter(e => (e.from === 'internet' || inScope(e.from)) && inScope(e.to));
    }
    return data;
  }

  // 必填欄位通過後才呼叫。與 Python authorization_problems 共用案例。
  function authorizationProblems(scope, assets, production = false, today = new Date().toISOString().slice(0, 10)) {
    const auth = scope.authorized_scope;
    const errors = excludedAssetsProblems(auth);
    if (errors.length) return errors;
    const ids = rows(assets).map(a => a.asset_id).filter(v => typeof v === 'string');
    const allowed = allowedAssets(auth);
    if (!allowed.size || (production && !ids.some(id => allowed.has(id)))) errors.push('排除後沒有可分析的資產');
    const trim = s => s.replace(/^[\s\u001c-\u001f\u0085]+|[\s\u001c-\u001f\u0085]+$/gu, '');
    for (const [key, values] of [['in_scope_assets', auth.in_scope_assets], ['excluded_assets', auth.excluded_assets ?? []], ['assets.asset_id', ids]]) {
      const repeated = (production || key === 'assets.asset_id') && new Set(values).size !== values.length;
      if (repeated || values.some(v => v !== trim(v) || (production && v === 'internet') || v.includes(';'))) errors.push(key);
    }
    if ('excluded' in auth && (!Array.isArray(auth.excluded) || auth.excluded.some(v => typeof v !== 'string'))) errors.push('excluded');
    if (production || Object.hasOwn(auth, 'expires_on')) {
      const expiry = auth.expires_on;
      if (typeof expiry !== 'string' || !isFullDate(expiry) || expiry < today || expiry < scope.analysis_date) errors.push('expires_on');
    }
    if (production || (auth.active_testing_authorized && auth.external_scanning_authorized)) {
      for (const key of ['authorizer', 'authorization_reference']) if (typeof auth[key] !== 'string' || !trim(auth[key])) errors.push(key);
    }
    return errors;
  }

  const api = { isFullDate, scopeAudit, authorizationProblems, scopedBundle, isUnlistedExposure, rows, linkedAssets, allowedAssets, excludedAssets, excludedAssetsProblems, excludedAssetsRuleNote, scopeProblems, requiredScopeFields, problemsAgainst, scopeSchema, scopeRuleNote, ruleNoteAgainst, INPUT_CATEGORIES };
  if (typeof window !== 'undefined') window.SCOPE_GATE = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
