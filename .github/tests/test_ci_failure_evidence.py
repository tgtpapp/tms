import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from ci_failure_evidence import build_evidence


class FailedCiEvidenceTests(unittest.TestCase):
    def test_raw_logs_are_preferred(self):
        evidence, mode = build_evidence(
            {"jobs": [{"id": 1, "conclusion": "failure"}]},
            "pytest: 1 failed",
            "123",
            "tgtpapp/tms",
        )
        self.assertEqual(mode, "logs")
        self.assertEqual(evidence, "pytest: 1 failed")

    def test_missing_logs_falls_back_to_failed_job_and_step_metadata(self):
        jobs = {"jobs": [{
            "id": 17,
            "name": "Shared Database targeted pgTAP",
            "conclusion": "failure",
            "html_url": "https://github.com/tgtpapp/tms/actions/runs/123/job/17",
            "steps": [
                {"name": "Set up job", "conclusion": "success", "number": 1},
                {"name": "Run pgTAP migration tests", "conclusion": "failure", "number": 8},
            ],
        }]}
        evidence, mode = build_evidence(
            jobs, "", "123", "tgtpapp/tms", "log not found"
        )
        self.assertEqual(mode, "job_metadata_fallback")
        self.assertIn("FAILED JOB: Shared Database targeted pgTAP", evidence)
        self.assertIn("Run pgTAP migration tests", evidence)
        self.assertIn("log not found", evidence)
        self.assertIn("not full log evidence", evidence)

    def test_no_logs_and_no_failed_jobs_is_a_hard_failure(self):
        with self.assertRaisesRegex(ValueError, "no failed-job metadata"):
            build_evidence(
                {"jobs": [{"id": 17, "name": "Build", "conclusion": "success"}]},
                "", "123", "tgtpapp/tms", "log not found",
            )

    def test_failure_without_failed_step_still_reports_job_metadata(self):
        evidence, mode = build_evidence(
            {"jobs": [{"id": 18, "name": "Runner lost", "conclusion": "startup_failure", "steps": []}]},
            "", "124", "tgtpapp/tms",
        )
        self.assertEqual(mode, "job_metadata_fallback")
        self.assertIn("FAILED JOB: Runner lost", evidence)
        self.assertIn("no failed-step summary", evidence)

    def test_paginated_jobs_payload_is_flattened(self):
        pages = [
            {"jobs": [{"id": 30, "name": "Passed", "conclusion": "success"}]},
            {"jobs": [{"id": 31, "name": "DB migration", "conclusion": "failure",
                       "steps": [{"name": "pgTAP", "conclusion": "failure"}]}]},
        ]
        evidence, mode = build_evidence(pages, "", "125", "tgtpapp/tms")
        self.assertEqual(mode, "job_metadata_fallback")
        self.assertIn("FAILED JOB: DB migration", evidence)
        self.assertNotIn("FAILED JOB: Passed", evidence)

    def test_both_repair_workers_use_the_shared_metadata_fallback(self):
        root = Path(__file__).resolve().parents[2]
        for relative in (
            ".github/workflows/tms-ai-auto-repair.yml",
            ".github/workflows/tms-self-heal-worker.yml",
        ):
            workflow = (root / relative).read_text(encoding="utf-8")
            self.assertIn("ci_failure_evidence.py", workflow, relative)
            self.assertIn("gh api --paginate --slurp", workflow, relative)
            self.assertNotIn(
                "GitHub did not return job logs; inspect failed checks and PR diff.",
                workflow,
                relative,
            )


    def test_branch_worker_retry_loop_also_uses_metadata_fallback(self):
        root = Path(__file__).resolve().parents[2]
        workflow = (root / ".github/workflows/tms-self-heal-worker.yml").read_text(encoding="utf-8")
        self.assertGreaterEqual(workflow.count("ci_failure_evidence.py"), 2)
        self.assertIn('actions/runs/$failed_run/jobs?per_page=100', workflow)
        self.assertIn('--run-id "$failed_run"', workflow)
        self.assertIn('--mode-file "$RUNNER_TEMP/failed-ci-evidence-mode.txt"', workflow)
        self.assertIn('CI log archive unavailable on repair retry', workflow)


if __name__ == "__main__":
    unittest.main()
