// Kiểm thử importNewTrips (lib/tabImport.js) với DB giả. Chạy: node --experimental-default-type=module test/import.test.mjs
import assert from 'node:assert/strict';
const { importNewTrips } = await import(new URL('../lib/tabImport.js', import.meta.url));

const TEXT = [
  'Biên Hòa - Vũng Tàu', 'Ghế ngồi 14 chỗ', '-', 'Ẩn các chuyến trước', '3 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)',
  '06:00', '60H-194.06', 'Ghế ngồi 14 chỗ', 'Ngô Huỳnh Anh', '21% (3 vé: 3 ĐC, 0 T.t, 11 T)', 'Đã xuất bến', 'AUTO',
  '07:00', '60F-004.39', 'Ghế ngồi 14 chỗ', 'VŨ TIẾN HÙNG', '57% (8 vé: 8 ĐC, 0 T.t, 6 T)', 'Đã xuất bến', 'AUTO',
  '08:00', '60F-008.56', 'Ghế ngồi 28 chỗ', 'Khổng Minh Ninh', '50% (14 vé: 14 ĐC, 0 T.t, 14 T)', 'Đã xuất bến', 'AUTO',
].join('\n');

const ROUTES = [{ id: 'r1', name: 'Biên Hòa - Vũng Tàu', name_ve: null }, { id: 'r2', name: 'Vũng Tàu - Hố Nai', name_ve: null }];
const VEHS = [{ id: 'v1', plate: '60H-194.06' }, { id: 'v2', plate: '60F-004.39' }, { id: 'v8', plate: '60F-008.56' }, { id: 'v9', plate: '60B-000.00' }];
const STAFF = [{ id: 's1', full_name: 'Ngô Huỳnh Anh', position: 'lai_xe' }, { id: 's2', full_name: 'VŨ TIẾN HÙNG', position: 'lai_xe' }, { id: 's8', full_name: 'Khổng Minh Ninh', position: 'lai_xe' }];
const T = (id, route_id, direction, hm, vehicle_id, status = 'mo', cancel_reason = null) =>
  ({ id, route_id, direction, depart_at: `2026-12-05T${hm}:00+07:00`, arrive_at: new Date(Date.parse(`2026-12-05T${hm}:00+07:00`) + 7200000).toISOString(), vehicle_id, status, cancel_reason });

function makeDb({ trips, crew = [], tickets = {}, failImportSchedule = false, routes = ROUTES }) {
  const calls = [];
  return {
    calls,
    async select(table, cols, eq) {
      if (table === 'routes') return routes;
      if (table === 'trips') return trips;
      if (table === 'vehicles') return VEHS;
      if (table === 'staff_members') return STAFF;
      if (table === 'trip_crew') return crew;
      if (table === 'seat_inventory') return (tickets[eq.trip_id] ?? []).map((status) => ({ status }));
      return [];
    },
    async rpc(fn, args) {
      calls.push({ fn, args });
      if (fn === 'import_schedule') return args.p_rows.map((r) => ({ trip_id: r.trip_id, ok: !failImportSchedule, ...(failImportSchedule ? { error: 'lỗi mô phỏng import_schedule' } : {}) }));
      if (fn === 'add_extra_trip') return `new-${args.p_time}`;
      if (fn === 'cancel_trip' || fn === 'reopen_trip') return null;
      throw new Error('không mong đợi: ' + fn);
    },
  };
}
const callsOf = (db, fn) => db.calls.filter((c) => c.fn === fn);
const rowOf = (db, id) => callsOf(db, 'import_schedule').flatMap((c) => c.args.p_rows).find((r) => r.trip_id === id);

