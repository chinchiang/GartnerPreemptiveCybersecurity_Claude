"""兩期完整報告的統計、資料可比性與拒絕條件。"""
import copy
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
import compare_reports as periods


class PeriodComparison(unittest.TestCase):
    def setUp(self):
        self.old = periods.load(ROOT / "tests/fixtures/full-report.json")
        self.new = copy.deepcopy(self.old)
        self.new["meta"]["analysis_date"] = "2026-09-15"

    def test_same_findings(self):
        totals = periods.compare(self.old, self.new)
        self.assertEqual(totals["持續出現"], 14)
        self.assertFalse(any(totals["持續項目變化"].values()))
        self.assertNotIn("vpn-gw", str(totals))
        self.new["meta"]["scoring_rules"] += "（新門檻）"
        self.assertNotIn("持續項目變化", periods.compare(self.old, self.new))

    def test_two_local_runs(self):
        program = """
        import demo from './assets/demo.js';
        import { prepare, scenarios } from './scripts/scenarios.mjs';
        const { data } = prepare(scenarios[0]);
        const before = demo.toSchema(demo.analyze(data), data);
        data.scope.analysis_date = '2026-09-15';
        data.vulnerabilities = data.vulnerabilities.filter(f => f.finding_id !== 'F001');
        Object.assign(data.vulnerabilities.find(f => f.finding_id === 'F006'),
          { kev_sim:true, epss_sim:1, exploit_public:true });
        console.log(JSON.stringify([before, demo.toSchema(demo.analyze(data), data)]));
        """
        before, after = json.loads(subprocess.check_output(
            ["node", "--input-type=module", "-e", program], cwd=ROOT, timeout=30))
        change = periods.compare(before, after)
        self.assertEqual(change["持續出現"], 13)
        self.assertEqual(change["本期未見"], 1)
        self.assertEqual(change["本期新增"], 0)
        self.assertEqual(change["持續項目變化"]["進入P1"], 1)
        self.assertEqual(change["持續項目變化"]["移出P1"], 0)
        self.assertEqual(change["持續項目變化"]["分數上升"], 1)
        before["meta"]["analysis_date"] = "2026-09-22"
        reverse = periods.compare(after, before)
        self.assertEqual(reverse["本期新增"], 1)
        self.assertEqual(reverse["持續項目變化"]["移出P1"], 1)

    def test_reject_unrelated_and_ambiguous(self):
        for field, value in [("organization", "其他組織"), ("scope_reference", ""),
                             ("analysis_date", "2026-09-08"), ("analysis_date", "2026-02-30")]:
            report = copy.deepcopy(self.new)
            report["meta"][field] = value
            with self.subTest(field=field), self.assertRaises(ValueError):
                periods.compare(self.old, report)
        self.new["exposure_priorities"]["items"][0]["vuln_id"] = "OTHER"
        with self.assertRaises(ValueError):
            periods.compare(self.old, self.new)
        for invalid in [{"format": "deidentified-v1"}, {"mode": "simulation"}, {"refused": True}]:
            with self.assertRaises(ValueError):
                periods.compare(self.old, invalid)

    def test_cli(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "report.json"
            path.write_text(json.dumps(self.new), encoding="utf-8")
            cmd = [sys.executable, "-X", "utf8", str(ROOT / "scripts/compare_reports.py"),
                   str(ROOT / "tests/fixtures/full-report.json"), str(path)]
            good = subprocess.run(cmd, check=True, capture_output=True, encoding="utf-8")
            self.assertEqual(json.loads(good.stdout)["本期未見"], 0)
            path.write_text('{"PRIVATE":1,"PRIVATE":2}', encoding="utf-8")
            bad = subprocess.run(cmd, capture_output=True, encoding="utf-8")
            self.assertNotEqual(bad.returncode, 0)
            self.assertNotIn("PRIVATE", bad.stderr)
            self.assertFalse(bad.stdout)
