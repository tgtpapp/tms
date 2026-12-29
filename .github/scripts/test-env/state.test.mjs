import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  decideReuse, emptyState, markComponent, normalizeEnvId, readState, recordRun, resolveEnvId, stateFile, writeState
} from './lib/state.mjs';
import { REPO_ROOT, tmpDir } from './helpers.mjs';

test('decideReuse: chỉ dùng lại khi khóa trùng và trạng thái hợp lệ', () => {
  assert.deepEqual(decideReuse({ record: { key: 'k1' }, key: 'k1', valid: true }), { reuse: true, reason: 'fingerprint-match' });
  assert.equal(decideReuse({ record: null, key: 'k1', valid: true }).reuse, false);
  assert.equal(decideReuse({ record: { key: 'k1' }, key: 'k2', valid: true }).reuse, false);
  assert.equal(decideReuse({ record: { key: 'k1' }, key: 'k1', valid: false }).reuse, false);
  assert.equal(decideReuse({ record: { key: 'k1' }, key: 'k1', valid: true, force: true }).reuse, false, 'force luôn cài lại');
});

test('decideReuse: lý do được ghi lại để truy vết vì sao không tái sử dụng', () => {
  assert.match(decideReuse({ record: { key: 'old' }, key: 'new', valid: true }).reason, /fingerprint-changed/);
  assert.equal(decideReuse({ record: { key: 'k' }, key: 'k', valid: false }).reason, 'state-invalid');
  assert.equal(decideReuse({ force: true, record: { key: 'k' }, key: 'k', valid: true }).reason, 'forced-clean-setup');
});

test('mã môi trường được chuẩn hóa an toàn cho tên thư mục', () => {
  assert.equal(normalizeEnvId('PR 669 / test'), 'pr-669-test');
  assert.equal(normalizeEnvId(''), 'local');
  assert.equal(normalizeEnvId('---'), 'local', 'chuỗi không còn ký tự hợp lệ quay về môi trường local');
  assert.equal(normalizeEnvId('x'.repeat(40)).length, 32, 'mã quá dài bị cắt theo giới hạn tên thư mục');
});

test('mã môi trường tự lấy theo PR/ref trên GitHub Actions', () => {
  assert.equal(resolveEnvId(null, { TMS_TEST_ENV_ID: 'custom-1' }), 'custom-1');
  assert.equal(resolveEnvId('explicit', { TMS_TEST_ENV_ID: 'ignored' }), 'explicit');
  assert.equal(
    resolveEnvId(null, { GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'pull_request', GITHUB_REF_NAME: '669' }),
    'pr-669'
  );
  assert.equal(resolveEnvId(null, { GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'push', GITHUB_RUN_ID: '42' }), 'run-42');
  assert.equal(resolveEnvId(null, {}), 'local');
});

test('trạng thái đọc lại được; tệp hỏng không làm sập mà trả trạng thái rỗng', () => {
  const root = tmpDir();
  try {
    const state = emptyState('pr-1');
    markComponent(state, 'deps', { key: 'abc' });
    writeState(root, 'pr-1', state);
    assert.equal(readState(root, 'pr-1').components.deps.key, 'abc');

    fs.writeFileSync(stateFile(root, 'pr-1'), '{not json');
    const recovered = readState(root, 'pr-1');
    assert.deepEqual(recovered.components, {}, 'trạng thái hỏng phải quay về rỗng để cài lại sạch');

    writeState(root, 'pr-1', { ...emptyState('pr-1'), version: 0 });
    assert.deepEqual(readState(root, 'pr-1').components, {}, 'phiên bản lạ phải bị bỏ');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('recordRun chỉ giữ 10 lần gần nhất cho mỗi pha', () => {
  const state = emptyState('pr-2');
  for (let i = 0; i < 15; i += 1) recordRun(state, { phase: 'test-unit', status: 'ok', durationMs: i });
  assert.equal(state.runs['test-unit'].length, 10);
  assert.equal(state.runs['test-unit'].at(-1).durationMs, 14);
});

test('mỗi môi trường có thư mục riêng dưới gốc TMS_TEST_ENV_ROOT', () => {
  const root = tmpDir();
  try {
    const envRoot = path.join(root, 'custom-root');
    writeState(root, 'pr-9', emptyState('pr-9'), { TMS_TEST_ENV_ROOT: 'custom-root' });
    assert.ok(fs.existsSync(path.join(envRoot, 'envs', 'pr-9', 'state.json')));
    assert.ok(!fs.existsSync(path.join(root, '.tms-test-env')), 'không ghi vào gốc mặc định khi đã cấu hình');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('gốc mặc định nằm ngoài git (đã khai báo .gitignore)', () => {
  const gitignore = fs.readFileSync(path.join(REPO_ROOT, '.gitignore'), 'utf8');
  assert.ok(gitignore.includes('.tms-test-env/'), 'phải ignore vùng trạng thái môi trường');
  assert.ok(os.tmpdir().length > 0);
});
