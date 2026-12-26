import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from ci_recovery import classify


class RecoveryClassificationTests(unittest.TestCase):
    def test_success_is_noop(self):
        self.assertEqual(classify("success", 1, [])["action"], "none")

    def test_transient_runner_failure_retries_failed_job_only(self):
        jobs = [{"id": 17, "name": "Build", "conclusion": "failure",
                 "steps": [{"name": "Set up job", "conclusion": "failure"},
                           {"name": "Runner lost communication", "conclusion": "failure"}]}]
        result = classify("failure", 1, jobs)
        self.assertEqual(result["action"], "retry_failed_jobs")
        self.assertEqual(result["failed_job_ids"], [17])

    def test_infra_retry_budget_is_bounded(self):
        jobs = [{"id": 18, "name": "Runner unavailable", "conclusion": "failure", "steps": []}]
        result = classify("failure", 3, jobs)
        self.assertEqual(result["action"], "blocked")
        self.assertFalse(result["retryable"])

    def test_runner_failure_in_logs_is_retryable(self):
        jobs = [{"id": 21, "name": "Build", "conclusion": "failure", "steps": []}]
        result = classify("failure", 1, jobs, "Lost communication with the runner")
        self.assertEqual(result["action"], "retry_failed_jobs")

    def test_startup_failure_with_failed_job_is_infrastructure(self):
        jobs = [{"id": 22, "name": "Runner startup", "conclusion": "startup_failure", "steps": []}]
        result = classify("startup_failure", 1, jobs)
        self.assertEqual(result["action"], "retry_failed_jobs")

    def test_startup_failure_without_failed_job_stops_safely(self):
        result = classify("startup_failure", 1, [])
        self.assertEqual(result["action"], "blocked")
        self.assertFalse(result["retryable"])

    def test_mixed_infrastructure_and_code_failures_go_to_code_repair(self):
        jobs = [
            {"id": 31, "name": "Runner lost communication", "conclusion": "failure", "steps": []},
            {"id": 32, "name": "Unit tests", "conclusion": "failure",
             "steps": [{"name": "pytest assertion", "conclusion": "failure"}]},
        ]
        result = classify("failure", 1, jobs)
        self.assertEqual(result["action"], "open_repair_draft_pr")
        self.assertEqual(result["category"], "code_failure")

    def test_secret_failure_is_blocked_not_retried(self):
        jobs = [{"id": 19, "name": "Deploy", "conclusion": "failure",
                 "steps": [{"name": "Missing secret CLOUDFLARE_API_TOKEN", "conclusion": "failure"}]}]
        self.assertEqual(classify("failure", 1, jobs)["action"], "blocked")

    def test_approval_is_blocked(self):
        self.assertEqual(classify("action_required", 1, [])["category"], "approval")

    def test_cancelled_is_not_retried(self):
        self.assertEqual(classify("cancelled", 1, [])["action"], "stop")

    def test_code_failure_evidence_opens_repair(self):
        jobs = [{"id": 20, "name": "Unit tests", "conclusion": "failure",
                 "steps": [{"name": "pytest assertion", "conclusion": "failure"}]}]
        result = classify("failure", 1, jobs)
        self.assertEqual(result["category"], "code_failure")
        self.assertEqual(result["action"], "open_repair_draft_pr")

    def test_production_schema_drift_is_blocked_not_repaired_or_retried(self):
        jobs = [{"id": 26, "name": "Đưa database + Edge Function lên Supabase (bản chạy thật)",
                 "conclusion": "failure", "steps": [{"name": "supabase db push", "conclusion": "failure"}]}]
        log = 'ERROR: relation "place_cameras" already exists (SQLSTATE 42P07)'
        result = classify("failure", 1, jobs, log)
        self.assertEqual(result["category"], "database_schema_drift")
        self.assertEqual(result["action"], "blocked")
        self.assertFalse(result["retryable"])
        self.assertEqual(result["failed_job_ids"], [26])

    def test_schema_drift_takes_precedence_over_infra_log_retry(self):
        jobs = [{"id": 27, "name": "Deploy", "conclusion": "failure",
                 "steps": [{"name": "Deploy step", "conclusion": "failure"}]}]
        log = 'Lost communication with the runner\\nERROR: relation "place_cameras" already exists (SQLSTATE 42P07)'
        result = classify("failure", 1, jobs, log)
        self.assertEqual(result["category"], "database_schema_drift")
        self.assertEqual(result["action"], "blocked")
        self.assertFalse(result["retryable"])

    def test_schema_drift_log_without_failed_job_metadata_is_blocked(self):
        log = 'ERROR: relation "place_cameras" already exists (SQLSTATE 42P07)'
        result = classify("startup_failure", 1, [], log)
        self.assertEqual(result["category"], "database_schema_drift")
        self.assertEqual(result["action"], "blocked")
        self.assertFalse(result["retryable"])
        self.assertEqual(result["failed_job_ids"], [])

    def test_unknown_failure_without_code_evidence_is_blocked(self):
        jobs = [{"id": 23, "name": "Deploy", "conclusion": "failure",
                 "steps": [{"name": "Post checkout", "conclusion": "failure"}]}]
        result = classify("failure", 1, jobs)
        self.assertEqual(result["category"], "unknown_failure")
        self.assertEqual(result["action"], "blocked")
        self.assertFalse(result["retryable"])

    def test_failure_without_failed_job_evidence_is_blocked(self):
        result = classify("failure", 1, [])
        self.assertEqual(result["category"], "unknown_failure")
        self.assertEqual(result["action"], "blocked")
        self.assertFalse(result["retryable"])

    def test_generic_exit_code_is_not_code_failure_evidence(self):
        jobs = [{"id": 24, "name": "Deploy", "conclusion": "failure",
                 "steps": [{"name": "Post checkout", "conclusion": "failure"}]}]
        result = classify("failure", 1, jobs, "Process completed with exit code 1")
        self.assertEqual(result["category"], "unknown_failure")
        self.assertEqual(result["action"], "blocked")

    def test_generic_tests_word_is_not_code_failure_evidence(self):
        jobs = [{"id": 25, "name": "Deploy", "conclusion": "failure",
                 "steps": [{"name": "Post tests cleanup", "conclusion": "failure"}]}]
        result = classify("failure", 1, jobs)
        self.assertEqual(result["category"], "unknown_failure")
        self.assertEqual(result["action"], "blocked")


if __name__ == "__main__":
    unittest.main()
