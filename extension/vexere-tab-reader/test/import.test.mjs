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
  const selectCalls = [];
  return {
    calls,
    selectCalls,
    state: { trips, crew },
    async select(table, cols, eq = {}) {
      selectCalls.push({ table, cols, eq });
      if (table === 'routes') return routes;
      if (table === 'trips') return trips.map((trip) => ({ ...trip }));
      if (table === 'vehicles') return VEHS;
      if (table === 'staff_members') return STAFF;
      if (table === 'trip_crew') {
        const tripIds = Array.isArray(eq.trip_id) ? new Set(eq.trip_id) : null;
        return crew.filter((member) => (!eq.active || member.active !== false) && (!eq.trip_id || (tripIds ? tripIds.has(member.trip_id) : member.trip_id === eq.trip_id))).map((member) => ({ ...member }));
      }
      if (table === 'seat_inventory') return (tickets[eq.trip_id] ?? []).map((status) => ({ status }));
      return [];
    },
    async rpc(fn, args) {
      calls.push({ fn, args });
      if (fn !== 'sync_vexere_day') throw new Error('không mong đợi RPC: ' + fn);
      const oldTrips = trips.map((trip) => ({ ...trip }));
      const oldCrew = crew.map((member) => ({ ...member }));
      try {
        for (const id of args.p_reopen_ids) {
          const trip = trips.find((t) => t.id === id);
          if (!trip) throw new Error('không tìm thấy chuyến mở lại');
          trip.status = 'mo';
          trip.vehicle_id = null;
          for (let i = crew.length - 1; i >= 0; i--) if (crew[i].trip_id === id) crew.splice(i, 1);
        }
        const created = [];
        const addRows = [];
        for (const add of args.p_adds) {
          const id = `new-${add.depart_time}`;
          const depart = `${args.p_service_date}T${add.depart_time}:00+07:00`;
          trips.push({
            id, route_id: add.route_id, direction: add.direction,
            depart_at: depart,
            arrive_at: new Date(Date.parse(depart) + 7200000).toISOString(),
            vehicle_id: null, status: 'mo', departed_at: null,
          });
          created.push(id);
          if (add.vehicle_id || add.driver1) addRows.push({ trip_id: id, vehicle_id: add.vehicle_id, driver1: add.driver1 });
        }
        const allRows = [...args.p_rows, ...addRows];
        if (failImportSchedule && allRows.length) throw new Error('lỗi mô phỏng xếp xe/lái; transaction rollback');
        for (const row of allRows) {
          const trip = trips.find((t) => t.id === row.trip_id);
          const originalVehicle = oldTrips.find((x) => x.id === row.trip_id)?.vehicle_id ?? null;
          if (row.vehicle_id && (tickets[row.trip_id] ?? []).some((status) => ['giu','dat','da_tt'].includes(status)) && originalVehicle !== row.vehicle_id) throw new Error('Xe mới không tương thích sơ đồ ghế của vé đang có');
        }
        // Full batch: giải phóng phân công cũ của mọi chuyến trong lô trước khi áp trạng thái cuối.
        for (const id of allRows.map((row) => row.trip_id)) {
          const trip = trips.find((t) => t.id === id);
          if (trip) trip.vehicle_id = null;
          for (let i = crew.length - 1; i >= 0; i--) if (crew[i].trip_id === id) crew.splice(i, 1);
        }
        const assignment_results = [];
        for (const row of allRows) {
          const trip = trips.find((t) => t.id === row.trip_id);
          if (!trip) throw new Error('không tìm thấy chuyến phân công');
          trip.vehicle_id = row.vehicle_id ?? null;
          if (row.depart_at) trip.depart_at = row.depart_at;
          if (row.arrive_at) trip.arrive_at = row.arrive_at;
          for (let i = crew.length - 1; i >= 0; i--) if (crew[i].trip_id === row.trip_id) crew.splice(i, 1);
          if (row.driver1) crew.push({ trip_id: row.trip_id, staff_id: row.driver1, active: true });
          assignment_results.push({ trip_id: row.trip_id, ok: true });
        }
        const cancelledIds = [...args.p_cancel_ids];
        for (const id of cancelledIds) {
          const trip = trips.find((t) => t.id === id);
          if (!trip) throw new Error('không tìm thấy chuyến hủy');
          trip.status = 'huy';
          trip.cancel_reason = 'Cập nhật trạng thái theo Vexere';
          for (const member of crew.filter((x) => x.trip_id === id)) member.active = false;
        }
        return {
          service_date: args.p_service_date,
          created_trip_ids: created,
          reopened_trip_ids: args.p_reopen_ids,
          cancelled_trip_ids: cancelledIds,
          assignment_results,
          atomic: true,
        };
      } catch (err) {
        trips.splice(0, trips.length, ...oldTrips);
        crew.splice(0, crew.length, ...oldCrew);
        throw err;
      }
    },
  };
}
const callsOf = (db, fn) => db.calls.filter((c) => c.fn === fn);
const rowOf = (db, id) => {
  const call = callsOf(db, 'sync_vexere_day')[0];
  if (!call) return undefined;
  const row = call.args.p_rows.find((r) => r.trip_id === id);
  if (row) return row;
  const add = call.args.p_adds.find((r) => `new-${r.depart_time}` === id);
  return add ? { trip_id: id, vehicle_id: add.vehicle_id, driver1: add.driver1 } : undefined;
};

