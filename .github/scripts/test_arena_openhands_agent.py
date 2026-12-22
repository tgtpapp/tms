import importlib.util
import unittest
import time
from unittest.mock import patch
from pathlib import Path

SCRIPT = Path(__file__).with_name("arena_openhands_agent.py")
SPEC = importlib.util.spec_from_file_location("arena_openhands_agent", SCRIPT)
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


class ArenaOpenHandsAgentPolicyTests(unittest.TestCase):
    def test_task_requires_project_rules_and_prevents_deploy(self):
        task = MODULE.build_task("Fix support request")
        self.assertIn("read the COMPLETE root CLAUDE.md", task)
        self.assertIn("RULES ACKNOWLEDGEMENT", task)
        self.assertIn("SECURITY REPAIR RULE", task)
        self.assertIn("MAY change 3+ directly related files", task)
        self.assertIn("Never run migrations against Production", task)
        self.assertIn("at most two code-fix attempts", task)
        self.assertIn("Do not", task)
        self.assertIn("Do not change TMS runtime AI providers", task)

    def test_arena_endpoint_and_model_are_configured(self):
        self.assertEqual(MODULE.ARENA_BASE_URL, "https://api.arena.ai/v1")

    def test_arena_rotation_uses_documented_explicit_non_gemini_models(self):
        chain = MODULE.select_arena_model_chain()
        self.assertEqual(chain, [
            "claude-opus-5-5", "gpt-6.3-astra",
            "deepseek-v4p1-flash-1214", "kimi-k3p1-pro"
        ])
        self.assertNotIn("arena-auto", chain)
        self.assertFalse(any("gemini" in model.lower() for model in chain))

    def test_model_attempts_are_written_to_actions_summary_without_credentials(self):
        import tempfile
        with tempfile.TemporaryDirectory() as directory:
            summary = Path(directory) / "summary.md"
            MODULE.MODEL_ATTEMPTS.clear()
            MODULE.record_model_attempt("Arena", "model-a", "Thất bại", 2.4, "TimeoutError")
            MODULE.record_model_attempt("OpenRouter", MODULE.OPENROUTER_MODEL,
                                         "Thành công (fallback)", 3.1)
            MODULE.RUN_OUTCOME = "Hoàn tất · 2 file thay đổi"
            MODULE.write_github_step_summary(summary)
            content = summary.read_text(encoding="utf-8")
            self.assertIn("model-a", content)
            self.assertIn("TimeoutError", content)
            self.assertIn("Thành công (fallback)", content)
            self.assertIn("Hoàn tất", content)
            self.assertIn("\n| Nhà cung cấp |", content)
            self.assertNotIn("\\n| Nhà cung cấp |", content)
            self.assertNotIn("API_KEY", content)

    def test_openrouter_fallback_is_free_router_only(self):
        self.assertEqual(MODULE.OPENROUTER_MODEL, "openrouter/free")

    def test_openrouter_only_mode_skips_arena(self):
        self.assertEqual(MODULE.select_provider_mode(True, True, False, True), "openrouter_only")

    def test_arena_only_mode_requires_arena_key(self):
        with self.assertRaisesRegex(RuntimeError, "ARENA_API_KEY"):
            MODULE.select_provider_mode(False, True, True, False)

    def test_provider_modes_cannot_conflict(self):
        with self.assertRaisesRegex(ValueError, "đồng thời"):
            MODULE.select_provider_mode(True, True, True, True)

    def test_missing_provider_keys_are_rejected(self):
        with self.assertRaisesRegex(RuntimeError, "Thiếu"):
            MODULE.select_provider_mode(False, False, False, False)

    def test_model_calls_have_bounded_timeout_and_no_retries(self):
        self.assertEqual(MODULE.MODEL_REQUEST_TIMEOUT_SECONDS, 90)
        self.assertEqual(MODULE.MODEL_SESSION_TIMEOUT_SECONDS, 300)
        self.assertTrue(callable(MODULE.run_agent_with_deadline))
        self.assertEqual(MODULE.MODEL_MAX_RETRIES, 0)
        self.assertEqual(MODULE.AGENT_MAX_ITERATIONS, 18)

    @unittest.skipUnless(hasattr(MODULE.os, "setsid"), "requires Linux process groups")
    def test_model_timeout_terminates_worker_process_group(self):
        original_timeout = MODULE.MODEL_SESSION_TIMEOUT_SECONDS
        try:
            MODULE.MODEL_SESSION_TIMEOUT_SECONDS = 0.2
            with patch.object(MODULE, "run_agent", side_effect=lambda *args, **kwargs: time.sleep(10)):
                with self.assertRaisesRegex(TimeoutError, "process group terminated"):
                    MODULE.run_agent_with_deadline(Path.cwd(), "test", "fake-key", "arena", "test-model")
        finally:
            MODULE.MODEL_SESSION_TIMEOUT_SECONDS = original_timeout

    @unittest.skipUnless(hasattr(MODULE.os, "setsid"), "requires Linux process groups")
    def test_timeout_kills_terminal_descendant_too(self):
        import os
        import tempfile
        from pathlib import Path

        original_timeout = MODULE.MODEL_SESSION_TIMEOUT_SECONDS
        with tempfile.TemporaryDirectory() as temp_dir:
            pid_file = Path(temp_dir) / "child.pid"

            def spawn_long_lived_child(*_args, **_kwargs):
                child = MODULE.subprocess.Popen(
                    [MODULE.sys.executable, "-c", "import time; time.sleep(30)"]
                )
                pid_file.write_text(str(child.pid), encoding="utf-8")
                time.sleep(30)

            try:
                MODULE.MODEL_SESSION_TIMEOUT_SECONDS = 0.5
                with patch.object(MODULE, "run_agent", side_effect=spawn_long_lived_child):
                    with self.assertRaises(TimeoutError):
                        MODULE.run_agent_with_deadline(Path.cwd(), "test", "fake-key", "arena", "test-model")

                child_pid = int(pid_file.read_text(encoding="utf-8"))
                proc_stat = Path(f"/proc/{child_pid}/stat")
                deadline = time.monotonic() + 3
                while time.monotonic() < deadline and proc_stat.exists():
                    fields = proc_stat.read_text(encoding="utf-8").split()
                    if len(fields) > 2 and fields[2] == "Z":
                        break
                    time.sleep(0.05)
                if proc_stat.exists():
                    fields = proc_stat.read_text(encoding="utf-8").split()
                    self.assertGreater(len(fields), 2)
                    self.assertEqual(fields[2], "Z", "terminal descendant is still running")
            finally:
                MODULE.MODEL_SESSION_TIMEOUT_SECONDS = original_timeout

    def test_failed_model_preserves_partial_workspace_for_fallback(self):
        status = " M web/src/App.tsx" + chr(0) + "?? web/src/new-file.ts" + chr(0)
        with patch.object(MODULE, "git", return_value=status) as git_mock:
            changed = MODULE.prepare_fallback_after_model_failure()
        self.assertEqual(changed, ["web/src/App.tsx", "web/src/new-file.ts"])
        git_mock.assert_called_once_with("status", "--porcelain=v1", "-z")

    def test_accepts_normal_source_paths(self):
        self.assertEqual(MODULE.validate_changed_paths(["web/src/lib/example.ts", "docs/example.md"]),
                         ["web/src/lib/example.ts", "docs/example.md"])

    def test_rejects_workflow_and_controller_changes(self):
        for path in [".github/workflows/ci.yml", ".github/scripts/arena_openhands_agent.py"]:
            with self.subTest(path=path), self.assertRaises(ValueError):
                MODULE.validate_changed_paths([path])

    def test_rejects_secrets_and_environment_paths(self):
        for path in [".env", "config/.env.production", "secrets/token.txt", "credentials/key.json", "id_rsa"]:
            with self.subTest(path=path), self.assertRaises(ValueError):
                MODULE.validate_changed_paths([path])

    def test_rejects_parent_traversal_and_absolute_paths(self):
        for path in ["../outside.txt", "/tmp/outside.txt"]:
            with self.subTest(path=path), self.assertRaises(ValueError):
                MODULE.validate_changed_paths([path])

    def test_parses_spaces_and_quotes_without_loss(self):
        raw = " M docs/file with spaces.md" + chr(0) + '?? docs/a"quote".md' + chr(0)
        self.assertEqual(MODULE.parse_porcelain_paths(raw),
                         ["docs/file with spaces.md", 'docs/a"quote".md'])

    def test_rejects_rename_records(self):
        with self.assertRaisesRegex(RuntimeError, "rename/copy"):
            MODULE.parse_porcelain_paths("R  new-name.md" + chr(0) + "old-name.md" + chr(0))


if __name__ == "__main__":
    unittest.main()
