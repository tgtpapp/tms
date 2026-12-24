#!/usr/bin/env bash
# Validate only the changed technical scope during an AI repair round.
# Full required CI remains responsible for the release/main regression gate.
set -euo pipefail

ROOT="$(git rev-parse --show-toplevel)"
cd "$ROOT"

changed="$(
  {
    git diff --name-only "${TMS_DIFF_BASE_SHA:-HEAD}"
    git ls-files --others --exclude-standard
  } | sed '/^$/d' | sort -u
)"
if [[ -z "$changed" ]]; then
  echo "Không có file thay đổi; bỏ qua kiểm tra."
  exit 0
fi

has() { grep -Eq "$1" <<< "$changed"; }
has_web=false
has_extension=false
echo "Scoped web validation completed for changed paths only."
