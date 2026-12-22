"""兩期完整報告的統計、資料可比性與拒絕條件。"""
import copy
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
import compare_reports as periods


class PeriodComparison(unittest.TestCase):

    def setUp(self):
        self.old = periods.load(ROOT / "tests/fixtures/full-report.json")
        self.new = copy.deepcopy(self.old)
        self.new["meta"]["analysis_date"] = "2026-09-15"

    def test_report_byte_boundary(self):
        raw = json.dumps(self.new, ensure_ascii=False).encode("utf-8")
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "report.json"
            for delta in (-1, 0, 1):
                with self.subTest(delta=delta):
                    path.write_bytes(raw.ljust(16 * 1024 * 1024 + delta))
                    if delta > 0:
                        with self.assertRaises(ValueError):
                            periods.load(path)
                    else:
                        self.assertEqual(periods.compare(self.old, periods.load(path))["持續出現"], 14)

    def test_ambiguous_identity(self):
        pair = ("A1", "V1", "P1", 90)
        for old, new, prior, current in [
                (["x", "y"], ["x"], 1, 0), (["x"], ["x", "y"], 0, 1),
                (["x", "y"], ["z", "w"], 2, 2)]:
            review = periods.identity_review(dict.fromkeys(old, pair), dict.fromkeys(new, pair))
            self.assertEqual(review, {"疑似重編組合": 0, "多筆難以配對組合": 1,
                                      "前期待查": prior, "本期待查": current})

    def test_nonadjacent_identity(self):
        first = copy.deepcopy(self.old)
        self.old["meta"]["analysis_date"] = "2026-09-12"
        middle = json.loads(json.dumps(self.old).replace("F001", "F900"))
        hashes = ("a"*64, "b"*64, "c"*64)
        reports = [first, middle, self.new]
        periods.device_review(reports, hashes, None)
        first["exposure_priorities"]["items"][0]["vuln_id"] = "OTHER"
        periods.snapshot(first)
        with self.assertRaises(ValueError):
            periods.device_review(reports, hashes, None)

    def test_same_findings(self):
        totals = periods.compare(self.old, self.new)
        self.assertEqual(totals["持續出現"], 14)
        self.assertFalse(any(totals["持續項目變化"].values()))
        self.assertNotIn("vpn-gw", str(totals))
        self.assertIn("路徑比較限制", totals)
        self.new["meta"]["scoring_rules"] += "（新門檻）"
        self.assertNotIn("持續項目變化", periods.compare(self.old, self.new))

    def test_two_local_runs(self):
        program = """
        import demo from './assets/demo.js';
        import { prepare, scenarios } from './scripts/scenarios.mjs';
        const { data } = prepare(scenarios[0]);
        for (const e of data.topology.edges) Object.assign(e, {valid_from:'2026-09-01', valid_until:'2026-09-30'});
        const before = demo.toSchema(demo.analyze(data), data);
        data.scope.analysis_date = '2026-09-15';
        data.vulnerabilities = data.vulnerabilities.filter(f => f.finding_id !== 'F001');
        Object.assign(data.vulnerabilities.find(f => f.finding_id === 'F006'),
          { kev_sim:true, epss_sim:1, exploit_public:true });
        console.log(JSON.stringify([before, demo.toSchema(demo.analyze(data), data)]));
        """
        before, after = json.loads(subprocess.check_output(
            ["node", "--input-type=module", "-e", program], cwd=ROOT, timeout=30))
        legacy = copy.deepcopy(before)
        del legacy["meta"]["score_version"]
        del legacy["data_quality"]["decision_review"]["precision"]
        self.assertIn("限制", periods.compare(legacy, after))
        change = periods.compare(before, after)
        self.assertEqual(change["路徑假設"]["持續出現序列"], 9)
        self.assertIn("無法據此判定可達性", change["路徑假設"]["提醒"])
        self.assertNotIn("A01", str(change))
        self.assertNotIn("vpn-gw", str(change))
        self.assertEqual(change["持續出現"], 13)
        self.assertEqual(change["本期未見"], 1)
        hashes = ("a"*64, "b"*64)
        row = dict(finding_id="F001", reviewed_on="2026-09-12", outcome="accepted", evidence_ref="CAB-7")
        ledger = dict(previous_sha256=hashes[0], current_sha256=hashes[1], reviews=[row])
        follow = periods.follow_up(before, after, ledger, hashes)["驗收追蹤"]
        self.assertEqual(follow["回報通過且本期未見"], 1)
        self.assertEqual(follow["回報通過但仍有相同資產與弱點"], 0)
        row["outcome"] = "partial"
        follow = periods.follow_up(before, after, ledger, hashes)["驗收追蹤"]
        self.assertEqual(follow["回報通過且本期未見"], 0)
        self.assertEqual(follow["未通過或未回報且本期未見"], 1)
        self.assertEqual(change["本期新增"], 0)
        self.assertEqual(change["持續項目變化"]["進入P1"], 1)
        self.assertEqual(change["持續項目變化"]["移出P1"], 0)
        self.assertEqual(change["持續項目變化"]["分數上升"], 1)
        before["meta"]["analysis_date"] = "2026-09-22"
        reverse = periods.compare(after, before)
        self.assertEqual(reverse["本期新增"], 1)
        self.assertEqual(reverse["持續項目變化"]["移出P1"], 1)

    def test_inventory_turnover(self):
        program = """
        import demo from './assets/demo.js';
        import { prepare, scenarios } from './scripts/scenarios.mjs';
        const { data } = prepare(scenarios[0]);
        const report = input => demo.toSchema(demo.analyze(input), input);
        for (const e of data.topology.edges) Object.assign(e, {valid_from:'2026-09-01', valid_until:'2026-09-30'});
        const before = report(data);
        data.scope.analysis_date = '2026-09-15';
        data.vulnerabilities = data.vulnerabilities.filter(f => f.asset_id !== 'A01');
        data.assets.reverse();
        const swapped = JSON.parse(JSON.stringify(data).replaceAll('A01', 'X99'));
        console.log(JSON.stringify([before, report(data), report(swapped)]));
        """
        before, after, swapped = json.loads(subprocess.check_output(
            ["node", "--input-type=module", "-e", program], cwd=ROOT, timeout=30))
        self.assertEqual(periods.snapshot(before)[2], periods.snapshot(swapped)[2])
        self.assertNotIn("inventory_ids", str(after["executive_summary"]))
        hashes = ("a"*64, "b"*64)
        row = dict(finding_id="F001", reviewed_on="2026-09-12", outcome="accepted", evidence_ref="CAB-7")
        ledger = dict(previous_sha256=hashes[0], current_sha256=hashes[1], reviews=[row])

        def audit(current):
            result = periods.follow_up(before, current, ledger, hashes)
            for private in ("A01", "X99", "CAB-7", "F001", "inventory_ids"):
                self.assertNotIn(private, str(result))
            return result["驗收追蹤"]

        def blocked(current):
            follow = audit(current)
            self.assertFalse(follow["可統計未見項目"])
            self.assertIsNone(follow["回報通過且本期未見"])
            self.assertIsNone(follow["未通過或未回報且本期未見"])
            return follow["提醒"]

        follow = audit(after)
        self.assertTrue(follow["可統計未見項目"])
        self.assertEqual(follow["回報通過且本期未見"], 1)
        self.assertEqual(follow["未通過或未回報且本期未見"], 1)
        self.assertIn("成員不同", blocked(swapped))
        changed = periods.compare(before, swapped)
        self.assertIn("路徑假設", periods.compare(before, after))
        self.assertIsNotNone(periods.path_sequences(swapped))
        self.assertNotIn("持續項目變化", changed)
        self.assertNotIn("路徑假設", changed)
        self.assertIn("清冊", changed["限制"])
        ids = before["data_quality"]["decision_review"]["inventory_ids"]
        new_ids = swapped["data_quality"]["decision_review"]["inventory_ids"]
        mapping = {hashes[0]: {i: "D_" + i for i in ids}, hashes[1]: {i: "D_" + i for i in new_ids}}
        mapping[hashes[1]]["X99"] = "A01"
        with self.assertRaises(ValueError):
            periods.device_review([before, swapped], hashes, mapping)
        # 有完整決策時，清冊缺欄需直接拒收。另保留舊版無決策欄位的降級處理測試。
        broken = copy.deepcopy(after)
        del broken["data_quality"]["decision_review"]["inventory_ids"]
        with self.assertRaises(ValueError):
            periods.snapshot(broken)
        for doc in (before, after):
            del doc["meta"]["decision_version"]
            del doc["executive_summary"]["decision"]
            del doc["data_quality"]["traceability"]
        review = after["data_quality"]["decision_review"]
        ids = review.pop("inventory_ids")
        blocked(after)
        for bad in (None, ids[:-1], ids + ["X99"], ids[:-1] + [ids[0]],
                    ["X99"] + ids[1:], ids[:-1] + [" "], ids[:-1] + [[]]):
            review["inventory_ids"] = bad
            blocked(after)
        review["inventory_ids"] = ids
        before["data_quality"]["decision_review"].pop("inventory_ids")
        blocked(after)

    def test_path_evidence(self):
        for report in (self.old, self.new):
            report["data_quality"]["decision_review"] = dict(
                conflict=False, unsupported=0, incomplete_periods=0, omitted_assets=0, empty_or_disabled=[])
            for path in report["attack_path_hypotheses"]["items"]:
                path["period_review"] = "期間齊備，待核對可達性"
        paths = self.new["attack_path_hypotheses"]["items"]
        review = self.new["data_quality"]["decision_review"]
        review["evidence"] = dict(observation_gaps=0, rejected_observations=0, ambiguous_pairs=0,
                                  conflicting_pairs=0, network_basis="candidate")
        self.assertIsNotNone(periods.path_sequences(self.new))
        review["inventory_ids"] = list({node for p in paths for node in p["node_ids"]})
        self.assertIsNotNone(periods.path_sequences(self.new))
        review["inventory_ids"].remove(paths[0]["node_ids"][1])
        self.assertIsNone(periods.path_sequences(self.new))
        del review["inventory_ids"]
        for search in (None, {}, {"depth_cuts": 1}):
            review["path_assurance"] = {"search": search}
            self.assertIsNone(periods.path_sequences(self.new))
        review["path_assurance"] = dict(search=dict(depth_cuts=0), support=dict(grades=["misaligned"]))
        self.assertIsNone(periods.path_sequences(self.new))
        del review["path_assurance"]
        for field in ("rejected_observations", "ambiguous_pairs", "conflicting_pairs"):
            review["evidence"][field] = 1
            self.assertIsNone(periods.path_sequences(self.new))
            review["evidence"][field] = 0
        review["evidence"]["network_basis"] = "unknown"
        self.assertIsNotNone(periods.path_sequences(self.new))
        self.assertIn("路徑比較限制", periods.compare(self.old, self.new))
        del review["evidence"]
        paths.reverse()
        self.assertEqual(periods.compare(self.old, self.new)["路徑假設"]["持續出現序列"], 9)
        path = paths[0]
        original = copy.deepcopy(path)
        path["node_ids"][0] = path["entry_id"] = "NEW"
        delta = periods.compare(self.old, self.new)["路徑假設"]
        self.assertEqual((delta["本期新增序列"], delta["本期未見序列"]), (1, 1))
        for fields in [dict(node_ids=["A", "A"]), dict(entry_id="OTHER"), dict(period_review="期間不全，待補證"),
                       dict(node_ids=None), dict(node_ids=["internet"])]:
            paths[0] = {**original, **fields}
            self.assertIsNone(periods.path_sequences(self.new))
        paths[0] = original
        paths.append(original)
        self.assertIsNone(periods.path_sequences(self.new))
        paths.pop()
        for change in ("inventory", "topology", "gaps"):
            report = copy.deepcopy(self.new)
            quality = report["data_quality"]
            if change == "inventory":
                quality["inventory_basis"]["analyzed_assets"] -= 1
            elif change == "topology":
                quality["files"] = [f for f in quality["files"] if f["name"] != "topology.json"]
            else:
                del quality["decision_review"]["empty_or_disabled"]
            self.assertIsNone(periods.path_sequences(report))
        for field in ("conflict", "incomplete_periods", "unsupported", "omitted_assets"):
            review = self.new["data_quality"]["decision_review"]
            old = review[field]
            review[field] = 1
            self.assertIsNone(periods.path_sequences(self.new))
            review[field] = old

    def test_reject_unrelated_and_ambiguous(self):
        for field, value in [("organization", "其他組織"), ("scope_reference", ""),
                             ("analysis_date", "2026-09-08"), ("analysis_date", "2026-02-30")]:
            report = copy.deepcopy(self.new)
            report["meta"][field] = value
            with self.subTest(field=field), self.assertRaises(ValueError):
                periods.compare(self.old, report)
        self.new["exposure_priorities"]["items"][0]["vuln_id"] = "OTHER"
        with self.assertRaises(ValueError):
            periods.compare(self.old, self.new)
        for invalid in [{"format": "deidentified-v1"}, {"mode": "simulation"}, {"refused": True}]:
            with self.assertRaises(ValueError):
                periods.compare(self.old, invalid)

    def test_review_breakdown(self):
        hashes = ("a"*64, "b"*64)
        keys = [r["finding_id"] for r in self.old["remediation"]["items"]]
        rows = [dict(finding_id=k, reviewed_on="2026-09-10", outcome=o, evidence_ref="PRIVATE")
                for k, o in zip(keys, ["partial", "failed", "accepted"])]
        ledger = dict(previous_sha256=hashes[0], current_sha256=hashes[1], reviews=rows)
        summary = periods.follow_up(self.old, self.new, ledger, hashes)["驗收追蹤"]
        self.assertEqual(summary["人工回報"], {"通過": 1, "部分改善": 1, "未通過": 1, "共用證據代號數": 1})
        self.assertEqual(summary["部分改善或未通過"], 2)
        rows[-1]["evidence_ref"] = "SINGLE"
        updated = periods.follow_up(self.old, self.new, ledger, hashes)["驗收追蹤"]
        self.assertEqual(updated["人工回報"]["共用證據代號數"], 1)
        self.assertNotIn("SINGLE", str(updated))
        self.assertNotIn("PRIVATE", str(summary))

    def test_private_inputs(self):
        for value in ["A\u200b01", "A\u202e01", "A\n01", "A\ud800"]:
            with self.assertRaises(ValueError):
                periods.required(value)
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "private.json"
            path.write_text('{"number":1e999}')
            with self.assertRaises(ValueError):
                periods.read_document(path)
        bad = subprocess.run([sys.executable, str(ROOT / "scripts/compare_reports.py"),
                              "a", "b", "--device-file", "PRIVATE"], capture_output=True)
        self.assertEqual(bad.returncode, 2)
        self.assertNotIn(b"PRIVATE", bad.stderr)
        self.assertFalse(bad.stdout)

    def test_review_kinds(self):
        hashes = ("a"*64, "b"*64)
        rows = [dict(finding_id=k, reviewed_on="2026-09-10", outcome="accepted", evidence_ref="PRIVATE")
                for k in ("F001", "F009")]
        ledger = dict(previous_sha256=hashes[0], current_sha256=hashes[1], reviews=rows)
        def summary():
            return periods.follow_up(self.old, self.new, ledger, hashes)["驗收追蹤"]
        result = summary()
        self.assertEqual(result["通過回報分類"], {"根本修正": 1, "暫時緩解": 1, "類別待查": 0})
        self.assertFalse(result["已查驗修復"])
        self.assertNotIn("PRIVATE", str(result))
        rows[0]["outcome"] = "partial"
        self.assertEqual(summary()["通過回報分類"]["根本修正"], 0)

    def test_review_record(self):
        hashes = ("a"*64, "b"*64)
        row = dict(finding_id="F001", reviewed_on="2026-09-10", outcome="accepted", evidence_ref="PRIVATE")
        ledger = dict(previous_sha256=hashes[0], current_sha256=hashes[1], reviews=[row])
        result = periods.follow_up(self.old, self.new, ledger, hashes)
        self.assertEqual(result["驗收追蹤"]["回報通過但仍有相同資產與弱點"], 1)
        self.assertEqual(result["驗收追蹤"]["本期殘餘高優先資產"], 7)
        self.assertFalse(result["驗收追蹤"]["可統計未見項目"])
        self.assertIsNone(result["驗收追蹤"]["回報通過且本期未見"])
        self.assertNotIn("PRIVATE", str(result))
        self.assertNotIn("F001", str(result))
        for patch in [dict(previous_sha256="x"), dict(current_sha256="x"), dict(reviews=[row, row]),
                      *[dict(reviews=[dict(row, **extra)]) for extra in [
                          dict(finding_id="missing"), dict(evidence_ref=""), dict(outcome="ok"),
                          dict(evidence_ref="--_"), dict(evidence_ref="_TbD_"), dict(evidence_ref="N-A"),
                          dict(reviewed_on="2026-09-08"), dict(reviewed_on="2026-09-16")]]]:
            with self.assertRaises(ValueError):
                periods.follow_up(self.old, self.new, {**ledger, **patch}, hashes)
        self.new["meta"]["scoring_rules"] += "變動"
        self.assertIsNone(periods.follow_up(self.old, self.new, ledger, hashes)["驗收追蹤"]["回報通過且本期未見"])

    def test_device_history(self):
        program = """
        import demo from './assets/demo.js';
        import { prepare, scenarios } from './scripts/scenarios.mjs';
        const { data } = prepare(scenarios[0]);
        const report = () => demo.toSchema(demo.analyze(data),data);
        const first = report();
        data.scope.analysis_date = '2026-09-15';
        const prior = data.vulnerabilities;
        data.vulnerabilities = prior.filter(f=>f.finding_id !== 'F001');
        const middle = report();
        data.scope.analysis_date = '2026-09-22';
        data.vulnerabilities = prior.map(f=>f.finding_id==='F001'?{...f,finding_id:'NEW01'}:f);
        console.log(JSON.stringify([first,middle,report()]));
        """
        reports = json.loads(subprocess.check_output(
            ["node", "--input-type=module", "-e", program], cwd=ROOT, timeout=30))
        with tempfile.TemporaryDirectory() as folder:
            paths = [Path(folder) / f"{i}.json" for i in range(3)]
            for path, report in zip(paths, reports):
                path.write_text(json.dumps(report), encoding="utf-8")
            change = periods.compare(reports[0], reports[2])
            self.assertEqual(change["發現編號複核"], {"疑似重編組合": 1, "多筆難以配對組合": 0,
                                                "前期待查": 1, "本期待查": 1})
            self.assertEqual((change["本期新增"], change["本期未見"], change["持續出現"]), (0, 0, 13))
            self.assertNotIn("NEW01", str(change))
            hashes = [periods.read_document(p)[1] for p in paths]
            ids = reports[0]["data_quality"]["decision_review"]["inventory_ids"]
            mapping = {digest: {key: "PRIVATE_" + key for key in ids} for digest in hashes}
            command = [sys.executable, "-X", "utf8", str(ROOT / "scripts/compare_reports.py"),
                       str(paths[1]), str(paths[2]), "--history", str(paths[0])]
            def run(*args):
                raw = subprocess.check_output([*command, *args], encoding="utf-8")
                for name in ("A01", "PRIVATE", "NEW01", hashes[0]):
                    self.assertNotIn(name, raw)
                return json.loads(raw)
            field = "再度出現的設備弱點組合"
            self.assertIsNone(run()["設備識別複核"][field])
            reviews = Path(folder) / "reviews.json"
            reviews.write_text(json.dumps(dict(previous_sha256=hashes[1], current_sha256=hashes[2],
                reviews=[dict(finding_id="F003", reviewed_on="2026-09-18", outcome="accepted", evidence_ref="PRIVATE")])))
            command.extend(["--reviews", str(reviews)])
            self.assertIsNone(run()["驗收追蹤"]["回報通過且本期未見"])
            device = Path(folder) / "devices.json"
            def save():
                device.write_text(json.dumps(mapping), encoding="utf-8")
                return run("--devices", str(device))
            stable = save()
            original = mapping[hashes[0]][ids[0]]
            mapping[hashes[0]][ids[0]] = "UNKNOWN"
            with self.assertRaises(ValueError):
                periods.device_review(reports, hashes, mapping)
            mapping[hashes[0]][ids[0]] = original
            self.assertEqual(stable["驗收追蹤"]["回報通過但仍有相同資產與弱點"], 1)
            result = stable["設備識別複核"]
            self.assertEqual(result[field], 1)
            self.assertEqual(result["設備弱點變化"], {"持續出現": 13, "本期未見": 0,
                             "本期出現而前期未見": 1, "三期中首次出現": 0})
            two = periods.device_review(reports[1:], hashes[1:], {h: mapping[h] for h in hashes[1:]})
            self.assertIsNone(two["設備弱點變化"]["三期中首次出現"])
            self.assertIsNone(two[field])
            self.assertFalse(result["已查驗修復"])
            last = mapping[hashes[-1]]
            last["A01"] = "PRIVATE_REPLACEMENT"
            changed = save()
            self.assertNotIn("持續項目變化", changed)
            self.assertIsNone(changed["驗收追蹤"]["回報通過但仍有相同資產與弱點"])
            self.assertEqual(changed["設備識別複核"]["相同代碼換機"], 1)
            self.assertIsNone(changed["設備識別複核"][field])
            self.assertIsNone(changed["設備識別複核"]["設備弱點變化"])
            last["A01"], last["A02"] = "PRIVATE_A02", "PRIVATE_A01"
            switched = save()["設備識別複核"]
            self.assertEqual(switched["同設備重編"], 2)
            self.assertTrue(switched["需人工核對"])
            self.assertEqual(switched[field], 0)
            last["A01"] = last["A02"]
            with self.assertRaises(ValueError):
                periods.device_review(reports, hashes, mapping)
            del last["A01"]
            with self.assertRaises(ValueError):
                periods.device_review(reports, hashes, mapping)
            with self.assertRaises(ValueError):
                periods.device_review(reports[::-1], hashes, None)
            with self.assertRaises(ValueError):
                periods.device_review(reports, hashes, {})

    def test_ranking_metrics(self):
        rows = {k: ("a", "v", "P1", score) for k, score in zip("abcd", [90, 80, 80, 10])}
        hashes = ("a"*64, "b"*64)
        labels = dict(previous_sha256=hashes[0], current_sha256=hashes[1], k=2,
                      events=dict(a=True, b=False, c=True, d=True))
        # 第二、三名同分，取前兩名的期望命中數為 1.5。
        result = periods.ranking_metrics(rows, hashes, labels)
        self.assertAlmostEqual(result["precision_at_k"], 0.75)
        self.assertAlmostEqual(result["recall_at_k"], 0.5)
        self.assertAlmostEqual(result["ndcg_at_k"], 0.8065735964)
        self.assertEqual(result, periods.ranking_metrics(dict(reversed(rows.items())), hashes, labels))
        for invalid in [dict(k=True), dict(k=5), dict(k=0), dict(previous_sha256="x"),
                        dict(current_sha256="x"), dict(events={}), dict(events=dict(labels["events"], a=1))]:
            with self.assertRaises(ValueError):
                periods.ranking_metrics(rows, hashes, {**labels, **invalid})
        zero = periods.ranking_metrics(rows, hashes, dict(labels, events=dict.fromkeys(rows, False)))
        self.assertIsNone(zero["recall_at_k"])
        self.assertIsNone(zero["ndcg_at_k"])
        self.assertEqual(zero["precision_at_k"], 0)

    def test_cli(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "report.json"
            path.write_text(json.dumps(self.new), encoding="utf-8")
            cmd = [sys.executable, "-X", "utf8", str(ROOT / "scripts/compare_reports.py"),
                   str(ROOT / "tests/fixtures/full-report.json"), str(path)]
            good = subprocess.run(cmd, check=True, capture_output=True, encoding="utf-8")
            invalid = Path(tmp) / "PRIVATE-devices.json"
            invalid.write_text("null", encoding="utf-8")
            bad = subprocess.run([*cmd, "--devices", str(invalid)], capture_output=True, encoding="utf-8")
            self.assertNotEqual(bad.returncode, 0)
            self.assertFalse(bad.stdout)
            self.assertNotIn("PRIVATE", bad.stderr)
            self.assertEqual(json.loads(good.stdout)["本期未見"], 0)
            self.assertIn("未核實來源", json.loads(good.stdout)["查核範圍"])
            reviews = Path(tmp) / "reviews.json"
            reviews.write_text(json.dumps(dict(previous_sha256=periods.read_document(Path(cmd[-2]))[1],
                                                current_sha256=periods.read_document(path)[1], reviews=[])))
            audit = subprocess.run([*cmd, "--reviews", str(reviews)], check=True, capture_output=True, encoding="utf-8")
            self.assertEqual(json.loads(audit.stdout)["驗收追蹤"]["未回報"], 8)
            events = dict.fromkeys(periods.snapshot(self.old)[3], True)
            labels = Path(tmp) / "labels.json"
            labels.write_text(json.dumps(dict(previous_sha256=periods.read_document(Path(cmd[-2]))[1],
                                              current_sha256=periods.read_document(path)[1], k=5, events=events)))
            scored = subprocess.run([*cmd, "--outcomes", str(labels)], check=True, capture_output=True, encoding="utf-8")
            self.assertEqual(json.loads(scored.stdout)["排序驗證"]["ndcg_at_k"], 1)
            self.assertNotIn("F001", scored.stdout)
            path.write_text(json.dumps(self.new) + " ")
            self.assertNotEqual(subprocess.run([*cmd, "--reviews", str(reviews)], capture_output=True).returncode, 0)
            path.write_text('{"PRIVATE":1,"PRIVATE":2}', encoding="utf-8")
            bad = subprocess.run(cmd, capture_output=True, encoding="utf-8")
            self.assertNotEqual(bad.returncode, 0)
            self.assertNotIn("PRIVATE", bad.stderr)
            self.assertFalse(bad.stdout)
