import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

export function checkScreenshots(images, records, baseline, report = () => {}) {
  const names = Object.keys(baseline.files).sort();
  assert.deepEqual([...images.keys()].sort(), names, '請核對增減的截圖與基準');
  assert.deepEqual(records.files.map(r => r.name).sort(), names);
  const results = records.files.map(({ name, current }) => {
    assert.match(name, /^[a-z0-9-]+\.png$/);
    const png = images.get(name);
    assert.equal(createHash('sha256').update(png).digest('hex'), current);
    const history = baseline.files[name];
    assert.equal(history.length, 2);
    for (const hash of history) assert.match(hash, /^[a-f0-9]{64}$/);
    const status = !history.includes(current) ? '待複核' : history[0] === history[1] ? '兩次皆相同' : '符合其中一次';
    return { name, width: png.readUInt32BE(16), height: png.readUInt32BE(20), current, status };
  });
  report(results);
  assert.equal(names.length, 13);
  assert.deepEqual(results.filter(f => f.status !== '兩次皆相同').map(f => f.name), [],
    '截圖與正式基準不同，請交叉比對兩次 CI，複核後另行更新基準');
}
