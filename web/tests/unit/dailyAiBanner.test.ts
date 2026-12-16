import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getNextVietnamNoonDelay, getVietnamDayKey } from '../../src/lib/dailyAiBanner.ts';

test('khóa ngày banner đổi đúng 12:00 trưa giờ Việt Nam', () => {
  assert.equal(getVietnamDayKey(new Date('2026-12-17T04:59:59.000Z')), '2026-12-16'); // 11:59:59
  assert.equal(getVietnamDayKey(new Date('2026-12-17T05:00:00.000Z')), '2026-12-17'); // 12:00:00
  assert.equal(getVietnamDayKey(new Date('2026-12-18T04:59:59.000Z')), '2026-12-17');
  assert.equal(getVietnamDayKey(new Date('2026-12-18T05:00:00.000Z')), '2026-12-18');
});

test('đếm ngược đến 12:00 trưa Việt Nam kế tiếp', () => {
  assert.equal(getNextVietnamNoonDelay(new Date('2026-12-17T04:00:00.000Z')), 60 * 60 * 1000);
  assert.equal(getNextVietnamNoonDelay(new Date('2026-12-17T05:00:00.000Z')), 24 * 60 * 60 * 1000);
  assert.equal(getNextVietnamNoonDelay(new Date('2026-12-17T06:30:00.000Z')), 22.5 * 60 * 60 * 1000);
});
