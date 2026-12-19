"""人工標記案例同時驗收兩個實作。預期分級不讀引擎的門檻。"""
import json
from pathlib import Path
import subprocess
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "skills/shared"))
import analysis_workflow as workflow


class PriorityLabels(unittest.TestCase):
    def test_priorities(self):
        rows = json.loads((ROOT / "tests/fixtures/priority-labels.json").read_text(encoding="utf-8"))["cases"]
        self.assertEqual(len(set(r[0] for r in rows)), 18)
        data = dict(scope=dict(organization="合成", analysis_date="2026-09-08", reporting=dict(audience=["CISO"]),
                               authorized_scope=dict(in_scope_assets=[r[0] for r in rows],
                                                     active_testing_authorized=False, external_scanning_authorized=False)),
                    assets=[dict(asset_id=r[0], name=r[0], internet_exposed=r[1], business_criticality=5,
                                 data_classification="Restricted") for r in rows],
                    vulnerabilities=[dict(asset_id=r[0], finding_id=r[0], vuln_id=r[0], exploit_public=r[2],
                                          kev=r[3], epss=r[4], cvss_base=0) for r in rows])
        program = """
        import demo from './assets/demo.js';
        import {readFileSync} from 'node:fs';
        const data = JSON.parse(readFileSync(0,'utf8'));
        const result = demo.analyze(data, {riskAppetite:process.argv[1]});
        console.log(JSON.stringify(Object.fromEntries(result.findings.map(f => [f.finding_id,[f.score,f.priority]]))));
        """
        for index, mode in enumerate(["strict", "balanced", "tolerant"], 6):
            expected = {r[0]: [r[5], r[index]] for r in rows}
            site = subprocess.check_output(["node", "--input-type=module", "-e", program, mode], cwd=ROOT,
                                           input=json.dumps(data).encode())
            self.assertEqual(json.loads(site), expected)
            self.assertEqual({f["finding_id"]: [f["score"], f["priority"]]
                              for f in workflow.score_findings(data, risk_appetite=mode)}, expected)
