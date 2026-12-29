import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import {
  generateConfig, leftoverDefaultPorts, materializeWorkdir, parseConfigPorts, parseProjectId, projectIdForEnv, SUPABASE_DEFAULT_PORTS
} from './lib/supabase-config.mjs';
import { portsForEnv } from './lib/ports.mjs';
import { REPO_ROOT, tmpDir } from './helpers.mjs';

const REPO_CONFIG = fs.readFileSync(path.join(REPO_ROOT, 'supabase/config.toml'), 'utf8');

test('đọc đúng cổng đang khai báo trong supabase/config.toml của repo', () => {
  const ports = parseConfigPorts(REPO_CONFIG);
  assert.equal(ports.db, 54322);
  assert.equal(parseProjectId(REPO_CONFIG), 'tms');
});

test('chế độ chỉ đổi cổng: đúng một thay đổi [db] port và giữ nguyên project_id', () => {
  const config = generateConfig({
    source: REPO_CONFIG,
    envId: 'ci',
    ports: { ...portsForEnv('ci'), db: 55432 },
    preserveProjectId: true
  });
  assert.equal(parseConfigPorts(config).db, 55432);
  assert.equal(parseProjectId(config), 'tms', 'project_id phải giữ nguyên như bước sed cũ');
  const changedLines = config
    .split('\n')
    .filter((line, index) => line !== REPO_CONFIG.split('\n')[index])
    .filter((line) => line.trim() !== '');
  assert.deepEqual(changedLines, ['port = 55432'], `chỉ được đổi cổng db, thấy: ${changedLines.join(' | ')}`);
});

test('chế độ cách ly: project_id riêng, mọi dịch vụ có cổng trong dải riêng', () => {
  const ports = portsForEnv('pr-669');
  const config = generateConfig({ source: REPO_CONFIG, envId: 'pr-669', ports, isolated: true });
  assert.equal(parseProjectId(config), 'tms_test_pr_669');
  const parsed = parseConfigPorts(config);
  assert.equal(parsed.api, ports.api);
  assert.equal(parsed.db, ports.db);
  assert.equal(parsed.studio, ports.studio);
  assert.deepEqual(leftoverDefaultPorts(config), [], 'không được còn cổng mặc định nào');
  for (const section of ['api', 'db', 'studio', 'local_smtp', 'db.pooler', 'edge_runtime']) {
    assert.ok(config.includes(`[${section}]`), `thiếu section ${section}`);
  }
  // CLI 3.2.0 dừng nếu còn `[inbucket]` ("no longer supported. Use local_smtp instead").
  assert.ok(!config.includes('[inbucket]'), 'không được phát section inbucket đã bị CLI 3.x loại bỏ');
});

test('section cũ trong tệp gốc bị loại khỏi cấu hình cách ly (CLI 3.x từ chối inbucket)', () => {
  const withLegacy = `${REPO_CONFIG}\n[inbucket]\nport = 54324\n`;
  const config = generateConfig({ source: withLegacy, envId: 'pr-legacy', ports: portsForEnv('pr-legacy'), isolated: true });
  assert.ok(!config.includes('[inbucket]'), 'phải bỏ section inbucket');
  assert.ok(config.includes('[local_smtp]'), 'phải dùng local_smtp thay thế');
});

test('hai môi trường cách ly không dùng chung project_id hay cổng', () => {
  const a = portsForEnv('pr-1');
  const b = portsForEnv('pr-2');
  const configA = generateConfig({ source: REPO_CONFIG, envId: 'pr-1', ports: a, isolated: true });
  const configB = generateConfig({ source: REPO_CONFIG, envId: 'pr-2', ports: b, isolated: true });
  assert.notEqual(parseProjectId(configA), parseProjectId(configB));
  assert.notDeepEqual(parseConfigPorts(configA), parseConfigPorts(configB));
});

test('cấu hình cách ly giữ nguyên các thiết lập bảo mật của repo (verify_jwt)', () => {
  const config = generateConfig({ source: REPO_CONFIG, envId: 'pr-3', ports: portsForEnv('pr-3'), isolated: true });
  const original = [...REPO_CONFIG.matchAll(/\[functions\.[^\]]+\]\nverify_jwt = false/g)].length;
  const generated = [...config.matchAll(/\[functions\.[^\]]+\]\nverify_jwt = false/g)].length;
  assert.equal(generated, original, 'không được làm mất cấu hình verify_jwt của từng function');
  assert.ok(config.includes('[auth.sms]\nenable_confirmations = true'));
});

test('cổng mặc định bị phát hiện để không lặng lẽ chạy chung cổng với môi trường khác', () => {
  const leftover = leftoverDefaultPorts(REPO_CONFIG);
  assert.deepEqual(leftover, [{ section: 'db', port: 54322 }]);
  assert.ok(SUPABASE_DEFAULT_PORTS.includes(54322));
});

test('projectIdForEnv tạo tên hợp lệ cho docker project', () => {
  assert.equal(projectIdForEnv('pr-669'), 'tms_test_pr_669');
  assert.equal(projectIdForEnv('PR 12/x'), 'tms_test_pr_12_x');
  assert.match(projectIdForEnv('main'), /^[a-z0-9_]+$/);
});

test('materializeWorkdir tạo workdir cách ly với liên kết tới migrations/functions/tests', () => {
  const workdir = tmpDir();
  try {
    const ports = portsForEnv('pr-4');
    const result = materializeWorkdir({ repoRoot: REPO_ROOT, workdir, envId: 'pr-4', ports });
    assert.ok(fs.existsSync(result.configPath));
    assert.equal(parseProjectId(fs.readFileSync(result.configPath, 'utf8')), 'tms_test_pr_4');
    for (const entry of ['migrations', 'functions', 'tests']) {
      const target = path.join(workdir, 'supabase', entry);
      assert.ok(fs.existsSync(target), `thiếu liên kết ${entry}`);
      assert.equal(fs.lstatSync(target).isSymbolicLink(), true);
    }
    // Chạy lại phải ghi đè an toàn (không lỗi EEXIST).
    materializeWorkdir({ repoRoot: REPO_ROOT, workdir, envId: 'pr-4', ports });
  } finally {
    fs.rmSync(workdir, { recursive: true, force: true });
  }
});

test('materializeWorkdir chế độ copy hoạt động khi hệ thống không hỗ trợ symlink', () => {
  const workdir = tmpDir();
  try {
    materializeWorkdir({ repoRoot: REPO_ROOT, workdir, envId: 'pr-5', ports: portsForEnv('pr-5'), mode: 'copy' });
    const migrations = path.join(workdir, 'supabase', 'migrations');
    assert.equal(fs.lstatSync(migrations).isSymbolicLink(), false);
    assert.ok(fs.readdirSync(migrations).length > 0);
  } finally {
    fs.rmSync(workdir, { recursive: true, force: true });
  }
});
