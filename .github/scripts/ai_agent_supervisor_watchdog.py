#!/usr/bin/env python3
"""Read-only GitHub CI watchdog. PR events assess only their own PR; scheduled runs audit all open PRs."""
from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone

API = "https://api.github.com"
TOKEN = os.environ.get("GITHUB_TOKEN", "")
REPO = os.environ.get("GITHUB_REPOSITORY", "")
SELF_CHECK_NAMES = ("TMS AI Agent Supervisor Watchdog", "Inspect open agent work")
FAILURES = {"failure", "cancelled", "timed_out", "action_required", "stale", "startup_failure", "error"}
PENDING = {"queued", "in_progress", "pending", "waiting", "requested", "expected"}
SUCCESSES = {"success"}
NON_BLOCKING = {"skipped", "neutral"}


def api(path):
    if not TOKEN or not REPO:
        raise RuntimeError("GITHUB_TOKEN and GITHUB_REPOSITORY are required for the GitHub audit")
    request = urllib.request.Request(
        API + path,
        headers={
            "Accept": "application/vnd.github+json",
            "Authorization": f"Bearer {TOKEN}",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "tms-ai-agent-supervisor",
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=25) as response:
            return json.load(response)
    except urllib.error.HTTPError as exc:
        detail = exc.read(500).decode("utf-8", "replace")
        raise RuntimeError(f"GitHub API {path} returned HTTP {exc.code}: {detail}") from exc


def is_self_check(name):
    return any(marker.casefold() in (name or "").casefold() for marker in SELF_CHECK_NAMES)


def _identifier(item):
    try:
        return int(item.get("id") or 0)
    except (TypeError, ValueError):
        return 0


def _stamp(item, timestamp):
    return str(item.get(timestamp) or item.get("completed_at") or item.get("created_at") or "")


def latest_by(items, key, timestamp):
    """Select the latest attempt by monotonic GitHub ID, including queued runs with no start time."""
    latest = {}
    for item in items:
        name = str(item.get(key) or "").strip()
        if not name:
            continue
        normalized = name.casefold()
        identifier = _identifier(item)
        stamp = _stamp(item, timestamp)
        previous = latest.get(normalized)
        if previous is None:
            latest[normalized] = (identifier, stamp, item)
            continue
        old_identifier, old_stamp, _ = previous
        if identifier and old_identifier:
            newer = (identifier, stamp) > (old_identifier, old_stamp)
        else:
            newer = (stamp, identifier) > (old_stamp, old_identifier)
        if newer:
            latest[normalized] = (identifier, stamp, item)
    return [entry[2] for entry in latest.values()]


def _state(item, kind):
    value = item.get("conclusion") if kind == "check" else item.get("state")
    if not value and kind == "check":
        value = item.get("status")
    return str(value or "unknown").casefold()


def check_states(check_runs, statuses):
    checks = latest_by(check_runs, "name", "started_at")
    contexts = latest_by(statuses, "context", "updated_at")
    return {
        **{str(item["name"]): _state(item, "check") for item in checks if not is_self_check(item.get("name"))},
        **{str(item["context"]): _state(item, "status") for item in contexts if not is_self_check(item.get("context"))},
    }


def evaluate_health(check_runs, statuses, combined_state, combined_total=None):
    states = check_states(check_runs, statuses)
    values = set(states.values())
    if values & FAILURES:
        return "FAILED"
    if values & PENDING:
        return "IN_PROGRESS"
    if values & SUCCESSES:
        return "CHECKS_GREEN" if values <= SUCCESSES | NON_BLOCKING else "CHECKS_UNKNOWN"
    if not states and str(combined_state or "").casefold() == "success" and combined_total is not None and combined_total > 0:
        return "CHECKS_GREEN"
    return "CHECKS_UNKNOWN"


def lifecycle(pr):
    if pr.get("merged") or pr.get("merged_at"):
        return "MERGED"
    return "CLOSED" if str(pr.get("state") or "open").casefold() == "closed" else "OPEN"


def readiness(pr, health):
    state = lifecycle(pr)
    if state != "OPEN":
        return state
    merge_state = str(pr.get("mergeable_state") or pr.get("mergeStateStatus") or "").casefold()
    labels = {str(label.get("name", "")).casefold() for label in pr.get("labels", []) if isinstance(label, dict)}
    if pr.get("mergeable") is False or merge_state in {"dirty", "behind"} or labels & {"blocked", "blocker"}:
        return "BLOCKED"
    if health == "FAILED":
        return "BLOCKED"
    if pr.get("draft"):
        return "DRAFT"
    if health == "CHECKS_GREEN":
        return "READY_FOR_REVIEW"
    return "IN_PROGRESS"


def apply_ci_workflow_run(checks, pr, workflow_run):
    """Include the completed CI workflow conclusion when it belongs to this exact PR head."""
    if not workflow_run or workflow_run.get("event") != "pull_request":
        return checks
    if str(workflow_run.get("name") or "").casefold() != "ci":
        return checks
    head = pr.get("head") or {}
    run_sha = str(workflow_run.get("head_sha") or "")
    if run_sha and run_sha != str(head.get("sha") or ""):
        return checks  # A stale run must not mark a newer PR commit as failed.
    conclusion = str(workflow_run.get("conclusion") or "").casefold()
    if conclusion not in FAILURES | SUCCESSES:
        return checks
    result = dict(checks)
    result["check_runs"] = list(checks.get("check_runs", [])) + [{
        "name": "CI workflow conclusion",
        "conclusion": conclusion,
        "status": "completed",
        "id": int(workflow_run.get("id") or 0),
        "started_at": workflow_run.get("run_started_at") or workflow_run.get("created_at") or "",
    }]
    return result


def assess_pr(pr, checks, status, now=None):
    now = now or datetime.now(timezone.utc)
    check_runs = checks.get("check_runs", [])
    statuses = status.get("statuses", [])
    health = evaluate_health(check_runs, statuses, status.get("state"), status.get("total_count", len(statuses)))
    updated = pr.get("updated_at")
    try:
        age = round((now - datetime.fromisoformat(updated.replace("Z", "+00:00"))).total_seconds() / 3600, 1) if updated else None
    except (TypeError, ValueError):
        age = None
    return {
        "number": pr["number"], "title": pr.get("title", ""), "url": pr.get("html_url"),
        "author": (pr.get("user") or {}).get("login"), "branch": (pr.get("head") or {}).get("ref"),
        "head_sha": (pr.get("head") or {}).get("sha"), "draft": bool(pr.get("draft")),
        "labels": [x["name"] for x in pr.get("labels", [])], "state": lifecycle(pr),
        "health": health, "readiness": readiness(pr, health), "status": readiness(pr, health),
        "checks": check_states(check_runs, statuses), "mergeable": pr.get("mergeable"), "mergeable_state": pr.get("mergeable_state") or pr.get("mergeStateStatus"),
        "updated_hours_ago": age, "stale_over_24h": age is not None and age >= 24,
    }


def build_report(rows, target, now=None):
    now = now or datetime.now(timezone.utc)
    target_row = next((row for row in rows if target is not None and row["number"] == target), None)
    failed = [row["number"] for row in rows if row["state"] == "OPEN" and row["health"] == "FAILED"]
    blocked = [row["number"] for row in rows if row["state"] == "OPEN" and row["readiness"] == "BLOCKED"]
    other_failed = [number for number in failed if number != target]
    if target is not None and target_row is None:
        raise RuntimeError(f"Target PR #{target} was not found")
    target_failed = bool(target_row and target_row["state"] == "OPEN" and target_row["readiness"] == "BLOCKED")
    return {
        "repository": REPO, "checked_at": now.isoformat(), "scope": "target" if target is not None else "global",
        "target_pr_number": target, "target_pr": target_row,
        "open_pull_requests": sum(row["state"] == "OPEN" for row in rows),
        "failed": len(failed), "failed_prs": failed, "other_failed_prs": other_failed, "blocked_prs": blocked,
        "in_progress": sum(row["health"] == "IN_PROGRESS" for row in rows),
        "checks_green": sum(row["health"] == "CHECKS_GREEN" for row in rows),
        "unknown": sum(row["health"] == "CHECKS_UNKNOWN" for row in rows),
        "stale_over_24h": sum(row["stale_over_24h"] for row in rows),
        "pull_requests": rows,
        "exit_code": 1 if (target_failed if target is not None else bool(blocked)) else 0,
        "limitations": [
            "Read-only monitoring; this script does not dispatch agents or assign tasks.",
            "PR events assess only their target PR; global failures are reported separately.",
            "Scheduled/global runs fail when any open PR has a failed check or a known merge blocker.",
            "Green CI is not independent code acceptance.",
        ],
    }


def _pages(path, field=None):
    page = 1
    out = []
    while True:
        separator = "&" if "?" in path else "?"
        result = api(f"{path}{separator}per_page=100&page={page}")
        batch = result if field is None else result.get(field, [])
        out.extend(batch)
        if len(batch) < 100:
            return out
        page += 1


def commit_status(sha):
    path = f"/repos/{REPO}/commits/{sha}/status?per_page=100"
    first = api(path)
    statuses = list(first.get("statuses", []))
    page = 2
    while len(statuses) >= (page - 1) * 100 and len(first.get("statuses", [])) == 100:
        batch = api(f"{path}&page={page}").get("statuses", [])
        statuses.extend(batch)
        if len(batch) < 100:
            break
        page += 1
    return {**first, "statuses": statuses}


def main():
    raw_target = os.environ.get("TARGET_PR_NUMBER", "").strip()
    target = int(raw_target) if raw_target else None
    global_error = None
    try:
        prs = _pages(f"/repos/{REPO}/pulls?state=open")
    except RuntimeError as exc:
        if target is None:
            raise
        global_error = str(exc)
        prs = []
    if target is not None and not any(pr["number"] == target for pr in prs):
        prs.append(api(f"/repos/{REPO}/pulls/{target}"))
    now = datetime.now(timezone.utc)
    workflow_run = {
        "id": os.environ.get("CI_WORKFLOW_RUN_ID", ""),
        "name": os.environ.get("CI_WORKFLOW_RUN_NAME", ""),
        "conclusion": os.environ.get("CI_WORKFLOW_RUN_CONCLUSION", ""),
        "head_sha": os.environ.get("CI_WORKFLOW_RUN_HEAD_SHA", ""),
        "event": os.environ.get("CI_WORKFLOW_RUN_EVENT", ""),
    }
    rows = []
    for pr in prs:
        try:
            sha = pr["head"]["sha"]
            status = commit_status(sha)
            checks = _pages(f"/repos/{REPO}/commits/{sha}/check-runs", "check_runs")
            check_data = {"check_runs": checks}
            if target is not None and target == pr["number"]:
                check_data = apply_ci_workflow_run(check_data, pr, workflow_run)
            rows.append(assess_pr(pr, check_data, status, now))
        except RuntimeError as exc:
            if target is None or target == pr["number"]:
                raise
            row = assess_pr(pr, {}, {}, now)
            row["error"] = str(exc)
            rows.append(row)
    result = build_report(rows, target, now)
    if global_error:
        result["global_scan_error"] = global_error
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return result["exit_code"]


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:
        print(f"::error::Supervisor watchdog failed: {exc}", file=sys.stderr)
        raise SystemExit(2)
