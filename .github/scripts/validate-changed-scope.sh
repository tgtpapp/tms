#!/usr/bin/env bash
# Validate only the changed technical scope during an AI repair round.
# Full required CI remains responsible for the release/main regression gate.
set -euo pipefail

ROOT="$(git rev-parse --show-toplevel)"
cd "$ROOT"

changed="$(
  {
    git diff --name-only HEAD
    git ls-files --others --exclude-standard
  } | sed '/^$/d' | sort -u
)"
if [[ -z "$changed" ]]; then
  echo "Không có file thay đổi; bỏ qua kiểm tra."
  exit 0
fi

has() { grep -Eq "$1" <<< "$changed"; }
has_web=false
has_extension=false
if has '^(web/|extension/)'; then
  has_web=true
fi
if has '^extension/|^web/scripts/build-extension|^web/scripts/build-extension-zip'; then
  has_extension=true
fi

if [[ "$has_web" == true ]]; then
  stamp_dir="${RUNNER_TEMP:-${TMPDIR:-/tmp}}"
  mkdir -p "$stamp_dir"
  stamp="$stamp_dir/tms-npm-install.sha"
  fingerprint="$(sha256sum web/package.json web/package-lock.json | sha256sum | awk '{print $1}')"
  installed=""
  [[ -f "$stamp" ]] && installed="$(cat "$stamp")"
  if [[ ! -d web/node_modules || "$installed" != "$fingerprint" ]]; then
    echo "Cài dependencies vì node_modules chưa có hoặc manifest/lockfile đã đổi."
    (cd web && npm ci --no-audit --no-fund)
    printf '%s' "$fingerprint" > "$stamp"
  else
    echo "Tái sử dụng node_modules; manifest/lockfile không đổi."
  fi

  if has '^web/package\.json$|^web/package-lock\.json$'; then
    echo "Manifest/lockfile thay đổi: chạy full web check vì dependency dùng chung."
    (cd web && npm run check)
  else
    if has '^web/'; then
      (cd web && npm run typecheck)
    fi

    if has '^web/(src/|index\.html$|admin\.html$|public/|vite\.config\.|tsconfig)'; then
      (cd web && npm run build:app)
    fi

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
elif [[ "$has_extension" == true ]]; then
  stamp_dir="${RUNNER_TEMP:-${TMPDIR:-/tmp}}"
  mkdir -p "$stamp_dir"
  stamp="$stamp_dir/tms-npm-install.sha"
  fingerprint="$(sha256sum web/package.json web/package-lock.json | sha256sum | awk '{print $1}')"
  installed=""
  [[ -f "$stamp" ]] && installed="$(cat "$stamp")"
  if [[ ! -d web/node_modules || "$installed" != "$fingerprint" ]]; then
    (cd web && npm ci --no-audit --no-fund)
    printf '%s' "$fingerprint" > "$stamp"
  fi
  (cd web && npm run build:ext -- --check && npm run test:extension:vexere && npm run build:zip -- --check)
fi

if has '^\.github/(scripts|tests)/.*\.py$'; then
  python -m unittest discover -s .github/tests -p 'test_*.py' -v
fi

if has '^\.github/(scripts|tests)/.*\.sh$'; then
  while IFS= read -r file; do
    [[ -n "$file" ]] && bash -n "$file"
  done < <(grep -E '^\.github/(scripts|tests)/.*\.sh$' <<< "$changed")
fi

if has '^supabase/functions/_shared/'; then
  mapfile -t functions < <(find supabase/functions -mindepth 2 -maxdepth 2 -name index.ts -print | sort)
  if (( ${#functions[@]} > 0 )); then deno check "${functions[@]}"; fi
else
  mapfile -t functions < <(grep -E '^supabase/functions/[^/]+/index\.ts$' <<< "$changed" || true)
  if (( ${#functions[@]} > 0 )); then deno check "${functions[@]}"; fi
fi

echo "Scoped validation completed for changed paths only."
