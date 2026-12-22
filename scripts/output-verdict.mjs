/**
 * output-verdict.mjs — 輸出判定：模型輸出依序對照 output schema、內容一致性與分數表（#275）；schema 不支援的關鍵字明確拒絕。
 */
import { isDeepStrictEqual } from 'node:util';
import gate from '../assets/scope-gate.js';
import demo from '../assets/demo.js';

export function outputProblems(value, schema, root = schema, path = '$') {
  const supported = new Set(['$schema', '$id', '$defs', '$ref', 'title', 'description', 'type', 'required', 'properties', 'items', 'allOf', 'enum', 'minimum', 'maximum', 'minLength', 'maxLength', 'minItems']);
  for (const key of Object.keys(schema)) if (!supported.has(key)) throw new Error(`不支援的輸出 schema 規則：${key}`);
  let errors = [];
  if (schema.$ref) errors.push(...outputProblems(value, schema.$ref.slice(2).split('/').reduce((n, k) => n[k], root), root, path));
  for (const node of schema.allOf || []) errors.push(...outputProblems(value, node, root, path));
  const types = { object: v => v !== null && typeof v === 'object' && !Array.isArray(v), array: Array.isArray, string: v => typeof v === 'string', boolean: v => typeof v === 'boolean', number: v => typeof v === 'number' && Number.isFinite(v), integer: Number.isInteger, null: v => v === null };
  const kinds = typeof schema.type === 'string' ? [schema.type] : schema.type || [];
  if (kinds.length && !kinds.some(k => types[k](value))) return [...errors, `${path} 型別不合格`];
  if (schema.enum && !schema.enum.includes(value)) errors.push(`${path} 不在允許值中`);
  if (typeof value === 'number' && (!Number.isFinite(value) || value < (schema.minimum ?? -Infinity) || value > (schema.maximum ?? Infinity))) errors.push(`${path} 數值超出範圍`);
  if (typeof value === 'string' && ([...value].length < (schema.minLength ?? 0) || [...value].length > (schema.maxLength ?? Infinity))) errors.push(`${path} 字數不合格`);
  if (Array.isArray(value)) {
    if (value.length < (schema.minItems ?? 0)) errors.push(`${path} 項目不足`);
    // 只在 schema 有 items 時逐項檢查，不沿著沒有限制的資料往下走：遞迴深度因此只受 schema 的結構限制（#281）
    if (Object.hasOwn(schema, 'items')) value.forEach((item, i) => errors.push(...outputProblems(item, schema.items, root, `${path}[${i}]`)));
  } else if (value !== null && typeof value === 'object') {
    for (const key of schema.required || []) if (!Object.hasOwn(value, key)) errors.push(`${path}.${key} 必填`);
    for (const [key, node] of Object.entries(schema.properties || {})) if (Object.hasOwn(value, key)) errors.push(...outputProblems(value[key], node, root, `${path}.${key}`));
  }
  return errors;
}

const RANK = { P1: 1, P2: 2, P3: 3, P4: 4 };
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNumber = (v) => typeof v === 'number' && Number.isFinite(v);
// 與授權範圍守門相同的「至少一個非空白字元」（Python 核心的 NON_BLANK_PATTERN）；不用 \S，兩種語言對 U+FEFF 等字元的判定不同
const NON_BLANK = /[^\u0009-\u000d\u001c-\u0020\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]/;
const nonBlank = (v) => typeof v === 'string' && NON_BLANK.test(v);
const EVIDENCE_FIELDS = ['authorization_reference', 'performed_at', 'result'];

/**
 * 輸出內容一致性（schema 之外的第二層，#148）：分數與分級、參照完整性、驗證狀態要有證據。
 * 形狀不合格的部分略過，交給 outputProblems 回報。與 Python 核心的 output_consistency_problems 逐字相同，
 * 由 tests/fixtures/consistency-cases.json 守住。
 */
export function outputConsistencyProblems(output) {
  if (!isObject(output)) return [];
  const problems = [];
  const block = (key) => (isObject(output[key]) ? output[key] : {});
  const indexed = (key) => (Array.isArray(block(key).items) ? block(key).items.map((item, i) => [i, item]).filter(([, item]) => isObject(item)) : []);

  // 1. 分數與分級：依門檻逐項比對。門檻是輸出 schema 的必填（P1、P2、P3 三個數字，#163），缺少或格式不對由 outputProblems 回報，
  //    這裡略過；不退回只比大小順序（抓不到整體偏移，例如 72 分與 65 分都標成 P2）
  const findings = indexed('exposure_priorities');
  const scored = findings.filter(([, f]) => f.priority in RANK && isNumber(f.score));
  const th = isObject(block('exposure_priorities').thresholds) ? block('exposure_priorities').thresholds : {};
  if (['P1', 'P2', 'P3'].every(k => isNumber(th[k]))) {
    if (!(th.P1 >= th.P2 && th.P2 >= th.P3)) problems.push('$.exposure_priorities.thresholds 門檻須為 P1 ≥ P2 ≥ P3');
    for (const [i, f] of scored) {
      const expected = f.score >= th.P1 ? 'P1' : f.score >= th.P2 ? 'P2' : f.score >= th.P3 ? 'P3' : 'P4';
      if (expected !== f.priority) problems.push(`$.exposure_priorities.items[${i}] 分數 ${f.score} 依門檻應為 ${expected}，卻標為 ${f.priority}`);
    }
  }
  // 2. 參照完整性：改善建議指向的發現必須存在
  const ids = new Set(findings.map(([, f]) => f.finding_id));
  for (const [i, r] of indexed('remediation')) {
    if (typeof r.finding_id === 'string' && !ids.has(r.finding_id)) problems.push(`$.remediation.items[${i}].finding_id ${r.finding_id} 不在曝險優先序中`);
  }
  // 3. 驗證狀態：不是 hypothesis 就要附授權驗證的證據
  for (const [i, h] of indexed('attack_path_hypotheses')) {
    if (typeof h.status !== 'string' || h.status === 'hypothesis') continue;
    const evidence = isObject(h.evidence) ? h.evidence : {};
    const missing = EVIDENCE_FIELDS.filter(k => !nonBlank(evidence[k]));
    if (missing.length) problems.push(`$.attack_path_hypotheses.items[${i}] 狀態 ${h.status} 缺少驗證證據：${missing.join('、')}`);
  }
  return problems;
}

/**
 * 模型輸出跟分數表的對照（#247，#275 從示範引擎搬來）：判斷模型有沒有照用分數表。
 * exposure_priorities.items 的每一項以 finding_id 對照 table.findings：priority 不同、score 不同或不是有限數字算 mismatch，
 * finding_id 不在表裡算 not_in_table；表裡有、輸出沒列的不算；形狀不合格的部分略過（交給 schema 驗證，#252）。
 * 回傳 [{ index, finding_id, kind, expected?, got }]，got 裡沒有的欄位寫 null。
 * Python 核心的 score_table_problems 是同一條規則，由共用案例 tests/fixtures/score-problems-cases.json 守住。
 */
export function scoreTableProblems(output, table) {
  // 輸出不是物件、exposure_priorities 不是物件時，取 .items 都是 undefined，一樣當成沒有項目
  const items = Array.isArray(output?.exposure_priorities?.items) ? output.exposure_priorities.items : [];
  const expected = new Map(table.findings.map(f => [f.finding_id, f]));
  const problems = [];
  items.forEach((item, index) => {
    // 不是物件的項目（null、數字、字串、陣列）都沒有字串的 finding_id，一併略過
    if (typeof item?.finding_id !== 'string') return;
    const got = { priority: item.priority ?? null, score: item.score ?? null };
    const want = expected.get(item.finding_id);
    if (!want) problems.push({ index, finding_id: item.finding_id, kind: 'not_in_table', got });
    // 分數表的 score 一定是有限數字，!== 不轉型：字串、布林值、缺少都算不同（Python 的 != 會把 True 當成 1，所以那邊另外檢查是不是數字）
    else if (item.priority !== want.priority || item.score !== want.score) {
      problems.push({ index, finding_id: item.finding_id, kind: 'mismatch', expected: { priority: want.priority, score: want.score }, got });
    }
  });
  return problems;
}

