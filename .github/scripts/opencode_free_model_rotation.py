#!/usr/bin/env python3
"""Bounded OpenCode Console free-model rotation for TMS coding tasks."""
from __future__ import annotations
import os, signal, subprocess, sys, time
from pathlib import Path
from typing import Callable

# Official OpenCode Console free catalog; Jev 1.13 is a decision model, not a coding chat model.
# Priority is a provisional coding-first order, not a measured benchmark ranking.
FREE_MODEL_PRIORITY = (
    "opencode/deepseek-v4.1-flash-free",
    "opencode/mimo-v2.6-flash-free",
    "opencode/hy4-flash-free",
    "opencode/nemotron-3.5-lightning-free",
    "opencode/big-pickle",
    "opencode/tidepool-alpha-free",
    "opencode/flint-v1.1-free",
    "opencode/iceman-free",
    "opencode/muse-ember-1.1-free",
    "opencode/subq-savant-1.4-free",
    "opencode/nemotron-3.5-super-vl-free",
)
DEFAULT_MODEL_TIMEOUT_SECONDS = 300

def _terminate_process_group(process: subprocess.Popen) -> None:
    try:
        os.killpg(process.pid, signal.SIGTERM)
    except ProcessLookupError:
        return
    try:
        process.wait(timeout=5)
    except subprocess.TimeoutExpired:
        try:
            os.killpg(process.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        process.wait(timeout=5)

def _write_summary(attempts: list[dict[str, object]], winner: str | None) -> None:
    target = os.environ.get("GITHUB_STEP_SUMMARY", "").strip()
    if not target:
        return
    lines = [
        "## OpenCode Free Model Rotation", "",
        f"**Model được chọn:** {winner or 'Không có model hoàn tất'}", "",
        "| Ưu tiên | Model | Kết quả | Thời gian (giây) |",
        "|---:|---|---|---:|",
    ]
    for attempt in attempts:
        lines.append(
            f"| {attempt['priority']} | {attempt['model']} | "
            f"{attempt['result']} | {attempt['elapsed']:.1f} |"
        )
    with open(target, "a", encoding="utf-8") as summary:
        summary.write("\n".join(lines) + "\n")

def workspace_has_changes() -> bool:
    tracked = subprocess.run(
        ["git", "diff", "--quiet"], check=False,
        stdout=subprocess.PIPE, stderr=subprocess.PIPE,
    )
    staged = subprocess.run(
        ["git", "diff", "--cached", "--quiet"], check=False,
        stdout=subprocess.PIPE, stderr=subprocess.PIPE,
    )
    for result in (tracked, staged):
        if result.returncode not in (0, 1):
            raise RuntimeError("Không kiểm tra được git diff để xác định patch.")
        if result.returncode == 1:
            return True

    untracked = subprocess.run(
        ["git", "ls-files", "--others", "--exclude-standard", "-z"],
        check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
    )
    generated = {
        "opencode.json", "agent-instructions.md", "task-context.md",
        "full-agent-task.md", "changed-files.txt", "pr-body.md",
    }
    paths = [path.decode("utf-8", "surrogateescape")
             for path in untracked.stdout.split(b"\\0") if path]
    return any(path not in generated for path in paths)


def run_rotation(task_file: Path, agent: str = "build",
                 model_timeout_seconds: int = DEFAULT_MODEL_TIMEOUT_SECONDS,
                 popen: Callable = subprocess.Popen,
                 require_changes: bool = True) -> int:
    if not os.environ.get("OPENCODE_API_KEY", "").strip():
        raise RuntimeError("Thiếu OPENCODE_API_KEY; không chuyển sang provider trả phí.")
    if not task_file.is_file():
        raise FileNotFoundError(f"Không tìm thấy task file: {task_file}")
    if model_timeout_seconds < 30:
        raise ValueError("Model timeout phải tối thiểu 30 giây.")
    task = task_file.read_text(encoding="utf-8").strip()
    if not task:
        raise ValueError("Task rỗng; dừng trước khi gọi model.")

    attempts: list[dict[str, object]] = []
    for index, model in enumerate(FREE_MODEL_PRIORITY, start=1):
        started = time.monotonic()
        print(f"[OpenCode rotation {index}/{len(FREE_MODEL_PRIORITY)}] Đang thử {model}; timeout {model_timeout_seconds}s.", flush=True)
        process = None
        try:
            process = popen(
                ["opencode", "run", "--standalone", "--agent", agent,
                 "--model", model, "--format", "json", task],
                env=os.environ.copy(), start_new_session=True,
            )
            return_code = process.wait(timeout=model_timeout_seconds)
            elapsed = time.monotonic() - started
            result = "Thành công" if return_code == 0 else f"Thất bại (exit {return_code})"
            attempts.append({"priority": index, "model": model, "result": result, "elapsed": elapsed})
            if return_code == 0 and (not require_changes or workspace_has_changes()):
                print(f"[OpenCode rotation] {model} hoàn tất sau {elapsed:.1f}s.", flush=True)
                _write_summary(attempts, model)
                return 0
            if return_code == 0:
                attempts[-1]["result"] = "Không tạo patch"
            print(f"[OpenCode rotation] {model} không hoàn tất patch; giữ nguyên phần code đã làm và chuyển model tiếp theo.", flush=True)
        except subprocess.TimeoutExpired:
            if process is not None:
                _terminate_process_group(process)
            elapsed = time.monotonic() - started
            attempts.append({"priority": index, "model": model, "result": "Timeout", "elapsed": elapsed})
            print(f"[OpenCode rotation] {model} timeout; đã dừng tiến trình và chuyển model tiếp theo.", flush=True)
        except Exception as error:
            elapsed = time.monotonic() - started
            attempts.append({"priority": index, "model": model, "result": f"Lỗi {type(error).__name__}", "elapsed": elapsed})
            print(f"[OpenCode rotation] {model} lỗi {type(error).__name__}; chuyển model tiếp theo.", flush=True)

    _write_summary(attempts, None)
    raise RuntimeError(
        f"Cả {len(FREE_MODEL_PRIORITY)} model OpenCode miễn phí đều không hoàn tất. "
        "Không tự chuyển sang Gemini, Arena, OpenRouter hoặc model trả phí."
    )

def main() -> int:
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--task-file", required=True, type=Path)
    parser.add_argument("--agent", default="build")
    parser.add_argument("--model-timeout", type=int, default=int(os.environ.get(
        "OPENCODE_MODEL_TIMEOUT_SECONDS", DEFAULT_MODEL_TIMEOUT_SECONDS)))
    parser.add_argument("--allow-no-changes", action="store_true",
                        help="Allow read-only smoke tasks to succeed without a git diff.")
    args = parser.parse_args()
    return run_rotation(args.task_file, args.agent, args.model_timeout,
                        require_changes=not args.allow_no_changes)

if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:
        print(f"OpenCode free rotation failed: {type(exc).__name__}: {exc}", file=sys.stderr)
        raise SystemExit(1)
