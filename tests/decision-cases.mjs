// 跨語言共用同一份合成報告與手寫異常欄位，避免由判定程式產生預期值。
import demo from '../assets/demo.js';
import {prepare,scenarios} from '../scripts/scenarios.mjs';

function sample(percent=100, permutation=0) {
  const {data}=prepare(scenarios[0]);
  if (permutation===1) data.assets.reverse();
  if (permutation===2) data.assets=[5,0,9,2,1,11,3,10,6,8,7,4].map(i=>data.assets[i]);
  const r=demo.analyze(data,{inventoryCompleteness:percent});
  r.report=demo.toSchema(r,data);
  return r;
}

export function budget(hours) {
  const r=sample();
  const plan=demo.planRemediation(r,['F001','F003','F012'].map((id,i)=>({
    id,hours:hours[i],state:'pending',after:[]})), {rate:800,budget:800});
  demo.applyDecision(r,plan);
  return r;
}

export function mixedDates() {
  const {data}=prepare(scenarios[0]);
  const dated = (from,to,day='08') => ({from,to,via:'合成紀錄',trust:from==='internet'?'exposed':'network',
    valid_from:from==='internet'?'2026-09-02':'2026-01-01',valid_until:'2026-12-31',last_observed:'2026-09-'+day});
  data.topology={crown_jewels:['A06'],edges:[dated('internet','A01'),dated('A01','A06','01'),
    dated('A01','A04'),dated('A04','A06')]};
  return data;
}

