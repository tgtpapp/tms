#!/usr/bin/env python3
"""Unit tests for the fail-closed Cloudflare production deployment guard."""

import io
import json
import unittest
from unittest.mock import Mock

from validate_cloudflare_deploy import verify_cloudflare_git_deploy_is_disabled


def response(payload):
    return io.BytesIO(json.dumps(payload).encode("utf-8"))


class CloudflareDeployGuardTests(unittest.TestCase):
    def test_missing_token_fails_without_network_request(self):
        opener = Mock()
        with self.assertRaisesRegex(RuntimeError, "Thiếu CLOUDFLARE_API_TOKEN"):
            verify_cloudflare_git_deploy_is_disabled("", "account", "project", opener)
        opener.assert_not_called()

    def test_enabled_git_auto_deploy_fails_closed(self):
        opener = Mock(return_value=response({
            "success": True,
            "result": {"source": {"config": {"production_deployments_enabled": True}}},
        }))
        with self.assertRaisesRegex(RuntimeError, "auto-deploy chưa được xác nhận tắt"):
            verify_cloudflare_git_deploy_is_disabled("token", "account", "project", opener)

    def test_missing_setting_fails_closed(self):
        opener = Mock(return_value=response({
            "success": True,
            "result": {"source": {"config": {}}},
        }))
        with self.assertRaisesRegex(RuntimeError, "auto-deploy chưa được xác nhận tắt"):
            verify_cloudflare_git_deploy_is_disabled("token", "account", "project", opener)

    def test_disabled_git_auto_deploy_passes(self):
        opener = Mock(return_value=response({
            "success": True,
            "result": {"source": {"config": {"production_deployments_enabled": False}}},
        }))
        self.assertTrue(
            verify_cloudflare_git_deploy_is_disabled("token", "account", "project", opener)
        )
        opener.assert_called_once()

    def test_cloudflare_api_error_fails_closed(self):
        opener = Mock(return_value=response({
            "success": False,
            "errors": [{"message": "forbidden"}],
        }))
        with self.assertRaisesRegex(RuntimeError, "Không đọc được cấu hình"):
            verify_cloudflare_git_deploy_is_disabled("token", "account", "project", opener)

    def test_production_deploy_requires_explicit_dispatch_from_main(self):
        from pathlib import Path

        workflow = Path(__file__).resolve().parents[1] / "workflows" / "ci.yml"
        source = workflow.read_text(encoding="utf-8")
        preflight = source.split("\n  production_preflight:\n", 1)[1].split("\n  deploy:\n", 1)[0]
        deploy = source.split("\n  deploy:\n", 1)[1].split("\n  preview:\n", 1)[0]
        web = source.split("\n  web:\n", 1)[1]

        # Every production path must be an explicit dispatch on main with the
        # opt-in boolean set; a normal push/merge must never be sufficient.
        for name, job in (("preflight", preflight), ("Supabase deploy", deploy), ("Cloudflare deploy", web)):
            with self.subTest(job=name):
                self.assertIn("github.event_name == 'workflow_dispatch'", job)
                self.assertIn("github.ref == 'refs/heads/main'", job)
                self.assertIn("inputs.deploy_production == true", job)
                self.assertIn("(inputs.target_ref == '' || inputs.target_ref == 'main')", job)

        self.assertNotIn("github.event_name == 'push'", deploy)
        self.assertNotIn("github.event_name == 'push'", web)
        self.assertIn("environment: production", deploy)
        self.assertIn("environment: production", web)

    def test_production_preflight_blocks_both_deployment_jobs(self):
        from pathlib import Path

        workflow = Path(__file__).resolve().parents[1] / "workflows" / "ci.yml"
        source = workflow.read_text(encoding="utf-8")
        deploy = source.split("\n  deploy:\n", 1)[1].split("\n  preview:\n", 1)[0]
        web = source.split("\n  web:\n", 1)[1]

        self.assertIn("needs: [test, production_preflight]", deploy)
        self.assertIn("needs.production_preflight.result == 'success'", deploy)
        self.assertIn("needs: [test, production_preflight, deploy]", web)
        self.assertIn("needs.production_preflight.result == 'success'", web)
        self.assertEqual(source.count("run: python3 .github/scripts/validate_cloudflare_deploy.py"), 1)


if __name__ == "__main__":
    unittest.main()