// A. Chuyến trống xe và lái: điền theo Vexere; chuyến mới: thêm
{
  const db = makeDb({ trips: [T('t6', 'r1', 'di', '06:00', null)] });
  const r = await importNewTrips(TEXT, db, '2026-12-05');
  assert.deepEqual(rowOf(db, 't6'), { trip_id: 't6', vehicle_id: 'v1', driver1: 's1' });
  assert.equal(callsOf(db, 'sync_vexere_day').length, 1, 'toàn bộ thao tác ngày đi qua đúng một RPC');
  assert.equal(db.selectCalls.filter((x) => x.table === 'trip_crew').length, 2, 'tổ lái chỉ được đọc 1 lần đầu và 1 lần read-back, không N+1');
  assert.equal(callsOf(db, 'sync_vexere_day')[0].args.p_scope, undefined, 'không gỡ phân công khỏi chuyến khác/ngày khác');
  assert.equal(callsOf(db, 'sync_vexere_day')[0].args.p_rows.length, 1, 'gửi cả chuyến đã khớp, không chỉ chuyến có thay đổi');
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

// C. Có vé và nguồn đổi loại xe: fail-closed, giữ nguyên vé và phân công cũ.
{
  const db = makeDb({ trips: [T('t8', 'r1', 'di', '08:00', 'v9')], crew: [{ trip_id: 't8', staff_id: 's2' }], tickets: { t8: ['dat'] } });
  const r = await importNewTrips(TEXT, db, '2026-12-05');
  assert.ok(r.loi.length > 0, 'đổi xe có vé phải báo lỗi và rollback');
  assert.equal(db.state.trips.find((t) => t.id === 't8')?.vehicle_id, 'v9');
  assert.deepEqual(db.state.crew.find((x) => x.trip_id === 't8')?.staff_id, 's2');
  assert.deepEqual(db.selectCalls.filter((x) => x.table === 'seat_inventory').length, 0, 'không sửa hoặc xóa dữ liệu vé');
  console.log('ok - C: không đổi xe chuyến có vé, giữ nguyên dữ liệu');
}
// T. Giờ khởi hành đổi nhưng xe/lái khớp duy nhất: cập nhật giờ, giữ vé và lịch sử xuất bến.
{
  const changedTime = [
    '05/12/2026', 'Biên Hòa - Vũng Tàu', 'Chọn loại xe',
    '1 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)',
    '09:00', '60H-194.06', 'Ngô Huỳnh Anh', 'Ghế ngồi 14 chỗ',
    '21% (3 vé: 3 ĐC, 0 T.t, 11 T)',
  ].join('\n');
  const db = makeDb({
    trips: [{ ...T('t_time', 'r1', 'di', '08:00', 'v1'), departed_at: '2026-12-05T08:05:00+07:00' }],
    crew: [{ trip_id: 't_time', staff_id: 's1' }],
    tickets: { t_time: ['dat'] },
  });
  const r = await importNewTrips(changedTime, db, '2026-12-05');
  const row = rowOf(db, 't_time');
  assert.equal(row.depart_at, '2026-12-05T02:00:00.000Z');
  assert.equal(row.arrive_at, '2026-12-05T04:00:00.000Z');
  assert.equal(db.state.trips[0].departed_at, '2026-12-05T08:05:00+07:00');
  assert.equal(db.state.trips[0].status, 'mo');
  assert.equal(r.doi_gio, 1);
  assert.equal(r.loi.length, 0, r.loi.join(' | '));
  assert.equal(db.selectCalls.filter((x) => x.table === 'seat_inventory').length, 0);
  console.log('ok - T: đổi giờ theo khóa xe/lái duy nhất, giữ vé và lịch sử xuất bến');
}

// T1. Cùng xe/lái xuất hiện ở nhiều chuyến trong ngày: không ghép đổi giờ.
{
  const changedTime = [
    '05/12/2026', 'Biên Hòa - Vũng Tàu', 'Chọn loại xe',
    '1 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)',
    '09:00', '60H-194.06', 'Ngô Huỳnh Anh', 'Ghế ngồi 14 chỗ',
    '21% (3 vé: 3 ĐC, 0 T.t, 11 T)',
  ].join('\n');
  const db = makeDb({
    trips: [T('t_time1', 'r1', 'di', '07:00', 'v1'), T('t_time2', 'r1', 'di', '08:00', 'v1')],
    crew: [{ trip_id: 't_time1', staff_id: 's1' }, { trip_id: 't_time2', staff_id: 's1' }],
  });
  await assert.rejects(() => importNewTrips(changedTime, db, '2026-12-05'), /khớp 2 chuyến TMS/i);
  assert.equal(callsOf(db, 'sync_vexere_day').length, 0);
  assert.equal(db.state.trips[0].depart_at, '2026-12-05T07:00:00+07:00');
  assert.equal(db.state.trips[1].depart_at, '2026-12-05T08:00:00+07:00');
  console.log('ok - T1: nhiều ứng viên xe/lái thì BLOCKED, không ghép giờ');
}

// T2. Chuyến Hủy có vé đổi giờ và được Vexere mở lại: nhận diện bằng phân công lịch sử duy nhất.
{
  const activeAgain = [
    '05/12/2026', 'Biên Hòa - Vũng Tàu', 'Chọn loại xe',
    '1 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)',
    '09:00', '60H-194.06', 'Ngô Huỳnh Anh', 'Ghế ngồi 14 chỗ',
    '21% (3 vé: 3 ĐC, 0 T.t, 11 T)',
  ].join('\n');
  const db = makeDb({
    trips: [{ ...T('t_reopen_time', 'r1', 'di', '08:00', 'v1', 'huy'), departed_at: '2026-12-05T08:05:00+07:00' }],
    crew: [{ trip_id: 't_reopen_time', staff_id: 's1', active: false }],
    tickets: { t_reopen_time: ['dat'] },
  });
  const r = await importNewTrips(activeAgain, db, '2026-12-05');
  assert.deepEqual(callsOf(db, 'sync_vexere_day')[0]?.args.p_reopen_ids, ['t_reopen_time']);
  const row = rowOf(db, 't_reopen_time');
  assert.equal(row.depart_at, '2026-12-05T02:00:00.000Z');
  assert.equal(row.arrive_at, '2026-12-05T04:00:00.000Z');
  assert.equal(db.state.trips[0].status, 'mo');
  assert.equal(db.state.trips[0].departed_at, '2026-12-05T08:05:00+07:00');
  assert.equal(r.mo_lai, 1);
  assert.equal(r.doi_gio, 1);
  assert.equal(r.loi.length, 0, r.loi.join(' | '));
  console.log('ok - T2: mở lại và đổi giờ theo phân công lịch sử, giữ vé và departed_at');
}

// C2. Chuyến đã xuất bến: Vexere vẫn cập nhật phân công, giữ nguyên departed_at.
{
  const db = makeDb({ trips: [{ ...T('t8', 'r1', 'di', '08:00', 'v9'), departed_at: '2026-12-05T08:05:00+07:00' }], crew: [{ trip_id: 't8', staff_id: 's2' }] });
  const r = await importNewTrips(TEXT, db, '2026-12-05');
  assert.deepEqual(rowOf(db, 't8'), { trip_id: 't8', vehicle_id: 'v8', driver1: 's8' });
  assert.equal(db.state.trips[0].vehicle_id, 'v8');
  assert.equal(db.state.trips[0].departed_at, '2026-12-05T08:05:00+07:00');
  assert.equal(r.cap_nhat, 1);
  assert.equal(r.loi.length, 0, r.loi.join(' | '));
  console.log('ok - C2: cập nhật phân công chuyến đã xuất bến, không xóa lịch sử');
}

// M. Không có ID chuyến ổn định: đổi giờ phải dừng, không dời chuyến bằng suy đoán.
{
  const ONE = TEXT.split('\n').slice(0, 12).join('\n').replace('3 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)', '1 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)').replace('06:00', '06:30');
  const db = makeDb({ trips: [T('t6', 'r1', 'di', '06:00', 'v9')], crew: [{ trip_id: 't6', staff_id: 's2' }] });
  await assert.rejects(() => importNewTrips(ONE, db, '2026-12-05'), /Không xác định được danh tính chuyến/i);
  assert.equal(db.calls.length, 0);
  console.log('ok - M: không tự dời giờ khi thiếu định danh');
}

// N. Chuyến đã xuất bến cũng không được ghép bằng giờ gần nhất.
{
  const ONE = TEXT.split('\n').slice(0, 12).join('\n').replace('3 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)', '1 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)').replace('06:00', '06:30');
  const db = makeDb({ trips: [{ ...T('t6', 'r1', 'di', '06:00', 'v9'), departed_at: '2026-12-05T06:05:00+07:00' }] });
  await assert.rejects(() => importNewTrips(ONE, db, '2026-12-05'), /Không xác định được danh tính chuyến/i);
  assert.equal(db.calls.length, 0);
  console.log('ok - N: chuyến đã xuất bến không bị ghép nhầm');
}

// E. Chuyến đã hủy tự động mà Vexere lại có: mở lại, xếp xe / lái theo Vexere
{
  const db = makeDb({ trips: [T('t_h', 'r1', 'di', '07:00', null, 'huy', 'Không có trong lịch Vexere (tự hủy khi đọc lịch: không có xe, lái, chưa bán vé)')] });
  const r = await importNewTrips(TEXT, db, '2026-12-05');
  assert.deepEqual(callsOf(db, 'sync_vexere_day')[0]?.args.p_reopen_ids, ['t_h']);
  assert.deepEqual(rowOf(db, 't_h'), { trip_id: 't_h', vehicle_id: 'v2', driver1: 's2' });
  assert.equal(r.mo_lai, 1);
  console.log('ok - E: mở lại chuyến đã hủy tự động khi Vexere có lại');
}

// E2. Chuyến hủy tự động bằng lý do của bản cũ ("Không có tài xế trên lịch Vexere") cũng được mở lại khi Vexere có lại
{
  const db = makeDb({ trips: [T('t_c', 'r1', 'di', '07:00', null, 'huy', 'Không có tài xế trên lịch Vexere')] });
  await importNewTrips(TEXT, db, '2026-12-05');
  assert.deepEqual(callsOf(db, 'sync_vexere_day')[0]?.args.p_reopen_ids, ['t_c']);
  console.log('ok - E2: mở lại chuyến hủy bằng lý do bản cũ');
}

// E3. Chuyến đã xuất bến nhưng Vexere đã mở lại: giữ nguyên departed_at và cập nhật lịch nguồn.
{
  const db = makeDb({ trips: [{ ...T('t_h', 'r1', 'di', '07:00', null, 'huy'), departed_at: '2026-12-05T07:05:00+07:00' }] });
  const r = await importNewTrips(TEXT, db, '2026-12-05');
  assert.deepEqual(callsOf(db, 'sync_vexere_day')[0]?.args.p_reopen_ids, ['t_h']);
  assert.deepEqual(rowOf(db, 't_h'), { trip_id: 't_h', vehicle_id: 'v2', driver1: 's2' });
  assert.equal(db.state.trips[0].status, 'mo');
  assert.equal(db.state.trips[0].departed_at, '2026-12-05T07:05:00+07:00');
  assert.equal(r.mo_lai, 1);
  assert.equal(r.loi.length, 0, r.loi.join(' | '));
  console.log('ok - E3: mở lại theo Vexere nhưng giữ lịch sử xuất bến');
}

// F0. Trạng thái Hủy nằm sau dòng thống kê vé vẫn phải thắng cờ fin=true.
{
  const cancelledAfterSummary = [
    'Biên Hòa - Vũng Tàu', 'Ghế ngồi 14 chỗ', '-', 'Ẩn các chuyến trước',
    '1 Chuyến (0 X.Bến, 1 Hủy, 0 T.Cường)',
    '06:00', '60H-194.06', 'Ghế ngồi 14 chỗ', 'Ngô Huỳnh Anh',
    '21% (3 vé: 3 ĐC, 0 T.t, 11 T)', 'Hủy',
  ].join('\n');
  const db = makeDb({ trips: [T('t_cancel_after_summary', 'r1', 'di', '06:00', 'v1')] });
  const r = await importNewTrips(cancelledAfterSummary, db, '2026-12-05');
  assert.deepEqual(callsOf(db, 'sync_vexere_day')[0]?.args.p_cancel_ids, ['t_cancel_after_summary']);
  assert.equal(rowOf(db, 't_cancel_after_summary')?.cancel_after_assignment, true, 'dòng Hủy được cập nhật lịch trước khi soft-cancel');
  assert.equal(db.state.trips[0].status, 'huy');
  assert.equal(db.state.trips[0].vehicle_id, 'v1');
  assert.equal(db.state.crew.find((x) => x.trip_id === 't_cancel_after_summary')?.staff_id, 's1');
  assert.equal(db.state.crew.find((x) => x.trip_id === 't_cancel_after_summary')?.active, false, 'tổ lái được lưu dấu vết nhưng chuyển inactive sau Hủy');
  assert.equal(r.cap_nhat, 1, 'thay đổi phân công nguồn trước khi Hủy được thống kê');
  assert.equal(r.huy.length, 1);
  console.log('ok - F0: nhận trạng thái Hủy xuất hiện sau thống kê vé');
}

// F1. Vexere đổi giờ và Hủy cùng lúc: ghép xe/lái duy nhất, cập nhật giờ rồi soft-cancel.
{
  const cancelledAfterTimeChange = [
    'Biên Hòa - Vũng Tàu', 'Ghế ngồi 14 chỗ', '-', 'Ẩn các chuyến trước',
    '1 Chuyến (0 X.Bến, 1 Hủy, 0 T.Cường)',
    '09:00', '60H-194.06', 'Ghế ngồi 14 chỗ', 'Ngô Huỳnh Anh',
    '21% (3 vé: 3 ĐC, 0 T.t, 11 T)', 'Hủy',
  ].join('\n');
  const db = makeDb({
    trips: [{ ...T('t_huy_time', 'r1', 'di', '08:00', 'v1'), departed_at: '2026-12-05T08:05:00+07:00' }],
    crew: [{ trip_id: 't_huy_time', staff_id: 's1' }],
    tickets: { t_huy_time: ['dat'] },
  });
  const r = await importNewTrips(cancelledAfterTimeChange, db, '2026-12-05');
  assert.deepEqual(callsOf(db, 'sync_vexere_day')[0]?.args.p_cancel_ids, ['t_huy_time']);
  const row = rowOf(db, 't_huy_time');
  assert.equal(row.cancel_after_assignment, true);
  assert.equal(row.depart_at, '2026-12-05T02:00:00.000Z');
  assert.equal(row.arrive_at, '2026-12-05T04:00:00.000Z');
  assert.equal(db.state.trips[0].status, 'huy');
  assert.equal(db.state.trips[0].departed_at, '2026-12-05T08:05:00+07:00');
  assert.equal(db.state.crew.find((x) => x.trip_id === 't_huy_time')?.active, false);
  assert.equal(r.doi_gio, 1);
  assert.equal(r.huy.length, 1);
  assert.equal(r.loi.length, 0, r.loi.join(' | '));
  console.log('ok - F1: cập nhật giờ theo xe/lái duy nhất trước khi Hủy, giữ vé và departed_at');
}

// F2. Xung đột xe do snapshot Vexere được ghi đúng nguồn và trả cảnh báo, không rollback.
{
  const overlappingSource = [
    'Biên Hòa - Vũng Tàu', 'Ghế ngồi 14 chỗ', '-', 'Ẩn các chuyến trước',
    '1 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)',
    '08:00', '60H-194.06', 'Ghế ngồi 14 chỗ', 'Ngô Huỳnh Anh',
    '21% (3 vé: 3 ĐC, 0 T.t, 11 T)',
  ].join('\n');
  const db = makeDb({
    trips: [
      T('t_overlap_source', 'r1', 'di', '08:00', 'v1'),
      T('t_overlap_other', 'r1', 'di', '09:00', 'v1'),
    ],
    crew: [
      { trip_id: 't_overlap_source', staff_id: 's1', active: true },
      { trip_id: 't_overlap_other', staff_id: 's2', active: true },
    ],
  });
  const r = await importNewTrips(overlappingSource, db, '2026-12-05');
  assert.equal(r.loi.length, 0, r.loi.join(' | '));
  assert.equal(db.state.trips.find((x) => x.id === 't_overlap_source')?.vehicle_id, 'v1');
  assert.equal(db.state.trips.find((x) => x.id === 't_overlap_other')?.vehicle_id, 'v1', 'không tự sửa chuyến khác để nhường xe');
  assert.ok(r.canh_bao.some((x) => x.includes('Xe 60H-194.06 trùng giờ')), r.canh_bao.join(' | '));
  assert.ok(summarizeImport(r).includes('CẢNH BÁO vận hành'));
  console.log('ok - F2: giữ đúng phân công Vexere khi trùng xe và cảnh báo điều hành');
}

// F. Chuyến vắng khỏi snapshot không bị tự hủy dù tuyến khác có trạng thái Hủy rõ.
{
  const cancelled = ['Biên Hòa - Vũng Tàu', 'Ghế ngồi 14 chỗ', '-', 'Ẩn các chuyến trước', '2 Chuyến (0 X.Bến, 1 Hủy, 0 T.Cường)', '08:00', '60H-194.06', 'Ghế ngồi 14 chỗ', 'Ngô Huỳnh Anh', '21% (3 vé: 3 ĐC, 0 T.t, 11 T)', '07:00', 'Hủy'].join('\n');
  const db = makeDb({ trips: [T('t_x', 'r1', 'di', '11:00', 'v9'), T('t_y', 'r2', 'di', '09:30', null), T('t_match', 'r1', 'di', '08:00', 'v1')] });
  await assert.rejects(() => importNewTrips(cancelled, db, '2026-12-05'), /mã chuyến ổn định/i);
  assert.equal(callsOf(db, 'sync_vexere_day').length, 0, 'một lệnh Hủy không ghép được phải chặn toàn bộ ngày');
  assert.equal(db.state.trips.find((t) => t.id === 't_x')?.status, 'mo');
  assert.equal(db.state.trips.find((t) => t.id === 't_match')?.vehicle_id, 'v1');
  console.log('ok - F: Hủy không có định danh chính xác chặn toàn bộ snapshot, không suy đoán');
}

// F2. Snapshot một chiều không được hủy nhầm chuyến của chiều ngược lại cùng tuyến.
{
  const routes = [{ id: 'r1', name: 'Biên Hòa - Vũng Tàu', name_ve: 'Vũng Tàu - Biên Hòa' }];
  const db = makeDb({
    routes,
    trips: [T('t_di', 'r1', 'di', '06:00', 'v1'), T('t_ve', 'r1', 've', '09:00', 'v9')],
  });
  const r = await importNewTrips(TEXT, db, '2026-12-05');
  assert.deepEqual(callsOf(db, 'sync_vexere_day')[0]?.args.p_cancel_ids, []);
  assert.equal(db.state.trips.find((t) => t.id === 't_ve')?.status, 'mo');
  assert.equal(r.loi.length, 0, r.loi.join(' | '));
  console.log('ok - F2: không hủy nhầm chiều ngược lại');
}

// G. Lái xe không ánh xạ duy nhất: dừng toàn bộ ngày.
{
  const db = makeDb({ trips: [T('t6', 'r1', 'di', '06:00', 'v1')] });
  await assert.rejects(() => importNewTrips(TEXT.replace('Ngô Huỳnh Anh', 'Tài Xế Không Có'), db, '2026-12-05'), /lái xe Tài Xế Không Có chưa ánh xạ/i);
  assert.equal(db.calls.length, 0);
  console.log('ok - G: lái xe không ánh xạ chặn toàn bộ ngày');
}

// H. Đọc ngày khác hôm nay (huyChuyenCon: false): không hủy chuyến nào dù không còn trên Vexere
{
  const db = makeDb({ trips: [] });
  const r = await importNewTrips(TEXT, db, '2026-12-06', { huyChuyenCon: false });
  assert.deepEqual(callsOf(db, 'sync_vexere_day')[0]?.args.p_cancel_ids, []);
  assert.equal(r.huy.length, 0);
  assert.equal(r.khong_huy, true);
  assert.equal(r.moi, 3, 'vẫn thêm chuyến mới của ngày được đọc');
  console.log('ok - H: ngày khác hôm nay không tự hủy chuyến vắng khỏi snapshot');
}

// H1. Chuyến TMS vắng khỏi snapshot không tự hủy, kể cả khi legacy flag yêu cầu huyChuyenCon=true.
{
  const db = makeDb({ trips: [
    T('t06', 'r1', 'di', '06:00', 'v1'),
    T('t07', 'r1', 'di', '07:00', 'v2'),
    T('t08', 'r1', 'di', '08:00', 'v3'),
    T('t_extra', 'r1', 'di', '09:00', 'v9'),
  ] });
  const r = await importNewTrips(TEXT, db, '2026-12-05', { huyChuyenCon: true });
  assert.deepEqual(callsOf(db, 'sync_vexere_day')[0]?.args.p_cancel_ids, []);
  assert.equal(db.state.trips.find((t) => t.id === 't_extra')?.status, 'mo');
  assert.equal(r.huy.length, 0);
  assert.equal(r.khong_huy, true);
  console.log('ok - H1: chuyến vắng snapshot không tự Hủy dù legacy flag bật');
}

// H2. Chuyến thiếu cả xe và lái vẫn hoạt động; chỉ gỡ phân công, không đổi trạng thái.
{
  const unassigned = [
    'Biên Hòa - Vũng Tàu', 'Ghế ngồi 14 chỗ', '-', 'Ẩn các chuyến trước',
    '1 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)',
    '06:00', 'Chưa xếp xe', 'Chưa xếp lái', '0% (0 vé: 0 ĐC, 0 T.t, 15 T)',
  ].join('\n');
  const db = makeDb({ trips: [T('t6', 'r1', 'di', '06:00', 'v9'), T('t_later', 'r1', 'di', '09:00', 'v9')] });
  const r = await importNewTrips(unassigned, db, '2027-01-15', { huyChuyenCon: true });
  assert.deepEqual(callsOf(db, 'sync_vexere_day')[0]?.args.p_cancel_ids, []);
  assert.deepEqual(rowOf(db, 't6'), { trip_id: 't6', vehicle_id: null, driver1: null });
  assert.equal(db.state.trips.find((t) => t.id === 't6')?.status, 'mo');
  assert.equal(db.state.trips.find((t) => t.id === 't6')?.vehicle_id, null);
  assert.equal(db.state.trips.find((t) => t.id === 't_later')?.status, 'mo');
  assert.equal(r.huy.length, 0);
  assert.equal(r.loi.length, 0, r.loi.join(' | '));
  console.log('ok - H2: thiếu cả xe/lái chỉ gỡ phân công, không hủy chuyến');
}

// H3. Chuyến có vé vẫn cập nhật phân công trống theo Vexere; giữ nguyên vé/ghế.
{
  const unassigned = [
    'Biên Hòa - Vũng Tàu', 'Ghế ngồi 14 chỗ', '-', 'Ẩn các chuyến trước',
    '1 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)',
    '06:00', 'Chưa xếp xe', 'Chưa xếp lái', '0% (0 vé: 0 ĐC, 0 T.t, 15 T)',
  ].join('\n');
  const db = makeDb({ trips: [T('t6', 'r1', 'di', '06:00', 'v9')], crew: [{ trip_id: 't6', staff_id: 's2' }], tickets: { t6: ['dat'] } });
  const r = await importNewTrips(unassigned, db, '2027-01-15', { huyChuyenCon: true });
  assert.deepEqual(callsOf(db, 'sync_vexere_day')[0]?.args.p_cancel_ids, []);
  assert.deepEqual(rowOf(db, 't6'), { trip_id: 't6', vehicle_id: null, driver1: null });
  assert.equal(db.state.trips[0].status, 'mo');
  assert.equal(db.state.trips[0].vehicle_id, null);
  assert.equal(db.state.crew.length, 0);
  assert.deepEqual(db.selectCalls.filter((x) => x.table === 'seat_inventory').length, 0, 'không đọc/sửa/xóa dữ liệu vé trong preflight');
  assert.equal(r.huy.length, 0);
  assert.equal(r.giu_ve.length, 0);
  assert.equal(r.loi.length, 0, r.loi.join(' | '));
  console.log('ok - H3: vé giữ nguyên khi Vexere yêu cầu bỏ phân công');
}

// H4. Ô phân công trống nhưng không có nhãn xác nhận: fail-closed, không ghi.
{
  const unverified = [
    'Biên Hòa - Vũng Tàu', 'Ghế ngồi 14 chỗ', '-', 'Ẩn các chuyến trước',
    '1 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)', '06:00', '0% (0 vé: 0 ĐC, 0 T.t, 15 T)',
  ].join('\n');
  const db = makeDb({ trips: [T('t6', 'r1', 'di', '06:00', null)] });
  await assert.rejects(() => importNewTrips(unverified, db, '2026-12-05'), /chưa xác nhận/i);
  assert.equal(db.calls.length, 0);
  console.log('ok - H4: không hủy khi snapshot không xác nhận ô trống');
}
// H5. Chỉ xác nhận thiếu xe nhưng không xác nhận thiếu lái: fail-closed.
{
  const partialStatus = [
    'Biên Hòa - Vũng Tàu', 'Ghế ngồi 14 chỗ', '-', 'Ẩn các chuyến trước',
    '1 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)', '06:00', 'Chưa xếp xe', '0% (0 vé: 0 ĐC, 0 T.t, 15 T)',
  ].join('\n');
  const db = makeDb({ trips: [T('t6', 'r1', 'di', '06:00', null)] });
  await assert.rejects(() => importNewTrips(partialStatus, db, '2026-12-06', { huyChuyenCon: false }), /chưa xác nhận "Chưa xếp lái"/i);
  assert.equal(db.calls.length, 0);
  console.log('ok - H5: chỉ một trạng thái xác nhận không đủ điều kiện đồng bộ');
}
console.log('Hoàn tất nhóm kiểm thử import cơ bản.');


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
  assert.deepEqual(callsOf(db, 'sync_vexere_day')[0]?.args.p_cancel_ids, ['t6']);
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


// R2. Vexere ẩn các dòng Hủy: không có định danh chuyến thì không tự chọn/hủy chuyến TMS.
{
  const cancelledHidden = ['Biên Hòa - Vũng Tàu', 'Ghế ngồi 14 chỗ', '-', 'Ẩn các chuyến trước', '1 Chuyến (0 X.Bến, 1 Hủy, 0 T.Cường)'].join('\n');
  const db = makeDb({ trips: [T('t6', 'r1', 'di', '06:00', null)] });
  await assert.rejects(() => importNewTrips(cancelledHidden, db, '2026-12-05'), /chỉ đọc được 0 dòng Hủy/i);
  assert.equal(callsOf(db, 'sync_vexere_day').length, 0);
  assert.equal(db.state.trips[0].status, 'mo');
  console.log('ok - R2: Huy bị ẩn không định danh được thì chặn toàn bộ snapshot');
}

// U. Ghi lịch/xếp xe lỗi: không hủy chuyến cũ vì snapshot chưa được áp dụng đầy đủ.
{
  const db = makeDb({ trips: [T('t6', 'r1', 'di', '06:00', 'v9')], failImportSchedule: true });
  const r = await importNewTrips(TEXT, db, '2026-12-05');
  assert.equal(callsOf(db, 'sync_vexere_day').length, 1);
  assert.ok(r.loi.length > 0);
  assert.equal(r.moi, 0, 'thao tác tạo chuyến không được tính thành công khi transaction rollback');
  assert.equal(db.state.trips.length, 1, 'transaction lỗi phải giữ nguyên danh sách chuyến ban đầu');
  assert.equal(db.state.trips[0].vehicle_id, 'v9', 'transaction lỗi phải giữ nguyên phân công xe cũ');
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


// X. Xe không ánh xạ: dừng toàn bộ ngày trước mọi thao tác ghi.
{
  const unknownVehicle = TEXT.replace('60F-004.39', '99A-999.99');
  const db = makeDb({ trips: [T('t_old', 'r1', 'di', '11:00', 'v9')] });
  await assert.rejects(() => importNewTrips(unknownVehicle, db, '2026-12-05'), /xe 99A-999.99 chưa ánh xạ/i);
  assert.equal(db.calls.length, 0);
  console.log('ok - X: xe chưa ánh xạ chặn toàn bộ ngày');
}

// Y. Tuyến chưa ánh xạ phải chặn toàn bộ ngày trước mọi thao tác ghi.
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
  await assert.rejects(
    () => importNewTrips(mixedRoutes, db, '2026-12-05'),
    /chưa ánh xạ trong TMS/i,
  );
  assert.equal(db.calls.length, 0, 'không được đồng bộ một phần các tuyến hợp lệ');
  console.log('ok - Y: tuyến chưa ánh xạ chặn toàn bộ ngày');
}


// Z. Snapshot của ngày được gọi phải tự chứng minh đúng ngày; hỗ trợ ngày quá khứ/tương lai.
{
  const db = makeDb({ trips: [T('t6', 'r1', 'di', '06:00', null)] });
  await assert.rejects(() => importNewTrips(TEXT, db, '2027-01-15', { requireDateMatch: true }), /Không xác minh được ngày trên snapshot VeXeRe/i);
  assert.equal(db.calls.length, 0, 'không ghi khi snapshot không chứng minh được ngày yêu cầu');
  const dated = TEXT.replace('Biên Hòa - Vũng Tàu', '15/01/2027\nBiên Hòa - Vũng Tàu');
  const ok = await importNewTrips(dated, makeDb({ trips: [] }), '2027-01-15', { requireDateMatch: true, huyChuyenCon: false });
  assert.equal(ok.ngay, '2027-01-15');
  const pageVerified = await importNewTrips(TEXT, makeDb({ trips: [] }), '2027-01-15', {
    requireDateMatch: true, verifiedDate: '2027-01-15', huyChuyenCon: false,
  });
  assert.equal(pageVerified.ngay, '2027-01-15', 'ngày do tab đã xác minh được dùng khi snapshot text không chứa ô ngày');
  console.log('ok - Z: xác minh ngày bằng UI tab, kể cả snapshot text không chứa ô ngày');
}
// H6. Chỉ thiếu một phân công: cập nhật đúng trường nguồn xác nhận, không hủy chuyến.
{
  const missingVehicle = ['Biên Hòa - Vũng Tàu','Ghế ngồi 14 chỗ','-','Ẩn các chuyến trước','1 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)','06:00','Chưa xếp xe','Ghế ngồi 14 chỗ','Ngô Huỳnh Anh','0% (0 vé: 0 ĐC, 0 T.t, 15 T)'].join('\n');
  const db1 = makeDb({ trips: [T('t6','r1','di','06:00','v1')], crew: [{trip_id:'t6',staff_id:'s2'}] });
  const r1 = await importNewTrips(missingVehicle, db1, '2026-12-05');
  assert.deepEqual(rowOf(db1,'t6'), { trip_id:'t6', vehicle_id:null, driver1:'s1' });
  assert.equal(db1.state.trips[0].status,'mo');
  assert.equal(db1.state.trips[0].vehicle_id,null);
  assert.deepEqual(db1.state.crew, [{trip_id:'t6',staff_id:'s1'}]);
  assert.equal(r1.huy.length,0);
  assert.equal(r1.can_sua.length,0);

  const missingDriver = ['Biên Hòa - Vũng Tàu','Ghế ngồi 14 chỗ','-','Ẩn các chuyến trước','1 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)','06:00','60H-194.06','Ghế ngồi 14 chỗ','Chưa xếp lái','0% (0 vé: 0 ĐC, 0 T.t, 15 T)'].join('\n');
  const db2 = makeDb({ trips: [T('t6','r1','di','06:00','v1')], crew: [{trip_id:'t6',staff_id:'s1'}] });
  const r2 = await importNewTrips(missingDriver, db2, '2026-12-05');
  assert.deepEqual(rowOf(db2,'t6'), { trip_id:'t6', vehicle_id:'v1', driver1:null });
  assert.equal(db2.state.trips[0].status,'mo');
  assert.equal(db2.state.trips[0].vehicle_id,'v1');
  assert.deepEqual(db2.state.crew, []);
  assert.equal(r2.huy.length,0);
  assert.equal(r2.can_sua.length,0);
  console.log('ok - H6: thiếu xe/lái riêng được đồng bộ đúng trường, không hủy');
}

// H7. Chuyến mới chỉ có xe hoặc lái vẫn được tạo theo lịch Vexere.
{
  const missingDriver = ['Biên Hòa - Vũng Tàu','Ghế ngồi 14 chỗ','-','Ẩn các chuyến trước','1 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)','06:00','60H-194.06','Ghế ngồi 14 chỗ','Chưa xếp lái','0% (0 vé: 0 ĐC, 0 T.t, 15 T)'].join('\n');
  const db = makeDb({ trips: [] });
  const r = await importNewTrips(missingDriver, db, '2026-12-05');
  const args = callsOf(db,'sync_vexere_day')[0]?.args;
  assert.equal(db.state.trips.length,1);
  assert.deepEqual(args?.p_adds[0], { route_id:'r1', direction:'di', depart_time:'06:00', vehicle_id:'v1', driver1:null, note:null });
  assert.deepEqual(args?.p_cancel_ids,[]);
  assert.equal(r.moi,1);
  assert.equal(r.huy.length,0);
  assert.equal(r.can_sua.length,0);
  console.log('ok - H7: chuyến mới thiếu một phân công vẫn được tạo');
}

// H8. Mỗi chuyến có phân công trong snapshot đều được gửi trong batch, kể cả không đổi.
{
  const db = makeDb({ trips: [T('t6','r1','di','06:00','v1'),T('t7','r1','di','07:00','v2'),T('t8','r1','di','08:00','v8')], crew: [{trip_id:'t6',staff_id:'s1'},{trip_id:'t7',staff_id:'s2'},{trip_id:'t8',staff_id:'s8'}] });
  const r = await importNewTrips(TEXT, db, '2026-12-05');
  const rows = callsOf(db,'sync_vexere_day')[0].args.p_rows;
  assert.deepEqual(rows.map((x)=>x.trip_id).sort(),['t6','t7','t8']);
  assert.equal(r.loi.length,0,r.loi.join(' | '));
  console.log('ok - H8: gửi toàn bộ batch để giải phóng rồi áp phân công cuối');
}
// H9. Gọi đồng bộ lặp lại cùng snapshot không tạo chuyến trùng và không báo cập nhật giả.
{
  const db = makeDb({ trips: [T('t6','r1','di','06:00','v1')], crew: [{trip_id:'t6',staff_id:'s1'}] });
  await importNewTrips(TEXT, db, '2026-12-05');
  const r2 = await importNewTrips(TEXT, db, '2026-12-05');
  assert.equal(r2.moi,0);
  assert.equal(r2.da_co,3);
  assert.equal(r2.bo_sung,0);
  assert.equal(r2.cap_nhat,0);
  assert.equal(db.state.trips.length,3);
  assert.equal(r2.loi.length,0,r2.loi.join(' | '));
  console.log('ok - H9: lặp lại cùng snapshot idempotent, không tạo trùng');
}

// H10. Đồng bộ lặp lại chuyến chỉ thiếu lái cập nhật đúng phân công và idempotent.
{
  const missingDriver = ['Biên Hòa - Vũng Tàu','Ghế ngồi 14 chỗ','-','Ẩn các chuyến trước','1 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)','06:00','60H-194.06','Ghế ngồi 14 chỗ','Chưa xếp lái','0% (0 vé: 0 ĐC, 0 T.t, 15 T)'].join('\n');
  const db = makeDb({ trips: [T('t6','r1','di','06:00','v1')], crew: [{trip_id:'t6',staff_id:'s1'}] });
  const first = await importNewTrips(missingDriver, db, '2026-12-05');
  assert.equal(first.huy.length,0);
  assert.equal(first.can_sua.length,0);
  assert.deepEqual(rowOf(db,'t6'), { trip_id:'t6', vehicle_id:'v1', driver1:null });
  const second = await importNewTrips(missingDriver, db, '2026-12-05');
  assert.equal(second.huy.length,0);
  assert.equal(db.state.trips.length,1);
  assert.equal(db.state.trips[0].status,'mo');
  assert.equal(second.can_sua.length,0);
  assert.equal(second.da_co,1);
  assert.equal(second.loi.length,0,second.loi.join(' | '));
  console.log('ok - H10: lặp lại chuyến thiếu riêng lái vẫn đồng bộ idempotent');
}

// H11. Chuyến chỉ thiếu lái được cập nhật và không bị coi là chuyến dư khi có chuyến mới cùng tuyến.
{
  const snapshot = ['Biên Hòa - Vũng Tàu','Ghế ngồi 14 chỗ','-','Ẩn các chuyến trước','2 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)',
    '06:00','60H-194.06','Ghế ngồi 14 chỗ','Chưa xếp lái','0% (0 vé: 0 ĐC, 0 T.t, 15 T)',
    '07:00','60F-004.39','Ghế ngồi 14 chỗ','VŨ TIẾN HÙNG','0% (0 vé: 0 ĐC, 0 T.t, 15 T)'].join('\n');
  const db = makeDb({ trips: [T('t6','r1','di','06:00','v1')], crew: [{trip_id:'t6',staff_id:'s1'}] });
  const result = await importNewTrips(snapshot, db, '2026-12-05');
  const args = callsOf(db, 'sync_vexere_day')[0].args;
  assert.deepEqual(args.p_cancel_ids, []);
  assert.equal(args.p_adds.length, 1);
  assert.equal(args.p_adds[0].depart_time, '07:00');
  assert.equal(result.loi.length, 0, result.loi.join(' | '));
  assert.equal(result.can_sua.length, 0);
  assert.deepEqual(rowOf(db,'t6'), { trip_id:'t6', vehicle_id:'v1', driver1:null });
  assert.equal(db.state.trips.find(t => t.id === 't6').status, 'mo');
  assert.equal(db.state.trips.find(t => t.id === 'new-07:00').status, 'mo');
  console.log('ok - H11: chuyến thiếu một phân công được giữ, chuyến mới vẫn được thêm');
}

// H12. Mất phản hồi sau commit không được báo rằng giao dịch đã rollback.
{
  const db = makeDb({ trips: [] });
  const commit = db.rpc.bind(db);
  db.rpc = async (...args) => { await commit(...args); throw new Error('mất kết nối sau khi ghi'); };
  const result = await importNewTrips(TEXT, db, '2026-12-05');
  assert.equal(db.state.trips.length, 3, 'DB giả đã commit trước khi kết nối mất');
  assert.match(result.loi.join(' '), /có thể đã được ghi/);
  assert.doesNotMatch(result.loi.join(' '), /phải được rollback/);
  console.log('ok - H12: mất phản hồi sau commit báo trạng thái chưa chắc chắn');
}

// H13. SQLSTATE từ CSDL xác nhận transaction đã rollback: không báo thêm lỗi đối chiếu thứ cấp.
{
  const db = makeDb({ trips: [T('t6', 'r1', 'di', '06:00', 'v9')] });
  db.rpc = async () => {
    const error = new Error('Xếp xe/lái thất bại; rollback toàn bộ ngày');
    error.code = '23514';
    throw error;
  };
  const result = await importNewTrips(TEXT, db, '2026-12-05');
  assert.equal(result.loi.length, 1, 'chỉ báo lỗi RPC có rollback rõ ràng');
  assert.match(result.loi[0], /SQLSTATE 23514/);
  assert.doesNotMatch(result.loi.join(' '), /Đối chiếu lại sau đồng bộ/);
  assert.equal(db.state.trips[0].vehicle_id, 'v9', 'dữ liệu cũ giữ nguyên sau rollback');
  console.log('ok - H13: SQLSTATE rollback không tạo danh sách sai lệch thứ cấp');
}
