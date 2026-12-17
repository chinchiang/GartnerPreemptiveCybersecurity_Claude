"""正式 API 腳本的單機用量帳本。資料庫路徑與服務身分由執行環境提供。"""
from contextlib import closing, contextmanager
import json
import os
from pathlib import Path
import re
import sqlite3
import hashlib
import sys
import tempfile
import uuid
import time


def _positive(n):
    return type(n) is int and 0 < n <= 2**53 - 1


def _label(s):
    return isinstance(s, str) and 0 < len(s) <= 128 and s.strip() == s


def load_policy(provider, args):
    raw = os.environ.get("USAGE_POLICY")
    if not raw and args.dry_run:
        return None
    p = json.loads(raw or "{}")
    if not _label(p.get("version")) or not _label(p.get("organization")):
        raise ValueError("用量政策不合格")
    for key in ("service_minute", "org_minute", "global_minute", "service_day", "concurrent",
                "input_limit", "output_limit", "day_budget", "month_budget", "warn_percent"):
        if not _positive(p[key]):
            raise ValueError("用量限制不合格")
    [rate] = [r for r in p["prices"] if r["provider"] == provider and r["model"] == args.model]
    cap = getattr(args, "max_tokens", p["output_limit"])
    if (not _positive(rate["input"]) or not _positive(rate["output"]) or p["warn_percent"] > 100
            or not _positive(cap) or cap > p["output_limit"]):
        raise ValueError("費率或輸出上限不合格")
    hold = rate["input"] * p["input_limit"] + rate["output"] * cap
    if not _positive(2 * hold):
        raise ValueError("預算超出範圍")
    return dict(policy=p, rate=rate, hold=hold, cap=cap)


def _connect():
    path = Path(os.environ["USAGE_DB"])
    if not path.is_absolute():
        raise ValueError("帳本須使用絕對路徑")
    return sqlite3.connect(path, timeout=5, isolation_level=None)


def retention():
    r = json.loads(os.environ.get("RETENTION_POLICY", '{"reports":30,"audit":180,"hold":false}'))
    if (not isinstance(r, dict) or set(r) != {"reports", "audit", "hold"} or type(r["hold"]) is not bool
            or not all(_positive(r[k]) and r[k] <= 3650 for k in ("reports", "audit"))):
        raise ValueError("保存政策不合格")
    return r


def audit(event, amount=None):
    actor = hashlib.sha256(os.environ.get("SERVICE_SUBJECT", "").encode()).hexdigest()
    now = time.time_ns() // 1000000
    line = json.dumps(dict(event=event, actor=actor, at=now, amount=amount))
    print(line, file=sys.stderr)
    if "USAGE_DB" in os.environ:
        with closing(_connect()) as db:
            db.execute("CREATE TABLE IF NOT EXISTS audit(at INTEGER, entry TEXT)")
            db.execute("INSERT INTO audit VALUES(?,?)", (now, line))


def policy_event(policy):
    if "USAGE_DB" not in os.environ:
        return
    data = json.dumps([policy, os.environ.get("USAGE_POLICY"), retention()], sort_keys=True)
    fingerprint = hashlib.sha256(data.encode()).hexdigest()
    with closing(_connect()) as db:
        db.execute("BEGIN IMMEDIATE")
        db.execute("CREATE TABLE IF NOT EXISTS configuration(id INTEGER PRIMARY KEY, fingerprint TEXT)")
        if db.execute("SELECT fingerprint FROM configuration WHERE id=1").fetchone() == (fingerprint,):
            return
        db.execute("INSERT OR REPLACE INTO configuration VALUES(1,?)", (fingerprint,))
        db.commit()
    audit("policy_change")


def _root():
    root = Path(os.environ["MANAGED_REPORT_DIR"])
    if not root.is_absolute() or root.resolve() != root or not root.is_dir() or root == root.parent:
        raise ValueError("受管目錄不合格")
    return root


