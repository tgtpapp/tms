import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyDuplicateRows, cellDate, duplicateKeys, isExplicitVexereUnassignedDriver, isSafeAutoApplyDate, parseVexere, uniqueMatch } from '../../src/lib/scheduleImport.ts';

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


test('Vexere canceled status after the ticket summary is not imported as an active trip', () => {
  const rows = [
    'Đặt vé', 'Vé online', 'QL XB', 'QL Bán vé', 'Báo cáo', 'Kh.Hàng', 'Nhân sự',
    'QL Xe', 'Công nợ', 'Cài đặtMới', 'vexere-campVexere', 'Camp', 'Thúc đẩy vé bán',
    'Thịnh Phát Limo', 'Trương Văn Hùng', 'ĐHX', 'ĐHX MỚI', 'ĐHX TRUNG CHUYỂN',
    'Tuyến đường Nhóm tuyến đường',
    '25/12/2026',
    'Biên Hòa - Vũng Tàu',
    'Chọn loại xe', 'Chọn loại chuyến', 'Ẩn các chuyến đã hủy', 'Ẩn các chuyến trước',
    '14 Chuyến (2 X.Bến, 4 Hủy, 0 T.Cường)',
    '37 Vé (36 Đ/c, 1 T.toán), -23 Trống',
    'Giờ Xe Lái xe Phụ xe Tỉ lệ lấp đầy Tình trạng Ghi chú',
    '05:00', 'Ghế ngồi 14 chỗ', '0% (0 vé: 0 ĐC, 0 T.t, 0 T)', 'Hủy', 'hung.thinhphatlimo', '-',
    '06:00', '60B-056.83', 'NGUYỄN QUANG DUY', 'Ghế ngồi 14 chỗ', '7% (1 vé: 1 ĐC, 0 T.t, 13 T)', 'Đã xuất bến',
    '07:00', 'Ghế ngồi 14 chỗ', '0% (0 vé: 0 ĐC, 0 T.t, 0 T)', 'Hủy', 'hung.thinhphatlimo', '-',
    '08:00', '60F-007.86', 'Nguyễn Hữu Phước', 'Ghế ngồi 28 chỗ', '43% (12 vé: 12 ĐC, 0 T.t, 16 T)', 'Đã xuất bến',
    '09:00', '60F-004.05', 'Ghế ngồi 14 chỗ', '0% (0 vé: 0 ĐC, 0 T.t, 0 T)', 'Hủy', 'hung.thinhphatlimo', '-',
    '10:00', '60F-004.05', 'Vương Bá Thịnh', 'Ghế ngồi 14 chỗ', '7% (1 vé: 1 ĐC, 0 T.t, 13 T)', 'Chưa XB',
    '11:00', '60F-008.56', 'Khổng Minh Ninh', 'Ghế ngồi 28 chỗ', '21% (6 vé: 5 ĐC, 1 T.t, 22 T)', 'Chưa XB',
    '12:00', '60F-004.39', 'VŨ TIẾN HÙNG', 'Ghế ngồi 14 chỗ', '43% (6 vé: 6 ĐC, 0 T.t, 8 T)', 'Chưa XB',
    '13:00', '60F-004.41', 'Lê Nguyên Phú', 'Ghế ngồi 14 chỗ', '36% (5 vé: 5 ĐC, 0 T.t, 9 T)', 'Chưa XB',
    '14:00', '60B-056.83', 'NGUYỄN QUANG DUY', 'Ghế ngồi 14 chỗ', '7% (1 vé: 1 ĐC, 0 T.t, 13 T)', 'Chưa XB',
    '15:00', '60H-194.06', 'Ngô Huỳnh Anh', 'Ghế ngồi 14 chỗ', '21% (3 vé: 3 ĐC, 0 T.t, 11 T)', 'Chưa XB',
    '16:00', '60F-007.86', 'Ghế ngồi 28 chỗ', '0% (0 vé: 0 ĐC, 0 T.t, 0 T)', 'Hủy', 'hung.thinhphatlimo', '-',
    '17:00', '60F-007.86', 'Nguyễn Hữu Phước', 'Ghế ngồi 28 chỗ', '4% (1 vé: 1 ĐC, 0 T.t, 27 T)', 'Chưa XB',
    '18:00', '60F-004.05', 'Vương Bá Thịnh', 'Ghế ngồi 14 chỗ', '7% (1 vé: 1 ĐC, 0 T.t, 13 T)', 'Chưa XB',
    '0 vé đã chọn',
  ].join('\n');
  const parsed = parseVexere(rows);
  assert.equal(parsed.kind, 'vexere');
  assert.equal(parsed.ngay, '2026-12-25');
  assert.equal(parsed.nHuy, 4);
  assert.equal(parsed.items.length, 10);
  assert.deepEqual(parsed.items.map((item) => item.gio), [
    '06:00', '08:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '17:00', '18:00',
  ]);
  assert.deepEqual(parsed.warn, []);
});


