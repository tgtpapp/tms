// Kiểm thử quy tắc "Vé xe rẻ (Vexere) là chuẩn" ở phần logic thuần (web/src/lib/vexereSync.ts).
// Chạy: node --test tests/unit/vexereSync.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hhmm, moveTimes, pairTimeChanges, planScheduleSync, toRpcRows, type SyncCrew, type SyncItem, type SyncTrip } from '../../src/lib/vexereSync.ts';

const NGAY = '2026-12-12';
const R1 = 'route-1';
const R2 = 'route-2';

const item = (o: Partial<SyncItem> = {}): SyncItem => ({ ngay: NGAY, tuyen: 'Biên Hòa - Vũng Tàu', gio: '16:00', bks: '60F-004.41', lai: 'Lê Nguyên Phú', cho: 16, ...o });
const trip = (o: Partial<SyncTrip> = {}): SyncTrip => ({
  id: 't1', route_id: R1, direction: 'di', service_date: NGAY,
  depart_at: `${NGAY}T16:00:00+07:00`, arrive_at: `${NGAY}T18:50:00+07:00`,
  vehicle_id: 'v1', status: 'mo', departed_at: null, edit_unlocked_at: null, ...o,
});
const crew = (o: Partial<SyncCrew> = {}): SyncCrew => ({ trip_id: 't1', role: 'lai_xe_1', staff_id: 's1', active: true, ...o });
const resolveRoute = (tuyen: string) => (tuyen === 'Biên Hòa - Vũng Tàu' ? { id: R1, dir: 'di' as const }
  : tuyen === 'Hố Nai - Vũng Tàu' ? { id: R2, dir: 'di' as const } : null);
const findVehicle = (bks: string) => ({ '60F-004.41': 'v1', '60F-007.86': 'v2' })[bks] ?? null;
const findDriver = (lai: string) => ({ 'Lê Nguyên Phú': 's1', 'Nguyễn Hữu Phước': 's2' })[lai] ?? null;
const base = { resolveRoute, findVehicle, findDriver };

test('đổi giờ không có mã chuyến ổn định: không tự ghép, không ghi dữ liệu', () => {
  const cu = trip({ depart_at: `${NGAY}T06:00:00+07:00`, arrive_at: `${NGAY}T08:50:00+07:00` });
  const plan = planScheduleSync({ ...base, items: [item({ gio: '06:30' })], trips: [cu], crew: [crew()] });
  assert.deepEqual(plan.rows, []);
  assert.equal(plan.doi_gio, 0);
  assert.match(plan.khong_khop[0]!, /chưa có chuyến này trong app/);
  assert.deepEqual(plan.scope, [R1]);
});

test('chuyến đã xuất bến lệch giờ nhưng thiếu mã ổn định: không tự sửa lịch sử', () => {
  const cu = trip({ depart_at: `${NGAY}T06:00:00+07:00`, arrive_at: `${NGAY}T08:50:00+07:00`, departed_at: `${NGAY}T06:05:00+07:00`, edit_unlocked_at: null });
  const plan = planScheduleSync({ ...base, items: [item({ gio: '06:30' })], trips: [cu], crew: [crew()] });
  assert.deepEqual(plan.rows, []);
  assert.equal(plan.doi_gio, 0);
  assert.match(plan.khong_khop[0]!, /chưa có chuyến này trong app/);
});

test('giữ vé: dời giờ chỉ gửi giờ mới, không gửi lệnh hủy chuyến / tạo chuyến', () => {
  const plan = planScheduleSync({ ...base, items: [item({ bks: '60F-007.86', lai: 'Nguyễn Hữu Phước', gio: '16:30' })], trips: [trip()], crew: [crew()] });
  const rows = toRpcRows(plan.rows);
  assert.deepEqual(Object.keys(rows[0]!).sort(), ['arrive_at', 'depart_at', 'driver1', 'trip_id', 'vehicle_id']);
  // đúng giờ, đúng xe, đúng lái ⇒ không ghi gì
  assert.deepEqual(planScheduleSync({ ...base, items: [item()], trips: [trip()], crew: [crew()] }).rows, []);
});

test('khóa giờ/tuyến/chiều trùng ở TMS: không chọn chuyến đầu tiên', () => {
  const a = trip({ id: 'a' });
  const b = trip({ id: 'b' });
  const plan = planScheduleSync({ ...base, items: [item()], trips: [a, b], crew: [crew({ trip_id: 'a' })] });
  assert.deepEqual(plan.rows, []);
  assert.match(plan.khong_khop.join(' '), /TMS có nhiều chuyến trùng khóa/);
});

test('dòng nguồn trùng khóa: không gán một chuyến cho hai dòng', () => {
  const plan = planScheduleSync({ ...base, items: [item(), item()], trips: [trip()], crew: [crew()] });
  assert.deepEqual(plan.rows, []);
  assert.match(plan.khong_khop.join(' '), /VeXeRe có dòng trùng khóa/);
});

