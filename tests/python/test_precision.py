"""先固定營運情境分級，再核對三種胃納。分級與理由不傳入引擎。"""
import argparse
import csv
import hashlib
import json
import subprocess
import unittest

from pathlib import Path

from test_risk_calibration import grade, records
from test_score_audit import aw, sample, FIXTURES, MODES, PROGRAM, ROOT


def inputs(filename="precision-reference.csv"):
    rows, reference, intel, levels = [], {}, [], {}
    path = FIXTURES / filename
    with path.open(encoding="utf-8", newline="") as stream:
        for profile in csv.DictReader(stream):
            for signal, level in zip(records("signals"), profile["priorities"], strict=True):
                key = profile["group"] + signal["case"]
                if key in reference or level not in "1234":
                    raise ValueError("案例重複或分級錯誤")
                dimensions = [int(profile[k]) for k in ("outage", "safety", "recovery")]
                levels[key] = dimensions
                reference[key] = (int(level), (int(level), -dimensions[1], -dimensions[0], -dimensions[2]))
                rows.append(dict(id=key, criticality=int(profile["criticality"]), classification=profile["classification"],
                                 exposed=bool(int(profile["external"])), public=bool(int(signal["public"])),
                                 kev=bool(int(signal["kev"])), epss=float(signal["epss"]), cvss=0))
                if signal["intel"] == "1":
                    intel.append(key)
    data = sample(rows)
    for asset in data["assets"]:
        outage, safety, recovery = levels[asset["asset_id"]]
        asset.update(outage_impact=outage, safety_impact=safety, recovery_impact=recovery)
    data["threatIntel"] = dict(actors=[dict(name="合成", confidence="high", exploits_vuln_ids=intel)])
    return data, reference


def worksheet():
    """只交付待評事實，順序與分級、引擎結果無關。"""
    profiles = {}
    with (FIXTURES / "precision-reference.csv").open(encoding="utf-8", newline="") as f:
        for row in csv.DictReader(f):
            profiles[row["group"]] = row["context"]
    data, _ = inputs()
    intel = set(data["threatIntel"]["actors"][0]["exploits_vuln_ids"])
    cases = []
    for a, v in zip(data["assets"], data["vulnerabilities"], strict=True):
        k = a["asset_id"]
        cases.append(dict(案例=k, 情境=profiles[k[:-1]], 重要性=a["business_criticality"],
                          分類=a["data_classification"], 對外=int(a["internet_exposed"]),
                          中斷=a["outage_impact"], 人身安全=a["safety_impact"], 復原=a["recovery_impact"],
                          公開利用=int(v["exploit_public"]), KEV=int(v["kev"]), EPSS=format(v["epss"], "g"),
                          高可信度情資=int(k in intel), 分級="", 順位=""))
    return sorted([{k: str(v) for k,v in row.items()} for row in cases], key=lambda c: hashlib.sha256(c["案例"].encode()).digest())


def ratings(rows):
    cases = {c["案例"]: c for c in worksheet()}
    result = {}
    for row in rows:
        key = row["案例"]
        if (key not in cases or key in result or row["分級"] not in ("P1", "P2", "P3", "P4")
                or row != {**cases[key], "分級": row["分級"], "順位": row["順位"]}):
            raise ValueError("案例或分級無效")
        result[key] = (int(row["分級"][1]), int(row["順位"]))
    if sorted(v[1] for v in result.values()) != list(range(1, len(cases)+1)):
        raise ValueError("順位須完整且不重複")
    return result

def measure(scores, reference, *, order=None, mode="balanced"):
    matrix = [[0]*4 for _ in range(4)]
    for key, s in scores.items():
        matrix[reference[key][0]-1][int(grade(s, mode)[1])-1] += 1
    hit, missed = matrix[0][0], sum(matrix[0][1:])
    extra = sum(row[0] for row in matrix[1:])
    top = sorted(reference, key=lambda k: (reference[k][1], k))[:10]
    predicted = (order if order is not None else sorted(scores, key=lambda k: (-scores[k], k)))[:10]
    return dict(matrix=matrix, recall=hit/(hit+missed) if hit+missed else None, precision=hit/(hit+extra) if hit+extra else None,
                severe=sum(matrix[0][2:]), cost=5*missed+extra, top=len(set(top) & set(predicted)))


def evaluate(holdout=False, external=None):
    data, reference = inputs()
    if external is not None:
        reference = external
    if holdout:
        reference = {k:v for k,v in reference.items() if len(k) == 3}
        for field in ("assets", "vulnerabilities"):
            data[field] = [r for r in data[field] if r["asset_id"] in reference]
        data["scope"]["authorized_scope"]["in_scope_assets"] = list(reference)
        actor = data["threatIntel"]["actors"][0]
        actor["exploits_vuln_ids"] = [k for k in actor["exploits_vuln_ids"] if k in reference]
    review = aw._review_basis(data)[0]
    ids = [r["finding_id"] for r in review["score_audit"]["rows"]]
    results = dict(baseline=measure({f["finding_id"]: f["score"] for f in aw.score_findings(data)}, reference))
    for key in ("business", "independent"):
        results[key] = measure(dict(zip(ids, review["precision"][key], strict=True)), reference)
    return results


