#!/usr/bin/env bash
# Validate only changed web/extension scope during an AI repair round.
# Main/release and shared dependency changes keep the full regression gate.
set -euo pipefail

ROOT="$(git rev-parse --show-toplevel)"
cd "$ROOT"

DIFF_BASE="${TMS_DIFF_BASE_SHA:-HEAD}"
force_full="${TMS_FULL_CI:-false}"
changed="$({ git diff --name-only "$DIFF_BASE"; git ls-files --others --exclude-standard; } | sed '/^$/d' | sort -u)"
if [[ -z "$changed" && "$force_full" != "true" ]]; then
  echo "Không có file thay đổi; bỏ qua kiểm tra."
  exit 0
fi

has() { grep -Eq "$1" <<< "$changed"; }
if has '^\.github/workflows/|^\.github/scripts/validate-changed-scope\.sh$|^supabase/config\.toml$'; then force_full=true; fi
has_web=false
has_extension=false
if has '^(web/|extension/)'; then has_web=true; fi
if has '^extension/|^web/scripts/build-extension|^web/scripts/build-extension-zip|^web/src/lib/tabImport\.ts$|^web/\.env\.production
if [[ "$force_full" == "true" ]]; then has_web=true; has_extension=true; fi

if [[ "$has_web" == true ]]; then
  stamp_dir="${RUNNER_TEMP:-${TMPDIR:-/tmp}}"
  mkdir -p "$stamp_dir"
  stamp="$stamp_dir/tms-npm-install.sha"
  fingerprint="$(sha256sum web/package.json web/package-lock.json | sha256sum | awk '{print $1}')"
  installed=""
  [[ -f "$stamp" ]] && installed="$(cat "$stamp")"
  if [[ ! -d web/node_modules || ( -f "$stamp" && "$installed" != "$fingerprint" ) ]]; then
    echo "Cài dependencies vì node_modules chưa có hoặc lockfile đổi sau lần cài trước."
    (cd web && npm ci --no-audit --no-fund)
  else
    echo "Tái sử dụng node_modules đã cài trong job này."
  fi
  printf '%s' "$fingerprint" > "$stamp"

  admin_only='^web/(admin\.html|src/admin\.tsx|src/lib/(adminMenu|platformLocale|superAdmin)\.ts|src/screens/(AdminLogin|Platform|SuperAdmin[^/]*)\.tsx)$'
  shared_ui='^web/(vite\.config\.ts|package\.json|package-lock\.json)|^web/src/(components/|lib/|hooks/|config\.ts$)'
  tenant_ui="$(grep -E '^web/(index\.html|src/|public/|vite\.config\.ts|tsconfig)' <<< "$changed" | grep -vE "$admin_only" || true)"
  admin_ui="$(grep -E "$admin_only|$shared_ui" <<< "$changed" | grep -vE '^web/src/components/AdminMenu\.tsx$|^web/src/lib/adminMenu\.ts

  if [[ "$force_full" == "true" ]] || has '^web/package\.json$|^web/package-lock\.json$'; then
    echo "Main/release hoặc dependency dùng chung: chạy full web check."
    (cd web && npm audit --omit=dev --audit-level=critical && npm run check && npm run build:admin)
  else
    if has '^web/'; then (cd web && npm run typecheck); fi
    if [[ -n "$tenant_ui" ]]; then (cd web && npm run build:app); fi
    if [[ -n "$admin_ui" ]]; then (cd web && npm run build:admin); fi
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

echo "Scoped validation completed for changed paths only."
 || true)"

  if [[ "$force_full" == "true" ]] || has '^web/package\.json$|^web/package-lock\.json$'; then
    echo "Main/release hoặc dependency dùng chung: chạy full web check."
    (cd web && npm audit --omit=dev --audit-level=critical && npm run check && npm run build:admin)
  else
    if has '^web/'; then (cd web && npm run typecheck); fi
    if [[ -n "$tenant_ui" ]]; then (cd web && npm run build:app); fi
    if [[ -n "$admin_ui" ]]; then (cd web && npm run build:admin); fi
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

echo "Scoped validation completed for changed paths only."
; then has_extension=true; fi
if [[ "$force_full" == "true" ]]; then has_web=true; has_extension=true; fi

if [[ "$has_web" == true ]]; then
  stamp_dir="${RUNNER_TEMP:-${TMPDIR:-/tmp}}"
  mkdir -p "$stamp_dir"
  stamp="$stamp_dir/tms-npm-install.sha"
  fingerprint="$(sha256sum web/package.json web/package-lock.json | sha256sum | awk '{print $1}')"
  installed=""
  [[ -f "$stamp" ]] && installed="$(cat "$stamp")"
  if [[ ! -d web/node_modules || ( -f "$stamp" && "$installed" != "$fingerprint" ) ]]; then
    echo "Cài dependencies vì node_modules chưa có hoặc lockfile đổi sau lần cài trước."
    (cd web && npm ci --no-audit --no-fund)
  else
    echo "Tái sử dụng node_modules đã cài trong job này."
  fi
  printf '%s' "$fingerprint" > "$stamp"

  admin_only='^web/(admin\.html|src/admin\.tsx|src/lib/(adminMenu|platformLocale|superAdmin)\.ts|src/screens/(AdminLogin|Platform|SuperAdmin[^/]*)\.tsx)$'
  shared_ui='^web/(vite\.config\.ts|package\.json|package-lock\.json)|^web/src/(components/|lib/|hooks/|config\.ts$)'
  tenant_ui="$(grep -E '^web/(index\.html|src/|public/|vite\.config\.ts|tsconfig)' <<< "$changed" | grep -vE "$admin_only" || true)"
  admin_ui="$(grep -E "$admin_only|$shared_ui" <<< "$changed" | grep -vE '^web/src/components/AdminMenu\.tsx$|^web/src/lib/adminMenu\.ts

  if [[ "$force_full" == "true" ]] || has '^web/package\.json$|^web/package-lock\.json$'; then
    echo "Main/release hoặc dependency dùng chung: chạy full web check."
    (cd web && npm audit --omit=dev --audit-level=critical && npm run check && npm run build:admin)
  else
    if has '^web/'; then (cd web && npm run typecheck); fi
    if [[ -n "$tenant_ui" ]]; then (cd web && npm run build:app); fi
    if [[ -n "$admin_ui" ]]; then (cd web && npm run build:admin); fi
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

echo "Scoped validation completed for changed paths only."
 || true)"

  if [[ "$force_full" == "true" ]] || has '^web/package\.json$|^web/package-lock\.json$'; then
    echo "Main/release hoặc dependency dùng chung: chạy full web check."
    (cd web && npm audit --omit=dev --audit-level=critical && npm run check && npm run build:admin)
  else
    if has '^web/'; then (cd web && npm run typecheck); fi
    if [[ -n "$tenant_ui" ]]; then (cd web && npm run build:app); fi
    if [[ -n "$admin_ui" ]]; then (cd web && npm run build:admin); fi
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

echo "Scoped validation completed for changed paths only."
