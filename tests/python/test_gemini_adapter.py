"""Gemini 模型 adapter（skills/gemini/api-workflow.py）：google-genai 的 Interactions API（預設）與 --compat 的 OpenAI 相容端點兩種呼叫方式，
以假的 google.genai／openai 模組測試，不連網、不需金鑰與 SDK。

執行：python3 -m unittest discover -s tests/python
"""
import contextlib
import io
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fake_sdk import CHAT_COMPLETIONS, as_modules, assert_stops_on_incomplete, ROOT, blocked, fake_google_genai, fake_openai, load_platform_script  # noqa: E402

VALID_OUTPUT = (ROOT / "tests/fixtures/full-report.json").read_text(encoding="utf-8")
JSON_MIME = {"type": "text", "mime_type": "application/json"}


class GeminiAdapterTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.module = load_platform_script("gemini")

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.out = Path(self.tmp.name) / "out"
        self.env = mock.patch.dict(os.environ, {"GEMINI_API_KEY": "test-key"}, clear=False)
        self.env.start()
        for name in ("GEMINI_MODEL", "GEMINI_COMPAT_BASE_URL", "GOOGLE_API_KEY"):
            os.environ.pop(name, None)

    def tearDown(self):
        self.env.stop()
        self.tmp.cleanup()

    def run_main(self, *extra, modules=None):
        stdout, stderr = io.StringIO(), io.StringIO()
        with mock.patch.dict(sys.modules, modules or {}), contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
            code = self.module.analysis_workflow.main(self.module.GeminiAdapter(), ["--output-dir", str(self.out), *extra])
        return code, stdout.getvalue(), stderr.getvalue()


    def test_report_uses_plain_markdown(self):
        code, out, err = self.run_main("--dry-run")
        self.assertEqual(code, 0, err)
        self.assertIn("表格儲存格內禁止使用 HTML 換行標籤", out)

    def test_interactions_path_stops_when_the_interaction_is_incomplete(self):
        # Interaction 只有 status、沒有原因欄位：incomplete 只能當成「可能是輸出上限」，提示照樣寫出 --max-tokens
        assert_stops_on_incomplete(self, self.run_main, fake_google_genai, calls=lambda rec: len(rec["calls"]),
                                   output_limit="incomplete", other_incomplete="budget_exceeded", missing_value=None, max_tokens_flag=True)

    def test_compat_path_stops_when_the_reply_is_incomplete(self):
        assert_stops_on_incomplete(self, self.run_main, lambda r: as_modules("openai", fake_openai(r)), extra=("--compat",),
                                   calls=lambda rec: len(rec["calls"]), **CHAT_COMPLETIONS, max_tokens_flag=True)

    def test_interactions_two_stages_continue_with_previous_interaction_id(self):
        modules, record = fake_google_genai(["# 報告", VALID_OUTPUT])
        code, out, err = self.run_main(modules=modules)
        self.assertEqual(code, 0, err)
        self.assertEqual(record["clients"], [{"api_key": "test-key"}])
        report_call, json_call = record["calls"]
        # 第 1 段：system_instruction 是核心提示詞＋平臺備註，input 是報告的提示詞；不延續任何對話、不要求 JSON、不設 temperature
        self.assertEqual(set(report_call), {"model", "system_instruction", "input", "generation_config"})
        self.assertEqual(report_call["model"], "gemini-3.8-flash")
        self.assertIn("7. 平臺備註（Gemini）", report_call["system_instruction"])
        # #214：思考 token 計入 max_output_tokens；預設上限 32768（gemini-3.8-flash 的輸出上限是 65536），報告段維持模型預設的思考等級
        self.assertEqual(report_call["generation_config"], {"max_output_tokens": 32768})
        self.assertNotIn("output-schema.json", report_call["input"])
        # 第 2 段：延續第 1 段（previous_interaction_id 是它回傳的 id），input 只有 JSON 提示詞；system_instruction 再帶一次
        self.assertEqual(json_call["previous_interaction_id"], "interaction-1")
        self.assertIn("output-schema.json", json_call["input"])
        self.assertNotIn("# 報告", json_call["input"])
        self.assertIn("Gemini API（google-genai）/ gemini-3.8-flash /", json_call["input"])  # generated_by
        self.assertEqual(json_call["system_instruction"], report_call["system_instruction"])
        # JSON 段只是把報告轉成 JSON，思考等級設 low，把上限留給輸出（gemini-3.8-flash 不支援 minimal）
        self.assertEqual(json_call["generation_config"], {"max_output_tokens": 32768, "thinking_level": "low"})
        self.assertEqual({k: v for k, v in json_call["response_format"].items() if k != "schema"}, JSON_MIME)
        markdown = (self.out / "gemini-report.md").read_text(encoding="utf-8")
        self.assertTrue(markdown.startswith("## 管理摘要（本機產生）"))
        self.assertIn("14 項發現，14 種弱點", markdown)
        self.assertTrue(markdown.endswith("# 報告"))
        self.assertTrue((self.out / "gemini-output.json").exists())

    def test_each_stage_prints_its_token_usage_against_the_limit(self):
        # #214：no-intel 的 JSON 段被截斷時沒有用量可查；之後每段都印出輸出與思考 token，跟上限比對
        modules, record = fake_google_genai(["# 報告", VALID_OUTPUT], usage=[
            {"total_output_tokens": 9000, "total_thought_tokens": 2500}, {"total_output_tokens": 14000, "total_thought_tokens": 600}])
        code, out, err = self.run_main("--max-tokens", "20000", modules=modules)
        self.assertEqual(code, 0, err)
        self.assertEqual([c["generation_config"]["max_output_tokens"] for c in record["calls"]], [20000, 20000])
        # #221：total_output_tokens 不含思考 token（第 4 次驗收的 injection 第 1 段，思考 6212 比輸出 5412 還多），分開列出再附合計
        self.assertIn("[資訊] 第 1 段（Markdown 報告）用量：輸出 9000、思考 2500，合計 11500 token／上限 20000", err)
        self.assertIn("[資訊] 第 2 段（JSON）用量：輸出 14000、思考 600，合計 14600 token／上限 20000", err)
        self.assertNotIn("其中", err)

    def test_truncated_stage_still_prints_its_usage_before_stopping(self):
        # 被截斷的那一段最需要用量：思考 token 是否吃掉了上限，要在中止之前印出來
        modules, record = fake_google_genai(["# 報告", ("{", "incomplete")], usage=[
            {"total_output_tokens": 9000, "total_thought_tokens": 2500}, {"total_output_tokens": 11768, "total_thought_tokens": 21000}])
        code, out, err = self.run_main(modules=modules)
        self.assertEqual(code, 1)
        self.assertIn("[資訊] 第 2 段（JSON）用量：輸出 11768、思考 21000，合計 32768 token／上限 32768", err)
        self.assertLess(err.index("第 2 段（JSON）用量"), err.index("回覆不完整"))

    def test_usage_with_only_one_field_prints_that_field_without_a_total(self):
        # 兩個欄位在 SDK 都是選填：只有一個時照樣印出有的那一個，不印合計
        modules, record = fake_google_genai(["# 報告", VALID_OUTPUT], usage=[{"total_output_tokens": 9000}, {"total_thought_tokens": 600}])
        code, out, err = self.run_main(modules=modules)
        self.assertEqual(code, 0, err)
        self.assertIn("[資訊] 第 1 段（Markdown 報告）用量：輸出 9000 token／上限 32768", err)
        self.assertIn("[資訊] 第 2 段（JSON）用量：思考 600 token／上限 32768", err)
        self.assertNotIn("合計", err)

    def test_missing_usage_prints_nothing_and_does_not_fail(self):
        modules, record = fake_google_genai(["# 報告", VALID_OUTPUT])   # 回應的 usage 是 None
        code, out, err = self.run_main(modules=modules)
        self.assertEqual(code, 0, err)
        self.assertNotIn("用量", err)

    def test_json_stage_constrains_output_with_the_schema_in_gemini_supported_keywords(self):
        # #205：只要求 JSON、不帶 schema 時，模型曾把 human_review_points 寫成 schema 本身的樣子（{"type":"array","items":[…]}）。
        # structured-output 文件列出的支援關鍵字裡沒有 allOf；$schema、$id、minLength、maxLength 不支援或被忽略，一律不送
        modules, record = fake_google_genai(["# 報告", VALID_OUTPUT])
        code, out, err = self.run_main(modules=modules)
        self.assertEqual(code, 0, err)
        schema = record["calls"][1]["response_format"]["schema"]
        keys = set()

        def walk(node, parent=None):
            if isinstance(node, dict):
                for key, value in node.items():
                    if parent != "properties":
                        keys.add(key)
                    walk(value, key)
            elif isinstance(node, list):
                for value in node:
                    walk(value, parent)
        walk(schema)
        self.assertEqual(keys & {"$ref", "$defs", "allOf", "$schema", "$id", "minLength", "maxLength"}, set())
        self.assertEqual(schema["required"], ["meta", "data_quality", "exposure_priorities", "attack_path_hypotheses",
                                              "remediation", "validation_plan", "executive_summary", "metrics", "human_review_points"])
        # 區塊的共用欄位（原本以 allOf + $ref 引用 $defs/block）展開到每個區塊，與區塊自己的欄位合併
        quality = schema["properties"]["data_quality"]
        self.assertEqual(quality["properties"]["confidence"]["enum"], ["高", "中", "低"])
        self.assertTrue({"confidence", "basis", "missing_inputs", "requires_human", "files"} <= set(quality["required"]))
        self.assertEqual(schema["properties"]["human_review_points"]["type"], "array")
        self.assertNotIn("verified_counts", schema["properties"]["executive_summary"]["properties"])
        self.assertNotIn("inventory_basis", schema["properties"]["data_quality"]["properties"])
        # #213：結構化輸出會省略選填欄位；每次都要回報的欄位必須以 required 送出，Gemini 才會寫出空陣列而不是整欄省略
        self.assertEqual(quality["properties"]["files"]["items"]["required"], ["name", "records", "missing_fields", "anomalies"])
        self.assertIn("blocking_controls", schema["properties"]["attack_path_hypotheses"]["properties"]["items"]["items"]["required"])
        self.assertNotIn("evidence", schema["properties"]["attack_path_hypotheses"]["properties"]["items"]["items"]["required"])
        self.assertEqual(schema["properties"]["exposure_priorities"]["properties"]["items"]["items"]["properties"]["priority"]["enum"],
                         ["P1", "P2", "P3", "P4"])

    def test_rejected_schema_falls_back_once_to_json_mode_without_schema(self):
        # 文件寫「Very large or deeply nested schemas may be rejected」（400 INVALID_ARGUMENT）：退回只要求 JSON，不放棄 JSON 模式
        modules, record = fake_google_genai(["# 報告", VALID_OUTPUT], reject_schema=True)
        code, out, err = self.run_main(modules=modules)
        self.assertEqual(code, 0, err)
        self.assertEqual(len(record["calls"]), 3)
        rejected, retried = record["calls"][1:]
        self.assertIn("schema", rejected["response_format"])
        self.assertEqual(retried["response_format"], JSON_MIME)
        self.assertEqual({**retried, "response_format": rejected["response_format"]}, rejected)   # 只拿掉 schema，其餘參數照舊
        self.assertIn("[警告] 帶 schema 的 JSON 模式被端點拒絕", err)
        self.assertNotIn("[警告] JSON 模式被端點拒絕", err)
        self.assertTrue((self.out / "gemini-output.json").exists())

    def test_fallback_stops_when_authorization_expires(self):
        modules, record = fake_google_genai(["# 報告", VALID_OUTPUT], reject_response_format=True)
        workflow = self.module.analysis_workflow
        check = workflow.enforce_authorization

        def expire(*args):
            if len(record["calls"]) == 2:
                raise workflow.Abort("授權到期")
            return check(*args)

        with mock.patch.object(workflow, "enforce_authorization", expire):
            code, _, err = self.run_main(modules=modules)
        self.assertEqual(code, 1, err)
        self.assertIn("授權到期", err)
        self.assertEqual(len(record["calls"]), 2)
        self.assertFalse(self.out.exists())

    def test_rejected_json_mode_falls_back_to_schema_less_json_then_no_response_format(self):
        modules, record = fake_google_genai(["# 報告", VALID_OUTPUT], reject_response_format=True)
        code, out, err = self.run_main(modules=modules)
        self.assertEqual(code, 0, err)
        self.assertEqual(len(record["calls"]), 4)
        with_schema, without_schema, plain = record["calls"][1:]
        self.assertIn("schema", with_schema["response_format"])
        self.assertEqual(without_schema["response_format"], JSON_MIME)
        self.assertNotIn("response_format", plain)
        self.assertEqual({**plain, "response_format": JSON_MIME}, without_schema)   # 只拿掉 response_format，其餘參數照舊
        self.assertIn("[警告] 帶 schema 的 JSON 模式被端點拒絕", err)
        self.assertIn("[警告] JSON 模式被端點拒絕", err)
        self.assertTrue((self.out / "gemini-output.json").exists())

    def test_no_json_mode_sends_no_response_format(self):
        modules, record = fake_google_genai(["# 報告", VALID_OUTPUT])
        code, out, err = self.run_main("--no-json-mode", modules=modules)
        self.assertEqual(code, 0, err)
        self.assertEqual(len(record["calls"]), 2)
        self.assertNotIn("response_format", record["calls"][1])
        self.assertEqual(record["calls"][1]["previous_interaction_id"], "interaction-1")

    def test_compat_two_stages_send_full_messages_and_json_object(self):
        openai, record = fake_openai(["# 報告", VALID_OUTPUT])
        code, out, err = self.run_main("--compat", modules={"openai": openai})
        self.assertEqual(code, 0, err)
        self.assertEqual(record["clients"], [{"api_key": "test-key", "base_url": "https://generativelanguage.googleapis.com/v1beta/openai/"}])
        report_call, json_call = record["calls"]
        self.assertEqual(set(report_call), {"model", "messages", "max_tokens"})   # 第 1 段不要求 JSON、不設 temperature
        self.assertEqual((report_call["model"], report_call["max_tokens"]), ("gemini-3.8-flash", 32768))
        self.assertEqual([m["role"] for m in report_call["messages"]], ["system", "user"])
        self.assertIn("7. 平臺備註（Gemini）", report_call["messages"][0]["content"])
        self.assertEqual([m["role"] for m in json_call["messages"]], ["system", "user", "assistant", "user"])
        self.assertEqual(json_call["messages"][2]["content"], "# 報告")
        self.assertIn("Gemini API（OpenAI 相容端點）/ gemini-3.8-flash /", json_call["messages"][-1]["content"])  # generated_by
        self.assertEqual(json_call["response_format"], {"type": "json_object"})
        self.assertTrue((self.out / "gemini-output.json").exists())

    def test_compat_base_url_from_env_and_rejected_json_mode_is_retried_once(self):
        os.environ["GEMINI_COMPAT_BASE_URL"] = "https://example.invalid/v1"
        openai, record = fake_openai(["# 報告", VALID_OUTPUT], reject_response_format=True)
        code, out, err = self.run_main("--compat", modules={"openai": openai})
        self.assertEqual(code, 0, err)
        self.assertEqual(record["clients"][0]["base_url"], "https://example.invalid/v1")
        self.assertEqual(len(record["calls"]), 3)
        self.assertEqual(record["calls"][1]["response_format"], {"type": "json_object"})
        self.assertNotIn("response_format", record["calls"][2])
        self.assertIn("[警告] JSON 模式被端點拒絕", err)

    def test_missing_gemini_api_key_exits_1_even_with_google_api_key(self):
        os.environ.pop("GEMINI_API_KEY")
        for env in ({}, {"GOOGLE_API_KEY": "google-key"}):   # SDK 自己會讀 GOOGLE_API_KEY，腳本不讓它默默換掉金鑰
            for extra in ((), ("--compat",)):
                with self.subTest(env=env, args=extra), mock.patch.dict(os.environ, env):
                    modules, genai_record = fake_google_genai([])
                    openai, openai_record = fake_openai([])
                    code, out, err = self.run_main(*extra, modules={**modules, "openai": openai})
                    self.assertEqual(code, 1)
                    self.assertIn("GEMINI_API_KEY", err)
                    self.assertEqual((genai_record["clients"], openai_record["clients"]), ([], []))

    def test_missing_sdk_exits_1_with_install_hint_for_each_mode(self):
        for blocked_modules, extra, sdk in ((("google", "google.genai"), (), "google-genai"), (("openai",), ("--compat",), "openai")):
            with self.subTest(sdk=sdk):
                with blocked(*blocked_modules):
                    code, out, err = self.run_main(*extra)
                self.assertEqual(code, 1)
                self.assertIn(f"未安裝 {sdk} SDK", err)
                self.assertIn("pip install --require-hashes --only-binary=:all: -r skills/gemini/requirements.txt", err)

    def test_dry_run_imports_no_sdk_and_needs_no_api_key(self):
        os.environ.pop("GEMINI_API_KEY")
        with blocked("google", "google.genai", "openai"):
            code, out, err = self.run_main("--dry-run")
        self.assertEqual(code, 0, err)
        self.assertIn("7. 平臺備註（Gemini）", out)
        self.assertIn("output-schema.json", out)   # 第 2 段提示詞
        self.assertIn("https://generativelanguage.googleapis.com/v1beta/openai/", err)

    def test_model_from_env_and_flag_for_each_mode(self):
        os.environ["GEMINI_MODEL"] = "gemini-4-argon"
        for extra, expected in (((), "gemini-4-argon"), (("--model", "gemini-3.6-flash"), "gemini-3.6-flash")):
            for mode in ((), ("--compat",)):
                with self.subTest(args=extra + mode):
                    modules, genai_record = fake_google_genai(["# 報告", VALID_OUTPUT])
                    openai, openai_record = fake_openai(["# 報告", VALID_OUTPUT])
                    code, out, err = self.run_main(*extra, *mode, modules={**modules, "openai": openai})
                    self.assertEqual(code, 0, err)
                    calls = openai_record["calls"] if mode else genai_record["calls"]
                    self.assertEqual([c["model"] for c in calls], [expected, expected])


if __name__ == "__main__":
    unittest.main()
