// 授權合成資料。預先標記的可達性與觀測資料分開，保留證據不足造成的誤判及漏判。
import { execFileSync } from 'node:child_process';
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

// 另列有觀測紀錄的對照組。真值來自合成情境，不從評分或輸出倒推。
const period = { valid_from:'2026-01-01', valid_until:'2026-12-31', last_observed:'2026-09-08' };
const observed = (e, fields = {}) => ({ ...e, ...period, ...fields });
const start = observed(entry);
const a = observed(route), b = observed(parallel);
const [via, end] = alternative.map(e => observed(e));
const stale = { last_observed:'2026-06-09' };
const expired = { valid_until:'2026-09-07', last_observed:'2026-09-06' };
const one = { ...a, connection_id:'a' }, two = { ...b, connection_id:'b' };
const negative = observed(link('A06', 'A01'));
// 合成清冊，明列拓樸真值。null 只檢查是否保留判斷，絕不當真陰性。
const additional = [
  ['當日', [start, a], true], ['第九十天', [start, {...a,last_observed:'2026-06-10'}], true],
  ['當日生效', [start, {...a,valid_from:'2026-09-08'}], true],
  ['當日到期', [start, {...a,valid_until:'2026-09-08'}], true],
  ['多段', [start, via, end], true], ['逆序清冊', [end, via, start], true],
  ['雙向紀錄', [start, negative, a], true], ['獨立平行', [start, one, two], true],
  ['重複代碼同說明', [start, one, one], true], ['舊觀測另有新證據', [start, {...b,...stale}, a], true],
  ['替代中繼', [start, {...a,...expired}, via, end], true],
  ['未生效中繼另有直達', [start, {...via,valid_from:'2026-10-01'}, end, a], true],
  ['同一入口重複', [start, start, a], true], ['多路匯合', [start, via, end, a], true],
  ['自環仍有路線', [start, observed(link('A01','A01')), a], true],
  ['反向', [start, negative], false], ['無入口', [a], false],
  ['無出口', [start], false], ['過期入口', [{...start,...expired}, a], false],
  ['過期中繼', [start, {...via,...expired}, end], false],
  ['過期終段', [start, via, {...end,...expired}], false],
  ['兩條均終止', [start, {...one,...expired}, {...two,...expired}], false],
  ['入口未開通', [{...entry, valid_from:'2026-10-01'}, a], false],
  ['中繼方向不合', [start, observed(link('A04','A01')), end], false],
  ['封閉迴圈', [start, via, observed(link('A04','A01'))], false],
  ['自環', [start, observed(link('A01','A01'))], false],
  ['兩段脫節', [start, via, observed(link('A03','A06'))], false],
  ['兩段均反向', [start, negative, observed(link('A04','A01'))], false],
  ['終點不同', [start, via, observed(link('A04','A03'))], false],
  ['清冊為空', [], false],
  ['過期觀測但現場仍通', [start, {...a,...stale}], true],
  ['過期觀測且現場已停用', [start, {...a,...stale}], false],
  ['身分與網路皆有效但僅記載身分', [start, {...a,trust:'identity'}], true],
  ['身分有效但未開通網路', [start, {...a,trust:'identity'}], false],
  ['合法平行缺代碼', [start, a, b], true],
  ['平行紀錄均已廢止但未標記', [start, a, b], false],
  ['同碼說明不一致但現場仍通', [start, one, {...two,connection_id:'a'}], true],
  ['同碼說明不一致且實際已停用', [start, one, {...two,connection_id:'a'}], false],
  ['期間缺漏但現場仍通', [start, route], true],
  ['期間缺漏且現場已停用', [start, route], false],
  ['舊入口', [{...start,...stale}, a], null], ['舊出口', [start, {...a,...stale}], null],
  ['未來觀測', [start, {...a,last_observed:'2026-09-09'}], null],
  ['不合法日期', [start, {...a,last_observed:'2026-02-29'}], null],
  ['過早觀測', [start, {...a,valid_from:'2026-09-08',last_observed:'2026-09-07'}], null],
  ['無平行代碼', [start, a, b], null], ['缺一個代碼', [start, one, b], null],
  ['同碼矛盾', [start, one, {...two, connection_id:'a'}], null],
  ['信任矛盾', [start, one, {...two, trust:'identity'}], null],
  ['身分', [start, {...a,trust:'identity'}], null],
  ['資料', [start, {...a,trust:'data'}], null],
  ['觀測缺漏', [start, route], null]
];
const review = { tp:0, tn:0, fp:0, fn:0, abstain:0, unknown:0 };
const outcomes = [];
for (const [label, edges, truth] of additional) {
  const { data } = prepare(scenarios[0]);
  data.topology = { crown_jewels:['A06'], edges };
  const result = demo.analyze(data);
  const { evidence } = demo.toSchema(result, data).data_quality.decision_review;
  const predicted = { candidate:true, unknown:null, not_found:false }[evidence.network_basis];
  outcomes.push(evidence.network_basis);
  if (truth === null) {
    review.unknown++;
    assert.equal(predicted, null, label);
  } else if (predicted === null) review.abstain++;
  else review[truth ? (predicted ? 'tp' : 'fn') : (predicted ? 'fp' : 'tn')]++;
  if (evidence.rejected_observations && truth === null) assert.equal(result.hypotheses.length, 0, label);
}
assert.deepEqual(review, { tp:15, tn:14, fp:0, fn:0, abstain:11, unknown:12 });
console.log(JSON.stringify({ additional:additional.length, review }));

