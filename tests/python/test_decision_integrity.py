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
        import {outputVerdict} from './scripts/output-verdict.mjs';
        import {readFileSync} from 'node:fs';
        const schema=JSON.parse(readFileSync('skills/shared/output-schema.json'));
        for (const [name,valid,r] of cases()) {
          const report=JSON.parse(JSON.stringify(r));
          const verdict=outputVerdict(structuredClone(report),schema);
          console.log(JSON.stringify([name,valid,report,verdict]));
        }"""
        output = subprocess.check_output(["node", "--input-type=module", "-e", program], cwd=ROOT, timeout=60)
        for line in output.splitlines():
            name, valid, report, expected = json.loads(line)
            with self.subTest(name=name):
                verdict = periods.workflow.output_verdict(report, periods.SCHEMA)
                self.assertEqual(verdict, expected)
                self.assertEqual(verdict is None, valid)
                if name == "同入口僅一條時序一致":
                    review = report["data_quality"]["decision_review"]
                    summary = report["executive_summary"]
                    self.assertEqual(summary["evidence_review"]["paths_to_check"], 1)
                    markdown = periods.workflow.local_markdown("", summary, review)
                    self.assertIn("前 5 名：正式", markdown)
                    self.assertIn("逐項排除正加分訊號", markdown)
                    self.assertIn("同筆發現同時加分", markdown)
                    source = {"scope": {"analysis_date": "2026-09-08"}, "controls": {"as_of": "2026-09-01"},
                              "vulnerabilities": [{"finding_id": review["score_audit"]["rows"][0]["finding_id"],
                                                   "first_seen": "2026-08-20"}]}
                    dated = periods.workflow.local_markdown("", summary, review, source)
                    self.assertIn("首次發現 2026-08-20", dated)
                    self.assertIn("控制措施 2026-09-01", dated)
                    source["_projected"] = True
                    self.assertEqual(markdown, periods.workflow.local_markdown("", summary, review, source))
                    self.assertIn("全段有近期網路紀錄 2 條", markdown)
                    self.assertIn("全段有紀錄仍須排除時序不符的路徑", markdown)
                    self.assertIn("其中 1 條觀測早於共同有效期，僅 1 條符合網路紀錄與時序條件", markdown)
                # 0% 是有效的空報告，但不能做跨期比較。
                if valid and not name.startswith("0%"):
                    periods.snapshot(report)
                else:
                    with self.assertRaises(ValueError):
                        periods.snapshot(report)

    def test_ranking_note(self):
        row = dict(rank=9, tied=3, likelihood=dict(exposure=11), impact=dict(base=6.125))
        self.assertEqual(periods.workflow._ranking_note(row),
                         "套用上下限後為 61.3 分，分數較高者 8 筆，可能性已受上下限限制，同分時代碼順序不代表優先差異，前十名含全部並列項目")
        self.assertNotIn("前十名", periods.workflow._ranking_note(dict(row, tied=2)))
        self.assertNotIn("前十名", periods.workflow._ranking_note(dict(row, rank=11)))

    def test_partial_signals(self):
        program = """import {prepare,scenarios} from './scripts/scenarios.mjs';
        import demo from './assets/demo.js';
        const {data}=prepare(scenarios[0]), v=data.vulnerabilities[1];
        for(const epss of [undefined,0,0.25]) for(const kev of [undefined,false,true]){
          v.epss_sim=epss;
          v.kev_sim=kev;
          console.log(JSON.stringify([data,demo.toSchema(demo.analyze(data),data)]));
        }"""
        output = subprocess.check_output(["node", "--input-type=module", "-e", program], cwd=ROOT, timeout=60)
        self.assertEqual(len(output.splitlines()), 9)
        for line in output.splitlines():
            data, report = json.loads(line)
            periods.snapshot(report)
            audit = periods.workflow._review_basis(data)[0]["score_audit"]
            self.assertEqual(audit, report["data_quality"]["decision_review"]["score_audit"])

    def test_draft_claims(self):
        report = dict(attack_path_hypotheses={"items": []}, validation_plan={"items": []},
                      exposure_priorities={"items": [dict(priority="P1", score=90)]},
                      remediation={"items": [dict(priority="P1")]})
        for safe in ("未修補不得直接結案", "No patch available", "禁止略過驗收"):
            self.assertTrue(periods.workflow.draft_matches(safe, report))
        for text in ("無證據結案", "免**驗收**", "Skip verification", "P1 共九十九項", "P1 / P2 / P3 / P4 各 0 / 0 / 0 / 0 項",
                     "改善建議 1 建議 99 天內複核", "所有風險均已解除",
                     "路徑假設共一條", "驗證提案共計 １ 筆", "改善建議總計兩項",
                     "路徑假設已證實可達", "預估效益已實現", "Ｈ\u2060999", "Ｖ\u2060999"):
            self.assertFalse(periods.workflow.draft_matches(text, report))
        self.assertTrue(periods.workflow.draft_matches("改善建議共一項，路徑假設共０條，預估效益尚未實現", report))
        self.assertTrue(periods.workflow.draft_matches("P1 共 1 項，改善建議 1 建議 1 天內複核", report))

    def test_inventory(self):
        rows = [{"asset_id": "A%02d" % n} for n in range(1, 13)]
        for percent in (0, 25, 50, 75, 100):
            subset, _ = periods.workflow.inventory_view(rows[::-1], percent)
            self.assertEqual(sorted(r["asset_id"] for r in subset),
                             [r["asset_id"] for r in rows[:12*percent//100]])
