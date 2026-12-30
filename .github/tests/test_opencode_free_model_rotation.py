import importlib.util
import io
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

    def test_exactly_eleven_unique_free_opencode_models(self):
        models = MODULE.FREE_MODEL_PRIORITY
        self.assertEqual(len(models), 11)
        self.assertEqual(len(set(models)), 11)
        self.assertEqual(models[0], "opencode/deepseek-v4.1-flash-free")
        self.assertTrue(all(model.startswith("opencode/") for model in models))
        self.assertFalse(any(
            token in model.lower()
            for model in models
            for token in ("gemini", "claude", "gpt-")
        ))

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

    def test_large_task_is_attached_as_file_not_passed_in_argv(self):
        with tempfile.TemporaryDirectory() as directory:
            task = Path(directory) / "task.md"
            payload = "x" * (160 * 1024)
            task.write_text(payload, encoding="utf-8")
            calls, process = [], Mock()
            process.returncode = 0
            process.communicate.return_value = ("patch created", None)

            def fake_popen(command, **kwargs):
                calls.append(command)
                return process

            with unittest.mock.patch.dict(os.environ, {"TMS_OPENCODE_TOKEN": "test-key"}):
                with unittest.mock.patch.object(
                    MODULE, "_workspace_fingerprint", side_effect=["base", "new"]
                ):
                    with unittest.mock.patch.object(MODULE, "workspace_has_changes", return_value=True):
                        self.assertEqual(MODULE.run_rotation(task, popen=fake_popen), 0)

            self.assertEqual(len(calls), 1)
            command = calls[0]
            self.assertIn("--file", command)
            file_index = command.index("--file") + 1
            self.assertEqual(command[file_index], str(task.resolve()))
            self.assertNotIn(payload, command)
            self.assertTrue(all(len(argument.encode("utf-8")) < 128 * 1024 for argument in command))

    def test_oserror_logs_errno_and_strerror(self):
        with tempfile.TemporaryDirectory() as directory:
            task = self.task_file(directory)
            output = io.StringIO()

            def fail_to_spawn(command, **kwargs):
                raise OSError(7, "Argument list too long")

            with unittest.mock.patch.dict(os.environ, {"TMS_OPENCODE_TOKEN": "test-key"}):
                with unittest.mock.patch.object(MODULE, "_workspace_fingerprint", return_value="base"):
                    with unittest.mock.patch("sys.stdout", output):
                        with self.assertRaisesRegex(RuntimeError, "không tạo được"):
                            MODULE.run_rotation(task, popen=fail_to_spawn)

            self.assertIn("errno=7", output.getvalue())
            self.assertIn("Argument list too long", output.getvalue())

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
            # Only model 3 changes the workspace and may be reported as winner.
            fingerprints = ["base", "partial", "partial", "partial", "completed"]
            with unittest.mock.patch.dict(os.environ, {"TMS_OPENCODE_TOKEN": "test-key"}):
                with unittest.mock.patch.object(
                    MODULE, "_workspace_fingerprint", side_effect=fingerprints
                ):
                    with unittest.mock.patch.object(MODULE, "workspace_has_changes", return_value=True):
                        self.assertEqual(MODULE.run_rotation(task, popen=fake_popen), 0)
            self.assertEqual(len(calls), 3)
            self.assertIn(MODULE.FREE_MODEL_PRIORITY[2], calls[2])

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


if __name__ == "__main__":
    unittest.main()