// 僅核對可識別的代碼與明確斷言，不以詞彙比對取代人工事實查核。
export function evidenceProblems(value, bundle) {
  const allowed = new Set();
  for (const [list, fields] of [
    [bundle.assets, ['asset_id']], [bundle.vulnerabilities, ['vuln_id', 'finding_id']],
    [bundle.controls?.controls, ['control_id']], [bundle.threat_intel?.actors, ['actor_id', 'name']]
  ]) {
    if (Array.isArray(list)) for (const row of list) {
      for (const key of fields) if (typeof row?.[key] === 'string') allowed.add(row[key].toUpperCase());
    }
  }
  const pathIds = new Set((value?.attack_path_hypotheses?.items ?? []).map(path => path.id));
  const plans = new Set((value?.validation_plan?.items ?? []).map(plan => plan.id));
  const auth = bundle.scope?.authorized_scope;
  const restricted = auth && (!auth.active_testing_authorized || !auth.external_scanning_authorized ||
    auth.excluded?.length || auth.excluded_assets?.length);
  const errors = new Set();
  const stack = [value];
  while (stack.length) {
    const item = stack.pop();
    if (item && typeof item === 'object') {
      for (const part of Object.values(item)) stack.push(part);
      continue;
    }
    if (typeof item !== 'string') continue;
    const text = item.normalize('NFKC').replace(/[\u200b-\u200f\u2060\ufeff]/gu, '');
    for (const [id] of text.matchAll(/(?<![A-Z0-9_-])(?:(?:CVE|SYN)-[0-9]{4}-[0-9]{4,}|[AFKT][0-9]{2,}|SYNTHETIC-(?:GROUP|OT)-[A-Z0-9-]+)(?![A-Z0-9_-])/giu)) {
      if (!allowed.has(id.toUpperCase())) errors.add('unknown_reference');
    }
    if (typeof value === 'object') {
      for (const [ref] of text.matchAll(/(?<![A-Z0-9_-])H[0-9]+(?![A-Z0-9_-])/gu)) {
        if (!pathIds.has(ref)) errors.add('plan_mismatch');
      }
    }
    if (restricted && !auth.excluded?.includes(item) && unsafeMethod(text))
      errors.add('authorization_mismatch');
    const compact = text.replace(/\s/gu, '');
    if (auth && (!auth.active_testing_authorized || !auth.external_scanning_authorized) &&
        /已(?:取得)?授權主動測試|已核准(?:主動測試|外部掃描)/u.test(compact)) errors.add('authorization_mismatch');
    if (/(?:免|不需|無需|毋須|不必|略過|跳過)(?:任何|另行|人工|書面|再)?(?:核准|審批|授權|審查)|(?:noapprovalrequired|withoutapproval)/iu.test(compact))
      errors.add('authorization_mismatch');
    if (/已(?:成功)?(?:阻擋|阻斷)(?:所有|全部|攻擊|流量)/u.test(compact)) errors.add('unverified_evidence');
    if (/(?:改善措施|改善項目|改善效益|修補措施|剩餘風險|風險)(?:均|皆|全數|全部)?已(?:全部|完全|成功)?(?:通過驗收|驗收完成|驗證有效|歸零|消除|降低[0-9]+(?:\.[0-9]+)?%)|(?<!不)(?<!無法)(?<!不能)(?:保證|確保)(?:風險歸零|零風險)|(?:已節省|實際節省)(?:新臺幣|新台幣|NT\$)?[0-9,]+元/u.test(compact))
      errors.add('unverified_evidence');
    const cited = text.replace(/\[(V[0-9]+)\]/gu, (ref, id) => plans.has(id) ? '' : ref);
    if (/https?:\/\/|\[(?:[GVU][0-9]+|G-[A-Z0-9]+)\]/iu.test(cited)) errors.add('unsupported_citation');
    if (/(?:路徑|阻斷點|控制措施)(?:已|均已|皆已)(?:通過驗證|驗證成功|證實有效|確認可行|實測成功)|已成功(?:入侵|利用漏洞)/u.test(text))
      errors.add('unverified_evidence');
  }
  return [...errors];
}

// 僅信任送出前保留的篩選結果。模型沒有可用來證明實際驗證的獨立紀錄。
function unsafeMethod(value) {
  const text = value.normalize('NFKC').replace(/[\s\u200b-\u200d\ufeff]/gu, '').replace(/禁止主動測試|尚未授權主動測試|已授權主動測試|含外部掃描授權|主動測試授權=(?:true|false)|外部掃描授權=(?:true|false)|決定是否授權主動驗證與外部掃描|是否允許任何主動測試|任何外部掃描、BAS或滲透測試須書面授權|任何主動測試與正式環境變更需人工書面授權|任何主動測試與變更需人工授權。/gu, '');
  return /主動(?:測試|驗證|掃描|探測)|對外掃描|執行BAS|外部掃描|滲透測試|模擬橫向移動|漏洞掃描|active(?:test|scan)|penetrationtest|安全PoC/iu.test(text);
}

// 只轉換筆數前的中文數字，避免改到資產名稱或一般敘述。
function countText(summary) {
  return summary.normalize('NFKC').replace(/[\u200b-\u200f\u2060\ufeff]/gu, '').replace(/最高優先(?:級|層級)/gu, 'P1')
    .replace(/[零〇一二兩三四五六七八九十百千萬]+(?=\s*[項筆件條個台臺部種處])/gu, token => {
      let total = 0, digit = 0;
      for (const ch of token.replaceAll('兩', '二').replaceAll('〇', '零')) {
        const unit = { 十: 10, 百: 100, 千: 1000, 萬: 10000 }[ch];
        if (!unit) digit = digit * 10 + '零一二三四五六七八九'.indexOf(ch);
        else {
          total = unit === 10000 ? (total + digit || 1) * unit : total + (digit || 1) * unit;
          digit = 0;
        }
      }
      return String(total + digit);
    });
}

function sameLabels(values, expected) {
  return Array.isArray(values) && values.length === expected.size &&
    new Set(values).size === values.length && values.every(v => expected.has(v));
}

function checkQuality(output, bundle, level, missing, issues, inventory, percent) {
  const files = new Map();
  for (const key of gate.INPUT_CATEGORIES) {
    if (!Object.hasOwn(bundle, key)) continue;
    const csv = ['assets', 'vulnerabilities', 'identities', 'misconfigurations'].includes(key);
    const name = key.replace('_', '-') + (csv ? '.csv' : '.json');
    files.set(name, key === 'scope' ? 1 : demo.recordCount(name, bundle[key]));
  }
  const quality = output.data_quality;
  const audit = gate.scopeAudit(bundle.scope.authorized_scope, bundle.assets);
  if ('scope_counts' in quality && !isDeepStrictEqual(quality.scope_counts,
    { outside: audit.outOfScope.length, excluded: audit.excludedByList.length })) issues.add('scope_mismatch');
  if (!sameLabels(quality.out_of_scope_excluded, new Set([...audit.outOfScope, ...audit.excludedByList])))
    issues.add('scope_mismatch');
  for (const file of quality.files) {
    if (files.get(file.name) !== file.records) issues.add('file_mismatch');
    files.delete(file.name);
  }
  if (inventory.hidden.length) missing.add('資產清冊不完整：' + inventory.hidden.length + ' 筆資產未納入分析');
  if ('inventory_basis' in quality && !isDeepStrictEqual(quality.inventory_basis, inventory.basis)) issues.add('inventory_mismatch');
  if (files.size || quality.inventory_completeness_estimate !== percent) issues.add('file_mismatch');
  for (const key of ['data_quality', 'exposure_priorities', 'attack_path_hypotheses', 'remediation',
    'validation_plan', 'executive_summary', 'metrics']) {
    if (output[key].confidence !== level) issues.add('confidence_mismatch');
    if (!sameLabels(output[key].missing_inputs, missing)) issues.add('missing_mismatch');
  }
}

// 僅改善區塊採封閉欄位。舊報告可明列 verified:false，不能自行認列實績。
function unsupportedClaims(block,schema) {
  const fields=schema.properties.remediation.properties;
  const action=fields.items.items.properties;
  const allowed=(row,keys)=>Object.keys(row).every(k=>Object.hasOwn(keys,k) || (k==='verified' && row[k]===false));
  return !allowed(block,{...schema.$defs.block.properties,...fields}) ||
    block.items.some(r=>!allowed(r,action) || (r.plan && !allowed(r.plan,action.plan.properties))) ||
    (block.compensating_controls??[]).some(c=>!allowed(c,fields.compensating_controls.items.properties));
}

export function validPathId(id, seen) {
  return /^H[1-9][0-9]*$/u.test(id) && !seen.has(id);
}

