"""與 scripts/source-checks.test.mjs 共用授權及輸出判定案例。"""
import copy
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "skills/shared"))
import analysis_workflow as aw  # noqa: E402


def read(path):
    return json.loads((ROOT / path).read_text(encoding="utf-8"))


CHECKS = read("tests/fixtures/source-checks.json")
SCHEMA = read("skills/shared/input-schema.json")
OUTPUT = read("skills/shared/output-schema.json")
BASE = read("tests/fixtures/full-report.json")
INPUTS = aw.load_inputs(ROOT / "examples/synthetic-org", frozenset(), SCHEMA)
BUNDLE = aw.scoring_input_bundle(INPUTS)
TABLE = aw.precomputed_scores(INPUTS, aw.load_scoring_rules())


class SourceChecks(unittest.TestCase):
    def test_authorization(self):
        for name, fields, production, ok in CHECKS["gate"]:
            with self.subTest(name=name):
                scope = copy.deepcopy(INPUTS.scope)
                scope["authorized_scope"].update(fields)
                errors = aw.authorization_problems(scope, BUNDLE["assets"], SCHEMA, production, "2026-09-09")
                self.assertEqual(not errors, ok, errors)

    def test_source(self):
        self.assertIsNone(aw.output_verdict(BASE, OUTPUT, TABLE, BUNDLE))
        for name, path, value, expected in CHECKS["output"]:
            with self.subTest(name=name):
                output = copy.deepcopy(BASE)
                parent = output
                *keys, key = [int(k) if k.isdigit() else k for k in path.split(".")]
                for k in keys:
                    parent = parent[k]
                if value == "pop":
                    parent[key].pop()
                elif value == "repeat":
                    parent[key].append(parent[key][0])
                else:
                    parent[key] = value
                verdict = aw.output_verdict(output, OUTPUT, TABLE, BUNDLE)
                self.assertEqual(verdict["kind"], "output_inconsistent")
                self.assertIn(expected, verdict["problems"])

    def test_missing_or_incomplete_topology(self):
        for topology in ({}, {"edges": BUNDLE["topology"]["edges"][1:]}):
            verdict = aw.output_verdict(BASE, OUTPUT, TABLE, dict(BUNDLE, topology=topology))
            self.assertIn("topology_mismatch", verdict["problems"])

    def test_model_cannot_supply_its_own_evidence(self):
        output = copy.deepcopy(BASE)
        output["attack_path_hypotheses"]["items"][0].update(
            status="validated-blocked", evidence=dict(authorization_reference="TEST", performed_at="2026-09-08", result="合成"))
        self.assertIn("unverified_evidence", aw.output_verdict(output, OUTPUT, TABLE, BUNDLE)["problems"])
