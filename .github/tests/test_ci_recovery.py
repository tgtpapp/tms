import contextlib
import importlib.util
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).parents[1] / "scripts" / "ci_recovery.py"
SPEC = importlib.util.spec_from_file_location("ci_recovery", SCRIPT)
MODULE = importlib.util.module_from_spec(SPEC)
# dataclasses resolves the defining module through sys.modules during import.
# Register it before exec_module (required by Python 3.14).
sys.modules[SPEC.name] = MODULE
SPEC.loader.exec_module(MODULE)


def failed_job(name="Kiểm tra + kiểm thử (giao diện, database, Edge Function, trình duyệt)", **extra):
    job = {"name": name, "status": "completed", "conclusion": "failure",
           "log_excerpt": "AssertionError: expected result to match",
           "steps": [
        {"name": "Chạy kiểm thử giao diện", "conclusion": "failure"},
    ]}
    job.update(extra)
    return job


def run_payload(conclusion="failure", status="completed", **extra):
    run = {"id": 12345, "name": "CI", "status": status, "conclusion": conclusion,
           "event": "pull_request", "head_branch": "opencode/task-515",
           "head_sha": "a" * 40,
           "repository": {"full_name": "tgtpapp/tms"},
           "head_repository": {"full_name": "tgtpapp/tms"}}
    run.update(extra)
    return run