// A. Chuyến trống xe và lái: điền theo Vexere; chuyến mới: thêm
{
  const db = makeDb({ trips: [T('t6', 'r1', 'di', '06:00', null)] });
  const r = await importNewTrips(TEXT, db, '2026-12-05');
  assert.deepEqual(rowOf(db, 't6'), { trip_id: 't6', vehicle_id: 'v1', driver1: 's1' });
  assert.equal(r.bo_sung, 1); assert.equal(r.cap_nhat, 0); assert.equal(r.moi, 2);
  assert.deepEqual(rowOf(db, 'new-07:00'), { trip_id: 'new-07:00', vehicle_id: 'v2', driver1: 's2' });
  assert.equal(r.loi.length, 0, r.loi.join(' | '));
  console.log('ok - A: điền chuyến trống, thêm chuyến mới');
}

// B. Xe / lái khác Vexere, chưa có vé: cập nhật theo Vexere
{
  const db = makeDb({ trips: [T('t8', 'r1', 'di', '08:00', 'v9')], crew: [{ trip_id: 't8', staff_id: 's2' }] });
  const r = await importNewTrips(TEXT, db, '2026-12-05');
  assert.deepEqual(rowOf(db, 't8'), { trip_id: 't8', vehicle_id: 'v8', driver1: 's8' });
  assert.equal(r.cap_nhat, 1); assert.equal(r.can_sua.length, 0);
  console.log('ok - B: cập nhật xe / lái theo Vexere khi chưa có vé');
}

// C. Đã có vé: vẫn cập nhật xe / lái theo Vexere (Vexere là chuẩn), vé không bị động tới
{
  const db = makeDb({ trips: [T('t8', 'r1', 'di', '08:00', 'v9')], crew: [{ trip_id: 't8', staff_id: 's2' }], tickets: { t8: ['dat'] } });
  const r = await importNewTrips(TEXT, db, '2026-12-05');
  assert.deepEqual(rowOf(db, 't8'), { trip_id: 't8', vehicle_id: 'v8', driver1: 's8' });
  assert.equal(r.cap_nhat, 1);
  assert.equal(r.can_sua.length, 0);
  console.log('ok - C: chuyến đã có vé cập nhật theo Vexere');
}

// C2. Đã xuất bến: vẫn cập nhật xe / lái theo Vexere
{
  const db = makeDb({ trips: [{ ...T('t8', 'r1', 'di', '08:00', 'v9'), departed_at: '2026-12-05T08:05:00+07:00' }], crew: [{ trip_id: 't8', staff_id: 's2' }] });
  const r = await importNewTrips(TEXT, db, '2026-12-05');
  assert.deepEqual(rowOf(db, 't8'), { trip_id: 't8', vehicle_id: 'v8', driver1: 's8' });
  assert.equal(r.can_sua.length, 0);
  console.log('ok - C2: chuyến đã xuất bến cập nhật theo Vexere');
}

// M. Đổi giờ 1-1 trong cùng tuyến / chiều: dời chuyến cũ sang giờ Vexere (giữ thời lượng, giữ vé, không hủy-thêm)
{
  const ONE = TEXT.split('\n').slice(0, 12).join('\n').replace('3 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)', '1 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)').replace('06:00', '06:30');
  const db = makeDb({ trips: [T('t6', 'r1', 'di', '06:00', 'v9')], crew: [{ trip_id: 't6', staff_id: 's2' }], tickets: { t6: ['da_tt'] } });
  const r = await importNewTrips(ONE, db, '2026-12-05');
  assert.equal(callsOf(db, 'cancel_trip').length, 0);
  assert.equal(callsOf(db, 'add_extra_trip').length, 0);
  const row = rowOf(db, 't6');
  assert.deepEqual({ ...row, depart_at: undefined, arrive_at: undefined }, { trip_id: 't6', vehicle_id: 'v1', driver1: 's1', depart_at: undefined, arrive_at: undefined });
  assert.equal(row.depart_at, '2026-12-05T06:30:00+07:00');
  assert.equal(row.arrive_at, new Date(Date.parse('2026-12-05T06:30:00+07:00') + 7200000).toISOString());
  assert.equal(r.doi_gio, 1);
  assert.deepEqual(callsOf(db, 'import_schedule')[0].args.p_scope, ['r1']);
  console.log('ok - M: đổi giờ 1-1 → dời chuyến, giữ vé');
}

