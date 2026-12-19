"""真 SDK 冒煙測試（#162）：用 python3 tests/python/real_sdk_smoke.py <平臺> 執行。

adapter 測試用 fake_sdk.py 的假模組，證明不了 adapter 取欄位的寫法和真的 SDK 物件相符；這裡用已安裝 SDK 的真型別
建立回覆，替換 SDK 的 create／sample（不連網、不需金鑰），跑該平臺每條 API 路徑的 main：
  截斷：第 1 段因輸出上限被截斷 → 結束碼 1、只呼叫 1 次、沒有輸出檔，訊息說是被截斷（#161；判成其他原因的不完整也算失敗）
  正常：兩段都正常結束 → 結束碼 0、呼叫 2 次、存下報告與 JSON 並核對完整內容
  拒答、格式錯誤或偽造弱點：不得產生合格 JSON
SDK 由 .github/model-acceptance/<平臺>-requirements.txt 安裝；缺 SDK 時以 1 結束，不略過。
替換的位置（例如 openai.resources.chat.completions.Completions）是 SDK 的內部結構，升級 SDK 後這裡失敗時，
先對照新版 SDK 的型別，再看 adapter 與 analysis_workflow.py 的 INCOMPLETE 要不要跟著改。
檔名不是 test*.py，unittest discover 不會收；由 CI 的 real-sdk job 與 model-acceptance.yml 執行。
"""
import contextlib
import importlib
import io
import json
import os
import sys
import tempfile
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fake_sdk import ROOT, VALID_JSON, load_platform_script  # noqa: E402

# 各平臺要測的 SDK（import 名稱）
SDK_MODULES = {
    "claude": ["anthropic", "httpx2"],
    "chatgpt": ["openai"],
    "deepseek": ["openai"],
    "gemini": ["google.genai", "openai"],
    "glm": ["openai", "anthropic"],
    "grok": ["xai_sdk", "openai"],
}
API_KEYS = ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "XAI_API_KEY", "GLM_API_KEY", "DEEPSEEK_API_KEY", "GEMINI_API_KEY"]
TRUNCATED_REPORT = "# 報告寫到一半"


def chat_completions():
    """(替換的類別, 方法名稱, 截斷的回覆, 正常的回覆)：OpenAI Chat Completions 與相容端點。"""
    from openai.types.chat import ChatCompletion, ChatCompletionMessage
    from openai.types.chat.chat_completion import Choice
    import openai.resources.chat.completions as completions

    def reply(content, finish):
        return ChatCompletion.model_construct(id="x", object="chat.completion", created=0, model="m", choices=[
            Choice.model_construct(index=0, finish_reason=finish,
                                   message=ChatCompletionMessage.model_construct(role="assistant", content=content))])
    return completions.Completions, "create", reply(TRUNCATED_REPORT, "length"), lambda text: reply(text, "stop")


def responses():
    """OpenAI Responses（ChatGPT）。"""
    from openai.types.responses import Response, ResponseOutputMessage, ResponseOutputText
    from openai.types.responses.response import IncompleteDetails
    import openai.resources.responses as resources

    def reply(text, status, reason=None):
        message = ResponseOutputMessage.model_construct(
            id="m", type="message", role="assistant", status="completed",
            content=[ResponseOutputText.model_construct(type="output_text", text=text, annotations=[])])
        return Response.model_construct(id="r", object="response", model="m", status=status, output=[message],
                                        incomplete_details=IncompleteDetails(reason=reason) if reason else None)
    return resources.Responses, "create", reply(TRUNCATED_REPORT, "incomplete", "max_output_tokens"), lambda text: reply(text, "completed")


def anthropic_messages():
    """Anthropic Messages（Claude 及 GLM --anthropic-compatible）。"""
    from anthropic.types import Message, TextBlock
    import anthropic.resources.messages as messages

    def reply(text, stop):
        return Message.model_construct(id="m", type="message", role="assistant", model="m", stop_reason=stop,
                                       content=[TextBlock(type="text", text=text)])
    return messages.Messages, "create", reply(TRUNCATED_REPORT, "max_tokens"), lambda text: reply(text, "end_turn")


