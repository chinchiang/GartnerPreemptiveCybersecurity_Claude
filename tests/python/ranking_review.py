"""P9-06 至 P9-10。只讀合成案例，候選規則不載入網站或技能包。"""
import json
import sys

from test_precision import inputs, measure
from test_risk_calibration import grade
from test_score_audit import aw, MODES


def candidate(score, facts):
    code = facts.get("consequences", "---")
    if "-" in code or facts.get("kev") is None or facts.get("epss") is None:
        return score, "待補資料，保留原分並送複核"
    known = facts["kev"]
    combined = facts["exploit"] and facts["intel_hits"] > 0
    if known and "5" in code:
        reason = "最高衝擊且有已知利用"
    elif combined and code[1] == "5":
        reason = "人身安全最高且公開利用與情資相符"
    elif known and combined and facts["criticality"] >= 3:
        reason = "重要資產有已知利用且公開利用與情資相符"
    else:
        return score, "保留原分"
    return max(score, 60), reason


def rank_key(row):
    # 缺值不當成最低衝擊，保留待補資料標記並優先檢視。
    outage, safety, recovery = row["inputs"].get("consequences", "---")
    return (row["候選分級"], *(-int(x) if x != "-" else -5 for x in (safety, outage, recovery)),
            -row["候選分數"], row["finding_id"])


def predict(data, mode):
    audit = aw._review_basis(data, risk_appetite=mode)[0]["score_audit"]["rows"]
    findings = aw.score_findings(data, risk_appetite=mode)
    rows = {}
    for row, finding in zip(audit, findings, strict=True):
        key = row["finding_id"]
        if key in rows or key != finding["finding_id"]:
            raise ValueError("發現代碼重複或核對失敗")
        score, reason = candidate(finding["score"], row["inputs"])
        rows[key] = dict(row, 可能性=finding["likelihood"], 影響=finding["impact"],
                         正式分數=finding["score"], 正式分級=finding["priority"],
                         正式順位=len(rows)+1, 候選分數=score, 候選分級=grade(score, mode),
                         候選依據=reason)
    for index, row in enumerate(sorted(rows.values(), key=rank_key), 1):
        row["候選順位"] = index
    return rows


def compare(data, reference, mode="balanced"):
    rows = predict(data, mode)
    if rows.keys() != reference.keys():
        raise ValueError("參照與待評案例不一致")
    target = sorted(reference, key=lambda k: (reference[k][1], k))
    result = {}
    for name in ("正式", "候選"):
        scores = {k: r[name+"分數"] for k, r in rows.items()}
        order = sorted(rows, key=lambda k: rows[k][name+"順位"])
        stats = measure(scores, reference, order=order, mode=mode)
        stats["前段重合"] = {n: len(set(order[:n]) & set(target[:n])) for n in (5, 10, 20)}
        stats["前二十名"] = order[:20]
        if mode == "balanced":
            stats["達數值門檻"] = ((stats["recall"] or 0) >= .95 and (stats["precision"] or 0) >= .85
                                and stats["severe"] == 0 and stats["top"] >= 8)
        result[name] = stats
    for index, key in enumerate(target, 1):
        row = rows[key]
        row["參照順位"] = index
        row["參照分級"] = "P" + str(reference[key][0])
        row["順位提前"] = row["正式順位"] - row["候選順位"]
        if mode == "balanced":
            row["正式分數減平衡門檻"] = round(row["正式分數"] - 60, 1)
        if (row["正式分級"] == "P1") != (reference[key][0] == 1):
            if row["正式分級"] == "P1":
                row["複核重點"] = "核對公開利用、機率與情資是否重複反映同一風險"
            elif row["stability"]["capped"]:
                row["複核重點"] = "可能性已封頂，檢查資產重要性及資料分類對影響的限制"
            else:
                row["複核重點"] = "核對未納入正式分數的中斷、人身安全與復原衝擊"
        for name in ("正式", "候選"):
            actual = row[name+"分級"]
            if (actual == "P1") != (reference[key][0] == 1):
                row[name+"差異"] = ("誤判" if actual == "P1" else
                                   "嚴重漏判" if actual in ("P3", "P4") else "漏判")
    result["明細"] = list(rows.values())
    return result


if __name__ == "__main__":
    report = {"用途": "合成參照，僅平衡胃納作採用比較，未經專家盲評，不變更正式評分"}
    for label, source in (("既有", "precision-reference.csv"), ("保留", "ranking-holdout.csv")):
        data, reference = inputs(source)
        report[label] = {mode: compare(data, reference, mode) for mode in MODES}
    sys.stdout.buffer.write(json.dumps(report, ensure_ascii=False, indent=2).encode("utf-8"))