// N. Đổi giờ chuyến đã xuất bến: vẫn dời theo Vexere (lô nhập được phép)
{
  const ONE = TEXT.split('\n').slice(0, 12).join('\n').replace('3 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)', '1 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)').replace('06:00', '06:30');
  const db = makeDb({ trips: [{ ...T('t6', 'r1', 'di', '06:00', 'v9'), departed_at: '2026-12-05T06:05:00+07:00' }] });
  const r = await importNewTrips(ONE, db, '2026-12-05');
  assert.equal(rowOf(db, 't6').depart_at, '2026-12-05T06:30:00+07:00');
  assert.equal(r.doi_gio, 1);
  assert.equal(r.can_sua.length, 0);
  console.log('ok - N: chuyến đã xuất bến vẫn dời giờ theo Vexere');
}

// P. Xe / lái Vexere đang chồng giờ ở chuyến khác: gửi phạm vi tuyến để DB gỡ ra (không tự gỡ ở tiện ích)
{
  const db = makeDb({ trips: [T('t6', 'r1', 'di', '06:00', null)] });
  await importNewTrips(TEXT, db, '2026-12-05');
  const args = callsOf(db, 'import_schedule')[0].args;
  assert.deepEqual(args.p_scope, ['r1'], 'phạm vi là danh sách tuyến đã đọc');
  console.log('ok - P: gửi phạm vi tuyến đã đọc');
}

// D. Đổi giờ: ghép chuyến TMS còn dư với giờ Vexere còn thiếu dù số lượng hai bên khác nhau.
{
  const db = makeDb({ trips: [T('t_old', 'r1', 'di', '06:00', 'v2')] });
  const text = TEXT.replace('06:00', '06:30');
  const r = await importNewTrips(text, db, '2026-12-05');
  assert.equal(callsOf(db, 'cancel_trip').length, 0, 'chuyến TMS được dời giờ, không hủy-thêm');
  assert.equal(callsOf(db, 'add_extra_trip').length, 2, 'hai chuyến dư phía Vexere được tạo mới');
  assert.equal(rowOf(db, 't_old').depart_at, '2026-12-05T06:30:00+07:00');
  assert.equal(r.doi_gio, 1);
  assert.equal(r.moi, 2);
  console.log('ok - D: đổi giờ khi số lượng hai phía khác nhau');
}

// D2. Một chuyến TMS có hai giờ VeXeRe gần như nhau: không tự ghép, không thêm/hủy.
{
  const ambiguousText = TEXT.replace('06:00', '05:30').replace('07:00', '06:30');
  const db = makeDb({ trips: [T('t_amb', 'r1', 'di', '06:00', 'v2')] });
  const r = await importNewTrips(ambiguousText, db, '2026-12-05');
  assert.equal(callsOf(db, 'import_schedule').length, 0, 'không đổi giờ hoặc xếp xe khi ghép mơ hồ');
  assert.equal(callsOf(db, 'add_extra_trip').length, 0, 'không tạo trùng chuyến khi giờ ghép mơ hồ');
  assert.equal(callsOf(db, 'cancel_trip').length, 0, 'không hủy chuyến khi giờ ghép mơ hồ');
  assert.ok(r.can_sua.some((x) => x.includes('nhiều khả năng ghép')));
  assert.ok(r.khong_khop.some((x) => x.includes('nhiều chuyến TMS')));
  console.log('ok - D2: ghép mơ hồ thì giữ nguyên để đối chiếu thủ công');
}

