-- Kiểm thử quy tắc "Vé xe rẻ (Vexere) là chuẩn" ở tầng database:
--  1) Vexere được cập nhật giờ/xe/lái cả chuyến đã xuất bến, có vé hoặc phiếu gửi; dữ liệu vé/hàng/lịch sử phải nguyên vẹn.
--  2) Lỗi từng chuyến được cô lập; chuyến lỗi phục hồi đủ giờ và toàn bộ vai trò tổ lái, chuyến hợp lệ vẫn commit.
--  3) Xung đột xe/lái/chồng giờ chỉ tạo cảnh báo; tuyệt đối không tự gỡ phân công của chuyến khác ngoài snapshot.
--  4) Xác minh tenant/ngày/tuyến/chiều và cách ly nhà xe: nhà xe B không đổi được lịch của nhà xe A.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

create schema t;
create table t.ids (k text primary key, v uuid not null);
create table t.sync_result (result jsonb not null);
grant usage on schema t to authenticated;
grant select, insert on t.ids to authenticated;
grant select, insert on t.sync_result to authenticated;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'vxadmin@test.local'),
  ('00000000-0000-0000-0000-0000000000b1', 'vxowner@test.local'),
  ('00000000-0000-0000-0000-0000000000c1', 'vxownerb@test.local');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select lives_ok($$ select public.bootstrap_platform_admin() $$, 'Khởi tạo nền tảng');
select lives_ok($$ select public.create_tenant('vx-a', 'Nhà xe A') $$, 'Tạo nhà xe A');
select lives_ok($$ select public.create_tenant('vx-b', 'Nhà xe B') $$, 'Tạo nhà xe B');
reset role;

insert into t.ids select 'A', id from public.tenants where code = 'vx-a';
insert into t.ids select 'B', id from public.tenants where code = 'vx-b';
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b1', (select v from t.ids where k = 'A'), '0911000001', 'Chủ A', 'owner') $$, 'Chủ A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000c1', (select v from t.ids where k = 'B'), '0911000002', 'Chủ B', 'owner') $$, 'Chủ B');

-- Dữ liệu nền của nhà xe A
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select ok(
  not has_function_privilege('authenticated', 'public.sync_vexere_day(date,uuid[],jsonb,jsonb,uuid[])', 'EXECUTE'),
  'RPC đồng bộ Vexere cũ không còn quyền gọi trực tiếp'
);
select ok(
  has_function_privilege('authenticated', 'public.sync_vexere_day_scoped(date,uuid[],jsonb,jsonb,uuid[],jsonb)', 'EXECUTE'),
  'Người dùng xác thực chỉ gọi RPC đồng bộ Vexere có kiểm tra phạm vi'
);
select lives_ok($$ insert into public.stops (code, name, kind) values ('HN', 'BX Hố Nai', 'ben_xe'), ('VT', 'BX Vũng Tàu', 'ben_xe') $$, 'Điểm dừng');
select lives_ok($$ insert into public.routes (code, name, distance_km) values ('HN-VT', 'Hố Nai – Vũng Tàu', 110) $$, 'Tuyến');
select lives_ok($test$ insert into public.vehicle_types (code, name, reg_seats, reg_berths) values ('G29', 'Ghế 29', 29, 0), ('G16', 'Ghế 16', 16, 0) $test$, 'Hai loại xe');
select lives_ok($test$ insert into public.vehicles (id, plate, vehicle_type_id, manufacture_year) values
  ('66666666-6666-6666-6666-666666666661', '51B-111.11', (select id from public.vehicle_types where code = 'G29'), 2020),
  ('66666666-6666-6666-6666-666666666662', '51B-222.22', (select id from public.vehicle_types where code = 'G29'), 2020),
  ('66666666-6666-6666-6666-666666666663', '51B-333.33', (select id from public.vehicle_types where code = 'G29'), 2020),
  ('66666666-6666-6666-6666-666666666664', '51B-444.44', (select id from public.vehicle_types where code = 'G16'), 2020) $test$, 'Bốn xe');
select lives_ok($$ select public.save_staff('33333333-3333-3333-3333-333333333331', '{"full_name": "Lái Một", "position": "lai_xe", "joined_on": "2020-01-01"}') $$, 'Lái xe 1');
select lives_ok($test$ select public.save_staff('33333333-3333-3333-3333-333333333332', '{"full_name": "Lái Hai", "position": "lai_xe", "joined_on": "2020-01-01"}') $test$, 'Lái xe 2');
select lives_ok($test$ select public.save_staff('33333333-3333-3333-3333-333333333333', '{"full_name": "Lái Ba", "position": "lai_xe", "joined_on": "2020-01-01"}') $test$, 'Lái xe 3');
select lives_ok($test$ select public.save_staff('33333333-3333-3333-3333-333333333334', '{"full_name": "Phụ xe Một", "position": "phu_xe", "joined_on": "2020-01-01"}') $test$, 'Phụ xe 1');
insert into t.ids values ('D1', '33333333-3333-3333-3333-333333333331'), ('D2', '33333333-3333-3333-3333-333333333332'),
                         ('D3', '33333333-3333-3333-3333-333333333333'), ('P1', '33333333-3333-3333-3333-333333333334'),
                         ('X1', '66666666-6666-6666-6666-666666666661'), ('X2', '66666666-6666-6666-6666-666666666662'),
                         ('X3', '66666666-6666-6666-6666-666666666663'), ('X4', '66666666-6666-6666-6666-666666666664');
insert into t.ids select 'R', id from public.routes where code = 'HN-VT';
select set_config('app.test_vexere_scope', jsonb_build_array(
  jsonb_build_object('route_id', (select v from t.ids where k = 'R'), 'direction', 'di'),
  jsonb_build_object('route_id', (select v from t.ids where k = 'R'), 'direction', 've')
)::text, true);

-- Hai chuyến trong ngày: 06:00 và 16:00
-- (dòng 'Chủ B' đã được tách xuống phần cách ly nhà xe)
select lives_ok($$ select public.add_extra_trip((select v from t.ids where k = 'R'), 'di', app.local_today() + 3, '06:00', null) $$, 'Chuyến 06:00');
select lives_ok($test$ select public.add_extra_trip((select v from t.ids where k = 'R'), 'di', app.local_today() + 3, '16:00', null) $test$, 'Chuyến 16:00');
reset role;

-- Give the G29 test vehicle a real sellable seat; the test must not bypass
-- the production seat-layout guard with a label absent from the configured layout.
insert into public.vehicle_type_seats (tenant_id, vehicle_type_id, label, deck, row_no, col_no, kind)
select tenant_id, id, 'TST01', 1, 1, 1, 'ghe'
from public.vehicle_types where code = 'G29'
on conflict do nothing;

insert into t.ids select 'T6', id from public.trips
 where route_id = (select v from t.ids where k = 'R') and service_date = app.local_today() + 3
   and to_char(depart_at at time zone 'Asia/Ho_Chi_Minh', 'HH24:MI') = '06:00';
insert into t.ids select 'T16', id from public.trips
 where route_id = (select v from t.ids where k = 'R') and service_date = app.local_today() + 3
   and to_char(depart_at at time zone 'Asia/Ho_Chi_Minh', 'HH24:MI') = '16:00';

-- ---------------------------------------------------------------- 1) Dời giờ chuyến ĐÃ XUẤT BẾN
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok(format('select public.import_schedule(%L, %L)',
    jsonb_build_array(jsonb_build_object(
    'trip_id', (select v from t.ids where k = 'T6'),
    'route_id', (select route_id from public.trips where id = (select v from t.ids where k = 'T6')),
    'direction', (select direction from public.trips where id = (select v from t.ids where k = 'T6')),
    'depart_at', (select depart_at from public.trips where id = (select v from t.ids where k = 'T6')),
    'arrive_at', (select arrive_at from public.trips where id = (select v from t.ids where k = 'T6')),
    'vehicle_id', (select v from t.ids where k = 'X1'), 'driver1', (select v from t.ids where k = 'D1'))), 'lịch Vexere'),
  'Xếp chuyến 06:00 (X1 + Lái Một)');
reset role;
-- chuyến đã xuất bến (như máy chủ tự ghi khi tới giờ)
update public.trips set departed_at = depart_at + interval '5 minutes' where id = (select v from t.ids where k = 'T6');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
-- Vexere đổi 06:00 → 06:30
select is((select bool_and((e ->> 'ok')::boolean) from jsonb_array_elements(
    public.import_schedule(jsonb_build_array(jsonb_build_object(
    'trip_id', (select v from t.ids where k = 'T6'),
    'route_id', (select route_id from public.trips where id = (select v from t.ids where k = 'T6')),
    'direction', (select direction from public.trips where id = (select v from t.ids where k = 'T6')),
    'depart_at', (select depart_at from public.trips where id = (select v from t.ids where k = 'T6')),
    'arrive_at', (select arrive_at from public.trips where id = (select v from t.ids where k = 'T6')),
    'vehicle_id', (select v from t.ids where k = 'X1'), 'driver1', (select v from t.ids where k = 'D1'),
      'depart_at', (app.local_today() + 3 + time '06:30')::timestamp at time zone 'Asia/Ho_Chi_Minh',
      'arrive_at', (app.local_today() + 3 + time '09:30')::timestamp at time zone 'Asia/Ho_Chi_Minh')), 'lịch Vexere')) e),
  true, 'Nhập lịch: đổi giờ được cả chuyến đã xuất bến');
select is(to_char((select depart_at from public.trips where id = (select v from t.ids where k = 'T6')) at time zone 'Asia/Ho_Chi_Minh', 'HH24:MI'),
  '06:30', 'Chuyến đã xuất bến đã dời sang giờ Vexere');
select is((select arrive_at - depart_at from public.trips where id = (select v from t.ids where k = 'T6'))::interval, interval '3 hours',
  'Giữ nguyên thời lượng chuyến (3 giờ)');
select is((select lower(during) from public.trip_crew where trip_id = (select v from t.ids where k = 'T6') and role = 'lai_xe_1'),
  (select depart_at from public.trips where id = (select v from t.ids where k = 'T6')),
  'Giờ của tổ lái dời theo chuyến');
select is((select count(*)::int from public.trip_crew where trip_id = (select v from t.ids where k = 'T6')), 1,
  'Không mất / nhân đôi tổ lái khi dời giờ');

-- ---------------------------------------------------------------- 2) Ngoài lô nhập vẫn khóa
-- (truyền lý do như thao tác thật để đi qua bước cảnh báo hồ sơ, tới bước ghi chuyến)
select throws_ok(format('select public.assign_trip(%L, %L, %L, null, null, %L)',
    (select v from t.ids where k = 'T6'), (select v from t.ids where k = 'X2'), (select v from t.ids where k = 'D2'), 'x'),
  '42501', null, 'Ngoài nhập lịch: chuyến đã xuất bến vẫn khóa sửa');

-- ---------------------------------------------------------------- 3) Xung đột xe là cảnh báo; Vexere không tự gỡ phân công chuyến khác
-- T6 (06:30–09:30, đã xuất bến) giữ X1. Chuyến T7 (07:00–10:00) giữ X2 dù chồng giờ với T16.
reset role;
insert into public.trips (tenant_id, route_id, direction, service_date, depart_at, arrive_at, vehicle_id, status)
values ((select v from t.ids where k = 'A'), (select v from t.ids where k = 'R'), 'di', app.local_today() + 3,
        (app.local_today() + 3 + time '07:00') at time zone 'Asia/Ho_Chi_Minh',
        (app.local_today() + 3 + time '10:00') at time zone 'Asia/Ho_Chi_Minh',
        (select v from t.ids where k = 'X2'), 'mo');
insert into t.ids select 'T7', id from public.trips where service_date = app.local_today() + 3
  and to_char(depart_at at time zone 'Asia/Ho_Chi_Minh', 'HH24:MI') = '07:00';

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
-- (a0) Scope rỗng không gỡ phân công chuyến ngoài batch; Vexere vẫn được ghi.
select is((select (e ->> 'ok')::boolean from jsonb_array_elements(
    public.import_schedule(jsonb_build_array(jsonb_build_object(
    'trip_id', (select v from t.ids where k = 'T16'),
    'route_id', (select route_id from public.trips where id = (select v from t.ids where k = 'T16')),
    'direction', (select direction from public.trips where id = (select v from t.ids where k = 'T16')),
    'depart_at', (select depart_at from public.trips where id = (select v from t.ids where k = 'T16')),
    'arrive_at', (select arrive_at from public.trips where id = (select v from t.ids where k = 'T16')),
    'vehicle_id', (select v from t.ids where k = 'X2'), 'driver1', null,
      'depart_at', (app.local_today() + 3 + time '08:00')::timestamp at time zone 'Asia/Ho_Chi_Minh',
      'arrive_at', (app.local_today() + 3 + time '11:00')::timestamp at time zone 'Asia/Ho_Chi_Minh')),
      'Tab Vexere', '{}'::uuid[])) e),
  true, 'Scope rỗng: vẫn áp dụng xe/giờ theo Vexere dù có xung đột ngoài batch');
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T7')),
  (select v from t.ids where k = 'X2'), 'Scope rỗng giữ nguyên xe của chuyến ngoài batch');
