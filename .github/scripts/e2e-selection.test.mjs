import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { globToRegExp } from './classify-module-scope.mjs';

// Vì sao có kiểm thử này: 5/6 spec Playwright của TMS tenant thuộc phạm vi dùng chung
// (shared-core/shared-auth) nên chỉ được chọn khi cả 21 module cùng đổi — tức là gần
// như không bao giờ chạy trong một PR bình thường, kể cả khi sửa chính mã mà spec đó
// kiểm thử. Bộ kiểm thử này giữ cho việc chọn spec luôn phủ hết mọi tệp spec có trong
// kho và luôn phản ứng với tệp nguồn tương ứng.
const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../..');
const listE2E = path.join(here, 'list-module-e2e.mjs');
const ciYml = fs.readFileSync(path.join(repoRoot, '.github/workflows/ci.yml'), 'utf8');
const syntaxYml = fs.readFileSync(path.join(repoRoot, '.github/workflows/ci-workflow-syntax.yml'), 'utf8');
const manifest = JSON.parse(fs.readFileSync(path.join(repoRoot, '.github/module-ownership.json'), 'utf8'));

const tracked = execFileSync('git', ['ls-files'], { cwd: repoRoot, encoding: 'utf8' })
  .split('\n')
  .filter(Boolean);

/** Spec E2E của TMS tenant (Super Admin có job riêng; Vexere có workflow riêng). */
const tenantSpecs = tracked.filter(
  (file) => /^web\/e2e\/.*\.spec\.ts$/.test(file) && !/^web\/e2e\/admin\//.test(file) && !/^web\/e2e\/vexere-/.test(file)
);

function specsFor(modules, changedFiles) {
  const output = execFileSync(process.execPath, [listE2E, JSON.stringify(modules), JSON.stringify(changedFiles)], {
    cwd: repoRoot,
    encoding: 'utf8'
  });
  return output.split('\n').map((line) => line.trim()).filter(Boolean);
}

test('mọi spec E2E đều thuộc ít nhất một quy tắc ownership (không có spec mồ côi)', () => {
  const patterns = manifest.rules.flatMap((rule) => (rule.paths ?? []).map(globToRegExp));
  const orphans = tracked.filter((file) => /^web\/e2e\/.*\.spec\.(?:ts|js|mjs)$/.test(file))
    .filter((file) => !patterns.some((pattern) => pattern.test(file)));
  assert.deepEqual(orphans, [], `spec chưa được gán chủ: ${orphans.join(', ')}`);
});

test('sửa chính một spec thì spec đó phải được chọn', () => {
  for (const spec of tenantSpecs) {
    const chosen = specsFor([], [spec]);
    const relative = spec.replace(/^web\//, '');
    assert.ok(chosen.includes(relative), `${spec} không tự chọn chính nó (nhận: ${chosen.join(', ') || '(rỗng)'})`);
  }
});

test('sửa mã nguồn dùng chung thì spec tương ứng chạy theo', () => {
  const styles = specsFor([], ['web/src/styles.css']);
  assert.ok(styles.includes('e2e/giao-dien-premium.spec.ts'), `thiếu spec giao diện: ${styles.join(', ')}`);
  assert.ok(styles.includes('e2e/silent-update.spec.ts'), `thiếu spec silent update: ${styles.join(', ')}`);

  const login = specsFor([], ['web/src/screens/Login.tsx']);
  assert.ok(login.includes('e2e/dang-nhap-phan-quyen.spec.ts'), `thiếu spec đăng nhập: ${login.join(', ')}`);
});

test('chọn theo module vẫn hoạt động và không kéo spec không liên quan', () => {
  const m07 = specsFor(['M07'], []);
  assert.ok(m07.includes('e2e/z-camera-phong-ve.spec.ts'));
  const m06 = specsFor(['M06'], []);
  assert.ok(!m06.includes('e2e/dang-nhap-phan-quyen.spec.ts'), 'M06 không được kéo spec đăng nhập');
});

test('không đổi gì thì không chọn spec nào (tránh chạy E2E vô ích)', () => {
  assert.deepEqual(specsFor([], []), []);
});

test('CI truyền danh sách tệp đã đổi khi chọn spec', () => {
  assert.match(ciYml, /list-module-e2e\.mjs "\$modules" "\$changed_json"/,
    'ci.yml phải truyền tệp đã đổi, nếu không spec dùng chung lại bị bỏ qua');
  assert.match(ciYml, /e2e_specs="?\$\(node \.github\/scripts\/list-module-e2e\.mjs/,
    'ci.yml phải tính e2e_specs một lần');
  assert.match(ciYml, /E2E_SPECS: \$\{\{ needs\.changes\.outputs\.e2e_specs \}\}/,
    'job E2E phải dùng danh sách spec do job `changes` tính');
});

test('workflow kiểm tra cú pháp chạy mọi contract test, không liệt kê tay', () => {
  assert.match(syntaxYml, /node --test "\.github\/scripts\/\*\.test\.mjs"/,
    'phải dùng mẫu glob để tệp test mới tự được chạy');
  assert.doesNotMatch(syntaxYml, /node --test \.github\/scripts\/[a-z0-9-]+\.test\.mjs/,
    'không được quay lại danh sách tệp test viết tay');
});
