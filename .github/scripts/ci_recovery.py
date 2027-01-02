#!/usr/bin/env python3
"""Classify a completed GitHub Actions CI run without side effects.

Input: GitHub Actions workflow-run jobs JSON, plus conclusion and run attempt.
Output: one JSON decision. Retrying is intentionally limited to transient runner/
service failures; code failures are handed to the bounded repair workflow.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from typing import Any

INFRA = re.compile(
    r"(runner.*(lost|unavailable|offline)|lost communication|"
    r"service unavailable|internal server error|"
    r"connection reset|connection refused|temporary failure|"
    r"network is unreachable|tls handshake timeout|"
    r"timed out waiting for|job was cancelled because.*timeout|"
    r"no hosted parallelism|failed to download action|"
    r"unable to resolve action|rate limit exceeded)",
    re.I,
)
CONFIG = re.compile(
    r"(resource not accessible by integration|"
    r"permission denied|insufficient permissions|"
    r"secret .*not found|missing secret|"
    r"environment protection rule|approval required|"
    r"could not resolve.*secret|"
    r"authentication failed|bad credentials|"
    r"invalid token)",
    re.I,
)
APPROVAL = re.compile(r"(approval required|waiting for approval|environment protection)", re.I)
SCHEMA_DRIFT = re.compile(
    r"(?:"
    # PostgreSQL duplicate relation/table errors, optionally schema-qualified/quoted.
    r"\b(?:relation|table)\s+(?:\"[^\"\n]+\"|'[^'\n]+'|[A-Za-z0-9_.$-]+)"
    r"(?:\s*\.\s*(?:\"[^\"\n]+\"|'[^'\n]+'|[A-Za-z0-9_.$-]+))?\s+already exists\b|"
    r"\b(?:ERROR|FATAL|DETAIL)\s*:\s*(?:relation|table)\b[^\n]{0,120}\balready exists\b|"
    r"\b(?:relation|table)\s+already exists\b|"
    # PostgreSQL SQLSTATE 42P07 = duplicate_table / explicit duplicate table output.
    r"\b42P07\b|"
    r"\bduplicate[ _-]?table\b|"
    # Supabase CLI / migration ledger history mismatch signatures.
    r"\bremote migration versions not found in local migrations directory\b|"
    r"\bfound local migration files to be inserted before the last migration on remote database\b|"
    r"\bmigration(?:s)?\s+(?:history|metadata|state|ledger)\s+"
    r"(?:is\s+|has\s+)?(?:mismatch(?:ed)?|diverg(?:ed|ence)|out\s+of\s+sync|"
    r"not\s+in\s+sync|differ(?:s|ent)?|corrupt(?:ed)?)\b|"
    r"\bschema_migrations(?:_pkey)?\b[^\n]{0,160}\balready exists\b|"
    r"\bduplicate key value violates unique constraint\b[^\n]{0,120}"
    r"(?:[A-Za-z0-9_]+\.)?schema_migrations(?:_pkey)?\b"
    r")",
    re.I,
)
CODE_FAILURE = re.compile(
    r"(\b(?:unit tests?|integration tests?|smoke tests?|regression tests?|"
    r"e2e|playwright|pytest|vitest|jest|assert(?:ion)?|typecheck|tsc|"
    r"eslint|build|compile|compilation)\b|"
    r"deno check|pg_prove|migration failed|"
    r"chạy kiểm thử|kiểm thử|lỗi biên dịch)",
    re.I,
)


def classify(conclusion: str, run_attempt: int, jobs: list[dict[str, Any]], log_text: str = "") -> dict[str, Any]:
    conclusion = (conclusion or "").lower()
    if conclusion == "success":
        category, action, reason = "success", "none", "CI đã thành công."
    elif conclusion in {"cancelled", "skipped", "neutral", "stale"}:
        category, action, reason = "cancelled_or_superseded", "stop", "Run bị hủy/bỏ qua; không tự retry để tránh chạy lại công việc đã bị thay thế."
    elif conclusion == "action_required":
        category, action, reason = "approval", "blocked", "GitHub yêu cầu phê duyệt; cần người có thẩm quyền xử lý."
    else:
        failed = [j for j in jobs if j.get("conclusion") in {"failure", "timed_out", "startup_failure", "action_required"}]
        evidence = []
        infra_job_ids = []
        for job in failed:
            job_evidence = [str(job.get("name", ""))]
            for step in job.get("steps") or []:
                if step.get("conclusion") in {"failure", "timed_out"}:
                    job_evidence.append(str(step.get("name", "")))
            evidence.extend(job_evidence)
            if job.get("conclusion") in {"timed_out", "startup_failure"} or INFRA.search("\\n".join(job_evidence)):
                if job.get("id") is not None:
                    infra_job_ids.append(job.get("id"))
        evidence_text = "\\n".join(evidence) + "\\n" + log_text[-200000:]
        # A log-only infrastructure signature is attributable only when exactly one job failed.
        if len(failed) == 1 and INFRA.search(log_text) and failed[0].get("id") is not None:
            infra_job_ids = [failed[0]["id"]]
        if APPROVAL.search(evidence_text) or any(j.get("conclusion") == "action_required" for j in failed):
            category, action, reason = "approval", "blocked", "Job đang chờ phê duyệt hoặc environment protection."
        elif CONFIG.search(evidence_text):
            category, action, reason = "permissions_or_config", "blocked", "Phát hiện dấu hiệu quyền, xác thực hoặc secret/config; không retry và không gọi agent."
        elif SCHEMA_DRIFT.search(evidence_text):
            category, action, reason = (
                "database_schema_drift",
                "blocked",
                "Phát hiện schema drift hoặc lệch lịch sử migration; dừng an toàn, không retry, không chạy migration và không tự giao agent sửa database.",
            )
        elif not failed and conclusion in {"timed_out", "startup_failure"}:
            category, action, reason = "infrastructure", "retry_failed_jobs", "Workflow timeout/startup failure không có job cụ thể; sẽ bị chặn ở bước kiểm tra job ID."
        elif not failed:
            category, action, reason = "unknown_failure", "blocked", "Run báo thất bại nhưng GitHub không cung cấp job thất bại; thiếu bằng chứng để retry hoặc giao agent."
        elif len(infra_job_ids) == len(failed):
            category, action, reason = "infrastructure", "retry_failed_jobs", "Tất cả job thất bại đều được xác định là lỗi runner/hạ tầng; chỉ retry nhóm job thất bại."
        elif CODE_FAILURE.search(evidence_text):
            category, action, reason = "code_failure", "open_repair_draft_pr", "Có bằng chứng lỗi code/test/build; chuyển phân tích nguyên nhân gốc, không retry hàng loạt."
        else:
            category, action, reason = "unknown_failure", "blocked", "Không có dấu hiệu đủ rõ của lỗi code/test/build; dừng an toàn, không tự giao agent."
    failed_job_ids = [j.get("id") for j in jobs if j.get("conclusion") in {"failure", "timed_out", "startup_failure"} and j.get("id") is not None]
    if action == "retry_failed_jobs" and not failed_job_ids:
        action = "blocked"
        reason = "Lỗi khởi động/timeout nhưng GitHub không trả về job thất bại cụ thể; không chạy lại toàn workflow để tránh chạy lại job PASS."
    retryable = action == "retry_failed_jobs" and run_attempt < 3
    if action == "retry_failed_jobs" and not retryable:
        action = "blocked"
        reason = "Đã hết 2 lượt retry hạ tầng; dừng an toàn và yêu cầu điều tra."
    return {
        "category": category,
        "action": action,
        "reason": reason,
        "retryable": retryable,
        "run_attempt": run_attempt,
        "failed_job_ids": failed_job_ids,
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--jobs", required=True)
    parser.add_argument("--conclusion", required=True)
    parser.add_argument("--run-attempt", type=int, default=1)
    parser.add_argument("--log", default="")
    args = parser.parse_args()
    payload = json.load(open(args.jobs, encoding="utf-8"))
    jobs = payload.get("jobs", payload if isinstance(payload, list) else [])
    log_text = open(args.log, encoding="utf-8", errors="replace").read() if args.log else ""
    print(json.dumps(classify(args.conclusion, args.run_attempt, jobs, log_text), ensure_ascii=False))


if __name__ == "__main__":
    main()
