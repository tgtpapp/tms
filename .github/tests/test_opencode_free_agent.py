import contextlib
import importlib.util
import io
import json
import os
import stat
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "opencode_free_agent.py"
SPEC = importlib.util.spec_from_file_location("opencode_free_agent", SCRIPT)
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


def free_model(model_id="opencode/primary-free", label="Primary"):
    return MODULE.FreeModel(
        id=model_id,
        provider="opencode",
        label=label,
        source="https://opencode.ai/docs/console/models/",
        data_policy="zero-retention",
    )


def model_entry(model_id, **overrides):
    entry = {
        "id": model_id,
        "provider": "opencode",
        "label": model_id,
        "free": True,
        "coding": True,
        "verified": True,
        "data_policy": "zero-retention",
        "source": "https://opencode.ai/docs/console/models/",
    }
    entry.update(overrides)
    return entry


class FakeGit:
    def __init__(self, snapshot):
        self.snapshot_value = snapshot
        self.snapshot_calls = 0

    def snapshot(self):
        self.snapshot_calls += 1
        return self.snapshot_value


class FakeRunner:
    def __init__(self, responses):
        self.responses = responses
        self.calls = []

    def __call__(self, model, prompt, **kwargs):
        self.calls.append({"model": model.id, "prompt": prompt, "kwargs": kwargs})
        response = self.responses[model.id]
        if callable(response):
            response = response(self.calls)
        return response


def snapshot(changed=("web/src/example.ts",), patch="diff --git a/web/src/example.ts b/web/src/example.ts\n+existing change\n"):
    return MODULE.ActivitySnapshot(
        branch="feature/task",
        head="abc123",
        changed_files=tuple(changed),
        untracked_files=(),
        diff_stat=" 1 file changed, 1 insertion(+)",
        patch=patch,
        patch_sha256="snapshot-sha",
    )


class OpenCodeFreeAgentConfigTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.repo = self.root / "repo"
        self.repo.mkdir()
        self.state = self.root / "state"
        self.state.mkdir()

    def write_config(self, entries):
        path = self.root / "models.json"
        path.write_text(
            json.dumps({"schema_version": 1, "models": entries}), encoding="utf-8"
        )
        return path

    def test_shipped_config_contains_only_verified_free_zero_retention_model(self):
        models = MODULE.load_models(MODULE.DEFAULT_CONFIG_PATH)
        self.assertEqual([item.id for item in models], ["opencode/deepseek-v4.1-flash-free"])
        self.assertEqual(models[0].provider, "opencode")
        self.assertEqual(models[0].data_policy, "zero-retention")

    def test_rejects_paid_unverified_non_opencode_nonofficial_and_forbidden_models(self):
        bad_entries = [
            model_entry("opencode/paid-model-free", free=False),
            model_entry("openrouter/free", provider="openrouter"),
            model_entry("arena/model-free", provider="arena"),
            model_entry("opencode/gemini-free"),
            model_entry("opencode/model-free", verified=False),
            model_entry("opencode/model-free", coding=False),
            model_entry("opencode/model-free", data_policy="training-allowed"),
            model_entry("opencode/model-free", source="https://example.com/models"),
            model_entry("opencode/paid-pro"),
        ]
        for entry in bad_entries:
            with self.subTest(entry=entry), self.assertRaises(MODULE.ConfigurationError):
                MODULE.load_models(self.write_config([entry]))

    def test_rejects_duplicate_and_empty_allowlists(self):
        with self.assertRaises(MODULE.ConfigurationError):
            MODULE.load_models(
                self.write_config(
                    [model_entry("opencode/a-free"), model_entry("opencode/a-free")]
                )
            )
        with self.assertRaises(MODULE.ConfigurationError):
            MODULE.load_models(self.write_config([]))
        with self.assertRaises(MODULE.ConfigurationError):
            MODULE.load_models(
                self.write_config(
                    [model_entry("opencode/a-free", enabled=False)]
                )
            )

    def test_catalog_discovery_adds_only_verified_compatible_free_models(self):
        config = self.write_config([model_entry("opencode/primary-free")])
        catalog = self.root / "catalog.json"
        catalog.write_text(
            json.dumps(
                {
                    "models": [
                        model_entry("opencode/new-coder-free"),
                        model_entry("opencode/primary-free"),
                        model_entry("opencode/unverified-free", verified=False),
                        model_entry("opencode/paid-free", free=False),
                        model_entry("openrouter/free", provider="openrouter"),
                        model_entry(
                            "opencode/retaining-free", data_policy="training-allowed"
                        ),
                    ]
                }
            ),
            encoding="utf-8",
        )
        models = MODULE.load_models(config, catalog)
        self.assertEqual(
            [item.id for item in models],
            ["opencode/primary-free", "opencode/new-coder-free"],
        )

    def test_main_list_and_check_config_do_not_need_credentials(self):
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            self.assertEqual(MODULE.main(["--list-models"]), 0)
        text = output.getvalue()
        self.assertIn("opencode/deepseek-v4.1-flash-free", text)
        self.assertIn("free=true", text)
        self.assertIn("verified=true", text)

        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            self.assertEqual(MODULE.main(["--check-config"]), 0)
        self.assertIn("Cấu hình hợp lệ", output.getvalue())

    def test_missing_api_key_fails_closed_without_running_agent(self):
        with patch.dict(os.environ, {}, clear=True):
            stderr = io.StringIO()
            with contextlib.redirect_stderr(stderr):
                code = MODULE.main(["--task", "Fix issue"])
        self.assertNotEqual(code, 0)
        self.assertIn("OPENCODE_API_KEY", stderr.getvalue())
        self.assertIn("không gọi model trả phí", stderr.getvalue().lower())


