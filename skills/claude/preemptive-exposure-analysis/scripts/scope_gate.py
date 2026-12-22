# 由 scripts/build-data.mjs 從 skills/shared/scope_gate.py 產生，請改母本後執行 npm run build，勿手動編輯
"""依 input-schema.json 判定授權範圍及產生規則說明。"""

import re
from datetime import date


_TYPE_CHECKS = {
    "string": lambda v: isinstance(v, str),
    "boolean": lambda v: isinstance(v, bool),
    "array": lambda v: isinstance(v, list),
    "object": lambda v: isinstance(v, dict),
    "integer": lambda v: isinstance(v, int) and not isinstance(v, bool),
    "number": lambda v: isinstance(v, (int, float)) and not isinstance(v, bool),
}


def _is_full_date(value: str) -> bool:
    """RFC 3339 full-date（schema 的 format: date）：恰好 YYYY-MM-DD，而且是存在的日期。
    不用 date.fromisoformat：它也接受 20260908 與週日期；數字寫 [0-9]，因為 \\d 與 int() 都接受全形數字，JS 那邊不接受。"""
    m = re.fullmatch(r"([0-9]{4})-([0-9]{2})-([0-9]{2})", value)
    if not m:
        return False
    try:
        date(*map(int, m.groups()))
    except ValueError:
        return False
    return True


def _join(prefix: str, key: str) -> str:
    return f"{prefix}.{key}" if prefix else key


def _required_leaf_nodes(node: dict, prefix: str) -> list:
    """必填的末端欄位與它們的 schema 節點：[(路徑, 節點)]。"""
    if node.get("type") != "object" or not node.get("required"):
        return [(prefix, node)]
    leaves = []
    for key in node["required"]:
        leaves += _required_leaf_nodes(node.get("properties", {}).get(key, {}), _join(prefix, key))
    return leaves


def _required_leaves(node: dict, prefix: str) -> list:
    """物件型別的欄位缺少或型別錯誤時，回報它底下所有必填的末端欄位（例如缺整個 authorized_scope）。"""
    return [path for path, _ in _required_leaf_nodes(node, prefix)]


# 兩份解讀（這裡與 assets/scope-gate.js）只認得同一組關鍵字；註記關鍵字不影響判定，放行（見 docs/adr/0004）
_RULE_KEYWORDS = {"type", "required", "properties", "minLength", "minItems", "format", "pattern", "items"}
_NOTE_KEYWORDS = {"default", "description", "title", "$comment"}


def _assert_supported(node: dict, path: str) -> None:
    """整個節點（含 properties、items 底下）只能用認得的關鍵字，format 只支援 date；否則丟出 ValueError，避免規則被默默略過。"""
    for key in node:
        if key not in _RULE_KEYWORDS | _NOTE_KEYWORDS:
            raise ValueError(f"授權範圍守門不認得 schema 關鍵字 {key}（{path or 'scope'}）；兩份解讀都要實作它，見 docs/adr/0004")
    if "format" in node and node["format"] != "date":
        raise ValueError(f"授權範圍守門不支援 schema 關鍵字 format: {node['format']}（{path or 'scope'}），只支援 date；見 docs/adr/0004")
    for key, child in node.get("properties", {}).items():
        _assert_supported(child, _join(path, key))
    if "items" in node:
        _assert_supported(node["items"], path)


def _check(value, node: dict, path: str) -> list:
    """依 schema 節點檢查一個欄位：必填是否存在、type、minLength、format: date、pattern、minItems、items；物件則往下檢查其必填欄位。"""
    if value is None:
        return _required_leaves(node, path)
    expected = node.get("type")
    if expected and not _TYPE_CHECKS.get(expected, lambda v: True)(value):
        return _required_leaves(node, path)
    if expected == "string" and len(value) < node.get("minLength", 0):
        return [path]
    if expected == "string" and node.get("format") == "date" and not _is_full_date(value):
        return [path]
    if expected == "string" and "pattern" in node and not re.search(node["pattern"], value):  # JSON Schema 的 pattern 不錨定
        return [path]
    if expected == "array" and len(value) < node.get("minItems", 0):
        return [path]
    if expected == "array" and "items" in node and any(_check(item, node["items"], path) for item in value):
        return [path]  # 任一項目不合格就回報整個陣列欄位，不細到第幾項
    if expected == "object":
        problems = []
        for key in node.get("required", []):
            problems += _check(value.get(key), node.get("properties", {}).get(key, {}), _join(path, key))
        return problems
    return []


