#!/usr/bin/env bash
set -euo pipefail

modules="${1:-}"
run_node_tests() {
  local module="$1"; shift
  local -a files=("$@")
  if (("${#files[@]}" == 0)); then
    if [[ "${HAS_SUPABASE:-false}" == "true" && ( "$module" == "M02" || "$module" == "M06" ) ]]; then
      echo "NO WEB UNIT TESTS for $module; module-specific Supabase tests are required in the Deno stage."
      return 0
    fi
    echo "::error::NO TESTS DEFINED for $module (web unit); module acceptance is blocked."
    return 3
  fi
  echo "=== Unit tests $module ==="
  node --test "${files[@]}"
}

if [[ -z "$modules" ]]; then
  echo "Shared/app-level change: run existing TMS unit suite."
  npm run test:unit:tms
  exit $?
fi

IFS=',' read -r -a selected <<< "$modules"
for module in "${selected[@]}"; do
  case "$module" in
    M01) run_node_tests "$module" ;;
    M02) run_node_tests "$module" ;;
    M03) run_node_tests "$module" tests/unit/tripAssignment.test.ts ;;
    M04) run_node_tests "$module" ;;
    M05) run_node_tests "$module" ;;
    M06) run_node_tests "$module" ;;
    M07) run_node_tests "$module" tests/unit/adminMenu.test.ts ;;
    M08) run_node_tests "$module" tests/unit/bannerPick.test.ts tests/unit/bannerInfo.test.ts tests/unit/bannerAi.test.ts tests/unit/bannerDesign.test.ts tests/unit/bannerProvider.test.ts tests/unit/canvasPhotoLibrary.test.ts tests/unit/dailyAiBanner.test.ts tests/unit/dailyAiBannerGeneration.test.ts ;;
    M09) run_node_tests "$module" tests/unit/aiCollaboration.test.ts tests/unit/aiIntelligence.test.ts tests/unit/aiKnowledge.test.ts tests/unit/aiLiveTools.test.ts tests/unit/aiOperations.test.ts tests/unit/aiStudio.test.ts tests/unit/aiWorkforce.test.ts tests/unit/aiWorkforceOps.test.ts tests/unit/aiWorkforceProbe.test.ts ;;
    M10)
      run_node_tests "$module" tests/unit/vexereSync.test.ts
      node --experimental-default-type=module ../extension/vexere-tab-reader/test/import.test.mjs
      node --experimental-default-type=module ../extension/vexere-tab-reader/test/reader.test.mjs
      node --experimental-default-type=module ../extension/vexere-tab-reader/test/queue.test.mjs
      node --experimental-default-type=module ../extension/vexere-tab-reader/test/background.test.mjs
      node --experimental-default-type=module ../extension/vexere-tab-reader/test/hint.test.mjs
      npm run build:ext -- --check
      npm run build:zip -- --check
      ;;
    *) echo "::error::Unknown module id: $module"; exit 2 ;;
  esac
done
