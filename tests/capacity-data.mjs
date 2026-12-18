// 僅供離線量測，兩種執行環境共用合成清冊。
export function dataset(n) {
  const ids = Array.from({length:n}, (_, i) => 'S' + i);
  return {
    scope: {organization:'合成量測', analysis_date:'2026-10-16', reporting:{audience:['CISO']},
      authorized_scope:{in_scope_assets:ids, active_testing_authorized:false, external_scanning_authorized:false}},
    assets: ids.map(asset_id => ({asset_id, name:asset_id, type:'server', internet_exposed:true,
      business_criticality:3, data_classification:'Internal', environment:'IT'})),
    exposures:{exposures:ids.map(asset_id => ({asset_id, issues:['合成']}))},
    vulnerabilities: ids.flatMap(asset_id => [1,2,3,4].map(j => ({finding_id:asset_id+'-'+j, asset_id,
      vuln_id:'V'+j, title:'合成弱點', patch_available:true, cvss_base:j*2, exploit_public:j===4, epss_sim:0, kev_sim:false})))
  };
}

export function complete(n) {
  const data = dataset(n);
  const ids = data.assets.map(a => a.asset_id);
  data.identities = ids.map(id => ({ identity_id:'I'+id, account:'合成'+id, type:'user', privilege_level:'user',
    linked_assets:id, mfa_enabled:false, last_login_days:1 }));
  data.misconfigurations = ids.map(asset_id => ({ config_id:'C'+asset_id, asset_id, benchmark:'合成',
    control:'合成設定', severity:'medium', status:'fail' }));
  data.controls = { controls:ids.map(id => ({ control_id:'K'+id, name:'合成控制', coverage_assets:[id],
    gaps:[], maturity:'managed', notes:'待核對' })) };
  data.threat_intel = { actors:[{ actor_id:'T1', name:'合成情資', confidence:'medium',
    targets_sector:true, exploits_vuln_ids:['V4'] }] };
  data.topology = { crown_jewels:[ids[0]], edges:ids.flatMap(to => [
    { from:'internet', to, trust:'exposed', via:'合成' },
    ...(to === ids[0] ? [] : [{ from:to, to:ids[0], trust:'network', via:'合成' }])
  ]) };
  return data;
}