test('Vexere cancellation after a non-empty ticket summary is excluded from manual paste import', () => {
  const parsed = parseVexere([
    '25/12/2026',
    'Biên Hòa - Vũng Tàu',
    'Chọn loại xe',
    '1 Chuyến (0 X.Bến, 1 Hủy, 0 T.Cường)',
    '06:00',
    '60H-194.06',
    'Ngô Huỳnh Anh',
    'Ghế ngồi 14 chỗ',
    '21% (3 vé: 3 ĐC, 0 T.t, 11 T)',
    'Hủy',
  ].join('\n'));
  assert.equal(parsed.kind, 'vexere');
  assert.equal(parsed.nHuy, 1);
  assert.equal(parsed.items.length, 0);
  assert.deepEqual(parsed.warn, []);
});

test('Vexere departure status is not mistaken for the driver name', () => {
  const parsed = parseVexere([
    'Đặt vé', 'Vé online', 'QL XB', 'QL Bán vé', 'Báo cáo', 'Kh.Hàng', 'Nhân sự',
    'Thịnh Phát Limo', 'Trương Văn Hùng', 'ĐHX', 'ĐHX MỚI', 'ĐHX TRUNG CHUYỂN',
    'Tuyến đường Nhóm tuyến đường', '25/12/2026', 'Biên Hòa - Vũng Tàu',
    'Chọn loại xe', 'Chọn loại chuyến', 'Ẩn các chuyến đã hủy', 'Ẩn các chuyến trước',
    '14 Chuyến (2 X.Bến, 4 Hủy, 0 T.Cường)',
    '07:00', '60B-056.83', 'Đã xuất bến', 'Nguyễn Quang Duy',
    'Ghế ngồi 14 chỗ', '7% (1 vé: 1 ĐC, 0 T.t, 13 T)',
    '0 vé đã chọn',
  ].join('\n'));
  assert.equal(parsed.kind, 'vexere');
  assert.equal(parsed.items.length, 1);
  assert.equal(parsed.items[0].lai, 'Nguyễn Quang Duy');
  assert.equal(parsed.items[0].bks, '60B-056.83');
});

test('only an explicit Vexere unassigned-driver marker authorizes cancellation', () => {
  assert.equal(isExplicitVexereUnassignedDriver('lịch Vexere', { lai: '', xacNhanChuaLai: true }), true);
  assert.equal(isExplicitVexereUnassignedDriver('lịch Vexere', { lai: '', xacNhanChuaLai: false }), true, 'ô phân công trống của snapshot Vexere là NULL nguồn');
  assert.equal(isExplicitVexereUnassignedDriver('lịch Vexere', { lai: 'Nguyễn Văn A', xacNhanChuaLai: true }), false);
});


test('auto-apply requires an explicit Vexere snapshot date matching the TMS day', () => {
  assert.equal(isSafeAutoApplyDate('2026-12-27', '2026-12-27'), true);
  assert.equal(isSafeAutoApplyDate('2026-12-26', '2026-12-27'), false);
  assert.equal(isSafeAutoApplyDate('', '2026-12-27'), false);
});

