import { test } from 'node:test';
import assert from 'node:assert/strict';
import { duplicateKeys, isExplicitVexereUnassignedDriver, uniqueMatch } from '../../src/lib/scheduleImport.ts';

test('uniqueMatch returns the only exact match', () => {
  const rows = [{ id: 'a', key: '06:00' }, { id: 'b', key: '07:00' }];
  assert.deepEqual(uniqueMatch(rows, (x) => x.key === '06:00'), { value: rows[0], count: 1 });
});

test('uniqueMatch refuses zero or ambiguous matches', () => {
  const rows = [{ id: 'a', key: 'same' }, { id: 'b', key: 'same' }];
  assert.deepEqual(uniqueMatch(rows, (x) => x.key === 'missing'), { value: null, count: 0 });
  assert.deepEqual(uniqueMatch(rows, (x) => x.key === 'same'), { value: null, count: 2 });
});

test('duplicateKeys finds repeated normalized schedule keys', () => {
  const rows = ['2026-12-25|r1|di|06:00', '2026-12-25|r1|di|06:00', '2026-12-25|r1|ve|06:00'];
  assert.deepEqual([...duplicateKeys(rows, (x) => x)], ['2026-12-25|r1|di|06:00']);
});

test('blank Excel driver is never interpreted as a cancellation command', () => {
  assert.equal(isExplicitVexereUnassignedDriver('bảng dán từ Excel', { lai: '', xacNhanChuaLai: true }), false);
  assert.equal(isExplicitVexereUnassignedDriver('file lich.xlsx', { lai: '', xacNhanChuaLai: false }), false);
});

test('only an explicit Vexere unassigned-driver marker authorizes cancellation', () => {
  assert.equal(isExplicitVexereUnassignedDriver('lịch Vexere', { lai: '', xacNhanChuaLai: true }), true);
  assert.equal(isExplicitVexereUnassignedDriver('lịch Vexere', { lai: '', xacNhanChuaLai: false }), false);
  assert.equal(isExplicitVexereUnassignedDriver('lịch Vexere', { lai: 'Nguyễn Văn A', xacNhanChuaLai: true }), false);
});