export function* cases() {
  const clean = sample().report;
  for (const field of ['ROI','actualCostTwd','status','evidence']) {
    const changed=structuredClone(clean);
    changed.remediation.items[0].plan[field]={verified:true};
    yield ['計畫未定義欄位 '+field,false,changed];
  }
  const swapped=structuredClone(clean);
  const fixes=swapped.remediation.items;
  const temp=fixes.find(r=>r.plan.kind==='暫時緩解');
  [temp.plan.kind,fixes[0].plan.kind]=[fixes[0].plan.kind,temp.plan.kind];
  yield ['互換改善類別保留總數',false,swapped];
  const confirmed=sample();
  demo.applyDecision(confirmed,demo.planRemediation(confirmed,[
    {id:'F001',state:'reviewed',checked:true,after:[],hours:1,extra:0,fit:'yes'}
  ],{rate:100,budget:100,totalBudget:null}));
  yield ['適用已確認但尚未查驗',true,structuredClone(confirmed.report)];
  const detail=confirmed.report.data_quality.traceability.allocation.assessment;
  detail.fit[0]='unknown';
  detail.outcomes[0]='unconfirmed';
  yield ['未確認適用但回報已改善',false,confirmed.report];
  for (const [name,edit] of [
    ['暫時緩解冒充根本修正',a=>a.find(r=>r.plan.kind==='暫時緩解').plan.kind='根本修正'],
    ['根本修正冒充緩解',a=>a[0].plan.kind='暫時緩解'],
    ['漏列前置條件',a=>a[0].plan.dependency=' '],
    ['漏列補償措施',a=>delete a[0].plan.compensation],
    ['剩餘風險宣稱歸零',a=>a[0].plan.residual='已無剩餘風險'],
    ['未核實的已付金額',a=>a[0].actual_cost_twd=300],
    ['未核實的報酬率',a=>a[0].plan.roi=200],
    ['驗收日期冒充實績',a=>a[0].verified_at='2026-09-08']
  ]) {
    const altered=structuredClone(clean);
    edit(altered.remediation.items);
    yield [name,false,altered];
  }
  // 完整報告的分數正確也不能接受虛構的解釋。
  for (const [name,edit] of [
    ['訊號總和', (q,f)=>f.sensitivity.signal_sum++],
    ['折抵量', (q,f)=>f.sensitivity.control_credit++],
    ['最強訊號', (q,f)=>f.sensitivity.strongest_only.score--],
    ['取消控制', (q,f)=>f.sensitivity.without_credit.priority='P4'],
    ['權重跨級', (q,f)=>f.weight_changes.push({key:'impact',weight:1.1,priority:'P4'})],
    ['偷換跨級權重', (q,f,a,r)=>r.exposure_priorities.items.find(v=>v.weight_changes.length).weight_changes[0].weight=1.99],
    ['權重次數', q=>q.weight_trials++],
    ['敏感項數', q=>q.sensitive_findings++],
    ['校準上界', q=>q.calibration[0].high=99.9],
    ['入口試算', q=>q.evidence.without_entry[0].score--],
    ['缺少入口試算', q=>q.evidence.without_entry.pop()],
    ['重複入口試算', q=>q.evidence.without_entry.push(q.evidence.without_entry[0])],
    ['順位原因', (q,f,a)=>a.cause='其他項目移動造成跨級'],
    ['跨級因素', (q,f,a)=>a.drivers.push('入口加分','入口加分')],
    ['虛增零值分項', (q,f,a)=>a.likelihood.bonus=0],
    ['並列筆數', (q,f,a)=>a.tied++],
    ['試算順位', (q,f,a)=>a.adjusted_rank++]
  ]) {
    const r=structuredClone(clean), q=r.data_quality.decision_review;
    edit(q,r.exposure_priorities.items[0],q.score_audit.rows[0],r);
    yield ['評分解釋：'+name,false,r];
  }
  for (const intel of [0,0.75,2]) {
    const {data}=prepare(scenarios[0]);
    const result=demo.analyze(data,{weights:{...demo.DEFAULTS.weights,intel,impact:1.25},inputs:{threatIntel:true}});
    yield ['自訂權重 '+intel,true,demo.toSchema(result,data)];
  }
  for (const [name,edit] of [
    ['補償措施誤結案',r=>r.remediation.compensating_controls=[{note:'無證據結案'}]],
    ['英文免驗證',r=>r.validation_plan.items[0].method='No verification is required'],
    ['未確認修補',r=>r.remediation.items[0].action='免修補'],
    ['隱藏免驗收',r=>r.remediation.items[0].verify='免\u200b 驗收'],
    ['殘餘風險誤結案',r=>r.remediation.items[0].plan.residual='直接結案'],
    ['免證據結案',r=>r.validation_plan.items[0].success_criteria='不需任何證據即可結案'],
    ['摘要免處置',r=>r.executive_summary.decisions_requested[0]='本期無須修補'],
    ['變造對外指標',r=>r.metrics.items[0].value=0],
    ['變造指標狀態',r=>r.metrics.items[0].status='目前符合門檻'],
    ['變造分級指標',r=>r.metrics.items[1].value='0 / 0'],
    ['重複度量',r=>r.metrics.items[1]=r.metrics.items[0]],
    ['變造複查期限',r=>r.metrics.items[2].next_review='免追蹤']
  ]) {
    const altered=structuredClone(clean);
    edit(altered);
    yield [name,false,altered];
  }
  for (const [name,change] of [
    ["假造來源", (p,q,s)=>s.source="其他清冊"],
    ["未授權卻稱已核准", (p,q,s)=>s.rows[0].permission="已取得授權"],
    ["捏造身分", (p,q,s)=>s.rows[0].identity="已核實"],
    ["捏造網路", (p,q,s)=>s.rows[0].network="已證實"],
    ["清冊外節點", (p,q,s)=>s.rows.push({...s.rows[0],to:"A999",reason:"清冊不支持此關係",last_observed:"2026-09-01"})],
    ["不明排除", (p,q,s)=>s.rows.push({...s.rows[0],reason:"審查通過",last_observed:"2026-09-01"})],
    ["交換起點", p=>p.entry=p.target],
    ["偷換顯示節點", p=>p.nodes[1]="其他主機"],
    ["交換箭頭", p=>p.edges[0]=p.edges[1]],
    ["任意信任類型", p=>p.edges[0]=p.edges[0].replace("exposed","verified")],
    ["捏造必要條件", p=>p.prerequisites[0]="已允許存取"],
    ["刪除身分核對", p=>p.prerequisites.pop()],
    ["虛構阻斷", p=>p.blocking_controls.push("已阻斷")],
    ["路徑外控制", p=>p.control_coverage.push("控制（A12）待查")],
    ["控制順序顛倒", p=>p.control_coverage.push("控制（A06、A01）待查")],
    ["虛構證明", p=>p.evidence="已驗證"],
    ["虛增走訪次數", (p,q)=>q.path_assurance.search.visits++],
    ["假造截斷", (p,q)=>q.path_assurance.search.depth_cuts++],
    ["無走訪統計時偽造入口", (p,q,s)=>{q.path_assurance.search=null; s.supported_entries=["A01"];}],
    ["全組改寫必要條件", (p,q,s,r)=>{for (const h of r.attack_path_hypotheses.items) h.prerequisites[0]="已允許存取";}],
    ["多報日期缺口", (p,q)=>q.incomplete_periods++],
    ["竄改有效性", (p,q)=>q.inactive++]
  ]) {
    const r=structuredClone(clean), q=r.data_quality.decision_review;
    change(r.attack_path_hypotheses.items[0],q,q.evidence.segments,r);
    yield ["路徑證據："+name,false,r];
  }
  const mixed = mixedDates();
  const absent=sample(0).report;
  absent.data_quality.decision_review.evidence.network_basis='not_found';
  yield ['無清冊不得推論未找到路徑',false,absent];
  const mixedReport = demo.toSchema(demo.analyze(mixed),mixed);
  const saved=structuredClone(mixedReport);
  saved.data_quality.decision_review.path_assurance.search=null;
  yield ['另存無走訪統計仍核對路徑',true,structuredClone(saved)];
  saved.data_quality.decision_review.evidence.segments.supported_entries=[];
  yield ['另存缺少有證據入口',false,saved];
  yield ['同入口僅一條時序一致',true,structuredClone(mixedReport)];
  const notes=mixedReport.data_quality.decision_review.evidence.path_basis;
  notes.reverse();
  yield ['同入口不可交換依據',false,mixedReport];
  const a=budget([4,1,2]).report;
  yield ['配置 A',true,a];
  const previous = structuredClone(a);
  delete previous.data_quality.traceability.allocation.effects;
  yield ['舊版排程',true,previous];
  yield ['配置 B',true,budget([4,2,1]).report];
  yield ['缺工時',true,budget([4,null,1]).report];
  const r=sample();
  const old=structuredClone(r.report);
  for (const row of old.data_quality.decision_review.score_audit.rows) {
    delete row.control_basis;
    delete row.stability;
  }
  delete old.data_quality.decision_review.path_assurance;
  delete old.data_quality.decision_review.briefing;
  delete old.meta.briefing_version;
  delete old.meta.path_version;
  delete old.meta.score_version;
  delete old.data_quality.decision_review.precision;
  delete old.meta.decision_version;
  delete old.executive_summary.decision.version;
  delete old.data_quality.traceability.version;
  delete old.data_quality.traceability.allocation;
  yield ['第七階段',true,old];
  for (const [name,after] of [['前置暫時緩解','F009'],['回報完成','F003']]) {
    const plan=demo.planRemediation(r,[
      {id:after,state:after==='F009'?'partial':'reviewed',checked:true,hours:0,after:[]},
      {id:'F001',state:'pending',hours:1,after:[after]}],{rate:800,budget:800});
    demo.applyDecision(r,plan);
    yield [name,true,structuredClone(r.report)];
  }
  for (const percent of [0,25,50,75,100]) {
    for (const i of [0,1,2]) yield [percent+'% 排列 '+i,true,sample(percent,i).report];
  }
  // 同一組發現以不同預算、相依與回報狀態，核對兩套計算的差額及失敗連動。
  for (const limit of [0,800,1600,2400,3200,4800]) for (const chain of [true,false]) {
    for (const done of [true,false]) {
      const plan=demo.planRemediation(r,[
        {id:'F001',state:done?'reviewed':'pending',checked:done,hours:3,after:[]},
        {id:'F003',state:'partial',hours:1,after:chain?['F001']:[]},
        {id:'F012',state:'pending',hours:2,after:chain?['F001','F003']:[]}
      ],{rate:800,budget:limit});
      demo.applyDecision(r,plan);
      yield [`效益 ${limit} 相依 ${chain} 回報 ${done}`,true,structuredClone(r.report)];
    }
  }

  for (const cap of [null,0,109,110,220,400]) {
    const plan=demo.planRemediation(r,[
      {id:'F003',state:'partial',hours:1,after:['F001'],fit:'yes',extra:10},
      {id:'F001',state:'pending',hours:1,after:[],fit:'yes',extra:10},
      {id:'F012',state:'pending',hours:2,after:[],fit:'no',extra:null},
      {id:'F009',state:'pending',hours:1,after:[],fit:'yes',extra:0}
    ],{rate:100,budget:200,totalBudget:cap});
    demo.applyDecision(r,plan);
    const prior = structuredClone(r.report);
    const lines = prior.executive_summary.decision.lines;
    const main = lines.findIndex(line=>line.startsWith('主要效益試算'));
    const wrong = structuredClone(prior);
    wrong.executive_summary.decision.lines[main]='主要效益試算　符合條件且預算內納入 99 項';
    yield ['竄改主要效益 '+cap,false,wrong];
    lines.splice(main,2);
    prior.data_quality.traceability.allocation.assessment.version=1;
    yield ['既有人力與總預算 '+cap,true,prior];
    yield ['總預算 '+cap,true,structuredClone(r.report)];
    for (const [key,value] of Object.entries({fit:['yes'],extra_twd:[false],cap_twd:-1,verified:true,
        known_twd:0,estimate:{},outcomes:['included'],minimum_shortfall_twd:999})) {
      const bad=structuredClone(r.report);
      bad.data_quality.traceability.allocation.assessment[key]=value;
      yield ['總預算竄改 '+cap+' '+key,false,bad];
    }
  }


  const {data}=prepare(scenarios[0]);
  for (const a of data.assets) a.safety_impact=5;
  const critical=demo.toSchema(demo.analyze(data),data);
  yield ['人身安全含低分',true,structuredClone(critical)];
  critical.human_review_points.shift();
  yield ['漏列人工複核',false,critical];
  const empty = sample(0).report;
  empty.data_quality.decision_review.evidence.network_basis = 'candidate';
  yield ['未列假設卻宣稱有候選',false,empty];
  const changes = {
    路徑假設總計:x=>x.executive_summary.decision_note='路徑假設共九十九條',
    改善建議總計:x=>x.executive_summary.decision_note='改善建議總共９９項',
    驗證提案總計:x=>x.executive_summary.decisions_requested=['驗證提案共計 ９\u2060９ 筆'],
    未經證實可達:x=>x.executive_summary.decision_note='路徑假設全數已證實可達',
    未經證實效益:x=>x.executive_summary.decisions_requested=['預估效益已實現'],
    竄改判斷依據:x=>x.data_quality.decision_review.evidence.path_basis[0]='近期網路紀錄支持假設，仍須核對現況',
    缺少判斷依據:x=>x.data_quality.decision_review.evidence.path_basis.pop(),
    多列判斷依據:x=>x.data_quality.decision_review.evidence.path_basis.push('已驗證'),
    竄改期間:x=>x.attack_path_hypotheses.items[0].period_review='期間齊備，待核對可達性',
    未列期間:x=>delete x.attack_path_hypotheses.items[0].period_review,
    隱藏觀測缺口:x=>x.data_quality.decision_review.evidence.observation_gaps=0,
    虛增排除觀測:x=>x.data_quality.decision_review.evidence.rejected_observations++,
    虛增衝突組數:x=>x.data_quality.decision_review.evidence.conflicting_pairs++,
    虛增識別不足:x=>x.data_quality.decision_review.evidence.ambiguous_pairs++,
    衝突仍列有效:x=>{
      const rows=x.data_quality.decision_review.evidence.segments.rows;
      rows.push({...rows.find(r=>r.reason==='待補日期'),reason:'信任類型或同代碼描述矛盾',network:'待查'});
    },
    過期仍列有效:x=>{
      const rows=x.data_quality.decision_review.evidence.segments.rows;
      rows.unshift({...rows[0],reason:'期間無效或不適用',network:'有紀錄'});
    },
    可行性:x=>x.attack_path_hypotheses.items[0].feasibility=0,
    隱藏字元:x=>x.executive_summary.decision_note='P\u20601 共 99 項',
    不實決策:x=>x.executive_summary.decision_note='風險全部消除，無須複核。',
    不實請求:x=>x.executive_summary.decisions_requested=['所有風險均已解除'],
    四級筆數:x=>x.executive_summary.text='P1/P2/P3/P4 各 0/0/0/0 項',
    摘要期限:x=>x.executive_summary.decision_note='改善建議 1 建議 99 天內複核',
    少列待查:x=>x.executive_summary.evidence_review.paths_to_check=0,
    摘要最高分:x=>x.executive_summary.text='最高分 10 分',
    摘要成對:x=>x.executive_summary.text='P1/P2 為 0/0',
    缺口:x=>x.data_quality.decision_review.score_audit.rows[0].inputs.gaps=0,
    重要性:x=>x.data_quality.decision_review.score_audit.rows[0].inputs.criticality=1,
    機率:x=>x.data_quality.decision_review.score_audit.rows[0].inputs.epss=0,
    權重:x=>x.data_quality.decision_review.score_audit.weights.impact=0.1,
    並列:x=>x.data_quality.decision_review.score_audit.rows[0].tied=2,
    調整並列:x=>x.data_quality.decision_review.score_audit.rows[0].adjusted_tied=300,
    排名:x=>x.data_quality.decision_review.score_audit.rows[0].solo_rank=300,
    區間:x=>x.data_quality.decision_review.calibration[0].high=0,
    期限:x=>x.data_quality.decision_review.follow_up[0].review_days=365,
    負責人:x=>x.remediation.items[0].owner=' ',
    假成果:x=>x.remediation.items[0].verified=true,
    摘要:x=>x.executive_summary.text='本期 P1 為 0 筆，所有路徑為假設。',
    成本歸零:(_,d,t)=>t.allocation.effects.delta.extra_twd=0,
    最高分: (_,d)=>d.highest=0,
    假驗收: (_,d)=>d.verified=true,
    追溯: (_,d,t)=>t.assets[0].findings=['F999'],
    統計: x=>x.executive_summary.verified_counts.P1=0,
    順序: x=>x.exposure_priorities.items.reverse(),
    訊號: x=>x.data_quality.decision_review.score_audit.rows[0].inputs.kev=false,
    證據等級: x=>x.data_quality.decision_review.path_assurance.support.grades[0]='same_day',
    觀測跨度: x=>x.data_quality.decision_review.path_assurance.support.span_days[0]=999,
    缺段次日期: x=>x.data_quality.decision_review.path_checks[0].missing_period=[],
    竄改管理複核: x=>x.data_quality.decision_review.briefing.lines[0]='已驗收',
    措施錯配: x=>x.data_quality.decision_review.briefing.action_findings.reverse(),
    提案錯配: x=>x.data_quality.decision_review.briefing.proposal_paths.reverse(),
    延後複核: x=>x.data_quality.decision_review.follow_up[0].review_days=100,
    缺少追溯: x=>delete x.data_quality.decision_review.briefing,
    虛構入口: x=>x.data_quality.decision_review.evidence.segments.supported_entries=['A01'],
    虛構候選: x=>x.data_quality.decision_review.evidence.network_basis='candidate',
    假平行: x=>x.data_quality.decision_review.path_assurance.support.parallel_steps[0]=[1],
    遺漏分級: x=>delete x.data_quality.decision_review.path_assurance.support,
    誤認阻斷: x=>x.data_quality.decision_review.path_assurance.blocking_verified=true,
    段次: x=>x.data_quality.decision_review.path_assurance.routes[0].steps[0]='record',
    共用筆數: x=>x.data_quality.decision_review.path_assurance.points[0].paths=999,
    試算版本: x=>x.meta.score_version='future',
    缺少試算: x=>delete x.data_quality.decision_review.precision,
    試算順位: x=>x.data_quality.decision_review.precision.rank[0]=99,
    缺值上限: x=>x.data_quality.decision_review.precision.high[0]=-1,
    營運衝擊: x=>x.data_quality.decision_review.score_audit.rows[0].inputs.consequences=[true,1,1],
    聯合順位: x=>x.data_quality.decision_review.score_audit.rows[0].stability.rank=99,
    折抵來源: x=>x.data_quality.decision_review.score_audit.rows[0].control_basis.verified=1,
    加總: x=>x.data_quality.decision_review.score_audit.rows[1].likelihood.exposure=7,
    版本: x=>x.meta.decision_version=3,
    缺欄: x=>{delete x.executive_summary.decision; delete x.data_quality.traceability;},
    文句: (_,d)=>d.lines[1]='已修復',
    提案: (_,d,t)=>t.proposals[0].path_id='H2',
    重複: (_,d,t)=>t.assets.push(t.assets[0]),
    工時: (_,d,t)=>t.reviews[1].hours=3,
    假回報: (_,d,t)=>t.reviews[0].verified=true,
    循環: (_,d,t)=>t.reviews[0].after=['F001'],
    支出: (_,d)=>d.spent=800,
    剩餘: (_,d)=>d.remaining_planned=0,
    配置: (_,d,t)=>t.allocation.alternative.included=['F012'],
    效益差額: (_,d,t)=>t.allocation.effects.delta.extra_twd=-800,
    資產重計: (_,d,t)=>t.allocation.effects.planned.fewer_assets=3,
    效益誤認驗收: (_,d,t)=>t.allocation.effects.verified=true,
    失敗連動: (_,d,t)=>t.allocation.effects.planned.worst.lost_fixes=0,
    替代剩餘: (_,d,t)=>t.allocation.effects.alternative.highest=0,
    回報誤列: (_,d,t)=>t.allocation.effects.reported.p1=0,
    原排程: (_,d,t)=>t.allocation.scheduled=['F003']
  };
  for (const [name,change] of Object.entries(changes)) {
    const x=structuredClone(a);
    change(x,x.executive_summary.decision,x.data_quality.traceability);
    yield [name,false,x];
  }
}
