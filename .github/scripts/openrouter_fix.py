"""Fail-closed guard for the retired code-edit workflow entrypoint.

TMS coding agent chỉ dùng OpenCode CLI với model miễn phí đã allowlist qua
workflow GitHub Issues. Entrypoint legacy này không đọc credential, không gọi
API bên ngoài và luôn dừng an toàn.
"""
from __future__ import annotations

import sys


def main() -> int:
    print(
        "Entrypoint sửa code legacy đã bị vô hiệu hóa. "
        "Chỉ dùng OpenCode free model qua GitHub Issues.",
        file=sys.stderr,
    )
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
