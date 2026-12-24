"""與 JavaScript 共用去識別化和政策案例。"""
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "skills/shared"))
import data_protection as dp  # noqa: E402


def read(name):
    return json.loads((ROOT / "tests/fixtures" / name).read_text(encoding="utf-8"))


cases = read("data-protection-cases.json")
secrets = read("secret-cases.json")


class ProtectionTest(unittest.TestCase):
    def test_six_platform_previews(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp) / "sample"
            shutil.copytree(ROOT / "examples/synthetic-org", folder)
            path = folder / "scope.json"
            scope = json.loads(path.read_text(encoding="utf-8"))
            scope["authorized_scope"]["expires_on"] = "9999-12-31"
            scope["organization"] = "PRIVATE-MARKER"
            path.write_text(json.dumps(scope), encoding="utf-8")
            reference = None
            policy = Path(tmp) / "deny.json"
            policy.write_text(json.dumps(read("transfer-policy.json")), encoding="utf-8")
            for platform in ("chatgpt", "claude", "gemini", "glm", "grok", "deepseek"):
                with self.subTest(platform=platform):
                    cmd = [sys.executable, "-X", "utf8", str(ROOT / "skills" / platform / "api-workflow.py"),
                           "--production", "--dry-run", "--input-dir", str(folder)]
                    run = subprocess.run(cmd, capture_output=True, encoding="utf-8", timeout=30, check=True)
                    self.assertNotRegex(run.stdout + run.stderr, r"PRIVATE-MARKER|vpn-gw-01|old-test\.northwind")
                    payload = json.loads(next(s for s in run.stdout.splitlines() if s.startswith('{"bundle":')))
                    self.assertEqual(len(payload["scores"]["findings"]), 14)
                    self.assertTrue(all(set(e) == {"from", "to"} for e in payload["bundle"]["topology"]["edges"]))
                    if reference is None:
                        reference = payload
                    self.assertEqual(reference, payload)
                    denied = subprocess.run(cmd + ["--transfer-policy", str(policy)],
                                            capture_output=True, encoding="utf-8", timeout=30)
                    self.assertEqual(denied.returncode, 1)
                    self.assertFalse(denied.stdout)
                    self.assertNotIn("SHA-256=", denied.stderr)

    def test_projection_allowlist(self):
        table = json.loads(json.dumps(cases["table"]))
        table["thresholds"]["extra"] = "PRIVATE"
        _, safe = dp.project(cases["bundle"], table)
        self.assertEqual(set(safe["thresholds"]), {"P1", "P2", "P3"})
        for key, value in [("score", True), ("score", float("nan")), ("priority", "PRIVATE"),
                           ("impact", {"note": "PRIVATE"}), ("likelihood", 11)]:
            modified = json.loads(json.dumps(table))
            modified["findings"][0][key] = value
            with self.subTest(key=key), self.assertRaises(ValueError):
                dp.project(cases["bundle"], modified)
        duplicate = cases["bundle"]["assets"] * 2
        with self.assertRaises(ValueError):
            dp.project({**cases["bundle"], "assets": duplicate}, None)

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

    def test_secret_values(self):
        for value in secrets["values"]["blocked"]:
            with self.subTest(value=value):
                self.assertRaises(ValueError, dp.inspect_data, {"note": value})
        for value in secrets["values"]["allowed"]:
            with self.subTest(value=value):
                dp.inspect_data({"note": value})

    def test_secret_values_in_model_reply(self):
        for value in secrets["values"]["blocked"]:
            with self.subTest(value=value):
                self.assertRaises(ValueError, dp.inspect_output, {"summary": [value]})
        for value in secrets["values"]["allowed"]:
            with self.subTest(value=value):
                dp.inspect_output({"summary": [value]})

    def test_normalize_cases(self):
        # 與 assets/demo.js 的 normalizeText 共用（scripts/export-privacy.test.mjs）
        for text, expected in read("normalize-cases.json")["cases"]:
            with self.subTest(text=text):
                self.assertEqual(dp.normalize(text), expected)

    def test_model_reply_cases(self):
        replies = read("unsafe-output.json")
        for value in replies["unsafe"]:
            with self.subTest(value=value):
                self.assertRaises(ValueError, dp.inspect_output, {"t": value})
        for value in replies["safe"]:
            with self.subTest(value=value):
                dp.inspect_output({"t": value})

    def test_secret_field_names(self):
        for field in secrets["fields"]["blocked"]:
            with self.subTest(field=field):
                self.assertRaises(ValueError, dp.inspect_data, {field: "x"})
        for field in secrets["fields"]["allowed"]:
            with self.subTest(field=field):
                dp.inspect_data({field: "x"})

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
        # 裝飾器清空了環境：放行案例不受開發者本機的代理設定影響。
        dp.check_policy(policy, "openai")
        for key in policy:
            with self.assertRaises(ValueError):
                dp.check_policy({**policy, key: None}, "openai")
        with patch.dict("os.environ", OPENAI_BASE_URL="https://example.org"), self.assertRaises(ValueError):
            dp.check_policy(policy, "openai")
        for name in ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "GRPC_PROXY", "SSL_CERT_FILE", "SSL_CERT_DIR",
                     "REQUESTS_CA_BUNDLE", "CURL_CA_BUNDLE", "GRPC_DEFAULT_SSL_ROOTS_FILE_PATH"]:
            for key in (name, name.lower()):
                with self.subTest(key=key), patch.dict("os.environ", {key: "/tmp/x"}), \
                        self.assertRaisesRegex(ValueError, "^正式模式不接受代理或憑證覆寫$"):
                    dp.check_policy(policy, "openai")
        # 空值等同沒設（跟端點覆寫的判定一致），NO_PROXY 只縮小代理範圍：兩者都放行。
        with patch.dict("os.environ", HTTPS_PROXY="", NO_PROXY="localhost", no_proxy="localhost"):
            dp.check_policy(policy, "openai")
        for value in cases["denied"] + [json.loads("[" * 25 + "0" + "]" * 25)]:
            with self.assertRaises(ValueError):
                dp.inspect_data(value)
