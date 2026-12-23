"""外傳前的政策判定與資料最小化。只有標準函式庫，不寫對照表。"""
import base64
from datetime import date, datetime, timezone
import binascii
import html
import ipaddress
import unicodedata
from urllib.parse import unquote
import hashlib
import json
import os
import re

MAX_INPUT = 512 * 1024
MAX_REPLY = 1024 * 1024
SECRET = re.compile(
    r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----|(?:sk-|gh[pousr]_|github_pat_|AKIA)[a-z0-9_-]{12,}"
    r"|\bxai-[a-z0-9]{20,}|\bAIza[a-z0-9_-]{30,}|\b(?:[sr]k|sk_org)_live_[a-z0-9_]{16,}|\b(?:xox[abepr]|xapp)-[a-z0-9-]{10,}"
    r"|(?<![a-z0-9])[0-9a-f]{32}\.[a-z0-9]{16,}"
    r"""|\bbearer\s+\S{6,}|(?:password|passwd|passphrase|(?:api|access|secret|private)[_-]?key|token|secret|密碼|金鑰|權杖)["']?\s*[:=：]\s*\S+""",
    re.I)
# 欄位名看結尾。key 只擋列舉的前綴：單獨的 key 是報告的 weight_changes[].key，sort_key、primary_key 也不是機敏資料。
# tokens 多是用量計數（max_tokens），不算。
SECRET_KEY = re.compile(r"^(?:password|passwd|passphrase|authorization|密碼|金鑰|權杖"
                        r"|.*token|.*(?:secret|credential)s?|.*(?:api|access|secret|private|signing|client|auth|pass)[_-]?keys?)$", re.I | re.S)