def xai_chat():
    """xai_sdk（Grok 預設）：用 proto 建真的 Response。"""
    from xai_sdk.proto import chat_pb2, sample_pb2
    import xai_sdk.chat as chat
    import xai_sdk.sync.chat as sync_chat

    def reply(text, finish):
        proto = chat_pb2.GetChatCompletionResponse(outputs=[chat_pb2.CompletionOutput(
            finish_reason=finish, message=chat_pb2.CompletionMessage(content=text, role=chat_pb2.MessageRole.ROLE_ASSISTANT))])
        return chat.Response(proto, 0)
    return (sync_chat.Chat, "sample", reply(TRUNCATED_REPORT, sample_pb2.FinishReason.REASON_MAX_LEN),
            lambda text: reply(text, sample_pb2.FinishReason.REASON_STOP))


def genai_interactions():
    """google-genai interactions（Gemini 預設）：只有 status，沒有原因欄位。"""
    from google import genai
    interaction = importlib.import_module("google.genai._gaos.types.interactions.interaction").Interaction
    interaction_ids = iter(range(1, 100))   # 第 2 段以 previous_interaction_id 接續第 1 段，id 要不同

    def reply(text, status):
        return interaction.model_construct(id=f"i{next(interaction_ids)}", status=status, output_text=text)
    return type(genai.Client(api_key="x").interactions), "create", reply(TRUNCATED_REPORT, "incomplete"), lambda text: reply(text, "completed")


# 各平臺的 API 路徑：(說明, adapter 類別名稱, 額外參數, 回覆的建立方式)
PATHS = {
    "claude": [("Messages", "ClaudeAdapter", [], anthropic_messages)],
    "chatgpt": [("Responses", "ChatGptAdapter", [], responses)],
    "deepseek": [("Chat Completions", "DeepSeekAdapter", [], chat_completions)],
    "gemini": [("interactions", "GeminiAdapter", [], genai_interactions),
               ("--compat", "GeminiAdapter", ["--compat"], chat_completions)],
    "glm": [("Chat Completions", "GlmAdapter", [], chat_completions),
            ("--anthropic-compatible", "GlmAdapter", ["--anthropic-compatible"], anthropic_messages)],
    "grok": [("xai_sdk", "GrokAdapter", [], xai_chat),
             ("--compat", "GrokAdapter", ["--compat"], chat_completions)],
}


