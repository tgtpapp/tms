import importlib.util
import io
import os
import re
import shutil
import tempfile
import unittest
from unittest import mock
from pathlib import Path

SCRIPT = Path(__file__).with_name("openrouter_agent.py")
SPEC = importlib.util.spec_from_file_location("openrouter_agent", SCRIPT)
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


class OpenHandsAgentPolicyTests(unittest.TestCase):
    def test_load_api_key_reads_stdin_without_exporting_secret(self):
        original = os.environ.pop("OPENROUTER_API_KEY", None)
        try:
            self.assertEqual(MODULE.load_api_key(io.StringIO("  stdin-secret  ")), "stdin-secret")
            self.assertNotIn("OPENROUTER_API_KEY", os.environ)
        finally:
            if original is not None:
                os.environ["OPENROUTER_API_KEY"] = original

    def test_load_api_key_prefers_and_removes_environment_secret(self):
        original = os.environ.get("OPENROUTER_API_KEY")
        try:
            os.environ["OPENROUTER_API_KEY"] = " env-secret "
            self.assertEqual(MODULE.load_api_key(io.StringIO("stdin-secret")), "env-secret")
            self.assertNotIn("OPENROUTER_API_KEY", os.environ)
        finally:
            if original is None:
                os.environ.pop("OPENROUTER_API_KEY", None)
            else:
                os.environ["OPENROUTER_API_KEY"] = original

    def test_agent_and_publisher_use_the_same_trusted_controller_revision(self):
        workflow = Path(__file__).resolve().parents[1] / "workflows" / "openhands-issue-agent.yml"
        source = workflow.read_text(encoding="utf-8")
        agent_match = re.search(r"Checkout OpenHands controller.*?\\n\\s+ref: ([0-9a-f]{40})", source, re.S)
        publisher_match = re.search(r"Checkout trusted path validator.*?\\n\\s+ref: ([0-9a-f]{40})", source, re.S)
        self.assertIsNotNone(agent_match)
        self.assertIsNotNone(publisher_match)
        self.assertEqual(agent_match.group(1), publisher_match.group(1))

    def test_build_task_requires_project_rules_and_no_deploy(self):
        task = MODULE.build_task("Fix issue #303")
        self.assertIn("Read CLAUDE.md", task)
        self.assertIn("Do not", task)
        self.assertIn("Do not add or switch TMS runtime AI providers", task)

    def test_allows_only_openrouter_free_router(self):
        self.assertEqual(MODULE.validate_model("openrouter/openrouter/free"), MODULE.MODEL_DEFAULT)

    def test_rejects_paid_or_unapproved_models(self):
        for model in ["openrouter/anthropic/claude-3.7-sonnet", "openrouter/openai/gpt-4.1", "anthropic/claude-sonnet", "openrouter/free"]:
            with self.subTest(model=model), self.assertRaises(ValueError):
                MODULE.validate_model(model)

    def test_accepts_normal_source_paths(self):
        self.assertEqual(
            MODULE.validate_changed_paths(["web/src/lib/example.ts", "docs/example.md"]),
            ["web/src/lib/example.ts", "docs/example.md"],
        )

    def test_allows_only_the_explicit_pr320_automation_paths(self):
        allowed = [
            ".github/scripts/test_cloudflare_deploy_guard.py",
            ".github/scripts/validate_cloudflare_deploy.py",
            ".github/workflows/ci.yml",
            ".github/workflows/openhands-issue-agent.yml",
            ".github/workflows/openrouter-bootstrap-smoke.yml",
        ]
        self.assertEqual(MODULE.validate_changed_paths(allowed), allowed)

    def test_rejects_unapproved_automation_paths(self):
        for path in [".github/workflows/deploy.yml", ".github/scripts/other.py", ".github/actions/custom/action.yml", ".github/scripts/__pycache__/agent.pyc"]:
            with self.subTest(path=path), self.assertRaises(ValueError):
                MODULE.validate_changed_paths([path])

    def test_rejects_controller_self_modification(self):
        for path in [
            ".github/scripts/openrouter_agent.py",
            ".github/scripts/openrouter_fix.py",
            ".github/scripts/khoi_phuc.sh",
            ".github/workflows/openrouter-agent.yml",
        ]:
            with self.subTest(path=path), self.assertRaises(ValueError):
                MODULE.validate_changed_paths([path])

    def test_rejects_secrets_and_environment_paths(self):
        for path in [".env", "config/.env.production", "config/.env.production.local", "secrets/token.txt", "credentials/key.json", "id_rsa"]:
            with self.subTest(path=path), self.assertRaises(ValueError):
                MODULE.validate_changed_paths([path])

    def test_rejects_parent_traversal_and_absolute_paths(self):
        for path in ["../outside.txt", "/tmp/outside.txt"]:
            with self.subTest(path=path), self.assertRaises(ValueError):
                MODULE.validate_changed_paths([path])

    def test_cleanup_removes_only_transient_agent_artifacts(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            cache = root / ".github" / "scripts" / "__pycache__"
            cache.mkdir(parents=True)
            (cache / "generated.pyc").write_bytes(b"cache")
            git_info = root / ".git" / "info"
            git_info.mkdir(parents=True)
            controller = root / ".openhands-controller"
            controller.mkdir()
            (controller / "temporary.txt").write_text("temporary", encoding="utf-8")
            protected = root / ".git" / "keep.txt"
            protected.write_text("keep", encoding="utf-8")

            MODULE.cleanup_generated_artifacts(root)

            self.assertFalse(cache.exists())
            self.assertTrue(controller.exists())
            self.assertTrue((controller / "temporary.txt").exists())
            self.assertTrue(protected.exists())
            excluded = (git_info / "exclude").read_text(encoding="utf-8")
            self.assertIn("/.openhands-controller/", excluded)
            self.assertIn("**/__pycache__/", excluded)
            self.assertIn("*.py[cod]", excluded)

    def test_cleanup_runs_even_when_agent_execution_fails(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / ".git" / "info").mkdir(parents=True)
            cache = root / ".github" / "scripts" / "__pycache__"
            cache.mkdir(parents=True)
            (cache / "generated.pyc").write_bytes(b"cache")
            with mock.patch.object(MODULE, "run_agent", side_effect=RuntimeError("agent failed")), \
                 unittest.mock.patch.object(MODULE, "clear_runner_command_files"), \
                 unittest.mock.patch.object(MODULE, "restore_git_metadata"):
                with self.assertRaisesRegex(RuntimeError, "agent failed"):
                    MODULE.run_agent_with_cleanup(root, "task", "key", MODULE.MODEL_DEFAULT, {}, temp, {})
            self.assertFalse(cache.exists())
            self.assertIn("**/__pycache__/", (root / ".git" / "info" / "exclude").read_text(encoding="utf-8"))

    def test_safe_git_env_disables_global_config_and_hooks(self):
        env = MODULE.safe_git_env()
        self.assertEqual(env["GIT_CONFIG_GLOBAL"], os.devnull)
        self.assertEqual(env["GIT_CONFIG_SYSTEM"], os.devnull)
        self.assertEqual(env["GIT_CONFIG_VALUE_0"], os.devnull)
        self.assertEqual(env["GIT_CONFIG_KEY_0"], "core.hooksPath")
        self.assertEqual(env["GIT_CONFIG_NOSYSTEM"], "1")
        self.assertEqual(env["GIT_PAGER"], "cat")
        self.assertEqual(env["PAGER"], "cat")
        self.assertEqual(env["TERM"], "dumb")
        self.assertEqual(env["CI"], "1")

    def test_runner_command_files_are_cleared_without_following_symlinks(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            commands = root / "_runner_file_commands"
            commands.mkdir()
            env_file = commands / "set_env"
            env_file.write_text("BASH_ENV=/tmp/evil.sh\n", encoding="utf-8")
            target = root / "protected.txt"
            target.write_text("keep", encoding="utf-8")
            path_file = commands / "add_path"
            path_file.symlink_to(target)

            MODULE.clear_runner_command_files(
                {"GITHUB_ENV": str(env_file), "GITHUB_PATH": str(path_file)},
                str(root),
            )

            self.assertEqual(env_file.read_text(encoding="utf-8"), "")
            self.assertTrue(path_file.is_file())
            self.assertFalse(path_file.is_symlink())
            self.assertEqual(target.read_text(encoding="utf-8"), "keep")

    def test_runner_command_file_outside_temp_is_rejected(self):
        with tempfile.TemporaryDirectory() as temp, tempfile.TemporaryDirectory() as outside:
            bad_file = Path(outside) / "set_env"
            bad_file.write_text("PATH=/tmp/evil", encoding="utf-8")
            with self.assertRaisesRegex(RuntimeError, "ngoài RUNNER_TEMP"):
                MODULE.clear_runner_command_files({"GITHUB_ENV": str(bad_file)}, temp)

    def test_git_metadata_is_restored_after_agent(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            git_dir = root / ".git"
            (git_dir / "info").mkdir(parents=True)
            (git_dir / "objects" / "info").mkdir(parents=True)
            originals = {
                git_dir / "config": b"[core]\n\trepositoryformatversion = 0\n",
                git_dir / "index": b"original-index",
                git_dir / "HEAD": b"ref: refs/heads/agent\n",
                git_dir / "info" / "exclude": b"original-exclude\n",
                git_dir / "objects" / "info" / "alternates": b"/safe/objects\n",
            }
            for path, data in originals.items():
                path.write_bytes(data)
            snapshot = MODULE.snapshot_git_metadata(root)
            for path in originals:
                path.write_bytes(b"tampered")
            shutil.rmtree(git_dir / "info")
            (git_dir / "info").write_text("tampered-info", encoding="utf-8")
            MODULE.restore_git_metadata(root, snapshot)
            for path, data in originals.items():
                self.assertEqual(path.read_bytes(), data)

    def test_parses_spaces_and_quotes_without_loss(self):
        raw = " M docs/file with spaces.md" + chr(0) + '?? docs/a"quote".md' + chr(0)
        self.assertEqual(
            MODULE.parse_porcelain_paths(raw),
            ["docs/file with spaces.md", 'docs/a"quote".md'],
        )

    def test_rejects_rename_records(self):
        with self.assertRaisesRegex(RuntimeError, "rename/copy"):
            MODULE.parse_porcelain_paths("R  new-name.md" + chr(0) + "old-name.md" + chr(0))


if __name__ == "__main__":
    unittest.main()
