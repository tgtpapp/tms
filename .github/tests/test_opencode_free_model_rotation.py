import importlib.util
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock

SCRIPT = Path(__file__).parents[1] / "scripts" / "opencode_free_model_rotation.py"
SPEC = importlib.util.spec_from_file_location("opencode_free_model_rotation", SCRIPT)
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


class OpenCodeFreeRotationTests(unittest.TestCase):
    def task_file(self, directory):
        task = Path(directory) / "task.md"
        task.write_text("Fix the root cause", encoding="utf-8")
        return task

    def test_only_explicit_zero_retention_no_training_models_are_allowed(self):
        models = MODULE.FREE_MODEL_PRIORITY
        self.assertEqual(len(models), 2)
        self.assertEqual(len(set(models)), 2)
        self.assertEqual(models[0], "opencode/deepseek-v4.1-flash-free")
        self.assertEqual(models[1], "opencode/hy4-flash-free")
        self.assertNotIn("opencode/subq-savant-1.4-free", models)
        self.assertEqual(set(models), MODULE.PRIVACY_POLICY_ALLOWLIST)
        self.assertNotIn("opencode/jev-1.13-free", models)
        self.assertTrue(all(model.startswith("opencode/") for model in models))
        self.assertFalse(any(
            token in model.lower()
            for model in models
            for token in ("gemini", "claude", "gpt-")
        ))



    def test_verify_all_models_runs_each_privacy_approved_model(self):
        with tempfile.TemporaryDirectory() as directory:
            task = self.task_file(directory)
            calls, processes = [], [Mock(), Mock()]
            for process in processes:
                process.returncode = 0
                process.communicate.return_value = ("read-only smoke completed", None)

            def fake_popen(command, **kwargs):
                calls.append(command)
                return processes[len(calls) - 1]

            with unittest.mock.patch.dict(os.environ, {"TMS_OPENCODE_TOKEN": "test-token"}):
                self.assertEqual(
                    MODULE.run_rotation(
                        task, popen=fake_popen, require_changes=False, verify_all_models=True,
                    ),
                    0,
                )
            selected = [call[call.index("--model") + 1] for call in calls]
            self.assertEqual(selected, list(MODULE.FREE_MODEL_PRIORITY))
            self.assertEqual(len(calls), len(MODULE.PRIVACY_POLICY_ALLOWLIST))

    def test_verify_all_models_is_restricted_to_read_only_tasks(self):
        with tempfile.TemporaryDirectory() as directory:
            task = self.task_file(directory)
            with unittest.mock.patch.dict(os.environ, {"TMS_OPENCODE_TOKEN": "test-token"}):
                with self.assertRaisesRegex(ValueError, "chỉ được dùng với tác vụ chỉ đọc"):
                    MODULE.run_rotation(task, verify_all_models=True)

    def test_provider_response_body_is_never_written_to_ci_logs(self):
        with tempfile.TemporaryDirectory() as directory:
            task = self.task_file(directory)
            process = Mock()
            process.returncode = 0
            process.communicate.return_value = ("PRIVATE_TMS_SOURCE_SENTINEL", None)
            with unittest.mock.patch.dict(os.environ, {"TMS_OPENCODE_TOKEN": "test-token"}):
                with unittest.mock.patch("builtins.print") as logged:
                    self.assertEqual(
                        MODULE.run_rotation(task, popen=lambda *args, **kwargs: process, require_changes=False),
                        0,
                    )
            emitted = "\\n".join(str(call.args) for call in logged.call_args_list)
            self.assertNotIn("PRIVATE_TMS_SOURCE_SENTINEL", emitted)

    def test_redacts_open_code_console_keys_from_cli_output(self):
        output = MODULE._safe_cli_output("provider error oc_sk_1234567890abcdefghijklmnop")
        self.assertNotIn("oc_sk_1234567890", output)
        self.assertIn("[REDACTED_OPENCODE_KEY]", output)

    def test_accepts_console_api_key_for_existing_rotation(self):
        with tempfile.TemporaryDirectory() as directory:
            task = self.task_file(directory)
            process = Mock()
            process.returncode = 0
            process.communicate.return_value = ("patch created", None)
            captured = {}

            def fake_popen(command, **kwargs):
                captured.update(kwargs["env"])
                return process

            with unittest.mock.patch.dict(os.environ, {"OPENCODE_API_KEY": "oc_sk_test", "TMS_OPENCODE_TOKEN": ""}):
                with unittest.mock.patch.object(MODULE, "_workspace_fingerprint", side_effect=["base", "new"]):
                    with unittest.mock.patch.object(MODULE, "workspace_has_changes", return_value=True):
                        self.assertEqual(MODULE.run_rotation(task, popen=fake_popen), 0)
            self.assertEqual(captured["OPENCODE_API_KEY"], "oc_sk_test")

    def test_requires_key(self):
        with tempfile.TemporaryDirectory() as directory:
            task = self.task_file(directory)
            with unittest.mock.patch.dict(os.environ, {"TMS_OPENCODE_TOKEN": ""}):
                with self.assertRaisesRegex(RuntimeError, "TMS_OPENCODE_TOKEN"):
                    MODULE.run_rotation(task)

    def test_falls_through_failure_and_stops_when_next_model_creates_patch(self):
        with tempfile.TemporaryDirectory() as directory:
            task = self.task_file(directory)
            calls, processes = [], [Mock(), Mock()]
            processes[0].returncode = 1
            processes[0].communicate.return_value = ("429 quota exceeded", None)
            processes[1].returncode = 0
            processes[1].communicate.return_value = ("patch created", None)

            def fake_popen(command, **kwargs):
                calls.append(command)
                return processes[len(calls) - 1]

            with unittest.mock.patch.dict(os.environ, {"TMS_OPENCODE_TOKEN": "test-key"}):
                with unittest.mock.patch.object(
                    MODULE, "_workspace_fingerprint", side_effect=["base", "base", "new"]
                ):
                    with unittest.mock.patch.object(MODULE, "workspace_has_changes", return_value=True):
                        self.assertEqual(MODULE.run_rotation(task, popen=fake_popen), 0)
            self.assertEqual(len(calls), 2)
            self.assertIn(MODULE.FREE_MODEL_PRIORITY[0], calls[0])
            self.assertIn(MODULE.FREE_MODEL_PRIORITY[1], calls[1])

    def test_read_only_smoke_summary_does_not_claim_a_code_patch(self):
        with tempfile.TemporaryDirectory() as directory:
            summary = Path(directory) / "summary.md"
            with unittest.mock.patch.dict(os.environ, {"GITHUB_STEP_SUMMARY": str(summary)}):
                MODULE._write_summary(
                    [{"priority": 1, "model": MODULE.FREE_MODEL_PRIORITY[0],
                      "result": "Smoke test chỉ đọc thành công", "elapsed": 1.0}],
                    MODULE.FREE_MODEL_PRIORITY[0],
                    require_changes=False,
                )
            output = summary.read_text(encoding="utf-8")
            self.assertIn("hoàn thành smoke test chỉ đọc", output)
            self.assertNotIn("Model tạo thay đổi mới", output)

    def test_failed_read_only_rotation_summary_does_not_claim_patch_failure(self):
        with tempfile.TemporaryDirectory() as directory:
            task = self.task_file(directory)
            summary = Path(directory) / "summary.md"
            process = Mock()
            process.returncode = 1
            process.communicate.return_value = ("temporary provider failure", None)
            with unittest.mock.patch.dict(os.environ, {
                "TMS_OPENCODE_TOKEN": "test-token",
                "GITHUB_STEP_SUMMARY": str(summary),
            }):
                with self.assertRaisesRegex(RuntimeError, "2 model"):
                    MODULE.run_rotation(
                        task, popen=lambda *args, **kwargs: process,
                        require_changes=False,
                    )
            output = summary.read_text(encoding="utf-8")
            self.assertIn("Không có model hoàn thành smoke test chỉ đọc", output)
            self.assertNotIn("Không có model được xác minh tạo patch mới", output)

    def test_default_model_timeout_preserves_reasonable_model_runtime(self):
        self.assertEqual(MODULE.DEFAULT_MODEL_TIMEOUT_SECONDS, 150)

    def test_classifies_unavailable_provider_routes(self):
        for message in ("provider.no-route", "No route for model", "model not found",
                        "model unavailable", "no available route"):
            self.assertTrue(MODULE._is_no_route_error(message), message)
        self.assertFalse(MODULE._is_no_route_error("429 quota exceeded"))

    def test_classifies_quota_and_rate_limit_errors(self):
        for message in ("429 Too Many Requests", "quota exceeded", "resource exhausted",
                        "insufficient quota", "usage limit exceeded"):
            self.assertTrue(MODULE._is_quota_error(message), message)
        self.assertFalse(MODULE._is_quota_error("temporary DNS lookup failure"))

    def test_all_free_models_quota_returns_blocked_quota(self):
        with tempfile.TemporaryDirectory() as directory:
            task = self.task_file(directory)
            calls = []

            def fake_popen(command, **kwargs):
                calls.append(command)
                process = Mock()
                process.returncode = 1
                process.communicate.return_value = ("429 quota exceeded", None)
                return process

            with unittest.mock.patch.dict(os.environ, {"TMS_OPENCODE_TOKEN": "test-key"}):
                with unittest.mock.patch.object(MODULE, "_workspace_fingerprint", return_value="base"):
                    with self.assertRaisesRegex(MODULE.QuotaExhaustedError, "BLOCKED_QUOTA"):
                        MODULE.run_rotation(task, popen=fake_popen)
            self.assertEqual(len(calls), len(MODULE.FREE_MODEL_PRIORITY))

    def test_mixed_quota_and_no_route_failures_report_provider_limit(self):
        with tempfile.TemporaryDirectory() as directory:
            task = self.task_file(directory)
            calls = []

            def fake_popen(command, **kwargs):
                calls.append(command)
                process = Mock()
                process.returncode = 1
                model = command[command.index("--model") + 1]
                if model == "opencode/hy4-flash-free":
                    process.communicate.return_value = ("provider.no-route", None)
                else:
                    process.communicate.return_value = ("429 FreeUsageLimitError", None)
                return process

            with unittest.mock.patch.dict(os.environ, {"TMS_OPENCODE_TOKEN": "test-key"}):
                with self.assertRaisesRegex(RuntimeError, "BLOCKED_PROVIDER_LIMIT") as caught:
                    MODULE.run_rotation(task, popen=fake_popen, require_changes=False)
            self.assertIn("1 model bị quota/rate limit", str(caught.exception))
            self.assertIn("1 model không có route", str(caught.exception))
            self.assertEqual(len(calls), len(MODULE.FREE_MODEL_PRIORITY))

    def test_authentication_error_stops_without_trying_other_models(self):
        with tempfile.TemporaryDirectory() as directory:
            task = self.task_file(directory)
            calls, process = [], Mock()
            process.returncode = 1
            process.communicate.return_value = ("401 Unauthorized: invalid API key", None)

            def fake_popen(command, **kwargs):
                calls.append(command)
                return process

            with unittest.mock.patch.dict(os.environ, {"TMS_OPENCODE_TOKEN": "test-key"}):
                with unittest.mock.patch.object(MODULE, "_workspace_fingerprint", return_value="base"):
                    with self.assertRaisesRegex(RuntimeError, "xác thực"):
                        MODULE.run_rotation(task, popen=fake_popen)
            self.assertEqual(len(calls), 1)

    def test_quota_error_is_retryable_and_uses_next_model(self):
        with tempfile.TemporaryDirectory() as directory:
            task = self.task_file(directory)
            calls, processes = [], [Mock(), Mock()]
            processes[0].returncode = 1
            processes[0].communicate.return_value = ("429 quota exceeded", None)
            processes[1].returncode = 0
            processes[1].communicate.return_value = ("patch created", None)

            def fake_popen(command, **kwargs):
                calls.append(command)
                return processes[len(calls) - 1]

            with unittest.mock.patch.dict(os.environ, {"TMS_OPENCODE_TOKEN": "test-key"}):
                with unittest.mock.patch.object(
                    MODULE, "_workspace_fingerprint", side_effect=["base", "base", "new"]
                ):
                    with unittest.mock.patch.object(MODULE, "workspace_has_changes", return_value=True):
                        self.assertEqual(MODULE.run_rotation(task, popen=fake_popen), 0)
            self.assertEqual(len(calls), 2)


    def test_exit_zero_without_new_patch_falls_through(self):
        with tempfile.TemporaryDirectory() as directory:
            task = self.task_file(directory)
            calls, processes = [], [Mock(), Mock()]
            for process in processes:
                process.returncode = 0
                process.communicate.return_value = ("", None)

            def fake_popen(command, **kwargs):
                calls.append(command)
                return processes[len(calls) - 1]

            with unittest.mock.patch.dict(os.environ, {"TMS_OPENCODE_TOKEN": "test-key"}):
                with unittest.mock.patch.object(
                    MODULE, "_workspace_fingerprint",
                    side_effect=["base", "base", "base", "new"],
                ):
                    with unittest.mock.patch.object(MODULE, "workspace_has_changes", return_value=True):
                        self.assertEqual(MODULE.run_rotation(task, popen=fake_popen), 0)
            self.assertEqual(len(calls), 2)

    def test_exit_zero_that_removes_all_changes_is_not_a_patch(self):
        with tempfile.TemporaryDirectory() as directory:
            task = self.task_file(directory)
            calls, processes = [], [Mock(), Mock()]
            for process in processes:
                process.returncode = 0
                process.communicate.return_value = ("", None)

            def fake_popen(command, **kwargs):
                calls.append(command)
                return processes[len(calls) - 1]

            with unittest.mock.patch.dict(os.environ, {"TMS_OPENCODE_TOKEN": "test-key"}):
                with unittest.mock.patch.object(
                    MODULE, "_workspace_fingerprint",
                    side_effect=["partial", "clean", "clean", "new"],
                ):
                    with unittest.mock.patch.object(
                        MODULE, "workspace_has_changes", side_effect=[False, True]
                    ):
                        self.assertEqual(MODULE.run_rotation(task, popen=fake_popen), 0)
            self.assertEqual(len(calls), 2)

    def test_does_not_attribute_previous_models_partial_patch_to_next_model(self):
        with tempfile.TemporaryDirectory() as directory:
            task = self.task_file(directory)
            calls, processes = [], [Mock(), Mock(), Mock()]
            processes[0].returncode = 1
            processes[0].communicate.return_value = ("temporary provider error", None)
            processes[1].returncode = 0
            processes[1].communicate.return_value = ("", None)
            processes[2].returncode = 0
            processes[2].communicate.return_value = ("patch created", None)

            def fake_popen(command, **kwargs):
                calls.append(command)
                return processes[len(calls) - 1]

            # Model 1 leaves a partial patch. Model 2 exits 0 but changes nothing.
            # With only privacy-approved models, rotation must stop rather than
            # attributing the stale partial patch to a model that did not create it.
            fingerprints = ["base", "partial", "partial", "partial"]
            with unittest.mock.patch.dict(os.environ, {"TMS_OPENCODE_TOKEN": "test-key"}):
                with unittest.mock.patch.object(
                    MODULE, "_workspace_fingerprint", side_effect=fingerprints
                ):
                    with unittest.mock.patch.object(MODULE, "workspace_has_changes", return_value=True):
                        with self.assertRaisesRegex(RuntimeError, "không tạo được"):
                            MODULE.run_rotation(task, popen=fake_popen)
            self.assertEqual(len(calls), 2)
            self.assertIn(MODULE.FREE_MODEL_PRIORITY[1], calls[1])

    def test_ignores_workflow_scratch_files_when_detecting_patch(self):
        from types import SimpleNamespace
        results = [
            SimpleNamespace(returncode=0, stdout=b"", stderr=b""),
            SimpleNamespace(returncode=0, stdout=b"opencode.json\0task-context.md\0", stderr=b""),
        ]
        with unittest.mock.patch.object(MODULE.subprocess, "run", side_effect=results):
            self.assertFalse(MODULE.workspace_has_changes())

    def test_detects_real_untracked_source_file(self):
        from types import SimpleNamespace
        results = [
            SimpleNamespace(returncode=0, stdout=b"", stderr=b""),
            SimpleNamespace(returncode=0, stdout=b"web/src/new-feature.ts\0", stderr=b""),
        ]
        with unittest.mock.patch.object(MODULE.subprocess, "run", side_effect=results):
            self.assertTrue(MODULE.workspace_has_changes())

    def test_timeout_falls_through_to_next_model(self):
        with tempfile.TemporaryDirectory() as directory:
            task = self.task_file(directory)
            calls, processes = [], [Mock(), Mock()]
            processes[0].communicate.side_effect = MODULE.subprocess.TimeoutExpired("opencode", 40)
            processes[1].returncode = 0
            processes[1].communicate.return_value = ("patch created", None)

            def fake_popen(command, **kwargs):
                calls.append(command)
                return processes[len(calls) - 1]

            with unittest.mock.patch.dict(os.environ, {"TMS_OPENCODE_TOKEN": "test-key"}):
                with unittest.mock.patch.object(
                    MODULE, "_workspace_fingerprint", side_effect=["base", "base", "new"]
                ):
                    with unittest.mock.patch.object(MODULE, "_terminate_process_group"):
                        with unittest.mock.patch.object(MODULE, "workspace_has_changes", return_value=True):
                            self.assertEqual(MODULE.run_rotation(task, popen=fake_popen), 0)
            self.assertEqual(len(calls), 2)
            self.assertIn(MODULE.FREE_MODEL_PRIORITY[1], calls[1])

    def test_no_route_falls_through_to_next_model(self):
        with tempfile.TemporaryDirectory() as directory:
            task = self.task_file(directory)
            calls, processes = [], [Mock(), Mock()]
            processes[0].returncode = 1
            processes[0].communicate.return_value = ("provider.no-route", None)
            processes[1].returncode = 0
            processes[1].communicate.return_value = ("patch created", None)

            def fake_popen(command, **kwargs):
                calls.append(command)
                return processes[len(calls) - 1]

            with unittest.mock.patch.dict(os.environ, {"TMS_OPENCODE_TOKEN": "test-key"}):
                with unittest.mock.patch.object(
                    MODULE, "_workspace_fingerprint", side_effect=["base", "base", "new"]
                ):
                    with unittest.mock.patch.object(MODULE, "workspace_has_changes", return_value=True):
                        self.assertEqual(MODULE.run_rotation(task, popen=fake_popen), 0)
            self.assertEqual(len(calls), 2)
            self.assertIn(MODULE.FREE_MODEL_PRIORITY[1], calls[1])

    def test_rejects_empty_task_and_too_short_timeout(self):
        with tempfile.TemporaryDirectory() as directory:
            task = Path(directory) / "task.md"
            task.write_text(" ", encoding="utf-8")
            with unittest.mock.patch.dict(os.environ, {"TMS_OPENCODE_TOKEN": "test-key"}):
                with self.assertRaisesRegex(ValueError, "rỗng"):
                    MODULE.run_rotation(task)
                task.write_text("Fix", encoding="utf-8")
                with self.assertRaisesRegex(ValueError, "tối thiểu 30"):
                    MODULE.run_rotation(task, model_timeout_seconds=1)


    def test_real_subprocess_falls_back_after_first_model_quota_failure(self):
        # Exercise the actual subprocess.Popen path with a deterministic fake CLI.
        # This proves process invocation, exit-code handling and second-model fallback;
        # it does not contact the external OpenCode provider.
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            bin_dir = root / "bin"
            bin_dir.mkdir()
            cli = bin_dir / "opencode"
            cli.write_text(
                "#!/usr/bin/env python3\n"
                "import sys\n"
                "args = sys.argv[1:]\n"
                "model = args[args.index('--model') + 1]\n"
                "if model == 'opencode/deepseek-v4.1-flash-free':\n"
                "    print('429 quota exceeded')\n"
                "    raise SystemExit(1)\n"
                "if model == 'opencode/hy4-flash-free':\n"
                "    print('fallback model completed')\n"
                "    raise SystemExit(0)\n"
                "print('unexpected model invocation')\n"
                "raise SystemExit(2)\n",
                encoding="utf-8",
            )
            cli.chmod(0o755)
            task = root / "task.md"
            task.write_text("Read-only deterministic fallback test", encoding="utf-8")
            calls = []
            real_popen = MODULE.subprocess.Popen

            def recording_popen(command, **kwargs):
                calls.append(command)
                return real_popen(command, **kwargs)

            with unittest.mock.patch.dict(os.environ, {
                "TMS_OPENCODE_TOKEN": "test-token",
                "PATH": str(bin_dir) + os.pathsep + os.environ.get("PATH", ""),
            }):
                self.assertEqual(
                    MODULE.run_rotation(
                        task, popen=recording_popen, require_changes=False,
                    ),
                    0,
                )
            self.assertEqual(len(calls), 2)
            self.assertIn(MODULE.FREE_MODEL_PRIORITY[0], calls[0])
            self.assertIn(MODULE.FREE_MODEL_PRIORITY[1], calls[1])


if __name__ == "__main__":
    unittest.main()
