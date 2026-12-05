// Kiểm thử importNewTrips (lib/tabImport.js) với DB giả. Chạy: node --experimental-default-type=module test/import.test.mjs
import assert from 'node:assert/strict';
const { importNewTrips } = await import(new URL('../lib/tabImport.js', import.meta.url));

const TEXT = [
  'Biên Hòa - Vũng Tàu', 'Ghế ngồi 14 chỗ', '-', 'Ẩn các chuyến trước', '3 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)',
  '06:00', '60H-194.06', 'Ghế ngồi 14 chỗ', 'Ngô Huỳnh Anh', '21% (3 vé: 3 ĐC, 0 T.t, 11 T)', 'Đã xuất bến', 'AUTO',
  '07:00', '60F-004.39', 'Ghế ngồi 14 chỗ', 'VŨ TIẾN HÙNG', '57% (8 vé: 8 ĐC, 0 T.t, 6 T)', 'Đã xuất bến', 'AUTO',
  '08:00', '60F-008.56', 'Ghế ngồi 28 chỗ', 'Khổng Minh Ninh', '50% (14 vé: 14 ĐC, 0 T.t, 14 T)', 'Đã xuất bến', 'AUTO',
].join('\n');

// Chuyến đã có trong app: 06:00 trống xe/lái; 07:00 đã có đúng xe và lái; 08:00 đã có xe khác
const trips = [
  { id: 't6', route_id: 'r1', direction: 'di', depart_at: '2026-12-05T06:00:00+07:00', vehicle_id: null, status: 'mo' },
  { id: 't7', route_id: 'r1', direction: 'di', depart_at: '2026-12-05T07:00:00+07:00', vehicle_id: 'v2', status: 'mo' },
  { id: 't8', route_id: 'r1', direction: 'di', depart_at: '2026-12-05T08:00:00+07:00', vehicle_id: 'v9', status: 'mo' },
];
const db = {
  calls: [],
  async select(table) {
    if (table === 'routes') return [{ id: 'r1', name: 'Biên Hòa - Vũng Tàu', name_ve: null }];
    if (table === 'trips') return trips;
    if (table === 'vehicles') return [{ id: 'v1', plate: '60H-194.06' }, { id: 'v2', plate: '60F-004.39' }, { id: 'v8', plate: '60F-008.56' }, { id: 'v9', plate: '60B-000.00' }];
    if (table === 'staff_members') return [{ id: 's1', full_name: 'Ngô Huỳnh Anh', position: 'lai_xe' }, { id: 's2', full_name: 'VŨ TIẾN HÙNG', position: 'lai_xe' }, { id: 's8', full_name: 'Khổng Minh Ninh', position: 'lai_xe' }];
    if (table === 'trip_crew') return [{ trip_id: 't7', staff_id: 's2' }];
    return [];
  },
  async rpc(fn, args) {
    this.calls.push({ fn, args });
    if (fn === 'import_schedule') return args.p_rows.map((r) => ({ trip_id: r.trip_id, ok: true }));
    throw new Error('không mong đợi: ' + fn);
  },
};

const r = await importNewTrips(TEXT, db, '2026-12-05');
const imp = db.calls.find((c) => c.fn === 'import_schedule');
assert.ok(imp, 'phải gọi import_schedule để điền xe/lái');
const rows = Object.fromEntries(imp.args.p_rows.map((x) => [x.trip_id, x]));
// 06:00: trống → điền xe v1 và lái s1
assert.deepEqual(rows.t6, { trip_id: 't6', vehicle_id: 'v1', driver1: 's1' });
// 07:00: đã đủ → không đụng tới
assert.equal(rows.t7, undefined);
// 08:00: xe khác → chỉ báo, không đổi
assert.equal(rows.t8, undefined);
assert.equal(r.bo_sung, 1);
assert.equal(r.da_co, 1);
assert.equal(r.moi, 0);
assert.equal(r.can_sua.length, 1);
assert.match(r.can_sua[0], /08:00.*khác xe/);
assert.equal(r.loi.length, 0);
assert.equal(db.calls.filter((c) => c.fn === 'add_extra_trip').length, 0);

