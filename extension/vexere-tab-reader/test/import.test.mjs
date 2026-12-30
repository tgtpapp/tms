// Kiểm thử importNewTrips (lib/tabImport.js) với DB giả. Chạy: node --experimental-default-type=module test/import.test.mjs
import assert from 'node:assert/strict';
const { importNewTrips } = await import(new URL('../lib/tabImport.js', import.meta.url));

const TEXT = [
  'Biên Hòa - Vũng Tàu', 'Ghế ngồi 14 chỗ', '-', 'Ẩn các chuyến trước', '3 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)',
  '06:00', '60H-194.06', 'Ghế ngồi 14 chỗ', 'Ngô Huỳnh Anh', '21% (3 vé: 3 ĐC, 0 T.t, 11 T)', 'Đã xuất bến', 'AUTO',
  '07:00', '60F-004.39', 'Ghế ngồi 14 chỗ', 'VŨ TIẾN HÙNG', '57% (8 vé: 8 ĐC, 0 T.t, 6 T)', 'Đã xuất bến', 'AUTO',
  '08:00', '60F-008.56', 'Ghế ngồi 28 chỗ', 'Khổng Minh Ninh', '50% (14 vé: 14 ĐC, 0 T.t, 14 T)', 'Đã xuất bến', 'AUTO',
].join('\n');

const ONE_07 = TEXT.split('\n').slice(0, 5).concat(TEXT.split('\n').slice(12, 18)).join('\n').replace('3 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)', '1 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)');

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
        return crew.filter((member) => !eq.trip_id || (tripIds ? tripIds.has(member.trip_id) : member.trip_id === eq.trip_id)).map((member) => ({ ...member }));
      }
      if (table === 'seat_inventory') return (tickets[eq.trip_id] ?? []).map((status) => ({ status }));
      return [];
    },
    async rpc(fn, args) {
      calls.push({ fn, args });
      if (fn !== 'sync_vexere_day_scoped') throw new Error('không mong đợi RPC: ' + fn);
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
        const createdUnassigned = [];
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
          addRows.push({ trip_id: id, vehicle_id: add.vehicle_id ?? null, driver1: add.driver1 ?? null });
        }
        const allRows = [...args.p_rows, ...addRows];
        if (failImportSchedule && allRows.length) throw new Error('lỗi mô phỏng xếp xe/lái; transaction rollback');
        // Full batch: giải phóng phân công cũ của mọi chuyến trong lô trước khi áp trạng thái cuối.
        for (const id of [...allRows.map((row) => row.trip_id), ...args.p_cancel_ids]) {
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
          if (row.driver1) crew.push({ trip_id: row.trip_id, staff_id: row.driver1, role: 'lai_xe_1' });
          assignment_results.push({ trip_id: row.trip_id, ok: true });
        }
        const cancelledIds = [...args.p_cancel_ids];
        for (const id of cancelledIds) {
          const trip = trips.find((t) => t.id === id);
          if (!trip) throw new Error('không tìm thấy chuyến hủy');
          trip.status = 'huy';
          trip.vehicle_id = null;
          trip.cancel_reason = 'Không có trong lịch Vexere (thiếu xe hoặc lái; đồng bộ nguồn chuẩn)';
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
  const call = callsOf(db, 'sync_vexere_day_scoped')[0];
  if (!call) return undefined;
  const row = call.args.p_rows.find((r) => r.trip_id === id);
  if (row) return { trip_id: row.trip_id, vehicle_id: row.vehicle_id, driver1: row.driver1 };
  const add = call.args.p_adds.find((r) => `new-${r.depart_time}` === id);
  return add ? { trip_id: id, vehicle_id: add.vehicle_id, driver1: add.driver1 } : undefined;
};

