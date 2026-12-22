// 無法下載 ZIP 時，交叉核對同一提交的推送與 PR 工作註記，不取代 PNG 原圖驗證。
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const baseline = JSON.parse(readFileSync(new URL('./fixtures/visual-reference.json', import.meta.url)));

export function reviewAnnotations(commit, runs, api, reference = baseline) {
  assert.match(commit, /^[0-9a-f]{40}$/);
  assert.equal(runs.length, 2);
  assert.notEqual(runs[0], runs[1]);
  const results = runs.map(id => {
    assert.match(id, /^[1-9]\d*$/);
    const path = 'actions/runs/' + id;
    const run = api(path);
    assert.equal(String(run.id), id);
    assert.equal(run.head_sha, commit);
    assert.equal(run.path, '.github/workflows/ci.yml');
    assert.equal(run.conclusion, 'success');
    const jobs = api(path + '/jobs?per_page=100').jobs.filter(j => j.name === 'browser');
    assert.equal(jobs.length, 1);
    const job = jobs[0];
    assert.equal(job.head_sha, commit);
    assert.equal(job.conclusion, 'success');
    assert.ok(job.steps.some(s => s.name === 'Require approved screenshot hashes' && s.conclusion === 'success'));
    const notes = api('check-runs/' + job.id + '/annotations?per_page=100');
    const images = notes.filter(n => n.annotation_level === 'notice' && n.message.startsWith('screenshots '))
      .flatMap(n => JSON.parse(n.message.slice(12)));
    const names = Object.keys(reference.files).sort();
    assert.equal(names.length, 13);
    assert.deepEqual(images.map(i => i.name).sort(), names);
    const variant = reference.pairedVariant;
    const paired = !!variant && images.some(i => i.reference === variant.commit);
    for (const image of images) {
      const source = paired && Object.hasOwn(variant.files, image.name) ? variant : reference;
      assert.equal(image.reference, source.commit);
      assert.equal(image.status, '兩次皆相同');
      assert.deepEqual(source.files[image.name], [image.current, image.current]);
      assert.ok([image.width, image.height].every(v => Number.isSafeInteger(v) && v > 0));
    }
    return { id, event:run.event, paired, sizes:images.map(i => [i.name, i.width, i.height]).sort() };
  });
  assert.deepEqual(results.map(r => r.event).sort(), ['pull_request', 'push']);
  assert.deepEqual(results[0].sizes, results[1].sizes);
  return results.map(({id, event, paired}) => ({id, event, paired, checked:13}));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const api = path => JSON.parse(execFileSync('gh', ['api', 'repos/{owner}/{repo}/' + path], {encoding:'utf8'}));
  console.log(reviewAnnotations(process.argv[2], process.argv.slice(3), api));
}