def maintain(input_dir=None, *, preview=False):
    r = retention()
    root = _root() if "MANAGED_REPORT_DIR" in os.environ else None
    if root and input_dir and (root == input_dir.resolve() or root in input_dir.resolve().parents
                               or input_dir.resolve() in root.parents):
        raise ValueError("輸入與受管目錄須分開")
    if "USAGE_DB" not in os.environ:
        if root:
            raise ValueError("受管目錄需要帳本")
        return
    if preview:
        if not Path(os.environ["USAGE_DB"]).is_absolute():
            raise ValueError("帳本須使用絕對路徑")
        return
    now = time.time_ns() // 1000000
    deleted = 0
    with closing(_connect()) as db:
        db.execute("BEGIN IMMEDIATE")
        db.execute("CREATE TABLE IF NOT EXISTS managed(id TEXT PRIMARY KEY, directory TEXT, at INTEGER, checksum TEXT)")
        db.execute("CREATE TABLE IF NOT EXISTS audit(at INTEGER, entry TEXT)")
        if not r["hold"]:
            deleted = db.execute("DELETE FROM audit WHERE at<=?", (now - r["audit"] * 86400000,)).rowcount
            if root:
                rows = db.execute("SELECT id,checksum FROM managed WHERE directory=? AND at<=?",
                                  (str(root), now - r["reports"] * 86400000)).fetchall()
                for key, checksum in rows:
                    if not re.fullmatch(r"[a-f0-9]{32}", key):
                        continue
                    path = root / (key + ".json")
                    if path.is_symlink() or not path.is_file() or path.stat().st_size > 8 * 1024 * 1024:
                        continue
                    if hashlib.sha256(path.read_bytes()).hexdigest() != checksum:
                        continue
                    path.unlink()
                    db.execute("DELETE FROM managed WHERE id=?", (key,))
                    deleted += 1
        db.commit()
    if deleted:
        audit("purge", deleted)


