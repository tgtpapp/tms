// Chống tái diễn sự cố "hàm Edge Function có mã nguồn nhưng KHÔNG BAO GIỜ được deploy":
// banner AI hằng ngày từng mất ảnh trên production vì daily-ai-banner được thêm vào
// danh sách deno check nhưng quên dòng `supabase functions deploy` trong CI.
// Test này quét supabase/functions/ và đối chiếu với .github/workflows/ci.yml.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const functionsDir = path.join(repoRoot, 'supabase/functions');
const ciPath = path.join(repoRoot, '.github/workflows/ci.yml');

// Hàm legacy còn deploy nhưng chưa từng vào danh sách deno check — ghi nhận rõ ràng,
// không âm thầm bỏ sót như daily-ai-banner trước đây.
function functionSlugs(): string[] {
  return fs.readdirSync(functionsDir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && e.name !== '_shared')
    .map((e) => e.name)
    .filter((slug) => fs.existsSync(path.join(functionsDir, slug, 'index.ts')))
    .sort();
}

test('mọi Edge Function trong repo đều có dòng deploy trong CI', () => {
  const ci = fs.readFileSync(ciPath, 'utf8');
  const missing = functionSlugs().filter((slug) => !ci.includes(`supabase functions deploy ${slug} `));
  assert.deepEqual(missing, [],
    'thiếu dòng `supabase functions deploy <slug>` trong .github/workflows/ci.yml — hàm sẽ không bao giờ lên production');
});

test('Shared DB/Edge route to shared regression; app-only PR builds remain isolated', () => {
  const ci = fs.readFileSync(ciPath, 'utf8');
  assert.ok(ci.includes("if: github.event_name == 'pull_request' && needs.changes.outputs.tenant == 'true' && needs.changes.outputs.shared_core != 'true' && needs.changes.outputs.shared_database != 'true' && needs.changes.outputs.shared_integration != 'true' && needs.changes.outputs.shared_ci != 'true' && needs.changes.outputs.e2e != 'true'"),
    'tenant-build riêng chỉ chạy cho PR tenant độc lập; Shared Core/Database/Integration/CI dùng regression chung');
  assert.ok(ci.includes("if: github.event_name == 'pull_request' && needs.changes.outputs.admin == 'true' && needs.changes.outputs.shared_core != 'true' && needs.changes.outputs.shared_database != 'true' && needs.changes.outputs.shared_integration != 'true' && needs.changes.outputs.shared_ci != 'true' && needs.changes.outputs.e2e != 'true'"),
    'admin-build riêng chỉ chạy cho PR Super Admin độc lập');
  assert.ok(ci.includes("if: needs.changes.outputs.tenant == 'true' || needs.changes.outputs.shared_core == 'true' || needs.changes.outputs.shared_database == 'true' || needs.changes.outputs.shared_integration == 'true' || needs.changes.outputs.shared_ci == 'true'"),
    'Shared Database/Integration phải chọn build/typecheck tenant qua cờ tenant');
  assert.ok(ci.includes("if: needs.changes.outputs.admin == 'true' || needs.changes.outputs.shared_core == 'true' || needs.changes.outputs.shared_database == 'true' || needs.changes.outputs.shared_integration == 'true' || needs.changes.outputs.shared_ci == 'true'"),
    'Shared Database/Integration phải chọn build Super Admin qua cờ admin');
  assert.ok(ci.includes("'shared-database|shared-integration'"),
    'cả hai app phải được chọn khi thay đổi Shared Database/Integration');
});

