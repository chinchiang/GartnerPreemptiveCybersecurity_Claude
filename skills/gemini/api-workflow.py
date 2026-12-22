#!/usr/bin/env python3
"""
Gemini（Google）API 工作流程：先制型曝險分析（Preemptive Exposure Analysis）

用途
  以 skills/shared/core-prompt.md 作為 system instruction，讀入 examples/synthetic-org/ 的 9 個輸入檔，
  透過 google-genai SDK 的 Interactions API（預設）或 OpenAI 相容端點（--compat）產出 Markdown 報告與
  符合 output-schema.json 的 JSON。
  載入輸入、授權範圍守門、組提示詞、兩段式對話、解析與存檔都由 skills/shared/analysis_workflow.py
  （分析工作流程核心）負責；本檔只是 Gemini 的模型 adapter（兩種呼叫方式各一種）。

兩段式呼叫
  第 1 段：產出人可讀的 Markdown 報告（正體中文）。
  第 2 段：原生路徑以 previous_interaction_id 延續第 1 段，只送 JSON 的提示詞，response_format 帶上 output-schema.json
          （轉成 structured-output 支援的關鍵字，見 response_schema）；--compat 送完整的對話，response_format={"type": "json_object"}。
          原生路徑帶 schema 被拒絕時，先改用不帶 schema 的 JSON 模式重試一次；JSON 模式被拒絕時，改以提示詞要求純 JSON
          重試一次；也可加 --no-json-mode 直接關閉。

查證狀態（2026-10-22，詳見 skills/gemini/README.md）
  - client.interactions.create 的 model／input／system_instruction／generation_config／previous_interaction_id
    與 response_format 依 ai.google.dev 的 text-generation、structured-output 文件撰寫（已查證）；
    structured-output 的支援關鍵字清單 2026-11-06 查證（allOf 沒有列出；minLength／maxLength 被伺服器忽略）。
    「不帶 schema 的 JSON 模式」（帶 schema 被拒絕時的退路）文件沒寫（待驗證，2026-11-11 重讀仍沒寫）。
    延續對話時 system_instruction 不會保留：Interactions 總覽寫它只套用在當次的 interaction，每次都要重送
    （2026-11-11 查證），所以兩段都帶。
  - 模型 ID 預設 gemini-3.8-flash（官方建議新專案使用）；旗艦推理模型是 gemini-4-argon。
    gemini-3.8-flash 的輸出上限是 65,536 token（模型頁，2026-11-06 查證）。
  - 思考（thinking 文件，2026-11-06 查證）：思考 token 計入 max_output_tokens；gemini-3.8-flash 預設 medium，
    可設 low／medium／high，不能關閉，minimal 會回錯誤。--max-tokens 預設 32768（含思考）；JSON 段的
    generation_config.thinking_level 設 low，報告段維持模型預設。每段呼叫後在 stderr 印出用量
    （Interaction.usage 的 total_output_tokens 與 total_thought_tokens），被截斷時也先印再中止（#214）。
    total_output_tokens 不含思考 token，所以兩者分開列出，再附上與上限比對的合計（#221）。
    改用其他模型時，若它不支援 low，JSON 段會被拒絕。
    Gemini 4 與 3.6 以上的模型忽略自訂的 temperature，所以兩條路徑都不設。
  - --compat：OpenAI 相容端點官方標示 beta；json_object 是否支援，文件沒寫（待驗證）。結構化輸出文件只示範
    client.beta.chat.completions.parse（Pydantic），直接送 json_schema 是否可以沒寫（待驗證），所以 --compat 不帶 schema。

環境變數（勿寫入程式碼、勿提交到 git）
  GEMINI_API_KEY          必要（--dry-run 時不需要）。只認這一個並明確傳給 client，不讓 SDK 改讀 GOOGLE_API_KEY
  GEMINI_MODEL            預設 gemini-3.8-flash（替代：gemini-4-argon；請以官方模型頁確認）
  GEMINI_COMPAT_BASE_URL  預設 https://generativelanguage.googleapis.com/v1beta/openai/（僅 --compat 使用）

用法
  python3 skills/gemini/api-workflow.py --dry-run                 # 只跑流程、印出提示詞，不呼叫 API、不需 SDK
  python3 skills/gemini/api-workflow.py                           # google-genai（pip install --require-hashes --only-binary=:all: -r skills/gemini/requirements.txt）
  python3 skills/gemini/api-workflow.py --compat                  # OpenAI 相容端點（同一份 requirements 已含 openai）
  python3 skills/gemini/api-workflow.py --input-dir /path/to/dir  # 以自己的資料夾取代合成資料
  python3 skills/gemini/api-workflow.py --dry-run --exclude threat_intel   # 模擬缺漏（驗收第 6 項）
  python3 skills/gemini/api-workflow.py --dry-run --exclude scope          # 模擬缺 scope（驗收第 7 項，應中止）

輸出與結束碼
  output/gemini-report.md、output/gemini-output.json（JSON 解析、輸出 schema 驗證失敗、內容不一致或跟分數表不符時另存 output/gemini-output.raw.txt；成功時會清掉上一次的 raw.txt）
  0 成功；1 輸入、授權範圍、環境或 API 錯誤（含回覆不完整，例如因輸出上限被截斷；這時不存任何輸出檔）；4 JSON 解析、輸出 schema 驗證失敗、內容不一致或跟分數表不符

安全邊界
  不啟用任何工具。原生路徑的對話狀態存在 Google 的伺服器上（previous_interaction_id），送出前請依資料分類政策評估。
  本腳本只做「資料整理 → 呼叫語言模型 → 存檔」；不掃描、不探測、不變更任何系統。
  授權範圍（scope.json）缺少或不合格時，在呼叫 API 之前中止。
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path

# 分析工作流程核心在 skills/shared/（ZIP 維持 repo 目錄結構，解壓後同樣找得到）
if __name__ == "__main__" and "--dry-run" in sys.argv:
    sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "shared"))
import analysis_workflow  # noqa: E402

JSON_MIME = {"type": "text", "mime_type": "application/json"}   # 只要求 JSON，不帶 schema（帶 schema 被拒絕時的退路）
# structured-output 文件列出的支援關鍵字（2026-11-06 查證）；allOf 沒有列出，$schema、$id 不是約束，
# minLength／maxLength 等「不在受限解碼時強制、被伺服器忽略」：這些都不送，輸出照舊由核心以 output-schema.json 驗證
SUPPORTED_SCHEMA_KEYWORDS = {"type", "properties", "required", "additionalProperties", "items", "prefixItems",
                             "minItems", "maxItems", "enum", "format", "minimum", "maximum", "title", "description", "anyOf"}
COMPAT_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai/"   # OpenAI 相容端點（官方標示 beta）
# 上限含思考 token。gemini-3.8-flash 的輸出上限是 65,536（模型頁，2026-11-06 查證）；16000 曾讓 no-intel 的 JSON 段被截斷（#214）。
# 這只是上限，沒用到的部分不計費
DEFAULT_MAX_TOKENS = 32768
JSON_STAGE_THINKING_LEVEL = "low"


class GeminiAdapter:
    platform = "gemini"
    display_name = "Gemini"
    model_env = "GEMINI_MODEL"
    default_model = "gemini-3.8-flash"
    platform_note = (
        "7. 平臺備註（Gemini）\n"
        "- 你正透過 Gemini API 被呼叫，沒有檔案系統，也沒有啟用任何工具；所有輸入都已貼在使用者訊息中。\n"
        "- 報告只用純 Markdown。表格儲存格內禁止使用 HTML 換行標籤，多項內容請用頓號分隔或移到表格外分列。不要產生超連結或圖片。\n"
        "- 未取得測試授權時，驗證計畫只提人工核對既有紀錄，授權狀態逐字寫「尚未授權主動測試」。保留固定免責聲明。\n"
        "- human_review_points 必須直接輸出陣列，每項包含 stage、who、what，狀態填 pending。\n"
        "- 若使用者要求 JSON，只輸出單一 JSON 物件，不要加 Markdown 圍欄或說明文字。\n"
        "- 你自身的知識（例如對 CVE 或廠商的認知）一律標示「模型知識，需查證」。"
    )

    def __init__(self):
        self._clients = {}         # 兩種呼叫方式各自建立、各自快取 client
        self._previous_id = None   # 第 1 段回傳的 interaction id，第 2 段用它延續對話

    def add_arguments(self, parser):
        parser.add_argument("--compat", action="store_true", help="改用 OpenAI 相容端點（官方標示 beta）")
        parser.add_argument("--max-tokens", type=int, default=DEFAULT_MAX_TOKENS,
                            help="每段回應的最大輸出 token（含思考 token）")
        parser.add_argument("--no-json-mode", action="store_true",
                            help="第 2 段不使用 JSON 模式（response_format），改以提示詞要求純 JSON")

    def describe(self, args):
        compat_url = os.environ.get("GEMINI_COMPAT_BASE_URL", COMPAT_BASE_URL)
        return ["google-genai（Interactions API）" + ("" if args.compat else "（本次使用）"),
                f"OpenAI 相容端點（beta）：{compat_url}" + ("（本次使用）" if args.compat else "")]

    def generated_by(self, args):
        path = "OpenAI 相容端點" if args.compat else "google-genai"
        return f"Gemini API（{path}）/ {args.model} / skills/gemini/api-workflow.py"

    def supports_json_mode(self, args):
        return not args.no_json_mode

    def send(self, messages, stage, args, json_mode):
        if args.compat:
            # 替代路徑：Chat Completions 沒有伺服器端的對話狀態，送完整的 messages；不設 temperature（與原生路徑一致）
            kwargs = dict(model=args.model, messages=messages, max_tokens=args.max_tokens)
            if json_mode:
                kwargs["response_format"] = {"type": "json_object"}   # 相容端點是否支援 json_object，官方文件沒寫（待驗證）
            reply = _create_with_json_fallback(analysis_workflow.single_attempt(self._openai_client(), args).chat.completions.create, kwargs, json_mode and not analysis_workflow.limited_attempts(args), args)
            analysis_workflow.record_usage(args, stage, reply)
            analysis_workflow.require_complete("chat_completions", getattr(reply.choices[0], "finish_reason", None), stage, args)
            return reply.choices[0].message.content or ""
        # 第 1 段送報告的提示詞；第 2 段只送最後一則 user 訊息，以 previous_interaction_id 延續第 1 段。
        # system_instruction 兩段都帶：previous_interaction_id 只保留對話歷史，system_instruction 每次都要重送（Interactions 總覽，2026-11-11 查證）
        # 思考 token 計入 max_output_tokens（thinking 文件，2026-11-06 查證）：JSON 段只是把報告轉成 JSON，思考等級設 low，
        # 把上限留給輸出；報告段維持模型預設（gemini-3.8-flash 是 medium，不能關閉，也不支援 minimal）
        generation_config = {"max_output_tokens": args.max_tokens}
        if stage != "report":
            generation_config["thinking_level"] = JSON_STAGE_THINKING_LEVEL
        kwargs = dict(model=args.model, system_instruction=messages[0]["content"], input=messages[-1]["content"],
                      generation_config=generation_config)
        if stage != "report":
            kwargs["previous_interaction_id"] = self._previous_id
        if json_mode:
            kwargs["response_format"] = {**JSON_MIME, "schema": response_schema()}
        interaction = _create_with_schema_fallback(self._genai_client(analysis_workflow.limited_attempts(args)).interactions.create, kwargs, json_mode and not analysis_workflow.limited_attempts(args), args)
        _print_usage(interaction, stage, args)   # 先印用量再檢查是否完整：被截斷的那一段最需要知道思考用掉多少
        analysis_workflow.record_usage(args, stage, interaction)
        analysis_workflow.require_complete("interactions", getattr(interaction, "status", None), stage, args)
        if stage == "report":
            self._previous_id = interaction.id
        return interaction.output_text or ""

    def _genai_client(self, protected=False):
        if "genai" not in self._clients:
            try:
                from google import genai  # type: ignore  # 延遲載入：--dry-run 不需要 SDK
            except ImportError as exc:
                raise analysis_workflow.Abort("[錯誤] 未安裝 google-genai SDK。請執行：pip install --require-hashes --only-binary=:all: -r skills/gemini/requirements.txt") from exc
            self._clients["genai"] = genai.Client(api_key=_api_key(), **({"http_options": {"retry_options": {"attempts": 1}, "timeout": 600000,
                "client_args": {"follow_redirects": False, "trust_env": False}}} if protected else {}))
        return self._clients["genai"]

    def _openai_client(self):
        if "openai" not in self._clients:
            try:
                from openai import OpenAI  # type: ignore  # 延遲載入：--dry-run 不需要 SDK
            except ImportError as exc:
                raise analysis_workflow.Abort("[錯誤] 未安裝 openai SDK。請執行：pip install --require-hashes --only-binary=:all: -r skills/gemini/requirements.txt") from exc
            self._clients["openai"] = OpenAI(api_key=_api_key(),
                                             base_url=os.environ.get("GEMINI_COMPAT_BASE_URL", COMPAT_BASE_URL))
        return self._clients["openai"]


def _api_key() -> str:
    """只認 GEMINI_API_KEY，並明確傳給 client：google-genai 沒拿到金鑰時會自己讀 GOOGLE_API_KEY（兩者都有時還以它優先），
    腳本不讓別的環境變數默默換掉使用者設定的金鑰。"""
    api_key = os.environ.get("GEMINI_API_KEY")
    if not api_key:
        raise analysis_workflow.Abort("[錯誤] 未設定環境變數 GEMINI_API_KEY（請勿寫入程式碼或提交到 git）。")
    return api_key


def _print_usage(interaction, stage, args) -> None:
    """印出這一段的用量（Interaction.usage 的 total_output_tokens、total_thought_tokens）；沒有用量就不印。
    total_output_tokens 不含思考 token（第 4 次驗收的 injection 第 1 段，思考 6212 比輸出 5412 還多，#221），
    而 max_output_tokens 管的是兩者的合計，所以分開列出再附合計。兩個欄位在 SDK 都是選填，缺一個時只印有的、不印合計。"""
    usage = getattr(interaction, "usage", None)
    output, thought = getattr(usage, "total_output_tokens", None), getattr(usage, "total_thought_tokens", None)
    if output is None and thought is None:
        return
    if output is not None and thought is not None:
        shown = f"輸出 {output}、思考 {thought}，合計 {output + thought} token"
    else:
        shown = f"輸出 {output} token" if output is not None else f"思考 {thought} token"
    print(f"[資訊] {analysis_workflow.STAGE_NAMES[stage]}用量：{shown}／上限 {args.max_tokens}", file=sys.stderr)


def response_schema() -> dict:
    """output-schema.json 轉成 structured-output 接受的形式：$ref 就地展開，allOf 合併成單一物件
    （properties 與 required 取聯集），其餘只留 SUPPORTED_SCHEMA_KEYWORDS。"""
    text = (analysis_workflow.SHARED_DIR / "output-schema.json").read_text(encoding="utf-8-sig")
    root = json.loads(analysis_workflow.model_output_schema(text))

    def resolve(node):
        if isinstance(node, list):
            return [resolve(item) for item in node]
        if not isinstance(node, dict):
            return node
        if "$ref" in node:   # 只有 #/$defs/<名稱> 一種寫法
            return resolve(root["$defs"][node["$ref"].rsplit("/", 1)[-1]])
        # properties 底下的鍵是欄位名稱、不是關鍵字，逐一解析它的值
        own = {key: {name: resolve(sub) for name, sub in value.items()} if key == "properties" else resolve(value)
               for key, value in node.items() if key in SUPPORTED_SCHEMA_KEYWORDS}
        merged = {}
        for part in [resolve(p) for p in node.get("allOf", [])] + [own]:
            for key, value in part.items():
                if key == "properties":
                    merged[key] = {**merged.get(key, {}), **value}
                elif key == "required":
                    merged[key] = merged.get(key, []) + [name for name in value if name not in merged.get(key, [])]
                else:
                    merged[key] = value
        return merged

    return resolve(root)


def _create_with_schema_fallback(create, kwargs, json_mode, args):
    """原生路徑：先帶 schema；端點拒絕時（文件：太大或巢狀太深的 schema 會被拒絕，400 INVALID_ARGUMENT）
    印出警告，改用不帶 schema 的 JSON 模式重試一次，再被拒絕就照 _create_with_json_fallback 拿掉 response_format。"""
    if not json_mode:
        return create(**kwargs)
    try:
        return create(**kwargs)
    except Exception as exc:  # noqa: BLE001
        print(f"[警告] 帶 schema 的 JSON 模式被端點拒絕（{type(exc).__name__}: {exc}）；改用不帶 schema 的 JSON 模式重試一次。", file=sys.stderr)
        analysis_workflow.recheck_authorization(args)
        kwargs["response_format"] = JSON_MIME
        return _create_with_json_fallback(create, kwargs, json_mode, args)


def _create_with_json_fallback(create, kwargs, json_mode, args):
    """呼叫 create(**kwargs)；端點拒絕 response_format 時（不帶 schema 的 JSON 模式是否支援，官方文件沒寫，待驗證）
    印出警告，拿掉 response_format、改以提示詞要求純 JSON 重試一次。"""
    try:
        return create(**kwargs)
    except Exception as exc:  # noqa: BLE001
        if not json_mode:
            raise
        print(f"[警告] JSON 模式被端點拒絕（{type(exc).__name__}: {exc}）；改以提示詞要求純 JSON 重試一次。", file=sys.stderr)
        analysis_workflow.recheck_authorization(args)
        kwargs.pop("response_format")
        return create(**kwargs)


if __name__ == "__main__":
    sys.exit(analysis_workflow.main(GeminiAdapter()))
