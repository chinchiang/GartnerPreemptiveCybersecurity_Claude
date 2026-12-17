"""正式外傳的日期、供應商、稽核與獨立核准。全部使用本機合成資料。"""
import base64
from datetime import date
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "skills/shared"))
import data_protection as dp
import usage_ledger as ledger


class ReleaseControls(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.db = self.root / "usage.db"
        env = patch.dict(os.environ, {"USAGE_DB": str(self.db)})
        env.start()
        self.addCleanup(env.stop)

    def test_processing(self):
        day = "2026-10-10"
        review = dict(provider="gemini", route="native", contract="DPA-1", region="TW", training=False,
                      reviewed_on=day, valid_until=day, allow_conversation_state=True,
                      max_retention_days=30, provider_retention_days=30)
        inputs = SimpleNamespace(files=[{"name": "assets.csv"}],
                                 scope=dict(analysis_date=day, authorized_scope=dict(expires_on=day)))
        def check(changes, dates=None, compat=False):
            freshness = dict(observed_on={"assets.csv": day} if dates is None else dates, max_age_days=1)
            dp.check_processing(dict(processing={**review, **changes}, freshness=freshness),
                                "gemini", SimpleNamespace(compat=compat), inputs, date.fromisoformat(day))
        check({})
        check(dict(route="compat", allow_conversation_state=False), compat=True)
        for bad in [dict(provider="other"), dict(route="compat"), dict(training=True),
                    dict(region="unknown"), dict(contract=""), dict(valid_until="2026-10-09"),
                    dict(reviewed_on="2026-10-11"), dict(allow_conversation_state=False),
                    dict(provider_retention_days=0), dict(provider_retention_days=31),
                    dict(max_retention_days=True)]:
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                check(bad)
        check({}, {"assets.csv": "2026-10-09"})
        for dates in [{}, {"assets.csv": "2026-10-08"}, {"assets.csv": "2026-10-11"},
                      {"assets.csv": day, "other": day}, {"assets.csv": "2026-02-30"}]:
            self.assertRaises(ValueError, check, {}, dates)
        inputs.scope["analysis_date"] = "2026-10-01"
        self.assertRaises(ValueError, check, {})

    @unittest.skipUnless(os.name == "posix", "POSIX 權限")
    def test_private_files(self):
        ledger.maintain()
        self.assertEqual(self.db.stat().st_mode & 0o077, 0)
        self.db.chmod(0o644)
        self.assertRaises(ValueError, ledger.maintain)
        self.db.chmod(0o600)
        other = self.root / "link"
        other.symlink_to(self.db)
        with patch.dict(os.environ, USAGE_DB=str(other)):
            self.assertRaises(ValueError, ledger.maintain)
        other.unlink()
        os.link(self.db, other)
        self.assertRaises(ValueError, ledger.maintain)
        other.unlink()
        self.assertRaises(ValueError, ledger.maintain, self.root)
        self.root.chmod(0o755)
        self.assertRaises(ValueError, ledger.maintain)

    def test_audit_changes(self):
        for name in ("start", "reserve", "settle"):
            ledger.audit(name)
        db = sqlite3.connect(self.db)
        self.addCleanup(db.close)
        digest = ledger.verify_audit(db)
        ledger.verify_audit(db, digest)
        for sql in ("DELETE FROM audit WHERE rowid=1", "DELETE FROM audit WHERE rowid=3",
                    "UPDATE audit SET entry=replace(entry,'reserve','changed') WHERE rowid=2"):
            db.execute(sql)
            self.assertRaises(ValueError, ledger.verify_audit, db, digest)
            db.rollback()

    def test_required_signature_cannot_be_omitted(self):
        policy = json.loads((ROOT / "tests/fixtures/usage-policy.json").read_text())
        with patch.dict(os.environ, USAGE_POLICY=json.dumps(dict(policy, require_signed_approval=True)),
                        APPROVAL_PUBLIC_KEY=""):
            self.assertRaises(ValueError, ledger.load_policy, "fake", SimpleNamespace(dry_run=False, model="fake-1"))

    @unittest.skipUnless(shutil.which("openssl"), "需 OpenSSL 3")
    def test_approval_signature(self):
        def openssl(*args):
            return subprocess.check_output(["openssl", *args], cwd=self.root)
        raw = '{"approved_by":"independent"}'
        (self.root / "approval").write_text(raw)
        openssl("genpkey", "-algorithm", "ED25519", "-out", "private")
        pub = openssl("pkey", "-in", "private", "-pubout", "-outform", "DER")
        signature = openssl("pkeyutl", "-sign", "-rawin", "-inkey", "private", "-in", "approval")
        with patch.dict(os.environ, APPROVAL_PUBLIC_KEY=base64.b64encode(pub).decode(),
                        APPROVAL_SIGNATURE=base64.b64encode(signature).decode(), TRANSFER_APPROVAL=raw):
            self.assertEqual(ledger._approval(), json.loads(raw))
            os.environ["TRANSFER_APPROVAL"] = raw + " "
            self.assertRaises(ValueError, ledger._approval)
            del os.environ["APPROVAL_SIGNATURE"]
            self.assertRaises(ValueError, ledger._approval)
