// acceptance-artifacts.mjs — 真實模型驗收只收集通過機敏資訊檢查的指定檔案
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanText } from './verify-publish.mjs';

export function stageReports(root, target, platform) {
  if (!['chatgpt', 'claude', 'deepseek', 'gemini', 'glm', 'grok'].includes(platform) ||
      !lstatSync(root).isDirectory()) throw Error('驗收來源不合格');
  const files = [];
  for (const variant of ['baseline', 'no-intel', 'injection']) {
    const dir = join(root, variant);
    if (!lstatSync(dir).isDirectory()) throw Error('驗收資料夾不合格');
    for (const suffix of ['report.md', 'output.json']) {
      const name = platform + '-' + suffix;
      const path = join(dir, name);
      const stat = lstatSync(path);
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > 8 * 1024 * 1024) throw Error('驗收檔案不合格');
      const data = readFileSync(path);
      scanText(data, name);
      files.push({ variant, name, data });
    }
  }
  mkdirSync(target);
  for (const { variant, name, data } of files) {
    mkdirSync(join(target, variant), { recursive: true });
    writeFileSync(join(target, variant, name), data, { flag: 'wx' });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) stageReports('output', 'review', process.env.PLATFORM);