test('Vexere auto-apply only updates a unique, fully mapped, untouched existing trip', async () => {
  const { isSafeAutoApplyRow } = await import('../../src/lib/scheduleImport.ts');
  const safe = { trip: { id: 't1', departed_at: null }, route: { id: 'r1' }, ok: true, same: false, del: false, v: { id: 'v1' }, e: { id: 'e1' } };
  assert.equal(isSafeAutoApplyRow(safe, new Set()), true);
  assert.equal(isSafeAutoApplyRow(safe, new Set(['other-trip'])), true);
  assert.equal(isSafeAutoApplyRow(safe, new Set(['t1'])), false, 'tickets or shipments must block auto-apply');
  assert.equal(isSafeAutoApplyRow({ ...safe, trip: { id: 't1', departed_at: '2026-12-26T01:00:00Z' } }, new Set()), false, 'departed trips must block auto-apply');
  assert.equal(isSafeAutoApplyRow({ ...safe, route: { id: null } }, new Set()), false);
  assert.equal(isSafeAutoApplyRow({ ...safe, ok: false }, new Set()), false);
  assert.equal(isSafeAutoApplyRow({ ...safe, same: true }, new Set()), false);
  assert.equal(isSafeAutoApplyRow({ ...safe, del: true }, new Set()), false, 'cancellations require manual review');
  assert.equal(isSafeAutoApplyRow({ ...safe, v: null }, new Set()), false, 'vehicle must be uniquely mapped');
  assert.equal(isSafeAutoApplyRow({ ...safe, e: null }, new Set()), false, 'driver must be uniquely mapped');
  assert.equal(isSafeAutoApplyRow({ ...safe, trip: null }, new Set()), false);
  assert.equal(isSafeAutoApplyRow({ ...safe, trip: null, reopen: { id: 'cancelled-trip', departed_at: null } }, new Set()), false, 'reopened trips require manual review');
  assert.equal(isSafeAutoApplyRow({ ...safe, trip: null, create: true }, new Set()), false, 'new trips require manual review');
});

test('identical Vexere source rows are deduplicated but conflicting assignments stay blocked', () => {
  const key = '2026-12-28|route-1|di|06:00';
  const exact = classifyDuplicateRows([key, key, 'other'], ['60H12663|pham manh hung', '60H12663|pham manh hung', '60F00458|trieu viet hai']);
  assert.deepEqual([...exact.repeats], [1]);
  assert.deepEqual([...exact.conflicts], []);
  const conflict = classifyDuplicateRows([key, key], ['60H12663|pham manh hung', '60F00458|trieu viet hai']);
  assert.deepEqual([...conflict.repeats], []);
  assert.deepEqual([...conflict.conflicts], [0, 1]);
});


test('Vexere parser never imports more rows than the route trip total', () => {
  const lines = [
    '25/12/2026',
    'Biên Hòa - Vũng Tàu',
    'Chọn loại xe',
    '36 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)',
    ...Array.from({ length: 58 }, (_, i) => `${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}`),
  ];
  const parsed = parseVexere(lines.join('\n'));
  assert.equal(parsed.items.length, 36, 'không được biến 36 chuyến nguồn thành 58 chuyến nhập');
  assert.equal(parsed.items[35].lai, '', 'giờ dư không được gán nhầm thành tên lái xe của chuyến cuối');
  assert.deepEqual(parsed.warn, []);
});


test('Vexere parser associates a trip-count header that appears before the route name', () => {
  const parsed = parseVexere([
    '28/12/2026',
    '1 Chuyến (0 Hủy)',
    'BX Miền Đông - Đà Lạt',
    'Chọn loại xe',
    '06:00',
    '60F-004.05',
    'Nguyễn Văn A',
    'Ghế ngồi 16 chỗ',
    '100% (16 vé)',
  ].join('\n'));
  assert.equal(parsed.kind, 'vexere');
  assert.equal(parsed.routes, 1);
  assert.equal(parsed.items.length, 1);
  assert.equal(parsed.items[0].tuyen, 'BX Miền Đông - Đà Lạt');
  assert.deepEqual(parsed.warn, []);
});