// E. Chuyến đã hủy tự động mà Vexere lại có: mở lại, xếp xe / lái theo Vexere
{
  const db = makeDb({ trips: [T('t_h', 'r1', 'di', '07:00', null, 'huy', 'Không có trong lịch Vexere (tự hủy khi đọc lịch: không có xe, lái, chưa bán vé)')] });
  const r = await importNewTrips(TEXT, db, '2026-12-05');
  assert.equal(callsOf(db, 'reopen_trip')[0]?.args.p_trip_id, 't_h');
  assert.deepEqual(rowOf(db, 't_h'), { trip_id: 't_h', vehicle_id: 'v2', driver1: 's2' });
  assert.equal(r.mo_lai, 1);
  console.log('ok - E: mở lại chuyến đã hủy tự động khi Vexere có lại');
}

// E2. Chuyến hủy tự động bằng lý do của bản cũ ("Không có tài xế trên lịch Vexere") cũng được mở lại khi Vexere có lại
{
  const db = makeDb({ trips: [T('t_c', 'r1', 'di', '07:00', null, 'huy', 'Không có tài xế trên lịch Vexere')] });
  await importNewTrips(TEXT, db, '2026-12-05');
  assert.equal(callsOf(db, 'reopen_trip')[0]?.args.p_trip_id, 't_c');
  console.log('ok - E2: mở lại chuyến hủy bằng lý do bản cũ');
}

// F. Chuyến không còn trên Vexere trong tuyến đã đọc: hủy (kể cả có xe, lái). Tuyến không có trong lịch: giữ
{
  const db = makeDb({ trips: [T('t_x', 'r1', 'di', '11:00', 'v9'), T('t_y', 'r2', 'di', '09:30', null)], crew: [{ trip_id: 't_x', staff_id: 's1' }] });
  const r = await importNewTrips(TEXT, db, '2026-12-05');
  assert.deepEqual(callsOf(db, 'cancel_trip').map((c) => c.args.p_trip_id), ['t_x']);
  assert.match(callsOf(db, 'cancel_trip')[0].args.p_reason, /^Không có trong lịch Vexere/);
  assert.equal(r.huy.length, 1);
  console.log('ok - F: hủy chuyến không còn trên Vexere, giữ tuyến không có trong lịch');
}

// G. Biển số Vexere chưa có trong app: giữ xe hiện có, báo lại
{
  const db = makeDb({ trips: [T('t6', 'r1', 'di', '06:00', 'v1')], crew: [{ trip_id: 't6', staff_id: 's1' }] });
  const r = await importNewTrips(TEXT.replace('60H-194.06', '60H-999.99'), db, '2026-12-05');
  assert.equal(rowOf(db, 't6'), undefined);
  assert.ok(r.khong_khop.some((x) => /60H-999\.99.*chưa có trong app/.test(x)));
  assert.equal(r.da_co, 1);
  console.log('ok - G: biển số lạ giữ xe hiện có');
}

// H. Đọc ngày khác hôm nay (huyChuyenCon: false): không hủy chuyến nào dù không còn trên Vexere
{
  const db = makeDb({ trips: [T('t_x', 'r1', 'di', '11:00', 'v9')], crew: [{ trip_id: 't_x', staff_id: 's1' }] });
  const r = await importNewTrips(TEXT, db, '2026-12-06', { huyChuyenCon: false });
  assert.equal(callsOf(db, 'cancel_trip').length, 0);
  assert.equal(r.huy.length, 0);
  assert.equal(r.khong_huy, true);
  assert.equal(r.moi, 3, 'vẫn thêm chuyến mới của ngày được đọc');
  console.log('ok - H: ngày khác hôm nay không tự hủy');
}

console.log('Đạt 13/13 ca (import)');


