import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  daysInMonth,
  formatIsoDate,
  formatViDate,
  monthsBetween,
  parseIsoDate,
  parseMonthYear,
  parseViDate,
  todayInVietnam,
} from '../../src/dates.js';
import { AgentError } from '../../src/errors.js';

test('ngày ISO hợp lệ được chuyển đúng, kể cả 19/12/2026', () => {
  assert.deepEqual(parseIsoDate('2026-12-19'), { year: 2026, month: 12, day: 19 });
  assert.equal(formatViDate({ year: 2026, month: 12, day: 19 }), '19/12/2026');
});

test('ngày không tồn tại bị từ chối (30/02, tháng 13, định dạng sai)', () => {
  for (const bad of ['2026-02-30', '2026-13-01', '2026-00-10', '19/12/2026', '2026-1-5', '']) {
    assert.throws(() => parseIsoDate(bad), (e: unknown) => e instanceof AgentError && e.code === 'BAD_DATE', bad);
  }
});

test('năm nhuận: tháng 2 có 29 ngày năm 2028, 28 ngày năm 2026', () => {
  assert.equal(daysInMonth(2028, 2), 29);
  assert.equal(daysInMonth(2026, 2), 28);
  assert.equal(daysInMonth(2026, 12), 31);
});

test('đọc ngày hiển thị dd/mm/yyyy và chấp nhận d/m/yyyy', () => {
  assert.deepEqual(parseViDate('Ngày 19/12/2026'), { day: 19, month: 12, year: 2026 });
  assert.deepEqual(parseViDate('5/1/2027'), { day: 5, month: 1, year: 2027 });
  assert.equal(parseViDate('31/02/2026'), null);
  assert.equal(parseViDate('không có ngày'), null);
});

test('đọc tiêu đề tháng/năm của lịch', () => {
  assert.deepEqual(parseMonthYear('Tháng 12 2026'), { year: 2026, month: 12 });
  assert.deepEqual(parseMonthYear('Tháng 3, 2027'), { year: 2027, month: 3 });
  assert.deepEqual(parseMonthYear('03/2027'), { year: 2027, month: 3 });
  assert.equal(parseMonthYear('Chọn ngày'), null);
});

test('số bước chuyển tháng có dấu đúng (tiến dương, lùi âm) qua mốc năm', () => {
  assert.equal(monthsBetween({ year: 2026, month: 12 }, { year: 2027, month: 2 }), 2);
  assert.equal(monthsBetween({ year: 2026, month: 12 }, { year: 2026, month: 9 }), -3);
  assert.equal(monthsBetween({ year: 2026, month: 12 }, { year: 2026, month: 12 }), 0);
});

test('ngày hôm nay tính theo múi giờ Việt Nam (UTC+7)', () => {
  // 2026-12-18 17:30 UTC = 2026-12-19 00:30 giờ Việt Nam
  assert.deepEqual(todayInVietnam(new Date('2026-12-18T17:30:00Z')), { year: 2026, month: 12, day: 19 });
  assert.equal(formatIsoDate(todayInVietnam(new Date('2026-12-18T10:00:00Z'))), '2026-12-18');
});
