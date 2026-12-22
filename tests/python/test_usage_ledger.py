"""使用真的 SQLite 檔案與彼此獨立的 Python 程序，模型全程離線。"""
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import time
from types import SimpleNamespace
import unittest
from unittest.mock import patch
import uuid

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "skills/shared"))
import usage_ledger as ledger  # noqa: E402


class AcceptanceUsageTest(unittest.TestCase):
    def test_measured_and_unknown(self):
        import analysis_workflow as aw
        args = SimpleNamespace(max_tokens=16000)
        known = SimpleNamespace(usage=SimpleNamespace(input_tokens=32, output_tokens=8, total_tokens=40))
        self.assertEqual(ledger.measured_tokens(known), {"input": 32, "output": 8})
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "summary"
            with patch.dict(os.environ, {"PEA_ACCEPTANCE": "1", "GITHUB_STEP_SUMMARY": str(path)}):
                aw.record_usage(args, "report", known)
                known.usage.total_tokens = 39
                aw.record_usage(args, "json", known)
                with self.assertRaises(aw.Abort):
                    aw.record_usage(args, "json", SimpleNamespace(usage=SimpleNamespace(
                        input_tokens=5, output_tokens=16001)))
            lines = path.read_text(encoding="utf-8").splitlines()
            self.assertEqual(len(lines), 2)
            self.assertIn("輸入 32，輸出 8", lines[0])
            self.assertIn("未知", lines[1])


class LedgerTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = str(Path(temp.name) / "jobs.db")
        self.policy = json.loads((ROOT / "tests/fixtures/usage-policy.json").read_text(encoding="utf-8"))
        self.args = SimpleNamespace(model="fake-1", dry_run=False)
        env = patch.dict(os.environ, USAGE_DB=self.path, USAGE_POLICY=json.dumps(self.policy), SERVICE_SUBJECT="test")
        env.start()
        self.addCleanup(env.stop)
        self.plan = ledger.load_policy("fake", self.args)
        self.approve()

    def test_policy_events(self):
        os.environ["SERVICE_SUBJECT"] = "PRIVATE-SUBJECT"
        ledger.maintain()
        for value in ["PRIVATE-ONE", "PRIVATE-ONE", "PRIVATE-TWO"]:
            ledger.policy_event({"value": value})
        with sqlite3.connect(self.path) as db:
            entries = db.execute("SELECT entry FROM audit").fetchall()
        db.close()
        self.assertEqual([json.loads(s)["event"] for s, in entries], ["policy_change"] * 2)
        self.assertNotIn("PRIVATE", str(entries))

    @unittest.skipUnless(os.name == "posix", "需要 POSIX 權限")
    def test_reject_group_writable_reports_even_in_preview(self):
        root = Path(self.path).parent / "reports"
        root.mkdir(mode=0o700)
        root.chmod(0o770)
        with patch.dict(os.environ, MANAGED_REPORT_DIR=str(root)):
            with self.assertRaisesRegex(ValueError, "只允許服務帳號"):
                ledger.maintain(preview=True)

    def test_retention(self):
        root = Path(self.path).parent / "reports"
        root.mkdir(mode=0o700)
        os.environ["MANAGED_REPORT_DIR"] = str(root)
        self.assertRaises(ValueError, ledger.maintain, root.parent)
        ledger.maintain()
        original = root.parent / "original.json"
        original.write_bytes(b"data")
        untouched = root / ("a" * 32 + ".json")
        untouched.write_bytes(b"data")
        report = ledger.publish_managed(b"data")
        edited = ledger.publish_managed(b"data")
        edited.write_bytes(b"edited")
        linked = ledger.publish_managed(b"data")
        linked.unlink()
        if os.name != "nt":
            linked.symlink_to(original)
        ledger.audit("preview")
        with sqlite3.connect(self.path) as db:
            db.execute("UPDATE managed SET at=0")
            db.execute("UPDATE audit SET at=0")
        db.close()
        with patch.dict(os.environ, RETENTION_POLICY='{"reports":1,"audit":1,"hold":true}'):
            ledger.maintain()
            self.assertTrue(report.exists())
        ledger.maintain()
        self.assertFalse(report.exists())
        self.assertEqual(edited.read_bytes(), b"edited")
        self.assertEqual(original.read_bytes(), b"data")
        self.assertEqual(untouched.read_bytes(), b"data")
        if os.name != "nt":
            self.assertTrue(linked.is_symlink())
        with sqlite3.connect(self.path) as db:
            self.assertEqual(db.execute("SELECT count(*) FROM audit WHERE at=0").fetchone()[0], 0)
        db.close()
        os.environ["RETENTION_POLICY"] = '{"reports":0,"audit":1,"hold":false}'
        self.assertRaises(ValueError, ledger.maintain)

    def approve(self, **fields):
        now = time.time_ns() // 1000000
        record = dict(approval_id=uuid.uuid4().hex, subject="test", approved_by="review",
                      provider="fake", model="fake-1", policy_version="v1", request_hash="hash",
                      issued_at=now, expires_at=now + 900000, status="approved")
        record.update(fields)
        os.environ["TRANSFER_APPROVAL"] = json.dumps(record)

    def test_cross_process(self):
        code = """
from types import SimpleNamespace
import usage_ledger as ledger
import sqlite3
args = SimpleNamespace(model="fake-1", dry_run=False)
try:
    with ledger.reserve(args, ledger.load_policy("fake", args), "hash"):
        print("accepted")
except sqlite3.IntegrityError:
    print("denied")
"""
        children = [subprocess.Popen([sys.executable, "-c", code], stdout=subprocess.PIPE,
                                     cwd=ROOT / "skills/shared") for _ in range(5)]
        outputs = [child.communicate(timeout=20)[0].strip() for child in children]
        self.assertEqual(outputs.count(b"accepted"), 1)
        self.assertEqual(outputs.count(b"denied"), 4)

    def test_local_report_reserves_and_settles_only_json(self):
        self.args.local_report = True
        plan = ledger.load_policy("fake", self.args)
        plan["policy"]["day_budget"] = 124000
        with ledger.reserve(self.args, plan, "hash"):
            ledger.record_usage(self.args, "json", SimpleNamespace(usage=SimpleNamespace(input_tokens=7, output_tokens=2)))
        db = sqlite3.connect(self.path)
        self.addCleanup(db.close)
        self.assertEqual(db.execute("SELECT cost, lease FROM jobs").fetchone(), (13, 0))

    def test_cost_and_lease(self):
        self.plan["policy"].update(concurrent=1, day_budget=300000)
        with ledger.reserve(self.args, self.plan, "hash") as warning:
            self.assertTrue(warning)
            self.approve()
            with self.assertRaises(ValueError), ledger.reserve(self.args, self.plan, "hash"):
                self.fail()
            ledger.record_usage(self.args, "report", SimpleNamespace(usage=SimpleNamespace(input_tokens=7, output_tokens=2)))
            ledger.record_usage(self.args, "json", SimpleNamespace(usage=None))
        db = sqlite3.connect(self.path)
        self.addCleanup(db.close)
        self.assertEqual(db.execute("SELECT cost, lease FROM jobs").fetchone(), (124013, 0))
        self.assertEqual(json.loads(db.execute("SELECT usage FROM jobs").fetchone()[0]),
                         {"report": {"input": 7, "output": 2}})
        with self.assertRaises(ValueError), ledger.reserve(self.args, self.plan, "hash"):
            self.fail()

    def test_approval(self):
        for fields in [dict(subject="other"), dict(approved_by="test"), dict(policy_version="other"),
                       dict(expires_at=1), dict(status="revoked"), dict(provider="other"), dict(request_hash="other")]:
            self.approve(**fields)
            with self.assertRaises(ValueError), ledger.reserve(self.args, self.plan, "hash"):
                self.fail()
        self.approve()
        with self.assertRaises(RuntimeError), ledger.reserve(self.args, self.plan, "hash"):
            raise RuntimeError("模擬逾時")
        with self.assertRaises(sqlite3.IntegrityError), ledger.reserve(self.args, self.plan, "hash"):
            self.fail()

    def test_daily_monthly_and_rate(self):
        # 一次分析預留兩段，每段 124000 奈美元。
        for name, limit in [("month_budget", 248000), ("day_budget", 248000),
                            ("service_minute", 1), ("global_minute", 1), ("org_minute", 1), ("service_day", 1)]:
            with self.subTest(name=name), patch.dict(os.environ, USAGE_DB=self.path + name), \
                    patch.dict(self.plan["policy"], {name: limit}):
                self.approve()
                with ledger.reserve(self.args, self.plan, "hash"):
                    pass
                self.approve()
                with self.assertRaises(ValueError), ledger.reserve(self.args, self.plan, "hash"):
                    self.fail()

    def test_policy(self):
        self.assertEqual(self.plan["hold"], 124000)
        with self.assertRaises(ValueError):
            ledger.load_policy("unknown", self.args)
        for change in [dict(day_budget=True), dict(input_limit=0), dict(prices=[]),
                       dict(prices=self.policy["prices"] * 2)]:
            os.environ["USAGE_POLICY"] = json.dumps({**self.policy, **change})
            with self.assertRaises(ValueError):
                ledger.load_policy("fake", self.args)
        self.args.ledger = self.plan
        with self.assertRaises(ValueError):
            ledger.check_size(self.args, ["字" * 50000])
