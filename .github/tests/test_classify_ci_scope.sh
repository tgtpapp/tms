#!/usr/bin/env bash
set -euo pipefail
script="$(dirname "$0")/../scripts/classify-ci-scope.sh"

check() {
  local label="$1" input="$2" expected="$3" actual
  actual="$(printf '%s\n' "$input" | bash "$script")"
  actual="$(printf '%s\n' "$actual" | grep -E '^(admin|tms|sb|edge|db|deploy_sb|infra|doc_types|modules|unmapped)=')"
  if [[ "$actual" != "$expected" ]]; then
    printf 'FAIL %s\nExpected:\n%s\nActual:\n%s\n' "$label" "$expected" "$actual" >&2
    exit 1
  fi
  printf 'PASS %s\n' "$label"
}

base='admin=false
tms=false
sb=false
edge=false
db=false
deploy_sb=false
infra=false
doc_types=false
modules=
unmapped=false'
check 'docs only' 'docs/MODULE-QUALITY-GATES.md' "$base"
check 'Super Admin only' $'web/admin.html\nweb/src/screens/SuperAdminSelfHealing.tsx' $'admin=true\ntms=false\nsb=false\nedge=false\ndb=false\ndeploy_sb=false\ninfra=false\ndoc_types=false\nmodules=\nunmapped=false'
check 'TMS M04 only' 'web/src/screens/Sell.tsx' $'admin=false\ntms=true\nsb=false\nedge=false\ndb=false\ndeploy_sb=false\ninfra=false\ndoc_types=false\nmodules=M04\nunmapped=false'
check 'TMS M01 only' 'web/src/screens/Staff.tsx' $'admin=false\ntms=true\nsb=false\nedge=false\ndb=false\ndeploy_sb=false\ninfra=false\ndoc_types=false\nmodules=M01\nunmapped=false'
check 'TMS M03 only' 'web/src/screens/Trips.tsx' $'admin=false\ntms=true\nsb=false\nedge=false\ndb=false\ndeploy_sb=false\ninfra=false\ndoc_types=false\nmodules=M03\nunmapped=false'
check 'M09 AI unit test' 'web/tests/unit/aiWorkforce.test.ts' $'admin=false\ntms=true\nsb=false\nedge=false\ndb=false\ndeploy_sb=false\ninfra=false\ndoc_types=false\nmodules=M09\nunmapped=false'
check 'M10 VeXeRe extension' 'extension/vexere-tab-reader/reader.js' $'admin=false\ntms=true\nsb=false\nedge=false\ndb=false\ndeploy_sb=false\ninfra=false\ndoc_types=false\nmodules=M10\nunmapped=false'
check 'shared package dependency' 'web/package-lock.json' $'admin=true\ntms=true\nsb=false\nedge=false\ndb=false\ndeploy_sb=false\ninfra=false\ndoc_types=false\nmodules=\nunmapped=false'
check 'shared doc type' 'web/src/lib/docTypes.ts' $'admin=true\ntms=true\nsb=false\nedge=false\ndb=false\ndeploy_sb=false\ninfra=false\ndoc_types=true\nmodules=\nunmapped=false'
check 'shared migration' 'supabase/migrations/20261224100000_example.sql' $'admin=false\ntms=false\nsb=true\nedge=false\ndb=true\ndeploy_sb=true\ninfra=false\ndoc_types=false\nmodules=\nunmapped=false'
check 'shared Edge Function helper' 'supabase/functions/_shared/auth.ts' $'admin=true\ntms=true\nsb=true\nedge=true\ndb=false\ndeploy_sb=true\ninfra=false\ndoc_types=false\nmodules=\nunmapped=false'
check 'platform Edge Function is admin app plus Supabase' 'supabase/functions/platform-self-heal/index.ts' $'admin=true\ntms=false\nsb=true\nedge=true\ndb=false\ndeploy_sb=true\ninfra=false\ndoc_types=false\nmodules=\nunmapped=false'
check 'Super Admin pgTAP remains admin-owned' 'supabase/tests/database/42_super_admin.test.sql'  'supabase/tests/e2e/admin_users.e2e.ts' $'admin=true\ntms=false\nsb=true\nedge=false\ndb=true\ndeploy_sb=false\ninfra=false\ndoc_types=false\nmodules=\nunmapped=false'
check 'M02 Deno vehicle plan unit test' 'supabase/tests/unit/vehicle_doc_plan.test.ts' $'admin=false\ntms=false\nsb=true\nedge=false\ndb=false\ndeploy_sb=false\ninfra=false\ndoc_types=false\nmodules=M02\nunmapped=false'
check 'M06 Deno document unit test' 'supabase/tests/unit/doc_reader.test.ts' $'admin=false\ntms=false\nsb=true\nedge=false\ndb=false\ndeploy_sb=false\ninfra=false\ndoc_types=false\nmodules=M06\nunmapped=false'
check 'M09 Edge Function' 'supabase/functions/ai-chat/index.ts' $'admin=false\ntms=true\nsb=true\nedge=true\ndb=false\ndeploy_sb=true\ninfra=false\ndoc_types=false\nmodules=M09\nunmapped=false'
check 'M06 Edge Function' 'supabase/functions/doc-reader/index.ts' $'admin=false\ntms=true\nsb=true\nedge=true\ndb=false\ndeploy_sb=true\ninfra=false\ndoc_types=false\nmodules=M06\nunmapped=false'
check 'unknown Edge Function fails closed' 'supabase/functions/new-unknown/index.ts' $'admin=false\ntms=false\nsb=true\nedge=true\ndb=false\ndeploy_sb=true\ninfra=false\ndoc_types=false\nmodules=\nunmapped=true'
check 'VeXeRe E2E is M10 only' 'web/e2e/vexere-date-dom.spec.ts' $'admin=false\ntms=true\nsb=false\nedge=false\ndb=false\ndeploy_sb=false\ninfra=false\ndoc_types=false\nmodules=M10\nunmapped=false'
check 'workflow infrastructure' '.github/workflows/ci.yml' $'admin=false\ntms=false\nsb=false\nedge=false\ndb=false\ndeploy_sb=false\ninfra=true\ndoc_types=false\nmodules=\nunmapped=false'

