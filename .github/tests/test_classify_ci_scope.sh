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

base=$'admin=false\ntms=false\nsb=false\nedge=false\ndb=false\ndeploy_sb=false\ninfra=false\ndoc_types=false\nmodules=\nunmapped=false'
admin_only=$'admin=true\ntms=false\nsb=false\nedge=false\ndb=false\ndeploy_sb=false\ninfra=false\ndoc_types=false\nmodules=\nunmapped=false'
tms_m04=$'admin=false\ntms=true\nsb=false\nedge=false\ndb=false\ndeploy_sb=false\ninfra=false\ndoc_types=false\nmodules=M04\nunmapped=false'
infra_only=$'admin=false\ntms=false\nsb=false\nedge=false\ndb=false\ndeploy_sb=false\ninfra=true\ndoc_types=false\nmodules=\nunmapped=false'

check 'docs only' 'docs/MODULE-QUALITY-GATES.md' "$base"
check 'Super Admin UI only' $'web/admin.html\nweb/src/screens/SuperAdminSelfHealing.tsx' "$admin_only"
check 'TMS M04 screen' 'web/src/screens/Sell.tsx' "$tms_m04"
check 'TMS M01 screen' 'web/src/screens/Staff.tsx' $'admin=false\ntms=true\nsb=false\nedge=false\ndb=false\ndeploy_sb=false\ninfra=false\ndoc_types=false\nmodules=M01\nunmapped=false'
check 'TMS M03 screen' 'web/src/screens/Trips.tsx' $'admin=false\ntms=true\nsb=false\nedge=false\ndb=false\ndeploy_sb=false\ninfra=false\ndoc_types=false\nmodules=M03\nunmapped=false'
check 'M09 AI unit test' 'web/tests/unit/aiWorkforce.test.ts' $'admin=false\ntms=true\nsb=false\nedge=false\ndb=false\ndeploy_sb=false\ninfra=false\ndoc_types=false\nmodules=M09\nunmapped=false'
check 'M10 VeXeRe extension' 'extension/vexere-tab-reader/reader.js' $'admin=false\ntms=true\nsb=false\nedge=false\ndb=false\ndeploy_sb=false\ninfra=false\ndoc_types=false\nmodules=M10\nunmapped=false'
check 'shared package dependency' 'web/package-lock.json' $'admin=true\ntms=true\nsb=false\nedge=false\ndb=false\ndeploy_sb=false\ninfra=false\ndoc_types=false\nmodules=\nunmapped=false'
check 'shared document types' 'web/src/lib/docTypes.ts' $'admin=true\ntms=true\nsb=false\nedge=false\ndb=false\ndeploy_sb=false\ninfra=false\ndoc_types=true\nmodules=\nunmapped=false'
check 'shared migration' 'supabase/migrations/20261224100000_example.sql' $'admin=false\ntms=false\nsb=true\nedge=false\ndb=true\ndeploy_sb=true\ninfra=false\ndoc_types=false\nmodules=\nunmapped=false'
check 'shared Edge Function helper' 'supabase/functions/_shared/auth.ts' $'admin=true\ntms=true\nsb=true\nedge=true\ndb=false\ndeploy_sb=true\ninfra=false\ndoc_types=false\nmodules=\nunmapped=false'
check 'platform Edge Function' 'supabase/functions/platform-self-heal/index.ts' $'admin=true\ntms=false\nsb=true\nedge=true\ndb=false\ndeploy_sb=true\ninfra=false\ndoc_types=false\nmodules=\nunmapped=false'
check 'Super Admin pgTAP' 'supabase/tests/database/42_super_admin.test.sql' $'admin=true\ntms=false\nsb=true\nedge=false\ndb=true\ndeploy_sb=false\ninfra=false\ndoc_types=false\nmodules=\nunmapped=false'
check 'Super Admin database E2E' 'supabase/tests/e2e/admin_users.e2e.ts' $'admin=true\ntms=false\nsb=true\nedge=false\ndb=true\ndeploy_sb=false\ninfra=false\ndoc_types=false\nmodules=\nunmapped=false'
check 'M02 Supabase unit test' 'supabase/tests/unit/vehicle_doc_plan.test.ts' $'admin=false\ntms=false\nsb=true\nedge=false\ndb=false\ndeploy_sb=false\ninfra=false\ndoc_types=false\nmodules=M02\nunmapped=false'
check 'M06 Supabase unit test' 'supabase/tests/unit/doc_reader.test.ts' $'admin=false\ntms=false\nsb=true\nedge=false\ndb=false\ndeploy_sb=false\ninfra=false\ndoc_types=false\nmodules=M06\nunmapped=false'
check 'M09 Edge Function' 'supabase/functions/ai-chat/index.ts' $'admin=false\ntms=true\nsb=true\nedge=true\ndb=false\ndeploy_sb=true\ninfra=false\ndoc_types=false\nmodules=M09\nunmapped=false'
check 'M06 Edge Function' 'supabase/functions/doc-reader/index.ts' $'admin=false\ntms=true\nsb=true\nedge=true\ndb=false\ndeploy_sb=true\ninfra=false\ndoc_types=false\nmodules=M06\nunmapped=false'
check 'M10 VeXeRe E2E' 'web/e2e/vexere-date-dom.spec.ts' $'admin=false\ntms=true\nsb=false\nedge=false\ndb=false\ndeploy_sb=false\ninfra=false\ndoc_types=false\nmodules=M10\nunmapped=false'
check 'CI workflow is infrastructure' '.github/workflows/ci.yml' "$infra_only"
check 'TMS Playwright runner config is infrastructure' 'web/playwright.config.ts' "$infra_only"
check 'Super Admin Playwright runner config is infrastructure' 'web/playwright.admin.config.ts' "$infra_only"
check 'cross-app E2E scenario is test infrastructure' 'web/e2e/dang-nhap-phan-quyen.spec.ts' "$infra_only"
check 'Edge deploy contract is CI infrastructure' 'web/tests/unit/edgeFunctionDeploy.test.ts' "$infra_only"

assert_unmapped() {
  local label="$1" path="$2" actual
  actual="$(printf '%s\n' "$path" | bash "$script")"
  grep -qx 'unmapped=true' <<<"$actual"
  printf 'PASS %s\n' "$label"
}
assert_unmapped 'unknown screen fails closed' 'web/src/screens/NewUnregisteredScreen.tsx'
assert_unmapped 'unowned E2E fails closed' 'web/e2e/new-flow.spec.ts'
assert_unmapped 'unowned pgTAP fails closed' 'supabase/tests/database/999_new_unowned.test.sql'
assert_unmapped 'unowned Supabase unit test fails closed' 'supabase/tests/unit/new_unowned.test.ts'
assert_unmapped 'unowned Edge Function fails closed' 'supabase/functions/new-unknown/index.ts'