// A. Chuyến trống xe và lái: điền theo Vexere; chuyến mới: thêm
{
  const db = makeDb({ trips: [T('t6', 'r1', 'di', '06:00', null)] });
  const r = await importNewTrips(TEXT, db, '2026-12-05');
  assert.deepEqual(rowOf(db, 't6'), { trip_id: 't6', vehicle_id: 'v1', driver1: 's1' });
  assert.equal(callsOf(db, 'sync_vexere_day_scoped').length, 1, 'toàn bộ thao tác ngày đi qua đúng một RPC');
  assert.equal(db.selectCalls.filter((x) => x.table === 'trip_crew').length, 2, 'tổ lái chỉ được đọc 1 lần đầu và 1 lần read-back, không N+1');
  assert.deepEqual(callsOf(db, 'sync_vexere_day_scoped')[0].args.p_scope, [{ route_id: 'r1', direction: 'di' }, { route_id: 'r1', direction: 've' }], 'gửi đúng phạm vi tuyến/chiều đã đọc từ snapshot');
  assert.equal(callsOf(db, 'sync_vexere_day_scoped')[0].args.p_rows.length, 1, 'gửi cả chuyến đã khớp, không chỉ chuyến có thay đổi');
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

// C. Có vé: áp xe/lái theo Vexere nhưng không thay đổi bản ghi vé.
{
  const db = makeDb({ trips: [T('t8', 'r1', 'di', '08:00', 'v9')], crew: [{ trip_id: 't8', staff_id: 's2' }], tickets: { t8: ['dat'] } });
  const r = await importNewTrips(TEXT, db, '2026-12-05');
  assert.equal(r.loi.length, 0, r.loi.join(' | '));
  assert.equal(db.state.trips.find((t) => t.id === 't8')?.vehicle_id, 'v8');
  assert.deepEqual(db.state.crew.find((x) => x.trip_id === 't8')?.staff_id, 's8');
  assert.deepEqual(db.selectCalls.filter((x) => x.table === 'seat_inventory').length, 0, 'không sửa hoặc xóa dữ liệu vé');
  console.log('ok - C: cập nhật xe/lái theo nguồn và giữ nguyên vé');
}
// C2. Chuyến đã xuất bến: vẫn áp phân công nguồn, giữ nguyên dấu vết xuất bến.
{
  const db = makeDb({ trips: [{ ...T('t8', 'r1', 'di', '08:00', 'v9'), departed_at: '2026-12-05T08:05:00+07:00' }], crew: [{ trip_id: 't8', staff_id: 's2' }] });
  const r = await importNewTrips(TEXT, db, '2026-12-05');
  assert.deepEqual(rowOf(db, 't8'), { trip_id: 't8', vehicle_id: 'v8', driver1: 's8' });
  assert.equal(db.state.trips.find((t) => t.id === 't8')?.vehicle_id, 'v8');
  assert.deepEqual(db.state.crew.find((x) => x.trip_id === 't8')?.staff_id, 's8');
  assert.equal(db.state.trips.find((t) => t.id === 't8')?.departed_at, '2026-12-05T08:05:00+07:00');
  assert.equal(r.loi.length, 0);
  console.log('ok - C2: áp nguồn cho chuyến đã xuất bến, giữ lịch sử');
}
// M. Một chuyến cũ và một chuyến nguồn lệch giờ trong cùng tuyến/chiều: ghép duy nhất.
{
  const ONE = TEXT.split('\n').slice(0, 12).join('\n').replace('3 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)', '1 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)').replace('06:00', '06:30');
  const db = makeDb({ trips: [T('t6', 'r1', 'di', '06:00', 'v9')], crew: [{ trip_id: 't6', staff_id: 's2' }] });
  const r = await importNewTrips(ONE, db, '2026-12-05');
  const row = rowOf(db, 't6');
  assert.equal(new Date(db.state.trips[0].depart_at).toLocaleTimeString('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', hour12: false }), '06:30', 'giờ chuyến phải cập nhật theo snapshot Vexere');
  assert.equal(db.state.trips.length, 1, 'không tạo chuyến trùng');
  assert.equal(db.state.trips[0].id, 't6', 'giữ trip_id cũ');
  assert.equal(r.doi_gio, 1);
  assert.equal(r.loi.length, 0, r.loi.join(' | '));
  console.log('ok - M: cập nhật giờ khi ghép duy nhất');
}