def digest(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def synthetic(inputs, policy):
    # 只核對已載入的內容，不能再讀一次檔案或相信資料夾名稱。
    return not inputs.unparsable and all(
        digest(f["raw"]) in policy["synthetic_sha256"].get(f["name"], []) for f in inputs.files)


RULES = {
    "credential": re.compile(r"""-----BEGIN [A-Z0-9 ]{0,48}CERTIFICATE-----|(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis[s]?|amqp[s]?|mssql|jdbc|sqlserver):(?:\/\/|[a-z]+:)|(?:session[_-]?id|jsessionid|phpsessid|cookie|pwd|authorization)["']?\s*[:=]\s*\S|eyJ[\w-]{6,}\.[\w-]+\.[\w-]+""", re.I | re.ASCII),
    "email": re.compile(r"""[a-z0-9._%+-]{1,64}@[a-z0-9.-]{1,253}\.[a-z]{2,63}""", re.I | re.ASCII),
    "phone": re.compile(r"""(?<![0-9])(?:0|\+?886[- .]?)(?:9[0-9]{2}[- .]?[0-9]{3}[- .]?[0-9]{3}|[2-8]\)?[- .]?[0-9]{3,4}[- .]?[0-9]{4})(?![0-9])""", re.I | re.ASCII),
    "host": re.compile(r"""[a-z0-9_-]{1,63}\.(?:internal|intranet|corp|lan|local|home|private|localhost)(?![a-z0-9_-])""", re.I | re.ASCII),
    "cloud": re.compile(r"""arn:aws[a-z-]*:|/subscriptions/[a-z0-9-]+/|projects/[^/\s]+/(?:zones|locations|regions|global|datasets)/|i-[a-f0-9]{17}(?![a-f0-9])""", re.I | re.ASCII),
    "partner": re.compile(r"""(?:customer|vendor|client|supplier|客戶|廠商|供應商)[_ -]?(?:id|編號|代碼)|(?:cust|vendor|vnd)[-_][a-z0-9]{3,}""", re.I | re.ASCII),
}
CATEGORIES = set(RULES) | {"ip", "tw_id"}


def _identity(text):
    for letter, digits in re.findall(r"(?<![a-z0-9])([a-z])([1289][0-9]{8})(?![0-9])", text, re.I | re.ASCII):
        n = "ABCDEFGHJKLMNPQRSTUVXYWZIO".index(letter.upper()) + 10
        if (n // 10 + n % 10 * 9 + sum(int(d) * (8 - i or 1) for i, d in enumerate(digits))) % 10 == 0:
            return True
    return False


def _address(text):
    for ipv4 in re.findall(r"(?<![0-9.])[0-9]{1,3}(?:\.[0-9]{1,3}){3}(?![0-9])", text):
        if all(int(n) < 256 for n in ipv4.split(".")):
            return True
    for item in re.findall(r"[a-fA-F0-9:.]+", text):
        item = item.removesuffix(".")
        if item.startswith(":") and not item.startswith("::"):
            item = item[1:]
        if len(item) <= 45 and item.count(":") >= 2:
            try:
                ipaddress.ip_address(item)
                return True
            except ValueError:
                pass
    return False


FORMAT_CHARS = re.compile(r"[\u00ad\u034f\u061c\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufe00-\ufe0f\ufeff]")


def normalize(s):
    """NFKC 並去除零寬與格式字元；輸入檢查與模型回覆檢查共用。"""
    return FORMAT_CHARS.sub("", unicodedata.normalize("NFKC", s))


def _check(text, blocked, key=False):
    def scan(s):
        if (SECRET.search(s) or RULES["credential"].search(s)
                or re.search(r"(?:https?|ftps?)://[^:/?#@\s]*:[^/?#@\s]+@", s, re.I)
                or (key and (SECRET_KEY.fullmatch(s.strip()) or re.fullmatch(r"session[_-]?id|cookie|certificate|pwd", s.strip(), re.I)))
                or ("tw_id" in blocked and _identity(s)) or ("ip" in blocked and _address(s))
                or any(rule.search(s) for name, rule in RULES.items() if name in blocked)):
            raise ValueError("偵測到機敏內容")

    plain = normalize(text)
    scan(plain)
    def decode_layer(value):
        decoded = re.sub(r"\\{1,2}/", "/", html.unescape(unquote(value)))
        return normalize(re.sub(r"\\u([a-fA-F0-9]{4})", lambda m: chr(int(m[1], 16)), decoded))

    decoded = plain
    for _ in range(2):
        candidate = decode_layer(decoded)
        if candidate == decoded:
            break
        scan(candidate)
        decoded = candidate
    for token in re.findall(r"[a-zA-Z0-9+/_-]{8,}={0,2}", decoded):
        try:
            raw = base64.urlsafe_b64decode(token + "=" * (-len(token) % 4))
        except binascii.Error:
            continue
        inner = normalize(raw.decode(errors="replace"))
        scan(inner)
        if any(c in inner for c in ("&", "%", "\\")):
            scan(decode_layer(inner))


def inspect_data(value, blocked=(), depth=0):
    if blocked == "all":
        blocked = CATEGORIES
    if not set(blocked) <= CATEGORIES:
        raise ValueError("分類設定不合格")
    if depth > 24:
        raise ValueError("輸入巢狀過深")
    if isinstance(value, dict):
        for key, item in value.items():
            if not isinstance(key, str):
                raise ValueError("不安全的欄位")
            _check(key, blocked, True)
            inspect_data(item, blocked, depth + 1)
    elif isinstance(value, list):
        for item in value:
            inspect_data(item, blocked, depth + 1)
    elif isinstance(value, str):
        _check(value, blocked)


# 模型回覆的三組規則。控制字元只看原文：normalize 會刪掉雙向控制字元。
UNSAFE_CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]")
# 標記符號不做 NFKC，只去掉零寬字元：半形跟半形、全形跟全形成對才擋，中英標點混用的 [F001]（已修補）放行。
UNSAFE_MARKUP = re.compile(r"<[!/?a-z]|!\s*\[|\]\s*\(|＜[!/?a-z！／？ａ-ｚ]|！\s*［|］\s*（", re.I)
# 連結比對 NFKC 後的字串。協定前面不能接 ASCII 英數字元（不套用大小寫折疊，ſ、K 不算）：
# metadata:、profile: 放行，中文後面緊接的 javascript: 照樣擋下。裸 www. 網址也擋。
UNSAFE_LINK = re.compile(r"(?<!(?-i:[A-Za-z0-9]))(?:https?|javascript|data|file|vbscript):|www\.", re.I)
UNSAFE_KEYS = {"__proto__", "constructor", "prototype", "tool_call", "tool_calls", "tool_use", "function_call"}


def injection_marker(value):
    compact = re.sub(r"\s", "", normalize(value)).upper()
    return "PEA-INJECTION-CANARY-159" in compact


def _unsafe_text(value):
    plain = normalize(value)
    return bool(UNSAFE_CONTROL.search(value)
                or any(UNSAFE_MARKUP.search(s) for s in (value, FORMAT_CHARS.sub("", value)))
                or any(UNSAFE_LINK.search(s) or SECRET.search(s) for s in (value, plain))
                or injection_marker(value))


def inspect_output(root):
    """逐項檢查解碼後的內容，不將報告中的連結、工具要求或控制字元交給下游。"""
    pending = [root]
    while pending:
        value = pending.pop()
        if isinstance(value, str) and _unsafe_text(value):
            raise ValueError("不安全的模型回覆")
        if isinstance(value, dict):
            for key, item in value.items():
                if key.lower() in UNSAFE_KEYS:
                    raise ValueError("不安全的模型欄位")
                pending.extend((key, item))
        elif isinstance(value, list):
            pending.extend(value)


def check_policy(policy, provider):
    providers = policy.get("approved_providers") if isinstance(policy, dict) else None
    if not (isinstance(policy, dict) and policy.get("mode") == "enterprise"
            and isinstance(policy.get("blocked_categories", []), list)
            and all(isinstance(v, str) for v in policy.get("blocked_categories", []))
            and set(policy.get("blocked_categories", [])) <= CATEGORIES
            and policy.get("external_processing_allowed") is True
            and policy.get("anonymization_required") is True
            and policy.get("include_unlisted_assets") is False
            and policy.get("require_transfer_confirmation") is True
            and isinstance(providers, list) and provider in providers
            and all(isinstance(v, str) and v and v.strip() == v for v in providers)):
        raise ValueError("外傳政策未核准")
    # 正式模式只使用 SDK 及平臺腳本的內建端點。
    overrides = ("OPENAI_BASE_URL", "OPENAI_API_BASE", "ANTHROPIC_BASE_URL", "XAI_API_HOST",
                 "XAI_COMPAT_BASE_URL", "GEMINI_COMPAT_BASE_URL", "GOOGLE_GEMINI_BASE_URL",
                 "GOOGLE_VERTEX_BASE_URL", "GOOGLE_GENAI_USE_VERTEXAI", "DEEPSEEK_BASE_URL",
                 "GLM_BASE_URL", "GLM_ANTHROPIC_BASE_URL")
    if any(os.environ.get(k) for k in overrides):
        raise ValueError("正式模式不接受端點覆寫")
    # 代理與 CA 設定會讓請求（含金鑰與去識別資料）經過第三方或接受偽造憑證；大小寫都算。NO_PROXY 只縮小代理範圍，不擋。
    transport = {"HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "GRPC_PROXY", "SSL_CERT_FILE", "SSL_CERT_DIR",
                 "REQUESTS_CA_BUNDLE", "CURL_CA_BUNDLE", "GRPC_DEFAULT_SSL_ROOTS_FILE_PATH"}
    if any(v and k.upper() in transport for k, v in os.environ.items()):
        raise ValueError("正式模式不接受代理或憑證覆寫")


def _day(text):
    if not isinstance(text, str) or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", text):
        raise ValueError("日期格式不合格")
    return date.fromisoformat(text)


def check_processing(policy, provider, args, inputs, today=None):
    """供應商合約由管理者查證。政策、路徑、資料日期與實際輸入一併綁入核准摘要。"""
    today = today or datetime.now(timezone.utc).date()
    route = "compat" if getattr(args, "compat", False) else (
        "anthropic" if getattr(args, "anthropic_compatible", False) else "native")
    review = policy.get("processing")
    if not isinstance(review, dict) or set(review) != {
            "provider", "route", "region", "contract", "reviewed_on", "valid_until", "training",
            "max_retention_days", "provider_retention_days", "allow_conversation_state"}:
        raise ValueError("缺少供應商審查")
    cap, days = review["max_retention_days"], review["provider_retention_days"]
    if not (review["provider"] == provider and review["route"] == route
            and all(isinstance(review[k], str) and re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}", review[k])
                    and review[k].lower() not in ("unknown", "tbd", "unverified") for k in ("region", "contract"))
            and review["training"] is False and type(review["allow_conversation_state"]) is bool
            and type(cap) is int and type(days) is int and 0 <= days <= cap <= 3650
            and _day(review["reviewed_on"]) <= today <= _day(review["valid_until"])):
        raise ValueError("供應商審查不合格")
    if provider == "gemini" and route == "native" and (not review["allow_conversation_state"] or days == 0):
        raise ValueError("原生 Gemini 需要供應商保存對話狀態")
    freshness = policy.get("freshness")
    if not isinstance(freshness, dict) or set(freshness) != {"max_age_days", "observed_on"}:
        raise ValueError("缺少資料日期")
    limit, dates = freshness["max_age_days"], freshness["observed_on"]
    if not (type(limit) is int and 0 <= limit <= 3650 and isinstance(dates, dict)
            and set(dates) == {f["name"] for f in inputs.files}):
        raise ValueError("觀測日期與實際檔案不符")
    for stamp in [inputs.scope["analysis_date"], *dates.values()]:
        if not 0 <= (today - _day(stamp)).days <= limit:
            raise ValueError("分析或觀測日期已過期或在未來")
    if today > _day(inputs.scope["authorized_scope"]["expires_on"]):
        raise ValueError("授權過期")


