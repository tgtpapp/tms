import assert from 'node:assert/strict';
import test from 'node:test';
import { REPO_ROOT } from '../helpers.mjs';
import { assertProjectPolicy, loadProjectPolicy, POLICY_SOURCES, POLICY_VERSION } from './lib/policy.mjs';

test('môi trường nạp đủ nguồn quy tắc chuẩn của TMS', () => {
  const policy = assertProjectPolicy(REPO_ROOT);
  assert.equal(policy.ok, true, policy.errors.join('\n'));
  assert.equal(policy.version, POLICY_VERSION);
  assert.deepEqual(Object.keys(policy.sources).sort(), [...POLICY_SOURCES].sort());
  assert.equal(policy.modules.tms.length, 10);
  assert.equal(policy.modules.superAdmin.length, 11);
  assert.ok(policy.fingerprint.length === 64);
  assert.ok(policy.domains.length >= 8);
});

test('thiếu nguồn quy tắc phải fail-closed', (t) => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'tms-policy-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const policy = loadProjectPolicy(temp);
  assert.equal(policy.ok, false);
  assert.equal(policy.errors.length, POLICY_SOURCES.length);
});
