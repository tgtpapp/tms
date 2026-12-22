import importlib.util
import unittest
from pathlib import Path

RETIRED_SCRIPTS = (
    Path(__file__).with_name("arena_openhands_agent.py"),
    Path(__file__).with_name("openrouter_fix.py"),
)

FORBIDDEN_NETWORK_OR_CREDENTIAL_MARKERS = (
    "https://",
    "http://",
    "urllib",
    "requests",
    "socket",
    "os.environ",
    "getenv",
    "api_key",
    "Authorization",
)


def load_module(path: Path):
    spec = importlib.util.spec_from_file_location(path.stem, path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Không nạp được module: {path.name}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class RetiredCodingAgentProviderTests(unittest.TestCase):
    def test_retired_entrypoints_fail_closed_without_calling_providers(self):
        for path in RETIRED_SCRIPTS:
            with self.subTest(script=path.name):
                module = load_module(path)
                self.assertEqual(module.main(), 1)

    def test_no_network_calls_or_credential_reads_remain(self):
        for path in RETIRED_SCRIPTS:
            content = path.read_text(encoding="utf-8")
            for marker in FORBIDDEN_NETWORK_OR_CREDENTIAL_MARKERS:
                with self.subTest(script=path.name, marker=marker):
                    self.assertNotIn(marker, content)


if __name__ == "__main__":
    unittest.main()