def publish_managed(payload):
    if len(payload) > 8 * 1024 * 1024:
        raise ValueError("受管報告過大")
    root = _root()
    key = uuid.uuid4().hex
    path = root / (key + ".json")
    with closing(_connect()) as db:
        db.execute("BEGIN IMMEDIATE")
        db.execute("INSERT INTO managed VALUES(?,?,?,?)",
                   (key, str(root), time.time_ns() // 1000000, hashlib.sha256(payload).hexdigest()))
        file = tempfile.NamedTemporaryFile(dir=root, delete=False)
        try:
            with file:
                file.write(payload)
            os.link(file.name, path)
            try:
                db.commit()
            except sqlite3.Error:
                path.unlink()
                raise
        finally:
            Path(file.name).unlink(missing_ok=True)
    return path


def _reserve(db, plan, request_hash, now):
    p, rate = plan["policy"], plan["rate"]
    a = json.loads(os.environ["TRANSFER_APPROVAL"])
    subject = os.environ["SERVICE_SUBJECT"]
    if not (isinstance(a, dict) and len(a) == 10 and _label(subject) and a["subject"] == subject
            and _label(a["approved_by"]) and a["approved_by"] != subject
            and isinstance(a["approval_id"], str) and re.fullmatch(r"[a-zA-Z0-9_-]{16,96}", a["approval_id"])
            and a["request_hash"] == request_hash and a["provider"] == rate["provider"] and a["model"] == rate["model"]
            and a["policy_version"] == p["version"] and _positive(a["issued_at"]) and _positive(a["expires_at"])
            and a["issued_at"] <= now < a["expires_at"] <= a["issued_at"] + 900000):
        raise ValueError("核准不合格")
    db.execute("""CREATE TABLE IF NOT EXISTS jobs (
        id TEXT PRIMARY KEY, at INTEGER, subject TEXT, org TEXT, lease INTEGER, cost INTEGER, approval TEXT,
        status TEXT, consumed_at INTEGER, usage TEXT)""")
    db.execute("DELETE FROM jobs WHERE at <= ?", (now - 32 * 86400000,))
    if a["status"] == "revoked":
        db.execute("INSERT OR IGNORE INTO jobs VALUES(?,?,?,?,0,0,?,'revoked',NULL,NULL)",
                   (a["approval_id"], now, subject, p["organization"], json.dumps(a)))
        db.commit()
        audit("revoke")
        raise ValueError("已撤銷")
    if a["status"] != "approved":
        raise ValueError("未核准")

    def total(query, *params):
        return db.execute(query, params).fetchone()[0] or 0

    day = now // 86400000 * 86400000
    month = day - (time.gmtime(now // 1000).tm_mday - 1) * 86400000
    if (total("SELECT count(*) FROM jobs WHERE lease>?", now) >= p["concurrent"]
            or total("SELECT count(*) FROM jobs WHERE at>=? AND subject=? AND status='consumed'", day, subject) >= p["service_day"]):
        raise ValueError("請求超限")
    for clause, limit, values in [("", "global_minute", ()), (" AND subject=?", "service_minute", (subject,)),
                                  (" AND org=?", "org_minute", (p["organization"],))]:
        if total("SELECT count(*) FROM jobs WHERE at>?" + clause, now - 60000, *values) >= p[limit]:
            raise ValueError("請求超限")
    hold = 2 * plan["hold"]
    warning = False
    for start, limit in [(day, "day_budget"), (month, "month_budget")]:
        cost = total("SELECT sum(cost) FROM jobs WHERE at>=?", start) + hold
        if cost > p[limit]:
            raise ValueError("預算超限")
        warning |= cost * 100 >= p[limit] * p["warn_percent"]
    db.execute("INSERT INTO jobs VALUES(?,?,?,?,?,?,?,'consumed',?,NULL)",
               (a["approval_id"], now, subject, p["organization"], now + 3600000, hold, json.dumps(a), now))
    return a["approval_id"], warning


@contextmanager
def reserve(args, plan, request_hash):
    with closing(_connect()) as db:
        db.execute("BEGIN IMMEDIATE")
        key, warning = _reserve(db, plan, request_hash, time.time_ns() // 1000000)
        db.commit()
        args.ledger = plan
        args.stage_costs = {}
        args.stage_usage = {}
        try:
            audit("reserve_warning" if warning else "reserve", 2 * plan["hold"])
            yield warning
        finally:
            amount = sum(args.stage_costs.get(stage, plan["hold"]) for stage in ("report", "json"))
            db.execute("UPDATE jobs SET cost=?, lease=0, usage=? WHERE id=?",
                       (amount, json.dumps(args.stage_usage), key))
            audit("settle", amount)


def record_usage(args, stage, reply):
    if not hasattr(args, "ledger"):
        return
    u = getattr(reply, "usage", None)
    if not u or getattr(u, "cache_creation_input_tokens", 0) or getattr(u, "cache_read_input_tokens", 0):
        return
    incoming = getattr(u, "input_tokens", None) or getattr(u, "prompt_tokens", None)
    outgoing = getattr(u, "output_tokens", None) or getattr(u, "completion_tokens", None)
    if hasattr(u, "total_input_tokens"):
        incoming = u.total_input_tokens
        output, thought = getattr(u, "total_output_tokens", None), getattr(u, "total_thought_tokens", None)
        if not _positive(output) or type(thought) is not int or thought < 0:
            return
        outgoing = output + thought
    if _positive(incoming) and _positive(outgoing) and getattr(u, "total_tokens", incoming + outgoing) == incoming + outgoing:
        rate = args.ledger["rate"]
        args.stage_usage[stage] = {"input": incoming, "output": outgoing}
        args.stage_costs[stage] = incoming * rate["input"] + outgoing * rate["output"]


def check_size(args, messages):
    if hasattr(args, "ledger") and len(json.dumps(messages, ensure_ascii=False).encode()) + 256 > args.ledger["policy"]["input_limit"]:
        raise ValueError("輸入估計超限")


if __name__ == "__main__":
    maintain()