select ok(exists (
  select 1 from public.vexere_assignment_conflicts
  where tenant_id = (select v from t.ids where k = 'A')
    and source_trip_id = (select v from t.ids where k = 'T16')
    and conflicting_trip_id = (select v from t.ids where k = 'T7')
    and conflict_type = 'vehicle'
), 'Ghi audit xung đột xe mà không gỡ phân công ngoài batch');
-- (a) Không gửi p_scope: Vexere vẫn áp dụng giờ/xe, không dọn phân công T7 ngoài snapshot.
select is((select (e ->> 'ok')::boolean from jsonb_array_elements(
    public.import_schedule(jsonb_build_array(jsonb_build_object(
    'trip_id', (select v from t.ids where k = 'T16'),
    'route_id', (select route_id from public.trips where id = (select v from t.ids where k = 'T16')),
    'direction', (select direction from public.trips where id = (select v from t.ids where k = 'T16')),
    'depart_at', (select depart_at from public.trips where id = (select v from t.ids where k = 'T16')),
    'arrive_at', (select arrive_at from public.trips where id = (select v from t.ids where k = 'T16')),
    'vehicle_id', (select v from t.ids where k = 'X2'), 'driver1', null,
      'depart_at', (app.local_today() + 3 + time '08:00')::timestamp at time zone 'Asia/Ho_Chi_Minh',
      'arrive_at', (app.local_today() + 3 + time '11:00')::timestamp at time zone 'Asia/Ho_Chi_Minh')), 'lịch Vexere')) e),
  true, 'Không truyền p_scope: Vexere vẫn ghi nguồn và giữ nguyên chuyến T7 ngoài batch');
select is(to_char((select depart_at from public.trips where id = (select v from t.ids where k = 'T16')) at time zone 'Asia/Ho_Chi_Minh', 'HH24:MI'),
  '08:00', 'Chuyến được đồng bộ theo giờ Vexere khi scope được suy ra');
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T7')),
  (select v from t.ids where k = 'X2'), 'Không tự gỡ xe của chuyến T7 ngoài snapshot Vexere');

-- (b) Có p_scope tuyến nguồn: vẫn chỉ ghi T16, không dùng scope để gỡ X2 khỏi T7.
select is((select (e ->> 'ok')::boolean from jsonb_array_elements(
    public.import_schedule(jsonb_build_array(jsonb_build_object(
    'trip_id', (select v from t.ids where k = 'T16'),
    'route_id', (select route_id from public.trips where id = (select v from t.ids where k = 'T16')),
    'direction', (select direction from public.trips where id = (select v from t.ids where k = 'T16')),
    'depart_at', (select depart_at from public.trips where id = (select v from t.ids where k = 'T16')),
    'arrive_at', (select arrive_at from public.trips where id = (select v from t.ids where k = 'T16')),
    'vehicle_id', (select v from t.ids where k = 'X2'), 'driver1', null,
      'depart_at', (app.local_today() + 3 + time '08:00')::timestamp at time zone 'Asia/Ho_Chi_Minh',
      'arrive_at', (app.local_today() + 3 + time '11:00')::timestamp at time zone 'Asia/Ho_Chi_Minh')),
      'lịch Vexere', array[(select v from t.ids where k = 'R')]::uuid[])) e),
  true, 'Có p_scope: Vexere vẫn xếp được dù xung đột, không gỡ chuyến T7');
select is(to_char((select depart_at from public.trips where id = (select v from t.ids where k = 'T16')) at time zone 'Asia/Ho_Chi_Minh', 'HH24:MI'),
  '08:00', 'Chuyến dời theo giờ Vexere');
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T7')),
  (select v from t.ids where k = 'X2'), 'Có p_scope cũng không gỡ xe chuyến T7 ngoài snapshot');
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T6')), (select v from t.ids where k = 'X1'),
  'KHÔNG gỡ xe của chuyến ĐÃ xuất bến (giữ lịch sử)');
select is(to_char((select depart_at from public.trips where id = (select v from t.ids where k = 'T6')) at time zone 'Asia/Ho_Chi_Minh', 'HH24:MI'),
  '06:30', 'Chuyến đã xuất bến giữ giờ đã nhập từ Vexere ở mục 1');

-- ---------------------------------------------------------------- 4) Cách ly nhà xe
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}';
-- Trigger SECURITY DEFINER phải chặn tenant giả mạo trước khi khóa/đọc chuyến A.
select throws_ok(format(
  'insert into public.seat_inventory (tenant_id, booking_id, trip_id, seat_label, from_stop_id, to_stop_id, from_idx, to_idx, price, status, hold_until, created_by) values (%L, %L, %L, %L, %L, %L, 0, 1, 100000, %L, now() + interval ''5 minutes'', %L)',
  (select v from t.ids where k = 'A'),
  '77777777-7777-7777-7777-777777777777',
  (select v from t.ids where k = 'T16'),
  'A1',
  '77777777-7777-7777-7777-777777777778',
  '77777777-7777-7777-7777-777777777779',
  'giu',
  '00000000-0000-0000-0000-0000000000c1'
), '42501', null, 'Trigger từ chối tenant_id giả mạo trước khi truy cập chuyến nhà xe A');

select throws_ok(format('select public.import_schedule(%L, %L, %L)',
    jsonb_build_array(jsonb_build_object(
    'trip_id', (select v from t.ids where k = 'T16'),
    'route_id', (select route_id from public.trips where id = (select v from t.ids where k = 'T16')),
    'direction', (select direction from public.trips where id = (select v from t.ids where k = 'T16')),
    'depart_at', (select depart_at from public.trips where id = (select v from t.ids where k = 'T16')),
    'arrive_at', (select arrive_at from public.trips where id = (select v from t.ids where k = 'T16')),
    'vehicle_id', null, 'driver1', null)),
    'lịch Vexere', array[(select v from t.ids where k = 'R')]::uuid[]),
  'P0002', null, 'Nhà xe B không nhập lịch vào chuyến của nhà xe A');
-- đọc bằng quyền nền tảng (RLS của nhà xe B che mất chuyến của A)
reset role;
select is((select vehicle_id from public.trips where tenant_id = (select v from t.ids where k = 'A') and id = (select v from t.ids where k = 'T16')),
  (select v from t.ids where k = 'X2'), 'Chuyến của nhà xe A không bị nhà xe B sửa');


-- ---------------------------------------------------------------- 5) Một dòng phân công lỗi không được chặn chuyến hợp lệ khác.
-- Chuyến mới vẫn được tạo; nếu xe không hợp lệ thì chuyến đó giữ trạng thái chưa phân công.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
insert into t.sync_result
select public.sync_vexere_day_scoped(
  app.local_today() + 3, '{}'::uuid[],
  jsonb_build_array(jsonb_build_object(
    'route_id', (select v from t.ids where k = 'R'),
    'direction', 'di', 'depart_time', '19:00',
    'vehicle_id', '99999999-9999-9999-9999-999999999999', 'driver1', (select v from t.ids where k = 'D1')
  )),
  '[]'::jsonb, '{}'::uuid[], current_setting('app.test_vexere_scope')::jsonb
);
select is((select (result ->> 'partial_success')::boolean from t.sync_result), true,
  'RPC xác nhận cập nhật một phần khi một chuyến có lỗi phân công');
select is((select (result -> 'assignment_results' -> 0 ->> 'ok')::boolean from t.sync_result), false,
  'Lỗi xe của chuyến mới được trả riêng theo trip_id');
insert into t.ids
select 'T_NEW', (result -> 'created_trip_ids' ->> 0)::uuid from t.sync_result;
reset role;
select is((select count(*)::int from public.trips
  where tenant_id = (select v from t.ids where k = 'A')
    and route_id = (select v from t.ids where k = 'R')
    and service_date = app.local_today() + 3
    and to_char(depart_at at time zone 'Asia/Ho_Chi_Minh', 'HH24:MI') = '19:00'),
  1, 'Chuyến mới hợp lệ vẫn được tạo dù phân công xe của nó lỗi');
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T_NEW')),
  null, 'Chuyến có xe lỗi được giữ lại nhưng không gán xe giả');
select is((select count(*)::int from public.trip_crew
  where trip_id = (select v from t.ids where k = 'T_NEW') and active), 0,
  'Chuyến có xe lỗi không phát sinh tổ lái dở dang');

-- Thành công: tạo chuyến mới và hủy chuyến dư trong cùng một RPC.
select lives_ok(format(
  'select public.sync_vexere_day_scoped(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[], current_setting(''app.test_vexere_scope'')::jsonb)',
  app.local_today() + 3,
  '{}'::uuid[],
  jsonb_build_array(jsonb_build_object(
    'route_id', (select v from t.ids where k = 'R'),
    'direction', 'di', 'depart_time', '20:00',
    'vehicle_id', null, 'driver1', null
  )),
  '[]'::jsonb,
  array[(select v from t.ids where k = 'T7')]::uuid[]
), 'Tạo chuyến và hủy chuyến dư cùng transaction');

select is((select status from public.trips where id = (select v from t.ids where k = 'T7')),
  'huy', 'RPC atomic thực hiện hủy chuyến dư');
select is((select count(*)::int from public.trips
  where tenant_id = (select v from t.ids where k = 'A')
    and route_id = (select v from t.ids where k = 'R')
    and service_date = app.local_today() + 3
    and to_char(depart_at at time zone 'Asia/Ho_Chi_Minh', 'HH24:MI') = '20:00'),
  1, 'RPC atomic tạo đúng một chuyến mới');

-- Cùng payload add cũ chạy lại phải bị chặn sau khi lấy khóa ngày, không tạo chuyến thứ hai.
select throws_ok(format(
  'select public.sync_vexere_day_scoped(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[], current_setting(''app.test_vexere_scope'')::jsonb)',
  app.local_today() + 3,
  '{}'::uuid[],
  jsonb_build_array(jsonb_build_object(
    'route_id', (select v from t.ids where k = 'R'),
    'direction', 'di', 'depart_time', '20:00',
    'vehicle_id', null, 'driver1', null
  )),
  '[]'::jsonb,
  '{}'::uuid[]
), '23505', null, 'RPC từ chối payload cũ khi chuyến cùng khóa đã tồn tại');

select is((select count(*)::int from public.trips
  where tenant_id = (select v from t.ids where k = 'A')
    and route_id = (select v from t.ids where k = 'R')
    and service_date = app.local_today() + 3
    and to_char(depart_at at time zone 'Asia/Ho_Chi_Minh', 'HH24:MI') = '20:00'),
  1, 'Chạy lại payload cũ không tạo chuyến trùng');

-- Hai dòng add trùng khóa ngay trong một payload cũng phải bị từ chối.
select throws_ok(format(
  'select public.sync_vexere_day_scoped(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[], current_setting(''app.test_vexere_scope'')::jsonb)',
  app.local_today() + 4,
  '{}'::uuid[],
  jsonb_build_array(
    jsonb_build_object('route_id', (select v from t.ids where k = 'R'), 'direction', 'di', 'depart_time', '21:00', 'vehicle_id', null, 'driver1', null),
    jsonb_build_object('route_id', (select v from t.ids where k = 'R'), 'direction', 'di', 'depart_time', '21:00', 'vehicle_id', null, 'driver1', null)
  ),
  '[]'::jsonb,
  '{}'::uuid[]
), '22023', null, 'RPC từ chối hai chuyến mới trùng tuyến/chiều/ngày/giờ trong payload');

-- Null direction must fail closed before any trip is inserted.
select throws_ok(format(
  'select public.sync_vexere_day_scoped(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[], current_setting(''app.test_vexere_scope'')::jsonb)',
  app.local_today() + 3,
  '{}'::uuid[],
  jsonb_build_array(jsonb_build_object(
    'route_id', (select v from t.ids where k = 'R'),
    'direction', null, 'depart_time', '23:00', 'vehicle_id', null, 'driver1', null
  )),
  '[]'::jsonb,
  '{}'::uuid[]
), '22023', 'Payload chuyến mới thiếu tuyến/chiều/giờ hợp lệ',
  'RPC từ chối chuyến tăng cường thiếu chiều đi/về ngay tại bước xác thực');