class ClassificationTests(unittest.TestCase):
    def test_success_is_pass_noop(self):
        decision = MODULE.classify_run(run_payload("success"), [failed_job()])
        # Conclusion wins over a contradictory job list: a completed success
        # run is PASS and must never dispatch a repair.
        self.assertEqual(decision.category, "success")
        self.assertEqual(decision.action, "noop")
        self.assertFalse(decision.blocked)

    def test_action_required_is_blocked_not_bypassed(self):
        run = run_payload("action_required", status="waiting")
        decision = MODULE.classify_run(run, [])
        self.assertEqual(decision.category, "approval_blocked")
        self.assertEqual(decision.action, "report_blocked")
        self.assertTrue(decision.blocked)
        self.assertIn("Approve", decision.owner_action)
        ok, why = MODULE.should_retry(decision, run_attempt=1)
        self.assertFalse(ok)
        self.assertEqual(why, "decision_blocked")
        ok, why = MODULE.should_dispatch_self_heal(decision, same_fingerprint_count=0)
        self.assertFalse(ok)
        self.assertEqual(why, "decision_blocked")

    def test_approval_hint_in_annotation_is_blocked(self):
        job = failed_job(annotations=[{"message": "Waiting for approval from environment protection rule"}])
        decision = MODULE.classify_run(run_payload(), [job])
        self.assertEqual(decision.category, "approval_blocked")

    def test_cancelled_superseded_is_noop_not_retry(self):
        decision = MODULE.classify_run(run_payload("cancelled"), [failed_job()])
        self.assertEqual(decision.category, "cancelled_superseded")
        self.assertEqual(decision.action, "noop")
        self.assertFalse(decision.retryable)

    def test_startup_failure_is_config_blocked_not_code_failure(self):
        decision = MODULE.classify_run(run_payload("startup_failure"), [])
        self.assertEqual(decision.category, "config_blocked")
        self.assertTrue(decision.blocked)
        self.assertEqual(decision.action, "report_blocked")

    def test_permission_annotation_is_blocked(self):
        job = failed_job(annotations=[{"message": "Resource not accessible by integration"}])
        decision = MODULE.classify_run(run_payload(), [job])
        self.assertEqual(decision.category, "permission_blocked")
        self.assertTrue(decision.blocked)

    def test_bare_forbidden_job_name_is_not_permission_blocked(self):
        # Regression: "forbidden" alone (business-rule wording) must not turn a
        # deterministic code/test failure into a permission BLOCKED.
        job = failed_job(name="Kiểm tra quy tắc forbidden cho lái xe")
        decision = MODULE.classify_run(run_payload(), [job])
        self.assertEqual(decision.category, "code_failure")

    def test_missing_secret_annotation_is_config_blocked(self):
        job = failed_job(annotations=[{"message": "Thiếu secret CLOUDFLARE_API_TOKEN"}])
        decision = MODULE.classify_run(run_payload(), [job])
        self.assertEqual(decision.category, "config_blocked")
        self.assertTrue(decision.blocked)

    def test_timeout_is_bounded_failed_job_retry(self):
        job = failed_job(conclusion="timed_out")
        decision = MODULE.classify_run(run_payload("timed_out"), [job])
        self.assertEqual(decision.category, "timeout_transient")
        self.assertEqual(decision.action, "retry_failed_jobs")
        self.assertEqual(decision.retry_mode, "failed_jobs")
        self.assertTrue(decision.retryable)

    def test_infra_hint_only_in_annotation_is_retryable(self):
        # Annotation/log evidence is invisible in job names; classification
        # must read it instead of routing every failure to code repair.
        job = failed_job(annotations=[{"message": "The runner has received a shutdown signal"}])
        decision = MODULE.classify_run(run_payload(), [job])
        self.assertEqual(decision.category, "infrastructure_transient")
        self.assertTrue(decision.retryable)

    def test_in_progress_is_not_completed_not_blocked(self):
        decision = MODULE.classify_run(run_payload(None, status="in_progress"), [])
        self.assertEqual(decision.category, "not_completed")
        self.assertEqual(decision.action, "noop")
        self.assertFalse(decision.blocked)

    def test_skipped_is_noop(self):
        decision = MODULE.classify_run(run_payload("skipped"), [])
        self.assertEqual(decision.category, "skipped")
        self.assertEqual(decision.action, "noop")

    def test_code_failure_routes_through_detective_chain(self):
        decision = MODULE.classify_run(run_payload(), [failed_job()])
        self.assertEqual(decision.category, "code_failure")
        self.assertEqual(decision.action, "dispatch_self_heal")
        self.assertEqual(decision.next_stage, "detective")
        self.assertEqual(decision.repair_chain,
                         ("detective", "opencode_draft_pr", "ci_rerun"))
        self.assertFalse(decision.retryable)
        self.assertFalse(decision.blocked)

    def test_webhook_envelope_is_unwrapped(self):
        envelope = {"repository": {"full_name": "tgtpapp/tms"},
                    "workflow_run": run_payload("success")}
        decision = MODULE.classify_run(envelope, [])
        self.assertEqual(decision.category, "success")

    def test_successful_job_annotations_do_not_affect_failure_classification(self):
        successful = {"name": "Unrelated passed job", "status": "completed",
                      "conclusion": "success",
                      "annotations": [{"message": "Resource not accessible by integration"}]}
        decision = MODULE.classify_run(run_payload(), [successful, failed_job()])
        self.assertEqual(decision.category, "code_failure")

    def test_failure_without_code_evidence_is_blocked(self):
        job = failed_job(log_excerpt="")
        decision = MODULE.classify_run(run_payload(), [job])
        self.assertEqual(decision.category, "unknown")
        self.assertTrue(decision.blocked)
        self.assertEqual(decision.action, "report_blocked")


class AppScopeTests(unittest.TestCase):
    def test_super_admin_job_scope(self):
        job = failed_job(name="Đưa cổng Super Admin lên Cloudflare Pages (tmsadmin, nhánh main)")
        decision = MODULE.classify_run(run_payload(), [job])
        self.assertEqual(decision.app_scope, "super_admin")

    def test_tms_tenant_preview_scope(self):
        job = failed_job(name="Đưa giao diện lên Cloudflare Pages (Preview PR)")
        decision = MODULE.classify_run(run_payload(), [job])
        self.assertEqual(decision.app_scope, "tms_tenant")

    def test_generic_test_job_is_shared(self):
        decision = MODULE.classify_run(run_payload(), [failed_job()])
        self.assertEqual(decision.app_scope, "shared")

    def test_no_jobs_scope_unknown(self):
        decision = MODULE.classify_run(run_payload(), [])
        self.assertEqual(decision.app_scope, "unknown")