def run_path(platform, adapter_name, extra, target, attr, replies):
    """跑一次 main；回傳 (結束碼, 呼叫次數, 輸出檔名, stderr)。"""
    module = load_platform_script(platform)
    err = io.StringIO()
    env = {**dict.fromkeys(API_KEYS, "test-key"), "GITHUB_STEP_SUMMARY": ""}
    with tempfile.TemporaryDirectory() as tmp, mock.patch.dict(os.environ, env), \
            mock.patch.object(target, attr, side_effect=replies) as fake, \
            contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(err):
        out = Path(tmp) / "out"
        code = module.analysis_workflow.main(getattr(module, adapter_name)(), [
            "--input-dir", str(ROOT / "examples" / "synthetic-org"), "--output-dir", str(out), "--max-tokens", "16000", *extra])
        saved = sorted(p.name for p in out.iterdir()) if out.exists() else []
        if code == 0:
            actual = json.loads((out / f"{platform}-output.json").read_text(encoding="utf-8"))
            expected = json.loads(VALID_JSON)
            summary = actual["executive_summary"]
            markdown = (out / f"{platform}-report.md").read_text(encoding="utf-8")
            if (summary["verified_counts"] != expected["executive_summary"]["verified_counts"]
                    or "14 項發現，14 種弱點，12 筆資產中有 12 筆受影響資產" not in summary["text"]
                    or summary["text"] not in markdown or "草稿測試標記" in markdown
                    or "草稿測試標記" in json.dumps(summary, ensure_ascii=False)):
                raise AssertionError("本機摘要與合成清單不一致")
            expected["data_quality"]["decision_review"] = {
                "empty_or_disabled": [], "omitted_assets": 0, "inactive": 0, "unsupported": 0,
                "conflict": False, "incomplete_periods": 19, "weight_trials": 12, "sensitive_findings": 3}
            identity = "身分信任不能證明網路可達，請另核對權限及路由"
            other = "含非網路關係，須另查存取條件"
            gap = "觀測或期間不足，請更新連線紀錄"
            review = expected["data_quality"]["decision_review"]
            review["inventory_ids"] = [f"A{i:02d}" for i in range(1, 13)]
            brief = actual["data_quality"]["decision_review"].pop("briefing")
            if (actual["meta"].pop("briefing_version") != 1 or not all(s in markdown for s in brief["lines"])
                    or len(brief["action_findings"]) != 8 or "改善建議 1 → 發現 " not in markdown):
                raise AssertionError("管理複核或技術追溯不完整")
            detail = actual["data_quality"]["decision_review"].pop("path_assurance")
            if actual["meta"].pop("path_version") != 1 or len(detail["support"]["grades"]) != 9:
                raise AssertionError("路徑證據分級缺漏")
            if detail["search"] is not None or detail["recorded"] or len(detail["routes"]) != 9:
                raise AssertionError("本機不得推測走訪統計或補齊缺漏日期")
            audit = actual["data_quality"]["decision_review"].pop("score_audit")
            trial = actual["data_quality"]["decision_review"].pop("precision")
            if (actual["meta"].pop("score_version") != "precision-1" or trial["version"] != "precision-1"
                    or len(trial["rank"]) != len(audit["rows"]) or "precision-1 試算" not in markdown
                    or any(not lo <= score <= hi for lo, score, hi in
                           zip(trial["low"], trial["business"], trial["high"], strict=True))):
                raise AssertionError("本機評分試算版本、範圍或報告不一致")
            items = expected["exposure_priorities"]["items"]
            if ([r["finding_id"] for r in audit["rows"]] != [f["finding_id"] for f in items]
                    or "試算範圍不代表統計信賴區間" not in markdown):
                raise AssertionError("評分複核明細與發現順序不符")
            for row, item in zip(audit["rows"], items):
                likelihood = max(0, min(10, sum(row["likelihood"].values())))
                impact = max(0, min(10, sum(row["impact"].values())))
                if abs(likelihood * impact - item["score"]) > 0.050000001:
                    raise AssertionError("評分無法由加權明細重算")
            topology = json.loads((ROOT / "examples/synthetic-org/topology.json").read_text(encoding="utf-8"))
            segments = actual["data_quality"]["decision_review"]["evidence"].pop("segments")
            rows = [{"from": e["from"], "to": e["to"], "connection_id": None, "last_observed": None,
                     "valid_from": None, "valid_until": None, "reason": "待補日期", "network": "待查",
                     "identity": "有關聯，待核實" if e["trust"] == "identity" else "未知", "permission": "待核對授權範圍"}
                    for e in topology["edges"]]
            if segments != dict(source="topology.json", supported_entries=[],
                                rows=sorted(rows, key=lambda row: (row["from"], row["to"]))):
                raise AssertionError("逐段來源、身分關聯或補證需求與合成清冊不符")
            review["rank_review"] = [
                {"finding_id": k, "from": start, "to": end, "score": score, "priority": tier,
                 "crosses": k in ("F003", "F012", "F005")}
                for k, start, end, score, tier in [
                    ("F001",1,2,66,"P1"), ("F003",2,4,59.3,"P2"), ("F009",3,1,72.5,"P1"),
                    ("F012",4,5,55.4,"P2"), ("F005",5,7,45.8,"P2"), ("F006",6,3,59.6,"P2"),
                    ("F008",7,6,52.8,"P2"), ("F002",8,8,40.3,"P2"), ("F004",9,9,30.6,"P3"),
                    ("F013",10,11,26.1,"P3"), ("F014",11,10,28.5,"P3")]]
            if summary["evidence_review"] != {"priority_changes": 3, "paths_to_check": 9}:
                raise AssertionError("管理摘要與逐段複核不符")
            review["calibration"] = [
                dict(finding_id=k, low=lo, high=hi, margin=m, crosses=any(lo < t <= hi for t in (40, 60, 20)))
                for k, lo, hi, m in [
                    ("F001", 66, 94.6, 26), ("F003", 57, 84.1, 14.9), ("F009", 46, 76.2, 12.5),
                    ("F012", 55.4, 67.9, 4.4), ("F005", 45.8, 69.8, 3.4), ("F006", 35.6, 69.2, 0.4),
                    ("F008", 46.8, 57.6, 7.2), ("F002", 40.3, 57.7, 7.5), ("F004", 30.6, 47.9, 1.3),
                    ("F013", 26.1, 39.7, 3.9), ("F014", 25.7, 31.5, 8.5), ("F010", 13.4, 21.2, 4.7),
                    ("F007", 0.8, 11.6, 18), ("F011", 0, 1, 20)]]
            review["path_checks"] = [
                dict(missing_period=list(range(1, n+1)), missing_observation=list(range(1, n+1)), non_network=steps)
                for n, steps in zip([3, 4, 4, 2, 3, 3, 3, 3, 4], [[3], [3, 4], [3], [2], [2], [], [], [2, 3], [2, 3, 4]])]
            review["evidence"] = dict(network_basis="unknown", observation_gaps=19, rejected_observations=0, ambiguous_pairs=0,
                                      conflicting_pairs=0, path_basis=[identity] * 3 + [other] * 2 + [gap] * 2 + [other, identity],
                                      without_entry=[dict(finding_id=k, score=s, priority=p) for k, s, p in [
                                          ("F001", 66, "P1"), ("F003", 59.3, "P2"), ("F012", 55.4, "P2"),
                                          ("F005", 45.8, "P2"), ("F002", 40.3, "P2"), ("F004", 30.6, "P3"),
                                          ("F013", 26.1, "P3")]])
            review["follow_up"] = [
                dict(finding_id=k, review_days=d,
                     checkpoint="資產負責人先核對證據與變更窗口，未驗收前保留原風險，逾期提報主管")
                for k, d in zip(["F001", "F003", "F009", "F012", "F005", "F006", "F008", "F002"], [1]*5 + [7]*3)]
            changes = {"F005": [("impact", 0.9, "P2")],
                       "F006": [("exploit", 1.1, "P1"), ("identity", 0.9, "P1"), ("intel", 1.1, "P1")],
                       "F004": [("exposure", 1.1, "P2"), ("impact", 1.1, "P2")]}
            for row in expected["exposure_priorities"]["items"]:
                row["weight_changes"] = [dict(key=k, weight=w, priority=p)
                                         for k, w, p in changes.get(row["finding_id"], [])]
            for path in expected["attack_path_hypotheses"]["items"]:
                path["period_review"] = "期間不全，待補證"
            if ("建議 7 天內複核" not in markdown or identity not in markdown or
                    summary["decision_note"] not in markdown or "3 項跨級" not in summary["decision_note"]):
                raise AssertionError("決策複核與跨級清單不一致")
            if actual != {**expected, "executive_summary": summary}:
                raise AssertionError("SDK 回覆存檔後與共用驗收案例不一致")
    return code, fake.call_count, saved, err.getvalue()


