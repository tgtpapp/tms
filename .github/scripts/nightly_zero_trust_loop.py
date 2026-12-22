#!/usr/bin/env python3
"""Run resumable TMS Zero Trust implementation iterations until 05:00 Vietnam time."""
from __future__ import annotations

import datetime as dt
import os
import subprocess
import sys
import tempfile
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[2]
ROTATION = ROOT / ".github/scripts/opencode_free_model_rotation.py"
STATUS = ROOT / ".tms/zero-trust-implementation-status.md"
TASK = """You are the autonomous TMS Zero Trust implementation engineer, explicitly authorized by the project owner to implement CLAUDE.md section 25 during the nightly window.

Read CLAUDE.md section 25 and the current codebase. Resume from .tms/zero-trust-implementation-status.md. Implement the next highest-priority incomplete security slice in real application code, database policies/migrations, API/server enforcement, tests, or observability. Do not merely rewrite documentation. Work incrementally; preserve all completed work and update the status file with exact files changed, tests actually run, evidence, remaining risks, and statuses NOT STARTED / IN PROGRESS / VERIFIED / BLOCKED.

Priorities: server-side authentication/authorization; strict tenant isolation across database/API/storage/cache/realtime/jobs/AI/export; IDOR/BOLA and anti-scraping controls; secrets and encryption boundaries; abuse detection and audit integrity; incident containment; clean backup/recovery verification. Inspect existing architecture before changing it. Reuse existing patterns and avoid duplicate systems.

Run the most relevant tests and static checks for each slice. Never weaken or delete tests, disable security controls, invent passing results, or mark VERIFIED without actual evidence. If a safe implementation requires an unavailable credential, owner-only approval, production action, or external service, document the blocker and continue with another independent safe slice.

Safety boundary: no production deployment, no production database mutation, no production data access, no secrets/credential reading or printing, no destructive operation, no broad outage, no automatic merge. Creating code and unapplied migration files is allowed; applying production migrations is not. Do not edit .github/workflows/**, CLAUDE.md, AGENTS.md, lockfiles, or this orchestration script. Do not use Gemini, Arena, OpenRouter, or paid models; use only the existing 11-model OpenCode free rotation. Do not push or create PRs yourself; the trusted workflow handles checkpoint publication.

For this iteration, implement one meaningful, self-contained slice and update the status file. If all implementable section-25 requirements have been completed and independently verified, write exactly this marker on its own line in the status file: ALL_SCOPE_COMPLETE: VERIFIED. Otherwise leave the marker absent and state the next concrete task.
"""

def deadline_for_today(now: dt.datetime) -> dt.datetime:
    local = now.astimezone(ZoneInfo("Asia/Ho_Chi_Minh"))
    return local.replace(hour=5, minute=0, second=0, microsecond=0)

