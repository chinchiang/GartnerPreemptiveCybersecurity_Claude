// 補充既有 PNG 比對，不把前次觀測到的雜湊當成已核准的畫面。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readProduced } from '../scripts/screenshot-diff.mjs';

const reference = JSON.parse(readFileSync(new URL('./fixtures/visual-reference.json', import.meta.url)));
const dir = process.argv[2];
const records = JSON.parse(readFileSync(join(dir, 'visual-results.json')));
const images = readProduced(dir);
const names = Object.keys(reference.files).sort();
assert.deepEqual([...images.keys()].sort(), names, '請核對增減的截圖與基準');
assert.deepEqual(records.files.map(r => r.name).sort(), names);
const results = records.files.map(({ name, current }) => {
  assert.match(name, /^[a-z0-9-]+\.png$/);
  const png = images.get(name);
  assert.equal(createHash('sha256').update(png).digest('hex'), current);
  const history = reference.files[name];
  assert.equal(history.length, 2);
  for (const hash of history) assert.match(hash, /^[a-f0-9]{64}$/);
  const status = !history.includes(current) ? '待複核' : history[0] === history[1] ? '兩次皆相同' : '符合其中一次';
  return { name, width: png.readUInt32BE(16), height: png.readUInt32BE(20), current, status };
});
for (let i = 0; i < results.length; i += 3)
  console.log('::notice::screenshots ' + JSON.stringify(results.slice(i, i + 3)));
console.log('對照版本', reference.commit, '待複核', results.filter(f => f.status === '待複核').length);
