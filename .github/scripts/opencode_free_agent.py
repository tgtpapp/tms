#!/usr/bin/env python3
"""Run the TMS OpenCode coding agent using only verified free OpenCode models.

The runner keeps the current Git branch and working tree, rotates to the next
free model only for quota/rate-limit/temporary failures, preserves a checkpoint
outside the repository, and never falls back to Arena, OpenRouter, Gemini, or a
paid model.
"""
from __future__ import annotations

import argparse
import dataclasses
import datetime as dt
import errno
import fcntl
import hashlib
import json
import math
import os
import re
import signal
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Any, Callable, Mapping, Sequence

CHECKPOINT_SCHEMA_VERSION = 1
DEFAULT_CONFIG_PATH = Path(__file__).with_name("opencode_free_models.json")
DEFAULT_AGENT = "build"
DEFAULT_ATTEMPT_TIMEOUT_SECONDS = 480
MIN_ATTEMPT_TIMEOUT_SECONDS = 1
MAX_ATTEMPT_TIMEOUT_SECONDS = 1200
DEFAULT_MAX_TOTAL_ATTEMPTS = 3
MAX_TOTAL_ATTEMPTS_CAP = 10
DEFAULT_MAX_SWITCHES = 2
DEFAULT_QUOTA_COOLDOWN_SECONDS = 900
DEFAULT_TEMPORARY_COOLDOWN_SECONDS = 300
MAX_COOLDOWN_SECONDS = 86400
MAX_PATCH_CHARS = 200_000
PROMPT_PATCH_CHARS = 12_000

FREE_MODEL_ID_PATTERN = re.compile(r"^opencode/[a-z0-9][a-z0-9._-]*-free$")
FORBIDDEN_MODEL_PARTS = ("arena", "openrouter", "gemini")
ALLOWED_DATA_POLICY = "zero-retention"
OFFICIAL_SOURCE_PREFIX = "https://opencode.ai/"

AUTH_CONFIG_PATTERNS = (
    r"\b401\b",
    r"\b403\b",
    r"unauthori[sz]ed",
    r"invalid[ _-]?(?:api[ _-]?)?key",
    r"api[ _-]?key[ _-]?(?:invalid|missing|required)",
    r"missing[ _-]?(?:opencode[ _-]?)?api[ _-]?key",
    r"\bauthentication\b",
    r"permission denied",
    r"\bforbidden\b",
    r"model[ _-]?(?:id)?[ _-]?(?:not found|unknown|unsupported|invalid)",
    r"unknown model",
    r"unsupported model",
    r"invalid configuration",
    r"configuration error",
    r"not configured",
    r"missing required",
    r"opencode_api_key",
)
QUOTA_PATTERNS = (
    r"\b429\b",
    r"resource[_ -]?exhausted",
    r"\bquota\b",
    r"insufficient[_ -]?quota",
    r"rate[ _-]?limit",
    r"too many requests",
    r"usage limit",
    r"limit (?:reached|exceeded)",
    r"tokens? (?:exhausted|limit|quota)",
    r"(?:out of|exhausted)[ _-]+(?:tokens|credits|quota)",
    r"credits? (?:exhausted|depleted)",
    r"context length",
)
TEMPORARY_PATTERNS = (
    r"\b(?:500|502|503|504|529)\b",
    r"service unavailable",
    r"temporarily unavailable",
    r"temporarily (?:overloaded|unavailable)",
    r"\bunavailable\b",
    r"\boverloaded\b",
    r"timed?[ _-]?out",
    r"\btimeout\b",
    r"connection (?:reset|refused|closed)",
    r"network error",
    r"try again later",
    r"upstream (?:error|unavailable)",
)

_SECRET_REPLACEMENTS = (
    (re.compile(r"(?i)\bBearer\s+[A-Za-z0-9._~+/=-]+"), "Bearer [REDACTED]"),
    (re.compile(r"\bsk-[A-Za-z0-9_-]{6,}\b"), "[REDACTED]"),
    (re.compile(r"\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{10,}\b"), "[REDACTED]"),
    (
        re.compile(r"(?i)\b(api[_-]?key|token|secret|password|authorization)\s*[:=]\s*[^\s,;]+"),
        r"\1=[REDACTED]",
    ),
    (re.compile(r"\b[A-Fa-f0-9]{32,}\b"), "[REDACTED]"),
)


class ConfigurationError(RuntimeError):
    """The free-model allowlist or runner configuration is invalid."""


class MissingCredentialError(ConfigurationError):
    """OPENCODE_API_KEY is absent; fail closed without another provider."""


class WorkspaceLockError(RuntimeError):
    """Another coding agent is already editing this workspace."""


@dataclasses.dataclass(frozen=True)
class FreeModel:
    id: str
    provider: str
    label: str
    source: str
    data_policy: str


@dataclasses.dataclass(frozen=True)
class FailureInfo:
    category: str
    fallbackable: bool
    retry_after_seconds: int | None
    message: str


@dataclasses.dataclass(frozen=True)
class AttemptResult:
    exit_code: int
    stdout: str = ""
    stderr: str = ""
    timed_out: bool = False
    duration_seconds: float = 0.0


@dataclasses.dataclass(frozen=True)
class ActivitySnapshot:
    branch: str
    head: str
    changed_files: tuple[str, ...]
    untracked_files: tuple[str, ...]
    diff_stat: str
    patch: str
    patch_sha256: str


@dataclasses.dataclass(frozen=True)
class RunResult:
    exit_code: int
    status: str
    message: str
    model: str | None = None
    checkpoint_path: str | None = None


Runner = Callable[..., AttemptResult]


