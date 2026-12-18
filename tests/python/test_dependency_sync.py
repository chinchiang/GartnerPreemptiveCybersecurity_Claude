"""使用獨立 Git 儲存庫執行稽核工作實際的索引比對命令。"""
import os
from pathlib import Path
import subprocess
import tempfile
import unittest


class DependencySync(unittest.TestCase):
    def test_patch_includes_new_modified_deleted_and_renamed_outputs(self):
        workflow = Path(__file__).resolve().parents[2] / ".github/workflows/dependency-audit.yml"
        commands = [line.strip() for line in workflow.read_text(encoding="utf-8").splitlines()
                    if line.strip().startswith(("git read-tree ", "git add ", "git diff "))]
        self.assertEqual(len(commands), 3)
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            repo = root / "repo"
            repo.mkdir()
            def git(*args):
                return subprocess.check_output(["git", *args], cwd=repo)
            git("init", "-q")
            for path in ["data/manifest.js", "data/skills.js", "skills/test/requirements.txt",
                         "downloads/old.zip", "downloads/missing.zip"]:
                (repo / path).parent.mkdir(parents=True, exist_ok=True)
                (repo / path).write_bytes(path.encode())
            git("add", ".")
            git("-c", "user.name=Test", "-c", "user.email=test@example.invalid",
                "commit", "--no-gpg-sign", "-qm", "fixture")
            def patch():
                env = dict(os.environ, RUNNER_TEMP=temp, GIT_INDEX_FILE=str(root / "alternate"))
                subprocess.run(["bash", "-ec", "\n".join(commands)], cwd=repo, env=env, check=True)
                return (root / "dependency-sync.patch").read_bytes()
            self.assertEqual(patch(), b"")
            (repo / "downloads/new.zip").write_bytes(b"\x00zip")
            self.assertIn(b"downloads/new.zip", patch())
            (repo / "downloads/old.zip").rename(repo / "downloads/moved.zip")
            (repo / "downloads/missing.zip").unlink()
            (repo / "data/manifest.js").write_bytes(b"changed")
            diff = patch()
            for path in [b"old.zip", b"moved.zip", b"missing.zip", b"manifest.js"]:
                self.assertIn(path, diff)
            self.assertEqual(git("diff", "--cached"), b"")
