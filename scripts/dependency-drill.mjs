// dependency-drill.mjs — 在記憶體重建指定版本的六平臺套件並比對回復前後的下載檔
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { buildOutputs, inputFilesFrom } from './build-outputs.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const lock = /^\.github\/model-acceptance\/[a-z]+-requirements\.txt$/;
const output = /^(downloads\/|skills\/[a-z]+\/requirements\.txt$)/;

export function compareOutputs(files, read) {
  const paths = [];
  for (const { path, content } of buildOutputs(files)) {
    if (!output.test(path)) continue;
    if (!Buffer.from(content).equals(read(path))) throw Error('回復演練內容不符 ' + path);
    paths.push(path);
  }
  if (paths.filter(p => p.endsWith('.zip')).length !== 9 ||
      paths.filter(p => p.endsWith('/requirements.txt')).length !== 6 ||
      !paths.includes('downloads/manifest.json') || !paths.includes('downloads/SHA256SUMS.txt'))
    throw Error('回復演練缺少必要產物');
  return paths.length;
}

export function drill(commit, readPrevious, readCurrent) {
  if (!/^[0-9a-f]{40}$/.test(commit)) throw Error('請指定可信任的完整提交碼');
  const files = inputFilesFrom(root);
  const previous = files.map(f => lock.test(f.path)
    ? { path:f.path, content:readPrevious(f.path).toString('utf8') } : f);
  const changed = previous.filter((f, i) => f.content !== files[i].content).map(f => f.path);
  if (!changed.length) throw Error('兩版鎖定檔相同，未演練版本切換');
  const restored = compareOutputs(previous, readPrevious);
  const current = compareOutputs(files, readCurrent);
  return { commit, changed, restored, current };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const commit = process.argv[2];
  const previous = path => execFileSync('git', ['cat-file', 'blob', commit + ':' + path],
    { cwd:root, maxBuffer:32 * 1024 * 1024 });
  console.log(JSON.stringify(drill(commit, previous, path => readFileSync(join(root, path)))));
}