// Chuyến chưa có xe nhưng đã có đúng lái: chỉ điền xe, giữ nguyên lái
const db2 = { ...db, calls: [], async select(t) { if (t === 'trip_crew') return [{ trip_id: 't6', staff_id: 's1' }, { trip_id: 't7', staff_id: 's2' }]; return db.select(t); } };
const r2 = await importNewTrips(TEXT, db2, '2026-12-05');
const row2 = db2.calls.find((c) => c.fn === 'import_schedule').args.p_rows.find((x) => x.trip_id === 't6');
assert.deepEqual(row2, { trip_id: 't6', vehicle_id: 'v1', driver1: 's1' });
assert.equal(r2.bo_sung, 1);

// Chuyến chưa có xe nhưng lái trong app khác Vexere: không điền gì, báo cần sửa tay
const db3 = { ...db, calls: [], async select(t) { if (t === 'trip_crew') return [{ trip_id: 't6', staff_id: 's8' }, { trip_id: 't7', staff_id: 's2' }]; return db.select(t); } };
const r3 = await importNewTrips(TEXT, db3, '2026-12-05');
assert.equal(db3.calls.find((c) => c.fn === 'import_schedule')?.args.p_rows.find((x) => x.trip_id === 't6'), undefined);
assert.equal(r3.bo_sung, 0);
assert.ok(r3.can_sua.some((x) => /06:00.*khác lái xe/.test(x)));
// Hủy chuyến không có trong lịch Vexere: chỉ chuyến không xe, không lái, không có vé; tuyến phải có trong lịch vừa đọc
const trips4 = [
  { id: 't6', route_id: 'r1', direction: 'di', depart_at: '2026-12-05T06:00:00+07:00', vehicle_id: null, status: 'mo' },   // có trong Vexere
  { id: 't9', route_id: 'r1', direction: 'di', depart_at: '2026-12-05T09:30:00+07:00', vehicle_id: null, status: 'mo' },   // không có trong Vexere, trống: HỦY
  { id: 't10', route_id: 'r1', direction: 'di', depart_at: '2026-12-05T11:00:00+07:00', vehicle_id: null, status: 'mo' },  // trống nhưng đã có vé: GIỮ
  { id: 't11', route_id: 'r1', direction: 'di', depart_at: '2026-12-05T12:00:00+07:00', vehicle_id: 'v1', status: 'mo' },   // có xe: GIỮ
  { id: 't12', route_id: 'r2', direction: 'di', depart_at: '2026-12-05T09:30:00+07:00', vehicle_id: null, status: 'mo' },   // tuyến không có trong lịch đọc: GIỮ
];
const db4 = {
  calls: [],
  async select(table, cols, eq) {
    if (table === 'routes') return [{ id: 'r1', name: 'Biên Hòa - Vũng Tàu', name_ve: null }, { id: 'r2', name: 'Vũng Tàu - Hố Nai', name_ve: null }];
    if (table === 'trips') return trips4;
    if (table === 'vehicles') return [{ id: 'v1', plate: '60H-194.06' }];
    if (table === 'staff_members') return [{ id: 's1', full_name: 'Ngô Huỳnh Anh', position: 'lai_xe' }];
    if (table === 'trip_crew') return [];
    if (table === 'seat_inventory') return eq.trip_id === 't10' ? [{ status: 'dat' }] : [{ status: 'huy' }];
    return [];
  },
  async rpc(fn, args) {
    this.calls.push({ fn, args });
    if (fn === 'import_schedule') return args.p_rows.map((r) => ({ trip_id: r.trip_id, ok: true }));
    if (fn === 'cancel_trip') return null;
    if (fn === 'add_extra_trip') return 'new-' + args.p_time;
    throw new Error('không mong đợi: ' + fn);
  },
};
const r4 = await importNewTrips(TEXT, db4, '2026-12-05');
const huyCalls = db4.calls.filter((c) => c.fn === 'cancel_trip').map((c) => c.args.p_trip_id);
assert.deepEqual(huyCalls, ['t9']);
assert.match(db4.calls.find((c) => c.fn === 'cancel_trip').args.p_reason, /^Không có trong lịch Vexere/);
assert.equal(r4.huy.length, 1);
assert.equal(r4.giu_ve.length, 1);
assert.equal(r4.loi.length, 0, r4.loi.join(' | '));
console.log('Đạt 4/4 ca (import)');
