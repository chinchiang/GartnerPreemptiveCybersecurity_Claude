"""外傳前的政策判定與資料最小化。只有標準函式庫，不寫對照表。"""
import hashlib
import json
import os
import re

MAX_INPUT = 512 * 1024
MAX_REPLY = 1024 * 1024
SECRET = re.compile(
    r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----|(?:sk-|gh[pousr]_|github_pat_|AKIA)[a-z0-9_-]{12,}"
    r"""|\bbearer\s+\S{6,}|(?:password|passwd|passphrase|api[_-]?key|token|secret|密碼|金鑰|權杖)["']?\s*[:=：]\s*\S+""",
    re.I)
SECRET_KEY = re.compile(r"^(?:password|passwd|passphrase|api[_-]?key|(?:access|refresh|auth)?[_-]?token|"
                        r"secret|client[_-]?secret|private[_-]?key|authorization|密碼|金鑰|權杖)$", re.I)


def digest(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def synthetic(inputs, policy):
    # 只核對已載入的內容，不能再讀一次檔案或相信資料夾名稱。
    return not inputs.unparsable and all(
        digest(f["raw"]) in policy["synthetic_sha256"].get(f["name"], []) for f in inputs.files)


def inspect_data(value, depth=0):
    if depth > 24:
        raise ValueError("輸入巢狀過深")
    if isinstance(value, dict):
        for key, item in value.items():
            if not isinstance(key, str) or SECRET_KEY.fullmatch(key.strip()) or SECRET.search(key):
                raise ValueError("不安全的欄位")
            inspect_data(item, depth + 1)
    elif isinstance(value, list):
        for item in value:
            inspect_data(item, depth + 1)
    elif isinstance(value, str) and SECRET.search(value):
        raise ValueError("偵測到機敏內容")


UNSAFE_TEXT = re.compile(r"<[!/?a-z]|(?:https?|javascript|data|file|vbscript):|!\s*\[|\]\s*\("
                         r"|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]", re.I)
UNSAFE_KEYS = {"__proto__", "constructor", "prototype", "tool_call", "tool_calls", "tool_use", "function_call"}


def inspect_output(root):
    """逐項檢查解碼後的內容，不將報告中的連結、工具要求或控制字元交給下游。"""
    pending = [root]
    while pending:
        value = pending.pop()
        if isinstance(value, str) and (UNSAFE_TEXT.search(value) or SECRET.search(value)):
            raise ValueError("不安全的模型回覆")
        if isinstance(value, dict):
            for key, item in value.items():
                if key.lower() in UNSAFE_KEYS:
                    raise ValueError("不安全的模型欄位")
                pending.extend((key, item))
        elif isinstance(value, list):
            pending.extend(value)


def check_policy(policy, provider):
    if not (isinstance(policy, dict) and policy.get("mode") == "enterprise"
            and policy.get("external_processing_allowed") is True
            and policy.get("anonymization_required") is True
            and policy.get("include_unlisted_assets") is False
            and policy.get("require_transfer_confirmation") is True
            and isinstance(policy.get("approved_providers"), list) and provider in policy["approved_providers"]):
        raise ValueError("外傳政策未核准")
    # 正式模式只使用 SDK 及平臺腳本的內建端點。
    overrides = ("OPENAI_BASE_URL", "OPENAI_API_BASE", "ANTHROPIC_BASE_URL", "XAI_API_HOST",
                 "XAI_COMPAT_BASE_URL", "GEMINI_COMPAT_BASE_URL", "GOOGLE_GEMINI_BASE_URL",
                 "GOOGLE_VERTEX_BASE_URL", "GOOGLE_GENAI_USE_VERTEXAI", "DEEPSEEK_BASE_URL",
                 "GLM_BASE_URL", "GLM_ANTHROPIC_BASE_URL")
    if any(os.environ.get(k) for k in overrides):
        raise ValueError("正式模式不接受端點覆寫")


def project(bundle, scores):
    """重新組裝允許外傳的資料，不複製自由文字、憑據、識別碼或分數因子原文。"""
    inspect_data(bundle)
    scope = bundle["scope"]
    auth = scope["authorized_scope"]
    assets = bundle.get("assets", [])
    ids = {a["asset_id"]: "A" + str(i) for i, a in enumerate(assets, 1)}
    findings = {}
    vulns = {}

    def asset_rows():
        for a in assets:
            key = ids[a["asset_id"]]
            yield {"asset_id": key, "name": "Host-" + key, "internet_exposed": a.get("internet_exposed") is True}

    rows = []
    for v in bundle.get("vulnerabilities", []):
        fid, vid = v.get("finding_id"), v.get("vuln_id")
        if not all(isinstance(k, str) and k.strip() for k in (fid, vid)) or fid in findings or v["asset_id"] not in ids:
            raise ValueError("發現關聯不明確")
        findings[fid] = "F" + str(len(findings) + 1)
        vulns.setdefault(vid, "V" + str(len(vulns) + 1))
        rows.append({"finding_id": findings[fid], "asset_id": ids[v["asset_id"]], "vuln_id": vulns[vid]})

    projected = {
        "scope": {"organization": "ORG", "analysis_date": scope["analysis_date"], "reporting": {"audience": ["Reviewer"]},
                  "authorized_scope": {"in_scope_assets": list(ids.values()),
                                       "active_testing_authorized": auth["active_testing_authorized"],
                                       "external_scanning_authorized": auth["external_scanning_authorized"],
                                       "excluded": ["R" + str(i + 1) for i in range(len(auth.get("excluded", [])))]}},
        "assets": list(asset_rows()),
    }
    if "vulnerabilities" in bundle:
        projected["vulnerabilities"] = rows
    if "exposures" in bundle:
        projected["unlisted_count"] = sum(e.get("asset_id") is None for e in bundle["exposures"]["exposures"])
    if "topology" in bundle:
        topo = bundle["topology"]
        projected["topology"] = {
            "crown_jewels": [ids[k] for k in topo["crown_jewels"] if k in ids],
            "edges": [{"from": "internet" if e["from"] == "internet" else ids[e["from"]], "to": ids[e["to"]]}
                      for e in topo["edges"] if (e["from"] == "internet" or e["from"] in ids) and e["to"] in ids]}
    if scores is None:
        return projected, None
    safe = []
    for f in scores["findings"]:
        row = {k: f[k] for k in ("likelihood", "impact", "priority", "score")}
        row.update(finding_id=findings[f["finding_id"]], asset_id=ids[f["asset_id"]], vuln_id=vulns[f["vuln_id"]],
                   factors=["本機預先計分，原始依據未外傳"])
        safe.append(row)
    return projected, {"risk_appetite": "balanced", "thresholds": scores["thresholds"], "findings": safe}


def protected_prompt(bundle, scores):
    payload = json.dumps({"bundle": bundle, "scores": scores}, ensure_ascii=False, allow_nan=False)
    return ("以下是本機去識別化後的資料。只使用代碼，未提供的欄位不得推測。"
            "scores 是腳本預先計算的曝險分數，原樣使用。unlisted_count 是未納入清冊的對外資產數。"
            "只產出報告草稿，限制代碼須交由本機人員核對，禁止自行解除限制。\n" + payload)
