#!/usr/bin/env python3
"""Build trustworthy CI repair evidence from logs or retained job metadata.

Raw logs are preferred. If GitHub no longer serves the log archive, failed job
and step summaries are a bounded fallback. Missing both is a hard error: never
feed a generic placeholder to the repair agent as if it were failure evidence.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

FAILED = {"failure", "timed_out", "startup_failure", "action_required"}


def build_evidence(
    jobs_payload: dict[str, Any] | list[dict[str, Any]],
    log_text: str,
    run_id: str,
    repository: str,
    log_error: str = "",
) -> tuple[str, str]:
    if log_text.strip():
        return log_text[-120000:], "logs"

    if isinstance(jobs_payload, list):
        # gh api --paginate --slurp returns one jobs page per array item.
        if jobs_payload and all(isinstance(page, dict) and "jobs" in page for page in jobs_payload):
            jobs = [job for page in jobs_payload for job in (page.get("jobs") or [])]
        else:
            jobs = jobs_payload
    else:
        jobs = jobs_payload.get("jobs", [])
    failed = [job for job in jobs if job.get("conclusion") in FAILED]
    if not failed:
        raise ValueError(
            "CI log archive unavailable and GitHub returned no failed-job metadata; "
            "refusing to start repair without concrete failure evidence."
        )

    lines = [
        f"CI run: https://github.com/{repository}/actions/runs/{run_id}",
        "EVIDENCE MODE: JOB METADATA FALLBACK (raw logs unavailable; not full log evidence).",
        f"Original log retrieval error: {(log_error or 'not supplied')[:1000]}",
        "",
    ]
    for job in failed:
        lines.extend([
            f"FAILED JOB: {str(job.get('name') or 'unnamed')[:500]}",
            f"JOB ID: {job.get('id', 'unknown')} | CONCLUSION: {job.get('conclusion')}",
            f"JOB URL: {job.get('html_url') or 'unavailable'}",
            "FAILED STEPS:",
        ])
        steps = [
            step for step in (job.get("steps") or [])
            if step.get("conclusion") in FAILED
        ]
        if not steps:
            lines.append("- GitHub retained no failed-step summary for this job.")
        for step in steps:
            name = str(step.get("name") or "unnamed")[:500]
            lines.append(
                f"- {name} | conclusion={step.get('conclusion')} | "
                f"step_number={step.get('number', 'unknown')}"
            )
        lines.append("")
    return "\n".join(lines)[:40000], "job_metadata_fallback"


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--jobs", required=True)
    parser.add_argument("--log", required=True)
    parser.add_argument("--log-error", default="")
    parser.add_argument("--run-id", required=True)
    parser.add_argument("--repository", required=True)
    parser.add_argument("--output", required=True)
    parser.add_argument("--mode-file", required=True)
    args = parser.parse_args()

    payload = json.loads(Path(args.jobs).read_text(encoding="utf-8"))
    log_text = Path(args.log).read_text(encoding="utf-8", errors="replace")
    log_error = (
        Path(args.log_error).read_text(encoding="utf-8", errors="replace")
        if args.log_error else ""
    )
    evidence, mode = build_evidence(
        payload, log_text, args.run_id, args.repository, log_error
    )
    Path(args.output).write_text(evidence, encoding="utf-8")
    Path(args.mode_file).write_text(mode, encoding="utf-8")


if __name__ == "__main__":
    main()
