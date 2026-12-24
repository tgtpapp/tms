#!/usr/bin/env bash
# Validate only changed web/extension scope during an AI repair round or selective PR CI.
# Main/release keeps the full regression gate.
set -euo pipefail

ROOT="$(git rev-parse --show-toplevel)"
cd "$ROOT"

DIFF_BASE="${TMS_DIFF_BASE_SHA:-HEAD}"
changed="$(
  {
    git diff --name-only "$DIFF_BASE"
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
force_full="${TMS_FULL_CI:-false}"
if has '^\\.github/workflows/|^\\.github/scripts/validate-changed-scope\\.sh$|^supabase/config\\.toml

if [[ "$has_web" == true ]]; then
  stamp_dir="${RUNNER_TEMP:-${TMPDIR:-/tmp}}"
  mkdir -p "$stamp_dir"
  stamp="$stamp_dir/tms-npm-install.sha"
  fingerprint="$(sha256sum web/package.json web/package-lock.json | sha256sum | awk '{print $1}')"
  installed=""
  [[ -f "$stamp" ]] && installed="$(cat "$stamp")"
  if [[ ! -d web/node_modules || ( -f "$stamp" && "$installed" != "$fingerprint" ) ]]; then
    echo "Cài dependencies vì node_modules chưa có hoặc manifest/lockfile đổi sau lần cài trước."
    (cd web && npm ci --no-audit --no-fund)
  else
    echo "Tái sử dụng node_modules đã được cài trong job này."
  fi
  printf '%s' "$fingerprint" > "$stamp"

  if [[ "$force_full" == "true" ]]; then
    echo "Main/release gate: chạy full web check."
    (cd web && npm audit --omit=dev --audit-level=critical && npm run check)
  elif has '^web/package\.json$|^web/package-lock\.json$'; then
    echo "Manifest/lockfile thay đổi: chạy full web check vì dependency dùng chung."
    (cd web && npm audit --omit=dev --audit-level=critical && npm run check)
  else
    if has '^web/'; then
      (cd web && npm run typecheck)
    fi

    if has '^web/(src/|index\.html$|admin\.html$|public/|vite\.config\.|tsconfig)'; then
      (cd web && npm run build:app)
    fi

    mapfile -t unit_tests < <(grep -E '^web/tests/unit/.*\.test\.(js|mjs|cjs|ts)$' <<< "$changed" | sed 's#^web/##')
    if (( ${#unit_tests[@]} > 0 )); then
      echo "Chạy đúng unit test đã thay đổi: ${unit_tests[*]}"
      (cd web && node --test "${unit_tests[@]}")
    fi

    if [[ "$has_extension" == true ]]; then
      echo "Thay đổi tiện ích trình duyệt: chạy riêng bộ kiểm tra extension."
      (cd web && npm run build:ext -- --check && npm run test:extension:vexere && npm run build:zip -- --check)
    fi
  fi
fi

echo "Scoped web validation completed for changed paths only."
; then force_full=true; fi
if has '^(web/|extension/)'; then has_web=true; fi
if has '^extension/|^web/scripts/build-extension|^web/scripts/build-extension-zip'; then has_extension=true; fi
if [[ "$force_full" == "true" ]]; then has_web=true; has_extension=true; fi

if [[ "$has_web" == true ]]; then
  stamp_dir="${RUNNER_TEMP:-${TMPDIR:-/tmp}}"
  mkdir -p "$stamp_dir"
  stamp="$stamp_dir/tms-npm-install.sha"
  fingerprint="$(sha256sum web/package.json web/package-lock.json | sha256sum | awk '{print $1}')"
  installed=""
  [[ -f "$stamp" ]] && installed="$(cat "$stamp")"
  if [[ ! -d web/node_modules || "$installed" != "$fingerprint" ]]; then
    echo "Cài dependencies vì node_modules chưa có hoặc manifest/lockfile đã đổi."
    (cd web && npm ci --no-audit --no-fund)
    printf '%s' "$fingerprint" > "$stamp"
  else
    echo "Tái sử dụng node_modules; manifest/lockfile không đổi."
  fi

  if [[ "$force_full" == "true" ]]; then
    echo "Main/release gate: chạy full web check."
    (cd web && npm audit --omit=dev --audit-level=critical && npm run check)
  elif has '^web/package\.json$|^web/package-lock\.json$'; then
    echo "Manifest/lockfile thay đổi: chạy full web check vì dependency dùng chung."
    (cd web && npm audit --omit=dev --audit-level=critical && npm run check)
  else
    if has '^web/'; then
      (cd web && npm run typecheck)
    fi

    if has '^web/(src/|index\.html$|admin\.html$|public/|vite\.config\.|tsconfig)'; then
      (cd web && npm run build:app)
    fi

    mapfile -t unit_tests < <(grep -E '^web/tests/unit/.*\.test\.(js|mjs|cjs|ts)$' <<< "$changed" | sed 's#^web/##')
    if (( ${#unit_tests[@]} > 0 )); then
      echo "Chạy đúng unit test đã thay đổi: ${unit_tests[*]}"
      (cd web && node --test "${unit_tests[@]}")
    fi

    if [[ "$has_extension" == true ]]; then
      echo "Thay đổi tiện ích trình duyệt: chạy riêng bộ kiểm tra extension."
      (cd web && npm run build:ext -- --check && npm run test:extension:vexere && npm run build:zip -- --check)
    fi
  fi
fi

echo "Scoped web validation completed for changed paths only."