// Q. Bản đọc thiếu dữ liệu: không được ghi/hủy bất kỳ chuyến nào.
{
  const partial = TEXT.replace('3 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)', '4 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)');
  const db = makeDb({ trips: [T('t6', 'r1', 'di', '06:00', null)] });
  await assert.rejects(() => importNewTrips(partial, db, '2026-12-05'), /chưa đầy đủ/i);
  assert.equal(db.calls.length, 0);
  console.log('ok - Q: chặn đồng bộ khi bản đọc thiếu chuyến');
}

// R. Tuyến chỉ có chuyến hủy: vẫn nhận diện tuyến để đồng bộ.
{
  const cancelled = ['Biên Hòa - Vũng Tàu', 'Ghế ngồi 14 chỗ', '-', 'Ẩn các chuyến trước', '1 Chuyến (0 X.Bến, 1 Hủy, 0 T.Cường)', '06:00', 'Đã hủy'].join('\n');
  const db = makeDb({ trips: [T('t6', 'r1', 'di', '06:00', null)] });
  const r = await importNewTrips(cancelled, db, '2026-12-05');
  assert.equal(callsOf(db, 'cancel_trip').length, 1);
  assert.equal(r.huy.length, 1);
  console.log('ok - R: lịch toàn chuyến hủy vẫn được đồng bộ');
}


// S. Hai chuyến trùng tuyến/chiều/giờ: dừng trước khi ghi.
{
  const duplicate = TEXT.replace('07:00', '06:00');
  const db = makeDb({ trips: [T('t6', 'r1', 'di', '06:00', null)] });
  await assert.rejects(() => importNewTrips(duplicate, db, '2026-12-05'), /trùng tuyến\/chiều\/giờ/i);
  assert.equal(db.calls.length, 0);
  console.log('ok - S: chặn lịch trùng giờ');
}

// T. Ngày trên Vexere khác ngày yêu cầu: dừng, không đọc/ghi nhầm ngày.
{
  const wrongDay = TEXT.replace('Biên Hòa - Vũng Tàu', '06/12/2026\nBiên Hòa - Vũng Tàu');
  const db = makeDb({ trips: [T('t6', 'r1', 'di', '06:00', null)] });
  await assert.rejects(() => importNewTrips(wrongDay, db, '2026-12-05'), /không khớp ngày yêu cầu/i);
  assert.equal(db.calls.length, 0);
  console.log('ok - T: chặn sai ngày');
}


// R2. Vexere ẩn toàn bộ dòng chuyến đã hủy nhưng bộ đếm tuyến xác nhận tất cả đều hủy.
{
  const cancelledHidden = ['Biên Hòa - Vũng Tàu', 'Ghế ngồi 14 chỗ', '-', 'Ẩn các chuyến trước', '1 Chuyến (0 X.Bến, 1 Hủy, 0 T.Cường)'].join('\n');
  const db = makeDb({ trips: [T('t6', 'r1', 'di', '06:00', null)] });
  const r = await importNewTrips(cancelledHidden, db, '2026-12-05');
  assert.equal(callsOf(db, 'cancel_trip').length, 1);
  assert.equal(r.huy.length, 1);
  console.log('ok - R2: xử lý chuyến hủy bị Vexere ẩn khỏi bảng');
}


// U. Ghi lịch/xếp xe lỗi: không hủy chuyến cũ vì snapshot chưa được áp dụng đầy đủ.
{
  const db = makeDb({ trips: [T('t6', 'r1', 'di', '06:00', 'v9'), T('t_old', 'r1', 'di', '11:00', 'v2')], failImportSchedule: true });
  const r = await importNewTrips(TEXT, db, '2026-12-05');
  assert.equal(callsOf(db, 'cancel_trip').length, 0);
  assert.ok(r.loi.length > 0);
  console.log('ok - U: lỗi ghi lịch thì giữ chuyến cũ, không hủy một nửa');
}