// N. Chuyến đã xuất bến vẫn được cập nhật giờ theo Vexere khi ghép duy nhất.
{
  const ONE = TEXT.split('\n').slice(0, 12).join('\n').replace('3 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)', '1 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)').replace('06:00', '06:30');
  const db = makeDb({ trips: [{ ...T('t6', 'r1', 'di', '06:00', 'v9'), departed_at: '2026-12-05T06:05:00+07:00' }] });
  const r = await importNewTrips(ONE, db, '2026-12-05');
  assert.equal(new Date(db.state.trips[0].depart_at).toLocaleTimeString('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', hour12: false }), '06:30', 'giờ chuyến đã xuất bến phải cập nhật theo snapshot Vexere');
  assert.equal(db.state.trips[0].departed_at, '2026-12-05T06:05:00+07:00');
  assert.equal(r.loi.length, 0);
  console.log('ok - N: cập nhật giờ chuyến đã xuất bến, giữ nguyên lịch sử');
}

// E. Chuyến đã hủy tự động mà Vexere lại có: mở lại, xếp xe / lái theo Vexere
{
  const db = makeDb({ trips: [T('t_h', 'r1', 'di', '07:00', null, 'huy', 'Không có trong lịch Vexere (tự hủy khi đọc lịch: không có xe, lái, chưa bán vé)')] });
  const r = await importNewTrips(ONE_07, db, '2026-12-05');
  assert.deepEqual(callsOf(db, 'sync_vexere_day_scoped')[0]?.args.p_reopen_ids, ['t_h']);
  assert.deepEqual(rowOf(db, 't_h'), { trip_id: 't_h', vehicle_id: 'v2', driver1: 's2' });
  assert.equal(r.mo_lai, 1);
  console.log('ok - E: mở lại chuyến đã hủy tự động khi Vexere có lại');
}

// E2. Chuyến hủy tự động bằng lý do của bản cũ ("Không có tài xế trên lịch Vexere") cũng được mở lại khi Vexere có lại
{
  const db = makeDb({ trips: [T('t_c', 'r1', 'di', '07:00', null, 'huy', 'Không có tài xế trên lịch Vexere')] });
  await importNewTrips(ONE_07, db, '2026-12-05');
  assert.deepEqual(callsOf(db, 'sync_vexere_day_scoped')[0]?.args.p_reopen_ids, ['t_c']);
  console.log('ok - E2: mở lại chuyến hủy bằng lý do bản cũ');
}

// E3. Chuyến đã xuất bến nhưng Vexere có lại: mở lại theo nguồn, giữ departed_at.
{
  const db = makeDb({ trips: [{ ...T('t_h', 'r1', 'di', '07:00', null, 'huy'), departed_at: '2026-12-05T07:05:00+07:00' }] });
  const r = await importNewTrips(ONE_07, db, '2026-12-05');
  assert.deepEqual(callsOf(db, 'sync_vexere_day_scoped')[0]?.args.p_reopen_ids, ['t_h']);
  assert.equal(db.state.trips[0].status, 'mo');
  assert.equal(db.state.trips[0].departed_at, '2026-12-05T07:05:00+07:00');
  assert.equal(r.loi.length, 0);
  console.log('ok - E3: mở lại theo Vexere và giữ lịch sử xuất bến');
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
  assert.deepEqual(callsOf(db, 'sync_vexere_day_scoped')[0]?.args.p_cancel_ids, ['t_cancel_after_summary']);
  assert.equal(db.state.trips[0].status, 'huy');
  assert.equal(r.huy.length, 1);
  console.log('ok - F0: nhận trạng thái Hủy xuất hiện sau thống kê vé');
}

