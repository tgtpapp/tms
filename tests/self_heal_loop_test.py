"""Deterministic, isolated tests for the TMS self-heal stop/diagnose/repair gate.

This harness does not call Supabase, touch tenant data, edit the repository, or
invoke production workflows. It models a temporary CI failure in a temp dir.
"""
from __future__ import annotations

import tempfile
import unittest
from pathlib import Path


class SelfHealLoop:
    def __init__(self, *, repair_succeeds: bool = True, diagnosis_valid: bool = True):
        self.root = Path(tempfile.mkdtemp(prefix="tms-self-heal-loop-"))
        self.fixture = self.root / "fixture.txt"
        self.repair_succeeds = repair_succeeds
        self.diagnosis_valid = diagnosis_valid
        self.events: list[str] = []
        self.next_stage_ran = False

    def inject_failure(self) -> None:
        self.fixture.write_text("BROKEN: expected FIXED\n", encoding="utf-8")
        self.events.append("failure_injected")
        if self.fixture.read_text(encoding="utf-8").strip() != "FIXED":
            self.events.append("pipeline_stopped")
            raise AssertionError("INTENTIONAL_TEST_FAILURE: fixture is BROKEN")

    def diagnose(self, failure: AssertionError) -> None:
        self.events.append("diagnosis_started")
        if not self.diagnosis_valid or "INTENTIONAL_TEST_FAILURE" not in str(failure):
            self.events.append("diagnosis_rejected")
            raise RuntimeError("Failure evidence was not verified")
        self.events.append("root_cause_confirmed")

    def repair(self) -> None:
        if "root_cause_confirmed" not in self.events:
            raise RuntimeError("Repair blocked: diagnosis has not passed")
        self.events.append("repair_started")
        if self.repair_succeeds:
            self.fixture.write_text("FIXED\n", encoding="utf-8")
            self.events.append("repair_written")
        else:
            self.events.append("repair_failed")

    def retest(self) -> None:
        if "repair_written" not in self.events:
            raise RuntimeError("Retest blocked: no successful repair")
        self.events.append("retest_started")
        if self.fixture.read_text(encoding="utf-8").strip() != "FIXED":
            self.events.append("retest_failed")
            raise AssertionError("Regression remains after repair")
        self.events.append("retest_passed")

    def continue_pipeline(self) -> None:
        if "retest_passed" not in self.events:
            raise RuntimeError("NEXT_STAGE_BLOCKED: repair verification did not pass")
        self.next_stage_ran = True
        self.events.append("next_stage_started")

    def run(self) -> list[str]:
        try:
            self.inject_failure()
        except AssertionError as failure:
            self.diagnose(failure)
        self.repair()
        self.retest()
        self.continue_pipeline()
        return self.events


class SelfHealLoopGateTests(unittest.TestCase):
    def test_pipeline_stops_diagnoses_repairs_retests_then_continues(self):
        loop = SelfHealLoop()
        events = loop.run()
        self.assertLess(events.index("pipeline_stopped"), events.index("diagnosis_started"))
        self.assertLess(events.index("root_cause_confirmed"), events.index("repair_started"))
        self.assertLess(events.index("repair_written"), events.index("retest_started"))
        self.assertLess(events.index("retest_passed"), events.index("next_stage_started"))
        self.assertTrue(loop.next_stage_ran)

    def test_failed_repair_blocks_next_stage(self):
        loop = SelfHealLoop(repair_succeeds=False)
        with self.assertRaisesRegex(RuntimeError, "no successful repair"):
            loop.run()
        self.assertFalse(loop.next_stage_ran)
        self.assertNotIn("next_stage_started", loop.events)

    def test_unverified_failure_blocks_repair_and_next_stage(self):
        loop = SelfHealLoop(diagnosis_valid=False)
        with self.assertRaisesRegex(RuntimeError, "Failure evidence was not verified"):
            loop.run()
        self.assertFalse(loop.next_stage_ran)
        self.assertNotIn("repair_started", loop.events)
        self.assertNotIn("next_stage_started", loop.events)

    def test_next_stage_cannot_be_called_before_retest_passes(self):
        loop = SelfHealLoop()
        with self.assertRaisesRegex(RuntimeError, "NEXT_STAGE_BLOCKED"):
            loop.continue_pipeline()
        self.assertFalse(loop.next_stage_ran)


if __name__ == "__main__":
    unittest.main(verbosity=2)
