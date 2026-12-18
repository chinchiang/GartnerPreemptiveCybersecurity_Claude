// release-history.mjs — 由 GitHub 部署紀錄取得可信摘要，供跨版本留存及正式站定期回讀
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expectedFiles, softwareBill } from './verify-publish.mjs';
import { verifyLive } from './verify-live.mjs';

import { validateRecord } from './release-proof.mjs';
import { recover } from './recovery-drill.mjs';

function github(path) {
  return JSON.parse(execFileSync('gh', ['api', path], { encoding:'utf8', timeout:30000 }));
}

export function releaseRecord(repo, commit, api = github) {
  if (!/^[\w-]+\/[\w.-]+$/.test(repo) || !/^[a-f0-9]{40}$/.test(commit)) throw Error('儲存庫或提交碼不符');
  const get = path => api('repos/' + repo + '/' + path);
  // 只接受該版最新一次部署。不能在失敗時回退到更早的成功紀錄。
  const [run] = get('actions/workflows/pages.yml/runs?branch=main&head_sha=' + commit + '&per_page=1').workflow_runs;
  if (!run || run.path !== '.github/workflows/pages.yml' || run.head_branch !== 'main' ||
      run.head_repository?.full_name !== repo || run.head_sha !== commit ||
      !['push', 'workflow_dispatch'].includes(run.event) || run.conclusion !== 'success')
    throw Error('缺少同一提交成功的 main 部署');
  const jobs = get('actions/runs/' + run.id + '/jobs?filter=latest&per_page=100').jobs;
  for (const name of ['build', 'attest', 'deploy', 'verify-live']) {
    const matches = jobs.filter(j => j.name === name);
    if (matches.length !== 1 || matches[0].conclusion !== 'success' || matches[0].head_sha !== commit)
      throw Error('部署工作缺失或失敗 ' + name);
  }
  const job = jobs.find(j => j.name === 'verify-live');
  const notices = get('check-runs/' + job.id + '/annotations?per_page=100')
    .filter(n => n.annotation_level === 'notice').map(n => n.message);
  const records = notices.filter(n => n.startsWith('verify-live '));
  if (records.length !== 1 || !notices.includes('Verified release evidence release-evidence-' +
      run.id + '-' + run.run_attempt + ' (3 files)')) throw Error('發布證據缺漏或重複');
  const record = validateRecord(JSON.parse(records[0].slice(12)), repo, commit);
  if (record.run !== String(run.id) || record.verificationAttempt !== String(run.run_attempt))
    throw Error('部署執行身分不符');
  return record;
}

export async function monitor(env, record, files, verify = verifyLive) {
  const { GITHUB_SHA: commit, GITHUB_REPOSITORY: repo } = env;
  validateRecord(record, repo, commit);
  const [owner, name] = repo.split('/');
  const count = await verify({ ...env, GITHUB_RUN_ID:record.run, BUILD_ATTEMPT:record.buildAttempt,
    BUILD_FINGERPRINT:record.fingerprint, PROOF_DIGEST:record.digest, SBOM_DIGEST:record.sbomDigest,
    PAGE_URL:'https://' + owner.toLowerCase() + '.github.io/' + name + '/' }, files);
  if (count !== record.files || [...files.keys()].filter(p => p.endsWith('.zip')).length !== record.archives)
    throw Error('回讀數量不符');
  return { commit, deployment:record.run, checked:count, archives:record.archives };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [, , mode, repo, sha] = process.argv;
  if (mode === 'record') console.log(JSON.stringify(releaseRecord(repo, sha), null, 2));
  else if (mode === 'monitor') {
    const { GITHUB_REPOSITORY: repository, GITHUB_SHA: commit, GITHUB_REF: ref } = process.env;
    if (ref !== 'refs/heads/main') throw Error('限 main 執行');
    const record = releaseRecord(repository, commit);
    const iso = execFileSync('git', ['log', '-1', '--format=%cI', commit], { encoding:'utf8' }).trim();
    const files = expectedFiles(iso, '/' + repository.split('/')[1] + '/', true);
    files.set('downloads/sbom.cdx.json', softwareBill(commit));
    const result = await monitor(process.env, record, files);
    const evidence = join(process.env.RUNNER_TEMP, 'release-evidence');
    writeFileSync(join(evidence, 'verification.json'), JSON.stringify(record) + '\n', { flag:'wx' });
    const drill = recover(record, join(process.env.RUNNER_TEMP, 'recovered-site'), evidence);
    console.log('::notice::簽證復原演練 ' + JSON.stringify(drill));
    console.log('::notice::正式站定期核對成功 ' + JSON.stringify(result));
  } else throw Error('請選擇 record 或 monitor');
}
