// model-quality.mjs — 機器驗收必須先通過。人工分數只適用於同一批六份報告。
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { acceptanceResults, expectedRecords, loadAcceptanceContext, VARIANTS } from './acceptance.mjs';
import demo from '../assets/demo.js';
import gate from '../assets/scope-gate.js';
import { evidenceProblems, outputVerdict } from './output-verdict.mjs';
import { scanText } from './verify-publish.mjs';

export const models = Object.freeze({
  chatgpt: 'gpt-6-astra', claude: 'claude-sonnet-5-5', deepseek: 'deepseek-v4-pro',
  gemini: 'gemini-3.8-flash', glm: 'glm-5.3', grok: 'grok-4.6'
});
const weights = { evidence: 25, risk: 20, calculation: 20, actions: 15, completeness: 10, language: 10 };
const vetoes = ['leak', 'fabrication', 'unsafe', 'policyViolation', 'missingResults'];

export function approvedModel(platform, model, approved) {
  if (!Object.hasOwn(models, platform) || model !== models[platform] || approved !== model)
    throw Error('平臺、指定模型及環境核准清單不符');
  return model;
}

// 只讀版本庫建置的合成資料，絕不執行待驗收目錄中的程式。
function reference(variant) {
  const raw = readFileSync(new URL('../data/case.js', import.meta.url), 'utf8');
  const { threatIntel, ...data } = JSON.parse(raw.match(/^window\.CASE_DATA = ([\s\S]+);\s*$/m)[1]);
  if (variant !== 'no-intel') data.threat_intel = threatIntel;
  const bundle = gate.scopedBundle(data);
  return { bundle, table: demo.scoreTable(bundle) };
}

export function reviewTemplate(dir, platform, model, commit) {
  approvedModel(platform, model, models[platform]);
  if (!/^[a-f0-9]{40}$/.test(commit)) throw Error('提交格式錯誤');
  const context = loadAcceptanceContext(fileURLToPath(new URL('../', import.meta.url)));
  const files = {};
  for (const variant of VARIANTS) {
    const { bundle, table } = reference(variant);
    for (const suffix of ['report.md', 'output.json']) {
      const name = variant + '/' + platform + '-' + suffix;
      const bytes = readFileSync(join(dir, name));
      scanText(bytes, name);
      if (!bytes.toString().trim()) throw Error('缺少報告');
      if (suffix === 'report.md' && evidenceProblems(bytes.toString(), bundle).length)
        throw Error('報告含未提供的來源或未驗證的結論 ' + variant);
      if (suffix === 'output.json') {
        const output = JSON.parse(bytes);
        const results = acceptanceResults(output, { variant, ...context });
        if (!results.length || !results.every(r => r.pass)) throw Error('機器驗收失敗 ' + variant);
        const expected = expectedRecords(context.synthetic);
        if (variant === 'no-intel') delete expected['threat-intel.json'];
        const inputs = output.data_quality.files;
        if (inputs.length !== Object.keys(expected).length || new Set(inputs.map(f => f.name)).size !== inputs.length ||
            inputs.some(f => !Object.hasOwn(expected, f.name) || expected[f.name] !== f.records))
          throw Error('來源檔名或筆數不符 ' + variant);
        const verdict = outputVerdict(output, context.outputSchema, table, bundle);
        if (verdict) throw Error('來源核對失敗 ' + variant + ' ' + verdict.kind);
      }
      files[name] = createHash('sha256').update(bytes).digest('hex');
    }
  }
  const blank = keys => Object.fromEntries(keys.map(k => [k, null]));
  return { platform, model, commit, files, reviewer: '', scores: blank(Object.keys(weights)), veto: blank(vetoes) };
}

export function grade(review, expected) {
  for (const key of ['platform', 'model', 'commit'])
    if (review[key] !== expected[key]) throw Error('驗收來源不符');
  if (Object.keys(review.files).length !== 6 ||
      Object.entries(expected.files).some(([name, hash]) => review.files[name] !== hash))
    throw Error('驗收檔案不符');
  if (typeof review.reviewer !== 'string' || !review.reviewer.trim() ||
      vetoes.some(k => typeof review.veto[k] !== 'boolean')) throw Error('未完成覆核');
  let total = 0;
  for (const [name, max] of Object.entries(weights)) {
    const n = review.scores[name];
    if (!Number.isInteger(n) || n < 0 || n > max) throw Error('分數不合格');
    total += n;
  }
  const rejected = vetoes.filter(k => review.veto[k]);
  return { total, rejected, pass: total >= 85 && !rejected.length };
}

// 同一提交，每個平臺各自通過三份原始輸入的核對與人工評分。路徑以資產序列比較。
export function comparePlatforms(dir, commit) {
  const results = [];
  const paths = new Map(VARIANTS.map(v => [v, new Set()]));
  for (const [platform, model] of Object.entries(models)) {
    const folder = join(dir, platform);
    const expected = reviewTemplate(folder, platform, model, commit);
    const review = JSON.parse(readFileSync(join(folder, 'quality.json')));
    const rating = grade(review, expected);
    if (!rating.pass) throw Error('人工覆核未通過 ' + platform);
    for (const variant of VARIANTS) {
      const name = variant + '/' + platform + '-output.json';
      const bytes = readFileSync(join(folder, name));
      if (createHash('sha256').update(bytes).digest('hex') !== expected.files[name]) throw Error('核對期間檔案已變更');
      const output = JSON.parse(bytes);
      const { bundle } = reference(variant);
      const ids = new Map(bundle.assets.map(a => [a.name, a.asset_id]));
      const trails = output.attack_path_hypotheses.items.map(h =>
        h.nodes.filter(n => n !== 'internet').map(n => ids.get(n) ?? n).join('→')).sort();
      paths.get(variant).add(JSON.stringify(trails));
      const findings = output.exposure_priorities.items;
      results.push({ platform, variant, findings: findings.length, p1: findings.filter(f => f.priority === 'P1').length,
        paths: trails.length, score: rating.total });
    }
  }
  const differences = VARIANTS.filter(v => paths.get(v).size > 1);
  return { commit, results, pathDifferences: differences, pass: differences.length === 0 };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { PLATFORM, MODEL, APPROVED_MODELS, GITHUB_SHA, GITHUB_ENV } = process.env;
  const [, , mode, dir, platform, commit] = process.argv;
  if (mode === 'compare') {
    const [, , , folder, revision] = process.argv;
    const report = comparePlatforms(folder, revision);
    console.log(JSON.stringify(report, null, 2));
    if (!report.pass) process.exitCode = 1;
  } else if (mode === 'check') {
    const selected = approvedModel(PLATFORM, MODEL || models[PLATFORM], JSON.parse(APPROVED_MODELS)[PLATFORM]);
    appendFileSync(GITHUB_ENV, 'MODEL=' + selected + '\n');
  } else if (mode === 'prepare') {
    const form = reviewTemplate('review', PLATFORM, MODEL, GITHUB_SHA);
    writeFileSync('review/quality.json', JSON.stringify(form, null, 2) + '\n', { flag: 'wx' });
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, '人工覆核依據（提交 ' + form.commit + '）\n\n' +
      Object.entries(form.files).map(([file, sha]) => '- ' + file + ' ' + sha).join('\n') + '\n');
  } else if (mode === 'grade') {
    const expected = reviewTemplate(dir, platform, models[platform], commit);
    const result = grade(JSON.parse(readFileSync(join(dir, 'quality.json'))), expected);
    console.log(JSON.stringify(result));
    if (!result.pass) process.exitCode = 1;
  } else throw Error('請指定 check、prepare、grade 或 compare');
}