-- ---------------------------------------------------------------- 6) Đồng bộ VeXeRe được cập nhật xe/lái cho chuyến đã xuất bến, giữ nguyên trạng thái lịch sử.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok(format(
  'select public.sync_vexere_day_scoped(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[], current_setting(''app.test_vexere_scope'')::jsonb)',
  app.local_today() + 3,
  '{}'::uuid[],
  '[]'::jsonb,
  jsonb_build_array(jsonb_build_object(
    'trip_id', (select v from t.ids where k = 'T6'),
    'route_id', (select route_id from public.trips where id = (select v from t.ids where k = 'T6')),
    'direction', (select direction from public.trips where id = (select v from t.ids where k = 'T6')),
    'depart_at', (select depart_at from public.trips where id = (select v from t.ids where k = 'T6')),
    'arrive_at', (select arrive_at from public.trips where id = (select v from t.ids where k = 'T6')),
    'vehicle_id', (select v from t.ids where k = 'X3'),
    'driver1', (select v from t.ids where k = 'D2')
  )),
  '{}'::uuid[]
), 'RPC atomic cho phép VeXeRe cập nhật xe/lái của chuyến đã xuất bến');
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T6')),
  (select v from t.ids where k = 'X3'), 'Chuyến đã xuất bến nhận xe mới theo VeXeRe');
select is((select staff_id from public.trip_crew where trip_id = (select v from t.ids where k = 'T6') and role = 'lai_xe_1'),
  (select v from t.ids where k = 'D2'), 'Chuyến đã xuất bến nhận lái xe mới theo VeXeRe');


-- ---------------------------------------------------------------- 7) Vé hiện hữu được giữ nguyên; đổi xe cùng loại/sơ đồ ghế tương thích vẫn được phép.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok($test$ select public.set_seat_layout(
  (select id from public.vehicle_types where code = 'G29'),
  1, 1,
  '[{"label":"A1","deck":1,"row":1,"col":1,"kind":"ghe"}]'::jsonb
) $test$, 'Tạo sơ đồ ghế kiểm thử A1');
select lives_ok($test$ select public.set_seat_layout(
  (select id from public.vehicle_types where code = 'G16'),
  1, 1,
  '[{"label":"B1","deck":1,"row":1,"col":1,"kind":"ghe"}]'::jsonb
) $test$, 'Tạo sơ đồ ghế khác loại B1');
reset role;

with b as (
  insert into public.bookings (tenant_id, code, created_by)
  values ((select v from t.ids where k = 'A'), 'VEXERE-ATOMIC-BOOKING', '00000000-0000-0000-0000-0000000000b1')
  returning id
)
insert into t.ids (k, v) select 'BOOK', id from b;

insert into public.seat_inventory (
  tenant_id, booking_id, trip_id, seat_label, from_stop_id, to_stop_id,
  from_idx, to_idx, price, status, hold_until, created_by
)
values (
  (select v from t.ids where k = 'A'), (select v from t.ids where k = 'BOOK'),
  (select v from t.ids where k = 'T16'), 'A1',
  (select id from public.stops where code = 'HN'),
  (select id from public.stops where code = 'VT'),
  0, 1, 100000, 'giu', now() + interval '5 minutes',
  '00000000-0000-0000-0000-0000000000b1'
);

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok(format(
  'select public.sync_vexere_day_scoped(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[], current_setting(''app.test_vexere_scope'')::jsonb)',
  app.local_today() + 3,
  '{}'::uuid[],
  '[]'::jsonb,
  jsonb_build_array(jsonb_build_object(
    'trip_id', (select v from t.ids where k = 'T16'),
    'route_id', (select route_id from public.trips where id = (select v from t.ids where k = 'T16')),
    'direction', (select direction from public.trips where id = (select v from t.ids where k = 'T16')),
    'depart_at', (select depart_at from public.trips where id = (select v from t.ids where k = 'T16')),
    'arrive_at', (select arrive_at from public.trips where id = (select v from t.ids where k = 'T16')),
    'vehicle_id', (select v from t.ids where k = 'X1'),
    'driver1', null
  )),
  '{}'::uuid[]
), 'DB cho phép đổi xe cùng sơ đồ ghế khi chuyến có vé hiệu lực');
reset role;
select is((select count(*)::int from public.seat_inventory where trip_id = (select v from t.ids where k = 'T16') and status = 'giu'),
  1, 'Vé giữ chỗ và trạng thái vé không bị sửa khi đổi xe tương thích');
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T16')),
  (select v from t.ids where k = 'X1'), 'Xe T16 đổi theo VeXeRe vì sơ đồ ghế tương thích');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok(format(
  'select public.sync_vexere_day_scoped(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[], current_setting(''app.test_vexere_scope'')::jsonb)',
  app.local_today() + 3,
  '{}'::uuid[],
  '[]'::jsonb,
  jsonb_build_array(jsonb_build_object(
    'trip_id', (select v from t.ids where k = 'T16'),
    'route_id', (select route_id from public.trips where id = (select v from t.ids where k = 'T16')),
    'direction', (select direction from public.trips where id = (select v from t.ids where k = 'T16')),
    'depart_at', (select depart_at from public.trips where id = (select v from t.ids where k = 'T16')),
    'arrive_at', (select arrive_at from public.trips where id = (select v from t.ids where k = 'T16')),
    'vehicle_id', (select v from t.ids where k = 'X4'),
    'driver1', null
  )),
  '{}'::uuid[]
), 'Vexere vẫn đổi xe khác sơ đồ ghế; không xóa hoặc sửa vé hiện hữu');
reset role;
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T16')),
  (select v from t.ids where k = 'X4'), 'T16 nhận đúng xe Vexere dù sơ đồ ghế khác');
select is((select count(*)::int from public.seat_inventory where trip_id = (select v from t.ids where k = 'T16') and status = 'giu'),
  1, 'Vé giữ chỗ vẫn nguyên vẹn sau khi đổi xe khác sơ đồ');

select throws_ok(format(
  'insert into public.seat_inventory (tenant_id, booking_id, trip_id, seat_label, from_stop_id, to_stop_id, from_idx, to_idx, price, status, hold_until, created_by) values (%L, %L, %L, %L, %L, %L, 0, 1, 100000, %L, now() + interval ''5 minutes'', %L)',
  (select v from t.ids where k = 'A'),
  (select v from t.ids where k = 'BOOK'),
  (select v from t.ids where k = 'T7'),
  'A1',
  (select id from public.stops where code = 'HN'),
  (select id from public.stops where code = 'VT'),
  'giu',
  '00000000-0000-0000-0000-0000000000b1'
), '22023', null, 'Trigger khóa vé không cho bán muộn vào chuyến đã hủy');

select ok(position('public.import_schedule(v_all_rows, ''Tab Vexere'', ''{}''::uuid[])' in pg_catalog.pg_get_functiondef('public.sync_vexere_day(date, uuid[], jsonb, jsonb, uuid[])'::regprocedure)) > 0,
  'RPC atomic Tab Vexere truyền scope rỗng để không gỡ phân công chuyến ngoài batch');


-- ---------------------------------------------------------------- 8) Reopen/cancel ID arrays use explicit unnest output-column aliases.
select throws_ok(format(
  'select public.sync_vexere_day_scoped(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[], current_setting(''app.test_vexere_scope'')::jsonb)',
  app.local_today() + 3,
  array[(select v from t.ids where k = 'T7')]::uuid[],
  '[]'::jsonb, '[]'::jsonb, '{}'::uuid[]
), '22023', 'Mọi chuyến mở lại theo Vexere phải có dòng snapshot đầy đủ, kể cả xe/lái NULL',
  'RPC không cho mở lại chuyến nếu thiếu dòng snapshot nguồn');

select lives_ok(format(
  'select public.sync_vexere_day_scoped(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[], current_setting(''app.test_vexere_scope'')::jsonb)',
  app.local_today() + 3,
  array[(select v from t.ids where k = 'T7')]::uuid[],
  '[]'::jsonb,
  jsonb_build_array(jsonb_build_object(
    'trip_id', (select v from t.ids where k = 'T7'),
    'route_id', (select route_id from public.trips where id = (select v from t.ids where k = 'T7')),
    'direction', (select direction from public.trips where id = (select v from t.ids where k = 'T7')),
    'depart_at', (select depart_at from public.trips where id = (select v from t.ids where k = 'T7')),
    'arrive_at', (select arrive_at from public.trips where id = (select v from t.ids where k = 'T7')),
    'vehicle_id', null, 'driver1', null
  )),
  '{}'::uuid[]
), 'RPC atomic mở lại chuyến bằng p_reopen_ids và áp dụng dòng snapshot trống xe/lái');
select is((select status from public.trips where id = (select v from t.ids where k = 'T7')),
  'mo', 'Chuyến được mở lại đúng trạng thái');
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T7')),
  null::uuid, 'Chuyến mở lại không giữ xe cũ khi Vexere không gửi phân công');
select is((select count(*)::int from public.trip_crew where trip_id = (select v from t.ids where k = 'T7') and active),
  0, 'Chuyến mở lại không giữ tổ lái cũ khi Vexere không gửi phân công');

select lives_ok(format(
  'select public.sync_vexere_day_scoped(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[], current_setting(''app.test_vexere_scope'')::jsonb)',
  app.local_today() + 3,
  '{}'::uuid[],
  '[]'::jsonb,
  '[]'::jsonb,
  array[(select v from t.ids where k = 'T7')]::uuid[]
), 'RPC atomic hủy lại chuyến bằng p_cancel_ids');
select is((select status from public.trips where id = (select v from t.ids where k = 'T7')),
  'huy', 'Chuyến được hủy lại đúng trạng thái');


-- ---------------------------------------------------------------- 9) Full reconciliation: soft-cancel thiếu phân công giữ nguyên vé và giao dịch.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok(format(
  'select public.sync_vexere_day_scoped(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[], current_setting(''app.test_vexere_scope'')::jsonb)',
  app.local_today() + 3,
  '{}'::uuid[],
  '[]'::jsonb,
  '[]'::jsonb,
  array[(select v from t.ids where k = 'T16')]::uuid[]
), 'Vexere được hủy chuyến có vé theo trạng thái nguồn');
reset role;
select is((select status from public.trips where id = (select v from t.ids where k = 'T16')),
  'huy', 'Trạng thái chuyến cập nhật theo Vexere dù còn vé');
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T16')),
  null::uuid, 'Phân công cũ được gỡ theo trạng thái nguồn');
select is((select count(*)::int from public.seat_inventory where trip_id = (select v from t.ids where k = 'T16') and status = 'giu'),
  1, 'Vé giữ chỗ được bảo toàn nguyên trạng khi chuyến chuyển trạng thái hủy');

-- Vexere là nguồn chuẩn: xe/lái trùng lịch phải được ghi nhận thành cảnh báo,
-- không được chặn chuyến nguồn hoặc rollback cả ngày.
select lives_ok(format(
  'select public.sync_vexere_day_scoped(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[], current_setting(''app.test_vexere_scope'')::jsonb)',
  app.local_today() + 3,
  '{}'::uuid[],
  jsonb_build_array(jsonb_build_object(
    'route_id', (select v from t.ids where k = 'R'),
    'direction', 'di', 'depart_time', '09:00',
    'vehicle_id', (select v from t.ids where k = 'X1'),
    'driver1', (select v from t.ids where k = 'D2')
  )),
  '[]'::jsonb,
  '{}'::uuid[]
), 'Vexere vẫn đồng bộ chuyến mới dù xe/lái trùng lịch; xung đột không rollback ngày');

insert into t.ids
select 'T_VEXERE_CONFLICT', id
from public.trips
where tenant_id = (select v from t.ids where k = 'A')
  and route_id = (select v from t.ids where k = 'R')
  and service_date = app.local_today() + 3
  and to_char(depart_at at time zone 'Asia/Ho_Chi_Minh', 'HH24:MI') = '09:00'
on conflict (k) do update set v = excluded.v;

select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T_VEXERE_CONFLICT')),
  (select v from t.ids where k = 'X1'), 'Lưu xe đúng theo nguồn Vexere dù xe đang có chuyến chồng giờ');
select is((select staff_id from public.trip_crew where trip_id = (select v from t.ids where k = 'T_VEXERE_CONFLICT') and role = 'lai_xe_1'),
  (select v from t.ids where k = 'D2'), 'Lưu lái xe đúng theo nguồn Vexere dù lái đang có chuyến chồng giờ');
select ok(exists (
  select 1 from public.vexere_assignment_conflicts
  where tenant_id = (select v from t.ids where k = 'A')
    and source_trip_id = (select v from t.ids where k = 'T_VEXERE_CONFLICT')
    and conflicting_trip_id = (select v from t.ids where k = 'T6')
    and conflict_type = 'driver'
    and resolved_at is null
), 'Ghi nhận riêng cảnh báo lái xe trùng với T6');
select lives_ok(format(
  'select public.sync_vexere_day_scoped(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[], current_setting(''app.test_vexere_scope'')::jsonb)',
  app.local_today() + 3, '{}'::uuid[], '[]'::jsonb, '[]'::jsonb,
  array[(select v from t.ids where k = 'T_VEXERE_CONFLICT')]::uuid[]
), 'Vexere hủy chuyến nguồn có cảnh báo xung đột');
reset role;
select is((select count(*)::int from public.vexere_assignment_conflicts
  where tenant_id = (select v from t.ids where k = 'A')
    and source_trip_id = (select v from t.ids where k = 'T_VEXERE_CONFLICT')
    and resolved_at is null), 0,
  'Hủy theo Vexere tự đóng toàn bộ cảnh báo xe/lái cũ của chuyến');
