"""在本機比對兩份完整 JSON 報告，僅輸出統計，不傳輸資料。"""
import argparse
import hashlib
import json
import re
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "skills/shared"))
import analysis_workflow as workflow

MAX_REPORT = 16 * 1024 * 1024
SCHEMA = json.loads((ROOT / "skills/shared/output-schema.json").read_text(encoding="utf-8"))


def reject_constant(_):
    raise ValueError


def read_document(path):
    if not path.is_file():
        raise ValueError
    with path.open("rb") as stream:
        raw = stream.read(MAX_REPORT + 1)
    if len(raw) > MAX_REPORT:
        raise ValueError
    data = json.loads(raw.decode("utf-8-sig"), object_pairs_hook=workflow._unique_fields,
                      parse_constant=reject_constant)
    return data, hashlib.sha256(raw).hexdigest()


def load(path):
    return read_document(path)[0]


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
    evidence = review.get("evidence", {})
    basis = (required(meta["scoring_rules"]), block["thresholds"], inventory, quality["confidence"],
             evidence.get("observation_gaps"), evidence.get("rejected_observations"),
             evidence.get("ambiguous_pairs"), evidence.get("conflicting_pairs"),
             quality.get("scope_counts"), review.get("conflict"), review.get("inactive"),
             review.get("unsupported"), review.get("incomplete_periods"),
             quality["inventory_completeness_estimate"], sorted(quality["missing_inputs"]),
             sorted(quality["out_of_scope_excluded"]), sorted(review.get("empty_or_disabled", [])),
             sorted(f["name"] for f in quality["files"]))
    return scope, day, basis, rows


def path_sequences(report):
    """跨期只認有序資產代碼，H 編號及顯示名稱可能重新排序。"""
    quality = report["data_quality"]
    inventory = quality["inventory_basis"]
    topology = [item for item in quality["files"] if item["name"] == "topology.json"]
    review = quality.get("decision_review", {})
    gaps = review.get("empty_or_disabled")
    if "evidence" in review:
        evidence = review["evidence"]
        if (not isinstance(evidence, dict) or evidence.get("network_basis") not in ("candidate", "not_found", "unknown")
                or any(evidence.get(key) != 0 for key in ("rejected_observations",
                                                          "ambiguous_pairs", "conflicting_pairs"))):
            return None
    if (inventory["analyzed_assets"] != inventory["authorized_assets"]
            or len(topology) != 1 or not topology[0]["records"] or not isinstance(gaps, list)):
        return None
    if (review.get("conflict") is not False or review.get("unsupported") != 0
            or review.get("incomplete_periods") != 0 or "topology" in gaps
            or review.get("omitted_assets") != 0):
        return None
    sequences = set()
    limit = workflow.load_scoring_rules()["feasibility"]["maxHops"]
    for path in report["attack_path_hypotheses"]["items"]:
        ids = path.get("node_ids")
        if not isinstance(ids, list) or not 1 <= len(ids) <= limit:
            return None
        key = tuple(required(node) for node in ids)
        if ("internet" in key or len(set(key)) != len(key) or key in sequences
                or path.get("entry_id") != key[0] or path.get("target_id") != key[-1]
                or path["status"] != "hypothesis" or len(path["edges"]) != len(key)
                or len(path["nodes"]) != len(key) + 1 or path["nodes"][0] != "internet"
                or path.get("period_review") not in ("期間齊備，待核對權限", "期間齊備，待核對可達性")):
            return None
        sequences.add(key)
    return sequences


