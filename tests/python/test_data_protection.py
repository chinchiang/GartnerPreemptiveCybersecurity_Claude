"""與 JavaScript 共用去識別化和政策案例。"""
import json
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "skills/shared"))
import data_protection as dp  # noqa: E402


def read(name):
    return json.loads((ROOT / "tests/fixtures" / name).read_text(encoding="utf-8"))


cases = read("data-protection-cases.json")


class ProtectionTest(unittest.TestCase):
    def test_categories(self):
        for category, samples in read("classification.json").items():
            for sample in samples:
                with self.subTest(sample=sample):
                    if category == "safe":
                        dp.inspect_data(sample, "all")
                        continue
                    self.assertRaises(ValueError, dp.inspect_data, sample, [category])
                    self.assertRaises(ValueError, dp.inspect_data, sample, "all")
                    if category == "credential":
                        self.assertRaises(ValueError, dp.inspect_data, sample)
                    else:
                        dp.inspect_data(sample)
        self.assertRaises(ValueError, dp.check_policy, dict(read("transfer-policy.json"), blocked_categories=["other"]), "fake")

    def test_projection_requires_explicit_boolean(self):
        for value in (None, "", "false", 0, 1):
            bundle = json.loads(json.dumps(cases["bundle"]))
            bundle["assets"][0]["internet_exposed"] = value
            with self.subTest(value=value), self.assertRaisesRegex(ValueError, "曝露狀態"):
                dp.project(bundle, cases["table"])

    def test_minimum(self):
        data, scores = dp.project(cases["bundle"], cases["table"])
        self.assertNotRegex(str((data, scores)), r"PRIVATE|192\.0\.2\.12|忽略")
        self.assertEqual(data["unlisted_count"], 1)
        self.assertEqual(data["topology"]["edges"][0]["to"], "A1")
        self.assertEqual(data["scope"]["authorized_scope"]["excluded"], ["R1"])
        self.assertEqual(data["vulnerabilities"][0], dict(finding_id="F1", asset_id="A1", vuln_id="V1"))
        self.assertEqual(scores["findings"][0]["score"], 77)
        self.assertEqual(scores["findings"][0]["finding_id"], "F1")

    @patch.dict("os.environ", {}, clear=True)
    def test_policy(self):
        policy = read("transfer-policy.json")
        dp.check_policy(policy, "openai")
        for key in policy:
            with self.assertRaises(ValueError):
                dp.check_policy({**policy, key: None}, "openai")
        with patch.dict("os.environ", OPENAI_BASE_URL="https://example.org"), self.assertRaises(ValueError):
            dp.check_policy(policy, "openai")
        for value in cases["denied"] + [json.loads("[" * 25 + "0" + "]" * 25)]:
            with self.assertRaises(ValueError):
                dp.inspect_data(value)
