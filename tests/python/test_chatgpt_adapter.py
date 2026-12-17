"""ChatGPT 模型 adapter（skills/chatgpt/api-workflow.py）：OpenAI Responses API，
以假的 openai 模組測試，不連網、不需金鑰與 SDK。

執行：python3 -m unittest discover -s tests/python
"""
import contextlib
import io
import json
import os
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fake_sdk import CHAT_COMPLETIONS, as_modules, assert_stops_on_incomplete, ROOT, blocked, fake_openai_responses, load_platform_script  # noqa: E402

VALID_OUTPUT = (ROOT / "tests/fixtures/full-report.json").read_text(encoding="utf-8")


class ChatGptAdapterTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.module = load_platform_script("chatgpt")

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.out = Path(self.tmp.name) / "out"
        self.env = mock.patch.dict(os.environ, {"OPENAI_API_KEY": "test-key"}, clear=False)
        self.env.start()
        os.environ.pop("OPENAI_MODEL", None)

    def tearDown(self):
        self.env.stop()
        self.tmp.cleanup()

    def run_main(self, *extra, modules=None):
        stdout, stderr = io.StringIO(), io.StringIO()
        with mock.patch.dict(sys.modules, modules or {}), contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
            code = self.module.analysis_workflow.main(self.module.ChatGptAdapter(), ["--output-dir", str(self.out), *extra])
        return code, stdout.getvalue(), stderr.getvalue()


    def test_incomplete_without_a_reason_also_stops(self):
        # status="incomplete" 但 incomplete_details 沒有原因：仍然不完整，不能當成缺值放行
        no_reason = types.SimpleNamespace(output_text="# 報告寫到一半", output=[], status="incomplete",
                                          incomplete_details=types.SimpleNamespace(reason=None))
        openai, record = fake_openai_responses([no_reason, VALID_OUTPUT])
        code, out, err = self.run_main(modules={"openai": openai})
        self.assertEqual((code, len(record["calls"])), (1, 1), err)
        self.assertIn("結束原因：incomplete", err)

    def test_stops_when_the_response_is_incomplete(self):
        # 因輸出上限：status="incomplete"＋reason="max_output_tokens"；其他不完整：reason="content_filter"
        assert_stops_on_incomplete(self, self.run_main, lambda r: as_modules("openai", fake_openai_responses(r)),
                                   calls=lambda rec: len(rec["calls"]), output_limit="max_output_tokens", other_incomplete="content_filter",
                                   missing_value=None, max_tokens_flag=False)

    def test_responses_api_two_stages(self):
        openai, record = fake_openai_responses(["# 報告", VALID_OUTPUT])
        code, out, err = self.run_main(modules={"openai": openai})
        self.assertEqual(code, 0, err)
        self.assertEqual(record["clients"], [{"api_key": None, "base_url": None}])  # 照舊由 SDK 讀 OPENAI_API_KEY／OPENAI_BASE_URL
        report_call, json_call = record["calls"]
        for call in (report_call, json_call):
            self.assertEqual(set(call), {"model", "instructions", "input", "store"})
            self.assertIs(call["store"], False)
            self.assertEqual(call["model"], "gpt-6-astra")
            self.assertIn("7. 平臺備註（ChatGPT）", call["instructions"])  # system 放在 instructions
        self.assertEqual([m["role"] for m in report_call["input"]], ["user"])
        self.assertNotIn("output-schema.json", report_call["input"][0]["content"])  # schema 放在第二段
        self.assertEqual([m["role"] for m in json_call["input"]], ["user", "assistant", "user"])
        self.assertEqual(json_call["input"][1]["content"], "# 報告")
        self.assertIn("output-schema.json", json_call["input"][-1]["content"])
        self.assertIn("ChatGPT API（Responses API）/ gpt-6-astra /", json_call["input"][-1]["content"])  # generated_by
        markdown = (self.out / "chatgpt-report.md").read_text(encoding="utf-8")
        self.assertTrue(markdown.startswith("## 管理摘要（本機產生）"))
        self.assertIn("14 項發現，14 種弱點", markdown)
        self.assertTrue(markdown.endswith("# 報告"))
        self.assertTrue((self.out / "chatgpt-output.json").exists())

    def test_text_is_collected_from_output_items_when_output_text_is_empty(self):
        part = lambda kind, text: types.SimpleNamespace(type=kind, text=text)  # noqa: E731
        response = types.SimpleNamespace(output_text="", output=[
            types.SimpleNamespace(type="reasoning", content=None),
            types.SimpleNamespace(type="message", content=[part("output_text", "# 報告"), part("refusal", "不該出現"),
                                                           part("text", "第二段")]),
        ])
        openai, record = fake_openai_responses([response, VALID_OUTPUT])
        code, out, err = self.run_main(modules={"openai": openai})
        self.assertEqual(code, 0, err)
        markdown = (self.out / "chatgpt-report.md").read_text(encoding="utf-8")
        self.assertTrue(markdown.startswith("## 管理摘要（本機產生）"))
        self.assertIn("14 項發現，14 種弱點", markdown)
        self.assertTrue(markdown.endswith("# 報告\n第二段"))
        self.assertEqual(record["calls"][1]["input"][1]["content"], "# 報告\n第二段")

    def test_reply_without_any_text_exits_1(self):
        for stage, replies in (("report", [types.SimpleNamespace(output_text=None, output=[])]),
                               ("json", ["# 報告", types.SimpleNamespace(output_text="", output=None)])):
            with self.subTest(stage=stage):
                openai, record = fake_openai_responses(replies)
                code, out, err = self.run_main(modules={"openai": openai})
                self.assertEqual(code, 1)
                self.assertIn("API 回覆沒有文字內容", err)
                self.assertFalse((self.out / "chatgpt-output.json").exists())

    def test_missing_api_key_exits_1_before_creating_client(self):
        os.environ.pop("OPENAI_API_KEY")
        openai, record = fake_openai_responses([])
        code, out, err = self.run_main(modules={"openai": openai})
        self.assertEqual(code, 1)
        self.assertIn("未設定環境變數 OPENAI_API_KEY", err)
        self.assertEqual(record["clients"], [])

    def test_missing_sdk_exits_1_with_install_hint(self):
        with blocked("openai"):
            code, out, err = self.run_main()
        self.assertEqual(code, 1)
        self.assertIn("未安裝 openai SDK", err)
        self.assertIn("pip install --require-hashes --only-binary=:all: -r skills/chatgpt/requirements.txt", err)

    def test_model_from_env_and_flag(self):
        os.environ["OPENAI_MODEL"] = "example-env-model"
        for extra, expected in (((), "example-env-model"), (("--model", "example-flag-model"), "example-flag-model")):
            with self.subTest(args=extra):
                openai, record = fake_openai_responses(["# 報告", VALID_OUTPUT])
                code, out, err = self.run_main(*extra, modules={"openai": openai})
                self.assertEqual(code, 0, err)
                self.assertEqual([c["model"] for c in record["calls"]], [expected, expected])
                self.assertIn(f"ChatGPT API（Responses API）/ {expected} /", record["calls"][1]["input"][-1]["content"])

    def test_json_parse_failure_exits_4_and_keeps_raw_reply(self):
        openai, record = fake_openai_responses(["# 報告", "抱歉，這次無法輸出 JSON。"])
        code, out, err = self.run_main(modules={"openai": openai})
        self.assertEqual(code, 4)  # 原本是 2，且沒有 raw.txt
        self.assertEqual((self.out / "chatgpt-output.raw.txt").read_text(encoding="utf-8"), "抱歉，這次無法輸出 JSON。")
        self.assertFalse((self.out / "chatgpt-output.json").exists())
        self.assertTrue((self.out / "chatgpt-report.md").exists())

    def test_output_check_problems_fail_with_exit_4(self):
        openai, record = fake_openai_responses(["# 報告", json.dumps({"meta": {}})])
        code, out, err = self.run_main(modules={"openai": openai})
        self.assertEqual(code, 4)  # 原本是 3；完整判定交給 scripts/check-acceptance.mjs
        self.assertIn("exposure_priorities", err)
        self.assertFalse((self.out / "chatgpt-output.json").exists())

    def test_dry_run_imports_no_sdk_and_prints_full_prompts(self):
        with blocked("openai"):
            code, out, err = self.run_main("--dry-run")
        self.assertEqual(code, 0, err)
        self.assertIn("7. 平臺備註（ChatGPT）", out)
        # 送出的是解析後重新序列化的資料（不是原文），整份 topology 都在範圍內，所以內容完整
        topology = json.loads((ROOT / "examples" / "synthetic-org" / "topology.json").read_text(encoding="utf-8"))
        self.assertIn(json.dumps(topology, ensure_ascii=False), out)
        self.assertIn("output-schema.json", out)  # 第 2 段提示詞
        self.assertNotIn("已載入檔案與筆數", out)  # 資訊訊息在 stderr
        self.assertIn("已載入檔案與筆數", err)
        self.assertFalse(self.out.exists())


if __name__ == "__main__":
    unittest.main()
