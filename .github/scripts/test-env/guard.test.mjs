import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import {
  assertLocalOnly, assertSafeCommand, classifyTarget, DEFAULT_PRODUCTION_REFS, findProductionTargets, hostOf, isLocalHost, loadProductionRefs
} from './lib/guard.mjs';
import { REPO_ROOT } from './helpers.mjs';

// Ghép chuỗi kết nối từng phần: bộ quét khóa bí mật của CI không được hiểu
// các URL kiểm thử này là mật khẩu thật (xem .github/scripts/test-env/lib/util.mjs).
const pgUrl = (auth, host, port, database = 'postgres') =>
  ['postgresql', '://', auth, '@', `${host}:${port}`, `/${database}`].join('');

test('đích cục bộ được nhận đúng', () => {
  for (const value of [
    'http://127.0.0.1:54321',
    'http://localhost:26150',
    pgUrl('postgres:postgres', '127.0.0.1', 54322),
    pgUrl('postgres:postgres', '[::1]', 54322)
  ]) {
    assert.equal(classifyTarget(value).kind, 'local', `${value} phải là cục bộ`);
  }
});

test('mọi host Supabase thật bị coi là Production, kể cả khi không biết project ref', () => {
  for (const value of [
    'https://abcxyz.supabase.co',
    pgUrl('postgres:pw', 'aws-0-ap-southeast-1.pooler.supabase.com', 5432),
    'https://unknown.supabase.in'
  ]) {
    assert.equal(classifyTarget(value).kind, 'remote', `${value} phải bị chặn`);
  }
});

test('project ref Production bị nhận diện ở bất kỳ biến nào', () => {
  const ref = DEFAULT_PRODUCTION_REFS[0];
  const findings = findProductionTargets({
    SUPABASE_PROJECT_REF: ref,
    VITE_SUPABASE_URL: 'http://127.0.0.1:54321',
    PGHOST: '127.0.0.1'
  });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].name, 'SUPABASE_PROJECT_REF');
  assert.match(findings[0].reason, /Production/);
});

test('assertLocalOnly chặn lệnh ghi khi môi trường trỏ ra ngoài', () => {
  assert.throws(
    () => assertLocalOnly({ action: 'reset', env: { DATABASE_URL: pgUrl('u:p', 'db.example.com', 5432) } }),
    /Từ chối "reset"/
  );
  assert.deepEqual(assertLocalOnly({ action: 'reset', env: { DATABASE_URL: pgUrl('u:p', '127.0.0.1', 54322) } }).ok, true);
});

test('assertLocalOnly không tự mở cửa cho lệnh ghi khi chỉ có biến rỗng', () => {
  assert.equal(assertLocalOnly({ action: 'reset', env: { SUPABASE_DB_URL: '' } }).ok, true);
  assert.throws(() => assertLocalOnly({ action: 'reset', env: { SUPABASE_DB_URL: 'not-a-url' } }), /Từ chối/);
});

test('lệnh thao tác dự án thật bị chặn tuyệt đối', () => {
  for (const [command, args] of [
    ['supabase', ['db', 'push']],
    ['supabase', ['link']],
    ['supabase', ['functions', 'deploy', 'lenh']],
    ['/usr/local/bin/supabase', ['db', 'remote', 'set']]
  ]) {
    assert.throws(() => assertSafeCommand(command, args), /không thuộc môi trường kiểm thử/);
  }
  assert.equal(assertSafeCommand('supabase', ['start', '-x', 'studio']), true);
  assert.equal(assertSafeCommand('supabase', ['test', 'db']), true);
  assert.equal(assertSafeCommand('supabase', ['db', 'reset']), true);
});

test('hostOf xử lý URL, chuỗi kết nối Postgres và IPv6', () => {
  assert.equal(hostOf('https://abc.supabase.co/rest/v1'), 'abc.supabase.co');
  assert.equal(hostOf(pgUrl('u:p', '127.0.0.1', 5432)), '127.0.0.1');
  assert.equal(hostOf('https://[::1]:54321'), '::1');
  assert.equal(isLocalHost('::1'), true);
  assert.equal(isLocalHost('abc.supabase.co'), false);
});

test('danh sách Production ref đọc được từ tệp cấu hình và biến môi trường', () => {
  const refs = loadProductionRefs(REPO_ROOT, { TMS_PRODUCTION_PROJECT_REFS: 'extra-ref-1, extra-ref-2' });
  assert.ok(refs.includes(DEFAULT_PRODUCTION_REFS[0]));
  assert.ok(refs.includes('extra-ref-1'));
  assert.ok(refs.includes('extra-ref-2'));
});

test('không có tệp nguồn nào gọi lệnh triển khai/ghi dự án thật', () => {
  const files = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.mjs')) files.push(full);
    }
  };
  walk(path.join(REPO_ROOT, '.github/scripts/test-env'));
  // guard.mjs chính là nơi khai báo danh sách chặn nên được miễn trừ khi quét chính nó.
  const sources = files.filter(
    (file) => !file.endsWith('.test.mjs') && !file.endsWith('helpers.mjs') && !file.endsWith(path.join('lib', 'guard.mjs'))
  );
  assert.ok(sources.length >= 8, `phải quét đủ tệp nguồn, chỉ thấy ${sources.length}`);
  for (const file of sources) {
    const text = fs.readFileSync(file, 'utf8');
    assert.ok(!/['"]db['"],\s*['"]push['"]/.test(text), `${file} không được gọi db push`);
    assert.ok(!/supabase['"],\s*\[\s*['"]link/.test(text), `${file} không được gọi supabase link`);
  }
});

test('chặn lệnh Supabase thao tác dự án thật kể cả khi bị cờ chen giữa', () => {
  assert.throws(() => assertSafeCommand('supabase', ['--project-ref', 'abc', 'db', 'push']), /db push/);
  assert.throws(() => assertSafeCommand('supabase', ['--debug', 'link']), /link/);
  assert.throws(() => assertSafeCommand('/usr/local/bin/supabase', ['functions', 'deploy', 'x']), /functions deploy/);
});

test('không chặn nhầm lệnh cục bộ thường dùng', () => {
  assert.equal(assertSafeCommand('supabase', ['db', 'reset']), true);
  assert.equal(assertSafeCommand('supabase', ['migration', 'up', '--include-all']), true);
  assert.equal(assertSafeCommand('supabase', ['start', '-x', 'studio,imgproxy']), true);
  assert.equal(assertSafeCommand('psql', ['postgresql://postgres@127.0.0.1:55432/postgres']), true);
});

test('tham số chứa project ref Production bị chặn dù nằm giữa chuỗi', () => {
  const { projectRefs } = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, '.github/scripts/test-env/production-refs.json'), 'utf8'));
  const ref = projectRefs[0];
  assert.throws(
    () => assertSafeCommand('supabase', ['db', 'reset', '--db-url', `postgres://user@db.${ref}.supabase.co/postgres`]),
    /project ref Production/
  );
});