// 57ff0ef 逐案對照，順序同 additional，標記不參與推論。
assert.deepEqual(outcomes, [
  "candidate",
  "candidate",
  "candidate",
  "candidate",
  "candidate",
  "candidate",
  "candidate",
  "candidate",
  "candidate",
  "candidate",
  "candidate",
  "candidate",
  "candidate",
  "candidate",
  "candidate",
  "not_found",
  "not_found",
  "not_found",
  "not_found",
  "not_found",
  "not_found",
  "not_found",
  "not_found",
  "not_found",
  "not_found",
  "not_found",
  "not_found",
  "not_found",
  "not_found",
  "unknown",
  "unknown",
  "unknown",
  "unknown",
  "unknown",
  "unknown",
  "unknown",
  "unknown",
  "unknown",
  "unknown",
  "unknown",
  "unknown",
  "unknown",
  "unknown",
  "unknown",
  "unknown",
  "unknown",
  "unknown",
  "unknown",
  "unknown",
  "unknown",
  "unknown",
  "unknown"
]);

// 只送入合成清冊，案例名稱、真值與預期均不送進引擎。
const pairs = [
  [[start, {...a,last_observed:'2026-06-10'}], ['A01'], '日期齊備'],
  [[start, {...a,...stale}], [], '觀測無效、逾九十天或超出時序'],
  [[start, {...a,last_observed:'2026-09-09'}], [], '觀測無效、逾九十天或超出時序'],
  [[start, {...a,valid_until:'2026-09-08'}], ['A01'], '日期齊備'],
  [[start, {...a,...expired}], [], '期間無效或不適用'],
  [[start, {...route,last_observed:period.last_observed}], [], '待補日期'],
  [[start, {...route,valid_from:period.valid_from,valid_until:period.valid_until}], [], '待補日期'],
  [[start, one, two], ['A01'], '日期齊備'],
  [[start, one, {...two,connection_id:'a'}], [], '信任類型或同代碼描述矛盾'],
  [[start, a, b], [], '平行連線識別不足'],
  [[start, {...a,trust:'identity'}], [], '日期齊備']
];
const other = [{...start,to:'A02'}, {...a,from:'A02'}];
const weak = {...a,trust:'identity'};
for (const [edges, entries] of [
  [[start,weak,via,end,...other], ['A01','A02']],
  [[start,weak,via,...other], ['A02']],
  [[start,weak,end,...other], ['A02']],
  [[start,weak,via,end], ['A01']]
]) pairs.push([edges, entries, '日期齊備']);

