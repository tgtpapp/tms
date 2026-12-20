// Chống lệch mã quyền giữa giao diện AI và migration.
// Typecheck không kiểm được chuỗi, nên một mã quyền gõ sai (vd 'ai.agent.manage' trong khi DB chỉ có
// 'ai.agent.edit') sẽ làm nút bị khóa vĩnh viễn mà không ai thấy lỗi. Test này đọc thẳng mã quyền
// trong `web/src` rồi đối chiếu với toàn bộ migration.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const WEB_SRC = 'src';
const MIGRATIONS = path.resolve('..', 'supabase', 'migrations');

/** Khóa cấu hình (tenant_settings) trông giống mã quyền nhưng không phải quyền. */
const SETTING_KEYS = new Set(['ai.tro_ly_da_phuong_thuc']);

function sqlFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sqlFiles(full);
    return entry.name.endsWith('.sql') ? [full] : [];
  });
}

function tsFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return tsFiles(full);
    return /\.(ts|tsx)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name) ? [full] : [];
  });
}

test('mọi mã quyền ai.* dùng trong giao diện đều tồn tại trong migration', () => {
  const migrations = sqlFiles(MIGRATIONS)
    .map((file) => fs.readFileSync(file, 'utf8'))
    .join('\n');
  const used = new Map<string, string>();
  for (const file of tsFiles(WEB_SRC)) {
    const src = fs.readFileSync(file, 'utf8');
    for (const match of src.matchAll(/'((?:ai)\.[a-z0-9_.]+)'/g)) {
      const code = match[1];
      if (SETTING_KEYS.has(code)) continue;
      if (!used.has(code)) used.set(code, file);
    }
  }
  assert.ok(used.size > 0, 'phải tìm thấy ít nhất một mã quyền ai.* trong giao diện');
  const missing = [...used.entries()].filter(([code]) => !migrations.includes(`'${code}'`));
  assert.deepEqual(
    missing,
    [],
    `mã quyền giao diện dùng nhưng migration không có: ${missing.map(([c, f]) => `${c} (${f})`).join(', ')}`,
  );
});

test('mã quyền AI cốt lõi vẫn được dùng đúng tên trong giao diện', () => {
  const commandCenter = fs.readFileSync(path.join(WEB_SRC, 'lib', 'aiWorkforceLogic.ts'), 'utf8');
  for (const code of ['ai.use', 'ai.agent.edit', 'ai.task.assign', 'ai.task.approve']) {
    assert.ok(commandCenter.includes(`'${code}'`), `aiWorkforceLogic phải dùng ${code}`);
  }
  // Mã cũ/không tồn tại từng lọt vào mã nguồn (xem test hồi quy trong aiWorkforce.test.ts).
  assert.ok(!commandCenter.includes("'ai.agent.manage'"), 'không được dùng mã ai.agent.manage');
});