// F0-Future. Hủy rõ ràng từ Vexere vẫn được áp dụng cho ngày tương lai.
{
  const cancelled = [
    'Biên Hòa - Vũng Tàu', 'Ghế ngồi 14 chỗ', '-', 'Ẩn các chuyến trước',
    '1 Chuyến (0 X.Bến, 1 Hủy, 0 T.Cường)',
    '06:00', '60H-194.06', 'Ghế ngồi 14 chỗ', 'Ngô Huỳnh Anh',
    '21% (3 vé: 3 ĐC, 0 T.t, 11 T)', 'Hủy',
  ].join('\n');
  const db = makeDb({ trips: [T('t_future_cancel', 'r1', 'di', '06:00', 'v1')] });
  const future = new Date(Date.now() + 86400000).toLocaleDateString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' });
  const result = await importNewTrips(cancelled, db, future, { huyChuyenCon: false });
  assert.deepEqual(callsOf(db,'sync_vexere_day_scoped')[0]?.args.p_cancel_ids, ['t_future_cancel']);
  assert.equal(db.state.trips[0].status,'huy');
  assert.equal(result.huy.length,1);
  console.log('ok - F0-Future: áp dụng trạng thái Hủy tường minh cho ngày tương lai');
}

// F. Chuyến TMS dư chỉ được hủy khi snapshot tuyến đã đầy đủ và không có chuyến mới chưa định danh.
{
  const cancelled = ['Biên Hòa - Vũng Tàu', 'Ghế ngồi 14 chỗ', '-', 'Ẩn các chuyến trước', '2 Chuyến (0 X.Bến, 1 Hủy, 0 T.Cường)', '08:00', '60H-194.06', 'Ghế ngồi 14 chỗ', 'Ngô Huỳnh Anh', '21% (3 vé: 3 ĐC, 0 T.t, 11 T)', '07:00', 'Hủy'].join('\n');
  const db = makeDb({ trips: [T('t_x', 'r1', 'di', '11:00', 'v9'), T('t_y', 'r2', 'di', '09:30', null), T('t_match', 'r1', 'di', '08:00', 'v1')] });
  const r = await importNewTrips(cancelled, db, '2026-12-05');
  assert.deepEqual(callsOf(db, 'sync_vexere_day_scoped')[0]?.args.p_cancel_ids, ['t_x']);
  assert.equal(r.huy.length, 1);
  console.log('ok - F: chỉ hủy chuyến dư thuộc tuyến đã xác minh');
}

// F2. Snapshot một chiều không được hủy nhầm chuyến của chiều ngược lại cùng tuyến.
{
  const routes = [{ id: 'r1', name: 'Biên Hòa - Vũng Tàu', name_ve: 'Vũng Tàu - Biên Hòa' }];
  const db = makeDb({
    routes,
    trips: [T('t_di', 'r1', 'di', '06:00', 'v1'), T('t_ve', 'r1', 've', '09:00', 'v9')],
  });
  const r = await importNewTrips(TEXT, db, '2026-12-05');
  assert.deepEqual(callsOf(db, 'sync_vexere_day_scoped')[0]?.args.p_cancel_ids, []);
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
  assert.deepEqual(callsOf(db, 'sync_vexere_day_scoped')[0]?.args.p_cancel_ids, []);
  assert.equal(r.huy.length, 0);
  assert.equal(r.khong_huy, true);
  assert.equal(r.moi, 3, 'vẫn thêm chuyến mới của ngày được đọc');
  console.log('ok - H: ngày khác hôm nay không tự hủy chuyến vắng khỏi snapshot');
}

// H2. Ngày tương lai: áp NULL xe/lái cho chuyến được nguồn hiển thị; không hủy chuyến vắng khỏi snapshot.
{
  const unassigned = [
    'Biên Hòa - Vũng Tàu', 'Ghế ngồi 14 chỗ', '-', 'Ẩn các chuyến trước',
    '1 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)',
    '06:00', 'Chưa xếp xe', 'Chưa xếp lái', '0% (0 vé: 0 ĐC, 0 T.t, 15 T)',
  ].join('\n');
  const db = makeDb({ trips: [T('t6', 'r1', 'di', '06:00', 'v9') , T('t_later', 'r1', 'di', '09:00', 'v9')], crew: [{trip_id:'t6',staff_id:'s1'}] });
  const ngayTuongLai = new Date(Date.now() + 86400000).toLocaleDateString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' });
  const r = await importNewTrips(unassigned, db, ngayTuongLai, { huyChuyenCon: true });
  assert.deepEqual(callsOf(db, 'sync_vexere_day_scoped')[0]?.args.p_cancel_ids, []);
  assert.deepEqual(rowOf(db,'t6'), {trip_id:'t6',vehicle_id:null,driver1:null});
  assert.equal(db.state.trips.find((t) => t.id === 't6')?.status, 'mo');
  assert.equal(db.state.trips.find((t) => t.id === 't_later')?.status, 'mo', 'không hủy chuyến vắng khỏi snapshot ngày tương lai');
  assert.equal(r.loi.length, 0, r.loi.join(' | '));
  console.log('ok - H2: áp phân công NULL từ Vexere và không hủy chuyến vắng của ngày tương lai');
}

