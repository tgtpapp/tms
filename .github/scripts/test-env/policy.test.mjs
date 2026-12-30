import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { REPO_ROOT } from './helpers.mjs';
import { assertProjectPolicy, loadProjectPolicy, POLICY_SOURCES, POLICY_VERSION, REPAIR_LOOP } from './lib/policy.mjs';

test('môi trường nạp đủ nguồn quy tắc chuẩn của TMS', () => {
  const policy = assertProjectPolicy(REPO_ROOT);
  assert.equal(policy.ok, true, policy.errors.join('\n'));
  assert.equal(policy.version, POLICY_VERSION);
  assert.deepEqual(Object.keys(policy.sources).sort(), [...POLICY_SOURCES].sort());
  assert.equal(policy.modules.tms.length, 10);
  assert.equal(policy.modules.superAdmin.length, 11);
  assert.equal(policy.fingerprint.length, 64);
  assert.ok(policy.domains.length >= 8);
  assert.deepEqual(policy.repairLoop, REPAIR_LOOP);
  assert.equal(policy.repairLoop.steps.length, 10);
  assert.ok(policy.repairLoop.steps.some((step) => step.startsWith('CONTINUE_OR_CHECKPOINT:')));
  assert.ok(policy.repairLoop.steps[0].startsWith('READ_POLICY:'));
  assert.ok(policy.repairLoop.rules.some((rule) => rule.includes('read-set bắt buộc')));
  assert.ok(policy.repairLoop.rules.some((rule) => rule.includes('required CI gate')));
  assert.ok(policy.repairLoop.rules.some((rule) => rule.includes('Không tự ý kết thúc task')));
  assert.ok(policy.repairLoop.rules.some((rule) => rule.includes('checkpoint')));
  assert.ok(policy.repairLoop.rules.some((rule) => rule.includes('worker/scheduler bền vững')));
  assert.ok(policy.repairLoop.steps.some((step) => step.startsWith('ROOT_CAUSE:')));
  assert.ok(policy.repairLoop.steps.some((step) => step.startsWith('RETEST_A_TO_Z:')));
  assert.ok(policy.repairLoop.rules.some((rule) => rule.includes('một module')));
  assert.ok(policy.repairLoop.rules.some((rule) => rule.includes('PASS')));
  assert.ok(policy.repairLoop.rules.some((rule) => rule.includes('KHÓA PASS') && rule.includes('không tự ý sửa')));
  assert.ok(policy.repairLoop.rules.some((rule) => rule.includes('mở khóa PASS') && rule.includes('bằng chứng')));
  assert.ok(policy.repairLoop.exit.some((state) => state.startsWith('BLOCKED:')));
});

test('thiếu nguồn quy tắc phải fail-closed', (t) => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'tms-policy-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const policy = loadProjectPolicy(temp);
  assert.equal(policy.ok, false);
  assert.ok(policy.errors.length >= POLICY_SOURCES.length);
});
