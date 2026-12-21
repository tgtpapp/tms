import importlib.util
import unittest
from pathlib import Path

SCRIPT = Path(__file__).with_name("arena_openhands_agent.py")
SPEC = importlib.util.spec_from_file_location("arena_openhands_agent", SCRIPT)
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


class ArenaOpenHandsAgentPolicyTests(unittest.TestCase):
    def test_task_requires_project_rules_and_prevents_deploy(self):
        task = MODULE.build_task("Fix support request")
        self.assertIn("Read CLAUDE.md", task)
        self.assertIn("Do not", task)
        self.assertIn("Do not change TMS runtime AI providers", task)

    def test_arena_endpoint_and_model_are_configured(self):
        self.assertEqual(MODULE.ARENA_BASE_URL, "https://api.arena.ai/v1")


    def test_arena_rotation_uses_only_explicit_allowed_models(self):
        chain = MODULE.select_arena_model_chain([
            "arena-auto", "claude-opus-5-5", "gpt-6-3-astra",
            "gemini-4-neon", "deepseek-v4p1-flash-1214", "kimi-k3p1-pro",
            "unlisted-model"
        ])
        self.assertEqual(chain, [
            "claude-opus-5-5", "gpt-6-3-astra",
            "deepseek-v4p1-flash-1214", "kimi-k3p1-pro"
        ])
        self.assertNotIn("gemini-4-neon", chain)
        self.assertNotIn("arena-auto", chain)

    def test_arena_rotation_skips_unavailable_models(self):
        self.assertEqual(MODULE.select_arena_model_chain(["some-other-model"]), [])

    def test_openrouter_fallback_is_free_router_only(self):
        self.assertEqual(MODULE.OPENROUTER_MODEL, "openrouter/openrouter/free")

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
