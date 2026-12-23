from pathlib import Path
import re
import unittest


ROOT = Path(__file__).resolve().parents[2]
SELF_HEAL = (ROOT / ".github/workflows/tms-main-self-heal.yml").read_text()
CI = (ROOT / ".github/workflows/ci.yml").read_text()


class SelfHealWorkflowSafetyTests(unittest.TestCase):
    def test_repair_candidate_never_pushes_main(self):
        self.assertNotIn('HEAD:refs/heads/main', SELF_HEAL)
        self.assertNotIn('push origin HEAD:refs/heads/main', SELF_HEAL)
        self.assertIn('git switch -c "$repair_branch"', SELF_HEAL)
        self.assertIn('HEAD:refs/heads/$repair_branch', SELF_HEAL)

    def test_self_heal_creates_draft_pull_request(self):
        self.assertIn('gh pr create', SELF_HEAL)
        self.assertIn('--draft', SELF_HEAL)
        self.assertIn('--base main', SELF_HEAL)

    def test_ci_is_dispatched_on_repair_branch_not_main(self):
        self.assertIn('gh workflow run ci.yml', SELF_HEAL)
        self.assertIn('--ref "$repair_branch"', SELF_HEAL)
        self.assertNotRegex(SELF_HEAL, r'gh workflow run ci\.yml[^\n]*--ref main(?:\s|$)')

    def test_stale_main_sha_stops_the_job(self):
        guard = SELF_HEAL.split("Xác minh main chưa thay đổi", 1)[1].split("\n      - name:", 1)[0]
        self.assertIn('exit 1', guard)
        self.assertNotIn('exit 0', guard)

    def test_all_production_jobs_are_gated_to_main_ref(self):
        production_blocks = re.findall(
            r"(?ms)^  ([a-z0-9-]*(?:deploy|production)[a-z0-9-]*):\n(.*?)(?=^  [a-z0-9-]+:|\Z)",
            CI,
        )
        self.assertTrue(production_blocks, "No production deploy jobs were found for audit")
        for job_name, block in production_blocks:
            self.assertRegex(
                block,
                r"github\.ref\s*==\s*'refs/heads/main'",
                f"Production job {job_name} is not explicitly gated to main",
            )


if __name__ == "__main__":
    unittest.main()
