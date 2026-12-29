import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Cùng bộ quét với bước "Không để lộ khóa bí mật" trong ci.yml, nhưng chạy được ở máy
// và trong bộ kiểm thử công cụ. Vì sao cần: tài liệu nghiệm thu từng viết một chuỗi
// kết nối Postgres kèm mật khẩu làm chính bước quét của CI đỏ — nếu chạy được cục bộ
// thì đã phát hiện trước khi đẩy lên.
const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../..');

// Chỉ tìm dạng khóa THẬT (không phải chữ mô tả): khóa bí mật Supabase, chuỗi kết nối
// Postgres có mật khẩu, JWT. Loại trừ chính ci.yml (nó chứa biểu thức quét này).
const SECRET_PATTERNS = [
  /sb_secret_[A-Za-z0-9_-]{10,}/,
  /postgres(ql)?:\/\/[^:/\s]+:[^@\s]+@/,
  /eyJhbGciOi[A-Za-z0-9_-]{20,}/
];

test('không tệp nào trong kho chứa dạng khóa bí mật mà ci.yml cấm', () => {
  const files = execFileSync('git', ['ls-files'], { cwd: repoRoot, encoding: 'utf8' })
    .split('\n')
    .filter((file) => file && file !== '.github/workflows/ci.yml');
  const hits = [];
  for (const file of files) {
    let text;
    try {
      text = execFileSync('git', ['show', `HEAD:${file}`], { cwd: repoRoot, encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 });
    } catch {
      continue; // tệp không đọc được dạng text (nhị phân) hoặc chưa có trong HEAD
    }
    for (const pattern of SECRET_PATTERNS) {
      if (pattern.test(text)) hits.push(`${file} ~ ${pattern}`);
    }
  }
  assert.deepEqual(hits, [], `phát hiện dạng khóa bí mật:\n${hits.join('\n')}`);
});
