import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { acquireLock, isStale, lockStatus, withLock, DEFAULT_LOCK_TTL_MS } from './lib/lock.mjs';
import { tmpDir } from './helpers.mjs';

test('khóa độc quyền: tiến trình thứ hai bị từ chối khi khóa còn sống', () => {
  const root = tmpDir();
  try {
    const first = acquireLock(root, 'env-pr-1');
    assert.equal(lockStatus(root, 'env-pr-1').held, true);
    assert.throws(() => acquireLock(root, 'env-pr-1'), /đang được giữ/);
    first.release();
    assert.equal(lockStatus(root, 'env-pr-1').held, false);
    const second = acquireLock(root, 'env-pr-1');
    assert.equal(second.broke, false, 'khóa mới không phải thu hồi');
    second.release();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('môi trường khác nhau dùng khóa khác nhau → chạy song song được', () => {
  const root = tmpDir();
  try {
    const a = acquireLock(root, 'env-pr-1');
    const b = acquireLock(root, 'env-pr-2');
    assert.equal(lockStatus(root, 'env-pr-1').held, true);
    assert.equal(lockStatus(root, 'env-pr-2').held, true);
    a.release();
    b.release();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('khóa của tiến trình đã chết (quá TTL) được thu hồi và có báo hiệu', () => {
  const root = tmpDir();
  try {
    const stale = acquireLock(root, 'env-pr-3', { now: Date.now() - DEFAULT_LOCK_TTL_MS - 60_000 });
    stale.release();
    // Tạo lại khóa cũ bằng tay để mô phỏng tiến trình bị kill.
    const dir = path.join(root, 'env-pr-3.lock');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'owner.json'), JSON.stringify({ pid: 1, host: 'x', timestamp: Date.now() - DEFAULT_LOCK_TTL_MS - 1000 }));
    assert.equal(lockStatus(root, 'env-pr-3').stale, true);
    const recovered = acquireLock(root, 'env-pr-3');
    assert.equal(recovered.broke, true, 'phải báo đã thu hồi khóa cũ');
    recovered.release();
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('isStale xử lý metadata thiếu/sai', () => {
  assert.equal(isStale(null), true);
  assert.equal(isStale({}), true);
  assert.equal(isStale({ timestamp: 'not-a-number' }), true);
  assert.equal(isStale({ timestamp: Date.now() }, { ttlMs: 60_000 }), false);
});

test('withLock luôn nhả khóa kể cả khi công việc ném lỗi', async () => {
  const root = tmpDir();
  try {
    await assert.rejects(
      () => withLock(root, 'env-pr-4', async () => {
        throw new Error('boom');
      }),
      /boom/
    );
    assert.equal(lockStatus(root, 'env-pr-4').held, false, 'khóa phải được nhả sau lỗi');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('tên khóa không hợp lệ bị từ chối (chặn thoát thư mục)', () => {
  const root = tmpDir();
  try {
    assert.throws(() => acquireLock(root, '../escape'), /Tên khóa không hợp lệ/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
