"""依獨立標記核對網站與本機計算，分開檢查開發集及保留集。"""
import csv
import json
from itertools import product
from pathlib import Path
import subprocess
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
FIXTURES = ROOT / "tests/fixtures"
sys.path.insert(0, str(ROOT / "skills/shared"))
import analysis_workflow as aw

MODES = ("strict", "balanced", "tolerant")
PROGRAM = """
import demo from './assets/demo.js';
import { readFileSync } from 'node:fs';
const data = JSON.parse(readFileSync(0, 'utf8'));
const result = demo.analyze(data, { riskAppetite:process.argv[1] });
const report = demo.toSchema(result, data);
const {score_audit, calibration, rank_review} = report.data_quality.decision_review;
console.log(JSON.stringify({scores:result.findings.map(f=>[f.finding_id,f.score,f.priority]),
  score_audit, calibration, rank_review}));
"""


def labels():
    fixed = json.loads((FIXTURES / "priority-labels.json").read_text(encoding="utf-8"))["cases"]
    rows = [dict(id=k, criticality=5, classification="Restricted", exposed=e, public=p,
                 kev=v, epss=x, cvss=0, score=s, **dict(zip(MODES, grades)))
            for k, e, p, v, x, s, *grades in fixed]
    with (FIXTURES / "priority-varied.csv").open(encoding="utf-8", newline="") as stream:
        for row in csv.DictReader(stream):
            if not row["reason"]:
                raise ValueError("缺判定理由")
            for key in ("exposed", "public", "kev"):
                row[key] = None if row[key] == "" else bool(int(row[key]))
            for key in ("criticality", "epss", "cvss", "score"):
                row[key] = float(row[key]) if row[key] else None
            rows.append(row)
    return rows


def sample(rows):
    scope = dict(organization="合成", analysis_date="2026-09-08", reporting=dict(audience=["CISO"]),
                 authorized_scope=dict(in_scope_assets=[r["id"] for r in rows],
                                       active_testing_authorized=False, external_scanning_authorized=False))
    assets, findings = [], []
    for r in rows:
        key = r["id"]
        asset = dict(asset_id=key, name=key, business_criticality=r["criticality"], internet_exposed=r["exposed"])
        if r["classification"]:
            asset["data_classification"] = r["classification"]
        assets.append(asset)
        f = dict(asset_id=key, finding_id=key, vuln_id=key, exploit_public=r["public"], cvss_base=r["cvss"])
        f.update({k: r[k] for k in ("kev", "epss") if r[k] is not None})
        findings.append(f)
    return dict(scope=scope, assets=assets, vulnerabilities=findings)


class ScoreAudit(unittest.TestCase):
    def compare(self, rows):
        ordered = sorted(rows, key=lambda r: (-r["score"], r["id"]))
        data = sample(rows)
        for mode in MODES:
            expected = [[r["id"], r["score"], r[mode]] for r in ordered]
            for reverse in (False, True):
                with self.subTest(mode=mode, reverse=reverse):
                    current = {**data, **{k: data[k][::-1] for k in ("assets", "vulnerabilities")}} if reverse else data
                    site = json.loads(subprocess.check_output(
                        ["node", "--input-type=module", "-e", PROGRAM, mode], cwd=ROOT,
                        input=json.dumps(current).encode(), timeout=30))
                    local = aw.score_findings(current, risk_appetite=mode)
                    detail = aw._review_basis(current, risk_appetite=mode)[0]
                    for key in ("score_audit", "calibration", "rank_review"):
                        self.assertEqual(site[key], detail[key])
                    for actual in (site["scores"], [[f["finding_id"], f["score"], f["priority"]] for f in local]):
                        self.assertEqual(actual[:5], expected[:5])
                        self.assertEqual(actual, expected)
                    audit = detail["score_audit"]["rows"]
                    self.assertEqual(len(audit), len(rows))
                    for item, r in zip(audit, ordered):
                        self.assertEqual(item["finding_id"], r["id"])
                        self.assertEqual(item["rank"], 1 + sum(x["score"] > r["score"] for x in rows))
                        self.assertEqual(item["tied"], sum(x["score"] == r["score"] for x in rows))
                        self.assertEqual(item["cause"], "分數與順位不變")
                        self.assertEqual(item["internal_default"], not r["classification"])
                        self.assertEqual("cvss" in item["likelihood"], r["epss"] is None)
                        self.assertEqual("kev" in item["likelihood"], r["kev"] is not None)
                        self.assertEqual(item["impact"]["base"], item["business"] + item["data"])
                        probability = min(10, max(0, sum(item["likelihood"].values())))
                        impact = min(10, max(0, sum(item["impact"].values())))
                        self.assertEqual(aw.round1(probability * impact), r["score"])

    def test_boundary_grid(self):
        # 固定的手算標記由 compare() 另驗。這裡只核對兩套實作是否一致。
        rows = []
        for i, (critical, exposed, kev, epss) in enumerate(product(
                (1, 3, 5), (False, True), (None, False, True),
                (None, 0, 0.01, 0.49, 0.5, 0.51, 0.99, 1))):
            rows.append(dict(id=f"GRID{i:03d}", criticality=critical, classification="Internal",
                             exposed=exposed, public=False, kev=kev, epss=epss, cvss=7.5))
        data = sample(rows)
        for mode in MODES:
            with self.subTest(mode=mode):
                site = json.loads(subprocess.check_output(
                    ["node", "--input-type=module", "-e", PROGRAM, mode], cwd=ROOT,
                    input=json.dumps(data).encode(), timeout=30))
                local = aw.score_findings(data, risk_appetite=mode)
                self.assertEqual(len(local), 144)
                self.assertEqual(site["scores"], [[f["finding_id"], f["score"], f["priority"]] for f in local])
                detail = aw._review_basis(data, risk_appetite=mode)[0]
                for key in ("score_audit", "calibration", "rank_review"):
                    self.assertEqual(site[key], detail[key])

    def test_development(self):
        rows = [r for r in labels() if not r["id"].startswith("H")]
        self.assertEqual(len({r["id"] for r in rows}), 38)
        self.compare(rows)

    def test_holdout(self):
        rows = labels()
        self.assertEqual(len({r["id"] for r in rows}), 48)
        self.assertEqual(sum(r["id"].startswith("H") for r in rows), 10)
        self.compare(rows)
