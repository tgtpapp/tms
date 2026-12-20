// Hai màn Super Admin dùng HAI Edge Function khác nhau: platform-infrastructure và platform-migration.
// Lỗi thật đã xảy ra: màn "Trung tâm di dời server" gọi invokeInfra ⇒ mọi action (get_steps,
// create_job, update_step, add_tenant…) đi vào platform-infrastructure và luôn trả
// "Hành động không hợp lệ". Test này giữ đúng cặp màn hình ↔ endpoint ↔ action.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const lib = read('../../src/lib/superAdmin.ts');
const migrationScreen = read('../../src/screens/SuperAdminMigration.tsx');
const migrationFn = read('../../../supabase/functions/platform-migration/index.ts');
const infraFn = read('../../../supabase/functions/platform-infrastructure/index.ts');

/** Lấy thân một hàm export trong file lib để kiểm nó gọi đúng endpoint. */
function fnBody(source: string, name: string): string {
  const start = source.indexOf(`export async function ${name}`);
  assert.ok(start >= 0, `Không tìm thấy hàm ${name}`);
  const nextExport = source.indexOf('\nexport ', start + 10);
  const nextComment = source.indexOf('\n/**', start + 10);
  const candidates = [nextExport, nextComment].filter((i) => i > start);
  const end = candidates.length ? Math.min(...candidates) : source.length;
  // Bỏ chú thích để không so khớp nhầm tên endpoint nằm trong ghi chú của hàm kế tiếp.
  return source.slice(start, end).replace(/\/\*[\s\S]*?\*\//g, '');
}

test('invokeInfra chỉ gọi platform-infrastructure, invokeMigration chỉ gọi platform-migration', () => {
  const infra = fnBody(lib, 'invokeInfra');
  const migration = fnBody(lib, 'invokeMigration');
  assert.match(infra, /functions\.invoke\('platform-infrastructure'/);
  assert.doesNotMatch(infra, /platform-migration/);
  assert.match(migration, /functions\.invoke\('platform-migration'/);
  assert.doesNotMatch(migration, /platform-infrastructure/);
});

test('màn Trung tâm di dời dùng invokeMigration, không dùng invokeInfra', () => {
  assert.match(migrationScreen, /import \{ invokeMigration \} from '\.\.\/lib\/superAdmin'/);
  assert.doesNotMatch(migrationScreen, /invokeInfra/);
  assert.doesNotMatch(migrationScreen, /functions\.invoke\('platform-infrastructure'/);
});

test('mọi action màn di dời gọi đều có nhánh xử lý ở platform-migration', () => {
  const actions = [...migrationScreen.matchAll(/invokeMigration<[^>]*>\(\{\s*action: '([a-z_]+)'/g)].map((m) => m[1]);
  assert.ok(actions.length >= 4, `Chỉ thấy ${actions.length} action — hằng số đổi thì cập nhật test`);
  for (const action of new Set(actions)) {
    assert.ok(migrationFn.includes(`case '${action}':`), `platform-migration thiếu nhánh '${action}'`);
  }
});

test('mọi action màn hạ tầng gọi đều có nhánh xử lý ở platform-infrastructure', () => {
  const infraScreen = read('../../src/screens/SuperAdminInfrastructure.tsx');
  const actions = [...infraScreen.matchAll(/invokeInfra<[^>]*>\(\{\s*action: '([a-z_]+)'/g)].map((m) => m[1]);
  assert.ok(actions.length >= 1, `Chỉ thấy ${actions.length} action — hằng số đổi thì cập nhật test`);
  for (const action of new Set(actions)) {
    assert.ok(infraFn.includes(`case '${action}':`), `platform-infrastructure thiếu nhánh '${action}'`);
  }
});
