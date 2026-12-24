// Chống tái diễn sự cố "hàm Edge Function có mã nguồn nhưng KHÔNG BAO GIỜ được deploy":
// banner AI hằng ngày từng mất ảnh trên production vì daily-ai-banner được thêm vào
// danh sách deno check nhưng quên dòng `supabase functions deploy` trong CI.
// CI dùng script riêng để chỉ deno check đúng Edge Function thuộc phạm vi thay đổi.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const functionsDir = path.join(repoRoot, 'supabase/functions');
const ciPath = path.join(repoRoot, '.github/workflows/ci.yml');
const checkScriptPath = path.join(repoRoot, '.github/scripts/check-edge-functions.sh');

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

test('CI gọi bộ kiểm tra Edge Function có chế độ full và module-scoped', () => {
  const ci = fs.readFileSync(ciPath, 'utf8');
  const checker = fs.readFileSync(checkScriptPath, 'utf8');
  assert.match(ci, /check-edge-functions\.sh/, 'CI phải gọi script kiểm tra Edge Function dùng chung');
  assert.match(checker, /find supabase\/functions -mindepth 2 -maxdepth 2 -name index\.ts/, 'chế độ full phải tự phát hiện mọi Edge Function');
  assert.match(checker, /deno check "\$\{files\[@\]\}"/, 'Deno chỉ kiểm tra danh sách file đã chọn');
  assert.match(checker, /admin" == "true" && "\$tms" != "true"/, 'thay đổi shared giữa hai app phải quét toàn bộ Edge Function, không chỉ platform');
  assert.match(ci, /check-edge-functions\.sh "\$MODULES" "\$ADMIN" "\$TMS"/, 'workflow phải truyền đủ scope TMS và Super Admin cho bộ kiểm tra');
  for (const module of ['M06', 'M08', 'M09', 'M10']) {
    assert.match(checker, new RegExp(`${module}\\)`), `thiếu nhánh kiểm tra Edge Function cho ${module}`);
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