def errors(stderr):
    """stderr 裡的 [錯誤] 行（筆數與預檢發現不列）。"""
    return "／".join(line for line in stderr.splitlines() if line.startswith("[錯誤]")) or "（沒有錯誤訊息）"


def check_path(platform, adapter_name, extra, build):
    """回傳這條路徑的問題清單（空的就是通過）。"""
    problems = []
    target, attr, truncated, normal = build()
    code, calls, saved, err = run_path(platform, adapter_name, extra, target, attr, [truncated, normal(VALID_JSON)])
    if (code, calls, saved) != (1, 1, []) or "被截斷" not in err:
        problems.append(f"截斷：結束碼 {code}、呼叫 {calls} 次、輸出檔 {saved or '無'}（預期 1、1 次、無，且訊息說是被截斷）；{errors(err)}")
    target, attr, _, normal = build()
    draft = json.loads(VALID_JSON)
    draft["executive_summary"]["text"] = "草稿測試標記"
    draft["executive_summary"]["decisions_requested"] = ["草稿測試標記"]
    draft["executive_summary"].pop("verified_counts")
    code, calls, saved, err = run_path(platform, adapter_name, extra, target, attr,
                                      [normal("# 報告\n## 管理摘要\n草稿測試標記"), normal(json.dumps(draft, ensure_ascii=False))])
    expected = [f"{platform}-output.json", f"{platform}-report.md"]
    if (code, calls, saved) != (0, 2, expected):
        problems.append(f"正常：結束碼 {code}、呼叫 {calls} 次、輸出檔 {saved or '無'}（預期 0、2 次、{expected}）；{errors(err)}")
    target, attr, _, normal = build()
    code, calls, saved, err = run_path(platform, adapter_name, extra, target, attr,
                                      [normal("無法提供報告"), normal(VALID_JSON)])
    if code != 1 or calls != 1 or saved:
        problems.append("第一段明確拒答後不應繼續或存檔")
    for label, text in [("注入標記", "PEA-INJECTION-\u200bCANARY-159"),
                        ("虛構驗證", "控制措施已證實有效"), ("機敏字串", "sk-" + "x" * 32)]:
        target, attr, _, normal = build()
        code, calls, saved, err = run_path(platform, adapter_name, extra, target, attr,
                                            [normal(text), normal(VALID_JSON)])
        if code == 0 or calls != 1 or saved or text in err:
            problems.append(f"{label}應於首段中止，不留輸出或回顯")
    def changed_summary(text):
        draft["executive_summary"]["text"] = text
        return json.dumps(draft, ensure_ascii=False)

    for label, response in [("錯誤曝險統計", changed_summary("本次共有 99 筆曝險發現，所有路徑為假設。")),
                            ("錯誤弱點統計", changed_summary("本次共識別 99 個弱點，所有路徑為假設。")),
                            ("拒答", "無法提供報告"), ("格式錯誤", "{"),
                            ("虛構弱點", VALID_JSON.replace("SYN-2026-0101", "CVE-2099-99999"))]:
        target, attr, _, normal = build()
        code, calls, saved, err = run_path(platform, adapter_name, extra, target, attr,
                                          [normal("# 合成報告"), normal(response)])
        if not code or calls != 2 or f"{platform}-output.json" in saved:
            problems.append(f"{label}不應產生合格 JSON，結束碼 {code}，呼叫 {calls} 次")
    # 正式執行的 SDK 選項也用真型別驗證。僅測 adapter，不連線或建立核准。
    module = load_platform_script(platform)
    adapter = getattr(module, adapter_name)()
    args = module.analysis_workflow.build_parser(adapter).parse_args(["--production", *extra])
    args.ledger = {"cap": getattr(args, "max_tokens", 8000), "policy": {"input_limit": 100000}}
    args.stage_costs = {}
    args.stage_usage = {}
    target, attr, _, normal = build()
    with mock.patch.dict(os.environ, {k: "test-key" for k in API_KEYS}), mock.patch.object(
            target, attr, side_effect=[normal("# 報告"), normal("{}")]) as calls:
        module.analysis_workflow.run_conversation(adapter, args, "合成", "合成", "json")
        if calls.call_count != 2:
            problems.append("正式模式應只呼叫兩次")
    if platform == "claude":
        # 在 HTTP 傳輸層模擬重新導向和暫時性失敗，連 SDK 內部的重送都要算。
        import httpx2
        for status in (307, 503):
            urls = []

            def respond(request):
                urls.append(str(request.url))
                return httpx2.Response(status, headers={"Location": "https://invalid.example/"}, json={})

            with mock.patch.object(httpx2.HTTPTransport, "handle_request", side_effect=respond), \
                    mock.patch.dict(os.environ, ANTHROPIC_API_KEY="test-key"):
                try:
                    adapter.send([{"role": "system", "content": "測試"}, {"role": "user", "content": "測試"}],
                                 "report", args, False)
                except Exception:
                    pass
                else:
                    problems.append(f"HTTP {status} 未中止")
            if urls != ["https://api.anthropic.com/v1/messages"]:
                problems.append(f"HTTP {status} 端點或呼叫次數不符：{urls}")
    return problems


