import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateTaskScope } from './validate-opencode-task-scope.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, '.github/module-ownership.json'), 'utf8'));

test('M01-M10 chỉ nhận file thuộc ownership rule cùng module', () => {
  for (let i = 1; i <= 10; i += 1) {
    const scope = `M${String(i).padStart(2, '0')}`;
    const rules = manifest.rules.filter((rule) => rule.scope === scope);
    const allowed = rules.flatMap((rule) => rule.paths).find((pattern) => !pattern.includes('*'));
    assert.ok(allowed, `missing concrete ownership path for ${scope}`);
    assert.equal(validateTaskScope(scope, [allowed], manifest).ok, true, scope);
    const other = manifest.rules.find((rule) => /^M\\d{2}$/.test(rule.scope) && rule.scope !== scope);
    const otherPath = other?.paths.find((pattern) => !pattern.includes('*'));
    if (otherPath) assert.equal(validateTaskScope(scope, [otherPath], manifest).ok, false, scope);
  }
});

test('SA05 chỉ nhận file thuộc ownership SA05', () => {
  const rule = manifest.rules.find((entry) => entry.scope === 'SA05');
  const allowed = rule.paths.find((pattern) => !pattern.includes('*'));
  assert.equal(validateTaskScope('SA05', [allowed], manifest).ok, true);
  assert.equal(validateTaskScope('SA05', ['web/src/screens/Staff.tsx'], manifest).ok, false);
});

test('SYSTEM chỉ nhận file thuộc các rule shared-* được quản trị viên chọn rõ ràng', () => {
  assert.equal(validateTaskScope('SYSTEM', ['.github/scripts/opencode-dispatch-contract.test.mjs'], manifest).ok, true);
  assert.equal(validateTaskScope('SYSTEM', ['supabase/migrations/0001_example.sql'], manifest).ok, true);
  assert.equal(validateTaskScope('SYSTEM', ['web/src/screens/Staff.tsx'], manifest).ok, false);
  assert.equal(validateTaskScope('SYSTEM', ['docs/README.md'], manifest).ok, false);
});

test('từ chối scope lạ, patch rỗng và file không có ownership', () => {
  assert.equal(validateTaskScope('ISSUE_REQUEST', ['web/src/screens/Staff.tsx'], manifest).ok, false);
  assert.equal(validateTaskScope('M01', [], manifest).reason, 'empty_patch');
  assert.equal(validateTaskScope('M01', ['unowned/secret.txt'], manifest).reason, 'ownership_violation');
});
