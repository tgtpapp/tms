#!/usr/bin/env python3
"""Resolve one bounded TMS CI self-heal heartbeat from trusted GitHub run metadata."""
from __future__ import annotations

import argparse
import json
import re
from pathlib import Path
from typing import Any


BRANCH_RE = re.compile(r"^opencode/task-515-self-heal-(\d+)$")
MAIN_RUN_RE = re.compile(r"(\d+)\s*$")
AUTO_REPAIR_BRANCH_RE = re.compile(r"(opencode/task-515-self-heal-(\d+))")
BLOCKED_STEP = re.compile(
    r"emergency stop|oidc|credential|token exchange|permission|scope|"
    r"validate pr|checkout exact|main guard|xác minh main|chặn scope",
    re.IGNORECASE,
)


def _failed_step_names(jobs: list[dict[str, Any]]) -> list[str]:
    names: list[str] = []
    for job in jobs:
        if job.get("conclusion") not in {"failure", "timed_out", "cancelled"}:
            continue
        for step in job.get("steps", []):
            if step.get("conclusion") in {"failure", "timed_out", "cancelled"}:
                names.append(str(step.get("name") or "unnamed step"))
    return names


def _status_from_failed_steps(jobs: list[dict[str, Any]]) -> tuple[str, str]:
    names = _failed_step_names(jobs)
    if any(BLOCKED_STEP.search(name) for name in names):
        return "BLOCKED", "Bước bảo vệ, quyền truy cập hoặc xác minh scope không hoàn tất."
    if names:
        return "FAIL", "Worker tự phục hồi thất bại tại bước: " + ", ".join(names)
    return "BLOCKED", "Workflow kết thúc lỗi nhưng không có bằng chứng bước lỗi cụ thể."