select is((select count(*)::int from public.trips
  where tenant_id = (select v from t.ids where k = 'A')
    and route_id = (select v from t.ids where k = 'R')
    and service_date = app.local_today() + 3
    and to_char(depart_at at time zone 'Asia/Ho_Chi_Minh', 'HH24:MI') = '09:00'),
  1, 'Chuyến nguồn Vexere được lưu chính xác một lần dù có xung đột');

-- Chuyến mới thiếu tài xế vẫn được tạo và giữ trạng thái hoạt động theo nguồn.
select lives_ok(format(
  'select public.sync_vexere_day_scoped(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[], current_setting(''app.test_vexere_scope'')::jsonb)',
  app.local_today() + 3,
  '{}'::uuid[],
  jsonb_build_array(jsonb_build_object(
    'route_id', (select v from t.ids where k = 'R'),
    'direction', 'di', 'depart_time', '20:30',
    'vehicle_id', (select v from t.ids where k = 'X1'), 'driver1', null
  )),
  '[]'::jsonb,
  '{}'::uuid[]
), 'Chuyến mới thiếu tài xế vẫn được tạo và giữ trạng thái hoạt động');
insert into t.ids select 'T_UNASSIGNED', id from public.trips
 where tenant_id = (select v from t.ids where k = 'A')
   and route_id = (select v from t.ids where k = 'R')
   and service_date = app.local_today() + 3
   and to_char(depart_at at time zone 'Asia/Ho_Chi_Minh', 'HH24:MI') = '20:30';
select is((select status from public.trips where id = (select v from t.ids where k = 'T_UNASSIGNED')),
  'mo', 'Chuyến mới thiếu tài xế vẫn là chuyến mở theo nguồn');
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T_UNASSIGNED')),
  (select v from t.ids where k = 'X1'), 'Chuyến mới giữ đúng xe nguồn dù thiếu tài xế');
select is((select count(*)::int from public.trip_crew where trip_id = (select v from t.ids where k = 'T_UNASSIGNED') and active),
  0, 'Chuyến mới thiếu tài xế không tự sinh tổ lái');

-- Chuyến mới không có cả xe lẫn lái vẫn là chuyến hoạt động; không tự hủy/ẩn.
select lives_ok(format(
  'select public.sync_vexere_day_scoped(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[], current_setting(''app.test_vexere_scope'')::jsonb)',
  app.local_today() + 3, '{}'::uuid[],
  jsonb_build_array(jsonb_build_object(
    'route_id', (select v from t.ids where k = 'R'),
    'direction', 'di', 'depart_time', '20:45',
    'vehicle_id', null, 'driver1', null
  )), '[]'::jsonb, '{}'::uuid[]
), 'Chuyến mới trống cả xe/lái vẫn được tạo theo Vexere');
insert into t.ids select 'T_UNASSIGNED_BOTH', id from public.trips
 where tenant_id = (select v from t.ids where k = 'A')
   and route_id = (select v from t.ids where k = 'R')
   and service_date = app.local_today() + 3
   and to_char(depart_at at time zone 'Asia/Ho_Chi_Minh', 'HH24:MI') = '20:45';
select is((select status from public.trips where id = (select v from t.ids where k = 'T_UNASSIGNED_BOTH')),
  'mo', 'Chuyến không xe/lái vẫn giữ trạng thái mở');
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T_UNASSIGNED_BOTH')),
  null::uuid, 'Chuyến không xe/lái giữ xe trống theo nguồn');
select is((select count(*)::int from public.trip_crew where trip_id = (select v from t.ids where k = 'T_UNASSIGNED_BOTH') and active),
  0, 'Chuyến không xe/lái không tự sinh phân công');

-- ---------------------------------------------------------------- 10) Full batch giải phóng mọi phân công cũ trước khi áp trạng thái cuối (đổi xe/lái chéo).
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok($$ select public.add_extra_trip((select v from t.ids where k = 'R'), 'di', app.local_today() + 3, '21:00', null) $$,
  'Tạo chuyến T20 cho kiểm thử đổi phân công chéo');
select lives_ok($$ select public.add_extra_trip((select v from t.ids where k = 'R'), 'di', app.local_today() + 3, '22:00', null) $$,
  'Tạo chuyến T21 cho kiểm thử đổi phân công chéo');
insert into t.ids select 'T20', id from public.trips
 where route_id = (select v from t.ids where k = 'R') and service_date = app.local_today() + 3
   and to_char(depart_at at time zone 'Asia/Ho_Chi_Minh', 'HH24:MI') = '21:00';
insert into t.ids select 'T21', id from public.trips
 where route_id = (select v from t.ids where k = 'R') and service_date = app.local_today() + 3
   and to_char(depart_at at time zone 'Asia/Ho_Chi_Minh', 'HH24:MI') = '22:00';
select lives_ok(format('select public.assign_trip(%L, %L, %L, null, null, null)',
  (select v from t.ids where k = 'T20'), (select v from t.ids where k = 'X1'), (select v from t.ids where k = 'D1')),
  'Xếp ban đầu X1/D1 cho T20');
select lives_ok(format('select public.assign_trip(%L, %L, %L, null, null, null)',
  (select v from t.ids where k = 'T21'), (select v from t.ids where k = 'X2'), (select v from t.ids where k = 'D2')),
  'Xếp ban đầu X2/D2 cho T21');
reset role;
insert into public.trip_crew (tenant_id, trip_id, role, staff_id, during, active)
select (select v from t.ids where k = 'A'), (select v from t.ids where k = 'T20'), v.role, v.staff_id,
       tstzrange(t.depart_at, t.arrive_at), true
from public.trips t
cross join (values
  ('lai_xe_2'::text, (select v from t.ids where k = 'D3')),
  ('phu_xe'::text, (select v from t.ids where k = 'P1'))
) as v(role, staff_id)
where t.id = (select v from t.ids where k = 'T20');

reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok(format(
  'select public.sync_vexere_day_scoped(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[], current_setting(''app.test_vexere_scope'')::jsonb)',
  app.local_today() + 3,
  '{}'::uuid[],
  '[]'::jsonb,
  jsonb_build_array(
    jsonb_build_object(
    'trip_id', (select v from t.ids where k = 'T20'),
    'route_id', (select route_id from public.trips where id = (select v from t.ids where k = 'T20')),
    'direction', (select direction from public.trips where id = (select v from t.ids where k = 'T20')),
    'depart_at', (select depart_at from public.trips where id = (select v from t.ids where k = 'T20')),
    'arrive_at', (select arrive_at from public.trips where id = (select v from t.ids where k = 'T20')),
    'vehicle_id', (select v from t.ids where k = 'X2'), 'driver1', (select v from t.ids where k = 'D2')),
    jsonb_build_object(
    'trip_id', (select v from t.ids where k = 'T21'),
    'route_id', (select route_id from public.trips where id = (select v from t.ids where k = 'T21')),
    'direction', (select direction from public.trips where id = (select v from t.ids where k = 'T21')),
    'depart_at', (select depart_at from public.trips where id = (select v from t.ids where k = 'T21')),
    'arrive_at', (select arrive_at from public.trips where id = (select v from t.ids where k = 'T21')),
    'vehicle_id', (select v from t.ids where k = 'X1'), 'driver1', (select v from t.ids where k = 'D1'))
  ),
  '{}'::uuid[]
), 'Full batch cho phép hoán đổi xe/lái giữa hai chuyến đang chồng giờ');
reset role;
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T20')),
  (select v from t.ids where k = 'X2'), 'T20 nhận xe X2 sau khi giải phóng toàn batch');
select is((select staff_id from public.trip_crew where trip_id = (select v from t.ids where k = 'T20') and role = 'lai_xe_1' and active),
  (select v from t.ids where k = 'D2'), 'T20 nhận lái D2 sau khi giải phóng toàn batch');
select is((select count(*)::int from public.trip_crew where trip_id = (select v from t.ids where k = 'T20')
  and role in ('lai_xe_2', 'phu_xe') and active), 0,
  'Vexere không gửi lái phụ/phụ xe: gỡ phân công đang hoạt động');
select ok(exists (select 1 from public.trip_crew_history
  where tenant_id = (select v from t.ids where k = 'A')
    and trip_id = (select v from t.ids where k = 'T20')
    and role = 'lai_xe_1' and staff_id = (select v from t.ids where k = 'D1')),
  'Lịch sử lái chính cũ được lưu khi Vexere thay tài');
select ok(exists (select 1 from public.trip_crew_history
  where tenant_id = (select v from t.ids where k = 'A')
    and trip_id = (select v from t.ids where k = 'T21')
    and role = 'lai_xe_1' and staff_id = (select v from t.ids where k = 'D2')
    and change_source = 'vexere'),
  'Lịch sử lái chính T21 chỉ được ghi khi đổi phân công thành công');
select ok(exists (select 1 from public.trip_crew_history
  where tenant_id = (select v from t.ids where k = 'A')
    and trip_id = (select v from t.ids where k = 'T20')
    and role = 'lai_xe_1' and staff_id = (select v from t.ids where k = 'D1')
    and change_source = 'vexere'),
  'Lịch sử ghi rõ nguồn thay đổi là Vexere');
select ok(exists (select 1 from public.trip_crew_history
  where tenant_id = (select v from t.ids where k = 'A')
    and trip_id = (select v from t.ids where k = 'T20')
    and role = 'lai_xe_2' and staff_id = (select v from t.ids where k = 'D3')),
  'Lịch sử lái phụ được lưu khi Vexere không còn gửi vai trò này');
select ok(exists (select 1 from public.trip_crew_history
  where tenant_id = (select v from t.ids where k = 'A')
    and trip_id = (select v from t.ids where k = 'T20')
    and role = 'phu_xe' and staff_id = (select v from t.ids where k = 'P1')),
  'Lịch sử phụ xe được lưu khi Vexere không còn gửi vai trò này');
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T21')),
  (select v from t.ids where k = 'X1'), 'T21 nhận xe X1 sau khi giải phóng toàn batch');
select is((select staff_id from public.trip_crew where trip_id = (select v from t.ids where k = 'T21') and role = 'lai_xe_1' and active),
  (select v from t.ids where k = 'D1'), 'T21 nhận lái D1 sau khi giải phóng toàn batch');
-- Seed legacy/manual secondary roles so a failed Vexere row must restore all
-- pre-import crew roles, not just the primary driver.
insert into public.trip_crew (tenant_id, trip_id, role, staff_id, during, active)
select (select v from t.ids where k = 'A'), (select v from t.ids where k = 'T21'), v.role, v.staff_id,
       case when v.role = 'lai_xe_2'
            then tstzrange(t.depart_at + interval '10 minutes', t.arrive_at - interval '10 minutes', '[)')
            else tstzrange(t.depart_at + interval '5 minutes', t.arrive_at - interval '5 minutes', '[)')
       end, true
from public.trips t
cross join (values
  ('lai_xe_2'::text, (select v from t.ids where k = 'D3')),
  ('phu_xe'::text, (select v from t.ids where k = 'P1'))
) as v(role, staff_id)
where t.id = (select v from t.ids where k = 'T21');
create table t.failed_trip_crew_snapshot as
select role, staff_id, during from public.trip_crew
where trip_id = (select v from t.ids where k = 'T21') and active;

-- Capture the exact pre-import ranges/times. The route duration is data-driven;
-- assertions must compare to the original snapshot, not hard-coded clock values.
create table t.crew_range_snapshot as
select trip_id, role, staff_id, lower(during) as lower_at, upper(during) as upper_at
from public.trip_crew
where trip_id = (select v from t.ids where k = 'T20')
  and role in ('lai_xe_2', 'phu_xe');
create table t.trip_time_snapshot as
select id, depart_at, arrive_at
from public.trips where id = (select v from t.ids where k = 'T21');