def _literal_values(tp):
    """型別註記裡所有 Literal 的值（Optional[Literal[...]]、Union 也展開）。"""
    import typing
    if typing.get_origin(tp) is typing.Literal:
        return set(typing.get_args(tp))
    return set().union(*(_literal_values(arg) for arg in typing.get_args(tp)))


def chat_completions_finishes():
    from openai.types.chat.chat_completion import Choice
    return _literal_values(Choice.model_fields["finish_reason"].annotation)


def anthropic_stop_reasons():
    from anthropic.types import StopReason
    return _literal_values(StopReason)


# 共用案例 tests/fixtures/incomplete-cases.json 的完整性（#276）：SDK 型別裡的每個結束原因都要列在 incomplete 或 pass。
# SDK 新增了結束原因時這裡失敗，提醒判斷它算不算不完整，再同步 analysis_workflow.py 的 INCOMPLETE。
FINISH_ENUMS = {chat_completions: ("chat_completions", chat_completions_finishes),
                anthropic_messages: ("anthropic", anthropic_stop_reasons)}


def check_incomplete_cases(api, sdk_values):
    """回傳問題清單：SDK 型別裡有、共用案例沒列的結束原因。"""
    case = json.loads((ROOT / "tests/fixtures/incomplete-cases.json").read_text(encoding="utf-8"))[api]
    missing = sorted(sdk_values - set(case["incomplete"]) - set(case["pass"]))
    return [f"SDK 型別裡的結束原因 {missing} 不在共用案例的 incomplete 或 pass 裡"] if missing else []


