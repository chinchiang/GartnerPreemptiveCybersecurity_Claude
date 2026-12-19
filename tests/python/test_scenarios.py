"""從合成 CSV 與 JSON 獨立重建八種輸入，核對六個本機腳本與網站輸出。"""
import contextlib
import csv
import io
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "skills/shared"))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import analysis_workflow as aw
from fake_sdk import load_platform_script


def read(name):
    return json.loads((ROOT / name).read_text(encoding="utf-8"))


def materialize(spec, folder):
    shutil.copytree(ROOT / "examples/synthetic-org", folder)
    scope = read("examples/synthetic-org/scope.json")
    if spec["id"] != "enterprise":
        scope["organization"] = spec["label"] + "（合成）"
    auth = scope["authorized_scope"]
    if "assets" in spec:
        auth["in_scope_assets"] = spec["assets"]
    if "exclude" in spec:
        auth["excluded_assets"] = spec["exclude"]
    if spec.get("mask"):
        scope["reporting"]["mask_identifiers"] = True
    (folder / "scope.json").write_text(json.dumps(scope, ensure_ascii=False), encoding="utf-8")
    path = folder / "assets.csv"
    with path.open(encoding="utf-8-sig", newline="") as source:
        rows = list(csv.DictReader(source))
    with path.open("w", encoding="utf-8", newline="") as target:
        writer = csv.DictWriter(target, fieldnames=list(rows[0]))
        writer.writeheader()
        for row in rows:
            if "owner" in spec:
                row["owner"] = spec["owner"]
            if row["asset_id"] == spec.get("restricted"):
                row["data_classification"] = "Restricted"
            if row["asset_id"] == spec.get("contradiction"):
                row["internet_exposed"] = "false"
            writer.writerow(row)
    for category in spec.get("omit", []):
        filename = "threat-intel" if category == "threatIntel" else category
        (folder / (filename + (".csv" if category == "identities" else ".json"))).unlink()


class Scenarios(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.specs = read("tests/fixtures/scenarios.json")
        output = subprocess.check_output(["node", "scripts/scenarios.mjs", "--json"], cwd=ROOT, timeout=30)
        cls.reports = {r["id"]: r["report"] for r in json.loads(output)}
        cls.input_schema = read("skills/shared/input-schema.json")
        cls.output_schema = read("skills/shared/output-schema.json")

    def test_inventory_reports(self):
        script = """
        import demo from './assets/demo.js';
        import { prepare, scenarios } from './scripts/scenarios.mjs';
        const { data } = prepare(scenarios.find(s => s.id === 'enterprise'));
        console.log(JSON.stringify([0, 50, 79, 80, 95, 100].map(inventoryCompleteness =>
          demo.toSchema(demo.analyze(data, { inventoryCompleteness }), data))));
        """
        reports = json.loads(subprocess.check_output(["node", "--input-type=module", "-e", script], cwd=ROOT, timeout=30))
        inputs = aw.load_inputs(ROOT / "examples/synthetic-org", frozenset(), self.input_schema)
        bundle = aw.scoring_input_bundle(inputs)
        for report, percent, count in zip(reports, (0, 50, 79, 80, 95, 100), (0, 6, 9, 10, 11, 12)):
            with self.subTest(percent=percent):
                scores = aw.score_table(bundle, aw.load_scoring_rules(), inventory=percent)
                self.assertEqual(report["executive_summary"]["verified_counts"]["assets"], count)
                self.assertIsNone(aw.output_verdict(report, self.output_schema, scores, bundle, inventory=percent))
                report["data_quality"]["inventory_basis"]["analyzed_assets"] += 1
                bad = aw.output_verdict(report, self.output_schema, scores, bundle, inventory=percent)
                self.assertIn("inventory_mismatch", bad["problems"])

    def test_cross_language(self):
        for spec in self.specs:
            with self.subTest(case=spec["id"]), tempfile.TemporaryDirectory() as tmp:
                folder, out = Path(tmp) / "inputs", Path(tmp) / "outputs"
                materialize(spec, folder)
                report = self.reports[spec["id"]]
                if spec["id"] == "unauthorized":
                    with self.assertRaises(aw.Abort):
                        aw.load_inputs(folder, frozenset(), self.input_schema)
                    self.assertTrue(report["refused"])
                    continue
                inputs = aw.load_inputs(folder, frozenset(), self.input_schema)
                aw.enforce_authorization(inputs, self.input_schema)
                bundle = aw.scoring_input_bundle(inputs)
                scores = aw.precomputed_scores(inputs, aw.load_scoring_rules())
                self.assertIsNotNone(scores)
                self.assertIsNone(aw.output_verdict(report, self.output_schema, scores, bundle))
                if spec["id"] == "missing":
                    inflated = {**report, "exposure_priorities": {**report["exposure_priorities"], "confidence": "高"}}
                    verdict = aw.output_verdict(inflated, self.output_schema, scores, bundle)
                    self.assertIn("confidence_mismatch", verdict["problems"])
                with contextlib.redirect_stdout(io.StringIO()):
                    code = aw.save_outputs(out, "test", report["executive_summary"]["text"],
                                           json.dumps(report), self.output_schema, scores, bundle)
                self.assertEqual(code, 0)
                saved = json.loads((out / "test-output.json").read_bytes())
                summary = saved["executive_summary"]
                self.assertEqual(summary["verified_counts"], report["executive_summary"]["verified_counts"])
                detail = saved["data_quality"]["decision_review"]["path_assurance"]
                self.assertIsNone(detail["search"])
                report = json.loads(json.dumps(report))
                report["data_quality"]["decision_review"]["path_assurance"]["search"] = None
                self.assertEqual(saved, {**report, "executive_summary": summary})
                self.assertIsNone(aw.output_verdict(saved, self.output_schema, scores, bundle))
                self.assertIn(summary["text"], (out / "test-report.md").read_text(encoding="utf-8"))
                report["executive_summary"]["text"] = "P1 共 999 筆"
                with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
                    code = aw.save_outputs(out, "test", "合成測試", json.dumps(report),
                                           self.output_schema, scores, bundle)
                self.assertEqual(code, 4)
                self.assertFalse((out / "test-output.json").exists())

    def test_six_platform_previews(self):
        for platform, adapter_name in [("claude", "ClaudeAdapter"), ("chatgpt", "ChatGptAdapter"),
                                       ("gemini", "GeminiAdapter"), ("deepseek", "DeepSeekAdapter"),
                                       ("grok", "GrokAdapter"), ("glm", "GlmAdapter")]:
            module = load_platform_script(platform)
            for spec in self.specs:
                with self.subTest(platform=platform, case=spec["id"]), tempfile.TemporaryDirectory() as tmp:
                    folder, out = Path(tmp) / "inputs", Path(tmp) / "outputs"
                    materialize(spec, folder)
                    stdout, stderr = io.StringIO(), io.StringIO()
                    with contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
                        code = aw.main(getattr(module, adapter_name)(), [
                            "--dry-run", "--input-dir", str(folder), "--output-dir", str(out)])
                    self.assertFalse(out.exists())
                    if spec["id"] == "unauthorized":
                        self.assertNotEqual(code, 0)
                        self.assertIn("scope.json", stderr.getvalue())
                        self.assertNotIn("F001", stdout.getvalue())
                    else:
                        self.assertEqual(code, 0, stderr.getvalue())
                        self.assertIn("【腳本預先計算的曝險分數】", stdout.getvalue())
                        if spec["id"] == "finance":
                            self.assertNotIn("s3-backup-bucket", stdout.getvalue())
                            self.assertNotIn("F012", stdout.getvalue())
