import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// Hai bất biến an toàn của môi trường, kiểm bằng chính CLI thật (không mock):
//  1. Có tiến trình sống đang giữ khoá của cùng môi trường → bootstrap phải DỪNG,
//     không được đụng vào `web/node_modules` (kể cả khi nó định "tái sử dụng").
//  2. Tầng cần database nhưng chưa có stack → `test --tier db` phải đỏ ngay,
//     không được chạy test trên database không tồn tại rồi báo xanh.
const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../..');
const cli = path.join(repoRoot, '.github/scripts/test-env/cli.mjs');

function isolatedRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'tms-lock-guard-'));
}

function runCli(args, { root, env = {} } = {}) {
  return spawnSync(process.execPath, [cli, ...args], {
    cwd: repoRoot,
    encoding: 'utf8',
    env: { ...process.env, TMS_TEST_ENV_ROOT: root, TMS_TEST_ENV_ID: 'local', ...env },
    timeout: 120_000
  });
}

test('bootstrap bị chặn khi tiến trình còn sống đang giữ khoá dependency của cùng môi trường', () => {
  const root = isolatedRoot();
  const lockDir = path.join(root, 'locks', 'deps-local.lock');
  fs.mkdirSync(lockDir, { recursive: true });
  fs.writeFileSync(
    path.join(lockDir, 'owner.json'),
    JSON.stringify({ name: 'deps-local', pid: process.pid, host: os.hostname(), timestamp: Date.now(), createdAt: new Date().toISOString() })
  );

  const result = runCli(['bootstrap'], { root });
  const output = `${result.stdout}${result.stderr}`;
  assert.notEqual(result.status, 0, 'bootstrap phải dừng, không được chạy chồng');
  assert.match(output, /đang được giữ/);
  assert.match(output, /deps-local/);
});

test('test --tier db khi chưa có stack → đỏ ngay, không báo xanh', () => {
  const root = isolatedRoot();
  const result = runCli(['test', '--tier', 'db'], { root });
  const output = `${result.stdout}${result.stderr}`;
  assert.notEqual(result.status, 0);
  assert.match(output, /stack chưa chạy|Chưa có stack|cần database/i);
});

test('khoá của tiến trình đã chết không làm kẹt môi trường (được thu hồi)', async () => {
  const { acquireLock, isStale } = await import('./lib/lock.mjs');
  const root = isolatedRoot();
  const staleMeta = { name: 'deps-local', pid: 999_999, host: 'may-da-tat', timestamp: Date.now() - 60 * 60 * 1000, createdAt: '2020-01-01T00:00:00Z' };
  const dir = path.join(root, 'locks', 'deps-local.lock');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'owner.json'), JSON.stringify(staleMeta));
  assert.equal(isStale(staleMeta), true);
  const lock = acquireLock(path.join(root, 'locks'), 'deps-local');
  assert.equal(lock.broke, true, 'phải thu hồi khoá cũ và báo rõ');
  lock.release();
});

test('một chỗ duy nhất xác minh cây dependency (CLI + action dùng chung, không chép logic)', () => {
  const cliSource = fs.readFileSync(cli, 'utf8');
  const action = fs.readFileSync(path.join(repoRoot, '.github/actions/tms-node-setup/action.yml'), 'utf8');
  assert.match(cliSource, /from '\.\/lib\/installed-tree\.mjs'/, 'CLI phải dùng verifier dùng chung');
  assert.doesNotMatch(cliSource, /function depsValid\(/, 'không được quay lại kiểm tra yếu kiểu "thư mục tồn tại là xong"');
  assert.match(action, /cli\.mjs verify-deps --expect-key/, 'action phải gọi cùng lệnh xác minh');
  assert.doesNotMatch(action, /npm ls --depth=0 --silent >\/dev\/null 2>&1/, 'không chép lại logic npm ls riêng trong YAML');
});
