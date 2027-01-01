"""Bounded OpenCode Console free-model rotation for TMS coding tasks."""

import hashlib
import os
import re
import signal
import subprocess
import sys
import time
from pathlib import Path
from typing import Callable

# Fail-closed privacy allowlist for tasks that may contain proprietary TMS source.
# Only models whose current OpenCode Console privacy documentation explicitly
# states BOTH zero retention and no model training are eligible for source code.
# Re-check this upstream policy before adding any model:
# https://opencode.ai/docs/console/models/#privacy
PRIVACY_POLICY_ALLOWLIST = frozenset({
    "opencode/deepseek-v4.1-flash-free",
    "opencode/hy4-flash-free",
})
FREE_MODEL_PRIORITY = (
    "opencode/deepseek-v4.1-flash-free",
    "opencode/hy4-flash-free",
)
if not FREE_MODEL_PRIORITY or not set(FREE_MODEL_PRIORITY).issubset(PRIVACY_POLICY_ALLOWLIST):
    raise RuntimeError("Free model rotation contains a model without explicit zero-retention/no-training approval.")
DEFAULT_MODEL_TIMEOUT_SECONDS = 150
IGNORED_UNTRACKED = {
    "opencode.json", "agent-instructions.md", "task-context.md",
    "full-agent-task.md", "changed-files.txt", "pr-body.md",
}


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



class NonRetryableProviderError(RuntimeError):
    """Authentication or configuration errors must not be hidden by model rotation."""


def _is_quota_error(output: str) -> bool:
    lowered = output.casefold()
    return any(marker in lowered for marker in (
        "429", "rate limit", "quota exceeded", "resource exhausted",
        "too many requests", "insufficient quota", "billing hard limit",
        "usage limit exceeded",
    ))


class QuotaExhaustedError(RuntimeError):
    """Every allowed free model was blocked by a quota/rate limit."""


def _is_no_route_error(output: str) -> bool:
    lowered = output.casefold().replace("_", "-")
    return any(marker in lowered for marker in (
        "provider.no-route", "no route", "no available route",
        "model not found", "model unavailable", "model does not exist",
    ))


def _is_non_retryable_provider_error(output: str) -> bool:
    lowered = output.casefold()
    retryable = ("429", "rate limit", "quota exceeded", "resource exhausted", "too many requests")
    if any(marker in lowered for marker in retryable):
        return False
    hard_failures = (
        "401", "403", "unauthorized", "forbidden", "authentication failed",
        "invalid api key", "api key not valid", "missing api key",
        "permission denied", "access denied", "invalid configuration",
        "configuration error", "invalid base url", "invalid endpoint",
        "provider credentials",
    )
    return any(marker in lowered for marker in hard_failures)


def _safe_cli_output(output: str) -> str:
    output = re.sub(r"(?i)(authorization:\s*(?:bearer|basic)\s+)\S+", r"\1[REDACTED]", output)
    output = re.sub(r"(?i)((?:token|password|secret|api[_-]?key)\s*[=:]\s*)[^\s,;]+", r"\1[REDACTED]", output)
    output = re.sub(r"oc_sk_[A-Za-z0-9_-]{16,}", "[REDACTED_OPENCODE_KEY]", output)
    output = re.sub(r"gh[pousr]_[A-Za-z0-9_]{20,}", "[REDACTED_GITHUB_TOKEN]", output)
    output = re.sub(r"sb_secret_[A-Za-z0-9_-]{10,}", "[REDACTED_SUPABASE_SECRET]", output)
    output = re.sub(r"sk-[A-Za-z0-9_-]{20,}", "[REDACTED_API_KEY]", output)
    output = re.sub(r"AIza[0-9A-Za-z_-]{30,}", "[REDACTED_GEMINI_KEY]", output)
    return output[-12000:]