def main() -> int:
    if not os.environ.get("OPENCODE_API_KEY", "").strip():
        print("Thiếu OPENCODE_API_KEY; dừng, không fallback sang model khác.", file=sys.stderr)
        return 2

    now = dt.datetime.now(ZoneInfo("Asia/Ho_Chi_Minh"))
    deadline = deadline_for_today(now)
    if now >= deadline:
        print("Workflow khởi chạy sau 05:00 giờ Việt Nam; bỏ qua lượt chạy hôm nay.")
        return 0

    STATUS.parent.mkdir(parents=True, exist_ok=True)
    if not STATUS.exists():
        STATUS.write_text(
            "# TMS Zero Trust implementation status\n\n"
            "Overall: IN PROGRESS\n\n"
            "Chỉ đánh dấu VERIFIED khi có bằng chứng kiểm thử thực tế.\n",
            encoding="utf-8",
        )

    iteration = 0
    last_feedback = ""
    while dt.datetime.now(ZoneInfo("Asia/Ho_Chi_Minh")) < deadline:
        current = STATUS.read_text(encoding="utf-8")
        if "ALL_SCOPE_COMPLETE: VERIFIED" in current:
            print("Mục 25 đã được đánh dấu hoàn tất có bằng chứng; kết thúc sớm.")
            return 0

        remaining = int((deadline - dt.datetime.now(ZoneInfo("Asia/Ho_Chi_Minh"))).total_seconds())
        if remaining < 60:
            break
        iteration += 1
        feedback_for_task = last_feedback
        last_feedback = ""
        with tempfile.NamedTemporaryFile("w", encoding="utf-8", suffix=".md", delete=False) as task_file:
            task_path = Path(task_file.name)
            task_file.write(TASK + f"\n\nIteration: {iteration}\nRemaining window seconds: {remaining}\n")
            task_file.write(f"Repository root: {ROOT}\nProgress file: {STATUS}\n")
            task_file.write("\nCurrent progress:\n" + current)
            if feedback_for_task:
                task_file.write("\nPrevious verification feedback (fix this before moving on):\n" + feedback_for_task + "\n")
        timeout = min(300, remaining)
        print(f"Nightly Zero Trust iteration {iteration}; còn {remaining // 60} phút.", flush=True)
        try:
            result = subprocess.run(
                [sys.executable, str(ROTATION), "--task-file", str(task_path),
                 "--agent", "build", "--model-timeout", str(max(30, timeout))],
                cwd=ROOT, env=os.environ.copy(), timeout=remaining,
                check=False,
            )
        finally:
            task_path.unlink(missing_ok=True)

        if result.returncode != 0:
            print("Model rotation không tạo được một lát sửa an toàn; dừng lượt chạy để tránh lặp vô hạn.", file=sys.stderr)
            return result.returncode

        # The next iteration must see a checkpointed patch; the workflow publishes it at job end.
        status = STATUS.read_text(encoding="utf-8") if STATUS.exists() else ""
        if "ALL_SCOPE_COMPLETE: VERIFIED" in status:
            print("Agent báo hoàn tất; workflow sẽ giữ lại bằng chứng và PR để review.")
            return 0

        diff_lines = subprocess.run(["git", "status", "--porcelain", "--untracked-files=all"], cwd=ROOT,
                                    capture_output=True, text=True, check=True).stdout.splitlines()
        diff_lines = [line for line in diff_lines if line[3:] != "opencode.json"]
        if not diff_lines:
            print("Không có thay đổi mới; dừng thay vì tiêu tốn vòng lặp vô ích.", file=sys.stderr)
            return 3

        # Commit a checkpoint before starting the next bounded model iteration.
        protected_prefixes = (".github/workflows/",)
        protected_names = {"CLAUDE.md", "AGENTS.md", "opencode.json"}
        paths = [line[3:] for line in diff_lines if len(line) > 3]
        for path in paths:
            if path in protected_names or path.startswith(protected_prefixes) or path.endswith((".env", ".pem", ".key")) or ".env." in path:
                print(f"Agent touched protected path: {path}", file=sys.stderr)
                return 4
        check = subprocess.run(["git", "diff", "--check"], cwd=ROOT,
                               capture_output=True, text=True, check=False)
        if check.returncode != 0:
            last_feedback = "git diff --check thất bại:\\n" + check.stdout + check.stderr
            continue
        if any(path.startswith("web/") for path in paths):
            checks = []
            for command in (["npm", "run", "check"], ["npm", "run", "test:unit", "--if-present"]):
                result = subprocess.run(command, cwd=ROOT / "web", capture_output=True,
                                        text=True, check=False)
                checks.append("$ " + " ".join(command) + "\\n" + result.stdout[-8000:] + result.stderr[-8000:])
                if result.returncode != 0:
                    last_feedback = "Kiểm thử ứng dụng thất bại; hãy sửa nguyên nhân, không hạ chuẩn test:\\n" + "\\n".join(checks)
                    break
            if last_feedback:
                continue
        subprocess.run(["git", "add", "-A", "--", ".", ":!opencode.json"], cwd=ROOT, check=True)
        subprocess.run(["git", "diff", "--cached", "--check"], cwd=ROOT, check=True)
        subprocess.run(["git", "-c", "user.name=github-actions[bot]",
                        "-c", "user.email=41898282+github-actions[bot]@users.noreply.github.com",
                        "commit", "-m", f"security: nightly zero-trust implementation checkpoint {iteration}"],
                       cwd=ROOT, check=True)
    if last_feedback:
        print("Đã hết khung giờ nhưng còn kiểm thử chưa đạt; không xuất bản checkpoint chưa xác minh.", file=sys.stderr)
        return 5
    print("Đã hết khung giờ 00:00–05:00; checkpoint được giữ để tiếp tục đêm sau.")
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
