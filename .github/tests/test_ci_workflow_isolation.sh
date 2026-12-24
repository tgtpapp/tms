#!/usr/bin/env bash
set -euo pipefail

workflow=".github/workflows/ci.yml"
test -f "$workflow"

require() {
  local description="$1"
  local pattern="$2"
  if ! grep -Fq "$pattern" "$workflow"; then
    echo "FAIL $description"
    exit 1
  fi
  echo "PASS $description"
}

require "Super Admin có job độc lập" "  admin-check:"
require "Admin job có build riêng" "run: npm run build:admin"
require "Admin job có typecheck và unit riêng" "run: npm run typecheck:admin && npm run test:unit:admin"
require "Admin job có E2E riêng" "npx playwright test --config=playwright.admin.config.ts"
require "Admin deploy phụ thuộc nghiệm thu Admin" "needs: [admin-check, changes, deploy]"
require "Admin deploy kiểm tra kết quả Admin" "needs.admin-check.result == 'success'"
require "Admin Preview phụ thuộc Admin job riêng" "needs: [admin-check, changes]"
require "Guard workflow được chạy trong CI" "run: bash .github/tests/test_ci_workflow_isolation.sh"

admin_job="$(sed -n '/^  admin-check:/,/^  test:/p' "$workflow")"
test_job="$(sed -n '/^  test:/,/^  deploy:/p' "$workflow")"
admin_deploy="$(sed -n '/^  admin-deploy:/,/^  web:/p' "$workflow")"
admin_preview="$(sed -n '/^  admin-preview:/,/^  admin-deploy:/p' "$workflow")"

if ! grep -Fq "    needs: [changes]" <<<"$admin_job"; then
  echo "FAIL Admin job không được giới hạn theo bộ phân loại scope"
  exit 1
fi
for marker in "npm run build:admin" "npm run typecheck:admin" "playwright.admin.config.ts"; do
  if ! grep -Fq "$marker" <<<"$admin_job"; then
    echo "FAIL Admin job thiếu bước: $marker"
    exit 1
  fi
done
if ! grep -Fq "Typecheck TMS và kiểm thử unit đúng module" <<<"$test_job"; then
  echo "FAIL Job TMS thiếu typecheck/unit theo module"
  exit 1
fi
for marker in "E2E riêng cổng Super Admin" "Typecheck mã nguồn dùng chung và Super Admin" "Cài Chromium cho E2E Super Admin độc lập"; do
  if grep -Fq "$marker" <<<"$test_job"; then
    echo "FAIL Bước Admin độc lập còn nằm trong job tổng: $marker"
    exit 1
  fi
done
if grep -Eq 'needs: \[test, changes, deploy\]|needs\.test\.result' <<<"$admin_deploy"; then
  echo "FAIL Admin deploy còn bị khóa bởi kết quả job tổng/TMS"
  exit 1
fi
if grep -Fq "needs.test.result" <<<"$admin_preview"; then
  echo "FAIL Admin Preview còn bị khóa bởi kết quả job TMS tổng"
  exit 1
fi
if ! grep -Fq "needs.admin-check.result == 'success'" <<<"$admin_preview"; then
  echo "FAIL Admin Preview không chờ nghiệm thu Admin riêng"
  exit 1
fi
echo "PASS Admin validation/preview/deploy không phụ thuộc job TMS tổng"
