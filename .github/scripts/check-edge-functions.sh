#!/usr/bin/env bash
set -euo pipefail
modules="${1:-}"
admin="${2:-false}"
tms="${3:-false}"
declare -a files=()

if [[ -z "$modules" ]]; then
  if [[ "$admin" == "true" && "$tms" != "true" ]]; then
    files=(supabase/functions/platform-self-heal/index.ts supabase/functions/admin-users/index.ts supabase/functions/platform-health/index.ts supabase/functions/platform-infrastructure/index.ts supabase/functions/platform-migration/index.ts supabase/functions/platform-auth/index.ts)
  else
    mapfile -t files < <(find supabase/functions -mindepth 2 -maxdepth 2 -name index.ts -type f | sort)
  fi
else
  IFS=',' read -r -a selected <<< "$modules"
  for module in "${selected[@]}"; do
    case "$module" in
      M06) files+=(supabase/functions/doc-reader/index.ts supabase/functions/doc-writer/index.ts supabase/functions/drive/index.ts supabase/functions/tep/index.ts) ;;
      M08) files+=(supabase/functions/fanpage/index.ts supabase/functions/banner-ai/index.ts) ;;
      M09) files+=(supabase/functions/ai-chat/index.ts supabase/functions/ai-studio/index.ts supabase/functions/ai-task-worker/index.ts supabase/functions/gemini-live-token/index.ts supabase/functions/creative-image/index.ts supabase/functions/company-photo-ai/index.ts supabase/functions/daily-ai-banner/index.ts) ;;
      M10) files+=(supabase/functions/zalo/index.ts supabase/functions/youtube/index.ts supabase/functions/app-install/index.ts) ;;
      *) ;;
    esac
  done
fi

if (("${#files[@]}" == 0)); then
  echo "No Edge Function source file changed for this module; deno check is not applicable."
  exit 0
fi
for file in "${files[@]}"; do
  [[ -f "$file" ]] || { echo "::error::Mapped Edge Function file missing: $file"; exit 1; }
done
deno check "${files[@]}"