class RetryAndLoopGuardTests(unittest.TestCase):
    def setUp(self):
        job = failed_job(conclusion="timed_out")
        self.retry_decision = MODULE.classify_run(run_payload("timed_out"), [job])
        self.code_decision = MODULE.classify_run(run_payload(), [failed_job()])

    def test_retry_limit(self):
        ok, why = MODULE.should_retry(self.retry_decision, run_attempt=1)
        self.assertTrue(ok)
        self.assertEqual(why, "retry_allowed")
        ok, why = MODULE.should_retry(self.retry_decision, run_attempt=2)
        self.assertFalse(ok)
        self.assertEqual(why, "max_attempts_reached")
        ok, why = MODULE.should_retry(self.retry_decision, run_attempt=9)
        self.assertFalse(ok)

    def test_retry_rejects_code_failure_and_bad_attempt(self):
        ok, why = MODULE.should_retry(self.code_decision, run_attempt=1)
        self.assertFalse(ok)
        self.assertEqual(why, "decision_not_retryable")
        ok, why = MODULE.should_retry(self.retry_decision, run_attempt=0)
        self.assertFalse(ok)
        self.assertEqual(why, "invalid_run_attempt")

    def test_backoff_is_bounded(self):
        self.assertEqual(MODULE.backoff_seconds(0), 0)
        self.assertEqual(MODULE.backoff_seconds(1), 60)
        self.assertEqual(MODULE.backoff_seconds(2), 180)
        self.assertEqual(MODULE.backoff_seconds(99), 180)

    def test_duplicate_idempotency_key_blocks_retry_and_dispatch(self):
        key = MODULE.idempotency_key("tgtpapp/tms", 12345, 1, "retry_failed_jobs")
        ok, why = MODULE.should_retry(
            self.retry_decision, run_attempt=1,
            prior_actions={key}, idempotency=key,
        )
        self.assertFalse(ok)
        self.assertEqual(why, "duplicate_idempotency_key")

    def test_idempotency_key_stability(self):
        a = MODULE.idempotency_key("tgtpapp/tms", 12345, 1, "retry_failed_jobs")
        b = MODULE.idempotency_key("tgtpapp/tms", 12345, 1, "retry_failed_jobs")
        c = MODULE.idempotency_key("tgtpapp/tms", 12345, 2, "retry_failed_jobs")
        self.assertEqual(a, b)
        self.assertNotEqual(a, c)

    def test_self_heal_key_dedupes_same_sha_across_runs(self):
        a = MODULE.self_heal_idempotency_key("tgtpapp/tms", "abc123", "ci-deadbeef")
        b = MODULE.self_heal_idempotency_key("tgtpapp/tms", "abc123", "ci-deadbeef")
        c = MODULE.self_heal_idempotency_key("tgtpapp/tms", "def456", "ci-deadbeef")
        self.assertEqual(a, b)
        self.assertNotEqual(a, c)

    def test_fingerprint_loop_guard_at_eight(self):
        ok, _ = MODULE.should_dispatch_self_heal(self.code_decision, same_fingerprint_count=7)
        self.assertTrue(ok)
        ok, why = MODULE.should_dispatch_self_heal(self.code_decision, same_fingerprint_count=8)
        self.assertFalse(ok)
        self.assertEqual(why, "fingerprint_loop_guard")

    def test_stale_head_blocks_dispatch(self):
        ok, why = MODULE.should_dispatch_self_heal(
            self.code_decision, same_fingerprint_count=0, stale_head=True)
        self.assertFalse(ok)
        self.assertEqual(why, "stale_head")

    def test_fingerprint_counting_and_extraction(self):
        messages = [
            "fix: TMS self-heal CI [tms-self-heal:ci-deadbeef] attempt",
            "feat: unrelated commit",
            "fix: TMS self-heal CI [tms-self-heal:ci-deadbeef] attempt",
        ]
        self.assertEqual(MODULE.same_fingerprint_repair_count(messages, "ci-deadbeef"), 2)
        self.assertEqual(MODULE.extract_self_heal_fingerprint(messages[0]), "ci-deadbeef")
        self.assertIsNone(MODULE.extract_self_heal_fingerprint(messages[1]))