def resolve_heartbeat(
    run: dict[str, Any],
    jobs: list[dict[str, Any]],
    pull_requests: list[dict[str, Any]],
    validation_runs: list[dict[str, Any]],
    repository: str,
    worker_runs: list[dict[str, Any]] | None = None,
    source_run: dict[str, Any] | None = None,
) -> dict[str, str]:
    workflow_path = str(run.get("path") or "")
    workflow_id = str(run.get("workflow_id") or "")
    workflow = {
        "463711026": "TMS Main Self-Healing Agent",
        "463707939": "TMS AI Auto Repair CI",
        "462921286": "TMS CI Auto Repair Intake",
        "422495370": "CI",
    }.get(workflow_id, {
        ".github/workflows/tms-main-self-heal.yml": "TMS Main Self-Healing Agent",
        ".github/workflows/tms-ai-auto-repair.yml": "TMS AI Auto Repair CI",
        ".github/workflows/ci-auto-repair.yml": "TMS CI Auto Repair Intake",
        ".github/workflows/ci.yml": "CI",
    }.get(workflow_path, str(run.get("name") or "")))
    branch = str(run.get("head_branch") or "")
    event = str(run.get("event") or "")
    conclusion = str(run.get("conclusion") or "")
    run_sha = str(run.get("head_sha") or "")
    run_url = str(run.get("html_url") or "")
    source_id = ""

    if workflow in {"TMS Main Self-Healing Agent", "TMS CI Auto Repair Intake"}:
        title = str(run.get("display_title") or run.get("run_name") or "")
        match = MAIN_RUN_RE.search(title)
        if match:
            source_id = match.group(1)
    elif workflow == "TMS AI Auto Repair CI":
        title = str(run.get("display_title") or run.get("run_name") or "")
        match = AUTO_REPAIR_BRANCH_RE.search(title)
        if match:
            branch = match.group(1)
            source_id = match.group(2)
        else:
            return {
                "status": "IGNORED",
                "reason": "Auto Repair run không thuộc nhánh TMS Main Self-Heal cần theo dõi.",
                "source_id": "",
                "branch": branch,
                "pr_url": "",
                "validation_url": "",
                "worker_url": "",
            }
    else:
        match = BRANCH_RE.fullmatch(branch)
        if match:
            source_id = match.group(1)

    if not source_id:
        return {
            "status": "BLOCKED",
            "reason": "Không xác định được CI run nguồn từ tên workflow/nhánh; không gắn nhầm heartbeat.",
            "source_id": "",
            "branch": branch,
            "pr_url": "",
            "validation_url": "",
        }

    expected_branch = f"opencode/task-515-self-heal-{source_id}"
    if workflow not in {"TMS Main Self-Healing Agent", "TMS CI Auto Repair Intake"} and branch != expected_branch:
        return {
            "status": "BLOCKED",
            "reason": "Nhánh không khớp fingerprint CI nguồn.",
            "source_id": source_id,
            "branch": branch,
            "pr_url": "",
            "validation_url": "",
        }

    matches = [
        pr for pr in pull_requests
        if pr.get("state") == "open"
        and pr.get("draft") is True
        and (pr.get("base") or {}).get("ref") == "main"
        and (pr.get("base") or {}).get("repo", {}).get("full_name") == repository
        and (pr.get("head") or {}).get("ref") == expected_branch
        and (pr.get("head") or {}).get("sha")
        and (pr.get("head") or {}).get("repo") is not None
        and (pr.get("head") or {}).get("repo", {}).get("full_name") == repository
        and "Tracks #515" in str(pr.get("body") or "")
    ]
    pr = matches[0] if len(matches) == 1 else None
    pr_url = str(pr.get("html_url") or "") if pr else ""
    pr_sha = str((pr.get("head") or {}).get("sha") or "") if pr else ""

    matching_validation = [
        item for item in validation_runs
        if item.get("path") == ".github/workflows/ci.yml"
        and item.get("event") == "workflow_dispatch"
        and item.get("head_branch") == expected_branch
        and item.get("head_sha") == pr_sha
    ] if pr else []
    matching_validation.sort(key=lambda item: str(item.get("created_at") or ""), reverse=True)
    validation = matching_validation[0] if matching_validation else None
    validation_url = str(validation.get("html_url") or "") if validation else ""

    worker_url = run_url if workflow == "TMS Main Self-Healing Agent" else ""
    if not worker_url:
        def _trailing_run_id(item: dict[str, Any]) -> str:
            match = MAIN_RUN_RE.search(str(item.get("display_title") or ""))
            return match.group(1) if match else ""

        # Exact run-id identity: a suffix match would link source 123 to the
        # unrelated worker for source run 9123.
        candidates = [
            item for item in (worker_runs or [])
            if item.get("path") == ".github/workflows/tms-main-self-heal.yml"
            and _trailing_run_id(item) == source_id
        ]
        candidates.sort(key=lambda item: str(item.get("created_at") or ""), reverse=True)
        if candidates:
            worker_url = str(candidates[0].get("html_url") or "")

    status = "BLOCKED"
    reason = "Không tìm thấy duy nhất một Draft PR đúng nhánh/CI nguồn; không thể xác nhận kết quả."
    source_run = source_run or {}
    if validation and validation.get("conclusion") == "success":
        status = "PASS"
        reason = "CI xác thực trên đúng SHA của Draft PR đã PASS."
    elif validation and validation.get("status") in {"queued", "in_progress", "waiting", "pending"}:
        status = "IN_PROGRESS"
        reason = "Draft PR đã có CI xác thực đang chạy."
    elif workflow == "TMS AI Auto Repair CI" and conclusion == "failure":
        status, reason = _status_from_failed_steps(jobs)
    elif workflow == "CI":
        if conclusion == "success" and pr and run_sha == pr_sha:
            status = "PASS"
            reason = "CI PASS trên đúng head SHA của Draft PR tự phục hồi."
        elif conclusion in {"failure", "timed_out", "startup_failure"} and pr and run_sha == pr_sha:
            status = "IN_PROGRESS"
            reason = "CI thất bại; chờ Auto Repair phân loại và xử lý trong giới hạn."
        else:
            status = "BLOCKED"
            reason = "CI run không khớp PR/SHA hoặc kết thúc ở trạng thái không được chấp nhận."
    elif workflow == "TMS Main Self-Healing Agent":
        if conclusion == "success" and pr:
            status = "IN_PROGRESS" if validation else "PENDING_VALIDATION"
            reason = "Đã tạo Draft PR; đang chờ CI xác thực, chưa được coi là PASS."
        elif conclusion != "success":
            status, reason = _status_from_failed_steps(jobs)
    elif workflow == "TMS CI Auto Repair Intake":
        source_status = str(source_run.get("status") or "")
        source_conclusion = str(source_run.get("conclusion") or "")
        if source_status in {"queued", "in_progress", "waiting", "pending"}:
            status = "IN_PROGRESS"
            reason = "CI nguồn đang được retry hoặc chưa kết thúc."
        elif source_conclusion == "success":
            status = "PASS"
            reason = "CI nguồn đã PASS sau xử lý/retry; không cần mở vòng sửa mã."
        elif source_conclusion in {"failure", "timed_out", "startup_failure"} and (
            worker_url or pr_url or any(
                step.get("name") == "Kích hoạt OpenCode Self-Healing trên main"
                and step.get("conclusion") == "success"
                for job in jobs for step in job.get("steps", [])
            )
        ):
            status = "IN_PROGRESS"
            reason = "CI nguồn thất bại; Main Self-Heal worker đã được kích hoạt."
        elif conclusion != "success":
            status, reason = _status_from_failed_steps(jobs)
        else:
            status = "BLOCKED"
            reason = "Intake kết thúc nhưng không có worker/PR được tạo và CI nguồn vẫn thất bại."
    elif workflow == "TMS AI Auto Repair CI":
        source_status = str(source_run.get("status") or "")
        source_conclusion = str(source_run.get("conclusion") or "")
        if conclusion == "failure":
            status, reason = _status_from_failed_steps(jobs)
        elif source_status in {"queued", "in_progress", "waiting", "pending"}:
            status = "IN_PROGRESS"
            reason = "CI nguồn đang được retry; chờ kết quả lượt chạy."
        elif conclusion == "success" and not validation:
            if source_status in {"queued", "in_progress", "waiting", "pending"}:
                status = "IN_PROGRESS"
                reason = "CI nguồn đang được retry; chờ kết quả lượt chạy."
            else:
                status = "BLOCKED"
                reason = "Auto Repair kết thúc nhưng không có CI xác thực mới cho head SHA hiện tại."
        elif conclusion == "success" and validation:
            worker_started = str(run.get("created_at") or "")
            validation_started = str(validation.get("created_at") or "")
            if validation_started and worker_started and validation_started > worker_started:
                status = "IN_PROGRESS"
                reason = "CI xác thực mới được dispatch; chờ kết quả hoặc chu kỳ Auto Repair tiếp theo."
            else:
                status = "BLOCKED"
                reason = "Auto Repair kết thúc nhưng không tạo CI xác thực mới sau khi xử lý lỗi."


    return {
        "status": status,
        "reason": reason,
        "source_id": source_id,
        "branch": expected_branch,
        "pr_url": pr_url,
        "validation_url": validation_url,
        "worker_url": worker_url,
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--run", required=True)
    parser.add_argument("--jobs", required=True)
    parser.add_argument("--prs", required=True)
    parser.add_argument("--validation-runs", required=True)
    parser.add_argument("--repository", required=True)
    parser.add_argument("--worker-runs", default="")
    parser.add_argument("--source-run", default="")
    parser.add_argument("--output", required=True)
    args = parser.parse_args()

    run = json.loads(Path(args.run).read_text())
    jobs = json.loads(Path(args.jobs).read_text())
    prs = json.loads(Path(args.prs).read_text())
    validations = json.loads(Path(args.validation_runs).read_text())
    worker_runs = json.loads(Path(args.worker_runs).read_text()) if args.worker_runs else []
    source_run = json.loads(Path(args.source_run).read_text()) if args.source_run else {}
    result = resolve_heartbeat(run, jobs, prs, validations, args.repository, worker_runs, source_run)
    Path(args.output).write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n")
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