def _write_summary(
    attempts: list[dict[str, object]],
    winner: str | None,
    require_changes: bool = True,
) -> None:
    target = os.environ.get("GITHUB_STEP_SUMMARY", "").strip()
    if not target:
        return
    if require_changes:
        outcome = f"Model tạo thay đổi mới: {winner}" if winner else "Không có model được xác minh tạo patch mới"
    else:
        completed_models = [
            str(attempt["model"]) for attempt in attempts
            if attempt["result"] == "Smoke test chỉ đọc thành công"
        ]
        if winner:
            outcome = f"Model hoàn thành smoke test chỉ đọc: {winner}"
        elif completed_models:
            outcome = f"Model hoàn thành smoke test chỉ đọc: {', '.join(completed_models)}"
        else:
            outcome = "Không có model hoàn thành smoke test chỉ đọc"
    lines = [
        "## OpenCode Free Model Rotation", "",
        f"**Kết quả:** {outcome}", "",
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
        ["git", "diff", "HEAD", "--quiet"], check=False,
        stdout=subprocess.PIPE, stderr=subprocess.PIPE,
    )
    if tracked.returncode not in (0, 1):
        raise RuntimeError("Không kiểm tra được git diff để xác định patch.")
    untracked = subprocess.run(
        ["git", "ls-files", "--others", "--exclude-standard", "-z"],
        check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
    )
    paths = [
        path.decode("utf-8", "surrogateescape")
        for path in untracked.stdout.split(b"\0") if path
    ]
    return tracked.returncode == 1 or any(path not in IGNORED_UNTRACKED for path in paths)


def _workspace_fingerprint() -> str:
    """Hash all proposed changes, including staged, unstaged and untracked file contents."""
    digest = hashlib.sha256()
    diff = subprocess.run(
        ["git", "diff", "HEAD", "--binary"],
        check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
    )
    digest.update(diff.stdout)
    untracked = subprocess.run(
        ["git", "ls-files", "--others", "--exclude-standard", "-z"],
        check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
    )
    paths = sorted(
        path.decode("utf-8", "surrogateescape")
        for path in untracked.stdout.split(b"\0")
        if path and path.decode("utf-8", "surrogateescape") not in IGNORED_UNTRACKED
    )
    for name in paths:
        path = Path(name)
        digest.update(name.encode("utf-8", "surrogateescape"))
        if path.is_file() and not path.is_symlink():
            digest.update(path.read_bytes())
        elif path.is_symlink():
            digest.update(os.readlink(path).encode("utf-8", "surrogateescape"))
        else:
            digest.update(b"<non-regular-file>")
    return digest.hexdigest()


