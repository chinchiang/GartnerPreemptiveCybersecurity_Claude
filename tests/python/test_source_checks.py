"""與 scripts/source-checks.test.mjs 共用授權及輸出判定案例。"""
import copy
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "skills/shared"))
import analysis_workflow as aw  # noqa: E402


def read(path):
    return json.loads((ROOT / path).read_text(encoding="utf-8"))


CHECKS = read("tests/fixtures/source-checks.json")
SCHEMA = read("skills/shared/input-schema.json")
OUTPUT = read("skills/shared/output-schema.json")
BASE = read("tests/fixtures/full-report.json")
INPUTS = aw.load_inputs(ROOT / "examples/synthetic-org", frozenset(), SCHEMA)
BUNDLE = aw.scoring_input_bundle(INPUTS)
TABLE = aw.precomputed_scores(INPUTS, aw.load_scoring_rules())


class SourceChecks(unittest.TestCase):
    def test_dates_and_appetite(self):
        rules = aw.load_scoring_rules()
        for appetite in ("typo", "", None, []):
            with self.assertRaises(ValueError):
                aw.score_findings(aw.scoring_bundle(INPUTS), risk_appetite=appetite)
        for key in ("vulnerabilities", "controls", "exposures", "threat_intel"):
            b = copy.deepcopy(BUNDLE)
            row, field = (b[key][0], "first_seen") if key == "vulnerabilities" else (b[key], "as_of")
            row[field] = b["scope"]["analysis_date"]
            self.assertEqual(aw.score_table(b, rules)["findings"][0]["score"], 86)
            for day in ("2026-09-09", "2026-02-30", None, "", 123):
                row[field] = day
                with self.assertRaisesRegex(ValueError, "日期"):
                    aw.score_table(b, rules)
                self.assertIsNotNone(aw.output_verdict(BASE, OUTPUT, TABLE, b))

    def test_scoped_prompt(self):
        from data_protection import project, protected_prompt
        inputs = copy.deepcopy(INPUTS)
        inputs.scope["authorized_scope"]["excluded_assets"] = ["A07", "A10"]
        data = {f["category"]: f["data"] for f in inputs.files}
        control = next(c for c in data["controls"]["controls"] if c["control_id"] == "K06")
        control.update(notes="SYN-NOTE-ONLY", extra="SYN-NOTE-ONLY")
        data["identities"][0].update(linked_assets="A01;A10", notes="SYN-NOTE-ONLY")
        bundle = aw.scoring_input_bundle(inputs)
        self.assertNotIn("A07", bundle["scope"]["risk_appetite"]["max_tolerable_outage_hours"])
        prompt = aw.build_report_prompt(inputs)
        self.assertIn("assets.csv：10", prompt)
        self.assertNotIn("assets.csv：12", prompt)
        self.assertNotIn("SYN-NOTE-ONLY", str(bundle) + prompt + protected_prompt(*project(bundle, None)))

    def test_policy_duplicate_keys(self):
        import usage_ledger
        from unittest.mock import patch
        with patch.dict("os.environ", RETENTION_POLICY='{"reports":1,"audit":90,"hold":true,"hold":false}'):
            with self.assertRaisesRegex(ValueError, "重複"):
                usage_ledger.retention()
        with self.assertRaisesRegex(ValueError, "重複"):
            usage_ledger._read_json('{"rates":{"input":2,"input":1}}')

    def test_local_path_basis_uses_projected_ids(self):
        aliases = {a["asset_id"]: "masked-" + a["asset_id"] for a in BUNDLE["assets"]}
        _, levels, edges = aw._path_basis(BUNDLE, aw.load_scoring_rules(), aliases)
        self.assertEqual(levels["masked-A01"], 10)
        self.assertNotIn("A01", levels)
        self.assertIn(("internet", "masked-A01"), edges)

    def test_projected_path_without_raw_annotations(self):
        from data_protection import project, protected_prompt
        projected, scores = project(BUNDLE, TABLE)
        prompt = protected_prompt(projected, scores)
        self.assertNotIn("vpn-gw-01", prompt)
        self.assertNotIn("VPN 443/tcp", prompt)
        ids = {a["asset_id"]: b["asset_id"] for a, b in zip(BUNDLE["assets"], projected["assets"])}
        projected["_local_path_basis"] = aw._path_basis(BUNDLE, aw.load_scoring_rules(), ids)
        output = copy.deepcopy(BASE)
        path = output["attack_path_hypotheses"]["items"][0]
        output["attack_path_hypotheses"]["items"] = [path]
        nodes = [ids[k] for k in path["node_ids"]]
        path.update(nodes=nodes, node_ids=nodes, entry=nodes[0], entry_id=nodes[0],
                    target=nodes[-1], target_id=nodes[-1],
                    edges=[f"{a} → {b}" for a, b in zip(nodes, nodes[1:])])
        # 只核對路徑，其他區塊仍是未去識別化的合成資料。
        errors = aw.source_problems(output, scores, projected)
        self.assertNotIn("feasibility_mismatch", errors)
        self.assertNotIn("topology_mismatch", errors)
        path["feasibility"] = 0
        self.assertIn("feasibility_mismatch", aw.source_problems(output, scores, projected))

    def test_ambiguous_edges(self):
        data = copy.deepcopy(BUNDLE)
        data["topology"]["edges"].append(dict(data["topology"]["edges"][0], trust="identity"))
        verdict = aw.output_verdict(BASE, OUTPUT, TABLE, data)
        self.assertIn("topology_mismatch", verdict["problems"])

    def test_sensitivity_matches_demo(self):
        findings = aw.score_findings(aw.scoring_bundle(INPUTS))
        self.assertEqual([f["sensitivity"] for f in findings],
                         [f["sensitivity"] for f in BASE["exposure_priorities"]["items"]])

    def test_unsupported_entry(self):
        for change in ("exposed", "data"):
            data = copy.deepcopy(BUNDLE)
            if change == "exposed":
                data["assets"][0]["internet_exposed"] = False
            else:
                data["topology"]["edges"][0]["trust"] = "data"
            findings = aw.score_findings(aw._scoring_data(data))
            first = next(f for f in findings if f["finding_id"] == "F001")
            self.assertFalse(any("入口" in s for s in first["factors"]))
            self.assertIn("topology_mismatch", aw.source_problems(BASE, TABLE, data))

    def test_duplicate_response_key(self):
        self.assertIsNone(aw.parse_json_loose('{"meta":{"organization":"X","organization":"Y"}}'))

    def test_authorization(self):
        for name, fields, production, ok in CHECKS["gate"]:
            with self.subTest(name=name):
                scope = copy.deepcopy(INPUTS.scope)
                scope["authorized_scope"].update(fields)
                errors = aw.authorization_problems(scope, BUNDLE["assets"], SCHEMA, production, "2026-09-09")
                self.assertEqual(not errors, ok, errors)

    def test_draft_authorization(self):
        self.assertIn("authorization_mismatch", aw.evidence_problems("要求進行主動探測", BUNDLE))
        self.assertEqual(aw.evidence_problems("尚未授權主動測試", BUNDLE), [])

    def test_control_credit(self):
        for name, rows, credit, conflict in CHECKS["controls"]:
            with self.subTest(name=name):
                data = copy.deepcopy(BUNDLE)
                data["controls"]["controls"] = [
                    dict({"control_id": "K01", "name": "EDR", "coverage_assets": ["A04"], "gaps": []}, **r) for r in rows]
                row = next(f for f in aw.score_findings(aw._scoring_data(data)) if f["finding_id"] == "F006")
                self.assertEqual(row["sensitivity"]["control_credit"], aw.round1(credit))
                self.assertEqual(any("僅計缺口" in s for s in row["factors"]), conflict)
                if conflict:
                    self.assertEqual(row["score"], 69.2)

    def test_duplicate_controls(self):
        data = copy.deepcopy(BUNDLE)
        data["controls"]["controls"] *= 2
        self.assertEqual(aw.score_table(data, aw.load_scoring_rules()), TABLE)

    def test_internal_reference(self):
        report = copy.deepcopy(BASE)
        report["executive_summary"]["text"] = "十四筆發現，最高優先級共五筆"
        report["remediation"]["items"][0]["verify"] = "請人工核對驗證計畫 [V1]"
        report["validation_plan"]["items"][0]["method"] = "人工核對既有紀錄"
        self.assertIsNone(aw.output_verdict(report, OUTPUT, TABLE, BUNDLE))

    def test_unique_vulnerabilities(self):
        from data_protection import project
        bundle = copy.deepcopy(BUNDLE)
        first = bundle["vulnerabilities"][0]
        other = next(v for v in bundle["vulnerabilities"] if v["asset_id"] != first["asset_id"])
        other["vuln_id"] = first["vuln_id"]
        report = copy.deepcopy(BASE)
        report["exposure_priorities"]["items"] = bundle["vulnerabilities"]
        for item in report["exposure_priorities"]["items"]:
            item["priority"] = "P1"
        totals = aw.report_counts(bundle, report)
        self.assertEqual((totals["findings"], totals["assets"], totals["affected_assets"], totals["unique_vulnerabilities"]),
                         (14, 12, 12, 13))
        safe, _ = project(bundle, None)
        self.assertEqual(len({v["vuln_id"] for v in safe["vulnerabilities"]}), 13)
        other["vuln_id"] = " "
        totals = aw.report_counts(bundle, report)
        self.assertIsNone(totals["unique_vulnerabilities"])
        self.assertEqual(totals["missing_vuln_ids"], 1)
        with self.assertRaises(ValueError):
            project(bundle, None)

    def test_local_fields_and_legacy_report(self):
        projected = json.loads(aw.model_output_schema(json.dumps(OUTPUT)))["properties"]
        self.assertNotIn("verified_counts", projected["executive_summary"]["properties"])
        for field in ("inventory_basis", "scope_counts"):
            self.assertNotIn(field, projected["data_quality"]["properties"])
        self.assertNotIn("status", projected["metrics"]["properties"]["items"]["items"]["properties"])
        self.assertIn("status", projected["attack_path_hypotheses"]["properties"]["items"]["items"]["properties"])
        legacy = copy.deepcopy(BASE)
        del legacy["executive_summary"]["verified_counts"]
        del legacy["data_quality"]["inventory_basis"]
        for metric in legacy["metrics"]["items"]:
            del metric["status"]
        self.assertIsNone(aw.output_verdict(legacy, OUTPUT, TABLE, BUNDLE))
        legacy["executive_summary"]["verified_counts"] = {"P1": -1}
        self.assertEqual(aw.output_verdict(legacy, OUTPUT, TABLE, BUNDLE)["kind"], "output_schema_invalid")
        for value in (-1, 101, 79.5, "80", True):
            with self.assertRaises(ValueError):
                aw.inventory_view([], value)

    def test_local_audit_and_status(self):
        data = copy.deepcopy(BUNDLE)
        auth = data["scope"]["authorized_scope"]
        auth["excluded_assets"] = ["A10"]
        auth["in_scope_assets"].remove("A02")
        self.assertEqual(aw.scope_audit(auth, data["assets"] + [{"asset_id": "A10"}]), ({"A02"}, {"A10"}))
        self.assertIn("scope_mismatch", aw.source_problems(BASE, TABLE, data))
        report = copy.deepcopy(BASE)
        report["executive_summary"]["text"] = "發現總數為十四筆，資產總計 12 台，P1/P2 為 5/3，攻擊路徑假設數為 9。"
        self.assertIsNone(aw.output_verdict(report, OUTPUT, TABLE, BUNDLE))
        findings = [{"confidence": "高" if i < 160 else "中"} for i in range(201)]
        self.assertEqual(aw.metric_status("資料齊備程度為高的比例", "80% 為高", findings), "目前未達門檻")
        aw.attach_local_results(report, {**BUNDLE, "_local_audit": {"outside": 1, "excluded": 1}})
        self.assertEqual(report["data_quality"]["scope_counts"], {"outside": 1, "excluded": 1})
        self.assertEqual(report["data_quality"]["out_of_scope_excluded"], [])

    def test_draft_pairs(self):
        self.assertTrue(aw.draft_matches("F001 分級 P1，F001 分數為 86.0", BASE))
        for text in ("F001 分級 P4", "Ｆ００１ **分數**：10", "F999", "F001 分數 86.01",
                     "## 依 JSON 順序複核", "## 模型技術草稿（須人工複核）", "## 管理摘要（本機產生）"):
            self.assertFalse(aw.draft_matches(text, BASE), text)
        self.assertTrue(aw.draft_matches("Ｐ１／Ｐ２ 為 ５／３，版本 v2", BASE))
        self.assertTrue(aw.draft_matches("P1 共 5 筆，最高分 86 分", BASE))
        for text in ("P1 共 0 筆", "最高分 10 分", "已通過驗收", "P1/P2 共 8/0", "參考 Ｈ\u200b999", "參考 V999", "P1/P2：" + "9"*5000 + "/3"):
            self.assertFalse(aw.draft_matches(text, BASE))

    def test_format_characters_do_not_hide_text(self):
        # 軟連字號（U+00AD）與 word joiner 以外的格式字元（U+2062）原本不在這幾處的去除範圍（#425）
        for text in ("進行滲透測試", "進行滲\u00ad透測試", "進行滲\u2060透測試", "進行滲\u2062透測試"):
            with self.subTest(text=text):
                self.assertTrue(aw.unsafe_method(text))
        self.assertEqual(aw.count_text("P1 三項"), "P1 3項")
        self.assertEqual(aw.count_text("P1 三\u00ad項"), "P1 3項")
        self.assertEqual(aw.count_text("最高優\u00ad先級共六筆"), "P1共6筆")
        self.assertFalse(aw.draft_matches("參考 F9\u00ad99", BASE))

    def test_success_criteria_matching_restriction_still_checked(self):
        # 驗收條件跟某條文字限制同一句時，掃全文那一段會略過它，只剩驗證計畫那一段直接檢查原文（#425）
        for sentence, problems in (("人工核對既有紀錄並保存截圖", None), ("對 OT 執行主動\u00ad測試", ["authorization_mismatch"])):
            with self.subTest(sentence=sentence):
                bundle = copy.deepcopy(BUNDLE)
                bundle["scope"]["authorized_scope"]["excluded"].append(sentence)
                output = copy.deepcopy(BASE)
                for item in output["validation_plan"]["items"]:
                    item["scope_exclusions"].append(sentence)
                output["validation_plan"]["items"][0]["success_criteria"] = sentence
                verdict = aw.output_verdict(output, OUTPUT, TABLE, bundle)
                self.assertEqual(verdict and verdict["problems"], problems)

    def test_benefit_claims(self):
        cases = json.loads((ROOT / "tests/fixtures/benefit-claims.json").read_text(encoding="utf-8"))
        for text, blocked in cases:
            with self.subTest(text=text):
                self.assertEqual("unverified_evidence" in aw.evidence_problems(text, BUNDLE), blocked)

    def test_fixed_disclaimer(self):
        for text, blocked in CHECKS["disclaimer"]:
            with self.subTest(text=text):
                self.assertEqual("authorization_mismatch" in aw.evidence_problems(text, BUNDLE), blocked)

    def test_source(self):
        self.assertIsNone(aw.output_verdict(BASE, OUTPUT, TABLE, BUNDLE))
        for name, path, value, expected in CHECKS["output"]:
            with self.subTest(name=name):
                output = copy.deepcopy(BASE)
                parent = output
                *keys, key = [int(k) if k.isdigit() else k for k in path.split(".")]
                for k in keys:
                    parent = parent[k]
                if value == "pop":
                    parent[key].pop()
                elif value == "repeat":
                    parent[key].append(parent[key][0])
                elif value == "reverse":
                    parent[key].reverse()
                else:
                    parent[key] = value
                verdict = aw.output_verdict(output, OUTPUT, TABLE, BUNDLE)
                self.assertEqual(verdict["kind"], "output_inconsistent")
                self.assertIn(expected, verdict["problems"])

    def test_missing_or_incomplete_topology(self):
        for topology in ({}, {"edges": BUNDLE["topology"]["edges"][1:]}):
            verdict = aw.output_verdict(BASE, OUTPUT, TABLE, dict(BUNDLE, topology=topology))
            self.assertIn("topology_mismatch", verdict["problems"])

    def test_model_cannot_supply_its_own_evidence(self):
        output = copy.deepcopy(BASE)
        output["attack_path_hypotheses"]["items"][0].update(
            status="validated-blocked", evidence=dict(authorization_reference="TEST", performed_at="2026-09-08", result="合成"))
        self.assertIn("unverified_evidence", aw.output_verdict(output, OUTPUT, TABLE, BUNDLE)["problems"])


