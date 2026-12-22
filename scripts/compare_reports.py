"""在本機比對兩份完整 JSON 報告，僅輸出統計，不傳輸資料。"""
import argparse
from collections import Counter
import hashlib
import math
import unicodedata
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


def finite_float(token):
    value = float(token)
    if not math.isfinite(value):
        raise ValueError
    return value


class PrivateParser(argparse.ArgumentParser):
    def error(self, message):
        self.exit(2, "參數有誤，請用 --help 查閱跨期比較用法。\n")


def read_document(path):
    if not path.is_file():
        raise ValueError
    with path.open("rb") as stream:
        raw = stream.read(MAX_REPORT + 1)
    if len(raw) > MAX_REPORT:
        raise ValueError
    data = json.loads(raw.decode("utf-8-sig"), object_pairs_hook=workflow._unique_fields,
                      parse_float=finite_float, parse_constant=reject_constant)
    return data, hashlib.sha256(raw).hexdigest()


def load(path):
    return read_document(path)[0]


def required(value):
    if not isinstance(value, str) or not value.strip() or value != value.strip():
        raise ValueError
    if any(unicodedata.category(c) in {"Cc", "Cf", "Cs", "Zl", "Zp"} for c in value):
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
             sorted(f["name"] for f in quality["files"]), meta.get("score_version"))
    return scope, day, basis, rows


def ranking_metrics(rows, hashes, labels):
    """只評前期排序。按同分組的事件比例計算隨機打破平手的期望值。"""
    if (not isinstance(labels, dict) or set(labels) != {"previous_sha256", "current_sha256", "k", "events"}
            or (labels["previous_sha256"], labels["current_sha256"]) != hashes):
        raise ValueError
    k, events = labels["k"], labels["events"]
    if (type(k) is not int or not 1 <= k <= len(rows) or not isinstance(events, dict)
            or events.keys() != rows.keys() or any(type(v) is not bool for v in events.values())):
        raise ValueError
    counts, hits = Counter(), Counter()
    for key, (_, _, _, score) in rows.items():
        counts[score] += 1
        hits[score] += events[key]
    rates = []
    for score in sorted(counts, reverse=True):
        rates.extend([hits[score] / counts[score]] * min(counts[score], k - len(rates)))
        if len(rates) == k:
            break
    total = sum(hits.values())
    expected = math.fsum(rates)
    discounts = [1 / math.log2(rank + 1) for rank in range(1, k + 1)]
    ideal = math.fsum(discounts[:total])
    gain = math.fsum(rate * discount for rate, discount in zip(rates, discounts, strict=True))
    return dict(k=k, findings=len(rows), positives=total, precision_at_k=expected / k,
                recall_at_k=expected / total if total else None, ndcg_at_k=gain / ideal if ideal else None,
                note="依前期分數及人工標記計算，同分取期望值。未查驗事件真偽，不能推論發生機率或修正成效。")


