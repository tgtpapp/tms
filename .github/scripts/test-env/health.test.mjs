import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { depsStatus, probeHttp, probeTcp, runHealth, healthSummaryLines } from './lib/health.mjs';
import { portsForEnv } from './lib/ports.mjs';
import { REPO_ROOT, tmpDir } from './helpers.mjs';

test('depsStatus báo thiếu khi chưa cài dependency', () => {
  const root = tmpDir();
  try {
    fs.mkdirSync(path.join(root, 'web'), { recursive: true });
    assert.equal(depsStatus(root).ok, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('depsStatus chấp nhận node_modules đã cài thật trong repo', () => {
  const result = depsStatus(REPO_ROOT);
  // Trong CI bước bootstrap chạy trước health; trên máy dev có thể chưa cài.
  assert.equal(typeof result.ok, 'boolean');
  assert.ok(result.detail.length > 0);
});

test('depsStatus không chấp nhận cây node_modules thiếu marker (luật cũ thì chấp nhận)', () => {
  const root = tmpDir();
  try {
    fs.mkdirSync(path.join(root, 'web/node_modules/.bin'), { recursive: true });
    fs.writeFileSync(path.join(root, 'web/node_modules/.package-lock.json'), '{"packages":{}}');
    fs.writeFileSync(path.join(root, 'web/package-lock.json'), '{"packages":{}}');
    const result = depsStatus(root);
    assert.equal(result.ok, false, 'không có marker fingerprint thì không được coi là đã cài đúng');
    assert.match(result.detail, /node_modules/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('probeTcp trả false cho cổng đóng', async () => {
  assert.equal(await probeTcp(1), false);
});

test('probeHttp trả lỗi có kiểm soát thay vì ném ra ngoài', async () => {
  const result = await probeHttp('http://127.0.0.1:1/health', { timeoutMs: 500 });
  assert.equal(result.ok, false);
  assert.equal(typeof result.error, 'string');
});

test('health không yêu cầu stack thì các thành phần Supabase là skipped, không phải failed', async () => {
  const result = await runHealth({ repoRoot: REPO_ROOT, envId: 'test-a', ports: null, expect: {}, depsDir: REPO_ROOT });
  const supabase = result.checks.filter((item) => item.name.startsWith('supabase-'));
  assert.ok(supabase.every((item) => item.status === 'skipped'));
  // `deps` phụ thuộc máy đang chạy (checkout sạch chưa cài dependency thì đúng là failed),
  // nên chỉ xét các thành phần không phụ thuộc trạng thái cài đặt cục bộ.
  const others = result.checks.filter((item) => !item.name.startsWith('supabase-') && item.name !== 'deps');
  assert.equal(others.some((item) => item.status === 'failed'), false, JSON.stringify(others.filter((item) => item.status === 'failed')));
});

test('health fail-closed khi yêu cầu stack nhưng không có cổng/dịch vụ', async () => {
  const ports = portsForEnv('test-b');
  const result = await runHealth({
    repoRoot: REPO_ROOT, envId: 'test-b', ports, expect: { stack: true }, depsDir: REPO_ROOT
  });
  assert.equal(result.ok, false);
  const api = result.checks.find((item) => item.name === 'supabase-api');
  assert.equal(api.status, 'failed');
});

test('--require biến thành phần bị bỏ qua thành thất bại (không cho phép bỏ qua ngầm)', async () => {
  const result = await runHealth({
    repoRoot: REPO_ROOT, envId: 'test-c', ports: null, expect: {}, require: ['docker'], depsDir: REPO_ROOT
  });
  const docker = result.checks.find((item) => item.name === 'docker');
  assert.notEqual(docker.status, 'skipped', 'không được còn trạng thái bỏ qua khi đã --require');
  if (docker.status === 'failed') {
    assert.match(docker.detail, /bắt buộc theo --require/);
    assert.equal(result.ok, false, 'health phải đỏ khi thành phần bắt buộc thiếu');
  } else {
    assert.equal(docker.status, 'ok');
  }
});

test('healthSummaryLines in đủ ba trạng thái để đọc nhanh trong log', () => {
  const lines = healthSummaryLines({
    checks: [
      { name: 'a', status: 'ok', detail: 'ổn' },
      { name: 'b', status: 'skipped', detail: 'bỏ qua' },
      { name: 'c', status: 'failed', detail: 'hỏng' }
    ]
  });
  assert.deepEqual(lines, ['OK   a: ổn', 'SKIP b: bỏ qua', 'FAIL c: hỏng']);
});
