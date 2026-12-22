import datetime as dt
import importlib.util
import unittest
from pathlib import Path
from zoneinfo import ZoneInfo

SCRIPT = Path(__file__).parents[1] / "scripts" / "nightly_zero_trust_loop.py"
SPEC = importlib.util.spec_from_file_location("nightly_zero_trust_loop", SCRIPT)
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)

class NightlyZeroTrustScheduleTests(unittest.TestCase):
    def test_deadline_is_five_am_vietnam_time(self):
        now = dt.datetime(2026, 12, 22, 0, 15, tzinfo=ZoneInfo("Asia/Ho_Chi_Minh"))
        deadline = MODULE.deadline_for_today(now)
        self.assertEqual(deadline.hour, 5)
        self.assertEqual(deadline.minute, 0)
        self.assertEqual(deadline.date(), now.date())

    def test_deadline_preserves_local_date(self):
        now = dt.datetime(2026, 12, 22, 4, 59, tzinfo=ZoneInfo("Asia/Ho_Chi_Minh"))
        self.assertEqual(MODULE.deadline_for_today(now).date(), now.date())

if __name__ == "__main__":
    unittest.main()
