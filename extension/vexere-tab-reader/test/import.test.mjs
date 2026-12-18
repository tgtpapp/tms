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
        return crew.filter((member) => !eq.trip_id || (tripIds ? tripIds.has(member.trip_id) : member.trip_id === eq.trip_id)).map((member) => ({ ...member }));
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
          if (add.vehicle_id && add.driver1) addRows.push({ trip_id: id, vehicle_id: add.vehicle_id, driver1: add.driver1 });
        }
        const allRows = [...args.p_rows, ...addRows];
        if (failImportSchedule && allRows.length) throw new Error('lỗi mô phỏng xếp xe/lái; transaction rollback');
        // Chuyến nguồn thiếu phân công: giữ mở, gỡ xe và lái, dọn lý do hủy.
        for (const id of args.p_unassigned_ids) {
          const trip = trips.find((t) => t.id === id);
          if (!trip) throw new Error('không tìm thấy chuyến giữ mở');
          trip.status = 'mo';
          trip.vehicle_id = null;
          trip.cancel_reason = null;
          for (let i = crew.length - 1; i >= 0; i--) if (crew[i].trip_id === id) crew.splice(i, 1);
        }
        for (const row of allRows) {
          const trip = trips.find((t) => t.id === row.trip_id);
          if ((tickets[row.trip_id] ?? []).some((status) => ['giu','dat','da_tt'].includes(status)) && trip?.vehicle_id !== (row.vehicle_id ?? null)) throw new Error('Không đổi xe khi chuyến đang có vé giữ/chờ/đã thanh toán');
        }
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
          if (row.depart_at && row.arrive_at) {
            trip.depart_at = row.depart_at;
            trip.arrive_at = row.arrive_at;
          }
          for (let i = crew.length - 1; i >= 0; i--) if (crew[i].trip_id === row.trip_id) crew.splice(i, 1);
          if (row.driver1) crew.push({ trip_id: row.trip_id, staff_id: row.driver1 });
          assignment_results.push({ trip_id: row.trip_id, ok: true });
        }
        for (const id of args.p_cancel_ids) {
          const trip = trips.find((t) => t.id === id);
          if (!trip) throw new Error('không tìm thấy chuyến hủy');
          trip.status = 'huy';
          trip.vehicle_id = null;
          trip.cancel_reason = 'Không có trong lịch Vexere (không còn trong nguồn; đồng bộ nguồn chuẩn)';
        }
        return {
          service_date: args.p_service_date,
          created_trip_ids: created,
          reopened_trip_ids: args.p_reopen_ids,
          cancelled_trip_ids: args.p_cancel_ids,
          unassigned_trip_ids: args.p_unassigned_ids,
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
// C2. Chuyến đã xuất bến: giữ nguyên lịch sử và phân công, không đưa vào batch reset.
{
  const db = makeDb({ trips: [{ ...T('t8', 'r1', 'di', '08:00', 'v9'), departed_at: '2026-12-05T08:05:00+07:00' }], crew: [{ trip_id: 't8', staff_id: 's2' }] });
  const r = await importNewTrips(TEXT, db, '2026-12-05');
  assert.equal(rowOf(db, 't8'), undefined);
  assert.equal(db.state.trips.find((t) => t.id === 't8')?.vehicle_id, 'v9');
  assert.deepEqual(db.state.crew.find((x) => x.trip_id === 't8')?.staff_id, 's2');
  assert.ok(r.can_sua.some((x) => /đã xuất bến.*giữ nguyên lịch sử/i.test(x)));
  console.log('ok - C2: chuyến đã xuất bến được bảo toàn');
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

// E3. Không tự hồi sinh chuyến đã xuất bến; giữ lịch sử và vẫn đồng bộ các chuyến còn lại.
{
  const db = makeDb({ trips: [{ ...T('t_h', 'r1', 'di', '07:00', null, 'huy'), departed_at: '2026-12-05T07:05:00+07:00' }] });
  const r = await importNewTrips(TEXT, db, '2026-12-05');
  assert.deepEqual(callsOf(db, 'sync_vexere_day')[0]?.args.p_reopen_ids, []);
  assert.ok(r.can_sua.some((x) => /đã xuất bến.*không tự mở lại lịch sử/i.test(x)));
  assert.equal(r.loi.length, 0);
  console.log('ok - E3: giữ lịch sử chuyến đã xuất bến, không chặn đồng bộ phần còn lại');
}

// F. Chuyến TMS dư chỉ được hủy khi snapshot tuyến đã đầy đủ và không có chuyến mới chưa định danh.
{
  const cancelled = ['Biên Hòa - Vũng Tàu', 'Ghế ngồi 14 chỗ', '-', 'Ẩn các chuyến trước', '2 Chuyến (0 X.Bến, 1 Hủy, 0 T.Cường)', '08:00', '60H-194.06', 'Ghế ngồi 14 chỗ', 'Ngô Huỳnh Anh', '21% (3 vé: 3 ĐC, 0 T.t, 11 T)', '07:00', 'Hủy'].join('\n');
  const db = makeDb({ trips: [T('t_x', 'r1', 'di', '11:00', 'v9'), T('t_y', 'r2', 'di', '09:30', null), T('t_match', 'r1', 'di', '08:00', 'v1')] });
  const r = await importNewTrips(cancelled, db, '2026-12-05');
  assert.deepEqual(callsOf(db, 'sync_vexere_day')[0]?.args.p_cancel_ids, ['t_x']);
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

// H2. Ngày tương lai: chuyến VeXeRe hiển thị rõ nhưng thiếu cả xe và lái được GIỮ MỞ,
// không hủy; không hủy chuyến khác chỉ vì chuyến đó vắng khỏi snapshot.
{
  const unassigned = [
    'Biên Hòa - Vũng Tàu', 'Ghế ngồi 14 chỗ', '-', 'Ẩn các chuyến trước',
    '1 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)',
    '06:00', 'Chưa xếp xe', 'Chưa xếp lái', '0% (0 vé: 0 ĐC, 0 T.t, 15 T)',
  ].join('\n');
  const db = makeDb({ trips: [T('t6', 'r1', 'di', '06:00', 'v9'), T('t_later', 'r1', 'di', '09:00', 'v9')], crew: [{ trip_id: 't6', staff_id: 's1' }] });
  const r = await importNewTrips(unassigned, db, '2026-12-06', { huyChuyenCon: false });
  assert.deepEqual(callsOf(db, 'sync_vexere_day')[0]?.args.p_unassigned_ids, ['t6']);
  assert.deepEqual(callsOf(db, 'sync_vexere_day')[0]?.args.p_cancel_ids, []);
  assert.equal(r.thieu.length, 1, 'chuyến thiếu phân công được giữ mở theo nguồn');
  assert.equal(db.state.trips.find((t) => t.id === 't6')?.status, 'mo', 'chuyến thiếu phân công giữ trạng thái mở, không ẩn');
  assert.equal(db.state.trips.find((t) => t.id === 't6')?.vehicle_id, null, 'chuyến thiếu phân công được gỡ xe');
  assert.equal(db.state.trips.find((t) => t.id === 't_later')?.status, 'mo', 'không hủy chuyến vắng khỏi snapshot ngày tương lai');
  assert.equal(r.loi.length, 0, 'chuyến được giữ lại chủ đích không được báo là lỗi đối chiếu sau ghi: ' + r.loi.join(' | '));
  console.log('ok - H2: ngày tương lai giữ mở chuyến VeXeRe thiếu cả xe và lái, không ẩn');
}

// H3. Chuyến thiếu cả xe và lái có vé: giữ mở, giữ nguyên bản ghi vé.
{
  const unassigned = [
    'Biên Hòa - Vũng Tàu', 'Ghế ngồi 14 chỗ', '-', 'Ẩn các chuyến trước',
    '1 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)',
    '06:00', 'Chưa xếp xe', 'Chưa xếp lái', '0% (0 vé: 0 ĐC, 0 T.t, 15 T)',
  ].join('\n');
  const db = makeDb({ trips: [T('t6', 'r1', 'di', '06:00', 'v9')], crew: [{ trip_id: 't6', staff_id: 's1' }], tickets: { t6: ['dat'] } });
  const r = await importNewTrips(unassigned, db, '2026-12-06', { huyChuyenCon: false });
  assert.deepEqual(callsOf(db, 'sync_vexere_day')[0]?.args.p_unassigned_ids, ['t6']);
  assert.equal(db.state.trips[0].status, 'mo');
  assert.deepEqual(db.state.trips[0].vehicle_id, null);
  assert.deepEqual(db.state.crew.find((x) => x.trip_id === 't6'), undefined);
  assert.deepEqual(r.giu_ve, []);
  assert.deepEqual(db.selectCalls.filter((x) => x.table === 'seat_inventory').length, 0, 'không xóa/đổi vé trong luồng giữ mở');
  console.log('ok - H3: giữ mở chuyến thiếu phân công, giữ nguyên vé');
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
  console.log('ok - H4: không ghi khi snapshot không xác nhận ô trống');
}
// H5. VeXeRe xác nhận "Chưa xếp xe" nhưng ô lái trống: thiếu xe đủ để giữ chuyến mở,
// không được dừng cả ngày. Ô lái có dấu hiệu đọc được thì vẫn phải có nhãn xác nhận.
{
  const partialStatus = [
    'Biên Hòa - Vũng Tàu', 'Ghế ngồi 14 chỗ', '-', 'Ẩn các chuyến trước',
    '1 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)', '06:00', 'Chưa xếp xe', '0% (0 vé: 0 ĐC, 0 T.t, 15 T)',
  ].join('\n');
  const db = makeDb({ trips: [T('t6', 'r1', 'di', '06:00', 'v9')], crew: [{ trip_id: 't6', staff_id: 's1' }] });
  const r = await importNewTrips(partialStatus, db, '2026-12-06', { huyChuyenCon: false });
  assert.deepEqual(callsOf(db, 'sync_vexere_day')[0]?.args.p_unassigned_ids, ['t6'], 'chuyến thiếu xe được giữ mở');
  assert.equal(r.thieu.length, 1);
  assert.equal(r.loi.length, 0, r.loi.join(' | '));
  console.log('ok - H5: chỉ xác nhận thiếu xe vẫn giữ mở được, không dừng cả ngày');
}
// H5b. Có biển số nhưng ô lái trống mà không có nhãn xác nhận: fail-closed, không ghi.
{
  const noDriverLabel = [
    'Biên Hòa - Vũng Tàu', 'Ghế ngồi 14 chỗ', '-', 'Ẩn các chuyến trước',
    '1 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)', '06:00', '60H-194.06', 'Ghế ngồi 14 chỗ', '0% (0 vé: 0 ĐC, 0 T.t, 15 T)',
  ].join('\n');
  const db = makeDb({ trips: [T('t6', 'r1', 'di', '06:00', null)] });
  await assert.rejects(() => importNewTrips(noDriverLabel, db, '2026-12-06', { huyChuyenCon: false }), /chưa xác nhận "Chưa xếp lái"/i);
  assert.equal(db.calls.length, 0);
  console.log('ok - H5b: thiếu lái mà không có nhãn xác nhận vẫn dừng toàn bộ ngày');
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


// R2. Vexere ẩn toàn bộ dòng chuyến đã hủy nhưng bộ đếm tuyến xác nhận tất cả đều hủy.
{
  const cancelledHidden = ['Biên Hòa - Vũng Tàu', 'Ghế ngồi 14 chỗ', '-', 'Ẩn các chuyến trước', '1 Chuyến (0 X.Bến, 1 Hủy, 0 T.Cường)'].join('\n');
  const db = makeDb({ trips: [T('t6', 'r1', 'di', '06:00', null)] });
  const r = await importNewTrips(cancelledHidden, db, '2026-12-05');
  assert.deepEqual(callsOf(db, 'sync_vexere_day')[0]?.args.p_cancel_ids, ['t6']);
  assert.equal(r.huy.length, 1);
  console.log('ok - R2: xử lý chuyến hủy bị Vexere ẩn khỏi bảng');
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
  const mixedRoutes = `${TEXT}\nTuyến chưa cấu hình - Bến chưa cấu hình\nGhế ngồi 14 chỗ\n-\nẨn các chuyến trước\n1 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)\n09:00\n60H-194.06\nGhế ngồi 14 chỗ\nNgô Huỳnh Anh\n21% (3 vé: 3 ĐC, 0 T.t, 11 T)\nĐã xuất bến\nAUTO`;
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
// H6. Thiếu riêng xe hoặc riêng lái đều giữ mở; không giữ lại phân công cũ.
{
  const missingVehicle = ['Biên Hòa - Vũng Tàu','Ghế ngồi 14 chỗ','-','Ẩn các chuyến trước','1 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)','06:00','Chưa xếp xe','Ghế ngồi 14 chỗ','Ngô Huỳnh Anh','0% (0 vé: 0 ĐC, 0 T.t, 15 T)'].join('\n');
  const db1 = makeDb({ trips: [T('t6','r1','di','06:00','v1')], crew: [{trip_id:'t6',staff_id:'s2'}] });
  const r1 = await importNewTrips(missingVehicle, db1, '2026-12-05');
  assert.deepEqual(callsOf(db1,'sync_vexere_day')[0]?.args.p_unassigned_ids,['t6']);
  assert.equal(db1.state.trips[0].status,'mo');
  assert.equal(db1.state.trips[0].vehicle_id,null);
  assert.equal(db1.state.crew.length,0);
  assert.equal(r1.thieu.length,1);
  const missingDriver = ['Biên Hòa - Vũng Tàu','Ghế ngồi 14 chỗ','-','Ẩn các chuyến trước','1 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)','06:00','60H-194.06','Ghế ngồi 14 chỗ','Chưa xếp lái','0% (0 vé: 0 ĐC, 0 T.t, 15 T)'].join('\n');
  const db2 = makeDb({ trips: [T('t6','r1','di','06:00','v1')], crew: [{trip_id:'t6',staff_id:'s1'}] });
  const r2 = await importNewTrips(missingDriver, db2, '2026-12-05');
  assert.deepEqual(callsOf(db2,'sync_vexere_day')[0]?.args.p_unassigned_ids,['t6']);
  assert.equal(db2.state.trips[0].status,'mo');
  assert.equal(db2.state.trips[0].vehicle_id,null);
  assert.equal(db2.state.crew.length,0);
  assert.equal(r2.thieu.length,1);
  console.log('ok - H6: thiếu xe hoặc thiếu lái đều được giữ mở theo nguồn');
}

// H7. Chuyến mới thiếu một phân công được tạo và giữ mở nguyên tử; không hủy/ẩn.
{
  const missingDriver = ['Biên Hòa - Vũng Tàu','Ghế ngồi 14 chỗ','-','Ẩn các chuyến trước','1 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)','06:00','60H-194.06','Ghế ngồi 14 chỗ','Chưa xếp lái','0% (0 vé: 0 ĐC, 0 T.t, 15 T)'].join('\n');
  const db = makeDb({ trips: [] });
  const r = await importNewTrips(missingDriver, db, '2026-12-05');
  assert.equal(db.state.trips.length,1);
  assert.equal(db.state.trips[0].status,'mo');
  assert.equal(db.state.trips[0].vehicle_id,null);
  assert.equal(r.moi,1, 'chuyến mới thiếu phân công được giữ mở, tính là chuyến mới');
  console.log('ok - H7: chuyến mới thiếu phân công được tạo và giữ mở trong cùng RPC');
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

// H10. Chuyến đã giữ mở thiếu phân công vẫn được nhận diện ở lần đồng bộ sau, không tạo chuyến mới.
{
  const missingDriver = ['Biên Hòa - Vũng Tàu','Ghế ngồi 14 chỗ','-','Ẩn các chuyến trước','1 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)','06:00','60H-194.06','Ghế ngồi 14 chỗ','Chưa xếp lái','0% (0 vé: 0 ĐC, 0 T.t, 15 T)'].join('\n');
  const db = makeDb({ trips: [T('t6','r1','di','06:00','v1')], crew: [{trip_id:'t6',staff_id:'s1'}] });
  const first = await importNewTrips(missingDriver, db, '2026-12-05');
  assert.equal(first.thieu.length,1);
  const second = await importNewTrips(missingDriver, db, '2026-12-05');
  assert.equal(second.thieu.length,1, 'lần sau chuyến đã giữ mở vẫn được nguồn xác nhận thiếu phân công');
  assert.equal(db.state.trips.length,1, 'lặp lại chuyến thiếu phân công không tạo bản ghi mới');
  assert.equal(db.state.trips[0].status,'mo');
  assert.equal(second.loi.length,0,second.loi.join(' | '));
  console.log('ok - H10: lặp lại chuyến thiếu phân công không tạo bản ghi mới');
}

// H11. Chuyến thiếu lái khớp giờ không phải chuyến dư khi có chuyến mới cùng tuyến.
{
  const snapshot = ['Biên Hòa - Vũng Tàu','Ghế ngồi 14 chỗ','-','Ẩn các chuyến trước','2 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)',
    '06:00','60H-194.06','Ghế ngồi 14 chỗ','Chưa xếp lái','0% (0 vé: 0 ĐC, 0 T.t, 15 T)',
    '07:00','60F-004.39','Ghế ngồi 14 chỗ','VŨ TIẾN HÙNG','0% (0 vé: 0 ĐC, 0 T.t, 15 T)'].join('\n');
  const db = makeDb({ trips: [T('t6','r1','di','06:00','v1')], crew: [{trip_id:'t6',staff_id:'s1'}] });
  const result = await importNewTrips(snapshot, db, '2026-12-05');
  const args = callsOf(db, 'sync_vexere_day')[0].args;
  assert.deepEqual(args.p_unassigned_ids, ['t6']);
  assert.equal(args.p_adds.length, 1);
  assert.equal(args.p_adds[0].depart_time, '07:00');
  assert.equal(result.loi.length, 0, result.loi.join(' | '));
  assert.equal(db.state.trips.find(t => t.id === 't6').status, 'mo');
  assert.equal(db.state.trips.find(t => t.id === 'new-07:00').status, 'mo');
  console.log('ok - H11: chuyến thiếu phân công khớp giờ không bị coi là chuyến dư');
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

// =============================================================
// Đổi giờ theo khóa nghiệp vụ xác định (cùng xe / cùng lái).
// =============================================================

// D1. Đổi giờ khi cùng xe và cùng lái: dời giờ, giữ thời lượng, giữ phân công.
{
  const ONE = ['Biên Hòa - Vũng Tàu', 'Ghế ngồi 14 chỗ', '-', 'Ẩn các chuyến trước', '1 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)',
    '06:30', '60H-194.06', 'Ghế ngồi 14 chỗ', 'Ngô Huỳnh Anh', '21% (3 vé: 3 ĐC, 0 T.t, 11 T)'].join('\n');
  const db = makeDb({ trips: [T('t6', 'r1', 'di', '06:00', 'v1')], crew: [{ trip_id: 't6', staff_id: 's1' }] });
  const r = await importNewTrips(ONE, db, '2026-12-05');
  assert.equal(r.doi_gio, 1, 'cùng xe và cùng lái: đổi giờ theo nguồn');
  assert.equal(r.loi.length, 0, r.loi.join(' | '));
  const row = rowOf(db, 't6');
  assert.equal(row?.depart_at, new Date('2026-12-05T06:30:00+07:00').toISOString(), 'giờ chuyến dời theo nguồn');
  assert.equal(db.state.trips.find((t) => t.id === 't6')?.status, 'mo');
  assert.deepEqual(db.state.crew.find((x) => x.trip_id === 't6')?.staff_id, 's1', 'lái giữ nguyên');
  console.log('ok - D1: đổi giờ theo khóa xe/lái xác định, giữ thời lượng');
}

// D2. Đổi giờ chỉ khớp theo xe (lái khác): vẫn đổi giờ, cập nhật cả xe và lái theo nguồn.
{
  const ONE = ['Biên Hòa - Vũng Tàu', 'Ghế ngồi 14 chỗ', '-', 'Ẩn các chuyến trước', '1 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)',
    '06:30', '60H-194.06', 'Ghế ngồi 14 chỗ', 'Ngô Huỳnh Anh', '21% (3 vé: 3 ĐC, 0 T.t, 11 T)'].join('\n');
  const db = makeDb({ trips: [T('t6', 'r1', 'di', '06:00', 'v1')], crew: [{ trip_id: 't6', staff_id: 's2' }] });
  const r = await importNewTrips(ONE, db, '2026-12-05');
  assert.equal(r.doi_gio, 1);
  assert.equal(r.loi.length, 0, r.loi.join(' | '));
  assert.equal(db.state.trips.find((t) => t.id === 't6')?.status, 'mo');
  assert.deepEqual(db.state.crew.find((x) => x.trip_id === 't6')?.staff_id, 's1', 'lái đổi theo nguồn');
  console.log('ok - D2: đổi giờ theo khóa xe, lái theo nguồn');
}

// D3. Đổi giờ không có khóa xác định (xe và lái đều khác): dừng, không ghép gần nhất.
{
  const ONE = ['Biên Hòa - Vũng Tàu', 'Ghế ngồi 14 chỗ', '-', 'Ẩn các chuyến trước', '1 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)',
    '06:30', '60F-008.56', 'Ghế ngồi 28 chỗ', 'Khổng Minh Ninh', '21% (3 vé: 3 ĐC, 0 T.t, 11 T)'].join('\n');
  const db = makeDb({ trips: [T('t6', 'r1', 'di', '06:00', 'v1')], crew: [{ trip_id: 't6', staff_id: 's1' }] });
  await assert.rejects(() => importNewTrips(ONE, db, '2026-12-05'), /Không xác định được danh tính chuyến/i);
  assert.equal(db.calls.length, 0);
  console.log('ok - D3: đổi giờ không có khóa xác định thì dừng an toàn');
}

// D4. Đổi giờ cho chuyến đã xuất bến mà chưa mở khóa: dừng, không tự sửa lịch sử.
{
  const ONE = ['Biên Hòa - Vũng Tàu', 'Ghế ngồi 14 chỗ', '-', 'Ẩn các chuyến trước', '1 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)',
    '06:30', '60H-194.06', 'Ghế ngồi 14 chỗ', 'Ngô Huỳnh Anh', '21% (3 vé: 3 ĐC, 0 T.t, 11 T)'].join('\n');
  const db = makeDb({ trips: [{ ...T('t6', 'r1', 'di', '06:00', 'v1'), departed_at: '2026-12-05T06:05:00+07:00' }], crew: [{ trip_id: 't6', staff_id: 's1' }] });
  await assert.rejects(() => importNewTrips(ONE, db, '2026-12-05'), /không tự sửa lịch sử|đã xuất bến/i);
  assert.equal(db.calls.length, 0);
  console.log('ok - D4: chuyến đã xuất bến chưa mở khóa không được đổi giờ');
}

// D5. Nhiều chuyến TMS cùng xe: không tự chọn một chuyến để đổi giờ.
{
  const ONE = ['Biên Hòa - Vũng Tàu', 'Ghế ngồi 14 chỗ', '-', 'Ẩn các chuyến trước', '1 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)',
    '06:30', '60H-194.06', 'Ghế ngồi 14 chỗ', 'Ngô Huỳnh Anh', '21% (3 vé: 3 ĐC, 0 T.t, 11 T)'].join('\n');
  const db = makeDb({ trips: [T('t6', 'r1', 'di', '06:00', 'v1'), T('t7', 'r1', 'di', '07:00', 'v1')], crew: [{ trip_id: 't6', staff_id: 's1' }, { trip_id: 't7', staff_id: 's1' }] });
  await assert.rejects(() => importNewTrips(ONE, db, '2026-12-05'), /Không xác định được danh tính chuyến|nhiều chuyến/i);
  assert.equal(db.calls.length, 0);
  console.log('ok - D5: nhiều chuyến cùng xe không tự chọn để đổi giờ');
}

console.log('Hoàn tất nhóm kiểm thử đổi giờ theo khóa.');


// =============================================================
// Ngày 19/12/2026: chuyến Vé Xe Rẻ thực sự chưa xếp xe được GIỮ MỞ,
// không bị hủy mềm/ẩn, không làm hỏng cả ngày.
// =============================================================
const NGAY_1912 = '2026-12-19';
// Lịch VeXeRe ngày 19/12/2026: một chuyến chưa xếp xe (ô lái trống) + một chuyến đủ xe/lái.
const SNAP_1912 = [
  'Biên Hòa - Vũng Tàu', 'Ghế ngồi 14 chỗ', '-', 'Ẩn các chuyến trước', '2 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)',
  '06:00', 'Chưa xếp xe', 'Ghế ngồi 14 chỗ', '', '0% (0 vé: 0 ĐC, 0 T.t, 15 T)',
  '07:00', '60H-194.06', 'Ghế ngồi 14 chỗ', 'Ngô Huỳnh Anh', '0% (0 vé: 0 ĐC, 0 T.t, 15 T)',
].join('\n');

// V1. Nhãn "chưa xếp xe" viết khác (hậu tố trong ngoặc, không dấu) vẫn là xác nhận.
{
  for (const nhan of ['Chưa xếp xe (tạm)', 'chua xep xe', 'CHƯA XẾP XE', 'Chưa có xe']) {
    const text = SNAP_1912.replace('Chưa xếp xe', nhan);
    const db = makeDb({ trips: [T('t6', 'r1', 'di', '06:00', 'v9'), T('t7', 'r1', 'di', '07:00', null)], crew: [{ trip_id: 't6', staff_id: 's1' }] });
    const r = await importNewTrips(text, db, NGAY_1912, { huyChuyenCon: false });
    assert.deepEqual(callsOf(db, 'sync_vexere_day')[0]?.args.p_unassigned_ids, ['t6'], `nhãn "${nhan}" phải được coi là xác nhận chưa xếp xe`);
    assert.equal(r.loi.length, 0, `${nhan}: ` + r.loi.join(' | '));
    assert.equal(db.state.trips.find((t) => t.id === 't6')?.status, 'mo');
  }
  console.log('ok - V1: mọi cách viết nhãn "chưa xếp xe" đều giữ mở chuyến, không dừng ngày');
}

// V2. Nhãn xác nhận không được đọc nhầm thành tên lái xe hay tên tuyến.
{
  const text = [
    'Biên Hòa - Vũng Tàu', 'Ghế ngồi 14 chỗ', '-', 'Ẩn các chuyến trước', '1 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)',
    '06:00', 'chua xep xe', 'Ghế ngồi 14 chỗ', 'chua xep lai', '0% (0 vé: 0 ĐC, 0 T.t, 15 T)',
  ].join('\n');
  const db = makeDb({ trips: [T('t6', 'r1', 'di', '06:00', null)] });
  const r = await importNewTrips(text, db, NGAY_1912, { huyChuyenCon: false });
  assert.deepEqual(callsOf(db, 'sync_vexere_day')[0]?.args.p_unassigned_ids, ['t6']);
  assert.deepEqual(callsOf(db, 'sync_vexere_day')[0]?.args.p_rows, [], 'nhãn "chưa xếp lái" không được coi là tên lái xe');
  assert.equal(r.loi.length, 0, r.loi.join(' | '));
  console.log('ok - V2: nhãn chưa xếp xe/lái không bị đọc nhầm là tên lái xe hay tên tuyến');
}

// V3. Chuyến chưa xếp xe ở giờ mới (TMS chưa có) + chuyến TMS còn lại:
// tạo và giữ mở chuyến mới, giữ chuyến còn lại, không dừng cả ngày.
{
  const text = [
    'Biên Hòa - Vũng Tàu', 'Ghế ngồi 14 chỗ', '-', 'Ẩn các chuyến trước', '2 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)',
    '07:00', '60H-194.06', 'Ghế ngồi 14 chỗ', 'Ngô Huỳnh Anh', '0% (0 vé: 0 ĐC, 0 T.t, 15 T)',
    '19:30', 'Chưa xếp xe', 'Ghế ngồi 14 chỗ', 'Chưa xếp lái', '0% (0 vé: 0 ĐC, 0 T.t, 15 T)',
  ].join('\n');
  const db = makeDb({ trips: [T('t6', 'r1', 'di', '06:00', null), T('t7', 'r1', 'di', '07:00', null)] });
  const r = await importNewTrips(text, db, NGAY_1912, { huyChuyenCon: false });
  const args = callsOf(db, 'sync_vexere_day')[0].args;
  assert.equal(args.p_adds.length, 1, 'chuyến chưa xếp xe ở giờ mới phải được gửi tạo và giữ mở');
  assert.equal(args.p_adds[0].depart_time, '19:30');
  assert.equal(args.p_adds[0].vehicle_id, null);
  assert.deepEqual(args.p_cancel_ids, [], 'ngày tương lai không hủy chuyến vắng khỏi snapshot');
  assert.equal(db.state.trips.find((t) => t.id === 'new-19:30')?.status, 'mo', 'chuyến mới chưa xếp xe phải được giữ mở');
  assert.equal(db.state.trips.find((t) => t.id === 't6')?.status, 'mo', 'chuyến TMS còn lại được giữ, không ẩn nhầm');
  assert.equal(r.loi.length, 0, r.loi.join(' | '));
  console.log('ok - V3: chuyến chưa xếp xe ở giờ mới được tạo và giữ mở, không làm hỏng cả ngày');
}

// V4. Chuyến đủ xe/lái ở giờ mới còn chuyến TMS còn lại: vẫn dừng an toàn, không ghép gần đúng.
{
  const text = [
    'Biên Hòa - Vũng Tàu', 'Ghế ngồi 14 chỗ', '-', 'Ẩn các chuyến trước', '2 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)',
    '07:00', '60H-194.06', 'Ghế ngồi 14 chỗ', 'Ngô Huỳnh Anh', '0% (0 vé: 0 ĐC, 0 T.t, 15 T)',
    '19:30', '60F-004.39', 'Ghế ngồi 14 chỗ', 'VŨ TIẾN HÙNG', '0% (0 vé: 0 ĐC, 0 T.t, 15 T)',
  ].join('\n');
  const db = makeDb({ trips: [T('t6', 'r1', 'di', '06:00', null), T('t7', 'r1', 'di', '07:00', null)] });
  await assert.rejects(() => importNewTrips(text, db, NGAY_1912, { huyChuyenCon: false }), /Không xác định được danh tính chuyến/i);
  assert.equal(db.calls.length, 0, 'không được ghi bất kỳ dữ liệu nào khi còn mơ hồ đổi giờ');
  console.log('ok - V4: chuyến đủ phân công ở giờ mới vẫn dừng an toàn, không ghép gần đúng');
}

// V5. Đồng bộ lặp ngày có chuyến chưa xếp xe: không tạo bản ghi mới, không giữ mở lần hai.
{
  const db = makeDb({ trips: [T('t6', 'r1', 'di', '06:00', 'v9'), T('t7', 'r1', 'di', '07:00', null)], crew: [{ trip_id: 't6', staff_id: 's1' }] });
  const first = await importNewTrips(SNAP_1912, db, NGAY_1912, { huyChuyenCon: false });
  assert.equal(first.loi.length, 0, first.loi.join(' | '));
  const second = await importNewTrips(SNAP_1912, db, NGAY_1912, { huyChuyenCon: false });
  assert.equal(second.loi.length, 0, second.loi.join(' | '));
  assert.equal(db.state.trips.filter((t) => t.id === 't6').length, 1, 'không tạo lại chuyến đã giữ mở');
  assert.equal(db.state.trips.find((t) => t.id === 't6')?.status, 'mo');
  console.log('ok - V5: đồng bộ lặp ngày có chuyến chưa xếp xe không tạo bản ghi mới');
}

// V6. Vé, ghế, thanh toán và lịch sử được giữ nguyên khi giữ mở chuyến chưa xếp xe.
{
  const db = makeDb({
    trips: [T('t6', 'r1', 'di', '06:00', 'v9')],
    crew: [{ trip_id: 't6', staff_id: 's1' }],
    tickets: { t6: ['dat'] },
  });
  const r = await importNewTrips([
    'Biên Hòa - Vũng Tàu', 'Ghế ngồi 14 chỗ', '-', 'Ẩn các chuyến trước', '1 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)',
    '06:00', 'Chưa xếp xe', 'Ghế ngồi 14 chỗ', '', '0% (0 vé: 0 ĐC, 0 T.t, 15 T)',
  ].join('\n'), db, NGAY_1912, { huyChuyenCon: false });
  assert.equal(r.loi.length, 0, r.loi.join(' | '));
  assert.equal(db.state.trips.find((t) => t.id === 't6')?.status, 'mo');
  assert.deepEqual(db.state.trips.find((t) => t.id === 't6')?.vehicle_id, null);
  assert.deepEqual(r.giu_ve, [], 'chuyến thiếu xe vẫn giữ mở, không chuyển sang giữ vé');
  assert.deepEqual(db.selectCalls.filter((x) => x.table === 'seat_inventory').length, 0, 'không đụng tới bảng vé');
  console.log('ok - V6: giữ mở chuyến chưa xếp xe không xóa vé, ghế, thanh toán hay lịch sử');
}

// V7. Chỉ đồng bộ chuyến của đúng ngày yêu cầu, không đụng chuyến vắng khỏi snapshot.
{
  const db = makeDb({ trips: [T('t6', 'r1', 'di', '06:00', 'v9'), T('t_later', 'r1', 'di', '09:00', null)], crew: [{ trip_id: 't6', staff_id: 's1' }] });
  const r = await importNewTrips([
    'Biên Hòa - Vũng Tàu', 'Ghế ngồi 14 chỗ', '-', 'Ẩn các chuyến trước', '1 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)',
    '06:00', 'Chưa xếp xe', 'Ghế ngồi 14 chỗ', 'Chưa xếp lái', '0% (0 vé: 0 ĐC, 0 T.t, 15 T)',
  ].join('\n'), db, NGAY_1912, { huyChuyenCon: false });
  const args = callsOf(db, 'sync_vexere_day')[0].args;
  assert.equal(args.p_service_date, NGAY_1912);
  assert.deepEqual(args.p_unassigned_ids, ['t6'], 'chỉ giữ mở chuyến có trong snapshot của đúng ngày');
  assert.equal(db.state.trips.find((t) => t.id === 't_later')?.status, 'mo', 'chuyến vắng khỏi snapshot không bị đụng tới');
  assert.equal(r.loi.length, 0, r.loi.join(' | '));
  console.log('ok - V7: chỉ đồng bộ chuyến của đúng ngày yêu cầu');
}

// V8. Hôm nay / quá khứ: chuyến VeXeRe chưa xếp xe ở giờ mới + chuyến TMS còn lại.
// Chuyến còn lại được giữ (không ẩn nhầm, không bỏ sót vé) và báo cần đối chiếu tay.
{
  const text = [
    'Biên Hòa - Vũng Tàu', 'Ghế ngồi 14 chỗ', '-', 'Ẩn các chuyến trước', '2 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)',
    '07:00', '60H-194.06', 'Ghế ngồi 14 chỗ', 'Ngô Huỳnh Anh', '0% (0 vé: 0 ĐC, 0 T.t, 15 T)',
    '19:30', 'Chưa xếp xe', 'Ghế ngồi 14 chỗ', 'Chưa xếp lái', '0% (0 vé: 0 ĐC, 0 T.t, 15 T)',
  ].join('\n');
  const db = makeDb({ trips: [T('t6', 'r1', 'di', '06:00', null), T('t7', 'r1', 'di', '07:00', null)] });
  const r = await importNewTrips(text, db, '2026-12-05');
  const args = callsOf(db, 'sync_vexere_day')[0].args;
  assert.equal(args.p_adds.length, 1, 'chuyến chưa xếp xe ở giờ mới được tạo và giữ mở');
  assert.deepEqual(args.p_cancel_ids, [], 'chuyến TMS còn lại không bị ẩn khi còn mơ hồ đổi giờ');
  assert.equal(db.state.trips.find((t) => t.id === 't6')?.status, 'mo', 'chuyến TMS còn lại được giữ nguyên');
  assert.equal(db.state.trips.find((t) => t.id === 'new-19:30')?.status, 'mo', 'chuyến mới chưa xếp xe được giữ mở');
  assert.equal(r.can_sua.length, 1, 'chuyến giữ lại được báo cần đối chiếu tay');
  assert.equal(r.loi.length, 0, r.loi.join(' | '));
  console.log('ok - V8: hôm nay/quá khứ giữ chuyến còn lại, vẫn giữ mở chuyến mới chưa xếp xe');
}

// V9. Chuyến thiếu phân công giữ mở; lần sau nguồn có lại phân công thì điền theo nguồn.
{
  const db = makeDb({ trips: [T('t6', 'r1', 'di', '06:00', 'v9')], crew: [{ trip_id: 't6', staff_id: 's1' }] });
  const first = await importNewTrips([
    'Biên Hòa - Vũng Tàu', 'Ghế ngồi 14 chỗ', '-', 'Ẩn các chuyến trước', '1 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)',
    '06:00', 'Chưa xếp xe', 'Chưa xếp lái', '0% (0 vé: 0 ĐC, 0 T.t, 15 T)',
  ].join('\n'), db, NGAY_1912, { huyChuyenCon: false });
  assert.equal(first.thieu.length, 1);
  assert.equal(db.state.trips.find((t) => t.id === 't6')?.status, 'mo');
  const second = await importNewTrips([
    'Biên Hòa - Vũng Tàu', 'Ghế ngồi 14 chỗ', '-', 'Ẩn các chuyến trước', '1 Chuyến (0 X.Bến, 0 Hủy, 0 T.Cường)',
    '06:00', '60H-194.06', 'Ghế ngồi 14 chỗ', 'Ngô Huỳnh Anh', '0% (0 vé: 0 ĐC, 0 T.t, 15 T)',
  ].join('\n'), db, NGAY_1912, { huyChuyenCon: false });
  assert.equal(second.bo_sung, 1, 'nguồn có lại phân công: điền xe/lái cho chuyến đang mở');
  assert.deepEqual(db.state.crew.find((x) => x.trip_id === 't6')?.staff_id, 's1');
  console.log('ok - V9: chuyến thiếu phân công giữ mở; nguồn có lại thì điền theo nguồn');
}