test('Shared DB/Edge route to shared regression; app-only PR builds remain isolated', () => {
  const ci = fs.readFileSync(ciPath, 'utf8');
  assert.ok(ci.includes("if: github.event_name == 'pull_request' && needs.changes.outputs.tenant == 'true' && needs.changes.outputs.shared_core != 'true' && needs.changes.outputs.shared_database != 'true' && needs.changes.outputs.shared_integration != 'true' && needs.changes.outputs.shared_ci != 'true' && needs.changes.outputs.e2e != 'true'"),
    'tenant-build riêng chỉ chạy cho PR tenant độc lập; Shared Core/Database/Integration/CI dùng regression chung');
  assert.ok(ci.includes("if: github.event_name == 'pull_request' && needs.changes.outputs.admin == 'true' && needs.changes.outputs.shared_core != 'true' && needs.changes.outputs.shared_database != 'true' && needs.changes.outputs.shared_integration != 'true' && needs.changes.outputs.shared_ci != 'true' && needs.changes.outputs.e2e != 'true'"),
    'admin-build riêng chỉ chạy cho PR Super Admin độc lập');
  assert.ok(ci.includes("if: needs.changes.outputs.tenant == 'true' || needs.changes.outputs.shared_core == 'true' || needs.changes.outputs.shared_database == 'true' || needs.changes.outputs.shared_integration == 'true' || needs.changes.outputs.shared_ci == 'true'"),
    'Shared Database/Integration phải chọn build/typecheck tenant qua cờ tenant');
  assert.ok(ci.includes("if: needs.changes.outputs.admin == 'true' || needs.changes.outputs.shared_core == 'true' || needs.changes.outputs.shared_database == 'true' || needs.changes.outputs.shared_integration == 'true' || needs.changes.outputs.shared_ci == 'true'"),
    'Shared Database/Integration phải chọn build Super Admin qua cờ admin');
  assert.ok(ci.includes("'shared-database|shared-integration'"),
    'cả hai app phải được chọn khi thay đổi Shared Database/Integration');
});

test('Shared gate aggregate references each independent gate without self-reference', () => {
  const ci = fs.readFileSync(ciPath, 'utf8');
  assert.ok(ci.includes("SHARED_CI_RESULT: ${{ needs.shared-ci-gate.result }}"),
    'Shared gates aggregate must read the independent Shared CI gate result');
  assert.ok(!ci.includes("SHARED_CI_RESULT: ${{ needs.shared-gates-gate.result }}"),
    'Shared gates aggregate must not reference itself');
});

test('CI chỉ deno check Edge Function bị ảnh hưởng và quét toàn bộ khi Shared Edge đổi', () => {
  const ci = fs.readFileSync(ciPath, 'utf8');
  assert.ok(ci.includes("if [ \"$files\" = ALL ] || [ \"${{ github.event_name }}\" = \"push\" ] || echo \"$files\" | grep -q '^supabase/functions/_shared/'"),
    'Shared Edge phải mở rộng kiểm tra toàn bộ function consumer; main vẫn giữ full pipeline');
  assert.ok(ci.includes('find supabase/functions -mindepth 1 -maxdepth 1 -type d'),
    'full fallback phải liệt kê mọi Edge Function');
  assert.ok(ci.includes("awk -F/ '$1 == \"supabase\" && $2 == \"functions\" {print $3}'"),
    'PR phải lấy đúng slug function từ danh sách tệp thay đổi');
  assert.ok(ci.includes('deno check "supabase/functions/$dir/index.ts"'),
    'phải deno check từng function đã chọn');
  assert.equal((ci.match(/deno check "supabase\/functions\/\$dir\/index\.ts"/g) ?? []).length, 1,
    'chỉ duy trì một điểm chạy deno check có scope');
  for (const slug of functionSlugs()) {
    assert.ok(ci.includes(`supabase functions deploy ${slug} `),
      `thiếu deploy mapping cho Edge Function ${slug}`);
  }
});

// Sự cố EM-006/EM-011: Production đã ghi 12 phiên bản migration "áp ngoài CI" (dấu thời gian tự sinh)
// mà repo không có tệp. `supabase db push` chỉ so PHIÊN BẢN nên báo
// "Remote migration versions not found in local migrations directory." và dừng trước mọi migration
// mới ⇒ Edge Function không được deploy. Giữ tệp rỗng tương ứng là điều kiện để pipeline deploy
// chạy lại được; xoá chúng sẽ làm job deploy đỏ lại ngay.
const OUT_OF_BAND_VERSIONS = [
  '20261219074134',
  '20261219074208',
  '20261219080303',
  '20261219080410',
  '20261219100000',
  '20261219110000',
  '20261219120000',
  '20261222041820',
  '20261222041846',
  '20261223021453',
  '20261223022338',
  '20261223091613',
];

test('giữ tệp cho các phiên bản migration đã áp ngoài CI (khớp lịch sử Production)', () => {
  const files = fs.readdirSync(path.join(repoRoot, 'supabase/migrations'));
  const missing = OUT_OF_BAND_VERSIONS.filter((v) => !files.some((f) => f.startsWith(`${v}_`)));
  assert.deepEqual(missing, [],
    'thiếu tệp rỗng cho phiên bản đã áp ngoài CI → supabase db push báo lệch lịch sử, deploy đỏ (EM-006)');
});
