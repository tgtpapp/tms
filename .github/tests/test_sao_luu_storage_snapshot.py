import importlib.util
from pathlib import Path
import sys
import types
import unittest
import tempfile


ROOT = Path(__file__).resolve().parents[2]
SCRIPT_PATH = ROOT / ".github/scripts/sao_luu_storage.py"
# The snapshot helpers are pure; the runtime database dependency is not needed in unit tests.
sys.modules.setdefault("psycopg", types.ModuleType("psycopg"))
SPEC = importlib.util.spec_from_file_location("sao_luu_storage", SCRIPT_PATH)
STORAGE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(STORAGE)


class StorageSnapshotConsistencyTests(unittest.TestCase):
    def setUp(self):
        self.baseline = [
            {"bucket": "giay-to", "name": "tenant-a/a.pdf",
             "updated_at": "2026-12-23T10:00:00+07:00", "size": "120"},
            {"bucket": "banner-kho", "name": "tenant-a/b.png",
             "updated_at": "2026-12-23T10:01:00+07:00", "size": "240"},
        ]

    def test_identical_manifest_matches_independent_of_order(self):
        self.assertTrue(STORAGE.metadata_snapshot_matches(
            self.baseline, list(reversed(self.baseline))
        ))

    def test_new_object_is_detected(self):
        after = self.baseline + [
            {"bucket": "giay-to", "name": "tenant-a/new.pdf",
             "updated_at": "2026-12-23T10:02:00+07:00", "size": "64"},
        ]
        self.assertFalse(STORAGE.metadata_snapshot_matches(self.baseline, after))

    def test_updated_object_is_detected_even_when_size_is_unchanged(self):
        after = [dict(row) for row in self.baseline]
        after[0]["updated_at"] = "2026-12-23T10:03:00+07:00"
        self.assertFalse(STORAGE.metadata_snapshot_matches(self.baseline, after))

    def test_deleted_object_is_detected(self):
        self.assertFalse(STORAGE.metadata_snapshot_matches(
            self.baseline, self.baseline[:1]
        ))

    def test_missing_recursive_download_object_is_retryable(self):
        with tempfile.TemporaryDirectory() as directory:
            with self.assertRaises(STORAGE.StorageSnapshotChanged):
                STORAGE.local_object(Path(directory), "giay-to", "tenant-a/missing.pdf")

    def test_retry_is_bounded_and_only_for_snapshot_changed_exit_code(self):
        workflow = (ROOT / ".github/workflows/sao-luu-dem.yml").read_text()
        self.assertIn("for attempt in 1 2 3", workflow)
        self.assertIn('status" -ne 75', workflow)
        self.assertIn("rm -rf \"$STORAGE_BACKUP_DIR\"", workflow)
        self.assertIn("STORAGE changed during all 3 snapshot attempts", workflow)

    def test_snapshot_manifest_uses_one_ordered_database_aggregate(self):
        workflow = (ROOT / ".github/workflows/sao-luu-dem.yml").read_text()
        self.assertIn("json_agg(json_build_object", workflow)
        self.assertIn("order by bucket_id, name", workflow)
        self.assertIn("'updated_at', updated_at", workflow)
        self.assertIn("'size', metadata->>'size'", workflow)


if __name__ == "__main__":
    unittest.main()