// 逐段預期獨立於引擎。null 代表這段紀錄不應納入，並非確認阻斷。
const extra = [];
for (const [records, code] of [
  [[a], 'record'], [[{...a,last_observed:undefined}], 'dates'],
  [[{...a,valid_until:undefined}], 'dates'], [[{...a,trust:'identity'}], 'access'],
  [[{...route,trust:'identity'}], 'both'], [[{...a,...expired}], null],
  [[{...a,...stale}], null], [[a,b], null], [[one,two], 'record']
]) for (const long of [true,false]) for (const dated of [true,false]) for (const independent of [true,false]) {
  const edges = [dated ? start : entry, ...records.map(e=>({...e,via:e.via+'複核',to:long?'A04':'A06'})),
    ...(long?[end]:[]), ...(independent?other:[])];
  const expected = code ? [[dated?'record':'dates',code,...(long?['record']:[])]] : [];
  if (independent) expected.push(['record','record']);
  extra.push([JSON.parse(JSON.stringify(edges)),null,null,expected]);
}
assert.equal(new Set(extra.map(([edges])=>JSON.stringify(edges))).size,72);
// 人工列出每組預期，僅比較證據條件，不以現場可達性為標籤。
const old = {...a,last_observed:'2026-09-01'};
const recentStart = {...start,valid_from:'2026-09-02'};
const partialLink = {...parallel,connection_id:'b'};
const timeline = [
  [[start,a], 'same_day', 0, [], 1],
  [[start,old], 'distributed', 7, [], 2],
  [[{...start,valid_from:'2026-09-01'},old], 'distributed', 7, [], 2],
  [[recentStart,old], 'misaligned', 7, [], 2],
  [[{...start,last_observed:'2026-09-01'}, {...a,valid_from:'2026-09-02'}], 'misaligned',7,[],1],
  [[recentStart,via,{...end,last_observed:'2026-09-01'}], 'misaligned',7,[],3],
  [[recentStart, {...via,last_observed:'2026-09-01'},end], 'misaligned',7,[],2],
  [[start,one,two], 'same_day',0,[2],1],
  [[start,one,one], 'same_day',0,[],1],
  [[start,one,partialLink], 'partial',null,[2],2],
  [[start,one,{...partialLink,last_observed:'2026-09-01'}], 'partial',7,[2],2],
  [[start,{...route,connection_id:'a'},partialLink], 'incomplete',null,[2],2],
  [[start,one,{...two,...expired}], 'same_day',0,[],1],
  [[start,one,{...two,...stale}], 'same_day',0,[],1],
  [[entry,{...route,trust:'identity'}], 'access',null,[],2],
  [[start,{...a,trust:'data'}], 'access',0,[],2],
  [[entry,a], 'incomplete',null,[],1],
  [[start,route], 'incomplete',null,[],2]
];
for (const [edges, grade, span, parallel, first] of timeline) {
  for (const ordered of [edges, [...edges].reverse()]) {
    const {data} = prepare(scenarios[0]);
    data.topology = {crown_jewels:['A06'],edges:ordered};
    const review = demo.toSchema(demo.analyze(data),data).data_quality.decision_review;
    assert.deepEqual(review.path_assurance.support, {version:1,grades:[grade],span_days:[span],
      parallel_steps:[parallel],first_check:[first]},JSON.stringify(edges));
    assert.deepEqual(review.evidence.segments.supported_entries,
      ['same_day','distributed'].includes(grade) ? ['A01'] : []);
    assert.equal(review.evidence.network_basis,['same_day','distributed'].includes(grade)?'candidate':'unknown');
  }
}
// 另一條時間一致的路徑可支持整體候選，不能替第一條補足時序。
const mixed = [recentStart,old,via,end];
{
  const {data} = prepare(scenarios[0]);
  data.topology = {crown_jewels:['A06'],edges:mixed};
  const review = demo.toSchema(demo.analyze(data),data).data_quality.decision_review;
  assert.equal(review.evidence.network_basis,'candidate');
  assert.deepEqual(review.evidence.segments.supported_entries,['A01']);
  assert.deepEqual(review.path_assurance.support.grades.slice().sort(),['misaligned','same_day']);
}

// 獨立參考以逐日列舉交集，與正式程式的起日最大值、觀測日最小值分開。
const windows = [[1,2], [2,6], [4,7], [7,8]];
const datedSegment = (record,[from,seen])=>({...record, valid_from:'2026-09-0'+from, last_observed:'2026-09-0'+seen});
const calendar = [];
let coherent = 0;
for (const left of windows) for (const middle of windows) for (const right of windows) {
  const ranges = [left,middle,right];
  const expected = [1,2,3,4,5,6,7,8].some(day=>ranges.every(([from,seen])=>from<=day && day<=seen));
  const edges = [start,via,end].map((r,i)=>datedSegment(r,ranges[i]));
  const {data} = prepare(scenarios[0]);
  data.topology = {crown_jewels:['A06'],edges};
  const run = demo.analyze(data);
  run.report = demo.toSchema(run,data);
  const summary = run.report.executive_summary;
  const review = run.report.data_quality.decision_review;
  const gaps = expected ? 0 : 1;
  assert.equal(summary.decision.pending_paths,gaps);
  assert.equal(summary.evidence_review.paths_to_check,gaps);
  assert.ok(demo.shareReport(run).includes(gaps+' 條假設待補證'));
  assert.deepEqual(review.evidence.segments.supported_entries,expected ? ['A01'] : []);
  assert.equal(review.evidence.network_basis,expected ? 'candidate' : 'unknown');
  assert.equal(review.path_assurance.support.grades[0]==='misaligned',!expected);
  coherent += Number(expected);
  calendar.push([edges]);
}
assert.equal(calendar.length,64);
console.log(JSON.stringify({calendar:calendar.length,coherent,misaligned:calendar.length-coherent}));

