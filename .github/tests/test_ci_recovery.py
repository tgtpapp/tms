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

    def test_schema_drift_relation_already_exists_is_blocked(self):
        jobs = [{"id": 40, "name": "Deploy", "conclusion": "failure",
                 "steps": [{"name": "Apply migrations", "conclusion": "failure"}]}]
        for log_text in (
            'ERROR: relation "public.seat_inventory" already exists',
            'ERROR: relation "seat_inventory" already exists (SQLSTATE 42P07)',
            'ERROR: table "public.tickets" already exists',
            "ERROR: relation already exists",
            'FATAL: table "trips" already exists',
        ):
            with self.subTest(log_text=log_text):
                result = classify("failure", 1, jobs, log_text)
                self.assertEqual(result["category"], "database_schema_drift")
                self.assertEqual(result["action"], "blocked")
                self.assertFalse(result["retryable"])

    def test_schema_drift_sqlstate_and_duplicate_table_variants_are_blocked(self):
        jobs = [{"id": 41, "name": "Deploy", "conclusion": "failure",
                 "steps": [{"name": "Push database", "conclusion": "failure"}]}]
        for log_text in (
            "ERROR: duplicate_table",
            "ERROR: duplicate table public.tickets",
            "SQLSTATE 42P07",
            "ERROR: 42P07 duplicate_table",
        ):
            with self.subTest(log_text=log_text):
                result = classify("failure", 1, jobs, log_text)
                self.assertEqual(result["category"], "database_schema_drift")
                self.assertEqual(result["action"], "blocked")
                self.assertFalse(result["retryable"])

    def test_schema_drift_migration_history_mismatch_variants_are_blocked(self):
        jobs = [{"id": 42, "name": "Deploy", "conclusion": "failure",
                 "steps": [{"name": "Push database", "conclusion": "failure"}]}]
        for log_text in (
            "Remote migration versions not found in local migrations directory.",
            "Found local migration files to be inserted before the last migration on remote database.",
            "migration history mismatch",
            "migration history is out of sync",
            'ERROR: duplicate key value violates unique constraint "schema_migrations_pkey"',
            'ERROR: duplicate key value violates unique constraint "supabase_migrations.schema_migrations_pkey"',
            'ERROR: schema_migrations already exists',
        ):
            with self.subTest(log_text=log_text):
                result = classify("failure", 1, jobs, log_text)
                self.assertEqual(result["category"], "database_schema_drift")
                self.assertEqual(result["action"], "blocked")
                self.assertFalse(result["retryable"])

    def test_schema_drift_is_not_retried_or_sent_to_code_repair(self):
        infra_jobs = [{"id": 43, "name": "Runner lost communication", "conclusion": "failure",
                       "steps": [{"name": "Runner lost communication", "conclusion": "failure"}]}]
        infra_result = classify(
            "failure", 1, infra_jobs,
            'ERROR: relation "public.tickets" already exists (SQLSTATE 42P07)',
        )
        self.assertEqual(infra_result["category"], "database_schema_drift")
        self.assertEqual(infra_result["action"], "blocked")
        self.assertFalse(infra_result["retryable"])

        code_jobs = [{"id": 44, "name": "Unit tests", "conclusion": "failure",
                      "steps": [{"name": "pytest assertion", "conclusion": "failure"}]}]
        code_result = classify(
            "failure", 1, code_jobs,
            "migration history mismatch: remote migration versions not found in local migrations directory",
        )
        self.assertEqual(code_result["category"], "database_schema_drift")
        self.assertEqual(code_result["action"], "blocked")
        self.assertFalse(code_result["retryable"])

    def test_security_config_classification_precedes_schema_drift(self):
        jobs = [{"id": 45, "name": "Deploy", "conclusion": "failure",
                 "steps": [{"name": "Push database", "conclusion": "failure"}]}]
        result = classify(
            "failure", 1, jobs,
            'ERROR: relation "public.tickets" already exists\nMissing secret CLOUDFLARE_API_TOKEN',
        )
        self.assertEqual(result["category"], "permissions_or_config")
        self.assertEqual(result["action"], "blocked")
        self.assertFalse(result["retryable"])

    def test_schema_drift_near_misses_are_not_misclassified(self):
        jobs = [{"id": 46, "name": "Deploy", "conclusion": "failure",
                 "steps": [{"name": "Run command", "conclusion": "failure"}]}]
        for log_text in (
            "remote: branch 'feature/ci' already exists",
            "label 'bug' already exists",
            "artifact already exists",
            'ERROR: column "legacy" already exists (SQLSTATE 42701)',
            'ERROR: relation "public.tickets" does not exist (SQLSTATE 42P01)',
            'ERROR: duplicate key value violates unique constraint "seat_inventory_pkey"',
            "SQLSTATE 42710 duplicate_object",
            "migration history is clean",
            "42P070 is not a SQLSTATE code",
        ):
            with self.subTest(log_text=log_text):
                result = classify("failure", 1, jobs, log_text)
                self.assertNotEqual(result["category"], "database_schema_drift")
                self.assertEqual(result["action"], "blocked")

        migration_code_jobs = [{"id": 47, "name": "Deploy", "conclusion": "failure",
                               "steps": [{"name": "Push database", "conclusion": "failure"}]}]
        migration_result = classify(
            "failure", 1, migration_code_jobs,
            'migration failed: syntax error at or near "CREATE"',
        )
        self.assertEqual(migration_result["category"], "code_failure")
        self.assertEqual(migration_result["action"], "open_repair_draft_pr")


if __name__ == "__main__":
    unittest.main()