def sanitize_text(value: Any, limit: int = 300) -> str:
    """Return one short log-safe line with credential-looking values redacted."""
    text = " ".join(str(value or "").split())
    for pattern, replacement in _SECRET_REPLACEMENTS:
        text = pattern.sub(replacement, text)
    if limit > 0 and len(text) > limit:
        text = text[: max(0, limit - 1)].rstrip() + "…"
    return text


def _now_iso(timestamp: float | None = None) -> str:
    value = time.time() if timestamp is None else timestamp
    return dt.datetime.fromtimestamp(value, tz=dt.timezone.utc).isoformat()


def _validate_model_entry(raw: Any) -> FreeModel:
    if not isinstance(raw, Mapping):
        raise ConfigurationError("Mỗi model miễn phí phải là một đối tượng JSON.")
    model_id = raw.get("id")
    if not isinstance(model_id, str) or not model_id.strip():
        raise ConfigurationError("Model miễn phí thiếu trường id.")
    model_id = model_id.strip()
    lowered_id = model_id.lower()
    if any(part in lowered_id for part in FORBIDDEN_MODEL_PARTS):
        raise ConfigurationError(f"Model bị cấm trong coding-agent miễn phí: {model_id}")
    if not FREE_MODEL_ID_PATTERN.fullmatch(model_id):
        raise ConfigurationError(
            f"Model phải có dạng opencode/<ten>-free đã xác minh: {model_id}"
        )
    if raw.get("provider") != "opencode":
        raise ConfigurationError(f"Chỉ chấp nhận provider opencode: {model_id}")
    for flag in ("free", "coding", "verified"):
        if raw.get(flag) is not True:
            raise ConfigurationError(f"Model {model_id} thiếu xác minh {flag}=true.")
    data_policy = raw.get("data_policy")
    if data_policy != ALLOWED_DATA_POLICY:
        raise ConfigurationError(f"Model {model_id} không đạt chính sách {ALLOWED_DATA_POLICY}.")
    source = raw.get("source")
    if not isinstance(source, str) or not source.startswith(OFFICIAL_SOURCE_PREFIX):
        raise ConfigurationError(f"Model {model_id} phải dẫn nguồn chính thức opencode.ai.")
    label = raw.get("label") if isinstance(raw.get("label"), str) else model_id
    return FreeModel(
        id=model_id,
        provider="opencode",
        label=label.strip() or model_id,
        source=source,
        data_policy=data_policy,
    )


