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
        for job in failed:
            evidence.append(str(job.get("name", "")))
            for step in job.get("steps") or []:
                if step.get("conclusion") in {"failure", "timed_out"}:
                    evidence.append(str(step.get("name", "")))
        evidence_text = "\n".join(evidence) + "\n" + log_text[-200000:]
        if APPROVAL.search(evidence_text) or any(j.get("conclusion") == "action_required" for j in failed):
            category, action, reason = "approval", "blocked", "Job đang chờ phê duyệt hoặc environment protection."
        elif CONFIG.search(evidence_text):
            category, action, reason = "permissions_or_config", "blocked", "Phát hiện dấu hiệu quyền, xác thực hoặc secret/config; không retry và không gọi agent."
        elif conclusion in {"timed_out", "startup_failure"} or any(j.get("conclusion") in {"timed_out", "startup_failure"} for j in failed) or INFRA.search(evidence_text):
            category, action, reason = "infrastructure", "retry_failed_jobs", "Lỗi runner/hạ tầng có thể tạm thời; chỉ retry job thất bại."
        else:
            category, action, reason = "code_failure", "open_repair_draft_pr", "Không có dấu hiệu transient infra hoặc cấu hình; chuyển phân tích nguyên nhân gốc và sửa trên Draft PR."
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