// 一筆過期觀測只影響該筆。衝突以同向節點對計數，重複輸入不得增加假設或候選入口。
const limit = {...one,last_observed:'2026-06-10'};
const beyond = {...two,...stale};
const mismatch = {...two,connection_id:'a'};
// 判讀與待辦要能分辨相同輸入的限制，不得帶出原始代碼或描述。
function notesFor(edges) {
  const {data}=prepare(scenarios[0]);
  data.topology={crown_jewels:['A06'],edges};
  const report=demo.toSchema(demo.analyze(data),data);
  const before=JSON.stringify(report);
  const notes=demo.pathReviewNotes(report.data_quality.decision_review,data.scope.analysis_date).join('\n');
  assert.equal(JSON.stringify(report),before);
  assert.doesNotMatch(notes,/A01|A06|第二筆紀錄/);
  return notes;
}
assert.match(notesFor([entry,route]),/無法判定.*待補證 1 條/);
assert.match(notesFor([entry,route,parallel]),/無法判定.*待補證 0 條[\s\S]*獨立連線代碼/);
assert.match(notesFor([start,one,mismatch]),/釐清前排除/);
assert.match(notesFor([start,weak]),/另查授權與網路紀錄/);
assert.match(notesFor(mixed),/同日 1 條、跨日 0 條、待補證 1 條/);
assert.match(notesFor([start,limit]),/已達有效期或觀測九十天末日/);
assert.doesNotMatch(notesFor([start,{...limit,last_observed:'2026-06-11'}]),/末日/);
assert.match(notesFor([start,beyond]),/重新取得有效觀測紀錄/);
assert.match(notesFor([start,{...a,valid_until:'2026-09-08'}]),/下次分析前更新/);
assert.match(notesFor([start,{...a,...expired}]),/確認生效與失效日期/);
assert.match(notesFor([start,...Array(6).fill(route)]),/共 6 筆，依完整 JSON 逐段紀錄序號 1、2、3、4、5 等/);
const boundaries = [
  [[start,limit,beyond], ['distributed'],1,0,0],
  [[start,limit,limit,beyond,beyond], ['distributed'],2,0,0],
  [[recentStart,limit,beyond,via,end], ['misaligned','same_day'],1,0,0],
  [[start,one,mismatch,mismatch,beyond], [],1,1,0],
  [[start,a,b,b,beyond,via,end], ['same_day'],1,0,1],
  [[start,one,{...two,last_observed:'2026-09-09'}], ['same_day'],1,0,0],
  [[start,beyond,beyond], [],2,0,0],
  [[start,one,{...two,...expired},mismatch], [],0,1,0],
];
const permutations = [];
for (const [list, grades, rejected, conflicts, ambiguous] of boundaries) {
  for (const edges of [list,[...list].reverse()]) {
    const {data}=prepare(scenarios[0]);
    data.topology={crown_jewels:['A06'],edges};
    const report=demo.toSchema(demo.analyze(data),data);
    const {evidence:e,path_assurance:d}=report.data_quality.decision_review;
    assert.deepEqual(d.support.grades.slice().sort(),grades);
    assert.deepEqual([e.rejected_observations,e.conflicting_pairs,e.ambiguous_pairs],[rejected,conflicts,ambiguous]);
    assert.deepEqual(e.segments.supported_entries,grades.length ? ['A01'] : []);
    assert.equal(report.executive_summary.evidence_review.paths_to_check,grades.includes('misaligned') ? 1 : 0);
    permutations.push([edges]);
  }
}
// 只有第六段才到目標。五段即終止的清冊和因上限截斷必須分開。
const chain = [start, ...['A02','A03','A04','A05','A06'].map((to,i)=>observed(link('A0'+(i+1),to)))];
const batches = [...permutations,...calendar,[mixed], ...timeline.map(([edges])=>[edges]),...cases.map(([,edges]) => [[entry,...edges]]),
  [chain.slice(0,5)], [chain],
  ...additional.map(([,edges]) => [edges]), ...pairs,...extra];
