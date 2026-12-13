import importlib.util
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

    def test_accepts_normal_source_paths(self):
        self.assertEqual(
            MODULE.validate_changed_paths(["web/src/lib/example.ts", "docs/example.md"]),
            ["web/src/lib/example.ts", "docs/example.md"],
        )

    def test_rejects_workflow_changes(self):
        with self.assertRaises(ValueError):
            MODULE.validate_changed_paths([".github/workflows/ci.yml"])

    def test_rejects_controller_self_modification(self):
        with self.assertRaises(ValueError):
            MODULE.validate_changed_paths([".github/scripts/openrouter_agent.py"])

    def test_rejects_secrets_and_environment_paths(self):
        for path in [".env", "config/.env.production", "config/.env.production.local", "secrets/token.txt", "credentials/key.json", "id_rsa"]:
            with self.subTest(path=path), self.assertRaises(ValueError):
                MODULE.validate_changed_paths([path])

    def test_rejects_parent_traversal_and_absolute_paths(self):
        for path in ["../outside.txt", "/tmp/outside.txt"]:
            with self.subTest(path=path), self.assertRaises(ValueError):
                MODULE.validate_changed_paths([path])


if __name__ == "__main__":
    unittest.main()
