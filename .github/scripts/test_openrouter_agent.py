import importlib.util
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).with_name("openrouter_agent.py")
SPEC = importlib.util.spec_from_file_location("openrouter_agent", SCRIPT)
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


class OpenHandsAgentPolicyTests(unittest.TestCase):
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

    def test_rejects_workflow_changes(self):
        with self.assertRaises(ValueError):
            MODULE.validate_changed_paths([".github/workflows/ci.yml"])

    def test_rejects_controller_self_modification(self):
        for path in [
            ".github/scripts/openrouter_agent.py",
            ".github/scripts/openrouter_fix.py",
            ".github/scripts/khoi_phuc.sh",
            ".github/workflows/ci.yml",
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
