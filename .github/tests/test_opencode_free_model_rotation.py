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
    def test_exactly_eleven_unique_free_opencode_models(self):
        models = MODULE.FREE_MODEL_PRIORITY
        self.assertEqual(len(models), 11)
        self.assertEqual(len(set(models)), 11)
        self.assertEqual(models[0], "opencode/deepseek-v4.1-flash-free")
        self.assertTrue(all(model.startswith("opencode/") for model in models))
        self.assertFalse(any(token in model.lower() for model in models
                             for token in ("gemini", "claude", "gpt-", "arena", "openrouter")))

    def test_requires_key(self):
        with tempfile.TemporaryDirectory() as directory:
            task = Path(directory) / "task.md"
            task.write_text("Fix", encoding="utf-8")
            with unittest.mock.patch.dict(os.environ, {"OPENCODE_API_KEY": ""}):
                with self.assertRaisesRegex(RuntimeError, "OPENCODE_API_KEY"):
                    MODULE.run_rotation(task)

    def test_falls_through_failure_and_stops_on_success(self):
        with tempfile.TemporaryDirectory() as directory:
            task = Path(directory) / "task.md"
            task.write_text("Fix", encoding="utf-8")
            calls, processes = [], [Mock(), Mock()]
            processes[0].wait.return_value = 1
            processes[1].wait.return_value = 0
            def fake_popen(command, **kwargs):
                calls.append(command)
                return processes[len(calls) - 1]
            with unittest.mock.patch.dict(os.environ, {"OPENCODE_API_KEY": "test-key"}):
                with unittest.mock.patch.object(MODULE, "workspace_has_changes", return_value=True):
                    self.assertEqual(MODULE.run_rotation(task, popen=fake_popen), 0)
            self.assertEqual(len(calls), 2)
            self.assertIn(MODULE.FREE_MODEL_PRIORITY[0], calls[0])
            self.assertIn(MODULE.FREE_MODEL_PRIORITY[1], calls[1])

    def test_exit_zero_without_patch_falls_through_to_next_model(self):
        with tempfile.TemporaryDirectory() as directory:
            task = Path(directory) / "task.md"
            task.write_text("Fix", encoding="utf-8")
            calls, processes = [], [Mock(), Mock()]
            processes[0].wait.return_value = 0
            processes[1].wait.return_value = 0
            def fake_popen(command, **kwargs):
                calls.append(command)
                return processes[len(calls) - 1]
            with unittest.mock.patch.dict(os.environ, {"OPENCODE_API_KEY": "test-key"}):
                with unittest.mock.patch.object(MODULE, "workspace_has_changes", side_effect=[False, True]):
                    self.assertEqual(MODULE.run_rotation(task, popen=fake_popen), 0)
            self.assertEqual(len(calls), 2)

    def test_ignores_workflow_scratch_files_when_detecting_patch(self):
        from types import SimpleNamespace
        results = [
            SimpleNamespace(returncode=0, stdout=b"", stderr=b""),
            SimpleNamespace(returncode=0, stdout=b"", stderr=b""),
            SimpleNamespace(returncode=0, stdout=b"opencode.json\0task-context.md\0", stderr=b""),
        ]
        with unittest.mock.patch.object(MODULE.subprocess, "run", side_effect=results):
            self.assertFalse(MODULE.workspace_has_changes())

    def test_detects_real_untracked_source_file(self):
        from types import SimpleNamespace
        results = [
            SimpleNamespace(returncode=0, stdout=b"", stderr=b""),
            SimpleNamespace(returncode=0, stdout=b"", stderr=b""),
            SimpleNamespace(returncode=0, stdout=b"web/src/new-feature.ts\0", stderr=b""),
        ]
        with unittest.mock.patch.object(MODULE.subprocess, "run", side_effect=results):
            self.assertTrue(MODULE.workspace_has_changes())

    def test_does_not_reset_partial_workspace(self):
        import inspect
        source = inspect.getsource(MODULE.run_rotation)
        self.assertNotIn('"reset"', source)
        self.assertNotIn('"clean"', source)

    def test_rejects_empty_task_and_too_short_timeout(self):
        with tempfile.TemporaryDirectory() as directory:
            task = Path(directory) / "task.md"
            task.write_text(" ", encoding="utf-8")
            with unittest.mock.patch.dict(os.environ, {"OPENCODE_API_KEY": "test-key"}):
                with self.assertRaisesRegex(ValueError, "rỗng"):
                    MODULE.run_rotation(task)
                task.write_text("Fix", encoding="utf-8")
                with self.assertRaisesRegex(ValueError, "tối thiểu 30"):
                    MODULE.run_rotation(task, model_timeout_seconds=1)

if __name__ == "__main__":
    unittest.main()