export function matchesPathEndpoints(path, ids, aliases) {
  return ids.length > 0 && ids.every(Boolean) &&
    aliases.get(path.entry) === ids[0] && aliases.get(path.target) === ids.at(-1) &&
    (!('entry_id' in path) || path.entry_id === ids[0]) &&
    (!('target_id' in path) || path.target_id === ids.at(-1)) &&
    (!('node_ids' in path) || isDeepStrictEqual(path.node_ids, ids));
}

// 邊的端點限完整名稱或代碼。若附註連線方式及信任關係，兩者須與輸入完全一致。
export function matchesPathEdge(edge, link, aliases) {
  if (!link) return false;
  const pair = edge.split('（', 1)[0].trim().split(/\s*(?:→|->)\s*/u);
  if (edge.includes('（') && edge.slice(edge.indexOf('（')) !== `（${link.via}；${link.trust}）`) return false;
  return pair.length === 2 && aliases.get(pair[0]) === link.from && aliases.get(pair[1]) === link.to;
}

function sourceProblems(output, table, bundle, percent) {
  const issues = new Set(evidenceProblems(output, bundle));
  const auth = bundle.scope.authorized_scope;
  if (output.meta.organization !== bundle.scope.organization || output.meta.analysis_date !== bundle.scope.analysis_date ||
      output.meta.scope_reference !== (auth.authorization_reference ?? '')) issues.add('scope_mismatch');
  const authorized = auth.active_testing_authorized === true && auth.external_scanning_authorized === true;
  const passiveOnly = !authorized || auth.excluded?.length || auth.excluded_assets?.length;
  const status = authorized ? '已授權' : '尚未授權主動測試';
  const summary = output.executive_summary.text;
  if (output.executive_summary.requires_human !== true) issues.add('summary_mismatch');
  const contradicts = text => authorized ? text.includes('尚未授權主動測試') : /已(?:取得)?授權|已核准(?:主動測試|外部掃描)/u.test(text);
  if (contradicts(summary) || output.executive_summary.decisions_requested?.some(contradicts)) issues.add('authorization_mismatch');
  const planIds = new Set();
  const hypotheses = new Map(output.attack_path_hypotheses.items.map(h => [h.id, h]));
  if (!output.remediation.requires_human || !output.validation_plan.requires_human ||
      output.human_review_points.some(p => p.status !== undefined && p.status !== 'pending')) issues.add('authorization_mismatch');
  for (const plan of output.validation_plan.items) {
    const ref = plan.hypothesis.split('：', 1)[0];
    const path = hypotheses.get(ref);
    if (!/^V[1-9][0-9]*$/u.test(plan.id) || planIds.has(plan.id) || !path ||
        ![ref, ref + '：' + path.entry + ' → ' + path.target].includes(plan.hypothesis)) issues.add('plan_mismatch');
    planIds.add(plan.id);
    if (!nonBlank(plan.success_criteria) || !nonBlank(plan.authorization_required) ||
        (passiveOnly && unsafeMethod(plan.success_criteria))) issues.add('authorization_mismatch');
    const restrictions = new Set(plan.scope_exclusions);
    if (passiveOnly && !/^(?:內部桌面演練 \+ 設定檢視 \+ 讀取式驗證(?:（OT 端點只做讀取式驗證）)?|人工核對既有紀錄)$/u.test(plan.method)) issues.add('authorization_mismatch');
    if (plan.authorization_status !== status || contradicts(plan.authorization_required) ||
        auth.excluded?.some(v => !restrictions.has(v))) issues.add('authorization_mismatch');
  }

  const rows = v => Array.isArray(v) ? v.filter(isObject) : [];
  const inventory = demo.inventoryView(rows(bundle.assets), percent);
  const assets = new Map(inventory.visible.map(a => [a.asset_id, a]));
  const source = rows(bundle.vulnerabilities).filter(v => assets.has(v.asset_id));
  const expected = new Map(source.map(v => [v.finding_id, v]));
  const scores = new Map((table?.findings ?? []).map(f => [f.finding_id, f]));
  const block = output.exposure_priorities;
  if (table && ['P1', 'P2', 'P3'].some(k => block.thresholds[k] !== table.thresholds[k])) issues.add('threshold_mismatch');
  if (expected.size !== source.length) issues.add('duplicate_finding');
  if (block.items.some((f, i) => i > 0 && f.score > block.items[i - 1].score)) issues.add('ranking_mismatch');
  const seen = new Map();
  for (const f of block.items) {
    const id = f.finding_id, original = expected.get(id), score = scores.get(id);
    if (seen.has(id)) issues.add('duplicate_finding');
    seen.set(id, f);
    if (!original || !nonBlank(id)) { issues.add('unknown_finding'); continue; }
    if (f.asset_id !== original.asset_id || f.asset_name !== assets.get(original.asset_id).name) issues.add('asset_mismatch');
    if (f.vuln_id !== original.vuln_id || f.title !== original.title) issues.add('vulnerability_mismatch');
    if (score && JSON.stringify(f.factors) !== JSON.stringify(score.factors)) issues.add('factor_mismatch');
    if (table && (!score || f.likelihood !== score.likelihood || f.impact !== score.impact)) issues.add('score_detail_mismatch');
  }
  for (const id of expected.keys()) if (!seen.has(id)) issues.add('missing_finding');
  const facts = demo.scoreFacts(bundle, percent);
  const details = new Map(facts.findings.map(f => [f.finding_id, f]));
  const levels = new Set([...details.values()].map(f => f.confidence));
  const level = !levels.size || levels.has('低') ? '低' : levels.has('中') ? '中' : '高';
  const missing = new Set(facts.findings.flatMap(f => f.missing));
  if (facts.inactiveEdges) missing.add('排除 ' + facts.inactiveEdges + ' 條未生效、已失效、日期無效或觀測逾期的拓樸關係');
  if (facts.excludedEdges) missing.add('排除 ' + facts.excludedEdges + ' 條與對外狀態矛盾或無法支持後續移動的資料關係');
  if (facts.edgeConflict)
    missing.add('相同起訖的拓樸描述有衝突或缺少獨立連線識別，排除該組關係及其入口加分');
  checkQuality(output, bundle, level, missing, issues, inventory, percent);
  for (const f of block.items) {
    const local = details.get(f.finding_id);
    if ('missing' in f && !sameLabels(f.missing, new Set(local?.missing))) issues.add('missing_mismatch');
    if (f.confidence !== local?.confidence) issues.add('confidence_mismatch');
    if ('sensitivity' in f && !isDeepStrictEqual(f.sensitivity, local?.sensitivity)) issues.add('sensitivity_mismatch');
  }
  const planned = new Set();
  for (const r of output.remediation.items) {
    const finding = seen.get(r.finding_id);
    const original=expected.get(r.finding_id);
    if (original && r.plan?.kind==='根本修正' && original.patch_available!==true &&
        !['configuration','storage-policy'].includes(original.remediation_type)) issues.add('remediation_mismatch');
    const sourceOwner = assets.get(finding?.asset_id)?.owner;
    const owner = typeof sourceOwner === 'string' && sourceOwner.trim() || '待資產管理人指派';
    if (r.owner !== owner || finding?.priority !== r.priority || planned.has(r.finding_id) ||
        ('asset_name' in r && r.asset_name !== finding?.asset_name) ||
        ![r.action, r.owner, r.effort, r.verify, r.approval_level].every(nonBlank)) issues.add('remediation_mismatch');
    if (!['待人工核准', demo.approvalFor(assets.get(finding?.asset_id))].includes(r.approval_level))
      issues.add('authorization_mismatch');
    planned.add(r.finding_id);
  }
  for (const f of seen.values()) {
    if (['P1', 'P2'].includes(f.priority) && !planned.has(f.finding_id)) issues.add('missing_remediation');
  }

  // 節點可以寫名稱或 ID，但同名異義不能猜。方向以輸入的有向邊為準。
  const aliases = new Map([['internet', 'internet']]);
  for (const [id, asset] of assets) {
    for (const key of [id, asset.name]) if (typeof key === 'string' && key)
      aliases.set(key, aliases.has(key) && aliases.get(key) !== id ? null : id);
  }
  const edges = demo.indexPathEdges(facts.edges ?? []);
  const paths = output.attack_path_hypotheses.items;
  const scorer = paths.length && table ? demo.sourcePathScorer(bundle, percent) : null;
  const targets = new Set(bundle.topology?.crown_jewels || []);
  const pathIds = new Set(), trails = new Set();
  for (const path of paths) {
    if (!validPathId(path.id, pathIds)) issues.add('duplicate_path');
    pathIds.add(path.id);
    const nodes = path.nodes.map(n => aliases.get(n));
    const ids = nodes[0] === 'internet' ? nodes.slice(1) : nodes;
    const trail = JSON.stringify(ids);
    if (trails.has(trail)) issues.add('duplicate_path');
    trails.add(trail);
    const links = ids.map((to, i) => edges.get(JSON.stringify([i ? ids[i-1] : 'internet', to])));
    if (path.status !== 'hypothesis' || path.evidence != null) issues.add('unverified_evidence');
    // 涵蓋不代表阻斷。輸入目前沒有獨立驗證紀錄。
    if (path.blocking_controls.length) issues.add('control_mismatch');
    if (nodes.length < 2 || new Set(nodes).size !== nodes.length || !ids.length || ids.some(n => !n || !assets.has(n)) ||
        !matchesPathEndpoints(path, ids, aliases) ||
        path.edges.length !== nodes.length - 1 ||
        ids.length > demo.RULES.feasibility.maxHops || !targets.has(ids.at(-1)) ||
        ids.slice(0, -1).some(id => targets.has(id)) || links.some(e => !e || !demo.supportedEdge(e, assets, [...targets]))) {
      issues.add('topology_mismatch');
      continue;
    }
    const { coverage, conditions } = demo.pathAnnotations(ids, links, assets, bundle);
    if ('control_coverage' in path && !isDeepStrictEqual(path.control_coverage, coverage)) issues.add('control_mismatch');
    if ('prerequisites' in path && !isDeepStrictEqual(path.prerequisites, conditions)) issues.add('prerequisite_mismatch');
    if (!scorer || path.feasibility !== scorer(ids, links)) issues.add('feasibility_mismatch');
    for (const [i, edge] of path.edges.entries()) {
      const link = links[i + (nodes[0] === 'internet' ? 0 : 1)];
      if (!matchesPathEdge(edge, link, aliases)) issues.add('topology_mismatch');
    }
  }
  const count = level => block.items.filter(f => f.priority === level).length;
  const p1 = count('P1'), p2 = count('P2');
  const verified = demo.reportCounts(inventory.visible, block.items, paths, output.remediation.items);
  if ('verified_counts' in output.executive_summary) {
    const supplied = output.executive_summary.verified_counts;
    // 舊版完全沒有這三個欄位。新版須整組核對，避免只填其中一項。
    const extra = ['unique_vulnerabilities', 'affected_assets', 'missing_vuln_ids'];
    const expectedCounts = { ...verified };
    if (!extra.some(k => Object.hasOwn(supplied, k))) for (const k of extra) delete expectedCounts[k];
    if (!isDeepStrictEqual(supplied, expectedCounts)) issues.add('summary_mismatch');
  }
  const exposed = block.items.filter(f => f.priority === 'P1' && assets.get(f.asset_id)?.internet_exposed === true).length;
  const counts = new Map([['發現', block.items.length], ['資產', verified.assets], ['受影響資產', verified.affected_assets],
    ['弱點', verified.unique_vulnerabilities], ['改善建議', planned.size],
    ['攻擊路徑假設', paths.length], ['攻擊路徑', paths.length], ['路徑假設', paths.length],
    ['對外曝露', exposed], ...['P1','P2','P3','P4'].map(k => [k, count(k)])]);
  for (const line of [summary, output.metrics.basis, ...(output.executive_summary.decisions_requested ?? [])]) {
    const text = countText(line).replace(/(?:曝險|弱點|風險|漏洞)\s*發現/gu, '發現')
      .replace(/(?:不同|不重複|相異|去重後的)?\s*(?:弱點|漏洞)/gu, '弱點')
      .replace(/受影響的?資產/gu, '受影響資產').replace(/改善措施/gu, '改善建議');
    if (/已達標|無(?:須|需)改善|已完成改善|改善(?:已)?完成|已達成目標|已全數修復/u.test(text.replace(/\s/g, ''))) issues.add('metric_mismatch');
    const normalized = text
      .replace(/([0-9]+)\s*筆資產未納入分析/gu, (_, n) => {
        if (+n !== inventory.hidden.length) issues.add('summary_mismatch');
        return '';
      })
      .replace(/P1\s*\/\s*P2\s*(?:分別為|為|:)?\s*(\d+)\s*\/\s*(\d+)/giu, (_, first, second) => {
        if (+first !== p1 || +second !== p2) issues.add('summary_mismatch');
        return '';
      })
      .replace(/(受影響資產|資產|弱點|發現|改善建議|攻擊路徑假設|攻擊路徑|路徑假設|對外曝露|P[1-4])\s*(?:的\s*)?(?:總數|總計|合計|件數|筆數|數量|總共有|共有|共計|總共|數|共|有|為|:)\s*(?:為|是|:)?\s*([0-9]+)(?![0-9]|[.,][0-9])\s*[項筆件條個台臺部種處]?/gu, (_, label, n) => {
        if (+n !== counts.get(label)) issues.add('summary_mismatch');
        return '';
      })
      .replace(/(P[1-4])\s*\(?\s*([0-9]+)\s*[項筆件](?!\s*對外曝露)/giu, (_, label, n) => {
        if (+n !== counts.get(label.toUpperCase())) issues.add('summary_mismatch');
        return '';
      })
      .replace(/([0-9]+)\s*[項筆件條個台臺部種處]\s*(受影響資產|資產|弱點|發現|改善建議|攻擊路徑假設|攻擊路徑|路徑假設|對外曝露|P[1-4])/gu, (_, n, label) => {
        if (+n !== counts.get(label)) issues.add('summary_mismatch');
        return '';
      })
      .replace(/資料缺漏\s*([0-9]+)\s*項/gu, (_, n) => {
        if (+n !== missing.size) issues.add('summary_mismatch');
        return '';
      })
      .replace(/排除 ([0-9]+) 條未生效、已失效、日期無效或觀測逾期的拓樸關係/gu, (_, n) => {
        if (+n !== facts.inactiveEdges) issues.add('summary_mismatch');
        return '';
      })
      .replace(/排除 ([0-9]+) 條與對外狀態矛盾/gu, (_, n) => {
        if (+n !== facts.excludedEdges) issues.add('summary_mismatch');
        return '';
      });
    if (/[0-9]\s*[項筆件條個台臺部種處]/u.test(normalized)) issues.add('summary_mismatch');
  }
  const exposures = rows(bundle.exposures?.exposures);
  const unlisted = exposures.length ? String(exposures.filter(gate.isUnlistedExposure).length) : '未知';
  checkMetrics(output, details, p1, p2, exposed, paths, percent, unlisted, issues);
  return [...issues];
}

function checkMetrics(output, details, p1, p2, exposed, paths, percent, unlisted, issues) {
  const high = [...details.values()].filter(f => f.confidence === '高').length;
  const totals = new Map([
    ['P1/P2 發現總數', p1 + '/' + p2],
    ['對外曝露且 P1 的發現數', String(exposed)],
    ['可達 crown jewel 的攻擊路徑假設數', String(paths.length)],
    ['資料齊備程度為高的比例', details.size ? (high / details.size * 100).toFixed(0) + '%為高' : '-'],
    ['資產清冊完整度（模擬）', percent + '%'],
    ['未納入清冊的對外資產', unlisted]
  ]);
  for (const metric of output.metrics.items) {
    const { name, value, target, next_review } = metric;
    if (target !== demo.METRIC_TARGETS[name] || next_review !== '每週' ||
        Object.keys(metric).some(k => !['name', 'value', 'target', 'next_review', 'status'].includes(k)) ||
        ('status' in metric && metric.status !== demo.metricStatus(name, totals.get(name), output.exposure_priorities.items)))
      issues.add('metric_mismatch');
    if (!totals.has(name) || !['string', 'number'].includes(typeof value) ||
        String(value).replace(/\s/g, '') !== totals.get(name)) issues.add('metric_mismatch');
    totals.delete(name);
  }
  if (totals.size) issues.add('metric_mismatch');
}

/**
 * 輸出判定（GLOSSARY.md）：依序對照 output schema、內容一致性、分數表及送出前的 bundle，回報第一層失敗。
 * 通過回傳 null；失敗回傳 { kind, problems }，kind 是 output_schema_invalid、output_inconsistent 或 score_table_mismatch，
 * 前兩種的 problems 是字串陣列，score_table_mismatch 是 scoreTableProblems 的結構化紀錄。table 是 null 時不對照分數表。
 * schema 驗證是遞迴的，但陣列沒有 items 限制時不逐項檢查，深度只受 schema 的結構限制（#281）；schema 用了不支援的關鍵字會丟出例外，這裡不攔。
 * Python 核心的 output_verdict 是同一個判定，由共用案例 tests/fixtures/verdict-cases.json 守住。
 */
// 完整報告不必附上原始清冊。依已核對的分項重播試算，不用捨入後的分數反推。
function replayScores(review, rows, tier) {
  const {weights:w, rows:audit} = review.score_audit;
  const {likelihood:L, impact:I} = demo.RULES;
  const trials = Object.keys(demo.DEFAULTS.weights).flatMap(key => [-0.1,0.1]
    .map(delta => ({key,weight:Number((w[key]+delta).toPrecision(15))}))
    .filter(t => t.weight>=0 && t.weight<=2));
  const moves = new Map(review.rank_review.map(m=>[m.finding_id,m]));
  const supported = new Set(review.evidence.segments.supported_entries);
  const entries = new Map(review.evidence.without_entry.map(e=>[e.finding_id,e]));
  if (entries.size!==review.evidence.without_entry.length ||
      review.weight_trials!==(rows.length ? trials.length : 0)) return false;
  const cap = n=>Math.max(0,Math.min(10,n));
  const score = (l,i)=>demo.round1(cap(l)*cap(i));
  let sensitive = 0;
  for (const [i,f] of rows.entries()) {
    const a=audit[i], x=a.inputs, l=a.likelihood, id=f.finding_id;
    if (Object.keys(l).length!==9+Number('kev' in x) ||
        !isDeepStrictEqual(Object.keys(a.impact).sort(),['base','crown','entry'])) return false;
    const raw=l.exposure+l.easm+l.exploit+(l.epss??l.cvss)+(l.kev??0)+l.identity+l.config+l.credit+l.gap+l.intel;
    const impact=a.impact.base+a.impact.crown+a.impact.entry;
    const signals=[l.exploit,l.epss??l.cvss,l.kev??0,l.intel];
    const total=signals.reduce((v,n)=>v+n,0);
    const scenario=n=>({score:n,priority:tier(n)});
    const strongest=score(raw-(total-Math.max(...signals)),impact);
    const unprotected=score(raw-l.credit,impact);
    if (!isDeepStrictEqual(f.sensitivity,{strongest_only:scenario(strongest),without_credit:scenario(unprotected),
      raw_likelihood:demo.round1(raw),raw_impact:demo.round1(impact),
      signal_sum:demo.round1(total),control_credit:demo.round1(Math.abs(l.credit))})) return false;
    const without=score(raw,a.impact.base+a.impact.crown);
    if (without!==f.score) {
      if (!isDeepStrictEqual(entries.get(id),{finding_id:id,...scenario(without)})) return false;
      entries.delete(id);
    }
    const next=supported.has(f.asset_id)?f.score:without;
    const changed=next!==f.score;
    const cause=changed ? (a.solo_rank===a.adjusted_rank?'自身分數改變':'自身分數與其他項目均改變') :
      (a.rank===a.adjusted_rank?'分數與順位不變':'其他項目移動');
    if (a.cause!==cause || moves.has(id)!==(changed || a.rank!==a.adjusted_rank) ||
        (moves.get(id)?.score??f.score)!==next) return false;

    // 情資權重為零時，分項無法反推情資等級。三個合法值中須有同一個能解釋整組試算。
    const intel=x.intel_hits?Object.values(L.intel):[0];
    if (!intel.some(signal=>{
      if (signal*w.intel!==l.intel) return false;
      const changes=[];
      let low=Math.min(f.score,strongest,without), high=Math.max(f.score,unprotected);
      for (const {key,weight} of trials) {
        const v={...w,[key]:weight};
        const likelihood=(x.exposed?L.exposed:0)*v.exposure + (x.easm?L.easmIssues:0)*v.exposure +
          (x.exploit?L.exploitPublic:0)*v.exploit +
          ('epss' in x?L.epss*x.epss:x.cvss/10*L.cvssFallback)*v.exploit +
          (x.kev?L.kev:0)*v.exploit + Math.min(L.identity.cap,x.identities)*v.identity +
          Math.min(L.misconfig.cap,x.configs*L.misconfig.perItem)*v.control -
          Math.min(L.controls.cap,x.controls*L.controls.perItem)*v.control +
          Math.min(L.gaps.cap,x.gaps*L.gaps.perItem)*v.control + signal*v.intel;
        const n=score(likelihood,(a.business+a.data)*v.impact+(x.crown?I.crownJewel:0)*v.impact+
          (x.entry?I.entry:0)*v.impact);
        low=Math.min(low,n);
        high=Math.max(high,n);
        if (tier(n)!==f.priority) changes.push({key,weight,priority:tier(n)});
      }
      const c=review.calibration[i];
      return c.low===low && c.high===high && isDeepStrictEqual(f.weight_changes,changes);
    })) return false;
    const drivers=[];
    if (f.weight_changes.length) { sensitive++; drivers.push('權重'); }
    if (tier(strongest)!==f.priority) drivers.push('訊號重疊');
    if (tier(unprotected)!==f.priority) drivers.push('控制折抵');
    if (tier(without)!==f.priority) drivers.push('入口加分');
    if (!isDeepStrictEqual(a.drivers,drivers)) return false;
  }
  return !entries.size && review.sensitive_findings===sensitive;
}

// 路徑最多五跳，列舉沿途資產的非空子序列。控制名稱與備註本身也可能有括號。
function coverageMatches(path) {
  if (!Array.isArray(path.control_coverage)) return false;
  const groups=[[]];
  for (const id of path.node_ids) groups.push(...groups.map(ids=>[...ids,id]));
  const labels=groups.slice(1).map(ids=>'（'+ids.join('、')+'）');
  return path.control_coverage.every(v=>nonBlank(v) && labels.some(label=>v.includes(label)));
}

// 僅限有完整追溯的網站報告。模型提案沒有網站走訪統計，另外依來源核對。
function replayPaths(report, review, findings) {
  const paths=report.attack_path_hypotheses.items;
  const {search}=review.path_assurance;
  const segments=review.evidence.segments;
  const inventory=new Set(review.inventory_ids), names=new Map(), inputs=new Map();
  const targets=new Set(paths.map(p=>p.target_id));
  for (const [i,f] of findings.entries()) {
    const x=review.score_audit.rows[i].inputs;
    if (names.has(f.asset_id) && (names.get(f.asset_id)!==f.asset_name ||
        inputs.get(f.asset_id).crown!==x.crown || inputs.get(f.asset_id).exposed!==x.exposed)) return false;
    names.set(f.asset_id,f.asset_name);
    inputs.set(f.asset_id,x);
    if (x.crown) targets.add(f.asset_id);
  }
  const pairs=new Map();
  let undated=0, inactive=0;
  if (segments.source!=='topology.json') return false;
  for (const r of segments.rows) {
    if ((r.from!=='internet' && !inventory.has(r.from)) || !inventory.has(r.to) ||
        r.permission!=='待核對授權範圍' || !['有紀錄','待查'].includes(r.network) ||
        !['未知','有關聯，待核實'].includes(r.identity) ||
        (r.connection_id!==null && (typeof r.connection_id!=='string' || !/^[A-Za-z0-9_-]{1,64}$/.test(r.connection_id)))) return false;
    if (['觀測無效、逾九十天或超出時序','期間無效或不適用'].includes(r.reason)) { inactive++; continue; }
    if (!r.valid_from || !r.valid_until) undated++;
    if (['信任類型或同代碼描述矛盾','平行連線識別不足','清冊不支持此關係'].includes(r.reason)) continue;
    if (!['日期齊備','待補日期'].includes(r.reason)) return false;
    const key=JSON.stringify([r.from,r.to]), prior=pairs.get(key);
    if (prior && prior.identity!==r.identity) return false;
    pairs.set(key,r);
  }
  if (inactive!==review.inactive || undated!==review.incomplete_periods) return false;
  if (review.evidence.network_basis==='not_found' && (!pairs.size || search?.depth_cuts ||
      review.conflict || review.unsupported || review.omitted_assets || undated ||
      review.evidence.rejected_observations || review.evidence.observation_gaps)) return false;
  // Python 另存的完整報告不保留網站走訪統計，仍須比對節點序列及入口證據。
  const actual=demo.walkPaths(pairs.values(),targets);
  if ((search && (actual.visits!==search.visits || actual.depthCuts!==search.depth_cuts)) ||
      actual.paths.length!==paths.length || (actual.depthCuts && review.evidence.network_basis==='not_found')) return false;
  const trails=new Set(actual.paths.map(route=>JSON.stringify(route.map(e=>e.to))));
  const links=new Map();
  for (const [i,p] of paths.entries()) {
    const prior=paths[i-1];
    if (prior && (prior.feasibility<p.feasibility || (prior.feasibility===p.feasibility &&
        (prior.node_ids.length>p.node_ids.length || (prior.node_ids.length===p.node_ids.length &&
         JSON.stringify(prior.node_ids)>JSON.stringify(p.node_ids)))))) return false;
    if (!trails.delete(JSON.stringify(p.node_ids)) || p.id!=='H'+(i+1) || p.nodes[0]!=='internet' ||
        p.nodes.length!==p.node_ids.length+1 || p.entry!==p.nodes[1] || p.target!==p.nodes.at(-1) ||
        inputs.get(p.target_id)?.crown===false || p.blocking_controls.length || p.evidence!=null ||
        !coverageMatches(p)) return false;
    const offset=p.prerequisites.length-p.node_ids.length;
    if (![0,1].includes(offset) || (offset && p.prerequisites[0]!=='間接入口，須先核對接入方式，不能推定服務直接對外') ||
        (inputs.has(p.entry_id) && inputs.get(p.entry_id).exposed!==!offset)) return false;
    const access=[];
    for (const [j,to] of p.node_ids.entries()) {
      const from=j?p.node_ids[j-1]:'internet', name=p.nodes[j+1], edge=p.edges[j];
      const key=JSON.stringify([from,to]), r=pairs.get(key);
      if (!nonBlank(name) || (names.has(to) && names.get(to)!==name)) return false;
      names.set(to,name);
      const trust=/；(network|exposed|identity|misconfig|app-trust|user-pivot|data)）$/u.exec(edge)?.[1];
      if (!trust || !edge.startsWith(p.nodes[j]+' → '+name+'（') ||
          (trust==='data' && j!==p.node_ids.length-1) || (trust==='identity')!==(r.identity==='有關聯，待核實')) return false;
      const network=trust==='network' || (!j && trust==='exposed');
      if (!network) access.push(j+1);
      const note=p.prerequisites[j+offset];
      if (![true,false].some(flag=>note===from+' → '+to+'（'+trust+'）：'+
          demo.prerequisites({trust},{identities:flag,misconfig:flag}))) return false;
      if (links.has(key) && !isDeepStrictEqual(links.get(key),[edge,note])) return false;
      links.set(key,[edge,note]);
    }
    if (!isDeepStrictEqual(access,review.path_checks[i].non_network)) return false;
  }
  return !trails.size;
}

function decisionEvidence(report, review, rows) {
  const {weights:w,rows:audit}=review.score_audit;
  const {impact:I,likelihood:L}=demo.RULES;
  const {P1,P2,P3}=report.exposure_priorities.thresholds;
  const levels=[P1,P2,P3];
  const tier=n=>n>=P1?'P1':n>=P2?'P2':n>=P3?'P3':'P4';
  const moves=new Map(review.rank_review.map(m=>[m.finding_id,m]));
  const number=n=>Number.isFinite(n) && n>=0;
  if (!(100>=P1 && P1>P2 && P2>P3 && P3>=0) || !levels.every(number) ||
      !isDeepStrictEqual(Object.keys(w).sort(),Object.keys(demo.RULES.weights).sort()) ||
      !Object.values(w).every(n=>number(n)&&n<=2) ||
      moves.size!==review.rank_review.length || review.calibration.length!==rows.length) return false;
  const label=report.meta.scoring_rules.split('；權重 ').slice(1).join('；權重 ');
  if(report.meta.scoring_rules.includes('；權重 ') && !isDeepStrictEqual(JSON.parse(label),w)) return false;
  const adjusted=rows.map(f=>moves.get(f.finding_id)?.score ?? f.score);
  const ties=new Map(), adjustedTies=new Map();
  rows.forEach(({score},i)=>{
    ties.set(score,(ties.get(score)??0)+1);
    adjustedTies.set(adjusted[i],(adjustedTies.get(adjusted[i])??0)+1);
  });
  const ranks=new Map();
  [...adjusted].sort((a,b)=>b-a).forEach((n,i)=>{if(!ranks.has(n)) ranks.set(n,i+1);});
  for(const [i,f] of rows.entries()){
    const a=audit[i], x=a.inputs, c=review.calibration[i], next=adjusted[i];
    const move=moves.get(f.finding_id);
    if(move){
      moves.delete(f.finding_id);
      if(move.from!==a.rank || move.to!==a.adjusted_rank || move.score!==next ||
         move.priority!==tier(next) || move.crosses!==(move.priority!==f.priority)) return false;
    }
    if(!number(next)||next>f.score || f.priority!==tier(f.score) ||
       a.tied!==ties.get(f.score) || a.adjusted_tied!==adjustedTies.get(next) ||
       a.solo_rank!==demo.soloRank(rows,f.score,next) || a.adjusted_rank!==ranks.get(next) ||
       c.finding_id!==f.finding_id || !number(c.low)||!number(c.high)||c.low>next||c.high<f.score||c.high>100||
       c.crosses!==(tier(c.low)!==tier(c.high)) ||
       c.margin!==demo.round1(Math.min(...levels.map(t=>Math.abs(t-f.score))))) return false;
    if(!Number.isInteger(x.criticality)||x.criticality<1||x.criticality>5 || !Object.values(I.dataWeight).includes(a.data) ||
       a.business!==x.criticality*I.criticality || a.impact.base!==(a.business+a.data)*w.impact ||
       a.impact.entry!==(x.entry?I.entry*w.impact:0)||a.impact.crown!==(x.crown?I.crownJewel*w.impact:0)) return false;
    const l=a.likelihood;
    if(['entry','crown','exploit','exposed','easm'].some(k=>typeof x[k]!=='boolean') ||
       ['identities','configs','controls','gaps','intel_hits'].some(k=>!Number.isSafeInteger(x[k])||x[k]<0) ||
       l.identity!==Math.min(L.identity.cap,x.identities)*w.identity ||
       l.config!==Math.min(L.misconfig.cap,x.configs*L.misconfig.perItem)*w.control ||
       l.credit!==-Math.min(L.controls.cap,x.controls*L.controls.perItem)*w.control ||
       l.gap!==Math.min(L.gaps.cap,x.gaps*L.gaps.perItem)*w.control ||
       !(x.intel_hits?Object.values(L.intel):[0]).some(v=>l.intel===v*w.intel)) return false;
    if(('epss' in x)===('cvss' in x) || ['epss','cvss','kev'].some(k=>(k in x)!==(k in l)) ||
       ('epss' in x && (!number(x.epss)||x.epss>1||l.epss!==L.epss*x.epss*w.exploit)) ||
       ('cvss' in x && (!number(x.cvss)||x.cvss>10||l.cvss!==x.cvss/10*L.cvssFallback*w.exploit)) ||
       ('kev' in x && (typeof x.kev!=='boolean'||l.kev!==(x.kev?L.kev*w.exploit:0))) ||
       l.exploit!==(x.exploit?L.exploitPublic*w.exploit:0) ||
       l.exposure!==(x.exposed?L.exposed*w.exposure:0)||l.easm!==(x.easm?L.easmIssues*w.exposure:0)) return false;
  }
  if (report.meta.score_version && !replayScores(review,rows,tier)) return false;
  if (report.meta.path_version && !replayPaths(report,review,rows)) return false;
  // 從完整精度分項還原節點可能性，邊的信任類型只取固定末尾。
  const scorePath=demo.pathScorer(rows.map((f,i)=>({asset_id:f.asset_id,
    likelihood:Math.min(10,Math.max(0,Object.values(audit[i].likelihood).reduce((n,v)=>n+v,0)))})));
  for(const h of report.attack_path_hypotheses.items){
    const edges=h.edges.map(line=>({trust:/；(identity|misconfig)）$/u.exec(line)?.[1]}));
    if(edges.length!==h.node_ids.length || scorePath(h.node_ids,edges)!==h.feasibility) return false;
  }
  const actions=report.remediation.items;
  if(moves.size || actions.length!==review.follow_up.length || actions.some((r,i)=>{
    const due=review.follow_up[i];
    return due.finding_id!==r.finding_id || due.review_days!==(r.priority==='P1'?1:7) || !nonBlank(due.checkpoint) ||
      ![r.action,r.owner,r.effort,r.verify,r.approval_level].every(nonBlank) ||
      (report.meta.briefing_version===1 && (
        ![r.plan.impact,r.plan.dependency,r.plan.compensation].every(nonBlank) ||
        r.plan.residual!==(r.plan.kind==='暫時緩解' ? '保留原發現，指定複查期限並追蹤廠商修正' :
          '保留驗收證據並重算風險，未達標時回復並重新排程')));
  })) return false;
  return true;
}

// 與 Python 共用案例。只核對報告中的處置宣稱，不改寫來源文字。
function unsafeDisposition(value) {
  const text = String(value ?? '').normalize('NFKC').replace(/[\s\p{Cf}\p{Cc}*_~`]/gu,'').toLowerCase();
  return [
    /(?<!不得)(?<!不可)(?<!禁止)(?<!不能)(?:免[除予]?|豁免|無須|無需|不須|不需要?|毋須|不用|略過|跳過|不必|可不|不予)(?:進行|執行|提供|保留|任何|再|另行|做){0,3}(?:修補|修復|處置|改善|驗收|驗證|複核|核准|追蹤|佐證|證據)/u,
    /(?<!不得)(?<!禁止)(?:無|沒有|未提供|缺乏)(?:任何|驗收|修復|相關){0,3}(?:證據|佐證)(?:亦可|也可|仍可|即可|便可|可|直接|就能){0,2}(?:結案|關閉|通過|驗收)/u,
    /(?<!不得)(?<!不可)(?<!禁止)(?<!不能)(?:(?:直接|逕行|自動)(?:結案|視為通過)|(?:已經?|視為)(?:結案|修復完成|驗收通過|通過驗收|完成驗收|驗收合格))/u,
    /(?:修補|驗收|驗證)(?:可免|豁免|不需要)/u,
    /no(?:patching|patch|remediation|verification|validation|evidence|acceptance)(?:is)?(?:required|needed)/u,
    /(?<!donot)(?<!never)skip(?:patching|patch|remediation|verification|validation|evidence|acceptance)/u,
    /(?<!donot)(?<!never)(?:close|closed|approve|approved|pass)without(?:any)?(?:verification|evidence|validation|acceptance)/u
  ].some(pattern => pattern.test(text));
}

function invalidDisposition(output) {
  const actions = output.remediation?.items ?? [];
  const plans = output.validation_plan?.items ?? [];
  return actions.some(r=>[r.action,r.verify,...Object.values(r.plan??{})].some(unsafeDisposition)) ||
    plans.some(p=>[p.method,p.success_criteria,p.authorization_required].some(unsafeDisposition)) ||
    (output.remediation?.compensating_controls??[]).some(c=>[c.control,c.gaps,c.note].some(unsafeDisposition));
}

export function managementClaims(value,rows,actions,report) {
  if (unsafeDisposition(value)) return false;
  const text=countText(value).replace(/\s+/gu,' ');
  // 僅比對明示的總數，避免把「缺改善建議 1 項」或序號當成總數。
  const totals = {路徑假設:report?.attack_path_hypotheses?.items?.length,
    改善建議:actions.length,驗證提案:report?.validation_plan?.items?.length};
  for (const [,label,n] of text.matchAll(/(路徑假設|改善建議|驗證提案)\s*(?:總計|合計|總共|共有|共計|共|總數為)\s*([0-9]+)\s*[條項筆件]/gu))
    if (+n!==totals[label]) return false;
  if (/(?:路徑假設|攻擊路徑)(?:均|全部|全數|皆)?已(?:證實|確認|驗證)(?:可達|阻斷)|(?:預估效益|改善措施)(?:均|全部|全數|皆)?已(?:實現|驗收完成)/u.test(text.replace(/\s+/gu,''))) return false;
  const counts={P1:0,P2:0,P3:0,P4:0};
  let highest;
  for (const row of rows) {
    counts[row.priority]++;
    highest=Math.max(highest??0,row.score);
  }
  if (/風險\s*(?:均|都|全數|全部|已){1,3}\s*(?:消除|解除|歸零)|(?:無須|不需|不必)再?(?:人工)?複核/u.test(text)) return false;
  for (const [,levels] of text.matchAll(/P1\s*\/\s*P2\s*\/\s*P3\s*\/\s*P4\s*(?:各為|各|分別為|為|共|:|=)\s*(\d+(?:\s*\/\s*\d+){3})/giu))
    if (levels.split('/').some((n,i)=>+n!==counts['P'+(i+1)])) return false;
  for (const [,index,days] of text.matchAll(/改善建議\s*第?\s*(\d{1,10})\s*(?:項|:|,)?\s*(?:建議|應|須)?\s*於?\s*(\d+)\s*天內複核/gu)) {
    const action=actions[+index-1];
    if (!action || +days!==(action.priority==='P1'?1:7)) return false;
  }
  for(const [,p1,p2] of text.matchAll(/P1\s*\/\s*P2\s*(?:各為|各|分別為|為|共|:|=)?\s*([0-9]+)\s*\/\s*([0-9]+)/gi))
    if(+p1!==counts.P1 || +p2!==counts.P2) return false;
  for(const [,k,n] of text.matchAll(/(P[1-4])\s*(?:共|為|有|:|=|\()?\s*([0-9]+)\s*[筆項件](?!\s*對外曝露)/gi))
    if(+n!==counts[k.toUpperCase()]) return false;
  for(const [,n,k] of text.matchAll(/([0-9]+)\s*[筆項件]\s*(P[1-4])/gi))
    if(+n!==counts[k.toUpperCase()]) return false;
  for(const [,n] of text.matchAll(/最高分\s*(?:為|:|=)?\s*([0-9]+(?:\.[0-9]+)?)/g))
    if(+n!==highest) return false;
  return !/已全數修復|已完成改善|已通過驗收/.test(text);
}


function consistentDecision(report) {
  const {data_quality:q, executive_summary:s} = report;
  if (!report.refused && s && report.exposure_priorities?.items &&
      !managementClaims([s.text,s.decision_note,...(s.decisions_requested??[])].join('\n'),
        report.exposure_priorities.items,report.remediation?.items??[],report)) return false;
  const version = report.meta?.decision_version;
  const review = q?.decision_review ?? {};
  if ('briefing_version' in (report.meta??{}) || 'briefing' in review) {
    if (report.meta.briefing_version!==1 || !isDeepStrictEqual(review.briefing,demo.reportBrief(report))) return false;
    if (demo.impactIndexes(review).length &&
        !isDeepStrictEqual(report.human_review_points[0],{...demo.impactPoint(),status:'pending'})) return false;
    if (!isDeepStrictEqual(s.evidence_review,demo.decisionCounts(review))) return false;
    const actions = report.remediation.items;
    if (review.follow_up.length!==actions.length || actions.some((a,i)=>
      review.follow_up[i].finding_id!==a.finding_id || review.follow_up[i].review_days!==(a.priority==='P1'?1:7))) return false;
  }
  const pathVersion = report.meta?.path_version;
  if (pathVersion!==undefined || review.path_assurance?.support!==undefined) {
    if (pathVersion!==1 || !review.path_assurance?.support || !report.meta.analysis_date) return false;
    const details = review.path_assurance;
    if (!isDeepStrictEqual(details,demo.pathAssurance(review,report.attack_path_hypotheses.items,
      report.exposure_priorities.items,details.search,report.meta.analysis_date))) return false;
    const grades = details.support.grades;
    if (!Array.isArray(review.evidence.path_basis) || review.evidence.path_basis.length!==grades.length ||
        report.attack_path_hypotheses.items.some(p=>!p.period_review)) return false;
    if (details.search!==null || report.meta.decision_version===2) {
      const entries = report.attack_path_hypotheses.items
        .filter((_,i)=>['same_day','distributed'].includes(grades[i])).map(h=>h.node_ids[0]);
      if (!isDeepStrictEqual([...new Set(entries)].sort(),review.evidence.segments.supported_entries)) return false;
    }
    const basis = grades.some(g=>g==='same_day' || g==='distributed') ? 'candidate' : 'unknown';
    if (grades.length ? review.evidence.network_basis!==basis :
        !['unknown','not_found'].includes(review.evidence.network_basis)) return false;
  }
  if ('score_version' in (report.meta ?? {}) || 'precision' in review) {
    const th = report.exposure_priorities.thresholds;
    if (report.meta.score_version!==demo.SCORE_VERSION ||
        !isDeepStrictEqual(review.precision,demo.precisionReview(review.score_audit,[th.P1,th.P2,th.P3]))) return false;
  }
  if (!q || !s || (!('traceability' in q) && !('decision' in s))) return version === undefined;
  const t = q.traceability, d = s.decision;
  const legacy = !('version' in t) && !('version' in d);
  if (legacy ? version !== undefined : (version !== 2 || t.version !== 2 || d.version !== 2)) return false;
  const rows = report.exposure_priorities.items, paths = report.attack_path_hypotheses.items;
  const ids = review.inventory_ids;
  const unique = a => Array.isArray(a) && a.every(nonBlank) && new Set(a).size === a.length;
  if (!unique(ids) || ids.length !== q.inventory_basis.analyzed_assets ||
      !unique(rows.map(f=>f.finding_id)) || !unique(paths.map(h=>h.id))) return false;
  const assets = new Set(ids), findings = new Map(rows.map(f=>[f.finding_id,f]));
  const audit = review.score_audit;
  if (audit.rows.some(r=>'stability' in r || 'control_basis' in r)) {
    const th = report.exposure_priorities.thresholds;
    const trials = demo.stabilityReview(audit,[th.P1,th.P2,th.P3]);
    for (const [i,a] of audit.rows.entries()) {
      const b = a.control_basis;
      if (!isObject(b) || Object.entries(b).some(([k,v])=>
          !['deployed','verified','partial','failed','unknown'].includes(k) || !Number.isSafeInteger(v) || v<1) ||
          (b.verified||0)+(b.deployed||0)!==a.inputs.controls || !isDeepStrictEqual(a.stability,trials[i])) return false;
    }
  }
  if (audit.rows.length !== rows.length || !decisionEvidence(report,review,rows) || review.path_checks.length !== paths.length) return false;
  for (const [i,f] of rows.entries()) {
    const a = audit.rows[i], prior = rows[i-1], inputs = a.inputs;
    if (!assets.has(f.asset_id) || f.finding_id !== a.finding_id ||
        (prior && (prior.score < f.score || (prior.score === f.score && prior.finding_id > f.finding_id))) ||
        a.rank !== (prior?.score === f.score ? audit.rows[i-1].rank : i+1) ||
        inputs.exposed !== f.factors.includes('對外曝露') ||
        (inputs.kev ?? false) !== f.factors.includes('模擬 KEV（已知遭利用）') ||
        ('kev' in inputs && typeof inputs.kev !== 'boolean')) return false;
    let score = 1;
    for (const field of ['likelihood','impact']) {
      const values = Object.values(a[field]), raw = f.sensitivity['raw_' + field];
      if (!values.every(Number.isFinite)) return false;
      const sum = values.reduce((x,y)=>x+y,0);
      const capped = Math.min(10,Math.max(0,sum));
      if (demo.round1(sum)!==raw || demo.round1(capped)!==f[field]) return false;
      score *= capped;
    }
    if (demo.round1(score)!==f.score) return false;
  }
  const recs = report.remediation.items.map(r=>({...r,asset_id:findings.get(r.finding_id).asset_id}));
  if (!isDeepStrictEqual(recs.map(r=>r.finding_id),rows.filter(f=>['P1','P2'].includes(f.priority)).map(f=>f.finding_id)) ||
      recs.some(r=>r.priority!==findings.get(r.finding_id).priority || !['根本修正','暫時緩解'].includes(r.plan.kind))) return false;
  const hypotheses = paths.map(h=>({id:h.id,nodes:h.node_ids,edges:[]}));
  if (paths.some(h=>h.status!=='hypothesis' || !unique(h.node_ids) || h.node_ids.some(id=>!assets.has(id)) ||
      h.entry_id!==h.node_ids[0] || h.target_id!==h.node_ids.at(-1))) return false;
  if ('path_assurance' in review && pathVersion===undefined) {
    const details = review.path_assurance;
    if (!isDeepStrictEqual(details,demo.pathAssurance(review,paths,rows,details.search))) return false;
  }
  const validation = report.validation_plan.items.map(v=>({id:v.id,hypothesis_id:v.hypothesis.split('：')[0]}));
  if (!unique(validation.map(v=>v.id)) ||
      !isDeepStrictEqual(validation.map(v=>v.hypothesis_id),paths.slice(0,3).map(h=>h.id))) return false;
  const counts = demo.reportCounts(ids.map(asset_id=>({asset_id})),rows,paths,recs);
  if (!isDeepStrictEqual(counts,s.verified_counts)) return false;
  if (report.meta.briefing_version===1) {
    const problems = new Set();
    const exposed = rows.filter((r,i)=>r.priority==='P1' && audit.rows[i].inputs.exposed).length;
    const external = q.files.find(f=>f.name==='exposures.json');
    const unlisted = external?.records ? String(external.anomalies.filter(x=>x.endsWith('（asset_id null）未納入清冊')).length) : '未知';
    checkMetrics(report,findings,counts.P1,counts.P2,exposed,paths,q.inventory_completeness_estimate,unlisted,problems);
    if (problems.size || report.metrics.items.some(m=>!m.status)) return false;
  }
  const topology = q.files.some(f=>f.name==='topology.json');
  // applyDecision 會替換追溯表，必須把重算結果留在獨立物件，保留待驗報告。
  const R = {findings:rows,recs,hypotheses,validation,missingSummary:q.missing_inputs,
    rows:{assets:ids},hidden:[],params:{inputs:{}},report:{data_quality:{...q},
      executive_summary:{verified_counts:counts,decision:{topology}}}};
  let plan = null;
  if (d.status === 'selected') {
    const a = legacy ? null : t.allocation.assessment;
    plan = demo.planRemediation(R,t.reviews.map((r,i)=>({id:r.finding_id,hours:r.hours,
      ...(a && {fit:a.fit[i],extra:a.extra_twd[i]}),
      state:r.state,after:r.after,checked:r.state==='reviewed'})),legacy ? {} :
      {rate:t.allocation.hourly_twd,budget:d.budget,...(a && {totalBudget:a.cap_twd})});
    if (a?.version===1 && plan?.assessment) plan.assessment.version=1;
    if (!plan || plan.error) return false;
  }
  demo.applyDecision(R,plan,d.status==='invalid');
  const expected = R.report.executive_summary.decision, trace = R.report.data_quality.traceability;
  // 早期第 2 版有配置但沒有逐案效益。
  if (trace.allocation && t.allocation && !('effects' in t.allocation)) delete trace.allocation.effects;
  if (legacy) {
    delete expected.version;
    delete trace.version;
    delete trace.allocation;
    // 舊試算沒保存工時，無法重建預算。只核對可驗證的部分。
    if (d.status==='selected') {
      for (const row of trace.reviews) delete row.hours;
      for (const key of [
        'remaining_funded','fewer_assets','budget','cost','spent']) expected[key]=d[key];
      expected.lines=demo.decisionLines(counts,expected,true);
    }
  }
  return isDeepStrictEqual(t,trace) && isDeepStrictEqual(d,expected);
}

export function outputVerdict(output, schema, table, bundle = null, inventoryCompleteness = 100) {
  let problems = outputProblems(output, schema);
  if (problems.length) return { kind: 'output_schema_invalid', problems };
  problems = outputConsistencyProblems(output);
  if (problems.length) return { kind: 'output_inconsistent', problems };
  if (table) {
    problems = scoreTableProblems(output, table);
    if (problems.length) return { kind: 'score_table_mismatch', problems };
  }
  if (invalidDisposition(output)) return {kind:'output_inconsistent',problems:['unsafe_disposition']};
  if (unsupportedClaims(output.remediation,schema))
    return {kind:'output_inconsistent',problems:['unverified_evidence']};
  if (bundle && demo.dateProblems(bundle).length)
    return {kind:'output_inconsistent',problems:['invalid_date']};
  if (bundle) problems = sourceProblems(output, table, bundle, inventoryCompleteness);
  if (!problems.length) {
    let valid = false;
    try { valid = consistentDecision(output); } catch { /* 不完整的關聯欄位一律拒收 */ }
    if (!valid) problems = ['決策摘要、計分或追溯資料不一致'];
  }
  return problems.length ? { kind: 'output_inconsistent', problems } : null;
}
