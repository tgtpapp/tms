import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mapColumns, parseRows } from '../../src/tableParser.js';
import { AgentError } from '../../src/errors.js';

const HEADERS = ['Mã chuyến', 'Tuyến', 'Giờ chạy', 'Biển số', 'Lái xe', 'Trạng thái'];

test('ánh xạ cột theo từ khóa tiếng Việt, không theo vị trí', () => {
  const headers = ['Trạng thái', 'Lái xe', 'Giờ chạy', 'Tuyến', 'Mã chuyến', 'Biển số'];
  const map = mapColumns(headers);
  assert.equal(map.tripCode, 4);
  assert.equal(map.driver, 1);
  assert.equal(map.departure, 2);
});

test('đọc nhiều tuyến, giữ trường trống là null, chuẩn hóa khoảng trắng', () => {
  const rows = [
    ['VX-001', 'Biên Hòa - Đà Lạt', '06:30', '60B-123.45', 'Nguyễn Văn A', 'Đang chạy'],
    ['VX-002', '  Biên Hòa   -  Nha Trang ', '07:00', '', '', 'Chưa gán'],
  ];
  const { trips, skipped } = parseRows(HEADERS, rows);
  assert.equal(skipped, 0);
  assert.equal(trips.length, 2);
  assert.deepEqual(trips[1], {
    tripCode: 'VX-002',
    route: 'Biên Hòa - Nha Trang',
    departure: '07:00',
    vehicle: null,
    driver: null,
    status: 'Chưa gán',
  });
});

test('bỏ qua dòng trống và dòng tổng kết, đếm được số dòng bỏ qua', () => {
  const rows = [
    ['', '', '', '', '', ''],
    ['Tổng: 1 chuyến', '', '', '', '', ''],
    ['VX-010', 'Biên Hòa - Vũng Tàu', '08:15', '', '', ''],
  ];
  const { trips, skipped } = parseRows(HEADERS, rows);
  assert.equal(trips.length, 1);
  assert.equal(skipped, 2);
});

test('thiếu cột bắt buộc thì báo lỗi, không đoán', () => {
  assert.throws(
    () => parseRows(['Tuyến', 'Giờ chạy'], [['x', '06:00']]),
    (e: unknown) => e instanceof AgentError && e.code === 'SNAPSHOT_INCOMPLETE',
  );
});


test('ưu tiên biển số xe, không lấy nhầm cột lái xe hoặc loại xe', () => {
  const headers = ['Mã chuyến', 'Tuyến', 'Giờ chạy', 'Lái xe', 'Loại xe', 'Biển số xe'];
  const map = mapColumns(headers);
  assert.equal(map.driver, 3);
  assert.equal(map.vehicle, 5);

  const { trips } = parseRows(headers, [[
    'VX-099', 'Biên Hòa - Vũng Tàu', '08:30', 'Nguyễn Văn B', 'Samco 29 chỗ', '60B-999.99',
  ]]);
  assert.equal(trips[0]?.driver, 'Nguyễn Văn B');
  assert.equal(trips[0]?.vehicle, '60B-999.99');
});

test('chấp nhận tiêu đề cột xe đứng riêng khi không có tiêu đề biển số', () => {
  const map = mapColumns(['Mã chuyến', 'Tuyến', 'Giờ chạy', 'Xe', 'Lái xe']);
  assert.equal(map.vehicle, 3);
  assert.equal(map.driver, 4);
});