-- Dòng thứ hai lỗi nghiệp vụ: chỉ T21 bị giữ nguyên, T20 hợp lệ vẫn cập nhật.
-- Snapshot identity và kết quả từng dòng vẫn phải đầy đủ, không được rollback toàn bộ ngày.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select is((
  public.import_schedule_atomic_auto(
    jsonb_build_array(
      jsonb_build_object(
        'trip_id', (select v from t.ids where k = 'T20'),
        'route_id', (select v from t.ids where k = 'R'),
        'direction', 'di',
        'vehicle_id', (select v from t.ids where k = 'X3'),
        'driver1', (select v from t.ids where k = 'D2'),
        'depart_at', (app.local_today() + 3 + time '21:15')::timestamp at time zone 'Asia/Ho_Chi_Minh',
        'arrive_at', (app.local_today() + 3 + time '23:15')::timestamp at time zone 'Asia/Ho_Chi_Minh'
      ),
      jsonb_build_object(
        'trip_id', (select v from t.ids where k = 'T21'),
        'route_id', (select v from t.ids where k = 'R'),
        'direction', 'di',
        'vehicle_id', '99999999-9999-9999-9999-999999999999',
        'driver1', (select v from t.ids where k = 'D2'),
        'depart_at', (app.local_today() + 3 + time '22:30')::timestamp at time zone 'Asia/Ho_Chi_Minh',
        'arrive_at', (app.local_today() + 4 + time '01:30')::timestamp at time zone 'Asia/Ho_Chi_Minh'
      )
    ),
    'lịch Vexere', array[(select v from t.ids where k = 'R')]::uuid[],
    '{}'::uuid[], '{}'::uuid[], null,
    '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, '[]'::jsonb
  )->1->>'ok'
)::boolean, false, 'Lỗi T21 được trả riêng thay vì rollback T20');
select is(current_setting('app.vexere_auto_apply', true), 'off',
  'RPC auto-apply khôi phục cờ transaction trước khi trả kết quả');
reset role;
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T20')),
  (select v from t.ids where k = 'X3'), 'T20 hợp lệ vẫn nhận xe Vexere');
select is((select staff_id from public.trip_crew where trip_id = (select v from t.ids where k = 'T20') and role = 'lai_xe_1' and active),
  (select v from t.ids where k = 'D2'), 'T20 hợp lệ vẫn giữ lái đúng snapshot');
select is((select lower(during) from public.trip_crew where trip_id = (select v from t.ids where k = 'T20')
  and role = 'lai_xe_1' and active),
  (app.local_today() + 3 + time '21:15')::timestamp at time zone 'Asia/Ho_Chi_Minh',
  'Đổi giờ Vexere vẫn cập nhật khung giờ của tổ lái đang hoạt động');
select is((select lower(during) from public.trip_crew where trip_id = (select v from t.ids where k = 'T20')
  and role = 'lai_xe_2' and staff_id = (select v from t.ids where k = 'D3') and not active),
  (select lower_at from t.crew_range_snapshot where role = 'lai_xe_2'),
  'Đổi giờ Vexere không sửa mốc bắt đầu của dòng lịch sử lái phụ đã inactive');
select is((select upper(during) from public.trip_crew where trip_id = (select v from t.ids where k = 'T20')
  and role = 'lai_xe_2' and staff_id = (select v from t.ids where k = 'D3') and not active),
  (select upper_at from t.crew_range_snapshot where role = 'lai_xe_2'),
  'Đổi giờ Vexere không sửa mốc kết thúc của dòng lịch sử lái phụ đã inactive');
select is((select lower(during) from public.trip_crew where trip_id = (select v from t.ids where k = 'T20')
  and role = 'phu_xe' and staff_id = (select v from t.ids where k = 'P1') and not active),
  (select lower_at from t.crew_range_snapshot where role = 'phu_xe'),
  'Đổi giờ Vexere không sửa khung lịch sử phụ xe đã inactive');
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T21')),
  (select v from t.ids where k = 'X1'), 'T21 lỗi giữ nguyên xe cũ');
select is((select staff_id from public.trip_crew where trip_id = (select v from t.ids where k = 'T21') and role = 'lai_xe_1' and active),
  (select v from t.ids where k = 'D1'), 'T21 lỗi giữ nguyên lái cũ');
select is((select staff_id from public.trip_crew where trip_id = (select v from t.ids where k = 'T21') and role = 'lai_xe_2' and active),
  (select v from t.ids where k = 'D3'), 'T21 lỗi phải khôi phục cả lái phụ cũ');
select is((select staff_id from public.trip_crew where trip_id = (select v from t.ids where k = 'T21') and role = 'phu_xe' and active),
  (select v from t.ids where k = 'P1'), 'T21 lỗi phải khôi phục cả phụ xe cũ');
select is((select during from public.trip_crew where trip_id = (select v from t.ids where k = 'T21') and role = 'lai_xe_2' and active),
  (select during from t.failed_trip_crew_snapshot where role = 'lai_xe_2'),
  'T21 lỗi khôi phục chính xác khung giờ lái phụ đã có');
select is((select during from public.trip_crew where trip_id = (select v from t.ids where k = 'T21') and role = 'phu_xe' and active),
  (select during from t.failed_trip_crew_snapshot where role = 'phu_xe'),
  'T21 lỗi khôi phục chính xác khung giờ phụ xe đã có');
select ok(not exists (select 1 from public.trip_crew_history
  where tenant_id = (select v from t.ids where k = 'A')
    and trip_id = (select v from t.ids where k = 'T21')
    and role = 'lai_xe_1' and staff_id = (select v from t.ids where k = 'D1')),
  'Dòng T21 thất bại không ghi nhầm lịch sử loại bỏ lái chính cũ');
select is((select depart_at from public.trips where id = (select v from t.ids where k = 'T21')),
  (select depart_at from t.trip_time_snapshot), 'T21 lỗi phải khôi phục giờ xuất bến cũ, không giữ giờ Vexere dở dang');
select is((select arrive_at from public.trips where id = (select v from t.ids where k = 'T21')),
  (select arrive_at from t.trip_time_snapshot), 'T21 lỗi phải khôi phục giờ đến cũ');
select is((select lower(during) from public.trip_crew where trip_id = (select v from t.ids where k = 'T21') and role = 'lai_xe_1' and active),
  (select depart_at from public.trips where id = (select v from t.ids where k = 'T21')),
  'Tổ lái T21 phải được khôi phục đúng khung giờ cũ');

-- T21 ngoài batch giữ nguyên phân công. Vexere vẫn được áp dụng T20;
-- xung đột được ghi nhận, không được chặn snapshot hoặc tự gỡ T21.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok(format(
  'select public.sync_vexere_day_scoped(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[], current_setting(''app.test_vexere_scope'')::jsonb)',
  app.local_today() + 3, '{}'::uuid[], '[]'::jsonb,
  jsonb_build_array(jsonb_build_object(
    'trip_id', (select v from t.ids where k = 'T20'),
    'route_id', (select route_id from public.trips where id = (select v from t.ids where k = 'T20')),
    'direction', (select direction from public.trips where id = (select v from t.ids where k = 'T20')),
    'depart_at', (select depart_at from public.trips where id = (select v from t.ids where k = 'T20')),
    'arrive_at', (select arrive_at from public.trips where id = (select v from t.ids where k = 'T20')),
    'vehicle_id', (select v from t.ids where k = 'X1'), 'driver1', (select v from t.ids where k = 'D2'))), '{}'::uuid[]
), 'Vexere vẫn gán xe đang được chuyến ngoài batch sử dụng');
reset role;
select ok(exists (select 1 from public.vexere_assignment_conflicts
  where tenant_id = (select v from t.ids where k = 'A')
    and source_trip_id = (select v from t.ids where k = 'T20')
    and conflicting_trip_id = (select v from t.ids where k = 'T21')
    and conflict_type = 'vehicle' and resolved_at is null),
  'Xung đột xe được ghi cảnh báo, không sửa chuyến ngoài batch');
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok(format(
  'select public.sync_vexere_day_scoped(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[], current_setting(''app.test_vexere_scope'')::jsonb)',
  app.local_today() + 3, '{}'::uuid[], '[]'::jsonb,
  jsonb_build_array(jsonb_build_object(
    'trip_id', (select v from t.ids where k = 'T20'),
    'route_id', (select route_id from public.trips where id = (select v from t.ids where k = 'T20')),
    'direction', (select direction from public.trips where id = (select v from t.ids where k = 'T20')),
    'depart_at', (select depart_at from public.trips where id = (select v from t.ids where k = 'T20')),
    'arrive_at', (select arrive_at from public.trips where id = (select v from t.ids where k = 'T20')),
    'vehicle_id', (select v from t.ids where k = 'X2'), 'driver1', (select v from t.ids where k = 'D1'))), '{}'::uuid[]
), 'Vexere vẫn gán lái đang được chuyến ngoài batch sử dụng');
reset role;
select ok(exists (select 1 from public.vexere_assignment_conflicts
  where tenant_id = (select v from t.ids where k = 'A')
    and source_trip_id = (select v from t.ids where k = 'T20')
    and conflicting_trip_id = (select v from t.ids where k = 'T21')
    and conflict_type = 'driver' and resolved_at is null),
  'Xung đột lái được ghi cảnh báo, không sửa chuyến ngoài batch');
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T21')),
  (select v from t.ids where k = 'X1'), 'Chuyến ngoài batch giữ nguyên xe sau xung đột');
select is((select staff_id from public.trip_crew where trip_id = (select v from t.ids where k = 'T21') and role = 'lai_xe_1' and active),
  (select v from t.ids where k = 'D1'), 'Chuyến ngoài batch giữ nguyên lái sau xung đột');
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T20')),
  (select v from t.ids where k = 'X2'), 'Chuyến trong batch nhận xe Vexere mới nhất');
select is((select staff_id from public.trip_crew where trip_id = (select v from t.ids where k = 'T20') and role = 'lai_xe_1' and active),
  (select v from t.ids where k = 'D1'), 'Chuyến trong batch nhận lái Vexere mới nhất');

-- Hoán đổi riêng xe, sau đó hoán đổi riêng lái: mỗi thao tác giữ nguyên
-- phân công còn lại và được kiểm tra bằng cách đọc lại dữ liệu đã ghi.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok(format(
  'select public.sync_vexere_day_scoped(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[], current_setting(''app.test_vexere_scope'')::jsonb)',
  app.local_today() + 3, '{}'::uuid[], '[]'::jsonb,
  jsonb_build_array(
    jsonb_build_object(
    'trip_id', (select v from t.ids where k = 'T20'),
    'route_id', (select route_id from public.trips where id = (select v from t.ids where k = 'T20')),
    'direction', (select direction from public.trips where id = (select v from t.ids where k = 'T20')),
    'depart_at', (select depart_at from public.trips where id = (select v from t.ids where k = 'T20')),
    'arrive_at', (select arrive_at from public.trips where id = (select v from t.ids where k = 'T20')),
    'vehicle_id', (select v from t.ids where k = 'X1'), 'driver1', (select v from t.ids where k = 'D2')),
    jsonb_build_object(
    'trip_id', (select v from t.ids where k = 'T21'),
    'route_id', (select route_id from public.trips where id = (select v from t.ids where k = 'T21')),
    'direction', (select direction from public.trips where id = (select v from t.ids where k = 'T21')),
    'depart_at', (select depart_at from public.trips where id = (select v from t.ids where k = 'T21')),
    'arrive_at', (select arrive_at from public.trips where id = (select v from t.ids where k = 'T21')),
    'vehicle_id', (select v from t.ids where k = 'X2'), 'driver1', (select v from t.ids where k = 'D1'))
  ), '{}'::uuid[]
), 'Hoán đổi riêng xe giữa hai chuyến');
reset role;
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T20')),
  (select v from t.ids where k = 'X1'), 'Hoán đổi xe: T20 nhận X1');
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T21')),
  (select v from t.ids where k = 'X2'), 'Hoán đổi xe: T21 nhận X2');
select is((select staff_id from public.trip_crew where trip_id = (select v from t.ids where k = 'T20') and role = 'lai_xe_1' and active),
  (select v from t.ids where k = 'D2'), 'Hoán đổi xe: T20 giữ D2');
select is((select staff_id from public.trip_crew where trip_id = (select v from t.ids where k = 'T21') and role = 'lai_xe_1' and active),
  (select v from t.ids where k = 'D1'), 'Hoán đổi xe: T21 giữ D1');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok(format(
  'select public.sync_vexere_day_scoped(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[], current_setting(''app.test_vexere_scope'')::jsonb)',
  app.local_today() + 3, '{}'::uuid[], '[]'::jsonb,
  jsonb_build_array(
    jsonb_build_object(
    'trip_id', (select v from t.ids where k = 'T20'),
    'route_id', (select route_id from public.trips where id = (select v from t.ids where k = 'T20')),
    'direction', (select direction from public.trips where id = (select v from t.ids where k = 'T20')),
    'depart_at', (select depart_at from public.trips where id = (select v from t.ids where k = 'T20')),
    'arrive_at', (select arrive_at from public.trips where id = (select v from t.ids where k = 'T20')),
    'vehicle_id', (select v from t.ids where k = 'X1'), 'driver1', (select v from t.ids where k = 'D1')),
    jsonb_build_object(
    'trip_id', (select v from t.ids where k = 'T21'),
    'route_id', (select route_id from public.trips where id = (select v from t.ids where k = 'T21')),
    'direction', (select direction from public.trips where id = (select v from t.ids where k = 'T21')),
    'depart_at', (select depart_at from public.trips where id = (select v from t.ids where k = 'T21')),
    'arrive_at', (select arrive_at from public.trips where id = (select v from t.ids where k = 'T21')),
    'vehicle_id', (select v from t.ids where k = 'X2'), 'driver1', (select v from t.ids where k = 'D2'))
  ), '{}'::uuid[]
), 'Hoán đổi riêng tài xế giữa hai chuyến');
reset role;
select is((select staff_id from public.trip_crew where trip_id = (select v from t.ids where k = 'T20') and role = 'lai_xe_1' and active),
  (select v from t.ids where k = 'D1'), 'Hoán đổi lái: T20 nhận D1');
