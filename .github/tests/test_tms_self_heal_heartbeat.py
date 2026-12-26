import importlib.util
import unittest
from pathlib import Path


SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "tms_self_heal_heartbeat.py"
SPEC = importlib.util.spec_from_file_location("tms_self_heal_heartbeat", SCRIPT)
MODULE = importlib.util.module_from_spec(SPEC)
assert SPEC and SPEC.loader
SPEC.loader.exec_module(MODULE)


REPOSITORY = "tgtpapp/tms"
BRANCH = "opencode/task-515-self-heal-12345"
SHA = "a" * 40
PR = {
    "state": "open",
    "draft": True,
    "html_url": "https://github.com/tgtpapp/tms/pull/551",
    "body": "Tracks #515.",
    "base": {"ref": "main", "repo": {"full_name": REPOSITORY}},
    "head": {
        "ref": BRANCH,
        "sha": SHA,
        "repo": {"full_name": REPOSITORY},
    },
}


class SelfHealHeartbeatTests(unittest.TestCase):
    def test_main_worker_success_is_pending_not_false_pass(self):
        run = {
            "name": "TMS tự sửa CI · 12345",
            "path": ".github/workflows/tms-main-self-heal.yml",
            "display_title": "TMS tự sửa CI · 12345",
            "head_branch": "main",
            "event": "workflow_dispatch",
            "conclusion": "success",
            "html_url": "https://github.com/tgtpapp/tms/actions/runs/200",
        }
        result = MODULE.resolve_heartbeat(run, [], [PR], [], REPOSITORY)
        self.assertEqual(result["status"], "PENDING_VALIDATION")
        self.assertEqual(result["source_id"], "12345")

    def test_ci_success_passes_only_exact_pr_sha(self):
        run = {
            "name": "CI",
            "head_branch": BRANCH,
            "event": "workflow_dispatch",
            "conclusion": "success",
            "head_sha": SHA,
            "html_url": "https://github.com/tgtpapp/tms/actions/runs/201",
        }
        result = MODULE.resolve_heartbeat(run, [], [PR], [], REPOSITORY)
        self.assertEqual(result["status"], "PASS")

    def test_validation_heartbeat_links_matching_main_worker(self):
        run = {
            "name": "CI",
            "path": ".github/workflows/ci.yml",
            "head_branch": BRANCH,
            "event": "workflow_dispatch",
            "conclusion": "success",
            "head_sha": SHA,
        }
        worker_runs = [{
            "path": ".github/workflows/tms-main-self-heal.yml",
            "display_title": "TMS tự sửa CI · 12345",
            "html_url": "https://github.com/tgtpapp/tms/actions/runs/200",
        }]
        result = MODULE.resolve_heartbeat(run, [], [PR], [], REPOSITORY, worker_runs=worker_runs)
        self.assertEqual(result["worker_url"], worker_runs[0]["html_url"])

    def test_ci_failure_remains_in_progress_for_auto_repair(self):
        run = {
            "name": "CI",
            "head_branch": BRANCH,
            "event": "workflow_dispatch",
            "conclusion": "failure",
            "head_sha": SHA,
        }
        result = MODULE.resolve_heartbeat(run, [], [PR], [], REPOSITORY)
        self.assertEqual(result["status"], "IN_PROGRESS")

    def test_emergency_stop_failure_is_blocked(self):
        run = {
            "name": "TMS tự sửa CI · 12345",
            "path": ".github/workflows/tms-main-self-heal.yml",
            "display_title": "TMS tự sửa CI · 12345",
            "head_branch": "main",
            "event": "workflow_dispatch",
            "conclusion": "failure",
        }
        jobs = [{
            "conclusion": "failure",
            "steps": [{"name": "Emergency Stop gate before OpenCode credential exchange", "conclusion": "failure"}],
        }]
        result = MODULE.resolve_heartbeat(run, jobs, [PR], [], REPOSITORY)
        self.assertEqual(result["status"], "BLOCKED")

    def test_main_worker_ai_repair_failure_is_fail(self):
        run = {
            "name": "TMS tự sửa CI · 12345",
            "path": ".github/workflows/tms-main-self-heal.yml",
            "display_title": "TMS tự sửa CI · 12345",
            "head_branch": "main",
            "event": "workflow_dispatch",
            "conclusion": "failure",
        }
        jobs = [{
            "conclusion": "failure",
            "steps": [{"name": "AI phân tích và tự sửa theo vòng lặp", "conclusion": "failure"}],
        }]
        result = MODULE.resolve_heartbeat(run, jobs, [PR], [], REPOSITORY)
        self.assertEqual(result["status"], "FAIL")

    def test_auto_repair_oidc_failure_is_blocked(self):
        run = {
            "name": "TMS AI Auto Repair CI · " + BRANCH,
            "path": ".github/workflows/tms-ai-auto-repair.yml",
            "display_title": "TMS AI Auto Repair CI · " + BRANCH,
            "head_branch": "main",
            "event": "workflow_run",
            "conclusion": "failure",
        }
        jobs = [{
            "conclusion": "failure",
            "steps": [{"name": "Exchange GitHub OIDC token with OpenCode", "conclusion": "failure"}],
        }]
        result = MODULE.resolve_heartbeat(run, jobs, [PR], [], REPOSITORY)
        self.assertEqual(result["status"], "BLOCKED")

    def test_main_intake_blocked_is_reported(self):
        run = {
            "name": "TMS auto-repair intake · 12345",
            "path": ".github/workflows/ci-auto-repair.yml",
            "display_title": "TMS auto-repair intake · 12345",
            "head_branch": "main",
            "event": "workflow_run",
            "conclusion": "success",
        }
        result = MODULE.resolve_heartbeat(run, [], [], [], REPOSITORY, source_run={"status":"completed","conclusion":"failure"})
        self.assertEqual(result["status"], "BLOCKED")

    def test_main_intake_dispatch_is_in_progress(self):
        run = {
            "name": "TMS auto-repair intake · 12345",
            "path": ".github/workflows/ci-auto-repair.yml",
            "display_title": "TMS auto-repair intake · 12345",
            "head_branch": "main",
            "event": "workflow_run",
            "conclusion": "success",
        }
        worker_runs = [{"path":".github/workflows/tms-main-self-heal.yml","display_title":"TMS tự sửa CI · 12345","html_url":"https://github.com/tgtpapp/tms/actions/runs/200"}]
        result = MODULE.resolve_heartbeat(run, [], [], [], REPOSITORY, worker_runs=worker_runs, source_run={"status":"completed","conclusion":"failure"})
        self.assertEqual(result["status"], "IN_PROGRESS")

    def test_workflow_id_identifies_auto_repair_without_path(self):
        run = {
            "workflow_id": 463707939,
            "name": "TMS AI Auto Repair CI · feature/other",
            "display_title": "TMS AI Auto Repair CI · feature/other",
            "path": ".github/workflows/unexpected.yml",
            "head_branch": "main",
            "event": "workflow_run",
            "conclusion": "success",
        }
        result = MODULE.resolve_heartbeat(run, [], [], [], REPOSITORY)
        self.assertEqual(result["status"], "IGNORED")

    def test_unrelated_auto_repair_branch_is_ignored(self):
        run = {
            "name": "TMS AI Auto Repair CI · feature/other",
            "path": ".github/workflows/tms-ai-auto-repair.yml",
            "display_title": "TMS AI Auto Repair CI · feature/other",
            "head_branch": "main",
            "event": "workflow_run",
            "conclusion": "success",
        }
        result = MODULE.resolve_heartbeat(run, [], [], [], REPOSITORY)
        self.assertEqual(result["status"], "IGNORED")

    def test_classifier_block_is_reported_as_blocked(self):
        run = {
            "name": "TMS AI Auto Repair CI · " + BRANCH,
            "path": ".github/workflows/tms-ai-auto-repair.yml",
            "display_title": "TMS AI Auto Repair CI · " + BRANCH,
            "head_branch": "main",
            "event": "workflow_run",
            "conclusion": "success",
        }
        result = MODULE.resolve_heartbeat(
            run, [], [PR], [], REPOSITORY,
            source_run={"status":"completed","conclusion":"failure"},
        )
        self.assertEqual(result["status"], "BLOCKED")

    def test_validation_success_overrides_later_worker_completion(self):
        run = {
            "name": "TMS AI Auto Repair CI · " + BRANCH,
            "path": ".github/workflows/tms-ai-auto-repair.yml",
            "display_title": "TMS AI Auto Repair CI · " + BRANCH,
            "head_branch": "main",
            "event": "workflow_run",
            "conclusion": "success",
        }
        validations = [{
            "path": ".github/workflows/ci.yml",
            "event": "workflow_dispatch",
            "head_branch": BRANCH,
            "head_sha": SHA,
            "status": "completed",
            "conclusion": "success",
            "html_url": "https://github.com/tgtpapp/tms/actions/runs/202",
        }]
        result = MODULE.resolve_heartbeat(run, [], [PR], validations, REPOSITORY)
        self.assertEqual(result["status"], "PASS")
        self.assertEqual(result["validation_url"], validations[0]["html_url"])

    def test_auto_repair_without_new_validation_is_blocked(self):
        run = {
            "name": "TMS AI Auto Repair CI · " + BRANCH,
            "path": ".github/workflows/tms-ai-auto-repair.yml",
            "display_title": "TMS AI Auto Repair CI · " + BRANCH,
            "head_branch": "main",
            "event": "workflow_run",
            "conclusion": "success",
            "created_at": "2026-12-25T04:00:00Z",
        }
        validations = [{
            "path": ".github/workflows/ci.yml",
            "event": "workflow_dispatch",
            "head_branch": BRANCH,
            "head_sha": SHA,
            "status": "completed",
            "conclusion": "failure",
            "created_at": "2026-12-25T03:00:00Z",
        }]
        result = MODULE.resolve_heartbeat(run, [], [PR], validations, REPOSITORY, source_run={"status":"completed","conclusion":"failure"})
        self.assertEqual(result["status"], "BLOCKED")

    def test_worker_link_requires_exact_source_run_id_not_suffix(self):
        run = {
            "name": "CI",
            "path": ".github/workflows/ci.yml",
            "head_branch": BRANCH,
            "event": "workflow_dispatch",
            "conclusion": "success",
            "head_sha": SHA,
        }
        # Newer run whose id merely ends with the source id digits must not win.
        worker_runs = [
            {
                "path": ".github/workflows/tms-main-self-heal.yml",
                "display_title": "TMS tự sửa CI · 912345",
                "created_at": "2026-12-25T05:00:00Z",
                "html_url": "https://github.com/tgtpapp/tms/actions/runs/999",
            },
            {
                "path": ".github/workflows/tms-main-self-heal.yml",
                "display_title": "TMS tự sửa CI · 12345",
                "created_at": "2026-12-25T04:00:00Z",
                "html_url": "https://github.com/tgtpapp/tms/actions/runs/200",
            },
        ]
        result = MODULE.resolve_heartbeat(run, [], [PR], [], REPOSITORY, worker_runs=worker_runs)
        self.assertEqual(result["worker_url"], "https://github.com/tgtpapp/tms/actions/runs/200")

    def test_unmatched_sha_never_passes(self):
        run = {
            "name": "CI",
            "head_branch": BRANCH,
            "event": "workflow_dispatch",
            "conclusion": "success",
            "head_sha": "b" * 40,
        }
        result = MODULE.resolve_heartbeat(run, [], [PR], [], REPOSITORY)
        self.assertEqual(result["status"], "BLOCKED")


if __name__ == "__main__":
    unittest.main()