// H3. Chuyến Vexere thiếu xe/lái nhưng có vé: gỡ phân công cũ, giữ nguyên vé.
{
  const unassigned = [
    'Biên Hòa - Vũng Tàu', 'Ghế ngồi 14 chỗ', '-', 'Ẩn các chuyến trước',
    '1 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)',
    '06:00', 'Chưa xếp xe', 'Chưa xếp lái', '0% (0 vé: 0 ĐC, 0 T.t, 15 T)',
  ].join('\n');
  const db = makeDb({
    trips: [T('t6', 'r1', 'di', '06:00', 'v9')],
    crew: [{ trip_id: 't6', staff_id: 's2' }],
    tickets: { t6: ['dat'] },
  });
  const ngayTuongLai = new Date(Date.now() + 86400000).toLocaleDateString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' });
  const r = await importNewTrips(unassigned, db, ngayTuongLai, { huyChuyenCon: true });
  assert.deepEqual(callsOf(db, 'sync_vexere_day_scoped')[0]?.args.p_cancel_ids, []);
  assert.equal(db.state.trips[0].status, 'mo');
  assert.equal(db.state.trips[0].vehicle_id, null, 'xe cũ được gỡ theo NULL nguồn');
  assert.deepEqual(db.state.crew, [], 'lái cũ được gỡ theo NULL nguồn');
  assert.equal(r.giu_ve.length, 0);
  assert.equal(r.huy.length, 0);
  assert.equal(db.selectCalls.filter((x) => x.table === 'seat_inventory').length, 0, 'không đọc/sửa/xóa vé');
  console.log('ok - H3: gỡ phân công theo nguồn nhưng bảo toàn vé');
}
// H4. Ô phân công trống trong snapshot Vexere là NULL nguồn, không giữ giá trị TMS.
{
  const unverified = [
    'Biên Hòa - Vũng Tàu', 'Ghế ngồi 14 chỗ', '-', 'Ẩn các chuyến trước',
    '1 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)', '06:00', '0% (0 vé: 0 ĐC, 0 T.t, 15 T)',
  ].join('\n');
  const db = makeDb({ trips: [T('t6', 'r1', 'di', '06:00', 'v9')], crew:[{trip_id:'t6',staff_id:'s2'}] });
  const r = await importNewTrips(unverified, db, '2026-12-05');
  assert.deepEqual(rowOf(db,'t6'), {trip_id:'t6',vehicle_id:null,driver1:null});
  assert.equal(db.state.trips[0].vehicle_id, null);
  assert.deepEqual(db.state.crew, []);
  assert.equal(r.loi.length,0);
  console.log('ok - H4: áp NULL theo snapshot Vexere');
}
// H5. Chỉ thiếu một trường phân công: áp đúng NULL/giá trị còn lại từ nguồn.
{
  const partialStatus = [
    'Biên Hòa - Vũng Tàu', 'Ghế ngồi 14 chỗ', '-', 'Ẩn các chuyến trước',
    '1 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)', '06:00', 'Chưa xếp xe', 'Ghế ngồi 14 chỗ', 'Ngô Huỳnh Anh', '0% (0 vé: 0 ĐC, 0 T.t, 15 T)',
  ].join('\n');
  const db = makeDb({ trips: [T('t6', 'r1', 'di', '06:00', 'v9')], crew:[{trip_id:'t6',staff_id:'s2'}] });
  const r = await importNewTrips(partialStatus, db, '2026-12-06', { huyChuyenCon: false });
  assert.deepEqual(rowOf(db,'t6'), {trip_id:'t6',vehicle_id:null,driver1:'s1'});
  assert.equal(db.state.trips[0].vehicle_id,null);
  assert.deepEqual(db.state.crew,[{trip_id:'t6',staff_id:'s1',role:'lai_xe_1'}]);
  assert.equal(r.loi.length,0);
  console.log('ok - H5: áp riêng NULL xe, giữ đúng lái nguồn');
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
  assert.deepEqual(callsOf(db, 'sync_vexere_day_scoped')[0]?.args.p_cancel_ids, ['t6']);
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
  assert.deepEqual(callsOf(db, 'sync_vexere_day_scoped')[0]?.args.p_cancel_ids, ['t6']);
  assert.equal(r.huy.length, 1);
  console.log('ok - R2: xử lý chuyến hủy bị Vexere ẩn khỏi bảng');
}


