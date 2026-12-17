// model-quality.mjs — 機器驗收必須先通過。人工分數只適用於同一批六份報告。
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { acceptanceResults, loadAcceptanceContext, VARIANTS } from './acceptance.mjs';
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

export function reviewTemplate(dir, platform, model, commit) {
  approvedModel(platform, model, models[platform]);
  if (!/^[a-f0-9]{40}$/.test(commit)) throw Error('提交格式錯誤');
  const context = loadAcceptanceContext(fileURLToPath(new URL('../', import.meta.url)));
  const files = {};
  for (const variant of VARIANTS) {
    for (const suffix of ['report.md', 'output.json']) {
      const name = variant + '/' + platform + '-' + suffix;
      const bytes = readFileSync(join(dir, name));
      scanText(bytes, name);
      if (!bytes.toString().trim()) throw Error('缺少報告');
      if (suffix === 'output.json') {
        const results = acceptanceResults(JSON.parse(bytes), { variant, ...context });
        if (!results.length || !results.every(r => r.pass)) throw Error('機器驗收失敗 ' + variant);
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

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { PLATFORM, MODEL, APPROVED_MODELS, GITHUB_SHA, GITHUB_ENV } = process.env;
  const [, , mode, dir, platform, commit] = process.argv;
  if (mode === 'check') {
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
  } else throw Error('請指定 check、prepare 或 grade');
}
