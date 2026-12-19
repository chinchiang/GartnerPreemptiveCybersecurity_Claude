// node-policy.mjs — 核對 Node.js 最低安全版本、維護期限及官方安全更新
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const read = name => JSON.parse(readFileSync(new URL('../'+name, import.meta.url), 'utf8'));
const floors = read('package.json').engines.node.split(' || ').map(s => s.slice(1));
const end = {22:'2027-04-30', 24:'2028-04-30'};

function version(s) {
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(s)) throw Error('Node.js 版本格式不符');
  return s.split('.').map(Number);
}
function compare(a,b) {
  const x=version(a), y=version(b);
  return x[0]-y[0] || x[1]-y[1] || x[2]-y[2];
}

export function checkRuntime(current, day, expected) {
  const [major]=version(current);
  const floor=floors.find(s=>version(s)[0]===major);
  if (!floor || !end[major] || (expected && String(major)!==expected) || compare(current,floor)<0)
    throw Error('Node.js '+current+' 不符合指定版本或安全下限 '+floors.join(' / '));
  if (day>=end[major]) throw Error('Node.js '+major+' 已達停止支援日');
  return end[major];
}

// 使用官方發行索引的 security 標記，不將一般功能更新誤報為安全更新。
export function reviewReleases(index, schedule, day) {
  const alerts=[];
  for (const floor of floors) {
    const [major]=version(floor);
    const line='v'+major;
    const date=schedule[line]?.end;
    if (date!==end[major]) throw Error(line+' 官方支援期限異動或缺漏');
    const security=index.filter(r=>r.version.startsWith(line+'.') && r.security===true)
      .map(r=>r.version.slice(1)).sort(compare);
    if (!security.includes(floor)) throw Error(line+' 無法核實安全版本');
    if (compare(security.at(-1),floor)>0) alerts.push(line+' 請更新安全下限至 '+security.at(-1));
    if (Date.parse(date)-Date.parse(day)<=90*86400000) alerts.push(line+' 即將或已停止支援 '+date);
  }
  return alerts;
}

if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const day=new Date().toISOString().slice(0,10);
  const [, , major, index, schedule]=process.argv;
  const expiry=checkRuntime(process.versions.node,day,major);
  console.log('::notice::Node.js '+process.version+' 支援期限 '+expiry);
  if (index || schedule) {
    const load=path=>JSON.parse(readFileSync(path,'utf8'));
    const alerts=reviewReleases(load(index),load(schedule),day);
    if (alerts.length) throw Error(alerts.join('、'));
    console.log('已核對兩條 Node.js LTS 發行線的安全更新與期限');
  }
}