select is((select staff_id from public.trip_crew where trip_id = (select v from t.ids where k = 'T21') and role = 'lai_xe_1' and active),
  (select v from t.ids where k = 'D2'), 'Hoán đổi lái: T21 nhận D2');
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T20')),
  (select v from t.ids where k = 'X1'), 'Hoán đổi lái: T20 giữ X1');
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T21')),
  (select v from t.ids where k = 'X2'), 'Hoán đổi lái: T21 giữ X2');

-- ---------------------------------------------------------------- 11) Manual M03 import RPC: explicit overload + atomic reopen/assign/cancel.
select ok(
  to_regprocedure('public.import_schedule_atomic(jsonb,text,uuid[],uuid[],uuid[],text)') is not null,
  'Có RPC import_schedule_atomic với chữ ký tường minh'
);
select ok(
  has_function_privilege('authenticated', 'public.import_schedule_atomic(jsonb,text,uuid[],uuid[],uuid[],text)', 'EXECUTE'),
  'Người dùng đã xác thực được gọi RPC nhập lịch nguyên tử'
);
select ok(
  position('public.import_schedule(p_rows, p_src, coalesce(p_scope' in
    pg_catalog.pg_get_functiondef('public.import_schedule_atomic(jsonb,text,uuid[],uuid[],uuid[],text)'::regprocedure)) > 0,
  'RPC nguyên tử gọi đúng overload import_schedule ba tham số'
);
select ok(
  position('public.reopen_trip(v_trip_id)' in
    pg_catalog.pg_get_functiondef('public.import_schedule_atomic(jsonb,text,uuid[],uuid[],uuid[],text)'::regprocedure)) > 0
  and position('public.cancel_trip(' in
    pg_catalog.pg_get_functiondef('public.import_schedule_atomic(jsonb,text,uuid[],uuid[],uuid[],text)'::regprocedure)) > 0,
  'Khôi phục và hủy chuyến nằm trong cùng RPC nguyên tử'
);

-- ---------------------------------------------------------------- 12) M03 manual import creates master data + trips in the same transaction.
select ok(
  to_regprocedure('public.import_schedule_atomic_full(jsonb,text,uuid[],uuid[],uuid[],text,jsonb,jsonb,jsonb,jsonb)') is not null,
  'Có overload M03 atomic bao gồm danh mục và chuyến mới'
);
select ok(
  has_function_privilege('authenticated',
    'public.import_schedule_atomic_full(jsonb,text,uuid[],uuid[],uuid[],text,jsonb,jsonb,jsonb,jsonb)', 'EXECUTE'),
  'Người dùng đã xác thực được gọi RPC M03 atomic đầy đủ'
);

-- Older Production frontend bundles call the nine-argument named RPC and
-- must remain compatible while Cloudflare Pages rolls forward.
select ok(
  to_regprocedure('public.import_schedule_atomic_full(uuid[],text,jsonb,jsonb,jsonb,uuid[],jsonb,uuid[],text)') is not null,
  'Có overload tương thích cho frontend Vexere cũ (9 tham số)'
);
select ok(
  has_function_privilege('authenticated',
    'public.import_schedule_atomic_full(uuid[],text,jsonb,jsonb,jsonb,uuid[],jsonb,uuid[],text)', 'EXECUTE'),
  'Người dùng đã xác thực được gọi overload tương thích 9 tham số'
);
select ok(
  not has_function_privilege('anon',
    'public.import_schedule_atomic_full(uuid[],text,jsonb,jsonb,jsonb,uuid[],jsonb,uuid[],text)', 'EXECUTE'),
  'Khách (anon) không gọi được overload tương thích 9 tham số'
);
select ok(
  pg_catalog.pg_get_functiondef(
    'public.import_schedule_atomic_full(uuid[],text,jsonb,jsonb,jsonb,uuid[],jsonb,uuid[],text)'::regprocedure
  ) ~ $re$select public\.import_schedule_atomic_full\([[:space:]]*coalesce\(p_rows, '\[\]'::jsonb\),[[:space:]]*p_src,[[:space:]]*coalesce\(p_scope, '\{\}'::uuid\[\]\),[[:space:]]*coalesce\(p_reopen_ids, '\{\}'::uuid\[\]\),[[:space:]]*coalesce\(p_cancel_ids, '\{\}'::uuid\[\]\),[[:space:]]*p_cancel_reason,[[:space:]]*coalesce\(p_new_routes, '\[\]'::jsonb\),[[:space:]]*coalesce\(p_new_vehicles, '\[\]'::jsonb\),[[:space:]]*'\[\]'::jsonb,[[:space:]]*coalesce\(p_new_trips, '\[\]'::jsonb\)$re$,
  'Overload 9 tham số chuyển tiếp sang overload 10 tham số với p_new_staff = []'
);

create table t.legacy_snapshot (k text primary key, n bigint not null, h text not null);
insert into t.legacy_snapshot
select 'routes', count(*), md5(coalesce(string_agg(to_jsonb(r)::text, '|' order by to_jsonb(r)::text), '')) from public.routes r
union all
select 'vehicles', count(*), md5(coalesce(string_agg(to_jsonb(v)::text, '|' order by to_jsonb(v)::text), '')) from public.vehicles v
union all
select 'trips', count(*), md5(coalesce(string_agg(to_jsonb(t)::text, '|' order by to_jsonb(t)::text), '')) from public.trips t
union all
select 'staff_members', count(*), md5(coalesce(string_agg(to_jsonb(s)::text, '|' order by to_jsonb(s)::text), '')) from public.staff_members s
union all
select 'trip_crew', count(*), md5(coalesce(string_agg(to_jsonb(c)::text, '|' order by to_jsonb(c)::text), '')) from public.trip_crew c
union all
select 'seat_inventory', count(*), md5(coalesce(string_agg(to_jsonb(si)::text, '|' order by to_jsonb(si)::text), '')) from public.seat_inventory si
union all
select 'shipments', count(*), md5(coalesce(string_agg(to_jsonb(sh)::text, '|' order by to_jsonb(sh)::text), '')) from public.shipments sh;

-- Real legacy named-argument invocation as an authenticated tenant owner:
-- resolves the nine-argument overload, returns the same JSON contract and writes nothing.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select is(
  public.import_schedule_atomic_full(
    p_cancel_ids => '{}'::uuid[],
    p_cancel_reason => null::text,
    p_new_routes => '[]'::jsonb,
    p_new_trips => '[]'::jsonb,
    p_new_vehicles => '[]'::jsonb,
    p_reopen_ids => '{}'::uuid[],
    p_rows => '[]'::jsonb,
    p_scope => '{}'::uuid[],
    p_src => 'legacy named arguments'
  ),
  '[]'::jsonb,
  'Overload 9 tham số chạy thật với đủ 9 named arguments legacy và trả mảng rỗng'
);

-- Delegated guard must still reject an authenticated user without tenant/permission.
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000ff","role":"authenticated"}';
select throws_ok($sql$
  select public.import_schedule_atomic_full(
    p_cancel_ids => '{}'::uuid[],
    p_cancel_reason => null::text,
    p_new_routes => '[]'::jsonb,
    p_new_trips => '[]'::jsonb,
    p_new_vehicles => '[]'::jsonb,
    p_reopen_ids => '{}'::uuid[],
    p_rows => '[]'::jsonb,
    p_scope => '{}'::uuid[],
    p_src => 'legacy named arguments'
  )
$sql$, '42501', null, 'Legacy named-argument RPC vẫn từ chối người dùng không có quyền nhập lịch');

-- Cross-tenant attempt using tenant B must still fail on tenant A's open trip.
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}';
select throws_ok(format($sql$
  select public.import_schedule_atomic_full(
    p_cancel_ids => '{}'::uuid[],
    p_cancel_reason => null::text,
    p_new_routes => '[]'::jsonb,
    p_new_trips => '[]'::jsonb,
    p_new_vehicles => '[]'::jsonb,
    p_reopen_ids => '{}'::uuid[],
    p_rows => %L::jsonb,
    p_scope => '{}'::uuid[],
    p_src => 'legacy named arguments'
  )
$sql$,
  jsonb_build_array(jsonb_build_object(
    'trip_id', (select v from t.ids where k = 'T20'),
    'vehicle_id', null,
    'driver1', null
  ))
), 'P0002', null, 'Legacy named-argument RPC vẫn giữ cách ly nhà xe');
reset role;

with now_snapshot as (
  select 'routes' k, count(*) n, md5(coalesce(string_agg(to_jsonb(r)::text, '|' order by to_jsonb(r)::text), '')) h from public.routes r
  union all
  select 'vehicles', count(*), md5(coalesce(string_agg(to_jsonb(v)::text, '|' order by to_jsonb(v)::text), '')) from public.vehicles v
  union all
  select 'trips', count(*), md5(coalesce(string_agg(to_jsonb(t)::text, '|' order by to_jsonb(t)::text), '')) from public.trips t
  union all
  select 'staff_members', count(*), md5(coalesce(string_agg(to_jsonb(s)::text, '|' order by to_jsonb(s)::text), '')) from public.staff_members s
  union all
  select 'trip_crew', count(*), md5(coalesce(string_agg(to_jsonb(c)::text, '|' order by to_jsonb(c)::text), '')) from public.trip_crew c
  union all
  select 'seat_inventory', count(*), md5(coalesce(string_agg(to_jsonb(si)::text, '|' order by to_jsonb(si)::text), '')) from public.seat_inventory si
  union all
  select 'shipments', count(*), md5(coalesce(string_agg(to_jsonb(sh)::text, '|' order by to_jsonb(sh)::text), '')) from public.shipments sh
)
select is(
  (select count(*)::int
     from t.legacy_snapshot before_snap
     full join now_snapshot after_snap on after_snap.k = before_snap.k
     where before_snap.k is null or after_snap.k is null
        or before_snap.n <> after_snap.n or before_snap.h <> after_snap.h),
  0,
  'Gọi legacy named-argument rỗng/lỗi không tạo hoặc thay đổi dữ liệu nghiệp vụ'
);

-- Gọi legacy với payload thật (không rỗng) và thứ tự named arguments đảo ngược:
-- overload 10 tham số không thể khớp vì thiếu p_new_staff bắt buộc (không có mặc định),
-- nên gọi thành công chứng minh không mơ hồ và từng named argument đi đúng tham số
-- (payload rỗng không phân biệt được các tham số cùng kiểu uuid[]/jsonb với nhau).
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok(format($sql$
  select public.import_schedule_atomic_full(
    p_src => 'legacy named arguments real',
    p_new_trips => %L::jsonb,
    p_cancel_reason => 'legacy named arguments cancel',
    p_rows => %L::jsonb,
    p_new_vehicles => %L::jsonb,
    p_reopen_ids => %L::uuid[],
    p_scope => '{}'::uuid[],
    p_new_routes => %L::jsonb,
    p_cancel_ids => %L::uuid[]
  )
$sql$,
  jsonb_build_array(jsonb_build_object(
    'id', '88888888-8888-8888-8888-888888888894',
    'route_id', '88888888-8888-8888-8888-888888888891',
    'direction', 'di', 'service_date', app.local_today() + 6,
    'depart_time', '07:30', 'note', null
  )),
  jsonb_build_array(jsonb_build_object(
    'trip_id', '88888888-8888-8888-8888-888888888894',
    'vehicle_id', '88888888-8888-8888-8888-888888888892',
    'driver1', (select v from t.ids where k = 'D1')
  )),
  jsonb_build_array(jsonb_build_object(
    'id', '88888888-8888-8888-8888-888888888892',
    'plate', '51B-889.88', 'vehicle_type_id', (select id from public.vehicle_types where code = 'G29')
  )),
  array[(select v from t.ids where k = 'T7')]::uuid[],
  jsonb_build_array(jsonb_build_object(
    'id', '88888888-8888-8888-8888-888888888891',
    'code', 'LEGACY-NAMED', 'name', 'Tuyến legacy named arguments'
  )),
  array[(select v from t.ids where k = 'T21')]::uuid[]
), 'Legacy named-argument RPC tạo danh mục/chuyến, xếp xe, mở lại và hủy trong cùng transaction');
reset role;
select is((select count(*)::int from public.routes where id = '88888888-8888-8888-8888-888888888891'), 1,
  'Legacy named-argument RPC ghi tuyến mới từ p_new_routes');
select is((select count(*)::int from public.vehicles where id = '88888888-8888-8888-8888-888888888892'), 1,
  'Legacy named-argument RPC ghi xe mới từ p_new_vehicles');