class Precision(unittest.TestCase):
    def test_ranking_diagnostics(self):
        data, _ = inputs()
        program = PROGRAM.split("console.log")[0] + """
console.log(JSON.stringify(demo.rankingDiagnostics(report.data_quality.decision_review,result.thresholds)));"""
        for mode in MODES:
            review = aw._review_basis(data, risk_appetite=mode)[0]
            d = aw.ranking_diagnostics(review, aw.load_scoring_rules()["thresholds"][mode])
            site = json.loads(subprocess.check_output(["node", "--input-type=module", "-e", program, mode],
                              cwd=ROOT, input=json.dumps(data).encode(), timeout=30))
            self.assertEqual(d, site)
            self.assertEqual([r["baseline"] for r in d["rows"]],
                             [f["score"] for f in aw.score_findings(data, risk_appetite=mode)])
            top = d["lists"]["10"]
            self.assertEqual(top["entered"] + top["left"], review["precision"]["top_changes"])

    def test_reproducible(self):
        data, reference = inputs()
        self.assertEqual(len(reference), 120)
        program = PROGRAM.replace("score_audit, calibration, rank_review}));",
                                  "precision:report.data_quality.decision_review.precision}));")
        for mode in MODES:
            p = aw._review_basis(data, risk_appetite=mode)[0]["precision"]
            site = json.loads(subprocess.check_output(["node", "--input-type=module", "-e", program, mode],
                              cwd=ROOT, input=json.dumps(data).encode(), timeout=30))
            self.assertEqual(p, site["precision"])
            self.assertEqual(p["business"], p["low"])
            self.assertEqual(p["low"], p["high"])
            self.assertEqual([], p["fill"])
            for i, (_, s, _) in enumerate(site["scores"]):
                self.assertLessEqual(p["independent"][i], s)
                self.assertGreaterEqual(p["business"][i], s)
            for key in ("assets", "vulnerabilities"):
                data[key].reverse()
            self.assertEqual(p, aw._review_basis(data, risk_appetite=mode)[0]["precision"])

    def test_mandatory_review(self):
        data, _ = inputs()
        audit = aw._review_basis(data)[0]
        rows = audit["score_audit"]["rows"]
        safety = {a["asset_id"] for a in data["assets"] if a["safety_impact"] == 5}
        marked = {rows[int(i)-1]["finding_id"] for i in aw._impact_indexes(audit)}
        self.assertEqual(len(safety), 30)
        self.assertTrue(safety <= marked)
        self.assertTrue({"N6", "U4"} <= marked)
        reordered = list(reversed(rows))
        self.assertEqual(marked, {reordered[int(i)-1]["finding_id"] for i in aw._impact_indexes(audit, reordered)})
        self.assertEqual(aw._impact_point()["status"], "pending")

    def test_blind(self):
        rows = worksheet()
        self.assertEqual(len(rows), 120)
        for i, row in enumerate(rows, 1):
            self.assertFalse(row["分級"] or row["順位"])
            row.update(分級="P2", 順位=str(i))
        self.assertIsNone(evaluate(external=ratings(rows))["baseline"]["recall"])
        for invalid in (rows[:-1], rows + rows[:1], [{**rows[0], "順位": "2"}, *rows[1:]],
                        [{**rows[0], "KEV": "篡改"}, *rows[1:]]):
            with self.assertRaises(ValueError):
                ratings(invalid)

    def test_reference(self):
        source = (FIXTURES / "precision-reference.csv").read_text(encoding="utf-8").encode()
        self.assertEqual(hashlib.sha256(source).hexdigest(),
                         "dac9e38bea2b1e771be2e7f7084a8620bfed539a1b12fabb3a12eda8a3b6d3da")
        expected = json.loads((FIXTURES / "precision-results.json").read_text(encoding="utf-8"))
        self.assertEqual(evaluate(), expected["all"])
        self.assertEqual(evaluate(True), expected["subset"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--blind", type=Path)
    group.add_argument("--ratings", type=Path)
    args = parser.parse_args()
    if args.blind:
        cases = worksheet()
        with args.blind.open("x", encoding="utf-8-sig", newline="") as stream:
            writer = csv.DictWriter(stream, fieldnames=list(cases[0]))
            writer.writeheader()
            writer.writerows(cases)
    elif args.ratings:
        with args.ratings.open(encoding="utf-8-sig", newline="") as stream:
            print(json.dumps(evaluate(external=ratings(csv.DictReader(stream))), indent=2))
    else:
        print(json.dumps(dict(all=evaluate(), subset=evaluate(True)), indent=2))
