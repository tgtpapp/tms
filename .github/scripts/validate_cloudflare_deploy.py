#!/usr/bin/env python3
"""Fail-closed guard for Cloudflare Pages production Git auto-deploy."""

import json
import os
import sys
import urllib.request


def verify_cloudflare_git_deploy_is_disabled(token, account_id, project, opener=None):
    if not token:
        raise RuntimeError("Thiếu CLOUDFLARE_API_TOKEN; không thể xác minh Cloudflare Git auto-deploy.")
    if not account_id or not project:
        raise RuntimeError("Thiếu Cloudflare account ID hoặc Pages project.")

    url = (
        "https://api.cloudflare.com/client/v4/accounts/"
        + account_id
        + "/pages/projects/"
        + project
    )
    request = urllib.request.Request(
        url,
        headers={"Authorization": "Bearer " + token},
    )
    open_url = opener or urllib.request.urlopen
    with open_url(request, timeout=20) as response:
        payload = json.load(response)

    if not payload.get("success"):
        raise RuntimeError("Không đọc được cấu hình Cloudflare Pages; dừng triển khai.")

    source = (payload.get("result") or {}).get("source") or {}
    config = source.get("config") or {}
    if config.get("production_deployments_enabled") is not False:
        raise RuntimeError(
            "Cloudflare Git production auto-deploy chưa được xác nhận tắt; "
            "hãy tắt thủ công trong Cloudflare Dashboard trước khi dispatch. "
            "Không tự sửa cấu hình production."
        )
    return True


def main():
    try:
        verify_cloudflare_git_deploy_is_disabled(
            os.environ.get("CLOUDFLARE_API_TOKEN"),
            os.environ.get("CLOUDFLARE_ACCOUNT_ID"),
            os.environ.get("CF_PAGES_PROJECT"),
        )
    except Exception as error:
        print("::error::" + str(error), file=sys.stderr)
        return 1

    print("Đã xác minh Cloudflare Git production auto-deploy đang tắt.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
