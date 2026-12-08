import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BANNER_TOTAL, bannerSrc, clampPerDay, pickDaily, previousDay } from '../../src/lib/bannerPick.ts';

test('pickDaily: đủ 5 ảnh, không trùng, nằm trong 1..14', () => {
  for (let d = 1; d <= 60; d++) {
    const day = `2026-12-${String(((d - 1) % 28) + 1).padStart(2, '0')}`;
    const p = pickDaily(`2026-01-${String(d).padStart(2, '0')}`);
    assert.equal(p.length, 5);
    assert.equal(new Set(p).size, 5);
    assert.ok(p.every((x) => x >= 1 && x <= BANNER_TOTAL));
    assert.deepEqual(pickDaily(`2026-01-${String(d).padStart(2, '0')}`), p);
    void day;
  }
});

test('pickDaily: ngày liền kề không dùng chung ảnh (còn đủ kho)', () => {
  for (let d = 1; d <= 28; d++) {
    const today = `2026-03-${String(d).padStart(2, '0')}`;
    const yest = previousDay(today);
    const a = new Set(pickDaily(yest));
    for (const x of pickDaily(today)) assert.equal(a.has(x), false, `${today} trùng ${x} với ${yest}`);
  }
});

test('pickDaily: đổi số ảnh 3–10, vẫn không trùng trong ngày', () => {
  for (const n of [3, 7, 10]) {
    const p = pickDaily('2026-06-15', n);
    assert.equal(p.length, n);
    assert.equal(new Set(p).size, n);
  }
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