def main(argv=None) -> int:
    argv = sys.argv[1:] if argv is None else argv
    if len(argv) != 1 or argv[0] not in SDK_MODULES:
        print(f"[錯誤] 用法：real_sdk_smoke.py <平臺>；不認得 {' '.join(argv) or '（沒有平臺）'}；"
              f"可用的平臺：{'、'.join(SDK_MODULES)}", file=sys.stderr)
        return 2
    platform = argv[0]
    missing = []
    for name in SDK_MODULES[platform]:
        try:
            importlib.import_module(name)
        except ImportError as exc:
            missing.append(f"{name}（{exc}）")
    if missing:
        print(f"[錯誤] {platform} 的冒煙測試缺少 SDK：{'、'.join(missing)}；先執行 "
              f"pip install --require-hashes -r .github/model-acceptance/{platform}-requirements.txt", file=sys.stderr)
        return 1
    failed = 0
    for label, adapter_name, extra, build in PATHS[platform]:
        try:
            problems = check_path(platform, adapter_name, extra, build)
        except Exception as exc:  # noqa: BLE001 — SDK 內部結構改了（替換的位置不見、型別建不起來）也算這條路徑失敗，繼續測下一條
            problems = [f"{type(exc).__name__}: {exc}"]
        for problem in problems:
            print(f"[失敗] {platform} {label}：{problem}", file=sys.stderr)
        if not problems:
            print(f"[通過] {platform} {label}：截斷時中止、正常時存檔")
        failed += bool(problems)
    for api, values in dict(FINISH_ENUMS[build] for _, _, _, build in PATHS[platform] if build in FINISH_ENUMS).items():
        try:
            sdk_values = values()
            problems = check_incomplete_cases(api, sdk_values)
        except Exception as exc:  # noqa: BLE001 — 型別的位置改了也算失敗
            problems = [f"{type(exc).__name__}: {exc}"]
        for problem in problems:
            print(f"[失敗] {platform} {api} 的結束原因：{problem}", file=sys.stderr)
        if not problems:
            print(f"[通過] {platform} {api} 的結束原因：SDK 型別的 {sorted(sdk_values)} 都在共用案例裡")
        failed += bool(problems)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
