"""Contract guards for the TMS AI auto-repair workflow (SA05 §41).

Three invariants that must stay aligned across prompt, agent permissions,
and the authoritative publish validator:

1. The validator allows exactly the workflow files the prompt authorizes
   (.github/workflows/ci.yml and .github/workflows/tms-ai-auto-repair.yml).
2. The agent-level edit deny list covers secret-shaped paths (*.env*,
   *.pem, *.key) at parity with the worker/main-self-heal workflows
   (the publish validator is the backstop, not the only layer).
3. The worker and main-self-heal agent deny sets stay identical.
"""

import pathlib
import re
import unittest

REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]
WF = REPO_ROOT / ".github" / "workflows"

ALLOWED_EDIT_WORKFLOWS = [
    ".github/workflows/ci.yml",
    ".github/workflows/tms-ai-auto-repair.yml",
]


def deny_set(text: str) -> set[tuple[str, str]]:
    out = set()
    for m in re.finditer(
        r'"action":\s*"(read|edit)",\s*\n?\s*"resource":\s*"([^"]+)",\s*\n?\s*"effect":\s*"deny"',
        text,
    ):
        out.add((m.group(1), m.group(2)))
    for m in re.finditer(
        r'\{\s*"action":\s*"(read|edit)",\s*"resource":\s*"([^"]+)",\s*"effect":\s*"deny"\s*\}',
        text,
    ):
        out.add((m.group(1), m.group(2)))
    return out


class AiAutoRepairContractTest(unittest.TestCase):
    def setUp(self) -> None:
        self.text = (WF / "tms-ai-auto-repair.yml").read_text(encoding="utf-8")

    def test_validator_allows_exactly_the_prompt_authorized_workflows(self) -> None:
        marker = "explicitly allowed CI files"
        self.assertIn(marker, self.text)
        for allowed in ALLOWED_EDIT_WORKFLOWS:
            self.assertIn(f'"$path" != "{allowed}"', self.text)
        # The prompt must authorize the same set (no prompt/validator drift).
        prompt_line = next(
            ln for ln in self.text.splitlines() if "You may edit ONLY" in ln
        )
        for allowed in ALLOWED_EDIT_WORKFLOWS:
            self.assertIn(allowed, prompt_line)

    def test_agent_edit_deny_covers_secret_shapes(self) -> None:
        denies = deny_set(self.text)
        for resource in ("*.env*", "*.pem", "*.key"):
            self.assertIn(("edit", resource), denies)

    def test_worker_and_main_self_heal_deny_sets_match(self) -> None:
        worker = deny_set((WF / "tms-self-heal-worker.yml").read_text(encoding="utf-8"))
        main = deny_set((WF / "tms-main-self-heal.yml").read_text(encoding="utf-8"))
        self.assertEqual(worker, main)


if __name__ == "__main__":
    unittest.main()
