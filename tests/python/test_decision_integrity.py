"""完整技術報告與網站輸出判定共用同一組異常案例。"""
import json
from pathlib import Path
import subprocess
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
import compare_reports as periods


class DecisionIntegrity(unittest.TestCase):
    def test_shared(self):
        program = """import {cases} from './tests/decision-cases.mjs';
        for (const row of cases()) console.log(JSON.stringify(row));"""
        output = subprocess.check_output(["node", "--input-type=module", "-e", program], cwd=ROOT, timeout=60)
        for line in output.splitlines():
            name, valid, report = json.loads(line)
            with self.subTest(name=name):
                verdict = periods.workflow.output_verdict(report, periods.SCHEMA)
                self.assertEqual(verdict is None, valid)
                # 0% 是有效的空報告，但不能做跨期比較。
                if valid and not name.startswith("0%"):
                    periods.snapshot(report)
                else:
                    with self.assertRaises(ValueError):
                        periods.snapshot(report)

    def test_inventory(self):
        rows = [{"asset_id": "A%02d" % n} for n in range(1, 13)]
        for percent in (0, 25, 50, 75, 100):
            subset, _ = periods.workflow.inventory_view(rows[::-1], percent)
            self.assertEqual(sorted(r["asset_id"] for r in subset),
                             [r["asset_id"] for r in rows[:12*percent//100]])