select is((select status from public.trips where id = '88888888-8888-8888-8888-888888888894'), 'mo',
  'Legacy named-argument RPC ghi chuyến mới từ p_new_trips');
select is((select vehicle_id from public.trips where id = '88888888-8888-8888-8888-888888888894'),
  '88888888-8888-8888-8888-888888888892'::uuid, 'Legacy named-argument RPC xếp xe từ p_rows');
select is((select staff_id from public.trip_crew where trip_id = '88888888-8888-8888-8888-888888888894' and role = 'lai_xe_1' and active),
  (select v from t.ids where k = 'D1'), 'Legacy named-argument RPC xếp lái xe từ p_rows');
select is((select status from public.trips where id = (select v from t.ids where k = 'T7')), 'mo',
  'Legacy named-argument RPC mở lại chuyến từ p_reopen_ids');
select is((select status from public.trips where id = (select v from t.ids where k = 'T21')), 'huy',
  'Legacy named-argument RPC hủy chuyến từ p_cancel_ids');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select throws_ok(format(
  'select public.import_schedule_atomic_full(%L::jsonb, %L, %L::uuid[], %L::uuid[], %L::uuid[], null, %L::jsonb, %L::jsonb, %L::jsonb, %L::jsonb)',
  jsonb_build_array(jsonb_build_object(
    'trip_id', '88888888-8888-8888-8888-888888888884',
    'vehicle_id', '99999999-9999-9999-9999-999999999999',
    'driver1', (select v from t.ids where k = 'D1')
  )),
  'M03 test rollback',
  '{}'::uuid[], '{}'::uuid[], '{}'::uuid[],
  jsonb_build_array(jsonb_build_object(
    'id', '88888888-8888-8888-8888-888888888881',
    'code', 'ATOMIC-ROLLBACK', 'name', 'Tuyến atomic rollback'
  )),
  jsonb_build_array(jsonb_build_object(
    'id', '88888888-8888-8888-8888-888888888882',
    'plate', '51B-888.88', 'vehicle_type_id', (select id from public.vehicle_types where code = 'G29')
  )),
  jsonb_build_array(jsonb_build_object(
    'id', '88888888-8888-8888-8888-888888888883',
    'full_name', 'Lái xe atomic rollback', 'position', 'lai_xe',
    'joined_on', '2020-01-01', 'note', 'test rollback'
  )),
  jsonb_build_array(jsonb_build_object(
    'id', '88888888-8888-8888-8888-888888888884',
    'route_id', '88888888-8888-8888-8888-888888888881',
    'direction', 'di', 'service_date', app.local_today() + 5,
    'depart_time', '07:30', 'note', null
  ))
), '23514', null, 'Lỗi phân công phải rollback cả tuyến, xe, lái xe và chuyến mới');
reset role;
select is((select count(*)::int from public.routes where id = '88888888-8888-8888-8888-888888888881'), 0,
  'Rollback không để lại tuyến mới');
select is((select count(*)::int from public.vehicles where id = '88888888-8888-8888-8888-888888888882'), 0,
  'Rollback không để lại xe mới');
select is((select count(*)::int from public.staff_members where id = '88888888-8888-8888-8888-888888888883'), 0,
  'Rollback không để lại hồ sơ lái xe mới');
select is((select count(*)::int from public.trips where id = '88888888-8888-8888-8888-888888888884'), 0,
  'Rollback không để lại chuyến mới');

-- Cùng payload sau rollback phải chạy thành công và ghi đủ mọi thành phần.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok(format(
  'select public.import_schedule_atomic_full(%L::jsonb, %L, %L::uuid[], %L::uuid[], %L::uuid[], null, %L::jsonb, %L::jsonb, %L::jsonb, %L::jsonb)',
  jsonb_build_array(jsonb_build_object(
    'trip_id', '88888888-8888-8888-8888-888888888884',
    'vehicle_id', '88888888-8888-8888-8888-888888888882',
    'driver1', '88888888-8888-8888-8888-888888888883'
  )),
  'M03 test success',
  '{}'::uuid[], '{}'::uuid[], '{}'::uuid[],
  jsonb_build_array(jsonb_build_object(
    'id', '88888888-8888-8888-8888-888888888881',
    'code', 'ATOMIC-ROLLBACK', 'name', 'Tuyến atomic rollback'
  )),
  jsonb_build_array(jsonb_build_object(
    'id', '88888888-8888-8888-8888-888888888882',
    'plate', '51B-888.88', 'vehicle_type_id', (select id from public.vehicle_types where code = 'G29')
  )),
  jsonb_build_array(jsonb_build_object(
    'id', '88888888-8888-8888-8888-888888888883',
    'full_name', 'Lái xe atomic rollback', 'position', 'lai_xe',
    'joined_on', '2020-01-01', 'note', 'test success'
  )),
  jsonb_build_array(jsonb_build_object(
    'id', '88888888-8888-8888-8888-888888888884',
    'route_id', '88888888-8888-8888-8888-888888888881',
    'direction', 'di', 'service_date', app.local_today() + 5,
    'depart_time', '07:30', 'note', null
  ))
), 'Tạo danh mục, chuyến và phân công trong cùng RPC');
reset role;
select is((select count(*)::int from public.routes where id = '88888888-8888-8888-8888-888888888881'), 1,
  'RPC thành công ghi tuyến mới');
select is((select count(*)::int from public.vehicles where id = '88888888-8888-8888-8888-888888888882'), 1,
  'RPC thành công ghi xe mới');
select is((select count(*)::int from public.staff_members where id = '88888888-8888-8888-8888-888888888883'), 1,
  'RPC thành công ghi lái xe mới');
select is((select count(*)::int from public.trips where id = '88888888-8888-8888-8888-888888888884' and status = 'mo'), 1,
  'RPC thành công ghi chuyến mới');
select is((select vehicle_id from public.trips where id = '88888888-8888-8888-8888-888888888884'),
  '88888888-8888-8888-8888-888888888882'::uuid, 'Chuyến mới được xếp xe');
select is((select staff_id from public.trip_crew where trip_id = '88888888-8888-8888-8888-888888888884' and role = 'lai_xe_1' and active),
  '88888888-8888-8888-8888-888888888883'::uuid, 'Chuyến mới được xếp lái xe');

-- Active ticket writes must share the trip-row lock used by atomic cancellation.
select ok(
  exists (select 1 from pg_catalog.pg_trigger
          where tgrelid = 'public.seat_inventory'::regclass
            and tgname = 'seat_inventory_lock_active_trip'
            and not tgisinternal),
  'Ghi vé đang hiệu lực được bảo vệ bởi trigger khóa chuyến'
);
select ok(
  (select prosecdef from pg_catalog.pg_proc
   where oid = 'app.lock_active_ticket_trip()'::regprocedure),
  'Trigger khóa chuyến chạy với quyền database cần thiết'
);
select ok(
  position('for update' in lower(pg_catalog.pg_get_functiondef('app.lock_active_ticket_trip()'::regprocedure))) > 0
  and position('v_trip_status <> ''mo''' in pg_catalog.pg_get_functiondef('app.lock_active_ticket_trip()'::regprocedure)) > 0,
  'Ghi vé khóa chuyến và từ chối chuyến đã hủy'
);


-- Shipment inserts and trip reassignment must share the cancellation trip lock.
select ok(
  exists (select 1 from pg_catalog.pg_trigger
          where tgrelid = 'public.shipments'::regclass
            and tgname = 'shipments_lock_trip'
            and not tgisinternal),
  'Ghi phiếu gửi hàng gắn chuyến được bảo vệ bởi trigger khóa chuyến'
);
select ok(
  (select prosecdef from pg_catalog.pg_proc
   where oid = 'app.lock_shipment_trip()'::regprocedure),
  'Trigger khóa chuyến của phiếu gửi hàng chạy với quyền database cần thiết'
);
select ok(
  position('for update' in lower(pg_catalog.pg_get_functiondef('app.lock_shipment_trip()'::regprocedure))) > 0
  and position('v_trip_status <> ''mo''' in pg_catalog.pg_get_functiondef('app.lock_shipment_trip()'::regprocedure)) > 0,
  'Gắn phiếu gửi hàng khóa chuyến và từ chối chuyến đã hủy'
);


-- Auto-apply has a dedicated transaction-scoped database guard; manual RPC remains unchanged.
select ok(
  to_regprocedure('public.import_schedule_atomic_auto(jsonb,text,uuid[],uuid[],uuid[],text,jsonb,jsonb,jsonb,jsonb)') is not null,
  'Có RPC riêng cho auto-apply Vexere'
);
select ok(
  has_function_privilege('authenticated',
    'public.import_schedule_atomic_auto(jsonb,text,uuid[],uuid[],uuid[],text,jsonb,jsonb,jsonb,jsonb)', 'EXECUTE'),
  'Người dùng xác thực được gọi RPC auto-apply'
);
select ok(
  not exists (select 1 from pg_catalog.pg_trigger
              where tgrelid = 'public.trips'::regclass
                and tgname = 'trips_guard_vexere_auto_assignment'
                and not tgisinternal),
  'Không còn trigger TMS chặn auto-apply Vexere vì vé/phiếu gửi/đã xuất bến'
);
select ok(
  position('app.vexere_auto_apply' in pg_catalog.pg_get_functiondef(
    'public.import_schedule_atomic_auto(jsonb,text,uuid[],uuid[],uuid[],text,jsonb,jsonb,jsonb,jsonb)'::regprocedure
  )) > 0,
  'RPC auto-apply bật cờ transaction-local trước khi ghi'
);
select ok(
  position('app.vexere_auto_apply' in lower(pg_catalog.pg_get_functiondef(
    'app.guard_vexere_auto_assignment()'::regprocedure
  ))) > 0
  and position('return new' in lower(pg_catalog.pg_get_functiondef(
    'app.guard_vexere_auto_assignment()'::regprocedure
  ))) > 0,
  'Trigger guard auto-apply là SECURITY DEFINER và chỉ mở đường cho transaction Vexere đã xác thực'
);
select ok(
  position('set_config' in lower(pg_catalog.pg_get_functiondef(
    'public.import_schedule_atomic_auto(jsonb,text,uuid[],uuid[],uuid[],text,jsonb,jsonb,jsonb,jsonb)'::regprocedure
  ))) < position('public.import_schedule_atomic_full' in lower(pg_catalog.pg_get_functiondef(
    'public.import_schedule_atomic_auto(jsonb,text,uuid[],uuid[],uuid[],text,jsonb,jsonb,jsonb,jsonb)'::regprocedure
  ))),
  'RPC bật guard trước khi gọi hàm ghi hiện hữu, không cần cấp quyền đọc bảng'
);

select ok(
  position('for update' in lower(pg_catalog.pg_get_functiondef('app.lock_shipment_trip()'::regprocedure))) > 0
  and position('for update' in lower(pg_catalog.pg_get_functiondef('public.assign_trip(uuid,uuid,uuid,uuid,uuid,text)'::regprocedure))) > 0,
  'Ghi phiếu gửi và phân công cùng khóa hàng chuyến trước khi xử lý'
);

-- ---------------------------------------------------------------- 13) Vexere status transitions override departed-trip locks and preserve active tickets.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok($test$ select public.add_extra_trip((select v from t.ids where k = 'R'), 'di', app.local_today() + 3, '23:00', null) $test$,
  'Tạo chuyến kiểm thử trạng thái đã xuất bến');
reset role;
insert into t.ids select 'T_DEPARTED', id from public.trips
 where route_id = (select v from t.ids where k = 'R') and service_date = app.local_today() + 3
   and to_char(depart_at at time zone 'Asia/Ho_Chi_Minh', 'HH24:MI') = '23:00';
-- Attach a known vehicle so the test uses a seat that exists in its real layout.
update public.trips set vehicle_id = (select v from t.ids where k = 'X1')
 where id = (select v from t.ids where k = 'T_DEPARTED');
with b as (
  insert into public.bookings (tenant_id, code, created_by)
  values ((select v from t.ids where k = 'A'), 'VEXERE-DEPARTED-BOOKING',
          '00000000-0000-0000-0000-0000000000b1')
  returning id
)
insert into t.ids (k, v) select 'BOOK_DEPARTED', id from b;
insert into public.seat_inventory (
  tenant_id, booking_id, trip_id, seat_label, from_stop_id, to_stop_id,
  from_idx, to_idx, price, status, hold_until, created_by
)
values (
  (select v from t.ids where k = 'A'), (select v from t.ids where k = 'BOOK_DEPARTED'),
  (select v from t.ids where k = 'T_DEPARTED'),
  (select label from public.vehicle_type_seats
   where tenant_id = (select v from t.ids where k = 'A')
     and vehicle_type_id = (select vehicle_type_id from public.vehicles where id = (select v from t.ids where k = 'X1'))
   order by label limit 1),
  (select id from public.stops where code = 'HN'),
  (select id from public.stops where code = 'VT'),
  0, 1, 100000, 'giu', now() + interval '5 minutes',
  '00000000-0000-0000-0000-0000000000b1'
);
-- Seed the ticket while the trip is still open, then simulate its departure.
update public.trips set departed_at = depart_at + interval '5 minutes'
 where id = (select v from t.ids where k = 'T_DEPARTED');
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok(format(
  'select public.sync_vexere_day_scoped(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[], current_setting(''app.test_vexere_scope'')::jsonb)',
  app.local_today() + 3, '{}'::uuid[], '[]'::jsonb, '[]'::jsonb,
  array[(select v from t.ids where k = 'T_DEPARTED')]::uuid[]
), 'Vexere hủy chuyến đã xuất bến dù còn vé hiệu lực');
select is((select status from public.trips where id = (select v from t.ids where k = 'T_DEPARTED')),
  'huy', 'Chuyến đã xuất bến chuyển sang trạng thái hủy theo Vexere');
