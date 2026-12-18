// 兩次 CI 均符合已複核的 SHA-256 才放行，保留差異供人工查核。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkScreenshots } from './visual-gate.mjs';
import { readProduced } from '../scripts/screenshot-diff.mjs';

const reference = JSON.parse(readFileSync(new URL('./fixtures/visual-reference.json', import.meta.url)));
const dir = process.argv[2];
const records = JSON.parse(readFileSync(join(dir, 'visual-results.json')));
const images = readProduced(dir);
checkScreenshots(images, records, reference, results => {
  for (let i = 0; i < results.length; i += 3)
    console.log('::notice::screenshots ' + JSON.stringify(results.slice(i, i + 3)));
  console.log('對照版本', reference.commit, '待複核', results.filter(f => f.status !== '兩次皆相同').length);
});
