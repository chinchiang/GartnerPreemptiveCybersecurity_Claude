// verify-publish.test.mjs — 發布目錄、下載摘要、ZIP 內容與機敏資訊的拒絕案例
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync, rmSync, symlinkSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assemble, verifyPublish, inspectArchive, scanText } from './verify-publish.mjs';
import { buildZip } from './zip-util.mjs';

const token = 'sk-' + 'A'.repeat(30);
test('拒絕未核准或含有機敏內容的 ZIP 項目及額外資料', () => {
  const file = (name, content = 'safe') => ({ name, data: Buffer.from(content) });
  const entry = file('skills/chatgpt/README.md');
  const zip = buildZip([entry]);
  inspectArchive(zip);
  scanText(Buffer.from('security-and-risk-management-solutions'), 'example');
  for (const name of ['backend/worker.js', '../notes.md', 'skills/chatgpt/.env', 'skills/shared/new.py', 'examples/report.db'])
    assert.throws(() => inspectArchive(buildZip([file(name)])), /ZIP/);
  assert.throws(() => inspectArchive(buildZip([entry, entry])), /ZIP/);
  assert.throws(() => inspectArchive(Buffer.concat([zip, Buffer.from('extra')])), /ZIP/);
  assert.throws(() => inspectArchive(buildZip([file(entry.name, token)])), /機敏/);
  assert.throws(() => scanText(Buffer.from('api_key=' + 'a'.repeat(32)), 'test'), /機敏/);
});

test('發布檔掃描與 Python 共用金鑰案例的值', () => {
  const { values } = JSON.parse(readFileSync(new URL('../tests/fixtures/secret-cases.json', import.meta.url), 'utf8'));
  for (const value of values.blocked) assert.throws(() => scanText(Buffer.from(value), 'test'), /機敏/, value);
  for (const value of values.allowed) scanText(Buffer.from(value), 'test');
});

test('發布清單逐一核對九包大小與 SHA-256，子目錄路徑正確，異動即中止', t => {
  const temp = mkdtempSync(join(tmpdir(), 'publish-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const dir = join(temp, 'site');
  const expected = assemble(dir, '2026-10-10T01:00:00+08:00', '/project/');
  const read = p => readFileSync(join(dir, p));
  assert.match(read('404.html').toString(), /src="\/project\/assets\/redirect.js"/);
  assert.match(read('404.html').toString(), /src="\/project\/assets\/i18n.js"/);   // 404 頁的每支腳本都要換成子目錄路徑（#420）
  assert.doesNotMatch(read('404.html').toString(), /src="assets\//);
  const list = JSON.parse(read('downloads/manifest.json'));
  assert.equal(list.packages.length, 9);
  const sums = read('downloads/SHA256SUMS.txt').toString().trimEnd().split('\n');
  assert.equal(sums.length, 9);
  for (const p of list.packages) {
    const zip = read('downloads/' + p.name);
    if (p.name.startsWith('skills-')) {
      assert.ok(zip.includes(Buffer.from('docs/guides/data-protection.md')), p.name);
      assert.ok(zip.includes(Buffer.from('CSV 欄位與正式評分')), p.name);
    }
    assert.equal(p.bytes, zip.length);
    assert.equal(p.sha256, createHash('sha256').update(zip).digest('hex'));
    assert.ok(sums.includes(p.sha256 + '  ' + p.name));
  }
  // 就算發布來源也帶著同一份錯誤清單，仍須依成品重算摘要。
  const manifest = 'downloads/manifest.json';
  const original = expected.get(manifest);
  list.packages[0].sha256 = '0'.repeat(64);
  list.version = createHash('sha256').update(JSON.stringify(list.packages)).digest('hex');
  expected.set(manifest, Buffer.from(JSON.stringify(list)));
  writeFileSync(join(dir, manifest), expected.get(manifest));
  assert.throws(() => verifyPublish(dir, expected), /摘要錯誤/);
  expected.set(manifest, original);
  writeFileSync(join(dir, manifest), original);
  for (const name of ['.env', 'assets/report.json', 'data/usage.sqlite', 'downloads/old.zip', 'backup.bak']) {
    writeFileSync(join(dir, name), 'private');
    assert.throws(() => verifyPublish(dir, expected), /不允許/);
    unlinkSync(join(dir, name));
  }
  for (const name of ['downloads/manifest.json', 'downloads/SHA256SUMS.txt', 'downloads/skills-glm.zip', 'data/case.js']) {
    const path = join(dir, name);
    writeFileSync(path, name.endsWith('.js') ? token : 'changed');
    assert.throws(() => verifyPublish(dir, expected), name.endsWith('.js') ? /機敏/ : /不符|ZIP/);
    writeFileSync(path, expected.get(name));
  }
  const alias = join(dir, 'alias');
  symlinkSync(join(dir, 'assets'), alias, process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => verifyPublish(dir, expected), /不允許/);
  unlinkSync(alias);
  unlinkSync(join(dir, 'index.html'));
  assert.throws(() => verifyPublish(dir, expected), /ENOENT/);
});