def load_models(
    config_path: str | Path = DEFAULT_CONFIG_PATH,
    catalog_path: str | Path | None = None,
) -> tuple[FreeModel, ...]:
    """Load the allowlist and optionally append entries verified from a catalog snapshot."""
    config_file = Path(config_path)
    try:
        config_data = json.loads(config_file.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise ConfigurationError(f"Không đọc được cấu hình model miễn phí: {config_file.name}") from exc
    if not isinstance(config_data, Mapping) or config_data.get("schema_version") != 1:
        raise ConfigurationError("Cấu hình model miễn phí phải có schema_version=1.")
    raw_models = config_data.get("models")
    if not isinstance(raw_models, list):
        raise ConfigurationError("Cấu hình model miễn phí phải có mảng models.")

    models: list[FreeModel] = []
    seen: set[str] = set()
    for raw in raw_models:
        model = _validate_model_entry(raw)
        enabled = raw.get("enabled", True)
        if not isinstance(enabled, bool):
            raise ConfigurationError(f"Trường enabled của {model.id} phải là boolean.")
        if not enabled:
            continue
        if model.id in seen:
            raise ConfigurationError(f"Trùng model miễn phí trong allowlist: {model.id}")
        seen.add(model.id)
        models.append(model)

    if catalog_path:
        catalog_file = Path(catalog_path)
        try:
            catalog_data = json.loads(catalog_file.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as exc:
            raise ConfigurationError("Không đọc được catalog miễn phí đã cung cấp.") from exc
        entries = catalog_data.get("models") if isinstance(catalog_data, Mapping) else catalog_data
        if not isinstance(entries, list):
            raise ConfigurationError("Catalog miễn phí phải là mảng hoặc có trường models.")
        for raw in entries:
            if not isinstance(raw, Mapping) or raw.get("enabled", True) is not True:
                continue
            try:
                model = _validate_model_entry(raw)
            except ConfigurationError:
                # Unverified/free-policy-mismatched/paid catalog entries are ignored,
                # never added to the coding allowlist.
                continue
            if model.id not in seen:
                seen.add(model.id)
                models.append(model)

    if not models:
        raise ConfigurationError("Không có model miễn phí OpenCode nào đã xác minh và bật.")
    return tuple(models)


def _iter_json_values(text: str) -> list[Any]:
    stripped = text.strip()
    if not stripped:
        return []
    try:
        return [json.loads(stripped)]
    except json.JSONDecodeError:
        pass
    values: list[Any] = []
    for line in text.splitlines():
        candidate = line.strip()
        if not candidate.startswith(("{", "[")):
            continue
        try:
            values.append(json.loads(candidate))
        except json.JSONDecodeError:
            continue
    return values


def _collect_error_strings(node: Any, active: bool, output: list[str], depth: int = 0) -> None:
    if depth > 14 or len(output) >= 60:
        return
    if isinstance(node, Mapping):
        kinds = [
            str(node.get(key, ""))
            for key in ("type", "event", "kind", "status")
            if isinstance(node.get(key), (str, int))
        ]
        kind_text = " ".join(kinds)
        new_active = (
            active
            or bool(re.search(r"error|fail", kind_text, re.I))
            or node.get("is_error") is True
            or bool(node.get("error"))
        )
        for key, value in node.items():
            key_lower = str(key).lower()
            if isinstance(value, str):
                if key_lower in {"message", "detail", "reason", "stderr", "error_message"} and new_active:
                    output.append(value)
                elif key_lower == "error":
                    output.append(value)
            _collect_error_strings(value, new_active, output, depth + 1)
    elif isinstance(node, (list, tuple)):
        for item in node:
            _collect_error_strings(item, active, output, depth + 1)


def extract_error_text(stdout: str, stderr: str) -> str:
    """Extract error-bearing output without treating normal tool/test output as errors."""
    parts: list[str] = []
    if stderr.strip():
        parts.append(stderr.strip())
    values = _iter_json_values(stdout)
    error_strings: list[str] = []
    for value in values:
        _collect_error_strings(value, False, error_strings)
    if error_strings:
        parts.extend(error_strings)
    elif not values and stdout.strip():
        parts.append(stdout.strip()[-4000:])
    return "\n".join(parts)[:20000]


def parse_retry_after(text: str) -> int | None:
    patterns = (
        r"retry[-_ ]?after\s*[:=]\s*(\d+(?:\.\d+)?)",
        r"(?:retry|try again)\s+in\s+(\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds?)?",
        r"(\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds?)\s+(?:until|before)\s+(?:retry|reset)",
    )
    for pattern in patterns:
        match = re.search(pattern, text, re.I)
        if not match:
            continue
        try:
            seconds = int(math.ceil(float(match.group(1))))
        except ValueError:
            continue
        if seconds > 0:
            return min(seconds, MAX_COOLDOWN_SECONDS)
    return None


def classify_failure(result: AttemptResult) -> FailureInfo:
    error_text = extract_error_text(result.stdout, result.stderr)
    message = sanitize_text(
        error_text or ("timeout" if result.timed_out else f"exit code {result.exit_code}")
    )
    if result.timed_out:
        return FailureInfo("temporary_timeout", True, None, message)
    if result.exit_code == 0:
        return FailureInfo("none", False, None, "")
    lowered = error_text.lower()
    if any(re.search(pattern, lowered, re.I) for pattern in AUTH_CONFIG_PATTERNS):
        return FailureInfo("auth_or_configuration", False, None, message)
    if any(re.search(pattern, lowered, re.I) for pattern in QUOTA_PATTERNS):
        return FailureInfo(
            "quota_or_rate_limit", True, parse_retry_after(error_text), message
        )
    if any(re.search(pattern, lowered, re.I) for pattern in TEMPORARY_PATTERNS):
        return FailureInfo(
            "temporary_unavailable", True, parse_retry_after(error_text), message
        )
    return FailureInfo("task_or_code_error", False, None, message)


def extract_file_activity(stdout: str) -> dict[str, list[str]]:
    """Best-effort extraction of read/edited paths from OpenCode JSON events."""
    read_files: set[str] = set()
    edited_files: set[str] = set()
    path_keys = ("path", "filePath", "file_path", "file", "filename", "target_file")
    hint_keys = (
        "type",
        "event",
        "kind",
        "tool",
        "tool_name",
        "toolName",
        "name",
        "action",
    )

    def walk(node: Any, hints: list[str], depth: int) -> None:
        if depth > 14:
            return
        if isinstance(node, Mapping):
            local_hints = list(hints)
            for key in hint_keys:
                value = node.get(key)
                if isinstance(value, str):
                    local_hints.append(value.lower())
            path_value = None
            for key in path_keys:
                value = node.get(key)
                if isinstance(value, str) and value.strip():
                    path_value = value.strip()
                    break
            if path_value and not path_value.startswith(("http://", "https://")):
                cleaned = path_value.lstrip("./")
                if cleaned and ".." not in Path(cleaned).parts and not Path(cleaned).is_absolute():
                    hint_text = " ".join(local_hints)
                    if re.search(r"\b(read|view|open|grep|glob|list)\b", hint_text):
                        read_files.add(cleaned)
                    if re.search(r"\b(edit|write|create|patch|replace|apply)\b", hint_text):
                        edited_files.add(cleaned)
            for value in node.values():
                walk(value, local_hints, depth + 1)
        elif isinstance(node, (list, tuple)):
            for item in node:
                walk(item, hints, depth + 1)

    for value in _iter_json_values(stdout):
        walk(value, [], 0)
    return {"read_files": sorted(read_files), "edited_files": sorted(edited_files)}


def parse_status_paths(raw_status: str) -> tuple[list[str], list[str]]:
    records = raw_status.split("\0")
    changed: list[str] = []
    untracked: list[str] = []
    index = 0
    while index < len(records):
        record = records[index]
        index += 1
        if not record:
            continue
        if len(record) < 4:
            continue
        status = record[:2]
        path = record[3:]
        if "R" in status or "C" in status:
            index += 1  # Skip the source path of a rename/copy record.
        changed.append(path)
        if status == "??":
            untracked.append(path)
    return changed, untracked


class GitInspector:
    """Read-only Git inspection; never resets, checks out, stashes, or cleans."""

    def __init__(self, repo_root: Path):
        self.repo_root = Path(repo_root)

    def _run(self, *args: str) -> tuple[int, str]:
        try:
            completed = subprocess.run(
                ["git", *args],
                cwd=self.repo_root,
                check=False,
                text=True,
                encoding="utf-8",
                errors="replace",
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
            )
        except OSError:
            return 1, ""
        return completed.returncode, completed.stdout

    def snapshot(self) -> ActivitySnapshot:
        _, branch = self._run("rev-parse", "--abbrev-ref", "HEAD")
        _, head = self._run("rev-parse", "HEAD")
        status_code, status = self._run("status", "--porcelain=v1", "-z")
        if status_code == 0:
            changed, untracked = parse_status_paths(status)
        else:
            changed, untracked = [], []
        _, unstaged = self._run("diff", "--no-color", "--binary")
        _, staged = self._run("diff", "--cached", "--no-color", "--binary")
        patch = "\n".join(part for part in (unstaged, staged) if part)
        patch_sha = hashlib.sha256(patch.encode("utf-8", "replace")).hexdigest()
        if len(patch) > MAX_PATCH_CHARS:
            patch = patch[:MAX_PATCH_CHARS] + "\n...[truncated]"
        _, diff_stat = self._run("diff", "--stat")
        return ActivitySnapshot(
            branch=branch.strip() or "unknown",
            head=head.strip() or "unknown",
            changed_files=tuple(changed),
            untracked_files=tuple(untracked),
            diff_stat=diff_stat.strip(),
            patch=patch,
            patch_sha256=patch_sha,
        )


def task_id_for(task: str, env: Mapping[str, str] | None = None) -> str:
    environment = os.environ if env is None else env
    raw = str(environment.get("OPENCODE_TASK_ID", "")).strip()
    if raw:
        safe = re.sub(r"[^A-Za-z0-9._-]+", "-", raw).strip(".-")
        return (safe or "task")[:80]
    return "task-" + hashlib.sha256(task.encode("utf-8")).hexdigest()[:16]


def validate_checkpoint_outside_repo(repo_root: Path, checkpoint_file: Path) -> None:
    repo = Path(repo_root).resolve()
    checkpoint = Path(checkpoint_file).resolve()
    try:
        checkpoint.relative_to(repo)
    except ValueError:
        return
    raise ConfigurationError("Checkpoint phải nằm ngoài Git working tree để không làm bẩn diff.")


def resolve_checkpoint_file(
    repo_root: Path, task: str, env: Mapping[str, str] | None = None
) -> Path:
    environment = os.environ if env is None else env
    explicit = str(environment.get("OPENCODE_CHECKPOINT_FILE", "")).strip()
    if explicit:
        path = Path(explicit).expanduser()
    else:
        directory_value = str(environment.get("OPENCODE_CHECKPOINT_DIR", "")).strip()
        if directory_value:
            directory = Path(directory_value).expanduser()
        else:
            runner_temp = str(environment.get("RUNNER_TEMP", "")).strip()
            base = Path(runner_temp) if runner_temp else Path(tempfile.gettempdir())
            directory = base / "tms-opencode-agent"
        path = directory / f"{task_id_for(task, environment)}.checkpoint.json"
    if not path.is_absolute():
        path = Path.cwd() / path
    path = path.resolve()
    validate_checkpoint_outside_repo(repo_root, path)
    return path


def workspace_lock_file(checkpoint_file: Path, repo_root: Path) -> Path:
    repo_key = hashlib.sha256(str(Path(repo_root).resolve()).encode("utf-8")).hexdigest()[:12]
    return Path(checkpoint_file).parent / f"workspace-{repo_key}.lock"


class WorkspaceLock:
    """Exclusive lock so two agents never edit the same workspace at once."""

    def __init__(self, path: Path):
        self.path = Path(path)
        self._handle: Any = None

    def __enter__(self) -> "WorkspaceLock":
        self.path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        handle = open(self.path, "a+", encoding="utf-8")
        try:
            fcntl.flock(handle.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as exc:
            handle.close()
            if exc.errno in (errno.EACCES, errno.EAGAIN):
                raise WorkspaceLockError(
                    "Đã có một agent khác đang chạy trong cùng workspace; không chạy song song."
                ) from exc
            raise
        handle.seek(0)
        handle.truncate()
        handle.write(f"pid={os.getpid()}\nstarted_at={_now_iso()}\n")
        handle.flush()
        self._handle = handle
        return self

    def __exit__(self, exc_type, exc, traceback) -> None:
        if self._handle is not None:
            try:
                fcntl.flock(self._handle.fileno(), fcntl.LOCK_UN)
            finally:
                self._handle.close()
                self._handle = None


def _new_checkpoint(task: str, env: Mapping[str, str] | None = None) -> dict[str, Any]:
    now_text = _now_iso()
    return {
        "schema_version": CHECKPOINT_SCHEMA_VERSION,
        "task_id": task_id_for(task, env),
        "goal": task,
        "goal_sha256": hashlib.sha256(task.encode("utf-8")).hexdigest(),
        "status": "in_progress",
        "current_model": None,
        "attempts": [],
        "read_files": [],
        "edited_files_from_events": [],
        "modified_files": [],
        "changes": {},
        "repository": {},
        "last_error": None,
        "next_step": "Thực hiện yêu cầu theo task; đọc CLAUDE.md/AGENTS.md trước khi sửa.",
        "next_retry_at": None,
        "cooldowns": {},
        "created_at": now_text,
        "updated_at": now_text,
    }


def load_checkpoint(
    checkpoint_file: Path, task: str, env: Mapping[str, str] | None = None
) -> dict[str, Any]:
    if not checkpoint_file.is_file():
        return _new_checkpoint(task, env)
    try:
        data = json.loads(checkpoint_file.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise ConfigurationError("Không đọc được checkpoint hiện có; giữ nguyên file để tránh mất trạng thái.") from exc
    if not isinstance(data, dict) or data.get("schema_version") != CHECKPOINT_SCHEMA_VERSION:
        return _new_checkpoint(task, env)
    goal_hash = hashlib.sha256(task.encode("utf-8")).hexdigest()
    if data.get("goal_sha256") != goal_hash:
        return _new_checkpoint(task, env)
    data.setdefault("attempts", [])
    data.setdefault("read_files", [])
    data.setdefault("edited_files_from_events", [])
    data.setdefault("modified_files", [])
    data.setdefault("changes", {})
    data.setdefault("repository", {})
    data.setdefault("cooldowns", {})
    data.setdefault("last_error", None)
    data.setdefault("next_retry_at", None)
    return data


def save_checkpoint(
    checkpoint_file: Path, checkpoint: dict[str, Any], timestamp: float | None = None
) -> None:
    checkpoint["updated_at"] = _now_iso(timestamp)
    checkpoint_file.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    try:
        os.chmod(checkpoint_file.parent, 0o700)
    except OSError:
        pass
    temporary = checkpoint_file.with_name(f".{checkpoint_file.name}.tmp.{os.getpid()}")
    payload = json.dumps(checkpoint, ensure_ascii=False, indent=2, sort_keys=True)
    try:
        descriptor = os.open(
            temporary, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600
        )
        with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
            handle.write(payload)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, checkpoint_file)
        try:
            os.chmod(checkpoint_file, 0o600)
        except OSError:
            pass
    finally:
        try:
            temporary.unlink(missing_ok=True)
        except OSError:
            pass


def build_attempt_prompt(
    base_task: str, checkpoint: Mapping[str, Any], model_id: str
) -> str:
    attempts = checkpoint.get("attempts") or []
    if not attempts:
        return base_task
    changes = checkpoint.get("changes") or {}
    prompt_changes = {key: value for key, value in changes.items() if key != "patch"}
    patch = str(changes.get("patch") or "")
    if patch:
        prompt_changes["patch_excerpt"] = patch[:PROMPT_PATCH_CHARS]
        prompt_changes["patch_excerpt_truncated"] = len(patch) > PROMPT_PATCH_CHARS
    summary = {
        "task_id": checkpoint.get("task_id"),
        "goal": checkpoint.get("goal"),
        "status": checkpoint.get("status"),
        "read_files": checkpoint.get("read_files") or [],
        "modified_files": checkpoint.get("modified_files") or [],
        "changes": prompt_changes,
        "last_error": checkpoint.get("last_error"),
        "next_step": checkpoint.get("next_step"),
    }
    return (
        base_task.rstrip()
        + "\n\n===== CHECKPOINT (resume, not restart) =====\n"
        + json.dumps(summary, ensure_ascii=False, indent=2)
        + f"\n\n===== RESUME INSTRUCTIONS ({model_id}) =====\n"
        + "- Bạn là model miễn phí mới tiếp tục ĐÚNG task và ĐÚNG workspace/nhánh hiện tại.\n"
        + "- Đọc checkpoint trên, kiểm tra các file đã đọc/sửa và thay đổi hiện có trong working tree trước khi sửa.\n"
        + "- Không làm lại từ đầu, không reset/checkout/stash/ghi đè thay đổi chưa kiểm tra.\n"
        + "- Tiếp tục từ next_step; chỉ sửa phần còn thiếu, giữ thay đổi hợp lệ đã có.\n"
    )


def _terminate_process_group(process: subprocess.Popen[str]) -> None:
    for sig, wait_seconds in ((signal.SIGTERM, 3), (signal.SIGKILL, 2)):
        try:
            os.killpg(process.pid, sig)
        except ProcessLookupError:
            return
        except PermissionError:
            pass
        try:
            process.wait(timeout=wait_seconds)
            return
        except subprocess.TimeoutExpired:
            continue


def run_opencode_attempt(
    model: FreeModel,
    prompt: str,
    *,
    timeout_seconds: int,
    repo_root: Path,
    agent: str,
) -> AttemptResult:
    command = [
        "opencode",
        "run",
        "--standalone",
        "--agent",
        agent,
        "--model",
        model.id,
        "--format",
        "json",
        prompt,
    ]
    started = time.monotonic()
    process = subprocess.Popen(
        command,
        cwd=str(repo_root),
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        start_new_session=True,
    )
    timed_out = False
    try:
        stdout, stderr = process.communicate(timeout=timeout_seconds)
    except subprocess.TimeoutExpired:
        timed_out = True
        _terminate_process_group(process)
        stdout, stderr = process.communicate()
    duration = time.monotonic() - started
    return AttemptResult(
        exit_code=process.returncode if process.returncode is not None else 1,
        stdout=stdout or "",
        stderr=stderr or "",
        timed_out=timed_out,
        duration_seconds=duration,
    )


def _checkpoint_changes(snapshot: ActivitySnapshot) -> dict[str, Any]:
    return {
        "files": list(snapshot.changed_files),
        "untracked_files": list(snapshot.untracked_files),
        "diff_stat": snapshot.diff_stat,
        "patch": snapshot.patch,
        "patch_sha256": snapshot.patch_sha256,
    }


def _future_retry_time(checkpoint: Mapping[str, Any], now_ts: float) -> float | None:
    future = [
        float(value)
        for value in (checkpoint.get("cooldowns") or {}).values()
        if isinstance(value, (int, float)) and float(value) > now_ts
    ]
    return min(future) if future else None


def run_with_fallback(
    *,
    task: str,
    models: Sequence[FreeModel],
    repo_root: Path,
    checkpoint_file: Path,
    lock_file: Path | None = None,
    runner: Runner = run_opencode_attempt,
    git_inspector: GitInspector | None = None,
    agent: str = DEFAULT_AGENT,
    now: Callable[[], float] = time.time,
    max_total_attempts: int = DEFAULT_MAX_TOTAL_ATTEMPTS,
    max_switches: int = DEFAULT_MAX_SWITCHES,
    attempt_timeout_seconds: int = DEFAULT_ATTEMPT_TIMEOUT_SECONDS,
    quota_cooldown_seconds: int = DEFAULT_QUOTA_COOLDOWN_SECONDS,
    temporary_cooldown_seconds: int = DEFAULT_TEMPORARY_COOLDOWN_SECONDS,
    environment: Mapping[str, str] | None = None,
) -> RunResult:
    if not models:
        raise ConfigurationError("Không có model miễn phí OpenCode nào để chạy.")
    repo = Path(repo_root).resolve()
    checkpoint_path = Path(checkpoint_file).resolve()
    validate_checkpoint_outside_repo(repo, checkpoint_path)
    lock_path = Path(lock_file) if lock_file else workspace_lock_file(checkpoint_path, repo)
    inspector = git_inspector or GitInspector(repo)
    checkpoint_env = {} if environment is None else environment

    with WorkspaceLock(lock_path):
        checkpoint = load_checkpoint(checkpoint_path, task, checkpoint_env)
        checkpoint["status"] = "in_progress"
        checkpoint["next_retry_at"] = None
        initial = inspector.snapshot()
        checkpoint["repository"] = {"branch": initial.branch, "head": initial.head}
        save_checkpoint(checkpoint_path, checkpoint, now())

        attempts_this_run = 0
        switches_this_run = 0
        skipped_this_run = 0
        limit_hit = False

        for index, model in enumerate(models):
            if attempts_this_run >= max_total_attempts:
                remaining_now = any(
                    float((checkpoint.get("cooldowns") or {}).get(item.id, 0) or 0) <= now()
                    for item in models[index:]
                )
                if remaining_now:
                    limit_hit = True
                break
            cooldown_until = float((checkpoint.get("cooldowns") or {}).get(model.id, 0) or 0)
            if cooldown_until > now():
                skipped_this_run += 1
                print(
                    f"Bỏ qua {model.id}: đang cooldown đến {_now_iso(cooldown_until)}.",
                    flush=True,
                )
                continue

            checkpoint["current_model"] = model.id
            save_checkpoint(checkpoint_path, checkpoint, now())
            prompt = build_attempt_prompt(task, checkpoint, model.id)
            started_at = now()
            try:
                attempt = runner(
                    model,
                    prompt,
                    timeout_seconds=attempt_timeout_seconds,
                    repo_root=repo,
                    agent=agent,
                )
            except Exception as exc:  # Runner boundary: keep error text credential-safe.
                attempt = AttemptResult(
                    exit_code=1,
                    stderr=f"{type(exc).__name__}: {sanitize_text(str(exc))}",
                    duration_seconds=max(0.0, now() - started_at),
                )
            finished_at = now()
            duration = (
                attempt.duration_seconds
                if attempt.duration_seconds > 0
                else max(0.0, finished_at - started_at)
            )

            snapshot = inspector.snapshot()
            activity = extract_file_activity(attempt.stdout)
            checkpoint["read_files"] = sorted(
                set(checkpoint.get("read_files") or []) | set(activity["read_files"])
            )
            checkpoint["edited_files_from_events"] = sorted(
                set(checkpoint.get("edited_files_from_events") or [])
                | set(activity["edited_files"])
            )
            checkpoint["modified_files"] = sorted(
                set(checkpoint.get("modified_files") or []) | set(snapshot.changed_files)
            )
            checkpoint["changes"] = _checkpoint_changes(snapshot)
            checkpoint["repository"] = {"branch": snapshot.branch, "head": snapshot.head}

            failure = classify_failure(attempt)
            attempts_this_run += 1
            checkpoint["attempts"].append(
                {
                    "attempt": len(checkpoint["attempts"]) + 1,
                    "model": model.id,
                    "started_at": _now_iso(started_at),
                    "finished_at": _now_iso(finished_at),
                    "duration_seconds": round(duration, 3),
                    "exit_code": attempt.exit_code,
                    "timed_out": attempt.timed_out,
                    "outcome": "Thành công" if failure.category == "none" else "Thất bại",
                    "failure_category": failure.category,
                    "error_summary": failure.message,
                    "retry_after_seconds": failure.retry_after_seconds,
                    "modified_files": list(snapshot.changed_files),
                }
            )

            if failure.category == "none":
                checkpoint["status"] = "completed"
                checkpoint["last_error"] = None
                checkpoint["cooldowns"] = {}
                checkpoint["next_retry_at"] = None
                checkpoint["next_step"] = (
                    "Hoàn tất task; kiểm tra diff và các kiểm thử theo quy trình hiện có."
                )
                save_checkpoint(checkpoint_path, checkpoint, finished_at)
                message = f"Model miễn phí {model.id} hoàn tất task."
                print(message, flush=True)
                return RunResult(0, "completed", message, model.id, str(checkpoint_path))

            checkpoint["last_error"] = {
                "model": model.id,
                "category": failure.category,
                "message": failure.message,
                "retry_after_seconds": failure.retry_after_seconds,
                "at": _now_iso(finished_at),
            }

            if not failure.fallbackable:
                status = (
                    "blocked_configuration"
                    if failure.category == "auth_or_configuration"
                    else "failed_no_fallback"
                )
                checkpoint["status"] = status
                checkpoint["next_step"] = (
                    "Dừng an toàn: sửa lỗi cấu hình/xác thực hoặc lỗi code trước khi chạy lại; "
                    "không chuyển sang model khác để che lỗi."
                )
                checkpoint["next_retry_at"] = None
                save_checkpoint(checkpoint_path, checkpoint, finished_at)
                message = (
                    f"Model miễn phí {model.id} lỗi {failure.category}; "
                    f"không tự chuyển model: {failure.message}"
                )
                print(message, flush=True)
                return RunResult(1, status, message, None, str(checkpoint_path))

            cooldown = failure.retry_after_seconds or (
                quota_cooldown_seconds
                if failure.category == "quota_or_rate_limit"
                else temporary_cooldown_seconds
            )
            cooldown = max(1, min(int(cooldown), MAX_COOLDOWN_SECONDS))
            checkpoint["cooldowns"][model.id] = now() + cooldown
            checkpoint["last_error"]["cooldown_seconds"] = cooldown
            checkpoint["next_step"] = (
                "Tiếp tục từ checkpoint: kiểm tra các thay đổi hiện có trong working tree, "
                "không làm lại từ đầu; hoàn tất phần còn thiếu của task rồi báo diff và kiểm tra."
            )

            later_models = list(models[index + 1 :])
            later_available = [
                item
                for item in later_models
                if float((checkpoint.get("cooldowns") or {}).get(item.id, 0) or 0)
                <= now()
            ]
            if switches_this_run >= max_switches or attempts_this_run >= max_total_attempts:
                if later_available:
                    checkpoint["status"] = "failed_limit"
                    checkpoint["next_step"] = (
                        "Đã đạt giới hạn thử/chuyển model miễn phí; dừng chống vòng lặp, "
                        "giữ checkpoint để chạy lại sau khi quota hồi phục."
                    )
                    next_retry = _future_retry_time(checkpoint, now())
                    checkpoint["next_retry_at"] = (
                        _now_iso(next_retry) if next_retry is not None else None
                    )
                    save_checkpoint(checkpoint_path, checkpoint, now())
                    message = (
                        f"Đã đạt giới hạn thử/chuyển model miễn phí sau {attempts_this_run} lần; "
                        f"checkpoint đã lưu. Không gọi model trả phí/Arena/OpenRouter."
                    )
                    print(message, flush=True)
                    return RunResult(3, "failed_limit", message, None, str(checkpoint_path))
            else:
                switches_this_run += 1

            checkpoint["status"] = "in_progress"
            save_checkpoint(checkpoint_path, checkpoint, now())
            print(
                f"Model miễn phí {model.id} lỗi {failure.category}; "
                "lưu checkpoint và chuyển model miễn phí kế tiếp.",
                flush=True,
            )

        attempted_any = attempts_this_run > 0
        now_ts = now()
        next_retry = _future_retry_time(checkpoint, now_ts)
        checkpoint["next_retry_at"] = _now_iso(next_retry) if next_retry is not None else None
        if limit_hit:
            checkpoint["status"] = "failed_limit"
            checkpoint["next_step"] = (
                "Đã đạt giới hạn thử/chuyển model miễn phí; dừng chống vòng lặp, "
                "giữ checkpoint để chạy lại sau khi quota hồi phục."
            )
        elif skipped_this_run and not attempted_any:
            checkpoint["status"] = "waiting_for_quota"
            checkpoint["next_step"] = (
                "Chờ quota hồi phục hoặc thêm model miễn phí đã xác minh vào cấu hình; "
                "giữ checkpoint và working tree để tiếp tục."
            )
        else:
            checkpoint["status"] = "all_models_unavailable"
            checkpoint["next_step"] = (
                "Chờ quota hồi phục hoặc thêm model miễn phí đã xác minh vào cấu hình; "
                "giữ checkpoint và working tree để tiếp tục."
            )
        save_checkpoint(checkpoint_path, checkpoint, now_ts)
        retry_text = (
            f" Thử lại sau {_now_iso(next_retry)} (UTC)." if next_retry is not None else ""
        )
        if checkpoint["status"] == "waiting_for_quota":
            message = (
                f"Tất cả model miễn phí đang trong cooldown; chưa gọi model nào.{retry_text} "
                f"Checkpoint đã lưu. Không gọi model trả phí/Arena/OpenRouter."
            )
        elif checkpoint["status"] == "failed_limit":
            message = (
                "Đã đạt giới hạn thử/chuyển model miễn phí; checkpoint đã lưu."
                f"{retry_text} Không gọi model trả phí/Arena/OpenRouter."
            )
        else:
            message = (
                "Tất cả model miễn phí đều không khả dụng hoặc hết quota."
                f"{retry_text} Checkpoint đã lưu. Không gọi model trả phí/Arena/OpenRouter."
            )
        print(message, flush=True)
        return RunResult(
            3, checkpoint["status"], message, None, str(checkpoint_path)
        )


def write_github_step_summary(
    checkpoint: Mapping[str, Any],
    result: RunResult,
    target: str | Path | None = None,
) -> None:
    summary_path = str(target or os.environ.get("GITHUB_STEP_SUMMARY", "")).strip()
    if not summary_path:
        return
    lines = [
        "## OpenCode Free Coding Agent",
        "",
        f"**Kết quả:** {result.status} — {sanitize_text(result.message, 500)}",
        "",
        "| Lần | Model miễn phí | Kết quả | Loại lỗi | Thời gian |",
        "|---:|---|---|---|---:|",
    ]
    attempts = checkpoint.get("attempts") or []
    for attempt in attempts:
        error_text = sanitize_text(attempt.get("error_summary", "")).replace("|", "\\|")
        lines.append(
            "| {attempt} | {model} | {outcome} | {error} | {duration}s |".format(
                attempt=attempt.get("attempt", "—"),
                model=attempt.get("model", "—"),
                outcome=attempt.get("outcome", "—"),
                error=error_text or "—",
                duration=attempt.get("duration_seconds", "—"),
            )
        )
    if not attempts:
        lines.append("| — | — | Chưa gọi model | — | — |")
    lines.extend(
        [
            "",
            "Chỉ dùng allowlist model OpenCode miễn phí đã xác minh; không gọi Arena/OpenRouter/model trả phí.",
        ]
    )
    with open(summary_path, "a", encoding="utf-8") as handle:
        handle.write("\n".join(lines) + "\n")


def _env_int(
    name: str, default: int, minimum: int, maximum: int
) -> int:
    raw = os.environ.get(name, "").strip()
    if not raw:
        return default
    try:
        value = int(raw)
    except ValueError as exc:
        raise ConfigurationError(f"{name} phải là số nguyên.") from exc
    if value < minimum or value > maximum:
        raise ConfigurationError(
            f"{name} phải nằm trong khoảng {minimum}..{maximum}."
        )
    return value


def _parse_args(argv: Sequence[str] | None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Chạy OpenCode coding agent chỉ với model miễn phí đã xác minh và tự fallback."
    )
    task_group = parser.add_mutually_exclusive_group()
    task_group.add_argument("--task-file", help="Tệp chứa prompt/task đầy đủ.")
    task_group.add_argument("--task", help="Prompt/task truyền trực tiếp.")
    parser.add_argument("--config", help="Tệp allowlist model miễn phí.")
    parser.add_argument("--catalog", help="Bản chụp catalog miễn phí chính thức (nếu có).")
    parser.add_argument("--checkpoint-file", help="Đường dẫn checkpoint ngoài Git working tree.")
    parser.add_argument(
        "--list-models", action="store_true", help="In danh sách model miễn phí hỗ trợ rồi thoát."
    )
    parser.add_argument(
        "--check-config", action="store_true", help="Kiểm tra allowlist model miễn phí rồi thoát."
    )
    return parser.parse_args(argv)


def main(argv: Sequence[str] | None = None) -> int:
    args = _parse_args(argv)
    try:
        configured_path = (
            Path(args.config)
            if args.config
            else Path(os.environ.get("OPENCODE_FREE_MODELS_FILE", "")).expanduser()
            if os.environ.get("OPENCODE_FREE_MODELS_FILE", "").strip()
            else DEFAULT_CONFIG_PATH
        )
        catalog_value = (
            args.catalog or os.environ.get("OPENCODE_OFFICIAL_CATALOG_FILE", "").strip()
        )
        models = load_models(
            configured_path, Path(catalog_value) if catalog_value else None
        )
        if args.list_models:
            for index, model in enumerate(models, start=1):
                print(
                    f"{index}. {model.id} — {model.label} "
                    f"(provider={model.provider}, free=true, coding=true, "
                    f"verified=true, data_policy={model.data_policy}, source={model.source})"
                )
            return 0
        if args.check_config:
            print(f"Cấu hình hợp lệ: {len(models)} model miễn phí đã xác minh.")
            return 0

        if args.task_file:
            task = Path(args.task_file).read_text(encoding="utf-8")
        elif args.task is not None:
            task = args.task
        else:
            task = sys.stdin.read()
        task = task.strip()
        if not task:
            raise ConfigurationError("Nội dung task rỗng.")

        if not os.environ.get("OPENCODE_API_KEY", "").strip():
            raise MissingCredentialError(
                "Thiếu OPENCODE_API_KEY; dừng an toàn, không gọi model trả phí/Arena/OpenRouter."
            )

        repo_root = Path.cwd().resolve()
        if args.checkpoint_file:
            checkpoint_file = Path(args.checkpoint_file).expanduser()
            if not checkpoint_file.is_absolute():
                checkpoint_file = Path.cwd() / checkpoint_file
            checkpoint_file = checkpoint_file.resolve()
            validate_checkpoint_outside_repo(repo_root, checkpoint_file)
        else:
            checkpoint_file = resolve_checkpoint_file(repo_root, task, os.environ)
        lock_file = workspace_lock_file(checkpoint_file, repo_root)
        agent = os.environ.get("OPENCODE_AGENT", DEFAULT_AGENT).strip() or DEFAULT_AGENT
        if not re.fullmatch(r"[A-Za-z0-9._-]+", agent):
            raise ConfigurationError("OPENCODE_AGENT không hợp lệ.")
        result = run_with_fallback(
            task=task,
            models=models,
            repo_root=repo_root,
            checkpoint_file=checkpoint_file,
            lock_file=lock_file,
            agent=agent,
            max_total_attempts=_env_int(
                "OPENCODE_MAX_TOTAL_ATTEMPTS",
                DEFAULT_MAX_TOTAL_ATTEMPTS,
                1,
                MAX_TOTAL_ATTEMPTS_CAP,
            ),
            max_switches=_env_int(
                "OPENCODE_MAX_SWITCHES",
                DEFAULT_MAX_SWITCHES,
                0,
                MAX_TOTAL_ATTEMPTS_CAP - 1,
            ),
            attempt_timeout_seconds=_env_int(
                "OPENCODE_ATTEMPT_TIMEOUT_SECONDS",
                DEFAULT_ATTEMPT_TIMEOUT_SECONDS,
                MIN_ATTEMPT_TIMEOUT_SECONDS,
                MAX_ATTEMPT_TIMEOUT_SECONDS,
            ),
            quota_cooldown_seconds=_env_int(
                "OPENCODE_QUOTA_COOLDOWN_SECONDS",
                DEFAULT_QUOTA_COOLDOWN_SECONDS,
                1,
                MAX_COOLDOWN_SECONDS,
            ),
            temporary_cooldown_seconds=_env_int(
                "OPENCODE_TEMPORARY_COOLDOWN_SECONDS",
                DEFAULT_TEMPORARY_COOLDOWN_SECONDS,
                1,
                MAX_COOLDOWN_SECONDS,
            ),
            environment=os.environ,
        )
        try:
            checkpoint = json.loads(Path(result.checkpoint_path or checkpoint_file).read_text(encoding="utf-8"))
            write_github_step_summary(checkpoint, result)
        except (OSError, json.JSONDecodeError):
            print("Không ghi được GitHub Actions summary của OpenCode free agent.", file=sys.stderr)
        return result.exit_code
    except WorkspaceLockError as exc:
        print(f"OpenCode free agent: {sanitize_text(exc)}", file=sys.stderr)
        return 4
    except ConfigurationError as exc:
        print(f"OpenCode free agent: {sanitize_text(exc)}", file=sys.stderr)
        return 2
    except Exception as exc:
        print(
            f"OpenCode free agent lỗi: {type(exc).__name__}: {sanitize_text(exc)}",
            file=sys.stderr,
        )
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