unknown="$(printf '%s\n' 'web/src/screens/NewUnregisteredScreen.tsx' | bash "$script")"
grep -qx 'unmapped=true' <<<"$unknown"
grep -qx 'unmapped_path=web/src/screens/NewUnregisteredScreen.tsx' <<<"$unknown"
printf 'PASS unknown screen fails closed\n'

unknown_test="$(printf '%s\n' 'web/e2e/new-flow.spec.ts' | bash "$script")"
grep -qx 'unmapped=true' <<<"$unknown_test"
printf 'PASS unowned E2E fails closed\n'
admin=true\ntms=false\nsb=true\nedge=false\ndb=true\ndeploy_sb=false\ninfra=false\ndoc_types=false\nmodules=\nunmapped=false'
check 'Super Admin DB E2E is database plus admin' 'supabase/tests/e2e/admin_users.e2e.ts' $'admin=true\ntms=false\nsb=true\nedge=false\ndb=true\ndeploy_sb=false\ninfra=false\ndoc_types=false\nmodules=\nunmapped=false'
check 'M02 Deno vehicle plan unit test' 'supabase/tests/unit/vehicle_doc_plan.test.ts' $'admin=false\ntms=false\nsb=true\nedge=false\ndb=false\ndeploy_sb=false\ninfra=false\ndoc_types=false\nmodules=M02\nunmapped=false'
check 'M06 Deno document unit test' 'supabase/tests/unit/doc_reader.test.ts' $'admin=false\ntms=false\nsb=true\nedge=false\ndb=false\ndeploy_sb=false\ninfra=false\ndoc_types=false\nmodules=M06\nunmapped=false'
check 'M09 Edge Function' 'supabase/functions/ai-chat/index.ts' $'admin=false\ntms=true\nsb=true\nedge=true\ndb=false\ndeploy_sb=true\ninfra=false\ndoc_types=false\nmodules=M09\nunmapped=false'
check 'M06 Edge Function' 'supabase/functions/doc-reader/index.ts' $'admin=false\ntms=true\nsb=true\nedge=true\ndb=false\ndeploy_sb=true\ninfra=false\ndoc_types=false\nmodules=M06\nunmapped=false'
check 'unknown Edge Function fails closed' 'supabase/functions/new-unknown/index.ts' $'admin=false\ntms=false\nsb=true\nedge=true\ndb=false\ndeploy_sb=true\ninfra=false\ndoc_types=false\nmodules=\nunmapped=true'
check 'VeXeRe E2E is M10 only' 'web/e2e/vexere-date-dom.spec.ts' $'admin=false\ntms=true\nsb=false\nedge=false\ndb=false\ndeploy_sb=false\ninfra=false\ndoc_types=false\nmodules=M10\nunmapped=false'
check 'workflow infrastructure' '.github/workflows/ci.yml' $'admin=false\ntms=false\nsb=false\nedge=false\ndb=false\ndeploy_sb=false\ninfra=true\ndoc_types=false\nmodules=\nunmapped=false'

unknown="$(printf '%s\n' 'web/src/screens/NewUnregisteredScreen.tsx' | bash "$script")"
grep -qx 'unmapped=true' <<<"$unknown"
grep -qx 'unmapped_path=web/src/screens/NewUnregisteredScreen.tsx' <<<"$unknown"
printf 'PASS unknown screen fails closed\n'

unknown_test="$(printf '%s\n' 'web/e2e/new-flow.spec.ts' | bash "$script")"
grep -qx 'unmapped=true' <<<"$unknown_test"
printf 'PASS unowned E2E fails closed\n'

unknown_db="$(printf '%s\n' 'supabase/tests/database/999_new_unowned.test.sql' | bash "$script")"
grep -qx 'unmapped=true' <<<"$unknown_db"
printf 'PASS unowned pgTAP test fails closed\n'

unknown_unit="$(printf '%s\n' 'supabase/tests/unit/new_unowned.test.ts' | bash "$script")"
grep -qx 'unmapped=true' <<<"$unknown_unit"
printf 'PASS unowned Supabase unit test fails closed\n'
