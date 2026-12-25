from pathlib import Path
import json
import re
import unittest


ROOT = Path(__file__).resolve().parents[2]
TAXONOMY = ROOT / "docs/engineering/SELF-HEAL-ERROR-TAXONOMY-100.md"
WORKERS = [
    ROOT / ".github/workflows/tms-main-self-heal.yml",
    ROOT / ".github/workflows/tms-self-heal-worker.yml",
]


class SelfHealTaxonomyTests(unittest.TestCase):
    def test_taxonomy_has_exactly_one_entry_for_each_code(self):
        document = TAXONOMY.read_text(encoding="utf-8")
        codes = re.findall(r"^\|\s*(SH\d{3})\s*\|", document, re.MULTILINE)
        expected = {f"SH{number:03d}" for number in range(1, 101)}
        self.assertEqual(len(codes), 100)
        self.assertEqual(set(codes), expected)
        self.assertEqual(document.count("### Nhóm "), 20)

    def test_taxonomy_requires_evidence_root_cause_and_verification(self):
        document = TAXONOMY.read_text(encoding="utf-8").lower()
        for required in ("bằng chứng", "root cause", "confidence", "verification", "regression", "unclassified"):
            with self.subTest(required=required):
                self.assertIn(required, document)

    def test_main_and_branch_workers_must_read_and_apply_taxonomy(self):
        for worker in WORKERS:
            with self.subTest(worker=worker.name):
                workflow = worker.read_text(encoding="utf-8").lower()
                self.assertIn("docs/engineering/self-heal-error-taxonomy-100.md", workflow)
                self.assertIn("unclassified", workflow)
                self.assertIn("confidence", workflow)
                self.assertIn("p0", workflow)
                self.assertIn("p3", workflow)
                self.assertIn("m07", workflow)


    def test_both_workers_deny_all_m07_owned_paths_for_read_and_edit(self):
        manifest = json.loads((ROOT / ".github/module-ownership.json").read_text(encoding="utf-8"))
        m07_paths = {
            pattern
            for rule in manifest["rules"]
            if rule["scope"] == "M07"
            for pattern in rule["paths"]
        }
        for worker in WORKERS:
            with self.subTest(worker=worker.name):
                workflow = worker.read_text(encoding="utf-8")
                matches = re.findall(r"cat > opencode\.json <<'JSON'\s*(\{.*?\})\s*JSON", workflow, re.DOTALL)
                configs = [json.loads(raw) for raw in matches]
                config = next((item for item in configs if "permissions" in item), None)
                self.assertIsNotNone(config, "OpenCode permission config must be embedded and testable")
                denied = {
                    (item["action"], item["resource"])
                    for item in config.get("permissions", [])
                    if item.get("effect") == "deny"
                }
                for path in m07_paths:
                    with self.subTest(path=path):
                        self.assertIn(("read", path), denied)
                        self.assertIn(("edit", path), denied)
                        for action in ("read", "edit"):
                            matching = [
                                item for item in config["permissions"]
                                if item.get("action") == action and item.get("resource") in ("*", path)
                            ]
                            self.assertTrue(matching)
                            self.assertEqual(matching[-1].get("resource"), path)
                            self.assertEqual(matching[-1].get("effect"), "deny")


    def test_branch_worker_checks_m07_and_unknown_scope_before_each_publish(self):
        workflow = WORKERS[1].read_text(encoding="utf-8")
        self.assertGreaterEqual(workflow.count("classify-module-scope.mjs"), 2)
        self.assertGreaterEqual(workflow.count("BLOCKED_M07"), 3)
        self.assertGreaterEqual(workflow.count("UNKNOWN_SCOPE"), 2)


    def test_branch_worker_restores_m07_policy_before_each_model_rotation(self):
        workflow = WORKERS[1].read_text(encoding="utf-8")
        self.assertIn('cp opencode.json "$RUNNER_TEMP/opencode-permissions.json"', workflow)
        self.assertGreaterEqual(workflow.count('cp "$RUNNER_TEMP/opencode-permissions.json" opencode.json'), 2)
        self.assertGreaterEqual(workflow.count("python .github/scripts/opencode_free_model_rotation.py"), 2)


if __name__ == "__main__":
    unittest.main()