const inputs = [], expectedReviews = [];
for (const [edges, expectedEntries, reason, expected] of batches) {
  const {data} = prepare(scenarios[0]);
  data.topology = {crown_jewels:['A06'],edges};
  const result = demo.analyze(data);
  const report = demo.toSchema(result, data);
  const review = report.data_quality.decision_review;
  const detail = review.path_assurance;
  if (edges[0]===start && edges[1]===chain[1]) {
    assert.equal(detail.search.depth_cuts,edges.length-5);
    assert.equal(review.evidence.network_basis,edges.length===6?'unknown':'not_found');
  }
  assert.equal(detail.permissions_verified || detail.blocking_verified,false);
  if (expected) {
    assert.deepEqual(detail.routes.map(r=>r.steps).sort(),expected.sort(),JSON.stringify(edges));
    assert.equal(detail.recorded,expected.filter(row=>row.every(v=>v==='record')).length);
    assert.deepEqual(detail.points.map(p=>[p.asset_id,p.paths,p.recorded]),
      expected.length===2 ? [['A06',2,detail.recorded]] : []);
  }
  const {segments} = review.evidence;
  assert.equal(segments.source, 'topology.json');
  assert.equal(segments.rows.length, edges.length);
  assert.ok(segments.rows.every(r => r.permission === '待核對授權範圍'));
  if (expectedEntries) {
    assert.deepEqual(segments.supported_entries, expectedEntries);
    const row = segments.rows.find(r => r.from === 'A01' && r.to === 'A06');
    assert.equal(row.reason, reason);
    if (edges.some(e => e.trust === 'identity')) {
      assert.equal(row.network, '待查');
      assert.equal(row.identity, '有關聯，待核實');
      const original = result.findings.find(f => f.finding_id === 'F001');
      const trial = review.rank_review.find(f => f.finding_id === 'F001');
      assert.equal((trial?.score ?? original.score) === original.score, expectedEntries.includes('A01'));
    }
    const reverse = {...data, topology:{...data.topology, edges:[...edges].reverse()}};
    assert.deepEqual(demo.toSchema(demo.analyze(reverse), reverse).data_quality.decision_review.evidence.segments, segments);
  }
  inputs.push([data,report.attack_path_hypotheses.items.map(({id,node_ids})=>({id,node_ids}))]);
  expectedReviews.push([demo.pathReviewNotes(review,data.scope.analysis_date),demo.decisionCounts(review),segments, review.rank_review, review.evidence.network_basis, {...detail,search:null},
    review.evidence.path_basis,report.attack_path_hypotheses.items.map(p=>p.period_review)]);
}
const python = `
import sys,json
sys.path.insert(0,'skills/shared')
import analysis_workflow as aw
out=[]
for data,paths in json.load(sys.stdin):
    report=dict(data_quality=dict(missing_inputs=[]),executive_summary={},
                exposure_priorities=dict(items=aw.score_findings(data)),
                attack_path_hypotheses=dict(items=paths),remediation=dict(items=[]))
    aw._attach_review(report,data)
    review=report["data_quality"]["decision_review"]
    out.append([aw.path_review_notes(review,data["scope"]["analysis_date"]),report["executive_summary"]["evidence_review"],review["evidence"]["segments"],review["rank_review"],review["evidence"]["network_basis"],review["path_assurance"]])
    out[-1].extend([review["evidence"]["path_basis"],[p["period_review"] for p in paths]])
    local = aw._review_basis(data, data)
    assert "segments" not in local[0]["evidence"]
    projected = dict(data, _projected=True, _local_review=local)
    aw._attach_review(report,projected)
    masked = report["data_quality"]["decision_review"]
    assert "path_assurance" not in masked and "segments" not in masked["evidence"]
    assert report["executive_summary"]["evidence_review"] == out[-1][1]
print(json.dumps(out))
`;
const actual = JSON.parse(execFileSync('python3',['-c',python], {input:JSON.stringify(inputs), maxBuffer:8*1024*1024}));
assert.equal(actual.length, batches.length);
expectedReviews.forEach((value,i) => assert.deepEqual(actual[i], value, '跨引擎對照 ' + (i+1)));
console.log(JSON.stringify({timelines:timeline.length, paired:pairs.length, crossChecks:actual.length}));