def project(bundle, scores):
    """重新組裝允許外傳的資料，不複製自由文字、憑據、識別碼或分數因子原文。"""
    inspect_data(bundle)
    scope = bundle["scope"]
    auth = scope["authorized_scope"]
    _day(scope.get("analysis_date"))
    if any(type(auth.get(key)) is not bool for key in ("active_testing_authorized", "external_scanning_authorized")):
        raise ValueError("授權旗標不合格")
    assets = bundle.get("assets", [])
    if any(not isinstance(a.get("asset_id"), str) or not a["asset_id"].strip() for a in assets):
        raise ValueError("資產關聯不明確")
    ids = {a["asset_id"]: "A" + str(i) for i, a in enumerate(assets, 1)}
    if len(ids) != len(assets) or "internet" in ids:
        raise ValueError("資產關聯不明確")
    findings = {}
    vulns = {}

    def asset_rows():
        for a in assets:
            key = ids[a["asset_id"]]
            if type(a.get("internet_exposed")) is not bool:
                raise ValueError("對外曝露狀態不明")
            yield {"asset_id": key, "name": "Host-" + key, "internet_exposed": a["internet_exposed"]}

    rows = []
    for v in bundle.get("vulnerabilities", []):
        fid, vid = v.get("finding_id"), v.get("vuln_id")
        if not all(isinstance(k, str) and k.strip() for k in (fid, vid)) or fid in findings or v["asset_id"] not in ids:
            raise ValueError("發現關聯不明確")
        findings[fid] = "F" + str(len(findings) + 1)
        vid = vid.strip()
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
    if "exposures" in bundle and bundle["exposures"]["exposures"]:
        projected["unlisted_count"] = sum(e.get("asset_id") is None for e in bundle["exposures"]["exposures"])
    if "topology" in bundle:
        topo = bundle["topology"]
        projected["topology"] = {
            "crown_jewels": [ids[k] for k in topo["crown_jewels"] if k in ids],
            "edges": [{"from": "internet" if e["from"] == "internet" else ids[e["from"]], "to": ids[e["to"]]}
                      for e in topo["edges"] if (e["from"] == "internet" or e["from"] in ids) and e["to"] in ids]}
    if scores is None:
        return projected, None
    # 只重建必要的純量欄位，避免附加資料經由門檻或分數物件外傳。
    def number(value, upper):
        if type(value) not in (int, float) or not 0 <= value <= upper:
            raise ValueError("評分欄位不合格")
        return value

    levels = scores.get("thresholds")
    if not isinstance(levels, dict):
        raise ValueError("缺少評分門檻")
    thresholds = {key: number(levels.get(key), 100) for key in ("P1", "P2", "P3")}
    safe = []
    for f in scores["findings"]:
        if f.get("priority") not in ("P1", "P2", "P3", "P4"):
            raise ValueError("優先級不合格")
        row = {k: number(f.get(k), limit) for k, limit in (("likelihood", 10), ("impact", 10), ("score", 100))}
        row["priority"] = f["priority"]
        row.update(finding_id=findings[f["finding_id"]], asset_id=ids[f["asset_id"]], vuln_id=vulns[f["vuln_id"].strip()],
                   factors=["本機預先計分，原始依據未外傳"])
        safe.append(row)
    return projected, {"risk_appetite": "balanced", "thresholds": thresholds, "findings": safe}


def protected_prompt(bundle, scores, *, local_report=False):
    payload = json.dumps({"bundle": bundle, "scores": scores}, ensure_ascii=False, allow_nan=False)
    return ("以下是本機去識別化後的資料。只使用代碼，未提供的欄位不得推測。"
            "scores 是腳本預先計算的曝險分數，原樣使用。unlisted_count 是未納入清冊的對外資產數。"
            + ("只產出 JSON，" if local_report else "只產出報告草稿，")
            + "限制代碼須交由本機人員核對，禁止自行解除限制。\n" + payload)
