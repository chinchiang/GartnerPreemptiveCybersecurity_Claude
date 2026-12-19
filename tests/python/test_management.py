"""用同一批合成輸入交叉核對網站與 Python 的分數表、管理決策與統計。"""
import json
from pathlib import Path
import subprocess
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "skills/shared"))
import analysis_workflow as aw


CASES = """
import demo from './assets/demo.js';
import { prepare, scenarios } from './scripts/scenarios.mjs';
const extra = ['dated', 'partial-period', 'empty', 'low', 'p2', 'tie', 'masked', 'authorized', 'partial'];
extra.push('fresh', 'obsolete', 'ambiguous', 'conflict', 'identity', 'reverse');
const cases = [...scenarios, ...extra.map(id => ({id}))].map(spec => {
  const { data, inputs, bundle } = prepare(spec);
  const id = spec.id;
  if (['fresh', 'obsolete', 'ambiguous', 'conflict', 'identity', 'reverse'].includes(id)) {
    const edge = {from:'A01',to:'A06',trust:'network',via:'甲',connection_id:'P1',
      valid_from:'2026-01-01', valid_until:'2026-12-31', last_observed:'2026-06-10'};
    data.topology.crown_jewels = ['A06'];
    const edges = data.topology.edges = [{...edge,from:'internet',to:'A01',trust:'exposed'},edge];
    if (id === 'obsolete') edge.last_observed = '2026-06-09';
    if (id === 'identity') edge.trust = 'identity';
    if (id === 'reverse') Object.assign(edge,{from:'A06',to:'A01'});
    if (id === 'ambiguous') edges.push({...edge,via:'乙',connection_id:''});
    if (id === 'conflict') edges.push({...edge,via:'乙'});
  }
  if (id === 'dated' || id === 'partial-period') {
    for (const e of data.topology.edges)
      Object.assign(e, { valid_from:data.scope.analysis_date, valid_until:data.scope.analysis_date });
    if (id === 'partial-period') delete data.topology.edges[0].valid_until;
  }
  if (id === 'empty') data.vulnerabilities.length = 0;
  if (id === 'p2' || id === 'low') {
    const row = data.vulnerabilities.find(v => v.finding_id === (id === 'p2' ? 'F006' : 'F004'));
    data.vulnerabilities.splice(0, data.vulnerabilities.length, row);
  }
  if (id === 'tie') {
    const f = data.vulnerabilities.find(v => v.finding_id === 'F001');
    data.vulnerabilities.unshift({...f, finding_id:'F999'});
  }
  if (id === 'masked') {
    data.scope.reporting.audience.push('PRIVATE@example.org');
    data.vulnerabilities.find(v => v.finding_id === 'F001').title = 'PRIVATE 192.0.2.8';
  }
  if (id === 'authorized' || id === 'partial') Object.assign(data.scope.authorized_scope, {
    active_testing_authorized:true, external_scanning_authorized:id === 'authorized',
    authorizer:'合成', authorization_reference:'TEST'
  });
  const result = demo.analyze(data, {inputs});
  return { id, bundle, report:demo.toSchema(result, data), order:result.findings.map(f => f.finding_id) };
});
console.log(JSON.stringify(cases));
"""


class Management(unittest.TestCase):
    def test_cross_engine(self):
        cases = json.loads(subprocess.check_output(
            ["node", "--input-type=module", "-e", CASES], cwd=ROOT, timeout=30))
        self.assertEqual(len(cases), 23)
        rules = aw.load_scoring_rules()
        for case in cases:
            name, bundle, report = case["id"], case["bundle"], case["report"]
            with self.subTest(name=name):
                if name == "unauthorized":
                    self.assertTrue(report["refused"])
                    self.assertIsNone(bundle)
                    self.assertEqual(report["exposure_priorities"]["items"], [])
                    continue
                self.assertFalse(report.get("refused"))
                site = report["executive_summary"]
                table = aw.score_table(bundle, rules)["findings"]
                self.assertEqual([row["finding_id"] for row in table], case["order"])
                self.assertEqual([row["priority"] for row in table],
                                 [row["priority"] for row in report["exposure_priorities"]["items"]])
                report["executive_summary"] = {"text": "PRIVATE"}
                expected = report["data_quality"].pop("decision_review")
                expected["path_assurance"]["search"] = None  # 本機複核沒有網站走訪統計
                priorities = report["exposure_priorities"]["items"]
                paths = report["attack_path_hypotheses"]["items"]
                changes = [f.pop("weight_changes") for f in priorities]
                periods = [p.pop("period_review") for p in paths]
                for path in paths:
                    path.pop("node_ids")
                    path["period_review"] = "PRIVATE"
                aw.attach_local_results(report, bundle)
                self.assertEqual(report["data_quality"]["decision_review"], expected)
                self.assertEqual([f["weight_changes"] for f in priorities], changes)
                self.assertEqual([p["period_review"] for p in paths], periods)
                local = report["executive_summary"]
                for key in ["decision_note", "audience", "verified_counts", "decisions_requested", "confidence", "missing_inputs", "evidence_review"]:
                    self.assertEqual(local[key], site[key])
                for summary in (site, local):
                    self.assertLessEqual(len(summary["text"]), 300)
                    self.assertIn("所有路徑為假設", summary["text"])
                    self.assertNotRegex(str(summary), r"PRIVATE|192\.0\.2")
                decisions = " ".join(local["decisions_requested"])
                if not report["validation_plan"]["items"]:
                    self.assertNotIn("授權主動", decisions)
                expected = {"empty": "涵蓋程度", "low": "定期複核", "p2": "指定 P2",
                            "missing": "補齊拓樸", "authorized": "依既有書面授權", "partial": "決定是否授權"}
                if name in expected:
                    self.assertIn(expected[name], decisions)
                if name == "tie":
                    self.assertEqual(case["order"][:2], ["F001", "F999"])
                    self.assertIn("並列", site["text"])
