"""Pure decision logic for TMS CI auto-recovery.

This module classifies GitHub Actions workflow runs and decides the safest
recovery action. It is intentionally side-effect free so workflows can call it
and tests can verify behavior without network access.

Safety rules:
- Never bypass approval/protection. action_required/waiting approvals are BLOCKED.
- Never treat permission/auth/config gaps as retryable code fixes.
- Retry only transient infrastructure/timeout failures, with explicit limits.
- Do not create repair loops: same fingerprint is bounded.
- Do not act on superseded/cancelled concurrency runs.

Workflow wiring (event, permissions, concurrency, heartbeat comments) is
documented in docs/CI-AUTO-RECOVERY.md; this file only decides.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

MAX_RETRY_ATTEMPTS = 2
MAX_SAME_FINGERPRINT_REPAIRS = 8
DEFAULT_BACKOFF_SECONDS = (60, 180)
HEARTBEAT_MARKER_PREFIX = "<!-- tms-ci-recovery:"

# Conclusions/status values observed from GitHub Actions.
ACTION_REQUIRED_CONCLUSIONS = {"action_required"}
BLOCKED_CONCLUSIONS = {"action_required", "startup_failure"}
CANCELLED_CONCLUSIONS = {"cancelled"}
FAILURE_CONCLUSIONS = {"failure", "timed_out", "startup_failure"}
TRANSIENT_JOB_CONCLUSIONS = {"timed_out"}
NOT_COMPLETED_STATUSES = {"queued", "in_progress", "pending", "requested"}
NOOP_CONCLUSIONS = {"success", "skipped", "neutral", "stale"}

# Job/annotation/message hints. Keep these narrow to avoid misclassifying real
# code failures as infrastructure/permission/config blocks.
INFRA_HINTS = (
    "runner lost communication",
    "lost communication with the server",
    "the runner has received a shutdown signal",
    "runner shutdown",
    "self-hosted runner",
    "no space left on device",
    "disk is full",
    "docker: error response from daemon",
    "connection reset by peer",
    "connection timed out",
    "connection refused",
    "network is unreachable",
    "temporary failure in name resolution",
    "could not resolve host",
    "tls handshake timeout",
    "i/o timeout",
    "502 bad gateway",
    "503 service unavailable",
    "504 gateway timeout",
    "service unavailable",
    "internal server error from github",
    "rate limit exceeded for github api",
    "api rate limit exceeded",
    "econnreset",
    "etimedout",
    "enetunreach",
)

APPROVAL_HINTS = (
    "waiting for approval",
    "requires approval",
    "approval required",
    "environment protection rule",
    "review required",
    "action_required",
)

# Only explicit HTTP/auth phrases: bare words such as "forbidden" or "oidc"
# also occur in ordinary business-rule test names and must not block a run.
PERMISSION_HINTS = (
    "resource not accessible by integration",
    "insufficient permissions",
    "permission denied",
    "not authorized",
    "bad credentials",
    "http 401",
    "401 unauthorized",
    "http 403",
    "403 forbidden",
    "token exchange failed",
    "unable to get actions_id_token",
    "could not exchange",
)

CONFIG_HINTS = (
    "invalid workflow file",
    "invalid workflow",
    "workflow file issue",
    "required secret",
    "missing secret",
    "secret is not set",
    "thiếu secret",
    "chưa có secret",
    "configuration error",
    "invalid configuration",
)

CANCELLED_SUPERSEDED_HINTS = (
    "canceling since a higher priority waiting request",
    "cancelled by a higher priority",
    "superseded",
)

CODE_FAILURE_HINTS = (
    "test failed",
    "tests failed",
    "assert",
    "typeerror",
    "referenceerror",
    "syntaxerror",
    "build failed",
    "compilation failed",
    "tsc",
    "eslint",
    "pg_prove",
    "playwright",
    "deno check",
    "migration failed",
    "exit code 1",
)

SUPER_ADMIN_HINTS = (
    "super admin",
    "superadmin",
    "admin-deploy",
    "admin-preview",
    "tmsadmin",
)

TMS_TENANT_HINTS = (
    "thinhphat",
    "đưa giao diện lên cloudflare pages",
)

AUTOMATION_ACTORS = {
    "github-actions",
    "github-actions[bot]",
    "tms-ai-self-healing",
    "tms-ai-self-healing[bot]",
    "dependabot[bot]",
    "bot",
}

SELF_HEAL_MARKER_RE = re.compile(r"\[tms-self-heal:([a-z0-9-]+)\]")


@dataclass(frozen=True)
class Decision:
    category: str
    action: str
    reason: str
    retryable: bool
    blocked: bool
    max_attempts: int = MAX_RETRY_ATTEMPTS
    retry_mode: str = "none"  # none | failed_jobs | full_run
    # First step the recovery workflow must run. For code failures this is the
    # read-only Error Detective; OpenCode only edits afterwards, on its own
    # branch, producing a Draft PR whose CI then reruns.
    next_stage: str = "none"
    repair_chain: tuple[str, ...] = ()
    # Single manual step for the repo owner when blocked; empty otherwise.
    owner_action: str = ""
    # super_admin | tms_tenant | shared | unknown (CLAUDE.md 7A: never merge
    # the two apps' results into one verdict).
    app_scope: str = "unknown"

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def _norm(value: Any) -> str:
    return str(value or "").strip().lower()


def _unwrap_run(run: dict[str, Any]) -> dict[str, Any]:
    nested = run.get("workflow_run")
    if isinstance(nested, dict):
        normalized = dict(nested)
        if not normalized.get("repository") and run.get("repository"):
            normalized["repository"] = run["repository"]
        return normalized
    return run


def _unwrap_jobs(jobs: Any) -> list[dict[str, Any]]:
    if isinstance(jobs, dict):
        inner = jobs.get("jobs")
        return inner if isinstance(inner, list) else []
    if isinstance(jobs, list):
        return [job for job in jobs if isinstance(job, dict)]
    return []


def _repo_full_name(run: dict[str, Any]) -> str:
    repo = run.get("repository")
    if isinstance(repo, dict):
        return str(repo.get("full_name") or "")
    return str(repo or "")


def _annotation_text(item: Any) -> str:
    if isinstance(item, str):
        return item
    if isinstance(item, dict):
        parts = [item.get(key) for key in ("title", "message", "text")]
        return " ".join(str(part) for part in parts if part)
    return ""


def _text_blob(run: dict[str, Any], jobs: list[dict[str, Any]] | None = None) -> str:
    parts: list[str] = []
    for key in ("name", "workflow_name", "workflowName", "display_title", "conclusion",
                "status", "event", "head_branch", "head_ref"):
        value = run.get(key)
        if value:
            parts.append(str(value))
    # Evidence-bearing fields a caller can supply from check-run annotations
    # or a sanitized log excerpt; job/step names alone rarely carry them.
    for key in ("message", "title", "log_excerpt", "log"):
        value = run.get(key)
        if value:
            parts.append(str(value))
    for annotation in run.get("annotations") or []:
        parts.append(_annotation_text(annotation))
    for job in jobs or []:
        for key in ("name", "conclusion", "status", "message", "log_excerpt", "log"):
            value = job.get(key)
            if value:
                parts.append(str(value))
        for annotation in job.get("annotations") or []:
            parts.append(_annotation_text(annotation))
        for step in job.get("steps") or []:
            if isinstance(step, dict):
                for key in ("name", "conclusion", "message", "log_excerpt"):
                    value = step.get(key)
                    if value:
                        parts.append(str(value))
    return "\n".join(parts).lower()


def _contains_any(text: str, needles: tuple[str, ...]) -> bool:
    return any(needle in text for needle in needles)


def _jobs_failed(jobs: list[dict[str, Any]] | None) -> list[dict[str, Any]]:
    out = []
    for job in jobs or []:
        if _norm(job.get("conclusion")) in FAILURE_CONCLUSIONS:
            out.append(job)
    return out


def app_scope_for_jobs(jobs: list[dict[str, Any]] | None, failed_only: bool = True) -> str:
    """Scope of the failing jobs: super_admin / tms_tenant / shared / unknown."""
    pool = _jobs_failed(jobs) if failed_only else list(jobs or [])
    if not pool:
        pool = list(jobs or [])
    if not pool:
        return "unknown"
    scopes: set[str] = set()
    for job in pool:
        name = _norm(job.get("name"))
        if _contains_any(name, SUPER_ADMIN_HINTS):
            scopes.add("super_admin")
        elif _contains_any(name, TMS_TENANT_HINTS):
            scopes.add("tms_tenant")
        else:
            # Generic jobs (e.g. the combined CI test job) build both apps.
            scopes.add("shared")
    if len(scopes) > 1:
        return "shared"
    return scopes.pop()


def classify_run(run: dict[str, Any], jobs: list[dict[str, Any]] | None = None) -> Decision:
    """Classify a workflow run into a safe recovery category."""
    run = _unwrap_run(run or {})
    jobs = _unwrap_jobs(jobs)
    status = _norm(run.get("status"))
    conclusion = _norm(run.get("conclusion"))
    failed_jobs = _jobs_failed(jobs)
    # Ignore annotations/log excerpts from successful jobs: they cannot explain
    # why this workflow run failed and must not steer the recovery decision.
    text = _text_blob(run, failed_jobs)
    scope = app_scope_for_jobs(jobs)

    def decision(category, action, reason, *, retryable=False, blocked=False,
                 next_stage, owner_action="", retry_mode="none", chain=()):
        return Decision(
            category=category,
            action=action,
            reason=reason,
            retryable=retryable,
            blocked=blocked,
            max_attempts=MAX_RETRY_ATTEMPTS if retryable else 0,
            retry_mode=retry_mode,
            next_stage=next_stage,
            repair_chain=chain,
            owner_action=owner_action,
            app_scope=scope,
        )

    if status in NOT_COMPLETED_STATUSES and not conclusion:
        return decision(
            "not_completed", "noop",
            "Run chưa hoàn tất; chờ kết quả cuối, không phân loại/phục hồi sớm.",
            next_stage="noop",
        )

    if status in {"waiting", "action_required"} or conclusion in ACTION_REQUIRED_CONCLUSIONS \
            or _contains_any(text, APPROVAL_HINTS):
        return decision(
            "approval_blocked", "report_blocked",
            "Workflow đang chờ phê duyệt/bảo vệ môi trường; cần thao tác thủ công của chủ repo.",
            blocked=True,
            next_stage="report_blocked",
            owner_action="Duyệt run trong tab Actions (Approve); không bypass protection.",
        )

    if conclusion == "cancelled" or _contains_any(text, CANCELLED_SUPERSEDED_HINTS):
        # A cancelled run is usually superseded by a newer run. Retrying it would
        # race the newer run and can create duplicate work.
        return decision(
            "cancelled_superseded", "noop",
            "Run bị hủy/được thay thế bởi lượt mới; không retry để tránh trùng lặp.",
            next_stage="noop",
        )

    if conclusion == "startup_failure":
        return decision(
            "config_blocked", "report_blocked",
            "Workflow không khởi động được (startup_failure): lỗi cú pháp/cấu hình workflow, không phải lỗi code/test.",
            blocked=True,
            next_stage="report_blocked",
            owner_action="Sửa file workflow theo annotation lỗi khởi động rồi chạy lại.",
        )

    if conclusion in NOOP_CONCLUSIONS:
        label = "PASS" if conclusion == "success" else "bỏ qua theo bộ lọc phạm vi"
        return decision(
            "success" if conclusion == "success" else "skipped", "noop",
            f"Run kết thúc {conclusion} ({label}); không cần phục hồi.",
            next_stage="noop",
        )

    if _contains_any(text, PERMISSION_HINTS):
        return decision(
            "permission_blocked", "report_blocked",
            "Thiếu quyền/token/OIDC hoặc cấu hình quyền; không bypass, cần chủ repo kiểm tra.",
            blocked=True,
            next_stage="report_blocked",
            owner_action="Cấp lại quyền/token mà annotation chỉ rõ, rồi chạy lại; không dùng token mới tự tạo.",
        )

    if _contains_any(text, CONFIG_HINTS):
        return decision(
            "config_blocked", "report_blocked",
            "Lỗi cấu hình workflow/secret/đường dẫn; cần sửa cấu hình có kiểm soát.",
            blocked=True,
            next_stage="report_blocked",
            owner_action="Bổ sung/sửa secret hoặc cấu hình còn thiếu theo annotation, rồi chạy lại.",
        )

    # Timeout is retryable only as a bounded failed-job retry (CLAUDE.md 12.2).
    if conclusion == "timed_out" or any(_norm(j.get("conclusion")) == "timed_out" for j in jobs):
        return decision(
            "timeout_transient", "retry_failed_jobs",
            "Timeout do hạ tầng hoặc job treo; chỉ retry job thất bại với giới hạn.",
            retryable=True,
            next_stage="retry_failed_jobs",
            retry_mode="failed_jobs",
            chain=("retry_failed_jobs",),
        )

    if _contains_any(text, INFRA_HINTS):
        return decision(
            "infrastructure_transient", "retry_failed_jobs",
            "Lỗi hạ tầng runner/network tạm thời; retry job thất bại với backoff và giới hạn.",
            retryable=True,
            next_stage="retry_failed_jobs",
            retry_mode="failed_jobs",
            chain=("retry_failed_jobs",),
        )

    if conclusion in FAILURE_CONCLUSIONS or failed_jobs:
        if _contains_any(text, CODE_FAILURE_HINTS):
            return decision(
                "code_failure", "dispatch_self_heal",
                "Có bằng chứng lỗi code/test/build; chuyển Detective -> OpenCode -> Draft PR/CI.",
                next_stage="detective",
                chain=("detective", "opencode_draft_pr", "ci_rerun"),
            )
        return decision(
            "unknown", "report_blocked",
            "Run thất bại nhưng không có bằng chứng đủ rõ để kết luận là lỗi code; không tự giao agent.",
            blocked=True,
            next_stage="report_blocked",
            owner_action="Mở log của job thất bại và xác định nguyên nhân trước khi giao sửa.",
        )

    return decision(
        "unknown", "report_blocked",
        "Không đủ bằng chứng phân loại an toàn; cần kiểm tra thủ công.",
        blocked=True,
        next_stage="report_blocked",
        owner_action="Kiểm tra thủ công run trong tab Actions.",
    )


def backoff_seconds(attempt_number: int, schedule: tuple[int, ...] = DEFAULT_BACKOFF_SECONDS) -> int:
    """Return backoff seconds for a 1-based retry attempt number."""
    if attempt_number <= 0:
        return 0
    index = min(attempt_number - 1, len(schedule) - 1)
    return schedule[index]


def idempotency_key(repo: str, run_id: int | str, run_attempt: int | str, action: str) -> str:
    """Stable key used to avoid duplicate retries/dispatches for the same run attempt."""
    raw = f"{repo}|{run_id}|{run_attempt}|{action}".encode("utf-8")
    return hashlib.sha256(raw).hexdigest()[:24]


def self_heal_idempotency_key(repo: str, head_sha: str, fingerprint: str) -> str:
    """Key per (repo, head_sha, fingerprint): the same commit+fingerprint seen
    via push and via workflow_dispatch must dispatch only one repair."""
    raw = f"{repo}|{head_sha}|{fingerprint}|dispatch_self_heal".encode("utf-8")
    return hashlib.sha256(raw).hexdigest()[:24]


def same_fingerprint_repair_count(commit_messages: list[str], fingerprint: str) -> int:
    marker = f"[tms-self-heal:{fingerprint}]"
    return sum(marker in (message or "") for message in commit_messages)


def should_retry(
    decision: Decision,
    *,
    run_attempt: int,
    max_attempts: int | None = None,
    prior_actions: set[str] | None = None,
    idempotency: str | None = None,
) -> tuple[bool, str]:
    """Decide whether a retry is safe.

    run_attempt is GitHub's run_attempt (1 for first run). A retry creates a new
    attempt, so we only allow retry when current attempt < max_attempts.
    When max_attempts is omitted the decision's own budget is used.
    """
    if run_attempt < 1:
        return False, "invalid_run_attempt"
    if decision.blocked:
        return False, "decision_blocked"
    if not decision.retryable or decision.action != "retry_failed_jobs":
        return False, "decision_not_retryable"
    effective_max = decision.max_attempts if max_attempts is None else max_attempts
    if run_attempt >= effective_max:
        return False, "max_attempts_reached"
    if idempotency and prior_actions and idempotency in prior_actions:
        return False, "duplicate_idempotency_key"
    return True, "retry_allowed"


def should_dispatch_self_heal(
    decision: Decision,
    *,
    same_fingerprint_count: int,
    max_same_fingerprint: int = MAX_SAME_FINGERPRINT_REPAIRS,
    prior_actions: set[str] | None = None,
    idempotency: str | None = None,
    stale_head: bool = False,
) -> tuple[bool, str]:
    if decision.blocked:
        return False, "decision_blocked"
    if decision.action != "dispatch_self_heal":
        return False, "decision_not_self_heal"
    if stale_head:
        return False, "stale_head"
    if (same_fingerprint_count or 0) >= max_same_fingerprint:
        return False, "fingerprint_loop_guard"
    if idempotency and prior_actions and idempotency in prior_actions:
        return False, "duplicate_idempotency_key"
    return True, "dispatch_allowed"


def extract_self_heal_fingerprint(message: str) -> str | None:
    match = SELF_HEAL_MARKER_RE.search(message or "")
    return match.group(1) if match else None


def is_eligible_run(
    run: dict[str, Any],
    *,
    allowed_workflows: tuple[str, ...] = ("CI",),
) -> tuple[bool, str]:
    """Fail-closed scope guard for canonical workflows and same-repository heads."""
    run = _unwrap_run(run or {})
    name = str(run.get("name") or run.get("workflow_name") or run.get("workflowName") or "").strip()
    if not name:
        return False, "missing_workflow_name"
    if allowed_workflows and name not in allowed_workflows:
        return False, "workflow_out_of_scope"
    event = _norm(run.get("event"))
    if event not in {"push", "pull_request", "workflow_dispatch"}:
        return False, "event_out_of_scope"
    repo_full = _repo_full_name(run)
    if not repo_full:
        return False, "missing_repository"
    head_repo = run.get("head_repository")
    head_full = head_repo.get("full_name") if isinstance(head_repo, dict) else head_repo
    if not head_full:
        return False, "missing_head_repository"
    if str(head_full) != repo_full:
        return False, "fork_head_not_eligible"
    if not str(run.get("head_branch") or "").strip():
        return False, "missing_head_branch"
    if not re.fullmatch(r"[0-9a-f]{40}", str(run.get("head_sha") or "")):
        return False, "missing_or_invalid_head_sha"
    return True, "eligible"


def concurrency_group(run: dict[str, Any], *, pr_number: int | None = None) -> str:
    """Stable per-PR (or per-main) group so duplicate deliveries of the same
    failure queue into one recovery instead of racing each other."""
    run = _unwrap_run(run or {})
    number = pr_number
    if number is None:
        prs = run.get("pull_requests") or []
        if prs and isinstance(prs[0], dict):
            number = prs[0].get("number")
    if number is None and isinstance(run.get("pull_request"), dict):
        number = run["pull_request"].get("number")
    if number:
        return f"tms-ci-recovery-pr-{number}"
    branch = str(run.get("head_branch") or run.get("head_ref") or "")
    if branch == "main":
        return "tms-ci-recovery-main"
    if branch:
        safe = re.sub(r"[^A-Za-z0-9_.-]+", "-", branch).strip("-") or "branch"
        return f"tms-ci-recovery-{safe}"
    return f"tms-ci-recovery-run-{run.get('id', 'unknown')}"


def _login_of(value: Any) -> str:
    if isinstance(value, dict):
        return str(value.get("login") or value.get("name") or "")
    return str(value or "")


def is_automation_actor(login: Any) -> bool:
    name = _norm(login)
    return name in AUTOMATION_ACTORS or name.endswith("[bot]")


def _candidate_logins(payload: dict[str, Any]) -> list[str]:
    candidates = [
        payload.get("sender"),
        payload.get("actor"),
        payload.get("triggering_actor"),
        payload.get("user"),
    ]
    for key in ("comment", "issue", "pull_request", "workflow_run"):
        nested = payload.get(key)
        if isinstance(nested, dict):
            candidates.append(nested.get("user"))
            candidates.append(nested.get("actor"))
            candidates.append(nested.get("triggering_actor"))
    return [_login_of(item) for item in candidates if _login_of(item)]


def should_ignore_bot_event(payload: dict[str, Any]) -> bool:
    """Ignore our own automation's comment events so heartbeat comments cannot
    retrigger recovery in a loop. Bot-authored non-comment events (e.g. the
    push that carries a repair commit) are NOT ignored: their CI still needs
    a PASS/FAIL verdict."""
    if not isinstance(payload, dict):
        return False
    if not any(is_automation_actor(login) for login in _candidate_logins(payload)):
        return False
    bodies: list[str] = []
    for key in ("body", "comment", "issue"):
        value = payload.get(key)
        if isinstance(value, str):
            bodies.append(value)
        elif isinstance(value, dict):
            bodies.append(str(value.get("body") or ""))
    if any(HEARTBEAT_MARKER_PREFIX in body for body in bodies):
        return True
    event = _norm(payload.get("event_name") or payload.get("event") or payload.get("action"))
    return "comment" in event


def _run_url(run: dict[str, Any], repo: str) -> str:
    url = str(run.get("html_url") or "")
    if url:
        return url
    run_id = run.get("id") or run.get("databaseId")
    if repo and run_id:
        return f"https://github.com/{repo}/actions/runs/{run_id}"
    return ""


def build_status_report(
    decision: Decision,
    *,
    run: dict[str, Any] | None = None,
    repo: str = "",
    pr_number: int | None = None,
    issue_number: int | None = None,
    attempt: int = 1,
    fingerprint: str = "",
    idempotency: str = "",
) -> dict[str, Any]:
    """Heartbeat payload: PASS / FAIL / BLOCKED (+RUNNING/NOOP) with links."""
    run = _unwrap_run(run or {})
    repo = repo or _repo_full_name(run)
    if decision.blocked:
        status = "BLOCKED"
    elif decision.category == "success":
        status = "PASS"
    elif decision.category == "not_completed":
        status = "RUNNING"
    elif decision.action == "noop":
        status = "NOOP"
    else:
        status = "FAIL"
    run_id = run.get("id") or run.get("databaseId") or "unknown"
    links: dict[str, str] = {}
    if _run_url(run, repo):
        links["run"] = _run_url(run, repo)
    if repo and pr_number:
        links["pr"] = f"https://github.com/{repo}/pull/{pr_number}"
    if repo and issue_number:
        links["issue"] = f"https://github.com/{repo}/issues/{issue_number}"
    return {
        "status": status,
        "category": decision.category,
        "action": decision.action,
        "next_stage": decision.next_stage,
        "repair_chain": list(decision.repair_chain),
        "app_scope": decision.app_scope,
        "blocked": decision.blocked,
        "owner_action": decision.owner_action,
        "attempt": attempt,
        "max_attempts": decision.max_attempts,
        "fingerprint": fingerprint,
        "idempotency_key": idempotency,
        "marker": f"{HEARTBEAT_MARKER_PREFIX}{fingerprint or run_id} -->",
        "links": links,
    }


def render_status_comment(report: dict[str, Any], decision: Decision) -> str:
    """Markdown heartbeat comment. Upsert by the marker line instead of
    posting a new comment per heartbeat, so retries do not spam the PR."""
    lines = [
        str(report.get("marker") or f"{HEARTBEAT_MARKER_PREFIX}unknown -->"),
        f"Tự phục hồi CI: **{report.get('status')}** · {report.get('category')} · "
        f"phạm vi: {report.get('app_scope')} · bước tiếp: {report.get('next_stage')}",
        decision.reason,
    ]
    if report.get("fingerprint"):
        lines.append(f"Fingerprint: `{report['fingerprint']}`")
    for label, url in (report.get("links") or {}).items():
        lines.append(f"- {label}: {url}")
    if report.get("owner_action"):
        lines.append(f"Cần chủ repo: {report['owner_action']}")
    return "\n".join(lines)


def _load_json_arg(value: str) -> Any:
    value = value.strip()
    if value.startswith("@"):
        return json.loads(Path(value[1:]).read_text(encoding="utf-8"))
    return json.loads(value)


def _legacy_main(argv: list[str]) -> int:
    """Compatibility adapter for the two already-deployed recovery workflows."""
    parser = argparse.ArgumentParser(description="Legacy CI recovery workflow adapter")
    parser.add_argument("--jobs", required=True, help="GitHub jobs JSON file")
    parser.add_argument("--conclusion", required=True)
    parser.add_argument("--run-attempt", type=int, default=1)
    parser.add_argument("--log", default="")
    args = parser.parse_args(argv)

    jobs_payload = json.loads(Path(args.jobs).read_text(encoding="utf-8"))
    jobs = _unwrap_jobs(jobs_payload)
    log_excerpt = Path(args.log).read_text(encoding="utf-8", errors="replace") if args.log else ""
    run = {
        "name": "CI", "status": "completed", "conclusion": args.conclusion,
        "event": "workflow_dispatch", "head_branch": "main",
        "log_excerpt": log_excerpt,
    }
    decision = classify_run(run, jobs)
    legacy_action = {
        "retry_failed_jobs": "retry_failed_jobs",
        "dispatch_self_heal": "open_repair_draft_pr",
    }.get(decision.action, "noop")
    print(json.dumps({
        "action": legacy_action, "category": decision.category,
        "decision": decision.to_dict(), "run_attempt": args.run_attempt,
    }, ensure_ascii=False, indent=2))
    return 0


def main(argv: list[str] | None = None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    if argv and argv[0] != "classify":
        return _legacy_main(argv)
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)

    classify = sub.add_parser("classify", help="Classify a workflow run JSON payload")
    classify.add_argument("--run-json", required=True, help="JSON object or @file")
    classify.add_argument("--jobs-json", default="[]", help="JSON array or @file")
    classify.add_argument("--run-attempt", type=int, default=1)
    classify.add_argument("--max-attempts", type=int, default=MAX_RETRY_ATTEMPTS)
    classify.add_argument("--fingerprint-count", type=int, default=0)
    classify.add_argument("--max-fingerprint", type=int, default=MAX_SAME_FINGERPRINT_REPAIRS)
    classify.add_argument("--repo", default="")
    classify.add_argument("--action-name", default="auto")
    classify.add_argument("--prior-action", action="append", default=[],
                          help="Idempotency key already recorded; repeatable")
    classify.add_argument("--pr-number", type=int, default=None)
    classify.add_argument("--issue-number", type=int, default=None)
    classify.add_argument("--fingerprint", default="")
    classify.add_argument("--head-sha", default="")
    classify.add_argument("--stale-head", action="store_true",
                          help="Head branch moved since the failed run")

    args = parser.parse_args(argv)

    if args.command == "classify":
        run = _unwrap_run(_load_json_arg(args.run_json))
        jobs = _unwrap_jobs(_load_json_arg(args.jobs_json))
        if not isinstance(run, dict):
            raise SystemExit("run-json must be an object")
        decision = classify_run(run, jobs)
        repo = args.repo or _repo_full_name(run)
        action_name = decision.action if args.action_name == "auto" else args.action_name
        idem = idempotency_key(repo, run.get("id", "unknown"), args.run_attempt, action_name)
        prior = set(args.prior_action)
        retry_ok, retry_reason = should_retry(
            decision, run_attempt=args.run_attempt,
            max_attempts=args.max_attempts, idempotency=idem, prior_actions=prior,
        )
        heal_ok, heal_reason = should_dispatch_self_heal(
            decision,
            same_fingerprint_count=args.fingerprint_count,
            max_same_fingerprint=args.max_fingerprint,
            idempotency=idem,
            prior_actions=prior,
            stale_head=args.stale_head,
        )
        eligible, eligible_reason = is_eligible_run(run)
        report = build_status_report(
            decision, run=run, repo=repo,
            pr_number=args.pr_number, issue_number=args.issue_number,
            attempt=args.run_attempt,
            fingerprint=args.fingerprint,
            idempotency=idem,
        )
        payload = {
            "decision": decision.to_dict(),
            "idempotency_key": idem,
            "self_heal_idempotency_key": (
                self_heal_idempotency_key(repo, args.head_sha, args.fingerprint)
                if args.head_sha and args.fingerprint else ""
            ),
            "concurrency_group": concurrency_group(run, pr_number=args.pr_number),
            "eligible": {"allowed": eligible, "reason": eligible_reason},
            "retry": {"allowed": retry_ok, "reason": retry_reason, "backoff_seconds": backoff_seconds(args.run_attempt)},
            "self_heal": {"allowed": heal_ok, "reason": heal_reason},
            "status_report": report,
            "status_comment": render_status_comment(report, decision),
        }
        print(json.dumps(payload, ensure_ascii=False, indent=2))
        return 0

    raise SystemExit(2)


if __name__ == "__main__":
    raise SystemExit(main())
