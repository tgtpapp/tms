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
const LEGACY_NOT_DENO_CHECKED = new Set(['banner-ai']);

// Bridge local chỉ được kiểm tra kiểu trong CI; chưa đưa vào danh sách deploy Production
// cho đến khi hoàn tất security review và có phê duyệt triển khai riêng.
const DEPLOYMENT_PENDING_APPROVAL = new Set(['platform-local-agent']);

function functionSlugs(): string[] {
  return fs.readdirSync(functionsDir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && e.name !== '_shared')
    .map((e) => e.name)
    .filter((slug) => fs.existsSync(path.join(functionsDir, slug, 'index.ts')))
    .sort();
}

test('mọi Edge Function trong repo đều có dòng deploy trong CI', () => {
  const ci = fs.readFileSync(ciPath, 'utf8');
  const missing = functionSlugs().filter((slug) => !DEPLOYMENT_PENDING_APPROVAL.has(slug) && !ci.includes(`supabase functions deploy ${slug} `));
  assert.deepEqual(missing, [],
    'thiếu dòng `supabase functions deploy <slug>` trong .github/workflows/ci.yml — hàm sẽ không bao giờ lên production');
});

test('mọi Edge Function trong repo đều được deno check trong CI (trừ danh sách legacy ghi nhận)', () => {
  const ci = fs.readFileSync(ciPath, 'utf8');
  const missing = functionSlugs()
    .filter((slug) => !LEGACY_NOT_DENO_CHECKED.has(slug))
    .filter((slug) => !ci.includes(`supabase/functions/${slug}/index.ts`));
  assert.deepEqual(missing, [],
    'thiếu supabase/functions/<slug>/index.ts trong bước deno check của CI');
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

test('worker SA05 không báo thành công giả và phải xác nhận kết quả từ backend', () => {
  const worker = fs.readFileSync(path.join(repoRoot, 'scripts/local-opencode-agent.mjs'), 'utf8');
  assert.ok(worker.includes('git(["status", "--short", "--untracked-files=all"]'),
    'phải xét cả tệp mới do agent tạo');
  assert.ok(worker.includes('opencode\\\\.json|TMS-APPROVED-TASK\\\\.md'),
    'phải loại trừ tệp cấu hình/nhiệm vụ do worker tự tạo khỏi bằng chứng diff');
  assert.ok(worker.includes('if (!changed.trim())'),
    'không được đánh dấu thành công nếu không có thay đổi mã nguồn');
  assert.ok(worker.includes('acknowledgement.saved !== true'),
    'chỉ chấp nhận kết quả khi backend xác nhận đã lưu');
  assert.ok(worker.includes('const deadline = Date.now() + MAX_TASK_MS'),
    'giới hạn 15 phút phải áp dụng cho toàn bộ vòng xoay model');
  assert.ok(worker.includes('shell: false'),
    'không khởi chạy OpenCode qua shell');
  assert.ok(worker.includes('currentBranch !== "main"') && worker.includes('head !== originMain'),
    'chỉ được tạo workspace từ main sạch và đồng bộ với origin/main');
});

test('giữ tệp cho các phiên bản migration đã áp ngoài CI (khớp lịch sử Production)', () => {
  const files = fs.readdirSync(path.join(repoRoot, 'supabase/migrations'));
  const missing = OUT_OF_BAND_VERSIONS.filter((v) => !files.some((f) => f.startsWith(`${v}_`)));
  assert.deepEqual(missing, [],
    'thiếu tệp rỗng cho phiên bản đã áp ngoài CI → supabase db push báo lệch lịch sử, deploy đỏ (EM-006)');
});