// V. Hai chuyến TMS trùng tuyến/giờ: dừng trước mọi RPC, không tự chọn một bản ghi.
{
  const db = makeDb({ trips: [T('t6', 'r1', 'di', '06:00', 'v1'), T('t6-dup', 'r1', 'di', '06:00', 'v2')] });
  await assert.rejects(() => importNewTrips(TEXT, db, '2026-12-05'), /TMS có nhiều chuyến trùng giờ/i);
  assert.equal(db.calls.length, 0);
  console.log('ok - V: chặn TMS có chuyến trùng giờ');
}

// W. Tên tuyến khớp nhiều cấu hình tuyến trong TMS: dừng trước mọi RPC.
{
  const db = makeDb({ trips: [], routes: [...ROUTES, { id: 'r3', name: 'Biên Hòa - Vũng Tàu', name_ve: null }] });
  await assert.rejects(() => importNewTrips(TEXT, db, '2026-12-05'), /khớp nhiều tuyến\/chiều/i);
  assert.equal(db.calls.length, 0);
  console.log('ok - W: chặn tên tuyến mơ hồ');
}


// X. Xe/lái chưa có trong TMS không được chặn hủy chuyến đã biến mất khỏi snapshot Vexere hợp lệ.
{
  const unknownVehicle = TEXT.replace('60F-004.39', '99A-999.99');
  const db = makeDb({ trips: [T('t_old', 'r1', 'di', '11:00', 'v9')] });
  const r = await importNewTrips(unknownVehicle, db, '2026-12-05');
  assert.ok(r.khong_khop.some((x) => x.includes('99A-999.99')));
  assert.deepEqual(callsOf(db, 'cancel_trip').map((c) => c.args.p_trip_id), ['t_old']);
  console.log('ok - X: thiếu mapping xe không chặn đồng bộ lịch/hủy chuyến đã mất');
}

// Y. Tuyến Vexere chưa ánh xạ không chặn các tuyến hợp lệ; không được tự gán nhầm tuyến đó.
{
  const mixedRoutes = `${TEXT}
Tuyến chưa cấu hình - Bến chưa cấu hình
Ghế ngồi 14 chỗ
-
Ẩn các chuyến trước
1 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)
09:00
60H-194.06
Ghế ngồi 14 chỗ
Ngô Huỳnh Anh
21% (3 vé: 3 ĐC, 0 T.t, 11 T)
Đã xuất bến
AUTO`;
  const db = makeDb({ trips: [T('t_old', 'r1', 'di', '11:00', 'v2')] });
  const r = await importNewTrips(mixedRoutes, db, '2026-12-05');
  assert.ok(r.khong_khop.some((x) => x.includes('Tuyến chưa cấu hình')));
  assert.equal(callsOf(db, 'add_extra_trip').length, 3, 'các chuyến thuộc tuyến hợp lệ vẫn được xử lý');
  assert.equal(callsOf(db, 'cancel_trip').length, 0, 'snapshot có tuyến chưa ánh xạ thì không hủy chuyến nào');
  console.log('ok - Y: tuyến chưa ánh xạ không chặn tuyến hợp lệ');
}


// Z. Snapshot của ngày được gọi phải tự chứng minh đúng ngày; hỗ trợ ngày quá khứ/tương lai.
{
  const db = makeDb({ trips: [T('t6', 'r1', 'di', '06:00', null)] });
  await assert.rejects(() => importNewTrips(TEXT, db, '2027-01-15', { requireDateMatch: true }), /Không xác minh được ngày trên snapshot VeXeRe/i);
  assert.equal(db.calls.length, 0, 'không ghi khi snapshot không chứng minh được ngày yêu cầu');
  const dated = TEXT.replace('Biên Hòa - Vũng Tàu', '15/01/2027\\nBiên Hòa - Vũng Tàu');
  const ok = await importNewTrips(dated, makeDb({ trips: [] }), '2027-01-15', { requireDateMatch: true, huyChuyenCon: false });
  assert.equal(ok.ngay, '2027-01-15');
  console.log('ok - Z: xác minh ngày snapshot theo ngày được gọi');
}