class OpenCodeFreeAgentClassificationTests(unittest.TestCase):
    def test_quota_rate_limit_and_token_errors_are_fallbackable(self):
        samples = [
            "429 Too Many Requests: rate limit exceeded",
            "resource_exhausted: quota exceeded for this model",
            "usage limit reached; insufficient_quota",
            "tokens exhausted; retry in 12.5s",
        ]
        for text in samples:
            with self.subTest(text=text):
                result = MODULE.classify_failure(
                    MODULE.AttemptResult(exit_code=1, stderr=text)
                )
                self.assertEqual(result.category, "quota_or_rate_limit")
                self.assertTrue(result.fallbackable)

    def test_temporary_unavailable_and_timeout_are_fallbackable(self):
        temporary = MODULE.classify_failure(
            MODULE.AttemptResult(exit_code=1, stderr="503 Service Unavailable")
        )
        self.assertEqual(temporary.category, "temporary_unavailable")
        self.assertTrue(temporary.fallbackable)

        timeout = MODULE.classify_failure(
            MODULE.AttemptResult(exit_code=1, timed_out=True, stderr="")
        )
        self.assertEqual(timeout.category, "temporary_timeout")
        self.assertTrue(timeout.fallbackable)

    def test_auth_configuration_and_ordinary_code_errors_are_not_fallbackable(self):
        non_fallbackable = [
            "401 Unauthorized: invalid API key",
            "Missing OPENCODE_API_KEY",
            "model not found in provider",
            "configuration error: invalid model",
            "AssertionError: expected 2 but received 3",
        ]
        for text in non_fallbackable:
            with self.subTest(text=text):
                result = MODULE.classify_failure(
                    MODULE.AttemptResult(exit_code=1, stderr=text)
                )
                self.assertFalse(result.fallbackable)
                self.assertNotEqual(result.category, "quota_or_rate_limit")

    def test_error_classification_ignores_successful_tool_output(self):
        stdout = json.dumps(
            {"type": "tool_result", "output": "test expected HTTP 503 response"}
        )
        result = MODULE.classify_failure(
            MODULE.AttemptResult(
                exit_code=1, stdout=stdout, stderr="AssertionError: assertion failed"
            )
        )
        self.assertEqual(result.category, "task_or_code_error")
        self.assertFalse(result.fallbackable)

    def test_json_error_event_is_classified_and_secrets_are_redacted(self):
        stdout = json.dumps(
            {"type": "error", "message": "429 quota exceeded Bearer sk-secret123456789"}
        )
        result = MODULE.classify_failure(MODULE.AttemptResult(exit_code=1, stdout=stdout))
        self.assertEqual(result.category, "quota_or_rate_limit")
        self.assertTrue(result.fallbackable)
        self.assertNotIn("sk-secret123456789", result.message)
        self.assertIn("REDACTED", result.message)

    def test_retry_after_is_parsed_from_common_formats(self):
        self.assertEqual(MODULE.parse_retry_after("retry-after: 30"), 30)
        self.assertEqual(MODULE.parse_retry_after("Please retry in 12.5s"), 13)
        self.assertEqual(MODULE.parse_retry_after("60 seconds until reset"), 60)
        self.assertIsNone(MODULE.parse_retry_after("429 Too Many Requests"))

    def test_extract_file_activity_identifies_read_and_edited_paths(self):
        events = "\n".join(
            [
                json.dumps(
                    {
                        "type": "tool_use",
                        "tool": "read",
                        "input": {"filePath": "web/src/read.ts"},
                    }
                ),
                json.dumps(
                    {
                        "type": "tool_use",
                        "tool": "edit",
                        "input": {"filePath": "web/src/edited.ts"},
                    }
                ),
            ]
        )
        activity = MODULE.extract_file_activity(events)
        self.assertEqual(activity["read_files"], ["web/src/read.ts"])
        self.assertEqual(activity["edited_files"], ["web/src/edited.ts"])


class OpenCodeFreeAgentFallbackTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.repo = self.root / "repo"
        self.repo.mkdir()
        self.state = self.root / "state"
        self.state.mkdir()
        self.checkpoint_file = self.state / "checkpoint.json"
        self.lock_file = self.state / "workspace.lock"

    def run_agent(
        self,
        models,
        runner,
        *,
        now=None,
        git=None,
        max_total_attempts=3,
        max_switches=2,
    ):
        kwargs = {
            "task": "Fix the failing widget without touching unrelated modules.",
            "models": tuple(models),
            "repo_root": self.repo,
            "checkpoint_file": self.checkpoint_file,
            "lock_file": self.lock_file,
            "runner": runner,
            "git_inspector": git or FakeGit(snapshot()),
            "max_total_attempts": max_total_attempts,
            "max_switches": max_switches,
        }
        if now is not None:
            kwargs["now"] = now
        return MODULE.run_with_fallback(**kwargs)

    def read_checkpoint(self):
        return json.loads(self.checkpoint_file.read_text(encoding="utf-8"))

    def test_quota_failure_switches_to_second_free_model_and_resumes_checkpoint(self):
        primary = free_model("opencode/primary-free")
        secondary = free_model("opencode/secondary-free", "Secondary")
        runner = FakeRunner(
            {
                primary.id: MODULE.AttemptResult(
                    exit_code=1,
                    stderr="429 Too Many Requests: quota exceeded; retry-after: 30",
                    duration_seconds=0.1,
                ),
                secondary.id: MODULE.AttemptResult(
                    exit_code=0,
                    stdout=json.dumps(
                        {
                            "type": "tool_use",
                            "tool": "read",
                            "input": {"filePath": "web/src/example.ts"},
                        }
                    ),
                    duration_seconds=0.2,
                ),
            }
        )
        result = self.run_agent([primary, secondary], runner, now=lambda: 1000.0)
        self.assertEqual(result.exit_code, 0)
        self.assertEqual(result.status, "completed")
        self.assertEqual(result.model, secondary.id)
        self.assertEqual([call["model"] for call in runner.calls], [primary.id, secondary.id])
        self.assertEqual(runner.calls[0]["kwargs"]["agent"], "build")
        self.assertIn("Fix the failing widget", runner.calls[1]["prompt"])
        self.assertIn("CHECKPOINT (resume, not restart)", runner.calls[1]["prompt"])
        self.assertIn("web/src/example.ts", runner.calls[1]["prompt"])
        self.assertIn("quota_or_rate_limit", runner.calls[1]["prompt"])
        self.assertIn("+existing change", runner.calls[1]["prompt"])
        self.assertIn("nhánh hiện tại", runner.calls[1]["prompt"])
        self.assertTrue(all(call["model"].endswith("-free") for call in runner.calls))

        checkpoint = self.read_checkpoint()
        self.assertEqual(checkpoint["status"], "completed")
        self.assertEqual(checkpoint["goal"], "Fix the failing widget without touching unrelated modules.")
        self.assertIn("web/src/example.ts", checkpoint["read_files"])
        self.assertIn("web/src/example.ts", checkpoint["modified_files"])
        self.assertEqual(checkpoint["changes"]["files"], ["web/src/example.ts"])
        self.assertEqual(checkpoint["repository"]["branch"], "feature/task")
        self.assertEqual(len(checkpoint["attempts"]), 2)
        self.assertEqual(checkpoint["attempts"][0]["failure_category"], "quota_or_rate_limit")
        self.assertIsNone(checkpoint["last_error"])
        self.assertEqual(stat.S_IMODE(self.checkpoint_file.stat().st_mode), 0o600)

    def test_all_free_models_unavailable_saves_checkpoint_and_reports_wait(self):
        primary = free_model("opencode/primary-free")
        secondary = free_model("opencode/secondary-free")
        runner = FakeRunner(
            {
                primary.id: MODULE.AttemptResult(
                    exit_code=1,
                    stderr="429 quota exceeded; retry-after: 30",
                    duration_seconds=0.1,
                ),
                secondary.id: MODULE.AttemptResult(
                    exit_code=1,
                    stderr="503 temporarily unavailable",
                    duration_seconds=0.1,
                ),
            }
        )
        result = self.run_agent([primary, secondary], runner, now=lambda: 1000.0)
        self.assertEqual(result.exit_code, 3)
        self.assertEqual(result.status, "all_models_unavailable")
        self.assertIn("Không gọi model trả phí/Arena/OpenRouter", result.message)
        self.assertEqual([call["model"] for call in runner.calls], [primary.id, secondary.id])

        checkpoint = self.read_checkpoint()
        self.assertEqual(checkpoint["status"], "all_models_unavailable")
        self.assertEqual(len(checkpoint["attempts"]), 2)
        self.assertEqual(checkpoint["attempts"][0]["failure_category"], "quota_or_rate_limit")
        self.assertEqual(checkpoint["attempts"][1]["failure_category"], "temporary_unavailable")
        self.assertIsNotNone(checkpoint["last_error"])
        self.assertIn("Chờ quota hồi phục", checkpoint["next_step"])
        self.assertIsNotNone(checkpoint["next_retry_at"])

        # A rerun during cooldown does not call any model.
        waiting_runner = FakeRunner({})
        waiting = self.run_agent(
            [primary, secondary], waiting_runner, now=lambda: 1000.0
        )
        self.assertEqual(waiting.exit_code, 3)
        self.assertEqual(waiting.status, "waiting_for_quota")
        self.assertEqual(waiting_runner.calls, [])
        self.assertIn("cooldown", waiting.message.lower())

        # After cooldown expiry, the same checkpoint/task can continue with a free model.
        recovery_runner = FakeRunner(
            {primary.id: MODULE.AttemptResult(exit_code=0, duration_seconds=0.1)}
        )
        recovered = self.run_agent(
            [primary, secondary], recovery_runner, now=lambda: 2000.0
        )
        self.assertEqual(recovered.exit_code, 0)
        self.assertEqual(recovered.status, "completed")
        self.assertEqual(len(recovery_runner.calls), 1)
        self.assertIn("CHECKPOINT (resume, not restart)", recovery_runner.calls[0]["prompt"])

    def test_auth_or_config_error_does_not_switch_models(self):
        primary = free_model("opencode/primary-free")
        secondary = free_model("opencode/secondary-free")
        runner = FakeRunner(
            {
                primary.id: MODULE.AttemptResult(
                    exit_code=1,
                    stderr="401 Unauthorized: invalid API key Bearer sk-secret123456",
                )
            }
        )
        result = self.run_agent([primary, secondary], runner)
        self.assertEqual(result.exit_code, 1)
        self.assertEqual(result.status, "blocked_configuration")
        self.assertEqual([call["model"] for call in runner.calls], [primary.id])
        checkpoint = self.read_checkpoint()
        self.assertEqual(checkpoint["status"], "blocked_configuration")
        self.assertEqual(checkpoint["last_error"]["category"], "auth_or_configuration")
        self.assertNotIn("sk-secret123456", json.dumps(checkpoint))

    def test_ordinary_code_error_does_not_switch_models(self):
        primary = free_model("opencode/primary-free")
        secondary = free_model("opencode/secondary-free")
        runner = FakeRunner(
            {
                primary.id: MODULE.AttemptResult(
                    exit_code=1, stderr="TypeError: widget.value is undefined"
                )
            }
        )
        result = self.run_agent([primary, secondary], runner)
        self.assertEqual(result.exit_code, 1)
        self.assertEqual(result.status, "failed_no_fallback")
        self.assertEqual([call["model"] for call in runner.calls], [primary.id])

    def test_switch_and_attempt_limits_prevent_infinite_loops(self):
        models = [free_model(f"opencode/model-{index}-free") for index in range(4)]
        runner = FakeRunner(
            {
                model.id: MODULE.AttemptResult(exit_code=1, stderr="429 quota exceeded")
                for model in models
            }
        )
        result = self.run_agent(
            models, runner, max_total_attempts=3, max_switches=2
        )
        self.assertEqual(result.exit_code, 3)
        self.assertEqual(result.status, "failed_limit")
        self.assertEqual(len(runner.calls), 3)
        self.assertEqual(
            [call["model"] for call in runner.calls],
            [models[0].id, models[1].id, models[2].id],
        )
        self.assertEqual(self.read_checkpoint()["status"], "failed_limit")

    def test_working_tree_and_branch_are_preserved_without_mutating_git(self):
        primary = free_model("opencode/primary-free")
        secondary = free_model("opencode/secondary-free")
        git = FakeGit(snapshot(changed=("web/src/existing.ts", "web/src/other.ts")))
        runner = FakeRunner(
            {
                primary.id: MODULE.AttemptResult(exit_code=1, stderr="429 quota exceeded"),
                secondary.id: MODULE.AttemptResult(exit_code=0),
            }
        )
        result = self.run_agent([primary, secondary], runner, git=git)
        self.assertEqual(result.exit_code, 0)
        self.assertGreaterEqual(git.snapshot_calls, 2)
        checkpoint = self.read_checkpoint()
        self.assertEqual(checkpoint["repository"], {"branch": "feature/task", "head": "abc123"})
        self.assertEqual(
            checkpoint["modified_files"], ["web/src/existing.ts", "web/src/other.ts"]
        )
        self.assertIn("web/src/existing.ts", runner.calls[1]["prompt"])

    def test_lock_prevents_two_agents_editing_same_workspace(self):
        primary = free_model("opencode/primary-free")
        runner = FakeRunner(
            {primary.id: MODULE.AttemptResult(exit_code=0)}
        )
        with MODULE.WorkspaceLock(self.lock_file):
            with self.assertRaises(MODULE.WorkspaceLockError):
                self.run_agent([primary], runner)
        self.assertEqual(runner.calls, [])
        self.assertFalse(self.checkpoint_file.exists())

    def test_checkpoint_path_must_stay_outside_git_working_tree(self):
        inside_repo = self.repo / "checkpoint.json"
        with self.assertRaises(MODULE.ConfigurationError):
            MODULE.resolve_checkpoint_file(
                self.repo,
                "Fix issue",
                {"OPENCODE_CHECKPOINT_FILE": str(inside_repo)},
            )
        with self.assertRaises(MODULE.ConfigurationError):
            MODULE.run_with_fallback(
                task="Fix issue",
                models=(free_model(),),
                repo_root=self.repo,
                checkpoint_file=inside_repo,
                runner=FakeRunner({}),
                git_inspector=FakeGit(snapshot()),
            )

    def test_default_checkpoint_uses_runner_temp_outside_repo(self):
        path = MODULE.resolve_checkpoint_file(
            self.repo,
            "Fix issue",
            {
                "RUNNER_TEMP": str(self.root / "runner-temp"),
                "OPENCODE_TASK_ID": "issue-462",
            },
        )
        self.assertEqual(path.name, "issue-462.checkpoint.json")
        self.assertEqual(path.parent.parent, (self.root / "runner-temp").resolve())
        with self.assertRaises(ValueError):
            path.relative_to(self.repo.resolve())

    def test_summary_contains_model_attempts_without_secrets(self):
        summary_path = self.root / "summary.md"
        checkpoint = self.read_checkpoint() if self.checkpoint_file.exists() else {
            "attempts": [
                {
                    "attempt": 1,
                    "model": "opencode/primary-free",
                    "outcome": "Thất bại",
                    "failure_category": "quota_or_rate_limit",
                    "error_summary": "429 quota Bearer sk-secret123456789",
                    "duration_seconds": 1.2,
                }
            ]
        }
        result = MODULE.RunResult(
            exit_code=3,
            status="all_models_unavailable",
            message="Hết quota; không gọi model trả phí/Arena/OpenRouter",
        )
        MODULE.write_github_step_summary(checkpoint, result, summary_path)
        content = summary_path.read_text(encoding="utf-8")
        self.assertIn("opencode/primary-free", content)
        self.assertIn("Hết quota", content)
        self.assertIn("REDACTED", content)
        self.assertNotIn("sk-secret123456789", content)


if __name__ == "__main__":
    unittest.main()