def path_sequences(report):
    """跨期只認有序資產代碼，H 編號及顯示名稱可能重新排序。"""
    quality = report["data_quality"]
    inventory = quality["inventory_basis"]
    topology = [item for item in quality["files"] if item["name"] == "topology.json"]
    review = quality.get("decision_review", {})
    assurance = review.get("path_assurance")
    if assurance is not None:
        if isinstance(assurance, dict) and "misaligned" in assurance.get("support", {}).get("grades", []):
            return None
        search = assurance.get("search") if isinstance(assurance, dict) else None
        if not isinstance(search, dict) or search.get("depth_cuts") != 0:
            return None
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
    members = None
    if "inventory_ids" in review:
        ids = review["inventory_ids"]
        if not isinstance(ids, list) or not all(isinstance(node, str) for node in ids):
            return None
        members = set(ids)
    sequences = set()
    limit = workflow.load_scoring_rules()["feasibility"]["maxHops"]
    for path in report["attack_path_hypotheses"]["items"]:
        ids = path.get("node_ids")
        if not isinstance(ids, list) or not 1 <= len(ids) <= limit:
            return None
        key = tuple(required(node) for node in ids)
        if ("internet" in key or len(set(key)) != len(key) or key in sequences
                or (members is not None and not members.issuperset(key))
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


def identity_review(old, new):
    """同組合仍在另一期間出現時，差異編號留待查核，不依序號強行配對。"""
    before = Counter(row[:2] for row in old.values())
    after = Counter(row[:2] for row in new.values())
    unseen = Counter(old[k][:2] for k in old.keys() - new.keys())
    added = Counter(new[k][:2] for k in new.keys() - old.keys())
    pending = (unseen.keys() | added.keys()) & before.keys() & after.keys()
    unique = sum(before[p] == after[p] == 1 for p in pending)
    return {"疑似重編組合": unique, "多筆難以配對組合": len(pending) - unique,
            "前期待查": sum(unseen[p] for p in pending), "本期待查": sum(added[p] for p in pending)}


def check_identities(periods):
    """同一發現編號跨期不得改指其他資產或弱點，包括中間一期未見的編號。"""
    known = {}
    for findings in periods:
        for key, row in findings.items():
            if known.setdefault(key, row[:2]) != row[:2]:
                raise ValueError


def reference(value):
    """拒絕只有分隔符號或明示尚待補件的代號。"""
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", required(value)):
        return False
    return value.strip("_-").lower() not in {"", "tbd", "unknown", "none", "null", "pending", "n_a", "n-a"}


def compare(previous, current):
    scope, start, basis, old = snapshot(previous)
    other, end, next_basis, new = snapshot(current)
    if scope != other or start >= end:
        raise ValueError
    common = old.keys() & new.keys()
    check_identities((old, new))
    review = identity_review(old, new)
    result = {"查核範圍": "僅核對報告內可重算的資料。未核實來源或現場修復，舊版缺欄不回推。",
              "前期": start, "本期": end, "前期發現": len(old), "本期發現": len(new),
              "本期新增": len(new) - len(common) - review["本期待查"],
              "本期未見": len(old) - len(common) - review["前期待查"],
              "持續出現": len(common), "發現編號複核": review,
              "提醒": "本期未見須核對清冊與驗收證據，不能據此認定已修復。"}
    if review["前期待查"] or review["本期待查"]:
        result["提醒"] += "同資產代碼與弱點的異動編號另列待查，不計入新增、未見或持續變化。請核對設備與原始發現。"
    limit = inventory_limit(previous, current)
    if limit:
        result["清冊限制"] = limit + "，新增與未見僅表示發現編號差異，不能據此認列改善。"
    # 保留兩份舊報告都缺清冊代碼時的編號比較，不能將其用於驗收認列。
    legacy = all("inventory_ids" not in r["data_quality"].get("decision_review", {})
                 for r in (previous, current))
    limited = limit is not None and not legacy
    if limited:
        result["限制"] = limit + "，暫停比較優先級與分數。"
    elif basis != next_basis:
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
    if (limited or basis != next_basis or before is None or after is None
            or previous["meta"].get("path_version") != current["meta"].get("path_version")):
        result["路徑比較限制"] = "基準、清冊、拓樸、走訪範圍或有效期間無法確認，暫停比較路徑假設。"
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
    outcomes, references = Counter(), Counter()
    for row in ledger["reviews"]:
        if not isinstance(row, dict) or set(row) != {"finding_id", "reviewed_on", "outcome", "evidence_ref"}:
            raise ValueError
        key, day = required(row["finding_id"]), required(row["reviewed_on"])
        if (key not in targets or key not in old or key in seen or not workflow._is_full_date(day)
                or not start < day <= end or row["outcome"] not in ("accepted", "partial", "failed")
                or not reference(row["evidence_ref"])):
            raise ValueError
        seen.add(key)
        outcomes[row["outcome"]] += 1
        references[row["evidence_ref"]] += 1
        if row["outcome"] == "accepted":
            accepted.add(key)
    # 代碼重編不能把同一資產與弱點組合誤列為改善。未再出現仍需人工複核。
    present = {row[:2] for row in new.values()}
    remaining = {key for key in targets if old[key][:2] in present}
    limit = result.get("清冊限制")
    if not limit and basis != other:
        limit = "評分規則或資料涵蓋不同。"
    comparable = not limit
    kinds = Counter()
    for item in previous["remediation"]["items"]:
        if item["finding_id"] in accepted:
            plan = item.get("plan")
            kind = plan.get("kind") if isinstance(plan, dict) else None
            kinds[kind if kind in ("根本修正", "暫時緩解") else "類別待查"] += 1
    result["驗收追蹤"] = {
        "通過回報分類": {k: kinds[k] for k in ("根本修正", "暫時緩解", "類別待查")},
        "已查驗修復": False,
        "認列限制": "依前期建議分類。暫時緩解不能認列為根本修正，人工回報仍須查驗原始證據。",
        "人工回報": {"通過": outcomes["accepted"], "部分改善": outcomes["partial"],
                     "未通過": outcomes["failed"], "共用證據代號數": sum(n > 1 for n in references.values())},
        "前期建議": len(targets), "未回報": len(targets - seen), "部分改善或未通過": len(seen - accepted),
        "回報通過但仍有相同資產與弱點": len(accepted & remaining),
        "回報通過且本期未見": len(accepted - remaining) if comparable else None,
        "未通過或未回報且本期未見": len(targets - accepted - remaining) if comparable else None,
        "本期殘餘高優先資產": len({r[0] for r in new.values() if r[2] in ("P1", "P2")}),
        "可統計未見項目": comparable,
        "提醒": ((limit + "兩項未見統計為空值，請先核對兩期清冊與基準。") if limit else
               "兩期資產代碼集合一致。僅核對人工回報及報告內容，未查驗原始證據，未見不代表已修復。")}
    return result


def device_review(reports, hashes, devices):
    """以各期報告摘要綁定人工核對的設備代號。只回傳彙總，不列識別碼。"""
    if len(reports) not in (2, 3) or len(hashes) != len(reports):
        raise ValueError
    snapshots = [snapshot(report) for report in reports]
    if len({row[0] for row in snapshots}) != 1 or any(
            a[1] >= b[1] for a, b in zip(snapshots, snapshots[1:])):
        raise ValueError
    check_identities(row[3] for row in snapshots)
    result = {"需人工核對": True, "相同代碼換機": None, "同設備重編": None,
              "設備弱點變化": None, "再度出現的設備弱點組合": None, "已查驗修復": False}
    if devices is None:
        return dict(result, 提醒="缺少穩定設備識別依據。代碼相同仍可能換機，請人工核對。")
    if not isinstance(devices, dict) or set(devices) != set(hashes):
        raise ValueError
    inventories, pairs = [], []
    for report, digest, (_, _, _, findings) in zip(reports, hashes, snapshots):
        if inventory_limit(report, report):
            return dict(result, 提醒="缺少完整清冊，請人工核對。")
        ids = report["data_quality"]["decision_review"]["inventory_ids"]
        mapping = devices[digest]
        if not isinstance(mapping, dict) or set(mapping) != set(ids):
            raise ValueError
        if any(not reference(v) for v in mapping.values()):
            raise ValueError
        if len(set(mapping.values())) != len(mapping):
            raise ValueError
        inventories.append(mapping)
        pairs.append({(mapping[r[0]], r[1]) for r in findings.values()})
    # 設備代號須獨立於各期清冊，包含已除役的代碼。
    all_ids = set().union(*inventories)
    if any(all_ids.intersection(m.values()) for m in inventories):
        raise ValueError
    old, new = inventories[-2:]
    result["相同代碼換機"] = sum(old[k] != new[k] for k in old.keys() & new.keys())
    prior = set(old.values())
    result["同設備重編"] = sum(old.get(k) != v and v in prior for k, v in new.items())
    if any(set(m.values()) != set(old.values()) for m in inventories):
        return dict(result, 提醒="設備成員變動，請人工核對換機、除役與新增設備。")
    if any(row[2] != snapshots[0][2] for row in snapshots[1:]):
        return dict(result, 提醒="資料涵蓋或評分基準不同，請人工核對。")
    before, now = pairs[-2:]
    result["設備弱點變化"] = {
        "持續出現": len(before & now), "本期未見": len(before - now),
        "本期出現而前期未見": len(now - before),
        "三期中首次出現": len(now - before - pairs[0]) if len(pairs) == 3 else None}
    if len(pairs) == 3:
        result["再度出現的設備弱點組合"] = len((pairs[0] - pairs[1]) & pairs[2])
    result["需人工核對"] = any(m != old for m in inventories)
    result["提醒"] = ("設備代碼對應改變，僅依提供的設備對照統計，請人工複核。" if result["需人工核對"]
                    else "依提供的設備對照統計。再度出現須有三期紀錄，仍須查核原始證據。")
    return result


if __name__ == "__main__":
    parser = PrivateParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("previous", type=Path, help="前期完整報告")
    parser.add_argument("current", type=Path, help="本期完整報告")
    parser.add_argument("--reviews", type=Path, help="綁定兩份報告 SHA-256 的人工驗收紀錄")
    parser.add_argument("--devices", type=Path, help="各期報告摘要對應的穩定設備代號表")
    parser.add_argument("--history", type=Path, help="比前期更早的完整報告，用於核對再度出現")
    parser.add_argument("--outcomes", type=Path, help="前期每筆發現於兩期之間是否發生事件的完整人工標記")
    args = parser.parse_args()
    try:
        previous, first = read_document(args.previous)
        current, second = read_document(args.current)
        result = (follow_up(previous, current, load(args.reviews), (first, second))
                  if args.reviews else compare(previous, current))
        if args.outcomes:
            result["排序驗證"] = ranking_metrics(snapshot(previous)[3], (first, second), load(args.outcomes))
        reports, hashes = [previous, current], [first, second]
        if args.history:
            earlier, digest = read_document(args.history)
            reports.insert(0, earlier)
            hashes.insert(0, digest)
        devices = load(args.devices) if args.devices else None
        if args.devices and not isinstance(devices, dict):
            raise ValueError
        check = device_review(reports, hashes, devices)
        result["設備識別複核"] = check
        if check["需人工核對"]:
            result["提醒"] += "各期配對僅按清冊代碼。請人工核對設備，不得認列修復。"
            if args.devices:
                result.pop("持續項目變化", None)
                result.pop("路徑假設", None)
                result["限制"] = "設備無法依清冊代碼直接配對，暫停比較優先級、分數與路徑。"
            if args.reviews:
                result["驗收追蹤"].update({
                    "可統計未見項目": False, "回報通過且本期未見": None,
                    "未通過或未回報且本期未見": None, "回報通過但仍有相同資產與弱點": None,
                    "提醒": check["提醒"]})
        print(json.dumps(result, ensure_ascii=False, indent=2))
    except (ValueError, OSError, TypeError, KeyError, IndexError, AttributeError, RecursionError, OverflowError):
        sys.exit("無法比較。請核對完整報告、日期、組織、授權範圍、跨期識別碼及驗收紀錄或事件標記的摘要與格式。")
