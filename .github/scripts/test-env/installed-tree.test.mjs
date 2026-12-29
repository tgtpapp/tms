import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  NODE_MODULES_MARKER,
  discardInstalledTree,
  readMarker,
  verifyInstalledTree,
  writeMarker
} from './lib/installed-tree.mjs';

function makeRepo({ marker = 'khoa-123', packageLock = true, markerFile = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tms-installed-'));
  const modules = path.join(root, 'web/node_modules');
  fs.mkdirSync(modules, { recursive: true });
  fs.mkdirSync(path.join(root, 'web'), { recursive: true });
  if (markerFile) fs.writeFileSync(path.join(modules, NODE_MODULES_MARKER), `${marker}\n`);
  if (packageLock) fs.writeFileSync(path.join(modules, '.package-lock.json'), '{}');
  return root;
}

const npmOk = () => true;
const npmFail = () => {
  throw new Error('missing: vite');
};

test('cây dependency lành: marker khớp khóa + npm ls sạch → dùng lại được', () => {
  const root = makeRepo();
  const result = verifyInstalledTree({ repoRoot: root, expectedKey: 'khoa-123', npmCheck: npmOk });
  assert.deepEqual(result, { ok: true, reason: 'ok' });
});

test('chưa cài gì → không dùng lại được (lý do rõ ràng)', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tms-empty-'));
  const result = verifyInstalledTree({ repoRoot: root, expectedKey: 'khoa-123', npmCheck: npmOk });
  assert.equal(result.ok, false);
  assert.match(result.reason, /chưa cài/);
});

test('marker bị sửa (cache poisoning) → từ chối dùng lại', () => {
  const root = makeRepo({ marker: 'khoa-gia-mao' });
  const result = verifyInstalledTree({ repoRoot: root, expectedKey: 'khoa-123', npmCheck: npmOk });
  assert.equal(result.ok, false);
  assert.match(result.reason, /marker lệch khóa/);
});

test('thiếu marker (cache khôi phục không trọn) → từ chối dùng lại', () => {
  const root = makeRepo({ markerFile: false });
  const result = verifyInstalledTree({ repoRoot: root, expectedKey: 'khoa-123', npmCheck: npmOk });
  assert.equal(result.ok, false);
  assert.match(result.reason, /thiếu marker/);
});

test('thiếu .package-lock.json → từ chối dùng lại', () => {
  const root = makeRepo({ packageLock: false });
  const result = verifyInstalledTree({ repoRoot: root, expectedKey: 'khoa-123', npmCheck: npmOk });
  assert.equal(result.ok, false);
  assert.match(result.reason, /package-lock\.json/);
});

test('marker khớp nhưng cây gói hỏng → từ chối dùng lại (không tin cache mù)', () => {
  const root = makeRepo();
  const result = verifyInstalledTree({ repoRoot: root, expectedKey: 'khoa-123', npmCheck: npmFail });
  assert.equal(result.ok, false);
  assert.match(result.reason, /npm ls --depth=0 lỗi/);
});

test('ghi và đọc marker đúng khóa; discard xoá hẳn cây', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tms-marker-'));
  assert.equal(readMarker(root), null);
  assert.equal(writeMarker(root, 'khoa-abc'), true);
  assert.equal(readMarker(root), 'khoa-abc');
  discardInstalledTree(root);
  assert.equal(fs.existsSync(path.join(root, 'web/node_modules')), false);
});

test('báo rõ khi không có npm thay vì đổ lỗi cho gói thiếu', () => {
  const root = makeRepo({ marker: 'k' });
  const result = verifyInstalledTree({
    repoRoot: root,
    expectedKey: 'k',
    npmCheck: () => {
      const error = new Error('spawnSync npm ENOENT');
      error.code = 'ENOENT';
      throw error;
    }
  });
  assert.equal(result.ok, false);
  assert.match(result.reason, /không tìm thấy npm/);
});
