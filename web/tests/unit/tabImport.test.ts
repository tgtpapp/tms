import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchesVexereCrewSnapshot, uniqueVexereDriverMatch } from '../../src/lib/vexereCrewParity.ts';

test('Vexere không phân công lái: phải xóa toàn bộ tổ lái cũ', () => {
  assert.equal(matchesVexereCrewSnapshot([], null), true);
  assert.equal(matchesVexereCrewSnapshot([{ staff_id: 'driver-old', role: 'lai_xe_1' }], null), false);
  assert.equal(matchesVexereCrewSnapshot([{ staff_id: 'driver-old', role: 'lai_xe_2' }], null), false);
  assert.equal(matchesVexereCrewSnapshot([{ staff_id: 'assistant-old', role: 'phu_xe' }], null), false);
});

test('Vexere chỉ có lái chính: phải khớp đúng một lái chính và không giữ người thừa', () => {
  assert.equal(matchesVexereCrewSnapshot([{ staff_id: 'driver-source', role: 'lai_xe_1' }], 'driver-source'), true);
  assert.equal(matchesVexereCrewSnapshot([{ staff_id: 'driver-source', role: '' }], 'driver-source'), false);
  assert.equal(matchesVexereCrewSnapshot([], 'driver-source'), false);
  assert.equal(matchesVexereCrewSnapshot([{ staff_id: 'driver-old', role: 'lai_xe_1' }], 'driver-source'), false);
  assert.equal(matchesVexereCrewSnapshot([
    { staff_id: 'driver-source', role: 'lai_xe_1' },
    { staff_id: 'driver-old', role: 'lai_xe_2' },
  ], 'driver-source'), false);
  assert.equal(matchesVexereCrewSnapshot([
    { staff_id: 'driver-source', role: 'lai_xe_1' },
    { staff_id: 'assistant-old', role: 'phu_xe' },
  ], 'driver-source'), false);
});

test('Vexere driver identity is not rejected by the TMS position field', () => {
  const sourceDriver = { id: 'staff-1', full_name: 'NGUYỄN VĂN A', position: 'phu_xe' };
  assert.equal(uniqueVexereDriverMatch([sourceDriver], 'Nguyễn Văn A'), sourceDriver);
  assert.equal(uniqueVexereDriverMatch([
    sourceDriver,
    { id: 'staff-2', full_name: 'Nguyễn Văn A', position: 'lai_xe' },
  ], 'Nguyễn Văn A'), null, 'Tên trùng nhiều hồ sơ vẫn phải BLOCKED, không tự chọn');
  assert.equal(uniqueVexereDriverMatch([sourceDriver], ''), null);
});