def inventory_limit(previous, current):
    """清冊須涵蓋無發現的資產，不能從發現清單反推。"""
    members = []
    for report in (previous, current):
        quality = report["data_quality"]
        inventory = quality["inventory_basis"]
        review = quality.get("decision_review", {})
        ids = review.get("inventory_ids")
        count = inventory["analyzed_assets"]
        if (count != inventory["authorized_assets"] or review.get("omitted_assets") != 0
                or quality["inventory_completeness_estimate"] != 100):
            return "清冊不完整或缺少涵蓋證據"
        if (not isinstance(ids, list) or len(ids) != count
                or any(not isinstance(i, str) or not i or i.strip() != i for i in ids)):
            return "缺少完整資產代碼或格式不符"
        group = set(ids)
        if len(group) != count or any(f["asset_id"] not in group for f in report["exposure_priorities"]["items"]):
            return "清冊代碼重複或與發現不符"
        members.append(group)
    return None if members[0] == members[1] else "兩期資產清冊成員不同"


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
    limit = inventory_limit(previous, current)
    if limit:
        result["清冊限制"] = limit + "，新增與未見僅表示發現編號差異，不能據此認列改善。"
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
    before, after = path_sequences(previous), path_sequences(current)
    if basis != next_basis or before is None or after is None:
        result["路徑比較限制"] = "基準、清冊、拓樸或有效期間無法確認，暫停比較路徑假設。"
    else:
        result["路徑假設"] = {
            "本期新增序列": len(after - before), "本期未見序列": len(before - after),
            "持續出現序列": len(before & after),
            "提醒": "僅比對節點順序。連線與權限仍須複核，本期未見不代表已阻斷。"}
        if any(r["data_quality"].get("decision_review", {}).get("evidence", {}).get("network_basis") == "unknown"
               for r in (previous, current)):
            result["路徑假設"]["提醒"] += "觀測或網路證據不足，無法據此判定可達性。"
    return result


def follow_up(previous, current, ledger, hashes):
    """使用兩份完整報告與人工驗收紀錄，僅輸出彙總，不讀取外部證據內容。"""
    result = compare(previous, current)
    _, start, basis, old = snapshot(previous)
    _, end, other, new = snapshot(current)
    if (not isinstance(ledger, dict) or set(ledger) != {"previous_sha256", "current_sha256", "reviews"}
            or (ledger["previous_sha256"], ledger["current_sha256"]) != hashes
            or not isinstance(ledger["reviews"], list)):
        raise ValueError
    targets = {item["finding_id"] for item in previous["remediation"]["items"]}
    seen = set()
    accepted = set()
    for row in ledger["reviews"]:
        if not isinstance(row, dict) or set(row) != {"finding_id", "reviewed_on", "outcome", "evidence_ref"}:
            raise ValueError
        key, day = required(row["finding_id"]), required(row["reviewed_on"])
        if (key not in targets or key not in old or key in seen or not workflow._is_full_date(day)
                or not start < day <= end or row["outcome"] not in ("accepted", "partial", "failed")
                or not re.fullmatch(r"[a-zA-Z0-9_-]{1,64}", required(row["evidence_ref"]))):
            raise ValueError
        seen.add(key)
        if row["outcome"] == "accepted":
            accepted.add(key)
    # 代碼重編不能把同一資產與弱點組合誤列為改善。未再出現仍需人工複核。
    present = {row[:2] for row in new.values()}
    remaining = {key for key in targets if old[key][:2] in present}
    limit = result.get("清冊限制")
    if not limit and basis != other:
        limit = "評分規則或資料涵蓋不同。"
    comparable = not limit
    result["驗收追蹤"] = {
        "前期建議": len(targets), "未回報": len(targets - seen), "部分改善或未通過": len(seen - accepted),
        "回報通過但仍有相同資產與弱點": len(accepted & remaining),
        "回報通過且本期未見": len(accepted - remaining) if comparable else None,
        "未通過或未回報且本期未見": len(targets - accepted - remaining) if comparable else None,
        "本期殘餘高優先資產": len({r[0] for r in new.values() if r[2] in ("P1", "P2")}),
        "可統計未見項目": comparable,
        "提醒": ((limit + "兩項未見統計為空值，請先核對兩期清冊與基準。") if limit else
               "兩期資產代碼集合一致。僅核對人工回報及報告內容，未查驗原始證據，未見不代表已修復。")}
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("previous", type=Path, help="前期完整報告")
    parser.add_argument("current", type=Path, help="本期完整報告")
    parser.add_argument("--reviews", type=Path, help="綁定兩份報告 SHA-256 的人工驗收紀錄")
    args = parser.parse_args()
    try:
        previous, first = read_document(args.previous)
        current, second = read_document(args.current)
        result = (follow_up(previous, current, load(args.reviews), (first, second))
                  if args.reviews else compare(previous, current))
        print(json.dumps(result, ensure_ascii=False, indent=2))
    except (ValueError, OSError, TypeError, KeyError, IndexError, AttributeError, RecursionError, OverflowError):
        sys.exit("無法比較。請核對完整報告、日期、組織、授權範圍、跨期識別碼及驗收紀錄的摘要與格式。")