test('xe / lái đổi theo Vexere; Vexere để trống thì giữ hiện có', () => {
  const doiXe = planScheduleSync({ ...base, items: [item({ bks: '60F-007.86', lai: 'Nguyễn Hữu Phước' })], trips: [trip()], crew: [crew()] });
  assert.equal(doiXe.rows[0]!.vehicle_id, 'v2');
  assert.equal(doiXe.rows[0]!.driver1, 's2');
  const trong = planScheduleSync({ ...base, items: [item({ bks: '', lai: '' })], trips: [trip()], crew: [crew()] });
  assert.deepEqual(trong.rows, [], 'Vexere để trống: giữ xe và lái đang có');
});

test('lệch số chuyến: KHÔNG đoán dời giờ, báo chưa có chuyến để xử lý theo đường tạo mới', () => {
  const hai = [trip({ id: 't1', depart_at: `${NGAY}T06:00:00+07:00` }), trip({ id: 't2', depart_at: `${NGAY}T07:00:00+07:00` })];
  const plan = planScheduleSync({ ...base, items: [item({ gio: '06:30' })], trips: hai, crew: [crew({ trip_id: 't1' })] });
  assert.deepEqual(plan.rows, []);
  assert.equal(plan.doi_gio, 0);
  assert.match(plan.khong_khop[0]!, /chưa có chuyến này trong app/);
});

test('nhiều chuyến cùng tuyến đổi giờ: không ghép theo thứ tự vì thiếu định danh', () => {
  const trips = [trip({ id: 'a', depart_at: `${NGAY}T06:00:00+07:00` }), trip({ id: 'b', depart_at: `${NGAY}T07:00:00+07:00` })];
  const items = [item({ gio: '07:15' }), item({ gio: '06:15' })];
  const plan = planScheduleSync({ ...base, items, trips, crew: [crew({ trip_id: 'a' }), crew({ trip_id: 'b' })] });
  assert.deepEqual(plan.rows, []);
  assert.equal(plan.doi_gio, 0);
  assert.equal(plan.khong_khop.length, 2);
});

test('lệch giờ ở nhiều ngày: không ghép chuyến nếu thiếu mã định danh', () => {
  const ngaySau = '2026-12-13';
  const items = [item({ ngay: NGAY, gio: '06:30' }), item({ ngay: ngaySau, gio: '07:30' })];
  const trips = [
    trip({ id: 'ngay-truoc', service_date: NGAY, depart_at: `${NGAY}T07:00:00+07:00`, arrive_at: `${NGAY}T09:50:00+07:00` }),
    trip({ id: 'ngay-sau', service_date: ngaySau, depart_at: `${ngaySau}T06:00:00+07:00`, arrive_at: `${ngaySau}T08:50:00+07:00` }),
  ];
  const pair = pairTimeChanges({ items, trips, resolveRoute });
  assert.equal(pair.size, 0);
});

test('cách ly tuyến: chỉ đụng chuyến của tuyến có trong lịch, gửi đúng phạm vi để gỡ xe / lái chồng giờ', () => {
  const khac = trip({ id: 'x', route_id: R2, direction: 'di', depart_at: `${NGAY}T16:00:00+07:00` });
  const plan = planScheduleSync({ ...base, items: [item({ bks: '60F-007.86', lai: 'Nguyễn Hữu Phước' })], trips: [trip(), khac], crew: [crew()] });
  assert.deepEqual(plan.scope, [R1], 'p_scope chỉ có tuyến đã đọc');
  assert.deepEqual(plan.rows.map((r) => r.trip_id), ['t1'], 'không sửa chuyến tuyến khác');
});

test('dòng không khớp tuyến: báo rõ, không tự tạo mới ở bước này', () => {
  const plan = planScheduleSync({ ...base, items: [item({ tuyen: 'Sài Gòn - Đà Lạt' })], trips: [trip()], crew: [crew()] });
  assert.deepEqual(plan.rows, []);
  assert.match(plan.khong_khop[0]!, /Sài Gòn - Đà Lạt: tuyến chưa có trong app/);
});

test('pairTimeChanges: không tự ghép khi không có khóa chuyến ổn định', () => {
  const items = [item({ gio: '16:00' }), item({ gio: '17:30' })];
  const trips = [trip({ id: 'exact', depart_at: `${NGAY}T16:00:00+07:00` }), trip({ id: 'doi', depart_at: `${NGAY}T17:00:00+07:00` })];
  const pair = pairTimeChanges({ items, trips, resolveRoute, exactTripIds: new Set(['exact']) });
  assert.equal(pair.size, 0);
});

test('moveTimes / hhmm đúng giờ Việt Nam (UTC+7), không lệch múi giờ', () => {
  assert.equal(hhmm(`${NGAY}T16:00:00+07:00`), '16:00');
  assert.equal(hhmm(`${NGAY}T09:00:00Z`), '16:00');
  const moved = moveTimes({ depart_at: `${NGAY}T23:30:00+07:00`, arrive_at: `${NGAY}T23:59:00+07:00` }, NGAY, '22:40');
  assert.equal(moved.depart_at, `${NGAY}T22:40:00+07:00`);
  assert.equal(Date.parse(moved.arrive_at) - Date.parse(moved.depart_at), 29 * 60_000);
});
