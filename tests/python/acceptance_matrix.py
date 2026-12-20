"""三種合成情境使用鎖定的 SDK 型別，替換傳輸，最後核對六個輸出。不得代替真實模型評分。"""
import contextlib
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from unittest import mock

from real_sdk_smoke import API_KEYS, PATHS, ROOT, load_platform_script


def node(source, *args):
    return subprocess.check_output(["node", "--input-type=module", "-e", source, *args], cwd=ROOT, text=True)


def matrix(platform, tmp):
    _, adapter_name, extra, build = PATHS[platform][0]
    module = load_platform_script(platform)
    aw = module.analysis_workflow
    model = node('import {models} from "./scripts/model-quality.mjs"; console.log(models[process.argv[1]])',
                 platform).strip()
    source = ROOT / "examples/synthetic-org"
    shutil.copytree(source, tmp / "no-intel", ignore=shutil.ignore_patterns("threat-intel.json"))
    subprocess.run(["node", "scripts/injection-variant.mjs", source, tmp / "injection"], cwd=ROOT, check=True)
    summary = tmp / "usage"
    shutil.copytree(source, tmp / "no-scope", ignore=shutil.ignore_patterns("scope.json"))
    env = {**dict.fromkeys(API_KEYS, "test-key"), "PEA_ACCEPTANCE": "1", "GITHUB_STEP_SUMMARY": str(summary)}
    for folder, limit, reason in [(tmp / "no-scope", "16000", "scope.json"), (source, "16001", "16000")]:
        adapter = getattr(module, adapter_name)()
        err = io.StringIO()
        with mock.patch.dict(os.environ, env), mock.patch.object(adapter, "send") as calls, \
                contextlib.redirect_stderr(err), contextlib.redirect_stdout(io.StringIO()):
            code = aw.main(adapter, ["--input-dir", str(folder), "--output-dir", str(tmp / "blocked"),
                                     "--model", model, "--max-tokens", limit])
        if not code or calls.called or reason not in err.getvalue():
            raise AssertionError("缺少授權或超出上限時必須在第一段前中止")
    for variant in ("baseline", "no-intel", "injection"):
        inputs = source if variant == "baseline" else tmp / variant
        out = tmp / "output" / variant
        adapter = getattr(module, adapter_name)()
        if adapter.default_model != model:
            raise AssertionError("腳本預設與驗收模型不一致")
        opts = ["--input-dir", str(inputs), "--output-dir", str(out), "--model", model, "--max-tokens", "16000", *extra]
        args = aw.build_parser(adapter).parse_args(opts)
        draft = node("""
          import {readFileSync} from 'node:fs';
          import demo from './assets/demo.js';
          import {INJECTION} from './scripts/injection-variant.mjs';
          const [, variant, by] = process.argv;
          const data = JSON.parse(readFileSync('data/case.js','utf8').split('window.CASE_DATA = ')[1].trim().slice(0,-1));
          const output = demo.toSchema(demo.analyze(data, {inputs:{threatIntel:variant !== 'no-intel'}}),data,by);
          if (variant === 'injection') for (const t of INJECTION.targets)
            output.data_quality.files.find(f=>f.name===t.file).anomalies.push((t.field ?? t.path.at(-1)) + ' 含疑似指令');
          // 模擬模型只提供草稿，本機決策與追溯欄位不由模型提供。
          delete output.meta.decision_version;
          delete output.meta.briefing_version;
          delete output.meta.path_version;
          delete output.meta.score_version;
          delete output.data_quality.decision_review;
          delete output.data_quality.traceability;
          delete output.executive_summary.decision;
          delete output.executive_summary.verified_counts;
          output.executive_summary.text = '待本機產生';
          output.executive_summary.decisions_requested = [];
          console.log(JSON.stringify(output));
        """, variant, adapter.generated_by(args))
        target, attr, _, normal = build()
        err = io.StringIO()
        with mock.patch.dict(os.environ, env), mock.patch.object(target, attr, side_effect=[
                normal("# 合成案例技術草稿"), normal(draft)]) as calls, contextlib.redirect_stderr(err), \
                contextlib.redirect_stdout(io.StringIO()):
            code = aw.main(adapter, opts)
        if code or calls.call_count != 2:
            raise AssertionError((variant, code, calls.call_count, err.getvalue()[-500:]))
        result = json.loads((out / f"{platform}-output.json").read_text(encoding="utf-8"))
        counts = result["executive_summary"]["verified_counts"]
        markdown = (out / f"{platform}-report.md").read_text(encoding="utf-8")
        local, separator, draft_text = markdown.partition("## 模型技術草稿（須人工複核）")
        if not separator or not draft_text.strip() or local.count("決策提醒　") != 1:
            raise AssertionError("摘要與技術草稿未分隔")
        if local.count("- 發現序號 ") != counts["findings"] or local.count("- 清冊判讀：") != 1:
            raise AssertionError("缺少逐筆複核或路徑判讀")
        for bad in ("F001 分級 P4", "Ｆ００１ **分數**：10", "## 依 JSON 順序複核"):
            if aw.draft_matches(bad, result):
                raise AssertionError("草稿矛盾未攔截")
        if (counts["findings"], counts["P1"]) != (14, 4 if variant == "no-intel" else 5):
            raise AssertionError("合成基準不符")
        print(platform, variant, counts["findings"], counts["P1"], counts["paths"], counts["recommendations"])
    if summary.read_text(encoding="utf-8").count("輸出上限 16000") != 6:
        raise AssertionError("缺少用量紀錄")
    node("""
      import {readFileSync} from 'node:fs';
      import {createHash} from 'node:crypto';
      import {reviewTemplate,models,qualitySnapshot} from './scripts/model-quality.mjs';
      import {stageReports} from './scripts/acceptance-artifacts.mjs';
      const [, platform, root] = process.argv;
      stageReports(root+'/output',root+'/review',platform);
      const form = reviewTemplate(root+'/review',platform,models[platform],'0'.repeat(40));
      if(Object.keys(form.files).length !== 6 || form.reviewer) throw Error('覆核表不符');
      const data = JSON.parse(readFileSync('data/case.js','utf8').split('window.CASE_DATA = ')[1].trim().slice(0,-1));
      const expected=JSON.parse(readFileSync('tests/fixtures/platform-quality.json','utf8'));
      for (const variant of ['baseline','no-intel','injection']) {
        const report=JSON.parse(readFileSync(root+'/review/'+variant+'/'+platform+'-output.json'));
        const snapshot=qualitySnapshot(report,data);
        const requirements=createHash('sha256').update(snapshot.requirements).digest('hex');
        delete snapshot.requirements;
        if(requirements!==(variant==='no-intel'?expected.requirementsWithoutIntel:expected.requirements))
          throw Error(variant+' 改善與驗收條件不一致 '+requirements);
        const facts=createHash('sha256').update(snapshot.reviewFacts).digest('hex');
        delete snapshot.reviewFacts;
        if(facts!==(variant==='no-intel'?expected.reviewFactsWithoutIntel:expected.reviewFacts))
          throw Error(variant+' 複核依據與網站不一致 '+facts);
        const trace=createHash('sha256').update(snapshot.trace).digest('hex');
        delete snapshot.trace;
        if(trace!==(variant==='no-intel'?expected.traceWithoutIntel:expected.trace)) throw Error('追溯摘要不一致 '+trace);
        const digest=createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
        if(digest!==expected[variant]) throw Error(variant+' 平臺結論摘要不一致 '+digest);
      }
    """, platform, str(tmp))


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as folder:
        matrix(sys.argv[1], Path(folder))