def run_rotation(task_file: Path, agent: str = "build",
                 model_timeout_seconds: int = DEFAULT_MODEL_TIMEOUT_SECONDS,
                 popen: Callable = subprocess.Popen,
                 require_changes: bool = True,
                 verify_all_models: bool = False) -> int:
    if verify_all_models and require_changes:
        raise ValueError("--verify-all-models chỉ được dùng với tác vụ chỉ đọc (--allow-no-changes).")
    if not (os.environ.get("OPENCODE_API_KEY", "").strip() or os.environ.get("TMS_OPENCODE_TOKEN", "").strip()):
        raise RuntimeError("Thiếu OPENCODE_API_KEY hoặc TMS_OPENCODE_TOKEN; không chuyển sang provider trả phí.")
    if not task_file.is_file():
        raise FileNotFoundError(f"Không tìm thấy task file: {task_file}")
    if model_timeout_seconds < 30:
        raise ValueError("Model timeout phải tối thiểu 30 giây.")
    task = task_file.read_text(encoding="utf-8").strip()
    if not task:
        raise ValueError("Task rỗng; dừng trước khi gọi model.")

    attempts: list[dict[str, object]] = []
    quota_failures = 0
    no_route_failures = 0
    for index, model in enumerate(FREE_MODEL_PRIORITY, start=1):
        started = time.monotonic()
        print(
            f"[OpenCode rotation {index}/{len(FREE_MODEL_PRIORITY)}] "
            f"Đang thử {model}; timeout {model_timeout_seconds}s.",
            flush=True,
        )
        process = None
        try:
            # Snapshot immediately before this model. A stale patch from a previous
            # attempt must never be attributed to the current model.
            before = _workspace_fingerprint() if require_changes else None
            process = popen(
                ["opencode", "run", "--standalone", "--agent", agent,
                 "--model", model, "--format", "json", task],
                env={key: os.environ[key] for key in ("PATH", "HOME", "OPENCODE_API_KEY", "TMS_OPENCODE_TOKEN", "CI", "TERM", "TMPDIR", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME", "NO_COLOR") if key in os.environ}, start_new_session=True,
                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
            )
            output, _ = process.communicate(timeout=model_timeout_seconds)
            output = output or ""
            # Provider output may contain proprietary source, prompts, or personal data.
            # Use it only in-memory for classification; never emit response bodies to CI logs.
            return_code = process.returncode
            elapsed = time.monotonic() - started
            if _is_non_retryable_provider_error(output):
                attempts.append({
                    "priority": index, "model": model,
                    "result": "Dừng: lỗi xác thực/cấu hình", "elapsed": elapsed,
                })
                _write_summary(attempts, None, require_changes)
                raise NonRetryableProviderError(
                    "OpenCode gặp lỗi xác thực/quyền/cấu hình; dừng xoay model để không che lỗi gốc."
                )
            is_quota = return_code != 0 and _is_quota_error(output)
            is_no_route = return_code != 0 and _is_no_route_error(output)
            if is_quota:
                quota_failures += 1
            if is_no_route:
                no_route_failures += 1
            result = ("BLOCKED_QUOTA" if is_quota else "BLOCKED_NO_ROUTE" if is_no_route else "Lỗi tiến trình") if return_code else "Đã chạy; đang xác minh patch"
            attempt = {"priority": index, "model": model, "result": result, "elapsed": elapsed}
            attempts.append(attempt)
            if return_code == 0:
                after = _workspace_fingerprint() if require_changes else before
                created_new_patch = (
                    not require_changes
                    or (after != before and workspace_has_changes())
                )
                if created_new_patch:
                    attempt["result"] = "Tạo thay đổi mới" if require_changes else "Smoke test chỉ đọc thành công"
                    if require_changes:
                        message = f"{model} tạo thay đổi mới sau {elapsed:.1f}s."
                    else:
                        message = f"{model} hoàn thành smoke test chỉ đọc sau {elapsed:.1f}s."
                    print(f"[OpenCode rotation] {message}", flush=True)
                    if verify_all_models:
                        continue
                    _write_summary(attempts, model, require_changes)
                    return 0
                attempt["result"] = "Không tạo thay đổi mới"
            else:
                attempt["result"] = "BLOCKED_QUOTA" if is_quota else "BLOCKED_NO_ROUTE" if is_no_route else f"Thất bại (exit {return_code})"
            print(
                f"[OpenCode rotation] {model}: {attempt['result']}; "
                "giữ patch trước đó và chuyển model tiếp theo.",
                flush=True,
            )
        except subprocess.TimeoutExpired:
            if process is not None:
                try:
                    _terminate_process_group(process)
                except Exception as termination_error:
                    print(
                        f"[OpenCode rotation] Không dừng được process group: {type(termination_error).__name__}.",
                        flush=True,
                    )
            elapsed = time.monotonic() - started
            attempts.append({"priority": index, "model": model, "result": "Timeout", "elapsed": elapsed})
            print(f"[OpenCode rotation] {model} timeout; đã dừng tiến trình.", flush=True)
        except NonRetryableProviderError:
            raise
        except (FileNotFoundError, PermissionError) as error:
            elapsed = time.monotonic() - started
            attempts.append({
                "priority": index, "model": model,
                "result": f"Dừng: {type(error).__name__}", "elapsed": elapsed,
            })
            _write_summary(attempts, None, require_changes)
            raise RuntimeError(
                f"Không khởi chạy được OpenCode CLI ({type(error).__name__}); không xoay model."
            ) from error
        except Exception as error:
            elapsed = time.monotonic() - started
            attempts.append({
                "priority": index, "model": model,
                "result": f"Lỗi {type(error).__name__}", "elapsed": elapsed,
            })
            print(
                f"[OpenCode rotation] {model} lỗi {type(error).__name__}; "
                "chuyển model tiếp theo.",
                flush=True,
            )

    if verify_all_models:
        verified_models = [
            str(attempt["model"]) for attempt in attempts
            if attempt["result"] == "Smoke test chỉ đọc thành công"
        ]
        if len(verified_models) == len(FREE_MODEL_PRIORITY):
            _write_summary(attempts, ", ".join(verified_models), require_changes=False)
            print(
                f"[OpenCode rotation] Đã xác minh runtime chỉ đọc thành công "
                f"toàn bộ {len(verified_models)} model miễn phí được duyệt.",
                flush=True,
            )
            return 0
    _write_summary(attempts, None, require_changes)
    if no_route_failures == len(attempts) and no_route_failures > 0:
        raise RuntimeError(
            f"BLOCKED_NO_ROUTE: cả {no_route_failures} lượt model đều không có route khả dụng. "
            "Kiểm tra catalog/quyền truy cập model OpenCode; không chuyển sang provider trả phí."
        )
    if quota_failures == len(attempts) and quota_failures > 0:
        raise QuotaExhaustedError(
            f"BLOCKED_QUOTA: cả {quota_failures} lượt model miễn phí đều bị giới hạn quota/rate limit. "
            "Dừng giao việc; không chuyển sang model trả phí."
        )
    provider_blocked = quota_failures + no_route_failures
    if provider_blocked == len(attempts) and provider_blocked > 0:
        raise RuntimeError(
            f"BLOCKED_PROVIDER_LIMIT: {quota_failures} model bị quota/rate limit, "
            f"{no_route_failures} model không có route khả dụng. "
            "Danh mục miễn phí hiện không có model khả dụng để chạy; "
            "không chuyển sang provider hoặc model trả phí."
        )
    if verify_all_models:
        failed_models = [
            str(attempt["model"]) for attempt in attempts
            if attempt["result"] != "Smoke test chỉ đọc thành công"
        ]
        raise RuntimeError(
            "Smoke test runtime chỉ đọc chưa đạt trên: "
            + ", ".join(failed_models)
            + ". Không chuyển sang provider hoặc model trả phí."
        )
    raise RuntimeError(
        f"Cả {len(FREE_MODEL_PRIORITY)} model OpenCode miễn phí đều không tạo được "
        "patch mới có thể xác minh. Patch dở vẫn được giữ trong workspace để điều tra; "
        "không tự chuyển sang Gemini hoặc model trả phí."
    )


def main() -> int:
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--task-file", required=True, type=Path)
    parser.add_argument("--agent", default="build")
    parser.add_argument("--model-timeout", type=int, default=int(os.environ.get(
        "OPENCODE_MODEL_TIMEOUT_SECONDS", DEFAULT_MODEL_TIMEOUT_SECONDS)))
    parser.add_argument(
        "--allow-no-changes", action="store_true",
        help="Allow read-only smoke tasks to succeed without a workspace change.",
    )
    parser.add_argument(
        "--verify-all-models", action="store_true",
        help="Run every privacy-approved free model once; only valid for read-only smoke tasks.",
    )
    args = parser.parse_args()
    return run_rotation(
        args.task_file, args.agent, args.model_timeout,
        require_changes=not args.allow_no_changes,
        verify_all_models=args.verify_all_models,
    )


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:
        print(f"OpenCode free rotation failed: {type(exc).__name__}: {exc}", file=sys.stderr)
        raise SystemExit(1)
