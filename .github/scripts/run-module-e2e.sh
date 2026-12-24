#!/usr/bin/env bash
set -euo pipefail

modules="${1:-}"
if [[ -z "$modules" ]]; then
  echo "Shared/app-level change: run the TMS E2E suite."
  npx playwright test
  exit $?
fi

IFS=',' read -r -a selected <<< "$modules"
ran=false
for module in "${selected[@]}"; do
  case "$module" in
    M10)
      echo "=== E2E M10 (VeXeRe integration) ==="
      npx playwright test e2e/vexere-date-dom.spec.ts
      ran=true
      ;;
    M01|M02|M03|M04|M05|M06|M07|M08|M09)
      echo "::warning::NO TESTS DEFINED for $module (module-specific E2E); do not treat as PASS."
      ;;
    *)
      echo "::error::Unknown module id: $module"
      exit 2
      ;;
  esac
done
if [[ "$ran" == false ]]; then
  echo "No module-specific E2E exists for the selected module(s); unit/typecheck/build results remain separate."
fi
