"""Parity guard for log-redaction blocks in SA05 workflows/scripts (SA05 §39).

Every block that redacts CI/agent logs before they reach an AI model or a
GitHub step summary must apply the full canonical pattern set. A partial
copy lets matching credential shapes (notably Supabase `sb_secret_` keys and
Gemini `AIza...` keys) pass through to the model in that one step.
"""

import pathlib
import unittest

REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]

FILES = [
    ".github/workflows/ci-auto-repair.yml",
    ".github/workflows/tms-ai-auto-repair.yml",
    ".github/workflows/tms-main-self-heal.yml",
    ".github/workflows/tms-self-heal-worker.yml",
    ".github/scripts/opencode_free_model_rotation.py",
]

CANONICAL_MARKERS = [
    "authorization:",
    "api[_-]?key",
    "gh[pousr]_",
    "sb_secret_",
    "AIza",
    # SA05 §41: `sk-` API-key shapes were missing from the worker,
    # main-self-heal, and ci-auto-repair blocks (ai-auto-repair and the
    # rotation helper already redacted them).
    "sk-[A-Za-z0-9_-]",
]


def redaction_blocks(text: str) -> list[tuple[int, str]]:
    """Group lines containing REDACTED into blocks (gap <= 2 lines)."""
    lines = text.splitlines()
    hits = [i for i, line in enumerate(lines) if "REDACTED" in line]
    blocks: list[tuple[int, str]] = []
    start = prev = None
    for idx in hits:
        if start is None or idx - prev > 3:
            if start is not None:
                blocks.append((start + 1, "\n".join(lines[start : prev + 1])))
            start = idx
        prev = idx
    if start is not None:
        blocks.append((start + 1, "\n".join(lines[start : prev + 1])))
    return blocks


class LogRedactionParityTest(unittest.TestCase):
    def test_every_redaction_block_has_full_canonical_set(self) -> None:
        for rel in FILES:
            path = REPO_ROOT / rel
            self.assertTrue(path.exists(), f"missing file: {rel}")
            blocks = redaction_blocks(path.read_text(encoding="utf-8"))
            self.assertTrue(blocks, f"{rel}: expected at least one redaction block")
            for lineno, block in blocks:
                for marker in CANONICAL_MARKERS:
                    self.assertIn(
                        marker,
                        block,
                        f"{rel}:{lineno}: redaction block is missing pattern marker {marker!r}",
                    )


if __name__ == "__main__":
    unittest.main()
