#!/usr/bin/env bash
set -euo pipefail
modules="${1:-}"

if [[ -z "$modules" ]]; then
  echo "Shared Supabase dependency changed: run the full Supabase unit suite."
  deno test supabase/tests/unit/
  exit $?
fi

IFS=',' read -r -a selected <<< "$modules"
for module in "${selected[@]}"; do
  case "$module" in
    M02) deno test supabase/tests/unit/vehicle_doc_plan.test.ts ;;
    M06) deno test supabase/tests/unit/doc_reader.test.ts supabase/tests/unit/scan_rules.test.ts ;;
    M08) deno test supabase/tests/unit/event_marketing.test.ts supabase/tests/unit/fanpage.test.ts supabase/tests/unit/fanpage_ai.test.ts ;;
    M09) deno test supabase/tests/unit/ai_business_context.test.ts supabase/tests/unit/ai_chat.test.ts supabase/tests/unit/ai_e2e_provider.test.ts supabase/tests/unit/ai_image.test.ts supabase/tests/unit/ai_live_setup.test.ts supabase/tests/unit/ai_phase_context.test.ts supabase/tests/unit/ai_work_summary.test.ts supabase/tests/unit/ai_worker_handoff.test.ts supabase/tests/unit/tenant_ai.test.ts ;;
    M10) deno test supabase/tests/unit/app_install.test.ts supabase/tests/unit/zalo.test.ts ;;
    *) echo "No Supabase unit suite is defined for $module; no unrelated module tests were run." ;;
  esac
done
