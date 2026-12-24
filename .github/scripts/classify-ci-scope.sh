#!/usr/bin/env bash
set -euo pipefail

admin=false
tms=false
sb=false
edge=false
db=false
deploy_sb=false
infra=false
doc_types=false
unmapped=false
unmapped_paths=()
declare -A modules=()

mark_module() { modules["$1"]=1; }

while IFS= read -r path || [[ -n "$path" ]]; do
  [[ -z "$path" ]] && continue
  matched=true
  case "$path" in
    # Documentation and repository metadata do not trigger application tests.
    *.md|docs/*|.gitignore|LICENSE|NOTICE)
      ;;
    web/admin.html|web/.env.admin|web/tsconfig.admin.json|web/src/admin.tsx|web/src/admin.css|web/playwright.admin.config.ts|web/e2e/admin-login.spec.ts|web/src/screens/AdminLogin.tsx|web/src/screens/SuperAdmin*.tsx|web/src/lib/superAdmin.ts)
      admin=true
      ;;
    web/src/lib/docTypes.ts)
      doc_types=true; admin=true; tms=true
      ;;
    web/package.json|web/package-lock.json|web/vite.config.ts|web/tsconfig.json|web/tsconfig.admin.json|web/tsconfig.tms.json|web/.env|web/.env.example|web/.env.local|web/.env.production|web/.env.admin|web/src/config.ts|web/src/main.tsx|web/src/App.tsx|web/src/styles*|web/src/components/*|web/src/hooks/*|web/src/types/*|web/src/utils/*|web/src/lib/*)
      admin=true; tms=true
      ;;
    web/e2e/dang-nhap-phan-quyen.spec.ts|web/playwright.config.ts|web/playwright.admin.config.ts)
      infra=true
      ;;
    web/src/screens/Staff.tsx|web/src/screens/Driver.tsx|web/src/screens/Timesheet.tsx|web/src/screens/Labor.tsx|web/tests/unit/*staff*|web/tests/unit/*labor*|web/tests/unit/*timesheet*)
      tms=true; mark_module M01
      ;;
    web/src/screens/VehicleKm.tsx|web/src/screens/VehicleList.tsx|web/src/screens/Vehicles.tsx|web/tests/unit/*vehicle*)
      tms=true; mark_module M02
      ;;
    web/src/screens/Trips.tsx|web/src/screens/Routes.tsx|web/src/screens/LiveMap.tsx|web/src/screens/Transfers.tsx|web/tests/unit/tripAssignment.test.ts)
      tms=true; mark_module M03
      ;;
    web/src/screens/Sell.tsx|web/src/screens/Parcels.tsx|web/src/screens/Fares.tsx|web/src/screens/Charters.tsx|web/tests/unit/*ticket*|web/tests/unit/*parcel*|web/tests/unit/*receipt*)
      tms=true; mark_module M04
      ;;
    web/src/screens/Fuel.tsx|web/src/screens/Repairs.tsx|web/src/screens/Safety.tsx|web/tests/unit/*fuel*|web/tests/unit/*repair*|web/tests/unit/*safety*)
      tms=true; mark_module M05
      ;;
    web/src/screens/Docs.tsx|web/src/screens/Archive.tsx|web/src/screens/Scan.tsx|web/src/screens/LegacyImport.tsx|web/src/screens/LegacyMore.tsx|web/src/screens/LenhUpload.tsx|web/tests/unit/*doc*|web/tests/unit/*archive*|web/tests/unit/*scan*)
      tms=true; mark_module M06
      ;;
    web/src/screens/Account.tsx|web/src/screens/Audit.tsx|web/src/screens/Bootstrap.tsx|web/src/screens/Branches.tsx|web/src/screens/CompanyInfo.tsx|web/src/screens/Roles.tsx|web/src/screens/Settings.tsx|web/src/screens/Users.tsx|web/src/screens/Support.tsx|web/src/screens/Platform.tsx|web/tests/unit/adminMenu.test.ts)
      tms=true; mark_module M07
      ;;
    web/src/screens/GioiThieu.tsx|web/tests/unit/banner*.test.ts|web/tests/unit/canvasPhotoLibrary.test.ts|web/tests/unit/dailyAiBanner*.test.ts)
      tms=true; mark_module M08
      ;;
    web/src/screens/AICollaborationPanel.tsx|web/src/screens/AICommandCenter.*|web/src/screens/AIIntelligence.*|web/src/screens/AIKnowledgeBase.tsx|web/src/screens/AIOperations.*|web/tests/unit/ai*.test.ts)
      tms=true; mark_module M09
      ;;
    supabase/functions/platform-*|supabase/functions/admin-users/*)
      admin=true; sb=true; edge=true; deploy_sb=true
      ;;
    supabase/functions/_shared/*)
      admin=true; tms=true; sb=true; edge=true; deploy_sb=true
      ;;
    supabase/functions/ai-chat/*|supabase/functions/ai-studio/*|supabase/functions/ai-task-worker/*|supabase/functions/gemini-live-token/*|supabase/functions/creative-image/*|supabase/functions/company-photo-ai/*|supabase/functions/daily-ai-banner/*)
      tms=true; sb=true; edge=true; deploy_sb=true; mark_module M09
      ;;
    supabase/functions/fanpage/*|supabase/functions/banner-ai/*)
      tms=true; sb=true; edge=true; deploy_sb=true; mark_module M08
      ;;
    supabase/functions/doc-reader/*|supabase/functions/doc-writer/*|supabase/functions/drive/*|supabase/functions/tep/*)
      tms=true; sb=true; edge=true; deploy_sb=true; mark_module M06
      ;;
    supabase/functions/zalo/*|supabase/functions/youtube/*|supabase/functions/app-install/*)
      tms=true; sb=true; edge=true; deploy_sb=true; mark_module M10
      ;;
    supabase/functions/*)
      sb=true; edge=true; deploy_sb=true; matched=false
      ;;
    supabase/tests/e2e/admin_users.e2e.ts)
      admin=true; sb=true; db=true
      ;;
    supabase/tests/database/42_super_admin.test.sql|supabase/tests/database/96_super_admin_tenant_platform.test.sql|supabase/tests/database/105_platform_ai_model_registry.test.sql|supabase/tests/database/108_super_admin_on_off_subscription_key_isolation.test.sql|supabase/tests/database/109_platform_login_lockout.test.sql)
      admin=true; sb=true; db=true
      ;;
    supabase/tests/unit/vehicle_doc_plan.test.ts)
      sb=true; mark_module M02
      ;;
    supabase/tests/unit/doc_reader.test.ts|supabase/tests/unit/scan_rules.test.ts)
      sb=true; mark_module M06
      ;;
    supabase/tests/unit/ai*.test.ts)
      sb=true; mark_module M09
      ;;
    supabase/tests/database/*ai*.test.sql)
      sb=true; db=true; mark_module M09
      ;;
    extension/vexere-tab-reader/*|web/e2e/vexere-date-dom.spec.ts|web/tests/unit/vexereSync.test.ts)
      tms=true; mark_module M10
      ;;
    supabase/tests/concurrency/vexere_atomic_day_concurrency.sh|supabase/tests/database/*vexere*.test.sql)
      sb=true; db=true; mark_module M10
      ;;
    supabase/migrations/*|supabase/config.toml|supabase/seed.sql)
      sb=true; db=true
      case "$path" in
        supabase/migrations/*|supabase/functions/*|supabase/config.toml) deploy_sb=true ;;
      esac
      case "$path" in
        supabase/tests/e2e/admin_users.e2e.ts) admin=true ;;
      esac
      ;;
    supabase/tests/database/*|supabase/tests/concurrency/*|supabase/tests/e2e/*)
      sb=true; db=true; matched=false
      ;;
    supabase/tests/unit/*)
      sb=true; matched=false
      ;;
    .github/*|scripts/*|web/scripts/*|web/tests/unit/edgeFunctionDeploy.test.ts)
      infra=true
      ;;
    web/src/screens/*|web/e2e/*)
      matched=false
      ;;
    web/src/*)
      admin=true; tms=true
      ;;
    *)
      matched=false
      ;;
  esac
  if [[ "$matched" == false ]]; then
    unmapped=true
    unmapped_paths+=("$path")
  fi
done

module_list=""
for module in M01 M02 M03 M04 M05 M06 M07 M08 M09 M10; do
  if [[ -n "${modules[$module]:-}" ]]; then
    module_list="${module_list:+$module_list,}$module"
  fi
done
printf 'admin=%s\ntms=%s\nsb=%s\nedge=%s\ndb=%s\ndeploy_sb=%s\ninfra=%s\ndoc_types=%s\nmodules=%s\nunmapped=%s\n' "$admin" "$tms" "$sb" "$edge" "$db" "$deploy_sb" "$infra" "$doc_types" "$module_list" "$unmapped"
for path in "${unmapped_paths[@]}"; do printf 'unmapped_path=%s\n' "$path"; done
