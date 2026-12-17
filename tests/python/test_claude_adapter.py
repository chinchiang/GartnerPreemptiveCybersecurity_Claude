"""Claude Messages API 離線契約測試，不安裝 SDK 或連線。"""
import contextlib
import io
import os
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import MagicMock, patch

from fake_sdk import VALID_JSON, load_platform_script


def reply(text, reason="end_turn", kind="text"):
    return SimpleNamespace(stop_reason=reason, content=[SimpleNamespace(type=kind, text=text)])


class ClaudeTest(unittest.TestCase):
    def setUp(self):
        self.module = load_platform_script("claude")
        self.sdk = MagicMock()
        self.http = MagicMock()
        self.create = self.sdk.Anthropic.return_value.messages.create
        self.enterContext(patch.dict(sys.modules, anthropic=self.sdk, httpx2=self.http))
        self.enterContext(patch.dict(os.environ, ANTHROPIC_API_KEY="private-marker", ANTHROPIC_MODEL="env-model"))
        os.environ.pop("ANTHROPIC_BASE_URL", None)
        self.out = Path(self.enterContext(tempfile.TemporaryDirectory())) / "out"

    def execute(self, *extra):
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf), contextlib.redirect_stderr(buf):
            code = self.module.analysis_workflow.main(self.module.ClaudeAdapter(),
                                                      ["--output-dir", str(self.out), *extra])
        self.assertNotIn("private-marker", buf.getvalue())
        return code

    def test_messages(self):
        self.create.side_effect = [reply("# 報告"), reply(VALID_JSON)]
        self.assertEqual(self.execute("--model", "chosen", "--max-tokens", "5000"), 0)
        self.assertEqual(self.create.call_count, 2)
        for call in self.sdk.Anthropic.call_args_list:
            opts = call.kwargs
            self.assertEqual(opts["base_url"], "https://api.anthropic.com")
            self.assertEqual(opts["api_key"], "private-marker")
            self.assertEqual(opts["max_retries"], 0)
            self.assertEqual(opts["timeout"], 600)
            self.assertIs(opts["http_client"], self.http.Client.return_value.__enter__.return_value)
        self.http.Client.assert_called_with(verify=True, trust_env=False, follow_redirects=False, timeout=600)
        first, second = [c.kwargs for c in self.create.call_args_list]
        self.assertEqual(set(first), {"model", "system", "messages", "max_tokens"})
        self.assertEqual((first["model"], first["max_tokens"]), ("chosen", 5000))
        self.assertEqual(first["system"], second["system"])
        self.assertEqual([m["role"] for m in second["messages"]], ["user", "assistant", "user"])
        self.assertEqual(second["messages"][1]["content"], "# 報告")
        self.assertTrue((self.out / "claude-output.json").exists())
        self.assertTrue((self.out / "claude-report.md").exists())

    def test_preflight(self):
        for opts in ({"ANTHROPIC_BASE_URL": "https://invalid.example"}, {"ANTHROPIC_API_KEY": ""}):
            with patch.dict(os.environ, opts):
                self.assertEqual(self.execute("--dry-run"), 0)
                self.assertEqual(self.execute(), 1)
        self.sdk.Anthropic.assert_not_called()
        self.http.Client.assert_not_called()

    def test_rejected_replies_and_errors(self):
        for bad in (reply("half", "max_tokens"), reply("wait", "pause_turn"), reply("x", "refusal"),
                    reply("data", None), reply("x", kind="tool_use"), reply(" "), reply("private-marker"),
                    reply("<script>"), TimeoutError("private-marker")):
            with self.subTest(bad=bad):
                self.create.reset_mock()
                self.create.side_effect = [bad, reply(VALID_JSON)]
                self.assertEqual(self.execute(), 1)
                self.create.assert_called_once()
                self.assertEqual(self.create.call_args.kwargs["model"], "env-model")
                self.assertFalse(self.out.exists())

    def test_second_turn_truncation(self):
        self.create.side_effect = [reply("# 報告"), reply("{}", "max_tokens")]
        self.assertEqual(self.execute(), 1)
        self.assertEqual(self.create.call_count, 2)
        self.assertFalse(self.out.exists())
