#!/usr/bin/env bash
set -euo pipefail

script="$(dirname "$0")/../scripts/classify-ci-scope.sh"

check() {
  local label="$1"
  local input="$2"
  local expected="$3"
  local actual
  actual="$(printf '%s\n' "$input" | bash "$script")"
  if [[ "$actual" != "$expected" ]]; then
    printf 'FAIL %s\nExpected:\n%s\nActual:\n%s\n' "$label" "$expected" "$actual" >&2
    exit 1
  fi
  printf 'PASS %s\n' "$label"
}

check 'Super Admin only' $'web/admin.html\nweb/src/admin.tsx\nweb/src/screens/SuperAdminSelfHealing.tsx' $'admin=true\ntms=false\nsb=false\ndeploy_sb=false\ninfra=false\ndoc_types=false'
check 'TMS only' $'web/src/screens/TicketSales.tsx\nweb/src/modules/M04/index.tsx' $'admin=false\ntms=true\nsb=false\ndeploy_sb=false\ninfra=false\ndoc_types=false'
check 'Super Admin E2E only' $'web/e2e/admin-login.spec.ts\nweb/playwright.admin.config.ts' $'admin=true\ntms=false\nsb=false\ndeploy_sb=false\ninfra=false\ndoc_types=false'
check 'TMS E2E only' $'web/e2e/giao-dien-premium.spec.ts' $'admin=false\ntms=true\nsb=false\ndeploy_sb=false\ninfra=false\ndoc_types=false'
check 'cross-app E2E' $'web/e2e/dang-nhap-phan-quyen.spec.ts\nweb/playwright.config.ts' $'admin=true\ntms=true\nsb=false\ndeploy_sb=false\ninfra=false\ndoc_types=false'
check 'shared local environment' $'web/.env.local' $'admin=true\ntms=true\nsb=false\ndeploy_sb=false\ninfra=false\ndoc_types=false'
check 'shared package dependencies' $'web/package-lock.json' $'admin=true\ntms=true\nsb=false\ndeploy_sb=false\ninfra=false\ndoc_types=false'
check 'shared UI component' $'web/src/components/ToastProvider.tsx' $'admin=true\ntms=true\nsb=false\ndeploy_sb=false\ninfra=false\ndoc_types=false'
check 'Super Admin environment' $'web/.env.admin\nweb/tsconfig.admin.json' $'admin=true\ntms=false\nsb=false\ndeploy_sb=false\ninfra=false\ndoc_types=false'
check 'TMS production environment' $'web/.env.production\nweb/tsconfig.tms.json' $'admin=false\ntms=true\nsb=false\ndeploy_sb=false\ninfra=false\ndoc_types=false'
check 'shared database migration' $'supabase/migrations/20261224100000_example.sql' $'admin=false\ntms=false\nsb=true\ndeploy_sb=true\ninfra=false\ndoc_types=false'
check 'Supabase test-only change does not deploy' $'supabase/tests/database/01_schema.test.sql' $'admin=false\ntms=false\nsb=true\ndeploy_sb=false\ninfra=false\ndoc_types=false'
check 'TMS Edge Function' $'supabase/functions/ai-chat/index.ts' $'admin=false\ntms=true\nsb=true\ndeploy_sb=true\ninfra=false\ndoc_types=false'
check 'shared Edge Function helper' $'supabase/functions/_shared/auth.ts' $'admin=true\ntms=true\nsb=true\ndeploy_sb=true\ninfra=false\ndoc_types=false'
check 'platform function plus database' $'supabase/functions/platform-self-heal/index.ts' $'admin=true\ntms=false\nsb=true\ndeploy_sb=true\ninfra=false\ndoc_types=false'
check 'workflow infrastructure change' $'.github/workflows/ci.yml' $'admin=true\ntms=true\nsb=false\ndeploy_sb=false\ninfra=true\ndoc_types=false'
check 'shared doc type file' $'web/src/lib/docTypes.ts' $'admin=true\ntms=true\nsb=false\ndeploy_sb=false\ninfra=false\ndoc_types=true'
check 'infrastructure test script' $'.github/tests/test_something.py' $'admin=true\ntms=true\nsb=false\ndeploy_sb=false\ninfra=true\ndoc_types=false'