// U. Ghi lịch/xếp xe lỗi: không hủy chuyến cũ vì snapshot chưa được áp dụng đầy đủ.
{
  const db = makeDb({ trips: [T('t6', 'r1', 'di', '06:00', 'v9')], failImportSchedule: true });
  const r = await importNewTrips(TEXT, db, '2026-12-05');
  assert.equal(callsOf(db, 'sync_vexere_day_scoped').length, 1);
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
// H6. Chỉ thiếu xe HOẶC chỉ thiếu lái: áp chính xác trường NULL của Vexere.
{
  const missingVehicle = ['Biên Hòa - Vũng Tàu','Ghế ngồi 14 chỗ','-','Ẩn các chuyến trước','1 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)','06:00','Chưa xếp xe','Ghế ngồi 14 chỗ','Ngô Huỳnh Anh','0% (0 vé: 0 ĐC, 0 T.t, 15 T)'].join('\n');
  const db1 = makeDb({ trips: [T('t6','r1','di','06:00','v1')], crew: [{trip_id:'t6',staff_id:'s2'}] });
  const r1 = await importNewTrips(missingVehicle, db1, '2026-12-05');
  assert.deepEqual(rowOf(db1,'t6'), {trip_id:'t6',vehicle_id:null,driver1:'s1'});
  assert.equal(db1.state.trips[0].status,'mo');
  assert.equal(db1.state.trips[0].vehicle_id,null);
  assert.deepEqual(db1.state.crew, [{trip_id:'t6',staff_id:'s1',role:'lai_xe_1'}]);
  assert.equal(r1.loi.length,0);

  const missingDriver = ['Biên Hòa - Vũng Tàu','Ghế ngồi 14 chỗ','-','Ẩn các chuyến trước','1 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)','06:00','60H-194.06','Ghế ngồi 14 chỗ','Chưa xếp lái','0% (0 vé: 0 ĐC, 0 T.t, 15 T)'].join('\n');
  const db2 = makeDb({ trips: [T('t6','r1','di','06:00','v1')], crew: [{trip_id:'t6',staff_id:'s1'}] });
  const r2 = await importNewTrips(missingDriver, db2, '2026-12-05');
  assert.deepEqual(rowOf(db2,'t6'), {trip_id:'t6',vehicle_id:'v1',driver1:null});
  assert.equal(db2.state.trips[0].vehicle_id,'v1');
  assert.deepEqual(db2.state.crew, []);
  assert.equal(r2.loi.length,0);
  console.log('ok - H6: áp chính xác phân công NULL/giá trị có từ Vexere');
}

// H7. Chuyến mới chỉ thiếu một phân công vẫn được tạo theo nguồn, không tự đặt phân công còn thiếu.
{
  const missingDriver = ['Biên Hòa - Vũng Tàu','Ghế ngồi 14 chỗ','-','Ẩn các chuyến trước','1 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)','06:00','60H-194.06','Ghế ngồi 14 chỗ','Chưa xếp lái','0% (0 vé: 0 ĐC, 0 T.t, 15 T)'].join('\n');
  const db = makeDb({ trips: [] });
  const r = await importNewTrips(missingDriver, db, '2026-12-05');
  const args = callsOf(db,'sync_vexere_day_scoped')[0]?.args;
  assert.equal(db.state.trips.length,1);
  assert.equal(args?.p_adds.length,1);
  assert.equal(args?.p_adds[0].vehicle_id,'v1');
  assert.equal(args?.p_adds[0].driver1,null);
  assert.deepEqual(args?.p_cancel_ids,[]);
  assert.equal(r.moi,1);
  assert.equal(r.loi.length,0);
  console.log('ok - H7: tạo chuyến mới với phân công đúng như nguồn Vexere');
}

// H8. Mỗi chuyến có phân công trong snapshot đều được gửi trong batch, kể cả không đổi.
{
  const db = makeDb({ trips: [T('t6','r1','di','06:00','v1'),T('t7','r1','di','07:00','v2'),T('t8','r1','di','08:00','v8')], crew: [{trip_id:'t6',staff_id:'s1'},{trip_id:'t7',staff_id:'s2'},{trip_id:'t8',staff_id:'s8'}] });
  const r = await importNewTrips(TEXT, db, '2026-12-05');
  const rows = callsOf(db,'sync_vexere_day_scoped')[0].args.p_rows;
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

// H10. Đồng bộ lặp lại phân công NULL là idempotent, không khôi phục phân công TMS cũ.
{
  const missingDriver = ['Biên Hòa - Vũng Tàu','Ghế ngồi 14 chỗ','-','Ẩn các chuyến trước','1 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)','06:00','60H-194.06','Ghế ngồi 14 chỗ','Chưa xếp lái','0% (0 vé: 0 ĐC, 0 T.t, 15 T)'].join('\n');
  const db = makeDb({ trips: [T('t6','r1','di','06:00','v1')], crew: [{trip_id:'t6',staff_id:'s1'}] });
  await importNewTrips(missingDriver, db, '2026-12-05');
  const second = await importNewTrips(missingDriver, db, '2026-12-05');
  assert.equal(db.state.trips.length,1);
  assert.equal(db.state.trips[0].status,'mo');
  assert.equal(db.state.trips[0].vehicle_id,'v1');
  assert.deepEqual(db.state.crew,[]);
  assert.equal(second.loi.length,0,second.loi.join(' | '));
  console.log('ok - H10: lặp lại NULL assignment không phục hồi lái cũ');
}

// H11. Chuyến thiếu lái được gỡ lái cũ, đồng thời vẫn thêm chuyến mới cùng tuyến.
{
  const snapshot = ['Biên Hòa - Vũng Tàu','Ghế ngồi 14 chỗ','-','Ẩn các chuyến trước','2 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)',
    '06:00','60H-194.06','Ghế ngồi 14 chỗ','Chưa xếp lái','0% (0 vé: 0 ĐC, 0 T.t, 15 T)',
    '07:00','60F-004.39','Ghế ngồi 14 chỗ','VŨ TIẾN HÙNG','0% (0 vé: 0 ĐC, 0 T.t, 15 T)'].join('\n');
  const db = makeDb({ trips: [T('t6','r1','di','06:00','v1')], crew: [{trip_id:'t6',staff_id:'s1'}] });
  const result = await importNewTrips(snapshot, db, '2026-12-05');
  const args = callsOf(db, 'sync_vexere_day_scoped')[0].args;
  assert.deepEqual(args.p_cancel_ids, []);
  assert.equal(args.p_rows.length, 1);
  assert.equal(args.p_rows[0].driver1, null);
  assert.equal(args.p_adds.length, 1);
  assert.equal(args.p_adds[0].depart_time, '07:00');
  assert.equal(result.loi.length, 0, result.loi.join(' | '));
  assert.equal(result.can_sua.length, 0);
  assert.deepEqual(db.state.crew.filter((member) => member.trip_id === 't6'), [], 'phải gỡ lái cũ khỏi chuyến 06:00 không có lái theo Vexere');
  assert.deepEqual(db.state.crew.filter((member) => member.trip_id === 'new-07:00'), [{ trip_id: 'new-07:00', staff_id: 's2', role: 'lai_xe_1' }], 'phải giữ lái Vexere của chuyến mới 07:00');
  console.log('ok - H11: gỡ lái cũ nhưng giữ phân công của chuyến mới');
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
