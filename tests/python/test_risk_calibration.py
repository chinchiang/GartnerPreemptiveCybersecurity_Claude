"""120 組合成案例。固定算式答案和情境分級各自核對，不拿情境分級當作實際事故率。"""
import csv
from decimal import Decimal as D, ROUND_HALF_UP
import json
import subprocess
import unittest

from test_score_audit import aw, labels, sample, FIXTURES, MODES, PROGRAM, ROOT


def records(name):
    with (FIXTURES / ("calibration-" + name + ".csv")).open(encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


def grade(n, mode):
    levels = {"strict": (50, 30, 15), "balanced": (60, 40, 20), "tolerant": (70, 50, 25)}
    return "P" + str(1 + sum(n < limit for limit in levels[mode]))


def score(raw, impact):
    return float((min(D(10), max(D(0), raw))*impact).quantize(D("0.1"), rounding=ROUND_HALF_UP))


def build(include_holdout):
    rows = labels()
    new = {}
    controls, intel = [], []
    signals = records("signals")
    for p in records("profiles"):
        if p["split"] == "holdout" and not include_holdout:
            continue
        for signal, target in zip(signals, p["priorities"], strict=True):
            key = "Z" + p["group"] + signal["case"]
            state = p["effectiveness"]
            covered = state in ("deployed", "verified")
            exposure = 3 * int(p["external"])
            impact = D("1.4")*int(p["criticality"]) + dict(Restricted=3, Confidential=2, Internal=1, Public=0)[p["classification"]]
            raw = exposure + D(signal["points"]) - (D(".48") if covered else 0)
            combined = exposure + D(signal["strongest"]) - (D(".48") if state == "verified" else 0)
            expected = score(raw, impact)
            new[key] = (p["split"], "P"+target, score(combined, impact), state)
            rows.append(dict(id=key, criticality=int(p["criticality"]), classification=p["classification"],
                             exposed=bool(exposure), public=signal["public"] == "1", kev=signal["kev"] == "1",
                             epss=float(signal["epss"]), cvss=0, score=expected,
                             **{mode: grade(expected, mode) for mode in MODES}))
            controls.append(dict(control_id=key, name=key, coverage_assets=[key], gaps=[], maturity="managed",
                                 mode="preventive", effectiveness=state, assessed_on="2026-09-08"))
            if signal["intel"] == "1":
                intel.append(key)
    data = sample(rows)
    data["controls"] = dict(controls=controls)
    data["threatIntel"] = dict(actors=[dict(name="合成", confidence="high", exploits_vuln_ids=intel)])
    return data, sorted(rows, key=lambda x: (-x["score"], x["id"])), new


def site_review(data, mode):
    return json.loads(subprocess.check_output(["node", "--input-type=module", "-e", PROGRAM, mode],
                      cwd=ROOT, input=json.dumps(data).encode(), timeout=30))


def metrics(ordered, audit, new, split):
    ids = [key for key, (s, *_) in new.items() if s == split]
    baseline = {r["id"]: r["score"] for r in ordered}
    trial = {r["finding_id"]: r["stability"]["combined"] for r in audit}
    result = {}
    for label, scores in (("baseline", baseline), ("combined", trial)):
        matrix = [[0]*4 for _ in range(4)]
        errors = []
        for key in ids:
            expected = new[key][1]
            actual = grade(scores[key], "balanced")
            matrix[int(expected[1])-1][int(actual[1])-1] += 1
            if actual != expected:
                errors.append(key)
        result[label] = dict(matrix=matrix, differences=errors)
    for count in (5, 10):
        def top(scores):
            return sorted(ids, key=lambda k: (-scores[k], k))[:count]
        result[str(count)] = dict(before=top(baseline), after=top(trial))
    return result


class Calibration(unittest.TestCase):
    def compare(self, holdout):
        data, ordered, new = build(holdout)
        self.assertEqual(len({r["id"] for r in ordered}), 120 if holdout else 90)
        for mode in MODES:
            site = site_review(data, mode)
            local = aw._review_basis(data, risk_appetite=mode)[0]
            audit = local["score_audit"]["rows"]
            expected = [[r["id"], r["score"], r[mode]] for r in ordered]
            self.assertEqual(site["scores"], expected)
            self.assertEqual(site["score_audit"], local["score_audit"])
            self.assertEqual(expected, [[f["finding_id"], f["score"], f["priority"]]
                                        for f in aw.score_findings(data, risk_appetite=mode)])
            reverse = {**data, "assets": data["assets"][::-1], "vulnerabilities": data["vulnerabilities"][::-1],
                       "controls": {"controls": data["controls"]["controls"][::-1]}}
            self.assertEqual(site_review(reverse, mode)["score_audit"], local["score_audit"])
            self.assertEqual(aw._review_basis(reverse, risk_appetite=mode)[0]["score_audit"], local["score_audit"])
            for row, answer in zip(audit, ordered, strict=True):
                key, t = row["finding_id"], row["stability"]
                self.assertEqual(row["rank"], 1+sum(x["score"] > answer["score"] for x in ordered))
                self.assertEqual(t["rank"], 1+sum(x["stability"]["combined"] > t["combined"] for x in audit))
                self.assertEqual(t["priority"], grade(t["combined"], mode))
                if key in new:
                    self.assertEqual(t["combined"], new[key][2], key)
                    self.assertEqual(row["control_basis"], {new[key][3]: 1})
            if mode == "balanced" and holdout:
                self.assertEqual(sum(s == "holdout" for s, *_ in new.values()), 30)

    def test_development(self):
        self.compare(False)

    def test_holdout(self):
        self.compare(True)

    def test_effectiveness(self):
        data, _, _ = build(False)
        c = data["controls"]["controls"][0]
        for changes, expected in [({}, "verified"), (dict(assessed_on="2026-06-10"), "verified"),
                                  (dict(assessed_on="2026-06-09"), "unknown"),
                                  (dict(assessed_on="2026-09-09"), "unknown"),
                                  (dict(assessed_on=None), "unknown"), (dict(mode="detect_only"), "unknown"),
                                  (dict(gaps=["ZA1"]), "unknown"), (dict(maturity="none"), "unknown"),
                                  (dict(effectiveness="partial"), "partial")]:
            control = {**c, **changes}
            data["controls"]["controls"] = [control, control]
            result = site_review(data, "balanced")["score_audit"]
            self.assertEqual(result, aw._review_basis(data)[0]["score_audit"])
            row = next(r for r in result["rows"] if r["finding_id"] == "ZA1")
            self.assertEqual(row["control_basis"], {expected: 1})
            self.assertEqual(row["inputs"]["controls"], int(expected == "verified"))


if __name__ == "__main__":
    data, ordered, new = build(True)
    audit = aw._review_basis(data)[0]["score_audit"]["rows"]
    print(json.dumps({split: metrics(ordered, audit, new, split) for split in ("dev", "holdout")}, indent=2))
