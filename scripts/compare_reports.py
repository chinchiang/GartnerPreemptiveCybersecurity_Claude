"""在本機比對兩份完整 JSON 報告，僅輸出統計，不傳輸資料。"""
import argparse
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "skills/shared"))
import analysis_workflow as workflow

MAX_REPORT = 16 * 1024 * 1024
SCHEMA = json.loads((ROOT / "skills/shared/output-schema.json").read_text(encoding="utf-8"))


def reject_constant(_):
    raise ValueError


def load(path):
    if not path.is_file():
        raise ValueError
    with path.open("rb") as stream:
        raw = stream.read(MAX_REPORT + 1)
    if len(raw) > MAX_REPORT:
        raise ValueError
    return json.loads(raw.decode("utf-8-sig"), object_pairs_hook=workflow._unique_fields,
                      parse_constant=reject_constant)


def required(value):
    if not isinstance(value, str) or not value.strip() or value != value.strip():
        raise ValueError
    return value


def snapshot(report):
    if not isinstance(report, dict) or report.get("refused") or workflow.output_verdict(report, SCHEMA):
        raise ValueError
    meta, quality = report["meta"], report["data_quality"]
    scope = required(meta["organization"]), required(meta["scope_reference"])
    day = required(meta["analysis_date"])
    if scope[0] == "ORG" or not workflow._is_full_date(day):
        raise ValueError
    inventory = quality["inventory_basis"]
    if (inventory["mode"] != "simulation" or not inventory["analyzed_assets"]
            or inventory["analyzed_assets"] > inventory["authorized_assets"]):
        # 正式投影的 A1、F1、V1 只在單批內有效。
        raise ValueError
    block = report["exposure_priorities"]
    rows = {}
    for item in block["items"]:
        key = required(item["finding_id"])
        if key in rows:
            raise ValueError
        rows[key] = (required(item["asset_id"]), required(item["vuln_id"]), item["priority"], item["score"])
    review = quality.get("decision_review", {})
    basis = (required(meta["scoring_rules"]), block["thresholds"], inventory, quality["confidence"],
             quality.get("scope_counts"), review.get("conflict"), review.get("inactive"),
             review.get("unsupported"), review.get("incomplete_periods"),
             quality["inventory_completeness_estimate"], sorted(quality["missing_inputs"]),
             sorted(quality["out_of_scope_excluded"]), sorted(review.get("empty_or_disabled", [])),
             sorted(f["name"] for f in quality["files"]))
    return scope, day, basis, rows


def compare(previous, current):
    scope, start, basis, old = snapshot(previous)
    other, end, next_basis, new = snapshot(current)
    if scope != other or start >= end:
        raise ValueError
    common = old.keys() & new.keys()
    if any(old[key][:2] != new[key][:2] for key in common):
        raise ValueError
    result = {"前期": start, "本期": end, "前期發現": len(old), "本期發現": len(new),
              "本期新增": len(new) - len(common), "本期未見": len(old) - len(common), "持續出現": len(common),
              "提醒": "本期未見須核對清冊與驗收證據，不能據此認定已修復。"}
    if basis != next_basis:
        result["限制"] = "評分規則或資料涵蓋不同，暫停比較優先級與分數。"
    elif not common:
        result["限制"] = "沒有可配對的發現。"
    else:
        result["持續項目變化"] = {
            "優先級提高": sum(new[k][2] < old[k][2] for k in common),
            "優先級降低": sum(new[k][2] > old[k][2] for k in common),
            "進入P1": sum(new[k][2] == "P1" != old[k][2] for k in common),
            "移出P1": sum(old[k][2] == "P1" != new[k][2] for k in common),
            "分數上升": sum(new[k][3] > old[k][3] for k in common),
            "分數下降": sum(new[k][3] < old[k][3] for k in common)}
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("previous", type=Path, help="前期完整報告")
    parser.add_argument("current", type=Path, help="本期完整報告")
    args = parser.parse_args()
    try:
        print(json.dumps(compare(load(args.previous), load(args.current)), ensure_ascii=False, indent=2))
    except (ValueError, OSError, TypeError, KeyError, IndexError, AttributeError, RecursionError, OverflowError):
        sys.exit("無法比較。請核對完整報告格式、檔案大小、日期順序、組織、授權範圍與跨期識別碼。")
