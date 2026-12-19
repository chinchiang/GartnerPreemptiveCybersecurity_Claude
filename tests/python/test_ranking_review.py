"""合成參照只在評分及排序完成後比對。"""
import copy
import json
import subprocess
import unittest

from ranking_review import candidate, compare, inputs, predict, rank_key
from test_score_audit import MODES, PROGRAM, ROOT

HOLDOUT = "ranking-holdout.csv"


class RankingReview(unittest.TestCase):
    def test_disagreements(self):
        result = compare(*inputs())
        rows = result["明細"]
        cases = {r["finding_id"]: r["正式差異"] for r in rows if "正式差異" in r}
        self.assertEqual(cases, {**dict.fromkeys("AF6 W6 P6 T6".split(), "誤判"),
                                 **dict.fromkeys("M4 N5 S5 AD4 AF4".split(), "漏判"),
                                 **dict.fromkeys("P4 N6 U4".split(), "嚴重漏判")})
        self.assertEqual(result["正式"]["前段重合"], {5: 2, 10: 3, 20: 12})
        self.assertEqual(result["候選"]["前段重合"], {5: 4, 10: 8, 20: 17})
        self.assertEqual({r["finding_id"] for r in rows if "候選差異" in r},
                         set("AF6 W6 P6 T6 AE5 U6 AB4 Y4 N4".split()))
        self.assertEqual(result["候選"]["recall"], 1)
        self.assertEqual(result["候選"]["precision"], 30/39)
        self.assertFalse(result["候選"]["達數值門檻"])
        self.assertEqual({r["finding_id"] for r in rows if "複核重點" in r}, cases.keys())
        self.assertEqual(next(r for r in rows if r["finding_id"] == "U4")["正式分數減平衡門檻"], -30.3)
        for row in rows:
            self.assertIn("kev", row["likelihood"])
            self.assertIn("base", row["impact"])
            self.assertLessEqual(row["正式分數"], row["候選分數"])

    def test_holdout(self):
        data, reference = inputs(HOLDOUT)
        self.assertEqual(len(reference), 36)
        self.assertTrue(reference.keys().isdisjoint(inputs()[1]))
        result = compare(data, reference)
        self.assertEqual(result["正式"]["matrix"][0][0], 5)
        self.assertEqual(result["候選"]["matrix"][0], [9, 1, 0, 0])
        self.assertEqual(result["候選"]["precision"], 9/12)
        self.assertFalse(result["候選"]["達數值門檻"])
        with self.assertRaises(ValueError):
            compare(data, {})

    def test_site_parity_and_order(self):
        for source in ("precision-reference.csv", HOLDOUT):
            data, _ = inputs(source)
            reverse = copy.deepcopy(data)
            for key in ("assets", "vulnerabilities"):
                reverse[key].reverse()
            for mode in MODES:
                rows = predict(reverse, mode)
                self.assertEqual(rows, predict(data, mode))
                if source == "precision-reference.csv":
                    self.assertEqual(rows["U4"]["候選分級"], "P2" if mode == "tolerant" else "P1")
                site = json.loads(subprocess.check_output(
                    ["node", "--input-type=module", "-e", PROGRAM, mode],
                    input=json.dumps(data).encode(), cwd=ROOT, timeout=30))
                self.assertEqual(site["scores"], [[k, r["正式分數"], r["正式分級"]] for k, r in rows.items()])
                for row in site["score_audit"]["rows"]:
                    self.assertEqual(row["inputs"], rows[row["finding_id"]]["inputs"])

    def test_bounds_missing_and_ties(self):
        facts = dict(kev=True, epss=0, consequences="511", exploit=False, intel_hits=0, criticality=1)
        self.assertEqual(candidate(0, facts)[0], 60)
        self.assertEqual(candidate(100, facts)[0], 100)
        for key in ("kev", "epss", "consequences"):
            score, reason = candidate(20, {k:v for k,v in facts.items() if k != key})
            self.assertEqual(score, 20)
            self.assertIn("待補資料", reason)
        self.assertIn("待補資料", candidate(20, dict(facts, consequences="5-1"))[1])
        row = dict(finding_id="A", inputs=facts, 候選分級="P1", 候選分數=60)
        self.assertLess(rank_key(row), rank_key(dict(row, finding_id="B")))
        self.assertLess(rank_key(dict(row, inputs=dict(facts, consequences="151"))), rank_key(row))
        self.assertLess(rank_key(dict(row, 候選分數=61)), rank_key(row))

    def test_single_signal_and_duplicates(self):
        data, _ = inputs(HOLDOUT)
        base = predict(data, "balanced")
        for collection, key, maximum in (
                ("assets", "business_criticality", 5), ("assets", "safety_impact", 5),
                ("assets", "outage_impact", 5), ("assets", "recovery_impact", 5),
                ("vulnerabilities", "kev", True), ("vulnerabilities", "epss", 1),
                ("vulnerabilities", "exploit_public", True)):
            changed = copy.deepcopy(data)
            for item in changed[collection]:
                item[key] = maximum
            for k, row in predict(changed, "balanced").items():
                for name in ("正式分數", "候選分數"):
                    self.assertTrue(base[k][name] <= row[name] <= 100)
        data["vulnerabilities"].append(data["vulnerabilities"][0])
        with self.assertRaises(ValueError):
            predict(data, "balanced")
