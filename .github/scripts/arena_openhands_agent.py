"""Fail-closed guard for the retired legacy coding-agent entrypoint.

TMS coding agent chỉ dùng OpenCode CLI với model miễn phí đã allowlist qua
workflow GitHub Issues. Entrypoint legacy này không được gọi bất kỳ API
coding bên ngoài nào và luôn dừng an toàn.
"""
from __future__ import annotations

import sys


def main() -> int:
    print(
        "Entrypoint coding-agent legacy đã bị vô hiệu hóa. "
        "Chỉ dùng OpenCode free model qua GitHub Issues (workflow opencode-free-agent).",
        file=sys.stderr,
    )
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
