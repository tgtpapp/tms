#!/usr/bin/env bash
set -euo pipefail

# Unknown web source paths belong to TMS unless explicitly shared or Super Admin-only.
admin=false
tms=false
sb=false
deploy_sb=false
infra=false
doc_types=false

while IFS= read -r path; do
  [[ -z "$path" ]] && continue
  case "$path" in
    web/admin.html|web/.env.admin|web/tsconfig.admin.json|web/src/admin.tsx|web/src/admin.css|web/playwright.admin.config.ts|web/e2e/admin-login.spec.ts|web/src/screens/AdminLogin.tsx|web/src/screens/SuperAdmin*.tsx)
      admin=true
      ;;
    web/src/lib/docTypes.ts)
      doc_types=true
      admin=true
      tms=true
      ;;
    web/package.json|web/package-lock.json|web/vite.config.ts|web/tsconfig.json|web/.env|web/.env.example|web/.env.local|web/src/config.ts|web/src/components/*|web/src/lib/*|web/src/hooks/*|web/src/types/*|web/src/utils/*|web/src/styles*|web/public/*)
      admin=true
      tms=true
      ;;
    web/e2e/dang-nhap-phan-quyen.spec.ts|web/playwright.config.ts)
      admin=true
      tms=true
      ;;
    web/.env.production|web/index.html|web/tsconfig.tms.json|web/e2e/*|web/playwright.config.ts|web/src/*)
      tms=true
      ;;
    supabase/*)
      sb=true
      if [[ "$path" == "supabase/functions/_shared/doc_types.ts" ]]; then doc_types=true; fi
      case "$path" in
        supabase/migrations/*|supabase/functions/*|supabase/config.toml)
          deploy_sb=true
          ;;
      esac
      case "$path" in
        supabase/functions/platform-*|supabase/functions/admin-users/*)
          admin=true
          ;;
        supabase/functions/_shared/*)
          admin=true
          tms=true
          ;;
        supabase/functions/*)
          tms=true
          ;;
      esac
      ;;
    .github/workflows/ci.yml)
      admin=true
      tms=true
      infra=true
      ;;
    .github/scripts/*|.github/tests/*)
      admin=true
      tms=true
      infra=true
      ;;
  esac
done

printf 'admin=%s\ntms=%s\nsb=%s\ndeploy_sb=%s\ninfra=%s\ndoc_types=%s\n' "$admin" "$tms" "$sb" "$deploy_sb" "$infra" "$doc_types"
