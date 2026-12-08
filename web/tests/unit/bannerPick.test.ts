import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BANNER_TOTAL, activeSlots, bannerSrc, clampPerDay, pickDaily, previousDay } from '../../src/lib/bannerPick.ts';

const ALL = Array.from({ length: BANNER_TOTAL }, (_, i) => i + 1);

test('pickDaily: đủ 5 ảnh, không trùng, nằm trong kho gốc', () => {
  for (let d = 1; d <= 60; d++) {
    const day = `2026-01-${String(d).padStart(2, '0')}`;
    const p = pickDaily(day);
    assert.equal(p.length, 5);
    assert.equal(new Set(p).size, 5);
    assert.ok(p.every((x) => ALL.includes(x)));
    assert.deepEqual(pickDaily(day), p);
  }
});

test('pickDaily: ngày liền kề không dùng chung ảnh (còn đủ kho)', () => {
  for (let d = 1; d <= 28; d++) {
    const today = `2026-03-${String(d).padStart(2, '0')}`;
    const a = new Set(pickDaily(previousDay(today)));
    for (const x of pickDaily(today)) assert.equal(a.has(x), false, `${today} trùng ${x}`);
  }
});

test('pickDaily: đổi số ảnh 3–10, vẫn không trùng trong ngày', () => {
  for (const n of [3, 7, 10]) {
    const p = pickDaily('2026-06-15', n);
    assert.equal(p.length, n);
    assert.equal(new Set(p).size, n);
  }
});

test('pickDaily: chỉ chọn trong kho đang bật (có ảnh tải lên, có ảnh gốc bị tắt)', () => {
  const pool = [2, 5, 9, 15, 16, 17];
  for (let d = 1; d <= 30; d++) {
    const p = pickDaily(`2026-07-${String(d).padStart(2, '0')}`, 5, pool);
    assert.equal(p.length, 5);
    assert.equal(new Set(p).size, 5);
    assert.ok(p.every((x) => pool.includes(x)));
  }
});

test('pickDaily: kho nhỏ hơn số ảnh/ngày thì lấy hết kho', () => {
  const p = pickDaily('2026-08-01', 7, [3, 15]);
  assert.deepEqual([...p].sort((a, b) => a - b), [3, 15]);
});

test('activeSlots: ảnh gốc bật mặc định, tắt được, ảnh tải lên thêm vào và xóa mềm được', () => {
  assert.deepEqual(activeSlots([]), ALL);
  const rows = [
    { slot: 4, is_active: false, removed: false },
    { slot: 15, is_active: true, removed: false },
    { slot: 16, is_active: false, removed: false },
  ];
  // Tham số thứ hai chỉ gồm ảnh tải lên đang bật (người gọi lọc trước)
  const got = activeSlots(rows, [15]);
  assert.ok(!got.includes(4));
  assert.ok(got.includes(15));
  assert.ok(!got.includes(16));
  assert.ok(got.includes(14));
});

test('clampPerDay: kẹp 3–10, mặc định 5 khi không hợp lệ', () => {
  assert.equal(clampPerDay(1), 3);
  assert.equal(clampPerDay(99), 10);
  assert.equal(clampPerDay(6.4), 6);
  assert.equal(clampPerDay(Number.NaN), 5);
});

test('previousDay và bannerSrc', () => {
  assert.equal(previousDay('2026-03-01'), '2026-02-28');
  assert.equal(previousDay('2027-01-01'), '2026-12-31');
  assert.equal(bannerSrc(3), '/banner/banner-03.webp');
  assert.equal(bannerSrc(14), '/banner/banner-14.webp');
});