select is((select count(*)::int from public.seat_inventory where trip_id = (select v from t.ids where k = 'T_DEPARTED')),
  1, 'Hủy chuyến đã xuất bến không xóa vé');
select lives_ok(format(
  'select public.sync_vexere_day_scoped(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[], current_setting(''app.test_vexere_scope'')::jsonb)',
  app.local_today() + 3, array[(select v from t.ids where k = 'T_DEPARTED')]::uuid[],
  '[]'::jsonb,
  jsonb_build_array(jsonb_build_object(
    'trip_id', (select v from t.ids where k = 'T_DEPARTED'),
    'route_id', (select route_id from public.trips where id = (select v from t.ids where k = 'T_DEPARTED')),
    'direction', (select direction from public.trips where id = (select v from t.ids where k = 'T_DEPARTED')),
    'depart_at', (select depart_at from public.trips where id = (select v from t.ids where k = 'T_DEPARTED')),
    'arrive_at', (select arrive_at from public.trips where id = (select v from t.ids where k = 'T_DEPARTED')),
    'vehicle_id', null, 'driver1', null
  )), '{}'::uuid[]
), 'Vexere mở lại chuyến đã xuất bến có vé hiệu lực và xác nhận dòng nguồn');
select is((select status from public.trips where id = (select v from t.ids where k = 'T_DEPARTED')),
  'mo', 'Chuyến đã xuất bến mở lại theo trạng thái nguồn');
select is((select count(*)::int from public.seat_inventory where trip_id = (select v from t.ids where k = 'T_DEPARTED')),
  1, 'Mở lại chuyến không xóa hoặc thay đổi số dòng vé');

-- ---------------------------------------------------------------- 6) Xe Vexere vẫn được áp dụng khi sơ đồ ghế không tương thích.
-- Vé/ghế phải còn nguyên; sai khác chỉ tạo cảnh báo để xử lý thủ công.
reset role;
insert into public.vehicle_type_seats (tenant_id, vehicle_type_id, label, deck, row_no, col_no, kind)
select (select v from t.ids where k = 'A'), id, 'A1', 1, 1, 1, 'ghe'
from public.vehicle_types where tenant_id = (select v from t.ids where k = 'A') and code = 'G29'
on conflict do nothing;
insert into public.vehicle_type_seats (tenant_id, vehicle_type_id, label, deck, row_no, col_no, kind)
select (select v from t.ids where k = 'A'), id, 'B1', 1, 1, 1, 'ghe'
from public.vehicle_types where tenant_id = (select v from t.ids where k = 'A') and code = 'G16'
on conflict do nothing;
-- Keep this seat-layout fixture in a future, open departure window.
-- Earlier cases deliberately move T16 to 08:00 to test schedule authority;
-- do not let that make this later ticket fixture depend on wall-clock time.
update public.trips
   set depart_at = (app.local_today() + 3 + time '23:00')::timestamp at time zone 'Asia/Ho_Chi_Minh',
       arrive_at = (app.local_today() + 4 + time '02:00')::timestamp at time zone 'Asia/Ho_Chi_Minh'
 where id = (select v from t.ids where k = 'T21');
insert into public.bookings (id, tenant_id, code, channel)
values ('77777777-7777-7777-7777-777777777777', (select v from t.ids where k = 'A'), 'VEXERE-LAYOUT-TEST', 'vexere');
insert into public.seat_inventory (
  tenant_id, booking_id, trip_id, seat_label, from_stop_id, to_stop_id,
  from_idx, to_idx, price, status, created_by
)
values (
  (select v from t.ids where k = 'A'),
  '77777777-7777-7777-7777-777777777777',
  (select v from t.ids where k = 'T21'),
  'A1',
  (select id from public.stops where code = 'HN' limit 1),
  (select id from public.stops where code = 'VT' limit 1),
  0, 1, 100000, 'dat', '00000000-0000-0000-0000-0000000000b1'
);
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok(format(
  'select public.sync_vexere_day_scoped(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[], current_setting(''app.test_vexere_scope'')::jsonb)',
  app.local_today() + 3, '{}'::uuid[], '[]'::jsonb,
  jsonb_build_array(jsonb_build_object(
    'trip_id', (select v from t.ids where k = 'T21'),
    'route_id', (select route_id from public.trips where id = (select v from t.ids where k = 'T21')),
    'direction', (select direction from public.trips where id = (select v from t.ids where k = 'T21')),
    'depart_at', (select depart_at from public.trips where id = (select v from t.ids where k = 'T21')),
    'arrive_at', (select arrive_at from public.trips where id = (select v from t.ids where k = 'T21')),
    'vehicle_id', (select v from t.ids where k = 'X4'),
    'driver1', null
  )), '{}'::uuid[]
), 'Vexere áp dụng xe X4 dù ghế A1 không có trên sơ đồ G16');
reset role;
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T21')),
  (select v from t.ids where k = 'X4'), 'Xe Vexere được áp dụng đúng');
select is((select vehicle_type_id from public.trips where id = (select v from t.ids where k = 'T21')),
  (select vehicle_type_id from public.vehicles where id = (select v from t.ids where k = 'X4')),
  'Loại xe được cập nhật theo xe nguồn');
select is((select count(*)::int from public.seat_inventory
  where trip_id = (select v from t.ids where k = 'T21') and seat_label = 'A1' and status = 'dat'),
  1, 'Vé ghế A1 và trạng thái đặt vẫn được giữ nguyên');
select ok(exists (
  select 1 from public.vexere_assignment_conflicts
  where tenant_id = (select v from t.ids where k = 'A')
    and source_trip_id = (select v from t.ids where k = 'T21')
    and conflict_type = 'seat_layout' and resolved_at is null
    and details -> 'missing_seat_labels' ? 'A1'
), 'Ghi cảnh báo sai khác sơ đồ ghế, không chặn đồng bộ');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select throws_ok($test$select public.import_schedule_atomic_auto(
  jsonb_build_array(jsonb_build_object(
    'trip_id', (select v from t.ids where k = 'T16'),
    'route_id', (select v from t.ids where k = 'R'),
    'direction', 'di',
    'vehicle_id', (select v from t.ids where k = 'X1'),
    'driver1', (select v from t.ids where k = 'D1'),
    'depart_at', (select depart_at from public.trips where id = (select v from t.ids where k = 'T16')),
    'arrive_at', (select arrive_at from public.trips where id = (select v from t.ids where k = 'T16'))
  ), jsonb_build_object(
    'trip_id', '88888888-8888-8888-8888-888888888881'::uuid,
    'route_id', (select v from t.ids where k = 'R'),
    'direction', 'di',
    'vehicle_id', null,
    'driver1', null
  )),
  'lịch Vexere', array[(select v from t.ids where k = 'R')]::uuid[], '{}'::uuid[], '{}'::uuid[], null,
  '[]'::jsonb, '[]'::jsonb, '[]'::jsonb,
  jsonb_build_array(jsonb_build_object(
    'id', '88888888-8888-8888-8888-888888888881'::uuid,
    'route_id', (select v from t.ids where k = 'R'),
    'direction', 'di',
    'service_date', app.local_today() + 4,
    'depart_time', '19:00',
    'note', null
  ))
)$test$, '22023', 'Snapshot Vexere phải thuộc đúng một ngày dịch vụ đã xác minh',
  'Vexere auto import rejects mixed service dates before any write');
select throws_ok($test$select public.import_schedule_atomic_auto(
  jsonb_build_array(jsonb_build_object(
    'trip_id', (select v from t.ids where k = 'T16'),
    'route_id', (select v from t.ids where k = 'R'),
    'direction', 've',
    'vehicle_id', (select v from t.ids where k = 'X1'),
    'driver1', (select v from t.ids where k = 'D1'),
    'depart_at', (select depart_at from public.trips where id = (select v from t.ids where k = 'T16')),
    'arrive_at', (select arrive_at from public.trips where id = (select v from t.ids where k = 'T16'))
  )),
  'lịch Vexere', array[(select v from t.ids where k = 'R')]::uuid[], '{}'::uuid[], '{}'::uuid[], null,
  '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, '[]'::jsonb
)$test$, 'P0002', 'Dòng Vexere không khớp chính xác tenant/ngày/tuyến/chiều của chuyến TMS',
  'Vexere auto import rejects a trip whose route direction does not match its source identity');
select throws_ok($test$select public.sync_vexere_day_scoped(
  app.local_today() + 3, '{}'::uuid[], '[]'::jsonb,
  jsonb_build_array(jsonb_build_object(
    'trip_id', (select v from t.ids where k = 'T21'),
    'route_id', (select v from t.ids where k = 'R'),
    'direction', 've',
    'vehicle_id', (select v from t.ids where k = 'X1'),
    'driver1', (select v from t.ids where k = 'D1'),
    'depart_at', (select depart_at from public.trips where id = (select v from t.ids where k = 'T21')),
    'arrive_at', (select arrive_at from public.trips where id = (select v from t.ids where k = 'T21'))
  )), '{}'::uuid[], jsonb_build_array(jsonb_build_object(
    'route_id', (select v from t.ids where k = 'R'), 'direction', 'di'
  ))
)$test$, 'P0002', 'Dòng phân công Vexere nằm ngoài phạm vi tuyến/chiều đã xác minh',
  'Scoped sync RPC rejects a trip outside the exact source route-direction snapshot');
reset role;
update public.routes set is_active = false where id = (select v from t.ids where k = 'R');
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok($test$select public.import_schedule_atomic_auto(
  jsonb_build_array(jsonb_build_object(
    'trip_id', '88888888-8888-8888-8888-888888888882'::uuid,
    'route_id', (select v from t.ids where k = 'R'),
    'direction', 'di',
    'vehicle_id', null,
    'driver1', null
  )),
  'lịch Vexere', array[(select v from t.ids where k = 'R')]::uuid[],
  '{}'::uuid[], '{}'::uuid[], null,
  '[]'::jsonb, '[]'::jsonb, '[]'::jsonb,
  jsonb_build_array(jsonb_build_object(
    'id', '88888888-8888-8888-8888-888888888882'::uuid,
    'route_id', (select v from t.ids where k = 'R'),
    'direction', 'di',
    'service_date', app.local_today() + 3,
    'depart_time', '21:30',
    'note', null
  ))
)$test$, 'Vexere tạo chuyến mới dù xe và lái đều trống');
select is((select status from public.trips where id = '88888888-8888-8888-8888-888888888882'::uuid),
  'mo', 'Chuyến mới thiếu xe/lái qua auto RPC vẫn giữ trạng thái mở');
select is((select to_char(depart_at at time zone 'Asia/Ho_Chi_Minh', 'HH24:MI') from public.trips
  where id = '88888888-8888-8888-8888-888888888882'::uuid),
  '21:30', 'Chuyến mới lưu đúng giờ nguồn Vexere');
select is((select vehicle_id from public.trips where id = '88888888-8888-8888-8888-888888888882'::uuid),
  null::uuid, 'Chuyến mới thiếu xe giữ NULL nguồn');
select is((select count(*)::int from public.trip_crew
  where trip_id = '88888888-8888-8888-8888-888888888882'::uuid and active),
  0, 'Chuyến mới thiếu lái không tự sinh phân công');
reset role;
update public.routes set is_active = true where id = (select v from t.ids where k = 'R');


select ok(
  position('delete from public.trip_crew' in lower(pg_catalog.pg_get_functiondef('public.reopen_trip(uuid)'::regprocedure))) = 0
  and position('set active = false' in lower(pg_catalog.pg_get_functiondef('public.reopen_trip(uuid)'::regprocedure))) > 0,
  'Mở lại chuyến chỉ vô hiệu hóa phân công cũ, không xóa vật lý lịch sử tổ lái'
);

select ok(
  position('and t.departed_at is null' in lower(pg_catalog.pg_get_functiondef(
    'app.vexere_import_assignment_conflict_guard()'::regprocedure
  ))) = 0,
  'Cảnh báo xung đột xe không bỏ qua chuyến đã xuất bến'
);

select * from finish();
rollback;