test('repeated Vexere route headers cannot reset the trip limit and duplicate the same snapshot', () => {
  const times = (start: number, count: number) => Array.from({ length: count }, (_, i) => {
    const n = start + i;
    return `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
  });
  const parsed = parseVexere([
    '28/12/2026',
    'Biên Hòa - Vũng Tàu',
    '36 Chuyến (0 Hủy)',
    ...times(300, 36),
    'Biên Hòa - Vũng Tàu',
    '36 Chuyến (0 Hủy)',
    ...times(400, 22),
  ].join('\n'));
  assert.equal(parsed.items.length, 36, 'header lặp không được đặt lại hạn mức 36 chuyến');
});


test('M03 calendar parsing stays correct across the 2026-2027 year boundary', () => {
  assert.equal(cellDate('31/12/2026'), '2026-12-31');
  assert.equal(cellDate('01/01/2027'), '2027-01-01');
  assert.equal(cellDate('1/1/2027'), '2027-01-01');
  assert.equal(cellDate('2027-01-01'), '2027-01-01');
  assert.equal(cellDate(new Date(Date.UTC(2027, 0, 1))), '2027-01-01');
  const excelNewYearSerial = (Date.UTC(2027, 0, 1) - Date.UTC(1899, 11, 30)) / 864e5;
  assert.equal(cellDate(excelNewYearSerial), '2027-01-01');
  assert.equal(cellDate('29/02/2028'), '2028-02-29');
  assert.equal(cellDate('29/02/2027'), '');
  assert.equal(cellDate('31/04/2027'), '');
});

test('Vexere schedule parser accepts New Year dates and rejects invalid or conflicting dates', () => {
  const makeSnapshot = (date: string) => [
    date, 'Biên Hòa - Vũng Tàu', '1 Chuyến (0 Hủy)', '06:00',
    '60F-004.39', 'Nguyễn Văn A', 'Ghế ngồi 16 chỗ', '10% (1 vé)',
  ].join('\n');
  for (const [raw, expected] of [
    ['31/12/2026', '2026-12-31'],
    ['01/01/2027', '2027-01-01'],
    ['1/1/2027', '2027-01-01'],
    ['2027-01-01', '2027-01-01'],
  ]) {
    const parsed = parseVexere(makeSnapshot(raw));
    assert.equal(parsed.ngay, expected, raw);
    assert.equal(parsed.items.length, 1, raw);
  }
  const invalid = parseVexere(makeSnapshot('31/02/2027'));
  assert.equal(invalid.ngay, '');
  assert.ok(invalid.warn.some((warning) => warning.includes('không hợp lệ')));
  const conflict = parseVexere(makeSnapshot('31/12/2026 01/01/2027'));
  assert.equal(conflict.ngay, '');
  assert.ok(conflict.warn.some((warning) => warning.includes('mâu thuẫn')));
});

test('M03 auto-apply refuses invalid dates and never crosses the New Year boundary', () => {
  assert.equal(isSafeAutoApplyDate('2026-12-31', '2026-12-31'), true);
  assert.equal(isSafeAutoApplyDate('2027-01-01', '2027-01-01'), true);
  assert.equal(isSafeAutoApplyDate('2026-12-31', '2027-01-01'), false);
  assert.equal(isSafeAutoApplyDate('2027-01-01', '2026-12-31'), false);
  assert.equal(isSafeAutoApplyDate('2027-02-30', '2027-02-30'), false);
});


test('PR748 regression: exact Vexere clipboard layout for 4 routes, 36 trips and 2 cancellations on 02/01/2027', () => {
  const lines = [
    'Đặt vé', 'Vé online', 'QL XB', 'QL Bán vé', 'Báo cáo', 'Kh.Hàng', 'Nhân sự', 'QL Xe',
    'Công nợ', 'Cài đặtMới', 'vexere-campVexere', 'Camp', 'Thúc đẩy vé bán',
    'Thịnh Phát Limo', 'Trương Văn Hùng', 'ĐHX', 'ĐHX MỚI', 'ĐHX TRUNG CHUYỂN',
    'Tuyến đường Nhóm tuyến đường', '02/01/2027',
  ];
  const addRoute = (name: string, count: number, cancelled: number, start: number, plate: string, driver: string) => {
    lines.push(name, 'Chọn loại xe', 'Chọn loại chuyến', 'Ẩn các chuyến đã hủy', 'Ẩn các chuyến trước',
      `${count} Chuyến (0 X.Bến, ${cancelled} Hủy, 0 T.Cường)`,
      `${count * 2} Vé (4 Đ/c, 0 T.toán), 52 Trống`,
      'Giờ Xe Lái xe Phụ xe Tỉ lệ lấp đầy Tình trạng Ghi chú');
    for (let i = 0; i < count; i++) {
      lines.push(i === 0 && cancelled ? '05:00' : `Đổi giờ${String(start + i).padStart(2, '0')}:00`);
      if (i === 0 && cancelled) {
        lines.push('Chuyến bán vé', 'Chuyến chở hàng', 'Ghế ngồi 14 chỗ',
          '0% (0 vé: 0 ĐC, 0 T.t, 0 T)', 'Hủy', 'hung.thinhphatlimo', '-');
      } else {
        lines.push('Chuyến bán vé', 'Chuyến chở hàng', 'Vị trí xe', plate, 'Ghế ngồi 14 chỗ',
          driver, '7% (1 vé: 1 ĐC, 0 T.t, 13 T)', 'Chưa XB', '-');
      }
    }
  };
  addRoute('Vũng Tàu - Hố Nai', 4, 0, 6, '60F-004.58', 'Triệu Việt Hải');
  addRoute('Hố Nai - Vũng Tàu', 4, 0, 6, '60H-126.63', 'Phạm Mạnh Hùng');
  addRoute('Vũng Tàu - Biên Hòa', 14, 1, 6, '60F-008.56', 'Khổng Minh Ninh');
  addRoute('Biên Hòa - Vũng Tàu', 14, 1, 6, '60B-056.83', 'NGUYỄN QUANG DUY');
  const parsed = parseVexere(lines.join('\n'));
  assert.equal(parsed.kind, 'vexere');
  assert.equal(parsed.ngay, '2027-01-02');
  assert.equal(parsed.routes, 4);
  assert.equal(parsed.items.length, 34);
  assert.equal(parsed.nHuy, 2);
  assert.deepEqual(parsed.routeNames, ['Vũng Tàu - Hố Nai', 'Hố Nai - Vũng Tàu', 'Vũng Tàu - Biên Hòa', 'Biên Hòa - Vũng Tàu']);
  assert.deepEqual(parsed.warn, []);
});


test('PR748 regression: real copied Vexere text layout with concatenated controls and “Đổi giờ06:00” rows', () => {
  const raw = [
    'Đặt vé','Vé online','QL XB','QL Bán vé','Báo cáo','Kh.Hàng','Nhân sự','QL Xe','Công nợ',
    'Cài đặtMới','vexere-campVexere','Camp','Thúc đẩy vé bán','Thúc đẩy vé bán','Hỗ trợ','Góp ý','Giới thiệu Vexere',
    'Tìm SĐT, mã vé hoặc tên khách','Thịnh Phát Limo','0.00%','2','9','Mới','Trương Văn Hùng','ĐHX','ĐHX MỚI','ĐHX TRUNG CHUYỂN',
    'Tuyến đường Nhóm tuyến đường','02/01/2027',
    'Vũng Tàu - Hố Nai','Chọn loại xe','Chọn loại chuyến','Ẩn các chuyến đã hủy','Ẩn các chuyến trước',
    '4 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)','4 Vé (4 Đ/c, 0 T.toán), 52 Trống',
    'Giờ Xe Lái xe Phụ xe Tỉ lệ lấp đầy Tình trạng Ghi chú',
    'Đổi giờ06:00','Chuyến bán véChuyến chở hàng','Vị trí xe','60F-004.58','Ghế ngồi 14 chỗ','Triệu Việt Hải','7% (1 vé: 1 ĐC, 0 T.t, 13 T)','Chưa XB','-',
    'Hố Nai - Vũng Tàu','Chọn loại xe','Chọn loại chuyến','Ẩn các chuyến đã hủy','Ẩn các chuyến trước',
    '4 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)','7 Vé (7 Đ/c, 0 T.toán), 49 Trống',
    'Giờ Xe Lái xe Phụ xe Tỉ lệ lấp đầy Tình trạng Ghi chú',
    'Đổi giờ06:00','Chuyến bán véChuyến chở hàng','Vị trí xe','60H-126.63','Ghế ngồi 14 chỗ','Phạm Mạnh Hùng','14% (2 vé: 2 ĐC, 0 T.t, 12 T)','Chưa XB','-',
    'Vũng Tàu - Biên Hòa','Chọn loại xe','Chọn loại chuyến','Ẩn các chuyến đã hủy','Ẩn các chuyến trước',
    '14 Chuyến (0 X.Bến, 1 Hủy, 0 T.Cường)','26 Vé (24 Đ/c, 2 T.toán), 226 Trống',
    'Giờ Xe Lái xe Phụ xe Tỉ lệ lấp đầy Tình trạng Ghi chú',
    '05:00','Chuyến bán véChuyến chở hàng','Ghế ngồi 14 chỗ','0% (0 vé: 0 ĐC, 0 T.t, 0 T)','Hủy','hung.thinhphatlimo','-',
    'Đổi giờ06:00','Chuyến bán véChuyến chở hàng','Vị trí xe','60F-008.56','Ghế ngồi 28 chỗ','Khổng Minh Ninh','7% (2 vé: 2 ĐC, 0 T.t, 26 T)','Chưa XB','-',
    'Biên Hòa - Vũng Tàu','Chọn loại xe','Chọn loại chuyến','Ẩn các chuyến đã hủy','Ẩn các chuyến trước',
    '14 Chuyến (0 X.Bến, 1 Hủy, 0 T.Cường)','18 Vé (18 Đ/c, 0 T.toán), 220 Trống',
    'Giờ Xe Lái xe Phụ xe Tỉ lệ lấp đầy Tình trạng Ghi chú',
    '05:00','Chuyến bán véChuyến chở hàng','Ghế ngồi 14 chỗ','0% (0 vé: 0 ĐC, 0 T.t, 0 T)','Hủy','hung.thinhphatlimo','-',
    'Đổi giờ06:00','Chuyến bán véChuyến chở hàng','Vị trí xe','60B-056.83','Ghế ngồi 14 chỗ','NGUYỄN QUANG DUY','21% (3 vé: 3 ĐC, 0 T.t, 11 T)','Chưa XB','-',
  ].join('\n');
  const parsed = parseVexere(raw);
  assert.equal(parsed.kind, 'vexere');
  assert.equal(parsed.ngay, '2027-01-02');
  assert.equal(parsed.routes, 4);
  assert.equal(parsed.items.length, 4);
  assert.equal(parsed.nHuy, 2);
  assert.deepEqual(parsed.routeNames, ['Vũng Tàu - Hố Nai', 'Hố Nai - Vũng Tàu', 'Vũng Tàu - Biên Hòa', 'Biên Hòa - Vũng Tàu']);
  assert.equal(parsed.warn.length, 4, 'fixture intentionally samples only one active trip per route');
});
