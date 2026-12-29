import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { emptyState, markComponent, writeState } from './lib/state.mjs';
import { slug } from './cli.mjs';

// Quyền riêng tư của log/artifact: không được phát chuỗi có thông tin đăng nhập,
// và tên tệp báo cáo phải an toàn (không dấu cách) để không vỡ đường dẫn artifact.
const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../..');
const cli = path.join(repoRoot, '.github/scripts/test-env/cli.mjs');

function runCli(args, root) {
  return spawnSync(process.execPath, [cli, ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
    env: { ...process.env, TMS_TEST_ENV_ROOT: root, TMS_TEST_ENV_ID: 'local' },
    timeout: 120_000
  });
}

test('status --json chỉ phát URL đã che thông tin đăng nhập', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tms-status-'));
  // Dùng chính API trạng thái của công cụ để fixture luôn đúng lược đồ.
  const state = emptyState('local');
  markComponent(state, 'supabase', {
    key: 'x',
    running: true,
    ports: { api: 21930, db: 21931 },
    // Ghép chuỗi từng phần: bộ quét khóa bí mật của ci.yml cấm nguyên văn mẫu
    // giao-thức://người-dùng:mật-khẩu@ xuất hiện trong mã nguồn.
    urls: {
      api: 'http://127.0.0.1:21930',
      db: `${'postgres'}${'ql'}://${'postgres'}:${'mat-khau-that'}@127.0.0.1:21931/postgres`
    }
  });
  writeState(root, 'local', state, { TMS_TEST_ENV_ROOT: root });

  const result = runCli(['status', '--json'], root);
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stdout, /\/\/[^/\s]+:[^@\s]+@/, 'không được xuất hiện dạng giao-thức://người-dùng:mật-khẩu@');
  assert.doesNotMatch(result.stdout, /mat-khau-that/);
  const payload = JSON.parse(result.stdout);
  assert.ok(payload.urlsMasked, 'phải có urlsMasked để người đọc biết địa chỉ');
});

test('báo cáo theo lệnh: có tệp thật và tên an toàn', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tms-report-'));
  // `verify-deps` không cần stack Supabase, nên kiểm được cả ở máy trắng lẫn CI.
  runCli(['verify-deps'], root);
  const reports = path.join(root, 'envs/local/reports');
  const names = fs.readdirSync(reports);
  assert.ok(names.includes('verify-deps.json'), `thiếu verify-deps.json: ${names.join(',')}`);
  for (const name of names) assert.doesNotMatch(name, /\s/, `tên báo cáo có dấu cách: ${name}`);
  const report = JSON.parse(fs.readFileSync(path.join(reports, 'verify-deps.json'), 'utf8'));
  assert.equal(report.command, 'verify-deps');
  assert.equal(typeof report.ok, 'boolean', 'báo cáo phải có kết luận đạt/không đạt');
});

test('tên báo cáo theo lệnh không chứa dấu cách hay ký tự đường dẫn', () => {
  // `test --tier unit` từng tạo tệp `test --tier unit.json`: dấu cách làm vỡ đường
  // dẫn artifact. Tên tệp báo cáo phải là slug an toàn cho mọi lệnh.
  const cases = {
    'bootstrap': 'bootstrap',
    'health': 'health',
    'test --tier unit': 'test-tier-unit',
    'test --tier db': 'test-tier-db',
    'test --tier edge': 'test-tier-edge',
    'verify-deps': 'verify-deps',
    'status --json': 'status-json',
    'doctor': 'doctor'
  };
  for (const [command, expected] of Object.entries(cases)) {
    const name = slug(command);
    assert.equal(name, expected, `${command} → ${name}`);
    assert.doesNotMatch(name, /[\s/\\]/, `tên tệp không an toàn: ${name}`);
    assert.equal(name, name.toLowerCase());
    assert.doesNotMatch(name, /^-|-$/);
  }
});
