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


if __name__ == "__main__":
    unittest.main()
