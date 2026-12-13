#!/usr/bin/env python3
"""Read-only watchdog for AI-authored pull requests."""
from __future__ import annotations
import json, os, sys, urllib.error, urllib.request
from datetime import datetime, timezone
API = "https://api.github.com"
TOKEN = os.environ["GITHUB_TOKEN"]
REPO = os.environ["GITHUB_REPOSITORY"]
SELF_CHECK_NAMES = ("TMS AI Agent Supervisor Watchdog", "Inspect open agent work")

def api(path):
    request = urllib.request.Request(API + path, headers={
        "Accept": "application/vnd.github+json",
        "Authorization": f"Bearer {TOKEN}",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "tms-ai-agent-supervisor",
    })
    try:
        with urllib.request.urlopen(request, timeout=25) as response:
            return json.load(response)
    except urllib.error.HTTPError as exc:
        detail = exc.read(500).decode("utf-8", "replace")
        raise RuntimeError(f"GitHub API {path} returned HTTP {exc.code}: {detail}") from exc

def is_self_check(name):
    return any(marker.casefold() in (name or "").casefold() for marker in SELF_CHECK_NAMES)

def latest_by(items, key, timestamp):
    """Keep the newest attempt for each check/status context, ignoring stale attempts."""
    latest = {}
    for item in items:
        name = item.get(key) or ""
        if not name:
            continue
        stamp = item.get(timestamp) or item.get("created_at") or ""
        if name not in latest or stamp > latest[name][0]:
            latest[name] = (stamp, item)
    return [entry[1] for entry in latest.values()]

def evaluate_health(check_runs, statuses, combined_state):
    # Exclude this watchdog job and its status context. Otherwise its own
    # in-progress/failure result makes every PR appear unhealthy.
    relevant_checks = [
        x for x in latest_by(check_runs, "name", "started_at")
        if not is_self_check(x.get("name"))
    ]
    relevant_statuses = [
        x for x in latest_by(statuses, "context", "updated_at")
        if not is_self_check(x.get("context"))
    ]
    states = [x.get("conclusion") or x.get("status") for x in relevant_checks]
    status_states = [x.get("state") for x in relevant_statuses]
    all_states = states + status_states
    if any(x in ("failure", "cancelled", "timed_out", "error") for x in all_states):
        return "FAILED"
    if any(x in ("queued", "in_progress", "pending", "waiting", "requested") for x in all_states):
        return "IN_PROGRESS"
    if all_states and all(x in ("success", "skipped", "neutral") for x in all_states):
        return "CHECKS_GREEN"
    if not all_states and combined_state == "success":
        return "CHECKS_GREEN"
    return "CHECKS_UNKNOWN"

def main():
    prs = api(f"/repos/{REPO}/pulls?state=open&per_page=100")
    now = datetime.now(timezone.utc)
    rows = []
    for pr in prs:
        sha = pr["head"]["sha"]
        status = api(f"/repos/{REPO}/commits/{sha}/status")
        checks = api(f"/repos/{REPO}/commits/{sha}/check-runs?per_page=100")
        health = evaluate_health(checks.get("check_runs", []), status.get("statuses", []), status.get("state", "pending"))
        age = round((now - datetime.fromisoformat(pr["updated_at"].replace("Z", "+00:00"))).total_seconds()/3600, 1)
        rows.append({
            "number": pr["number"], "title": pr["title"], "url": pr["html_url"],
            "author": pr["user"]["login"], "branch": pr["head"]["ref"], "head_sha": sha,
            "draft": pr["draft"], "labels": [x["name"] for x in pr.get("labels", [])],
            "health": health, "updated_hours_ago": age, "stale_over_24h": age >= 24,
        })
    result = {
        "repository": REPO, "checked_at": now.isoformat(), "open_pull_requests": len(rows),
        "failed": sum(x["health"] == "FAILED" for x in rows),
        "in_progress": sum(x["health"] == "IN_PROGRESS" for x in rows),
        "checks_green": sum(x["health"] == "CHECKS_GREEN" for x in rows),
        "unknown": sum(x["health"] == "CHECKS_UNKNOWN" for x in rows),
        "stale_over_24h": sum(x["stale_over_24h"] for x in rows),
        "pull_requests": rows,
        "limitations": [
            "Read-only monitoring; this script does not dispatch agents or assign tasks.",
            "Arena needs a documented API/app integration before automated dispatch.",
            "Copilot dispatch requires a verified GitHub-supported mechanism and repository entitlement.",
            "Green CI is not independent code acceptance.",
        ],
    }
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 1 if result["failed"] else 0

if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:
        print(f"::error::Supervisor watchdog failed: {exc}", file=sys.stderr)
        raise SystemExit(2)
