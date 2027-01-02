import re
import subprocess
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import tms_pr_backlog_audit as audit

REPO = "tgtpapp/tms"
def pr(number=1, branch="feature/a", sha="a"*40, draft=False, base="main", head_repo=REPO, mergeable=None, mergeable_state="unknown"):
    return {"number":number,"title":"PR","state":"open","draft":draft,"mergeable":mergeable,"mergeable_state":mergeable_state,"base":{"ref":base,"repo":{"full_name":REPO}},"head":{"ref":branch,"sha":sha,"repo":{"full_name":head_repo}}}
def ci(branch="feature/a", sha="a"*40, conclusion="success", status="completed", created="2027-01-01T00:00:00Z"):
    return {"path":".github/workflows/ci.yml","head_branch":branch,"head_sha":sha,"event":"pull_request","conclusion":conclusion,"status":status,"created_at":created}
def worker(branch="feature/a", sha="a"*40, conclusion="failure", status="completed", created="2027-01-01T00:01:00Z"):
    return {"path":".github/workflows/tms-ai-auto-repair.yml","display_title":f"TMS AI Auto Repair CI · {branch} · {sha}","conclusion":conclusion,"status":status,"created_at":created}

class AuditTests(unittest.TestCase):
    def test_existing_pr_worker_accepts_exact_failed_pr_ci(self):
        root = Path(__file__).resolve().parents[2]
        workflow = (root / ".github/workflows/tms-ai-auto-repair.yml").read_text()
        self.assertIn('github.event.workflow_run.event == \'pull_request\'', workflow)
        self.assertIn('github.event.workflow_run.event == \'workflow_dispatch\'', workflow)
        self.assertIn('"matching_sha": run.get("head_sha") == sha', workflow)
        self.assertIn('"matching_branch": run.get("head_branch") == branch', workflow)
        self.assertIn('base=main', workflow)
        self.assertIn('push origin "HEAD:refs/heads/$HEAD_BRANCH"', workflow)
        self.assertIn('workflow_dispatch:', workflow)
        self.assertIn('proactive-open-pr-review:', workflow)
        self.assertIn('git diff --no-ext-diff --unified=3', workflow)
        self.assertIn('pr-review-context.md', workflow)
        self.assertIn('Ask OpenCode to inspect and fix the complete PR, even when CI is green', workflow)
        self.assertIn('Commit and push proactive fix to the same PR branch', workflow)
        self.assertIn('origin/pr-base', workflow)
        self.assertIn('pr-ci-runs.json', workflow)
        self.assertIn('pr-check-runs.json', workflow)
        self.assertIn('pr-commit-status.json', workflow)
        self.assertIn('supabase/functions/platform-self-heal/**', workflow)
        self.assertIn('gh run view "$ci_run_id" --repo "$GITHUB_REPOSITORY" --log-failed', workflow)
        self.assertIn('group: tms-ai-auto-repair-global', workflow)
        self.assertNotIn('group: tms-ai-auto-repair-${{', workflow)
        self.assertIn('self-healing-active', workflow)
        self.assertIn('chưa giữ khóa Self-Healing toàn cục', workflow)
        self.assertIn('does not hold the global Self-Healing queue lock', workflow)

    def test_branch_worker_shares_global_lock_and_dispatches_one_at_a_time(self):
        root = Path(__file__).resolve().parents[2]
        branch_worker = (root / ".github/workflows/tms-self-heal-worker.yml").read_text()
        pr_worker = (root / ".github/workflows/tms-ai-auto-repair.yml").read_text()
        dispatcher = (root / "supabase/functions/platform-self-heal/index.ts").read_text()
        queue = (root / ".github/workflows/tms-pr-backlog-audit.yml").read_text()
        self.assertIn("group: tms-ai-auto-repair-global", branch_worker)
        self.assertIn("group: tms-ai-auto-repair-global", pr_worker)
        self.assertNotIn("queue:", branch_worker, "GitHub Actions concurrency does not support queue configuration")
        self.assertNotIn("queue:", pr_worker, "GitHub Actions concurrency does not support queue configuration")
        self.assertNotIn("group: tms-self-heal-${{ inputs.source_branch }}", branch_worker)
        self.assertIn('readActiveWorkflowRuns("tms-ai-auto-repair.yml")', dispatcher)
        self.assertIn("activeWorkerRuns.length > 0 || activePrRepairRuns.length > 0", dispatcher)
        self.assertIn(".slice(0, Math.min(1, availableSlots))", dispatcher)
        self.assertIn('branch_worker_count', queue)
        self.assertIn('.github/workflows/tms-self-heal-worker.yml', queue)
        self.assertIn('không dispatch worker PR để tránh thay thế lượt pending', queue)

    def test_pr_worker_scopes_opencode_token_to_single_step(self):
        root = Path(__file__).resolve().parents[2]
        workflow = (root / ".github/workflows/tms-ai-auto-repair.yml").read_text()
        install = workflow.index("Install OpenCode free CLI")
        permissions = workflow.index("Configure OpenCode permissions")
        exchange = workflow.index("Exchange GitHub OIDC token with OpenCode")
        token_file = workflow.index('printf \'%s\' "$token" > "$RUNNER_TEMP/opencode-token"', exchange)
        model = workflow.index("Ask OpenCode to repair from actual CI evidence")
        scoped_use = workflow.index('TMS_OPENCODE_TOKEN="$(cat "$token_file")" python', model)
        trap_setup = workflow.index("trap 'rm -f \"$token_file\"' EXIT", model)
        validate = workflow.index("Validate patch and run focused checks without GitHub write credentials")
        token_cleanup = workflow.index('rm -f "$RUNNER_TEMP/opencode-token" opencode.json', validate)
        npm = workflow.index("npm ci --no-audit --no-fund", validate)
        self.assertLess(install, permissions)
        self.assertLess(permissions, exchange)
        self.assertLess(exchange, token_file)
        self.assertLess(token_file, model)
        self.assertLess(model, scoped_use)
        self.assertLess(trap_setup, scoped_use)
        self.assertLess(scoped_use, validate)
        self.assertLess(validate, token_cleanup)
        self.assertLess(token_cleanup, npm)
        self.assertNotIn('TMS_OPENCODE_TOKEN=$token" >> "$GITHUB_ENV"', workflow)
    def test_repair_worker_revalidates_full_pr_diff_and_security_baseline(self):
        root = Path(__file__).resolve().parents[2]
        worker = (root / ".github/workflows/tms-ai-auto-repair.yml").read_text()
        ci = (root / ".github/workflows/ci.yml").read_text()
        self.assertIn('git fetch --no-tags origin main:refs/remotes/origin/main', worker)
        self.assertIn('git merge-base origin/main "$HEAD_SHA"', worker)
        self.assertIn('gh workflow run ci.yml --repo "$GITHUB_REPOSITORY" --ref "$HEAD_BRANCH" -f base_sha="$base_sha"', worker)
        self.assertIn("github.event_name == 'workflow_dispatch' && inputs.base_sha", ci)

    def test_backlog_audit_serializes_one_pr_until_exact_sha_is_merge_ready(self):
        root = Path(__file__).resolve().parents[2]
        workflow = (root / ".github/workflows/tms-pr-backlog-audit.yml").read_text()
        self.assertIn('issues: write', workflow)
        self.assertIn('self-healing-active', workflow)
        self.assertIn('active_count > 1', workflow)
        self.assertIn('READY_TO_MERGE', workflow)
        self.assertIn('sort_by(.created_at, .number)[]', workflow)
        self.assertIn('gh workflow run ci.yml --repo "$GITHUB_REPOSITORY" --ref "$branch"', workflow)
        self.assertIn('gh workflow run tms-ai-auto-repair.yml --repo "$GITHUB_REPOSITORY" --ref main', workflow)
        self.assertIn('worker_state', workflow)
        self.assertIn('worker đã hoàn tất trên SHA này', workflow)
        self.assertIn('không xử lý PR khác', workflow)
        self.assertNotIn('dispatch_count >= 100', workflow)
        self.assertNotIn('maximum 100 dispatches per audit run', workflow)
        self.assertNotIn('Proactively inspect every eligible open PR', workflow)
        self.assertIn('actions/runs?per_page=100', workflow)
        self.assertIn('Fetch authoritative review/check evidence in one GraphQL request', workflow)
        self.assertIn('cron: "17 * * * *"', workflow)
        self.assertIn('pull_request:', workflow)
        self.assertIn('types: [opened, reopened, synchronize, ready_for_review]', workflow)

    def test_protected_workflow_pr_keeps_its_queue_turn_for_manual_review(self):
        root = Path(__file__).resolve().parents[2]
        workflow = (root / ".github/workflows/tms-pr-backlog-audit.yml").read_text()
        selection_start = workflow.index("# Select the oldest eligible main-target PR.")
        selection_end = workflow.index('if [[ -z "$selected" ]]', selection_start)
        selection = workflow[selection_start:selection_end]
        self.assertNotIn("grep -qE '^\\.github/workflows/'", selection)
        self.assertIn('sort_by(.created_at, .number)[]', selection)
        label_write = workflow.index('gh api --method POST "repos/$GITHUB_REPOSITORY/issues/$active_number/labels"')
        selected_manual_gate = workflow.index('pulls/$active_number/files?per_page=100', label_write)
        selected_case = workflow.index('case "$active_status" in', selected_manual_gate)
        self.assertLess(label_write, selected_manual_gate)
        self.assertLess(selected_manual_gate, selected_case)
        active_branch = workflow.index('active_row="$(jq -c --argjson n "$active_number"')
        active_manual_gate = workflow.index('pulls/$active_number/files?per_page=100', active_branch)
        active_case = workflow.index('case "$active_status" in', active_manual_gate)
        self.assertLess(active_manual_gate, active_case)
        self.assertIn("MANUAL_REVIEW", workflow[active_manual_gate:active_case])
        self.assertIn("giữ khóa hàng đợi", workflow[active_manual_gate:active_case])

    def test_proactive_worker_shell_blocks_have_valid_bash_syntax(self):
        root = Path(__file__).resolve().parents[2]
        workflow = (root / ".github/workflows/tms-ai-auto-repair.yml").read_text()
        start = workflow.index("  proactive-open-pr-review:")
        end = workflow.index("  repair-failed-pr:", start)
        block = workflow[start:end]
        lines = block.splitlines()
        run_blocks = []
        for i, line in enumerate(lines):
            match = re.match(r"^(\s*)run:\s*\|\s*$", line)
            if not match:
                continue
            indent = len(match.group(1))
            body = []
            for candidate in lines[i + 1:]:
                if candidate.strip() and len(candidate) - len(candidate.lstrip()) <= indent:
                    break
                body.append(candidate)
            nonblank = [x for x in body if x.strip()]
            if not nonblank:
                continue
            base = min(len(x) - len(x.lstrip()) for x in nonblank)
            script = "\n".join(x[base:] if len(x) >= base else "" for x in body)
            script = re.sub(r"\$\{\{[^}]*\}\}", "PLACEHOLDER", script)
            run_blocks.append(script)
        self.assertGreater(len(run_blocks), 8)
        for index, script in enumerate(run_blocks, start=1):
            result = subprocess.run(["bash", "-n"], input=script, text=True, capture_output=True)
            self.assertEqual(result.returncode, 0, f"proactive run block {index} has invalid bash: {result.stderr}")

    def test_green_exact_sha_is_not_dispatched(self):
        r=audit.audit([pr()], [ci()], REPO)
        self.assertEqual(r["prs"][0]["status"], "CI_PASS_MERGEABILITY_PENDING")
        self.assertEqual(r["dispatch"], [])
    def test_clean_github_mergeability_is_ready(self):
        evidence={"1":{"reviewDecision":"APPROVED","mergeStateStatus":"CLEAN","statusCheckRollup":{"state":"SUCCESS"}}}
        r=audit.audit([pr(mergeable=True, mergeable_state="clean")], [ci()], REPO, evidence)
        self.assertEqual(r["prs"][0]["status"], "READY_TO_MERGE")

    def test_green_ci_without_approval_is_not_merge_ready(self):
        evidence={"1":{"reviewDecision":"REVIEW_REQUIRED","mergeStateStatus":"CLEAN","statusCheckRollup":{"state":"SUCCESS"}}}
        r=audit.audit([pr(mergeable=True, mergeable_state="clean")], [ci()], REPO, evidence)
        self.assertEqual(r["prs"][0]["status"], "BLOCKED_REVIEW_REQUIRED")

    def test_green_ci_without_successful_status_rollup_is_not_merge_ready(self):
        evidence={"1":{"reviewDecision":"APPROVED","mergeStateStatus":"CLEAN","statusCheckRollup":{"state":"PENDING"}}}
        r=audit.audit([pr(mergeable=True, mergeable_state="clean")], [ci()], REPO, evidence)
        self.assertEqual(r["prs"][0]["status"], "BLOCKED_REQUIRED_CHECKS_UNVERIFIED")
    def test_graphql_merge_state_must_be_clean(self):
        evidence={"1":{"reviewDecision":"APPROVED","mergeStateStatus":"BEHIND","statusCheckRollup":{"state":"SUCCESS"}}}
        r=audit.audit([pr(mergeable=True, mergeable_state="clean")], [ci()], REPO, evidence)
        self.assertEqual(r["prs"][0]["status"], "BLOCKED_MERGE_STATE_UNVERIFIED")

    def test_branch_protection_block_is_not_called_ready(self):
        r=audit.audit([pr(mergeable=False, mergeable_state="blocked")], [ci()], REPO)
        self.assertEqual(r["prs"][0]["status"], "BLOCKED_REQUIRED_CHECKS_OR_REVIEW")
    def test_missing_ci_is_dispatched(self):
        r=audit.audit([pr()], [], REPO)
        self.assertEqual(r["prs"][0]["status"], "CI_MISSING")
        self.assertEqual(r["dispatch"][0]["sha"], "a"*40)
    def test_action_required_is_reported_as_approval_block_not_code_failure(self):
        r=audit.audit([pr()], [ci(conclusion="action_required")], REPO)
        self.assertEqual(r["prs"][0]["status"], "CI_AWAITING_APPROVAL")
        self.assertEqual(r["dispatch"], [])

    def test_cancelled_current_sha_ci_is_revalidated(self):
        r=audit.audit([pr()], [ci(conclusion="cancelled")], REPO)
        self.assertEqual(r["prs"][0]["status"], "CI_CANCELLED_RETRY")
        self.assertEqual(r["dispatch"][0]["sha"], "a"*40)

    def test_failed_ci_without_worker_reenters_existing_repair_flow(self):
        r=audit.audit([pr()], [ci(conclusion="failure")], REPO)
        self.assertEqual(r["prs"][0]["status"], "CI_FAILED_RETRY")
        self.assertEqual(len(r["dispatch"]), 1)
    def test_active_worker_prevents_duplicate_dispatch(self):
        r=audit.audit([pr()], [ci(conclusion="failure"), worker(status="in_progress")], REPO)
        self.assertEqual(r["prs"][0]["status"], "REPAIR_IN_PROGRESS")
        self.assertEqual(r["dispatch"], [])
    def test_failed_worker_is_blocked_not_looped(self):
        r=audit.audit([pr()], [ci(conclusion="failure"), worker()], REPO)
        self.assertEqual(r["prs"][0]["status"], "REPAIR_BLOCKED")
        self.assertEqual(r["dispatch"], [])
    def test_legacy_completed_worker_after_exact_sha_ci_is_counted(self):
        legacy = worker(conclusion="failure")
        legacy["display_title"] = "TMS AI Auto Repair CI · feature/a"
        r=audit.audit([pr()], [ci(conclusion="failure"), legacy], REPO)
        self.assertEqual(r["prs"][0]["status"], "REPAIR_BLOCKED")
        self.assertEqual(r["dispatch"], [])

    def test_legacy_completed_worker_before_exact_sha_ci_is_ignored(self):
        legacy = worker(conclusion="failure", created="2026-12-31T23:59:00Z")
        legacy["display_title"] = "TMS AI Auto Repair CI · feature/a"
        r=audit.audit([pr()], [ci(conclusion="failure"), legacy], REPO)
        self.assertEqual(r["prs"][0]["status"], "CI_FAILED_RETRY")
        self.assertEqual(len(r["dispatch"]), 1)

    def test_legacy_active_worker_without_sha_prevents_duplicate_dispatch(self):
        legacy = worker(status="in_progress")
        legacy["display_title"] = "TMS AI Auto Repair CI · feature/a"
        r=audit.audit([pr()], [ci(conclusion="failure"), legacy], REPO)
        self.assertEqual(r["prs"][0]["status"], "REPAIR_IN_PROGRESS")
        self.assertEqual(r["dispatch"], [])

    def test_worker_for_old_head_sha_does_not_block_current_pr_repair(self):
        old_worker = worker(sha="b"*40, status="in_progress")
        r=audit.audit([pr()], [ci(conclusion="failure"), old_worker], REPO)
        self.assertEqual(r["prs"][0]["status"], "CI_FAILED_RETRY")
        self.assertEqual(len(r["dispatch"]), 1)

    def test_unrelated_workflow_does_not_count_as_repair_worker(self):
        unrelated = worker()
        unrelated["path"] = ".github/workflows/ci.yml"
        r=audit.audit([pr()], [ci(conclusion="failure"), unrelated], REPO)
        self.assertEqual(r["prs"][0]["status"], "CI_FAILED_RETRY")
        self.assertEqual(len(r["dispatch"]), 1)
    def test_successful_repair_requests_validation(self):
        r=audit.audit([pr()], [ci(conclusion="failure"), worker(conclusion="success")], REPO)
        self.assertEqual(r["prs"][0]["status"], "REPAIR_NEEDS_REVALIDATION")
        self.assertEqual(len(r["dispatch"]), 1)
    def test_fork_and_non_main_are_not_repaired_but_ci_evidence_is_reported(self):
        failed_ci = ci(conclusion="failure")
        r=audit.audit([pr(head_repo="someone/fork"), pr(number=2, base="release")], [failed_ci], REPO)
        self.assertEqual(r["dispatch"], [])
        self.assertEqual(len(r["prs"]), 2)
        self.assertEqual(r["prs"][0]["status"], "BLOCKED_FORK_OR_EXTERNAL")
        self.assertEqual(r["prs"][1]["status"], "STACKED_BASE")
        self.assertEqual(r["prs"][1]["ci_conclusion"], "failure")
        self.assertIn("CI FAIL", r["prs"][1]["detail"])
    def test_draft_is_reported_even_when_ci_green(self):
        r=audit.audit([pr(draft=True)], [ci()], REPO)
        self.assertEqual(r["prs"][0]["status"], "DRAFT_CI_PASS")
        self.assertTrue(r["prs"][0]["draft"])

    def test_worker_quiescence_inventory_is_workflow_scoped_and_paginated(self):
        root = Path(__file__).resolve().parents[2]
        workflow = (root / ".github/workflows/tms-pr-backlog-audit.yml").read_text()
        self.assertIn('actions/workflows/$workflow_id/runs?per_page=100&status=$run_status', workflow)
        self.assertIn('"$RUNNER_TEMP/active-worker-runs.json"', workflow)
        self.assertIn('"$RUNNER_TEMP/worker-run-evidence.json")', workflow)
        self.assertIn('status=completed&created=%3E%3D$completed_runs_since', workflow)
        self.assertIn("date -u -d '24 hours ago'", workflow)
        self.assertIn('completed-pr-repair-runs.json', workflow)
        self.assertIn('unique_by(.id)', workflow)
        self.assertEqual(workflow.count('sort_by(.created_at) | last | .status // "none"\' "$RUNNER_TEMP/worker-run-evidence.json")'), 2)
        self.assertIn('for run_status in queued in_progress waiting pending requested', workflow)
        self.assertEqual(workflow.count('"$worker_state" == "requested"'), 2)
        self.assertIn('.github/workflows/tms-self-heal-worker.yml', workflow)
        self.assertIn('.github/workflows/tms-ai-auto-repair.yml', workflow)
        self.assertIn('workflow ID', workflow)

    def test_ready_pr_does_not_release_lock_without_worker_slot_quiescence_evidence(self):
        root = Path(__file__).resolve().parents[2]
        workflow = (root / ".github/workflows/tms-pr-backlog-audit.yml").read_text()
        ready_start = workflow.index('if [[ "$active_status" == "READY_TO_MERGE" ]]')
        ready_end = workflow.index("\n            else", ready_start)
        ready_branch = workflow[ready_start:ready_end]
        self.assertIn("không đủ bằng chứng worker/slot đã rảnh", ready_branch)
        self.assertIn("giữ self-healing-active", ready_branch)
        self.assertNotIn("gh api --method DELETE", ready_branch)
        self.assertIn("repository-wide run inventory is capped at 100", ready_branch)

    def test_queue_label_lookup_fails_closed_and_closed_locked_prs_are_detected(self):
        root = Path(__file__).resolve().parents[2]
        workflow = (root / ".github/workflows/tms-pr-backlog-audit.yml").read_text()
        self.assertIn("Only create the repository label when GitHub explicitly confirms 404.", workflow)
        self.assertIn("if grep -qE 'HTTP 404|HTTP/[0-9.]+ 404'", workflow)
        self.assertIn("closed-prs.json", workflow)
        self.assertIn("closed_locked", workflow)
        self.assertIn("release it based on PR/Issue state alone because worker/slot evidence", workflow)
        self.assertIn("fail-closed, không dispatch", workflow)

if __name__ == "__main__":
    unittest.main()