class EligibilityConcurrencyBotTests(unittest.TestCase):
    def test_only_ci_workflow_eligible(self):
        ok, why = MODULE.is_eligible_run(run_payload())
        self.assertTrue(ok)
        ok, why = MODULE.is_eligible_run({**run_payload(), "name": "Sao lưu đêm"})
        self.assertFalse(ok)
        self.assertEqual(why, "workflow_out_of_scope")

    def test_fork_head_not_eligible(self):
        run = run_payload(head_repository={"full_name": "someone/fork"})
        ok, why = MODULE.is_eligible_run(run)
        self.assertFalse(ok)
        self.assertEqual(why, "fork_head_not_eligible")

    def test_missing_workflow_name_fails_closed(self):
        run = {**run_payload()}
        run.pop("name")
        ok, why = MODULE.is_eligible_run(run)
        self.assertFalse(ok)
        self.assertEqual(why, "missing_workflow_name")

    def test_missing_repository_fails_closed(self):
        run = {**run_payload()}
        run.pop("repository")
        ok, why = MODULE.is_eligible_run(run)
        self.assertFalse(ok)
        self.assertEqual(why, "missing_repository")

    def test_missing_head_sha_fails_closed(self):
        run = {**run_payload()}
        run.pop("head_sha")
        ok, why = MODULE.is_eligible_run(run)
        self.assertFalse(ok)
        self.assertEqual(why, "missing_or_invalid_head_sha")

    def test_unexpected_event_fails_closed(self):
        ok, why = MODULE.is_eligible_run({**run_payload(), "event": "schedule"})
        self.assertFalse(ok)
        self.assertEqual(why, "event_out_of_scope")

    def test_concurrency_group_stable_per_pr(self):
        a = MODULE.concurrency_group(run_payload(id=1), pr_number=515)
        b = MODULE.concurrency_group(run_payload(id=2), pr_number=515)
        self.assertEqual(a, b)
        self.assertEqual(a, "tms-ci-recovery-pr-515")

    def test_concurrency_group_from_pull_requests_payload(self):
        run = run_payload(pull_requests=[{"number": 514}])
        self.assertEqual(MODULE.concurrency_group(run), "tms-ci-recovery-pr-514")

    def test_concurrency_group_main_and_branch(self):
        self.assertEqual(MODULE.concurrency_group(run_payload(head_branch="main")),
                         "tms-ci-recovery-main")
        group = MODULE.concurrency_group(run_payload(head_branch="feature/điều hành"))
        self.assertNotIn("/", group)
        self.assertNotIn(" ", group)

    def test_bot_heartbeat_comment_ignored(self):
        payload = {
            "event_name": "issue_comment",
            "comment": {
                "user": {"login": "github-actions[bot]"},
                "body": "<!-- tms-ci-recovery:ci-x --> Tự phục hồi CI: FAIL",
            },
        }
        self.assertTrue(MODULE.should_ignore_bot_event(payload))

    def test_human_comment_not_ignored(self):
        payload = {
            "event_name": "issue_comment",
            "comment": {"user": {"login": "tgtpapp"}, "body": "xem lại giúp"},
        }
        self.assertFalse(MODULE.should_ignore_bot_event(payload))

    def test_bot_push_not_ignored(self):
        # The push carrying a repair commit still needs its CI verdict.
        payload = {"event_name": "push", "sender": {"login": "github-actions[bot]"}}
        self.assertFalse(MODULE.should_ignore_bot_event(payload))


class HeartbeatReportTests(unittest.TestCase):
    def test_success_report_is_pass_with_run_link(self):
        run = run_payload("success")
        decision = MODULE.classify_run(run, [])
        report = MODULE.build_status_report(decision, run=run, repo="tgtpapp/tms")
        self.assertEqual(report["status"], "PASS")
        self.assertEqual(report["links"]["run"],
                         "https://github.com/tgtpapp/tms/actions/runs/12345")
        comment = MODULE.render_status_comment(report, decision)
        self.assertIn("**PASS**", comment)
        self.assertEqual(comment.count(MODULE.HEARTBEAT_MARKER_PREFIX), 1)

    def test_blocked_report_carries_owner_action_and_links(self):
        run = run_payload("action_required", status="waiting")
        decision = MODULE.classify_run(run, [])
        report = MODULE.build_status_report(
            decision, run=run, repo="tgtpapp/tms", pr_number=515,
            fingerprint="ci-deadbeef",
        )
        self.assertEqual(report["status"], "BLOCKED")
        self.assertEqual(report["links"]["pr"], "https://github.com/tgtpapp/tms/pull/515")
        comment = MODULE.render_status_comment(report, decision)
        self.assertIn("BLOCKED", comment)
        self.assertIn("Approve", comment)
        self.assertIn("ci-deadbeef", comment)

    def test_code_failure_report_is_fail_with_detective_stage(self):
        run = run_payload()
        decision = MODULE.classify_run(run, [failed_job()])
        report = MODULE.build_status_report(decision, run=run, repo="tgtpapp/tms", issue_number=515)
        self.assertEqual(report["status"], "FAIL")
        self.assertEqual(report["next_stage"], "detective")
        self.assertEqual(report["links"]["issue"], "https://github.com/tgtpapp/tms/issues/515")


