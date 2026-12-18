// 授權合成資料。預先標記的可達性與觀測資料分開，保留證據不足造成的誤判及漏判。
import assert from 'node:assert/strict';
import demo from '../assets/demo.js';
import { prepare, scenarios } from '../scripts/scenarios.mjs';

const link = (from, to, via = '合成關係', trust = 'network') => ({ from, to, via, trust });
const entry = link('internet', 'A01', '合成入口', 'exposed');
const route = link('A01', 'A06');
const parallel = link('A01', 'A06', '第二筆紀錄');
const alternative = [link('A01', 'A04'), link('A04', 'A06')];
// true/false 是此案例假定的實際可達性。null 表示沒有足夠資料建立真值。
// 最後一欄為目前規則預期是否會列出假設，變動時須人工複核。
const cases = [
  ['直接關係有效', [route], true, true],
  ['重複觀測', [route, route], true, true],
  ['衝突但有獨立替代路線', [route, parallel, ...alternative], true, true],
  ['反向關係', [link('A06', 'A01')], false, false],
  ['缺少最後一段', [alternative[0]], false, false],
  ['資料關係不能作為中繼', [link('A01', 'A04', '備份', 'data'), alternative[1]], false, false],
  ['可辨識平行連線', [{...route, connection_id:'P1'}, {...parallel, connection_id:'P2'}], true, true],
  ['清冊標明失效日', [{...route, valid_until:'2026-09-07'}], false, false],
  ['未提供連線代碼的合法平行連線', [route, parallel], true, false],
  ['關係已失效但清冊未更新', [route], false, true],
  ['無法解釋的平行描述', [route, parallel], null, false],
  ['僅有身分信任描述', [link('A01', 'A06', '未核實', 'identity')], null, true]
];

const totals = { tp: 0, tn: 0, fp: 0, fn: 0, unknown: 0 };
for (const [label, edges, truth, expected] of cases) {
  const { data, inputs } = prepare(scenarios[0]);
  data.topology = { crown_jewels: ['A06'], edges: [entry, ...edges] };
  const result = demo.analyze(data, { inputs });
  assert.ok(!result.refused);
  const predicted = result.hypotheses.length > 0;
  assert.equal(predicted, expected, label);
  assert.ok(result.hypotheses.every(path => path.status === 'hypothesis'));
  if (edges.includes(parallel)) assert.ok(result.missingSummary.some(m => m.includes('拓樸描述有衝突')));
  if (edges[0].trust === 'identity') assert.match(result.hypotheses[0].conditions.at(-1), /缺相符身分關聯/);
  const outcome = truth === null ? 'unknown' : truth ? (predicted ? 'tp' : 'fn') : (predicted ? 'fp' : 'tn');
  totals[outcome]++;
  console.log(JSON.stringify({ label, truth, predicted, outcome }));
}
assert.deepEqual(totals, { tp:4, tn:4, fp:1, fn:1, unknown:2 });
console.log(JSON.stringify(totals));