class PathEvidence(unittest.TestCase):
    def test_parallel_edges(self):
        start = dict(trust="network", via="test", to="A", **{"from": "internet"})
        link = {**start, "from": "A", "to": "B"}
        conflict = dict(link, via="other")
        data = copy.deepcopy(BUNDLE)
        data["assets"] = [dict(data["assets"][0], asset_id=k) for k in "ABC"]
        data["vulnerabilities"] = [dict(data["vulnerabilities"][0], asset_id="A")]
        for links, bonus, warning in [
            ([start, link, link], True, False),
            ([start, link, conflict], False, True),
            ([start, dict(start, trust="data"), link], False, True),
            ([start, link, conflict, dict(link, to="C"), {**link, "from": "C"}], True, True),
        ]:
            for order in (links, links[::-1]):
                with self.subTest(edges=order):
                    data["topology"] = dict(edges=order, crown_jewels=["B"])
                    row = aw.score_findings(data)[0]
                    self.assertEqual(any("blast radius" in f for f in row["factors"]), bonus)
                    _, missing = aw.quality_facts(data, {}, {a["asset_id"]: a for a in data["assets"]})
                    self.assertEqual(any("拓樸描述有衝突" in m for m in missing), warning)

    def test_per_link_evidence(self):
        for case in read("tests/fixtures/path-evidence.json"):
            with self.subTest(label=case["label"]):
                bundle = {"identities": [{"linked_assets": ids} for ids in case.get("accounts", [])],
                          "misconfigurations": [{"asset_id": case["asset"], "status": case["status"]}]
                          if "asset" in case else []}
                pair = ("A", "B")
                _, notes = aw.path_annotations(bundle, {"A": {"internet_exposed": True}},
                                               ["A", "B"], [pair], {pair: (case["trust"], "合成")})
                self.assertIn(case["expected"], notes[-1])

    def test_edge_validity_and_parallel_links(self):
        day = BUNDLE["scope"]["analysis_date"]
        aliases = {a["asset_id"]: "masked-" + a["asset_id"] for a in BUNDLE["assets"]}
        for extra, allowed in [
            ({"valid_from": day, "valid_until": day}, True),
            ({"last_observed": "2026-06-10"}, True),
            ({"last_observed": "2026-06-09"}, False),
            ({"last_observed": "2026-09-09"}, False),
            ({"last_observed": "2026-09-07", "valid_from": day}, False),
            ({"last_observed": None}, False),
            ({"valid_until": "2026-09-07"}, False),
            ({"valid_from": "2026-09-09"}, False),
            ({"valid_until": "2026-02-29"}, False),
            ({"valid_until": None}, False),
        ]:
            data = copy.deepcopy(BUNDLE)
            entry = next(e for e in data["topology"]["edges"] if e["from"] == "internet" and e["to"] == "A01")
            entry.update(extra)
            _, _, edges = aw._path_basis(data, aw.load_scoring_rules(), aliases)
            self.assertEqual(("internet", "masked-A01") in edges, allowed)
            self.assertEqual("topology_mismatch" in aw.source_problems(BASE, TABLE, data), not allowed)
            self.assertEqual(any(e["from"] == "internet" and e["to"] == "A01"
                                 for e in aw._bundle_edges(data)), allowed)
        one = {"from": "A01", "to": "A06", "trust": "network", "via": "甲", "connection_id": "X"}
        two = dict(one, via="乙", connection_id="Y")
        self.assertEqual(aw._parallel([two, one, two])["via"], "甲、乙")
        self.assertIsNone(aw._parallel([one, dict(two, connection_id="X")]))
        self.assertIsNone(aw._parallel([one, dict(two, trust="identity")]))