def required_scope_fields(input_schema: dict) -> list:
    """scope.json 的必填末端欄位（缺少 scope.json 時列給使用者看）。"""
    return _required_leaves(input_schema["properties"]["scope"], "")


def scope_problems(scope, input_schema: dict) -> list:
    """授權範圍守門：回傳不合格的必填欄位（空清單＝可以分析）。規則全部來自 input-schema.json 的 scope 定義；
    JS 那邊由 assets/scope-gate.js 依同一份 schema 判定（見 docs/adr/0004），兩邊由 tests/fixtures/scope-cases.json 守住一致。"""
    _assert_supported(input_schema["properties"]["scope"], "")
    return _check(scope if isinstance(scope, dict) else {}, input_schema["properties"]["scope"], "")


# schema 的「至少一個非空白字元」：明確列出空白字元，取 Python 與 JS 兩邊 \s 的聯集。
# 不用 \S：Python 把 U+001C–U+001F、U+0085 當空白而 JS 不當，JS 把 U+FEFF 當空白而 Python 不當
NON_BLANK_PATTERN = r"[^\u0009-\u000d\u001c-\u0020\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]"


def _rule_text(node: dict, path: str) -> str:
    """一個必填欄位的 schema 節點寫成給人看的規則（scope_rule_note 用，與 assets/scope-gate.js 的 ruleText 相同）。
    說明必須涵蓋節點的每一條規則：寫不出來的就丟出 ValueError，不退回比較寬鬆的說明——模型側守門只看得到這段說明（見 docs/adr/0005）。"""
    def unsupported(keyword):
        raise ValueError(f"授權範圍的規則說明寫不出 schema 關鍵字 {keyword}（{path}）；兩份規則說明都要實作它，見 docs/adr/0005")

    kind = node.get("type")
    if kind == "string":
        if node.get("minLength", 0) > 1:
            unsupported(f"minLength: {node['minLength']}")
        if node.get("format") == "date":
            return unsupported("pattern") if "pattern" in node else "須為 YYYY-MM-DD 的有效日期"
        if "pattern" in node:
            return "須含非空白字元" if node["pattern"] == NON_BLANK_PATTERN else unsupported("pattern")
        return "須為非空字串" if node.get("minLength") else "須為字串"
    if kind == "array":
        if node.get("minItems", 0) > 1:
            unsupported(f"minItems: {node['minItems']}")
        text = "須為非空陣列" if node.get("minItems") else "須為陣列"
        return text + (_items_text(node["items"], unsupported) if "items" in node else "")
    if kind == "boolean":
        return "須為布林值"
    if kind is None:
        return "須提供"
    return unsupported(f"type: {kind}")


def _items_text(items: dict, unsupported) -> str:
    if items.get("type") != "string":
        unsupported("items")
    if items.get("minLength", 0) > 1:
        unsupported(f"minLength: {items['minLength']}")
    if "format" in items:
        unsupported("format")
    if "pattern" in items:
        return "，且每項為非空白字串" if items["pattern"] == NON_BLANK_PATTERN else unsupported("pattern")
    return "，且每項為非空字串" if items.get("minLength") else "，且每項為字串"


def scope_rule_note(input_schema: dict) -> str:
    """把 schema 的 scope 規則寫成給人看的說明（規則改了，說明跟著改），不加括號。守門的中止訊息附上它；
    JS 那邊 assets/scope-gate.js 的 scopeRuleNote() 產生同一段，由建置寫進核心提示詞（見 docs/adr/0005）。"""
    _assert_supported(input_schema["properties"]["scope"], "")  # 守門不認得的關鍵字，說明也寫不出來：先擋下，不寫出比較寬鬆的說明
    groups = {}
    for path, node in _required_leaf_nodes(input_schema["properties"]["scope"], ""):
        groups.setdefault(_rule_text(node, path), []).append(path.rsplit(".", 1)[-1])
    return "；".join(f"{'、'.join(names)} {rule}" for rule, names in groups.items())
