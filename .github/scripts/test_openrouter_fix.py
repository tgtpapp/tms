import importlib.util
import os
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch


SCRIPT = Path(__file__).with_name("openrouter_fix.py")
SPEC = importlib.util.spec_from_file_location("openrouter_fix", SCRIPT)
MODULE = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = MODULE
# The OpenAI SDK is mocked; these tests never make network requests.
OPENAI_STUB = types.ModuleType("openai")
OPENAI_STUB.OpenAI = MagicMock()
sys.modules["openai"] = OPENAI_STUB
SPEC.loader.exec_module(MODULE)


class ResolveTargetFileTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        (self.root / "README.md").write_text("original\n", encoding="utf-8")

    def tearDown(self):
        self.tmp.cleanup()

    def test_resolves_repository_file(self):
        with patch("pathlib.Path.cwd", return_value=self.root):
            self.assertEqual(MODULE.resolve_target_file("README.md"), self.root / "README.md")

    def test_rejects_empty_path(self):
        with patch("pathlib.Path.cwd", return_value=self.root):
            with self.assertRaisesRegex(ValueError, "không được để trống"):
                MODULE.resolve_target_file(" ")

    def test_rejects_parent_traversal(self):
        with patch("pathlib.Path.cwd", return_value=self.root):
            with self.assertRaisesRegex(ValueError, "bên trong repository"):
                MODULE.resolve_target_file("../outside.txt")

    def test_rejects_github_directory(self):
        (self.root / ".github").mkdir()
        (self.root / ".github" / "workflow.yml").write_text("x", encoding="utf-8")
        with patch("pathlib.Path.cwd", return_value=self.root):
            with self.assertRaisesRegex(ValueError, "Không cho phép sửa"):
                MODULE.resolve_target_file(".github/workflow.yml")

    def test_rejects_environment_files(self):
        (self.root / ".env").write_text("SECRET=x", encoding="utf-8")
        with patch("pathlib.Path.cwd", return_value=self.root):
            with self.assertRaisesRegex(ValueError, "file môi trường"):
                MODULE.resolve_target_file(".env")

    def test_rejects_missing_target_file(self):
        with patch("pathlib.Path.cwd", return_value=self.root):
            with self.assertRaises(FileNotFoundError):
                MODULE.resolve_target_file("missing.md")

    def test_rejects_credentials_directory(self):
        secret_dir = self.root / "credentials"
        secret_dir.mkdir()
        secret_file = secret_dir / "notes.txt"
        secret_file.write_text("not-a-secret", encoding="utf-8")
        with patch("pathlib.Path.cwd", return_value=self.root):
            with self.assertRaisesRegex(ValueError, "bí mật/credentials"):
                MODULE.resolve_target_file("credentials/notes.txt")

    def test_rejects_nested_env_and_private_key_files(self):
        (self.root / "config").mkdir()
        (self.root / "config" / ".env.production.local").write_text("x", encoding="utf-8")
        (self.root / "server.pem").write_text("x", encoding="utf-8")
        with patch("pathlib.Path.cwd", return_value=self.root):
            with self.assertRaisesRegex(ValueError, "file môi trường"):
                MODULE.resolve_target_file("config/.env.production.local")
            with self.assertRaisesRegex(ValueError, "khóa/chứng chỉ"):
                MODULE.resolve_target_file("server.pem")


class MainTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.target = self.root / "README.md"
        self.target.write_text("original\n", encoding="utf-8")
        self.output = self.root / "github_output"

    def tearDown(self):
        self.tmp.cleanup()

    def run_main(self, *, model="openrouter/free", content="updated", response_model="provider/model\ninjected=value", api_error=None):
        message = MagicMock(content=content)
        response = MagicMock()
        response.choices = [MagicMock(message=message)]
        response.model = response_model
        client = MagicMock()
        if api_error:
            client.chat.completions.create.side_effect = api_error
        else:
            client.chat.completions.create.return_value = response
        env = {
            "OPENROUTER_API_KEY": "test-only-not-real",
            "TARGET_FILE": "README.md",
            "INSTRUCTION": "Append a safe test marker",
            "MODEL_NAME": model,
            "GITHUB_OUTPUT": str(self.output),
        }
        with patch.dict(os.environ, env, clear=True), patch("pathlib.Path.cwd", return_value=self.root), patch.object(MODULE, "OpenAI", return_value=client) as openai_factory:
            MODULE.main()
            self.openai_call_args = openai_factory.call_args
        return client

    def test_forces_free_router_and_sanitizes_output(self):
        client = self.run_main()
        request = client.chat.completions.create.call_args.kwargs
        self.assertEqual(request["model"], "openrouter/free")
        self.assertNotIn("models", request, "Never provide paid-model fallback candidates")
        self.assertEqual(self.openai_call_args.kwargs["max_retries"], 2)
        self.assertEqual(self.target.read_text(encoding="utf-8"), "updated\n")
        self.assertEqual(self.output.read_text(encoding="utf-8"), "actual_model=provider/model\n")

    def test_rejects_paid_or_custom_model_before_api_call(self):
        with patch.dict(os.environ, {
            "OPENROUTER_API_KEY": "test-only-not-real",
            "TARGET_FILE": "README.md",
            "INSTRUCTION": "test",
            "MODEL_NAME": "provider/paid-model",
        }, clear=True), patch("pathlib.Path.cwd", return_value=self.root), patch.object(MODULE, "OpenAI") as client:
            with self.assertRaisesRegex(ValueError, "Chỉ cho phép router miễn phí"):
                MODULE.main()
            client.assert_not_called()
        self.assertEqual(self.target.read_text(encoding="utf-8"), "original\n")

    def test_rejects_empty_model_response_without_overwriting(self):
        with self.assertRaisesRegex(ValueError, "nội dung rỗng"):
            self.run_main(content="  ")
        self.assertEqual(self.target.read_text(encoding="utf-8"), "original\n")

    def test_retryable_provider_failures_never_overwrite_target(self):
        failures = [
            RuntimeError("429 Too Many Requests"),
            RuntimeError("503 Service Unavailable"),
            TimeoutError("provider request timed out"),
        ]
        for failure in failures:
            with self.subTest(failure=str(failure)):
                self.target.write_text("original\n", encoding="utf-8")
                with self.assertRaises(type(failure)):
                    self.run_main(api_error=failure)
                self.assertEqual(self.target.read_text(encoding="utf-8"), "original\n")

    def test_missing_api_key_fails_closed(self):
        with patch.dict(os.environ, {"TARGET_FILE": "README.md", "INSTRUCTION": "test"}, clear=True), patch.object(MODULE, "OpenAI") as client:
            with self.assertRaisesRegex(ValueError, "Thiếu OPENROUTER_API_KEY"):
                MODULE.main()
            client.assert_not_called()

    def test_blank_instruction_fails_before_api_call(self):
        env = {
            "OPENROUTER_API_KEY": "test-only-not-real",
            "TARGET_FILE": "README.md",
            "INSTRUCTION": "   ",
            "MODEL_NAME": "openrouter/free",
        }
        with patch.dict(os.environ, env, clear=True), patch("pathlib.Path.cwd", return_value=self.root), patch.object(MODULE, "OpenAI") as client:
            with self.assertRaisesRegex(ValueError, "INSTRUCTION không được để trống"):
                MODULE.main()
            client.assert_not_called()
        self.assertEqual(self.target.read_text(encoding="utf-8"), "original\n")

    def test_empty_choices_fails_without_overwriting(self):
        client = MagicMock()
        client.chat.completions.create.return_value.choices = []
        env = {
            "OPENROUTER_API_KEY": "test-only-not-real",
            "TARGET_FILE": "README.md",
            "INSTRUCTION": "test",
            "MODEL_NAME": "openrouter/free",
        }
        with patch.dict(os.environ, env, clear=True), patch("pathlib.Path.cwd", return_value=self.root), patch.object(MODULE, "OpenAI", return_value=client):
            with self.assertRaisesRegex(ValueError, "không trả về lựa chọn"):
                MODULE.main()
        self.assertEqual(self.target.read_text(encoding="utf-8"), "original\n")

    def test_missing_actual_model_is_reported_as_unknown(self):
        self.run_main(response_model=None)
        self.assertEqual(self.output.read_text(encoding="utf-8"), "actual_model=unknown\n")


if __name__ == "__main__":
    unittest.main()