class CliTests(unittest.TestCase):
    def test_legacy_cli_matches_deployed_workflow_contract(self):
        with tempfile.TemporaryDirectory() as directory:
            jobs_file = Path(directory) / "jobs.json"
            log_file = Path(directory) / "failed.log"
            jobs_file.write_text(json.dumps({"jobs": [failed_job()]}), encoding="utf-8")
            log_file.write_text("AssertionError: expected result to match", encoding="utf-8")
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                code = MODULE.main([
                    "--jobs", str(jobs_file), "--conclusion", "failure",
                    "--run-attempt", "1", "--log", str(log_file),
                ])
            self.assertEqual(code, 0)
            payload = json.loads(out.getvalue())
            self.assertEqual(payload["action"], "open_repair_draft_pr")
            self.assertEqual(payload["category"], "code_failure")

    def test_legacy_cli_retries_only_transient_failures(self):
        with tempfile.TemporaryDirectory() as directory:
            jobs_file = Path(directory) / "jobs.json"
            log_file = Path(directory) / "failed.log"
            jobs_file.write_text(json.dumps({"jobs": [failed_job(conclusion="timed_out")]}), encoding="utf-8")
            log_file.write_text("runner lost communication with the server", encoding="utf-8")
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                code = MODULE.main([
                    "--jobs", str(jobs_file), "--conclusion", "timed_out",
                    "--run-attempt", "1", "--log", str(log_file),
                ])
            self.assertEqual(code, 0)
            self.assertEqual(json.loads(out.getvalue())["action"], "retry_failed_jobs")

    def run_cli(self, run, jobs, extra=()):
        with tempfile.TemporaryDirectory() as directory:
            run_file = Path(directory) / "run.json"
            jobs_file = Path(directory) / "jobs.json"
            run_file.write_text(json.dumps(run), encoding="utf-8")
            jobs_file.write_text(json.dumps(jobs), encoding="utf-8")
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                code = MODULE.main([
                    "classify",
                    "--run-json", f"@{run_file}",
                    "--jobs-json", f"@{jobs_file}",
                    "--repo", "tgtpapp/tms",
                    *extra,
                ])
            self.assertEqual(code, 0)
            return json.loads(out.getvalue())

    def test_cli_code_failure_payload(self):
        payload = self.run_cli(run_payload(), [failed_job()],
                               extra=["--pr-number", "515", "--fingerprint", "ci-deadbeef",
                                      "--head-sha", "abc123"])
        self.assertEqual(payload["decision"]["category"], "code_failure")
        self.assertEqual(payload["decision"]["next_stage"], "detective")
        self.assertTrue(payload["self_heal"]["allowed"])
        self.assertEqual(payload["status_report"]["status"], "FAIL")
        self.assertEqual(payload["concurrency_group"], "tms-ci-recovery-pr-515")
        self.assertTrue(payload["self_heal_idempotency_key"])

    def test_cli_prior_action_blocks_duplicate_retry(self):
        run = run_payload("timed_out")
        jobs = [failed_job(conclusion="timed_out")]
        first = self.run_cli(run, jobs)
        self.assertTrue(first["retry"]["allowed"])
        second = self.run_cli(run, jobs, extra=["--prior-action", first["idempotency_key"]])
        self.assertFalse(second["retry"]["allowed"])
        self.assertEqual(second["retry"]["reason"], "duplicate_idempotency_key")


if __name__ == "__main__":
    unittest.main()
