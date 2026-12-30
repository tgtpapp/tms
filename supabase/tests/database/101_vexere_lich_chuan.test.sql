-- Kiểm thử quy tắc "Vé xe rẻ (Vexere) là chuẩn" ở tầng database:
--  1) import_schedule DỜI GIỜ chuyến đã xuất bến (cờ nhập lịch cho phép), giữ thời lượng chuyến.
--  2) Chuyến đã xuất bến KHÔNG bị gỡ xe / lái ngầm — chỉ đổi giờ / xe / lái khi nằm trong lô nhập.
--  3) Gỡ xe / lái đang chồng giờ ở chuyến khác CHỈ trong tuyến đã đọc (p_scope) và chỉ chuyến chưa xuất bến.
--  4) Cách ly nhà xe: nhà xe B không đổi được lịch của nhà xe A.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

create schema t;
create table t.ids (k text primary key, v uuid not null);
grant usage on schema t to authenticated;
grant select on t.ids to authenticated;
grant insert on t.ids to authenticated;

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
select lives_ok($$ insert into public.stops (code, name, kind) values ('HN', 'BX Hố Nai', 'ben_xe'), ('VT', 'BX Vũng Tàu', 'ben_xe') $$, 'Điểm dừng');
select lives_ok($$ insert into public.routes (code, name, distance_km) values ('HN-VT', 'Hố Nai – Vũng Tàu', 110) $$, 'Tuyến');
select lives_ok($test$ insert into public.vehicle_types (code, name, reg_seats, reg_berths) values ('G29', 'Ghế 29', 29, 0), ('G16', 'Ghế 16', 16, 0) $test$, 'Hai loại xe');
select lives_ok($test$ insert into public.vehicles (id, plate, vehicle_type_id, manufacture_year) values
  ('66666666-6666-6666-6666-666666666661', '51B-111.11', (select id from public.vehicle_types where code = 'G29'), 2020),
  ('66666666-6666-6666-6666-666666666662', '51B-222.22', (select id from public.vehicle_types where code = 'G29'), 2020),
  ('66666666-6666-6666-6666-666666666663', '51B-333.33', (select id from public.vehicle_types where code = 'G29'), 2020),
  ('66666666-6666-6666-6666-666666666664', '51B-444.44', (select id from public.vehicle_types where code = 'G16'), 2020) $test$, 'Bốn xe');
select lives_ok($$ select public.save_staff('33333333-3333-3333-3333-333333333331', '{"full_name": "Lái Một", "position": "lai_xe", "joined_on": "2020-01-01"}') $$, 'Lái xe 1');
select lives_ok($$ select public.save_staff('33333333-3333-3333-3333-333333333332', '{"full_name": "Lái Hai", "position": "lai_xe", "joined_on": "2020-01-01"}') $$, 'Lái xe 2');
insert into t.ids values ('D1', '33333333-3333-3333-3333-333333333331'), ('D2', '33333333-3333-3333-3333-333333333332'),
                         ('X1', '66666666-6666-6666-6666-666666666661'), ('X2', '66666666-6666-6666-6666-666666666662'),
                         ('X3', '66666666-6666-6666-6666-666666666663'), ('X4', '66666666-6666-6666-6666-666666666664');
insert into t.ids select 'R', id from public.routes where code = 'HN-VT';

-- Hai chuyến trong ngày: 06:00 và 16:00
-- (dòng 'Chủ B' đã được tách xuống phần cách ly nhà xe)
select lives_ok($$ select public.add_extra_trip((select v from t.ids where k = 'R'), 'di', app.local_today() + 3, '06:00', null) $$, 'Chuyến 06:00');
select lives_ok($$ select public.add_extra_trip((select v from t.ids where k = 'R'), 'di', app.local_today() + 3, '16:00', null) $$, 'Chuyến 16:00');
reset role;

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
    jsonb_build_array(jsonb_build_object('trip_id', (select v from t.ids where k = 'T6'),
      'vehicle_id', (select v from t.ids where k = 'X1'), 'driver1', (select v from t.ids where k = 'D1'))), 'lịch Vexere'),
  'Xếp chuyến 06:00 (X1 + Lái Một)');
select lives_ok($ship$ insert into public.shipments
  (tenant_id, code, trip_id, service_date, to_stop_id, description, fee, fee_payer,
   fee_paid_at, cod_amount, cod_collected_at, cod_paid_out_at, request_id)
  values (
    (select v from t.ids where k = 'A'),
    'VEXERE-SHIP-T6',
    (select v from t.ids where k = 'T6'),
    (select service_date from public.trips where id = (select v from t.ids where k = 'T6')),
    (select id from public.stops where tenant_id = (select v from t.ids where k = 'A') and code = 'VT'),
    'Kiện hàng kiểm thử đồng bộ Vexere',
    1000,
    'nguoi_gui',
    '2026-12-01T08:00:00+07:00',
    5000,
    '2026-12-05T08:10:00+07:00',
    '2026-12-05T08:30:00+07:00',
    '99999999-9999-9999-9999-999999999991'
  ) $ship$, 'Tạo phiếu gửi gắn với chuyến để kiểm tra bảo toàn');
select lives_ok($ledger$ insert into public.ledger_transactions
  (tenant_id, kind, shipment_id, note, created_by)
  values (
    (select v from t.ids where k = 'A'),
    'gui_hang_cuoc',
    (select id from public.shipments where code = 'VEXERE-SHIP-T6'),
    'VEXERE-T6-LEDGER-REFERENCE',
    '00000000-0000-0000-0000-0000000000b1'
  ) $ledger$, 'Tạo tham chiếu sổ cái gắn với phiếu gửi');
reset role;
-- chuyến đã xuất bến (như máy chủ tự ghi khi tới giờ)
update public.trips set departed_at = depart_at + interval '5 minutes' where id = (select v from t.ids where k = 'T6');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
-- Vexere đổi 06:00 → 06:30
select is((select bool_and((e ->> 'ok')::boolean) from jsonb_array_elements(
    public.import_schedule(jsonb_build_array(jsonb_build_object(
      'trip_id', (select v from t.ids where k = 'T6'),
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

-- ---------------------------------------------------------------- 3) Gỡ xe chồng giờ CHỈ trong p_scope, và chỉ chuyến CHƯA xuất bến
-- T6 (06:30–09:30, đã xuất bến) giữ X1. Chuyến T7 (07:00–10:00, chưa xuất bến) giữ X2.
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
-- (a0) Scope rỗng tường minh từ Tab Vexere KHÔNG được tự suy ra tuyến / gỡ xe ngoài lô.
select is((select (e ->> 'ok')::boolean from jsonb_array_elements(
    public.import_schedule(jsonb_build_array(jsonb_build_object(
      'trip_id', (select v from t.ids where k = 'T16'),
      'vehicle_id', (select v from t.ids where k = 'X2'), 'driver1', null,
      'depart_at', (app.local_today() + 3 + time '08:00')::timestamp at time zone 'Asia/Ho_Chi_Minh',
      'arrive_at', (app.local_today() + 3 + time '11:00')::timestamp at time zone 'Asia/Ho_Chi_Minh')),
      'Tab Vexere', '{}'::uuid[])) e),
  false, 'Scope rỗng: không tự gỡ xe đang phân công ngoài batch');
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T7')),
  (select v from t.ids where k = 'X2'), 'Scope rỗng giữ nguyên xe của chuyến ngoài batch');
-- (a) KHÔNG gửi p_scope: Vexere dời T16 sang 08:00–11:00 và gán X2 (X2 đang ở T7 chồng giờ) ⇒ dòng báo lỗi
select is((select (e ->> 'ok')::boolean from jsonb_array_elements(
    public.import_schedule(jsonb_build_array(jsonb_build_object(
      'trip_id', (select v from t.ids where k = 'T16'),
      'vehicle_id', (select v from t.ids where k = 'X2'), 'driver1', null,
      'depart_at', (app.local_today() + 3 + time '08:00')::timestamp at time zone 'Asia/Ho_Chi_Minh',
      'arrive_at', (app.local_today() + 3 + time '11:00')::timestamp at time zone 'Asia/Ho_Chi_Minh')), 'lịch Vexere')) e),
  true, 'Không truyền p_scope: RPC tự suy ra tuyến từ các chuyến trong lô và gỡ xung đột cùng tuyến');
select is(to_char((select depart_at from public.trips where id = (select v from t.ids where k = 'T16')) at time zone 'Asia/Ho_Chi_Minh', 'HH24:MI'),
  '08:00', 'Chuyến được đồng bộ theo giờ Vexere khi scope được suy ra');
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T7')), null,
  'Tự gỡ xe chồng giờ ở chuyến cùng tuyến chưa xuất bến');

-- (b) CÓ p_scope: gỡ X2 khỏi T7 (chưa xuất bến, cùng tuyến đã đọc) rồi xếp X2 cho T16
select is((select (e ->> 'ok')::boolean from jsonb_array_elements(
    public.import_schedule(jsonb_build_array(jsonb_build_object(
      'trip_id', (select v from t.ids where k = 'T16'),
      'vehicle_id', (select v from t.ids where k = 'X2'), 'driver1', null,
      'depart_at', (app.local_today() + 3 + time '08:00')::timestamp at time zone 'Asia/Ho_Chi_Minh',
      'arrive_at', (app.local_today() + 3 + time '11:00')::timestamp at time zone 'Asia/Ho_Chi_Minh')),
      'lịch Vexere', array[(select v from t.ids where k = 'R')]::uuid[])) e),
  true, 'Có p_scope: xếp được (đã gỡ xe chồng giờ)');
select is(to_char((select depart_at from public.trips where id = (select v from t.ids where k = 'T16')) at time zone 'Asia/Ho_Chi_Minh', 'HH24:MI'),
  '08:00', 'Chuyến dời theo giờ Vexere');
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T7')), null,
  'Gỡ xe chồng giờ ở chuyến CHƯA xuất bến (Vexere là chuẩn)');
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
    jsonb_build_array(jsonb_build_object('trip_id', (select v from t.ids where k = 'T16'), 'vehicle_id', null, 'driver1', null)),
    'lịch Vexere', array[(select v from t.ids where k = 'R')]::uuid[]),
  'P0002', null, 'Nhà xe B không nhập lịch vào chuyến của nhà xe A');
-- đọc bằng quyền nền tảng (RLS của nhà xe B che mất chuyến của A)
reset role;
select is((select vehicle_id from public.trips where tenant_id = (select v from t.ids where k = 'A') and id = (select v from t.ids where k = 'T16')),
  (select v from t.ids where k = 'X2'), 'Chuyến của nhà xe A không bị nhà xe B sửa');


-- ---------------------------------------------------------------- 5) Đồng bộ cả ngày là một transaction: lỗi phân công phải rollback chuyến vừa tạo
-- Cần đủ cả xe và lái để RPC chuyển chuyến mới vào import_schedule. Nếu lái
-- null, nghiệp vụ đồng bộ sẽ hủy mềm chuyến thiếu phân công thay vì xếp xe;
-- khi đó xe không hợp lệ không kiểm thử được nhánh rollback phân công.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';

select throws_ok(format(
  'select public.sync_vexere_day(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[])',
  app.local_today() + 3,
  '{}'::uuid[],
  jsonb_build_array(jsonb_build_object(
    'route_id', (select v from t.ids where k = 'R'),
    'direction', 'di', 'depart_time', '19:00',
    'vehicle_id', '99999999-9999-9999-9999-999999999999', 'driver1', (select v from t.ids where k = 'D1')
  )),
  '[]'::jsonb,
  '{}'::uuid[]
), '23514', null, 'Lỗi xếp xe sau khi tạo chuyến phải làm RPC atomic thất bại');

select is((select count(*)::int from public.trips
  where tenant_id = (select v from t.ids where k = 'A')
    and route_id = (select v from t.ids where k = 'R')
    and service_date = app.local_today() + 3
    and to_char(depart_at at time zone 'Asia/Ho_Chi_Minh', 'HH24:MI') = '19:00'),
  0, 'RPC lỗi phải rollback cả chuyến mới vừa tạo');

-- Thành công: tạo chuyến mới và hủy chuyến dư trong cùng một RPC.
select lives_ok(format(
  'select public.sync_vexere_day(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[])',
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
  'select public.sync_vexere_day(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[])',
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
  'select public.sync_vexere_day(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[])',
  app.local_today() + 4,
  '{}'::uuid[],
  jsonb_build_array(
    jsonb_build_object('route_id', (select v from t.ids where k = 'R'), 'direction', 'di', 'depart_time', '21:00', 'vehicle_id', null, 'driver1', null),
    jsonb_build_object('route_id', (select v from t.ids where k = 'R'), 'direction', 'di', 'depart_time', '21:00', 'vehicle_id', null, 'driver1', null)
  ),
  '[]'::jsonb,
  '{}'::uuid[]
), '22023', null, 'RPC từ chối hai chuyến mới trùng tuyến/chiều/ngày/giờ trong payload');

-- ---------------------------------------------------------------- 6) Đồng bộ VeXeRe được cập nhật xe/lái cho chuyến đã xuất bến, giữ nguyên trạng thái lịch sử.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok(format(
  'select public.sync_vexere_day(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[])',
  app.local_today() + 3,
  '{}'::uuid[],
  '[]'::jsonb,
  jsonb_build_array(jsonb_build_object(
    'trip_id', (select v from t.ids where k = 'T6'),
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
  'select public.sync_vexere_day(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[])',
  app.local_today() + 3,
  '{}'::uuid[],
  '[]'::jsonb,
  jsonb_build_array(jsonb_build_object(
    'trip_id', (select v from t.ids where k = 'T16'),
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
select throws_ok(format(
  'select public.sync_vexere_day(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[])',
  app.local_today() + 3,
  '{}'::uuid[],
  '[]'::jsonb,
  jsonb_build_array(jsonb_build_object(
    'trip_id', (select v from t.ids where k = 'T16'),
    'vehicle_id', (select v from t.ids where k = 'X4'),
    'driver1', null
  )),
  '{}'::uuid[]
), '23514', null, 'RPC rollback toàn ngày khi trigger chặn xe mới có sơ đồ ghế không tương thích với vé hiện hữu');
reset role;
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T16')),
  (select v from t.ids where k = 'X1'), 'Đổi xe không tương thích bị rollback, xe cũ vẫn giữ nguyên');
select is((select count(*)::int from public.seat_inventory where trip_id = (select v from t.ids where k = 'T16') and status = 'giu'),
  1, 'Vé vẫn nguyên vẹn sau khi từ chối xe không tương thích');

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
select ok(
  position('app.vexere_authoritative_sync' in pg_catalog.pg_get_functiondef(
    'public.import_schedule_atomic(jsonb,text,uuid[],uuid[],uuid[],text)'::regprocedure
  )) > 0
  and position('app.vexere_assignment_warnings' in pg_catalog.pg_get_functiondef(
    'public.import_schedule_atomic(jsonb,text,uuid[],uuid[],uuid[],text)'::regprocedure
  )) > 0,
  'RPC nhập lịch giao diện áp dụng nguồn Vexere và trả cảnh báo xung đột thay vì chặn lịch'
);


-- ---------------------------------------------------------------- 8) Reopen/cancel ID arrays use explicit unnest output-column aliases.
select lives_ok(format(
  'select public.sync_vexere_day(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[])',
  app.local_today() + 3,
  array[(select v from t.ids where k = 'T7')]::uuid[],
  '[]'::jsonb,
  '[]'::jsonb,
  '{}'::uuid[]
), 'RPC atomic mở lại chuyến bằng p_reopen_ids');
select is((select status from public.trips where id = (select v from t.ids where k = 'T7')),
  'mo', 'Chuyến được mở lại đúng trạng thái');

select lives_ok(format(
  'select public.sync_vexere_day(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[])',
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
  'select public.sync_vexere_day(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[])',
  app.local_today() + 3,
  '{}'::uuid[],
  '[]'::jsonb,
  '[]'::jsonb,
  array[(select v from t.ids where k = 'T16')]::uuid[]
), 'Vexere được hủy mềm chuyến còn vé mà không xóa vé/giao dịch');
reset role;
select is((select status from public.trips where id = (select v from t.ids where k = 'T16')),
  'huy', 'Trạng thái chuyến có vé được cập nhật theo Vexere');
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T16')),
  (select v from t.ids where k = 'X1'), 'Xe và lịch sử phân công vẫn được giữ khi hủy');
select is((select count(*)::int from public.seat_inventory where trip_id = (select v from t.ids where k = 'T16') and status = 'giu'),
  1, 'Vé giữ chỗ được bảo toàn khi Vexere hủy mềm');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok(format(
  'select public.sync_vexere_day(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[])',
  app.local_today() + 3,
  array[(select v from t.ids where k = 'T16')]::uuid[],
  '[]'::jsonb,
  jsonb_build_array(jsonb_build_object(
    'trip_id', (select v from t.ids where k = 'T16'),
    'vehicle_id', (select v from t.ids where k = 'X1'),
    'driver1', null
  )),
  '{}'::uuid[]
), 'Vexere mở lại chuyến có vé và giữ nguyên vé/giao dịch');
reset role;
select is((select status from public.trips where id = (select v from t.ids where k = 'T16')),
  'mo', 'Chuyến có vé được mở lại theo Vexere');
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T16')),
  (select v from t.ids where k = 'X1'), 'Xe được gán lại theo Vexere khi mở lại');
select is((select count(*)::int from public.seat_inventory where trip_id = (select v from t.ids where k = 'T16') and status = 'giu'),
  1, 'Vé giữ chỗ vẫn nguyên vẹn sau khi mở lại');

-- Vexere là nguồn lịch chuẩn: xung đột xe/lái không được chặn hoặc làm lùi lịch nguồn.
-- TMS phải ghi chuyến mới, giữ nguyên chuyến đang dùng tài nguyên và trả cảnh báo vận hành.
create temp table vexere_conflict_capture (result jsonb) on commit drop;
insert into pg_temp.vexere_conflict_capture
select public.sync_vexere_day(
  app.local_today() + 3,
  '{}'::uuid[],
  jsonb_build_array(jsonb_build_object(
    'route_id', (select v from t.ids where k = 'R'),
    'direction', 'di', 'depart_time', '09:00',
    'vehicle_id', (select v from t.ids where k = 'X1'),
    'driver1', (select v from t.ids where k = 'D1')
  )),
  '[]'::jsonb,
  '{}'::uuid[]
);
select ok(
  exists (
    select 1 from pg_temp.vexere_conflict_capture c,
      jsonb_array_elements(c.result -> 'assignment_results') r
    where coalesce(jsonb_array_length(r -> 'warnings'), 0) > 0
  ),
  'Vexere vẫn cập nhật lịch và trả cảnh báo khi xe/lái bị trùng giờ'
);
select is((select count(*)::int from public.trips
  where tenant_id = (select v from t.ids where k = 'A')
    and route_id = (select v from t.ids where k = 'R')
    and service_date = app.local_today() + 3
    and to_char(depart_at at time zone 'Asia/Ho_Chi_Minh', 'HH24:MI') = '09:00'),
  1, 'Xung đột không làm rollback chuyến nguồn Vexere');

-- Chuyến mới thiếu tài xế vẫn là chuyến hoạt động; chỉ lưu đúng phân công Vexere đang cung cấp.
select lives_ok(format(
  'select public.sync_vexere_day(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[])',
  app.local_today() + 3,
  '{}'::uuid[],
  jsonb_build_array(jsonb_build_object(
    'route_id', (select v from t.ids where k = 'R'),
    'direction', 'di', 'depart_time', '20:30',
    'vehicle_id', (select v from t.ids where k = 'X1'), 'driver1', null
  )),
  '[]'::jsonb,
  '{}'::uuid[]
), 'Chuyến mới thiếu tài xế vẫn được tạo và giữ trạng thái hoạt động theo Vexere');
insert into t.ids select 'T_UNASSIGNED', id from public.trips
 where tenant_id = (select v from t.ids where k = 'A')
   and route_id = (select v from t.ids where k = 'R')
   and service_date = app.local_today() + 3
   and to_char(depart_at at time zone 'Asia/Ho_Chi_Minh', 'HH24:MI') = '20:30';
select is((select status from public.trips where id = (select v from t.ids where k = 'T_UNASSIGNED')),
  'mo', 'Thiếu tài xế không bị suy diễn thành Hủy');
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T_UNASSIGNED')),
  (select v from t.ids where k = 'X1'), 'Xe đã có trong nguồn Vexere được lưu đúng');
select is((select count(*)::int from public.trip_crew where trip_id = (select v from t.ids where k = 'T_UNASSIGNED') and active),
  0, 'Chuyến thiếu tài xế không tự tạo phân công lái');

-- ---------------------------------------------------------------- 10) Vexere áp trạng thái cuối theo nguồn, kể cả đổi xe/lái chéo giữa các chuyến.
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

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok(format(
  'select public.sync_vexere_day(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[])',
  app.local_today() + 3,
  '{}'::uuid[],
  '[]'::jsonb,
  jsonb_build_array(
    jsonb_build_object('trip_id', (select v from t.ids where k = 'T20'), 'vehicle_id', (select v from t.ids where k = 'X2'), 'driver1', (select v from t.ids where k = 'D2')),
    jsonb_build_object('trip_id', (select v from t.ids where k = 'T21'), 'vehicle_id', (select v from t.ids where k = 'X1'), 'driver1', (select v from t.ids where k = 'D1'))
  ),
  '{}'::uuid[]
), 'Full batch cho phép hoán đổi xe/lái giữa hai chuyến đang chồng giờ');
reset role;
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T20')),
  (select v from t.ids where k = 'X2'), 'T20 nhận xe X2 sau khi giải phóng toàn batch');
select is((select staff_id from public.trip_crew where trip_id = (select v from t.ids where k = 'T20') and role = 'lai_xe_1' and active),
  (select v from t.ids where k = 'D2'), 'T20 nhận lái D2 sau khi giải phóng toàn batch');
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T21')),
  (select v from t.ids where k = 'X1'), 'T21 nhận xe X1 sau khi giải phóng toàn batch');
select is((select staff_id from public.trip_crew where trip_id = (select v from t.ids where k = 'T21') and role = 'lai_xe_1' and active),
  (select v from t.ids where k = 'D1'), 'T21 nhận lái D1 sau khi giải phóng toàn batch');

-- Dòng thứ hai lỗi sau khi dòng đầu đã được xử lý: mọi phân công phải
-- quay về trạng thái trước RPC, kể cả những dòng đã ghi thành công.
-- Chứng minh riêng dòng đầu có thể ghi thật trước khi thử batch thất bại,
-- để test không qua giả vì cả hai dòng đều đã lỗi.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok(format(
  'select public.sync_vexere_day(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[])',
  app.local_today() + 3, '{}'::uuid[], '[]'::jsonb,
  jsonb_build_array(jsonb_build_object('trip_id', (select v from t.ids where k = 'T20'),
    'vehicle_id', (select v from t.ids where k = 'X3'), 'driver1', (select v from t.ids where k = 'D2'))), '{}'::uuid[]
), 'Dòng đầu của batch rollback có thể xếp thành công khi chạy riêng');
reset role;
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T20')),
  (select v from t.ids where k = 'X3'), 'Xác minh dòng đầu thực sự ghi được xe mới');
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok(format(
  'select public.sync_vexere_day(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[])',
  app.local_today() + 3, '{}'::uuid[], '[]'::jsonb,
  jsonb_build_array(jsonb_build_object('trip_id', (select v from t.ids where k = 'T20'),
    'vehicle_id', (select v from t.ids where k = 'X2'), 'driver1', (select v from t.ids where k = 'D2'))), '{}'::uuid[]
), 'Khôi phục fixture trước kiểm thử rollback giữa batch');
select throws_ok(format(
  'select public.sync_vexere_day(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[])',
  app.local_today() + 3, '{}'::uuid[], '[]'::jsonb,
  jsonb_build_array(
    jsonb_build_object('trip_id', (select v from t.ids where k = 'T20'), 'vehicle_id', (select v from t.ids where k = 'X3'), 'driver1', (select v from t.ids where k = 'D2')),
    jsonb_build_object('trip_id', (select v from t.ids where k = 'T21'), 'vehicle_id', '99999999-9999-9999-9999-999999999999', 'driver1', (select v from t.ids where k = 'D1'))
  ), '{}'::uuid[]
), '23514', null, 'Dòng lỗi giữa batch rollback cả những dòng đã xếp trước đó');
reset role;
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T20')),
  (select v from t.ids where k = 'X2'), 'Rollback giữa batch giữ xe cũ T20');
select is((select staff_id from public.trip_crew where trip_id = (select v from t.ids where k = 'T20') and role = 'lai_xe_1' and active),
  (select v from t.ids where k = 'D2'), 'Rollback giữa batch giữ lái cũ T20');
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T21')),
  (select v from t.ids where k = 'X1'), 'Rollback giữa batch giữ xe cũ T21');
select is((select staff_id from public.trip_crew where trip_id = (select v from t.ids where k = 'T21') and role = 'lai_xe_1' and active),
  (select v from t.ids where k = 'D1'), 'Rollback giữa batch giữ lái cũ T21');

-- Vexere có quyền cập nhật đúng xe/lái nguồn, không tự gỡ phân công của chuyến ngoài batch.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok(format(
  'select public.sync_vexere_day(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[])',
  app.local_today() + 3, '{}'::uuid[], '[]'::jsonb,
  jsonb_build_array(jsonb_build_object('trip_id', (select v from t.ids where k = 'T20'),
    'vehicle_id', (select v from t.ids where k = 'X1'), 'driver1', (select v from t.ids where k = 'D2'))), '{}'::uuid[]
), 'Vexere vẫn cập nhật xe dù xe đang trùng giờ ngoài batch');
select lives_ok(format(
  'select public.sync_vexere_day(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[])',
  app.local_today() + 3, '{}'::uuid[], '[]'::jsonb,
  jsonb_build_array(jsonb_build_object('trip_id', (select v from t.ids where k = 'T20'),
    'vehicle_id', (select v from t.ids where k = 'X2'), 'driver1', (select v from t.ids where k = 'D1'))), '{}'::uuid[]
), 'Vexere vẫn cập nhật lái dù lái đang trùng giờ ngoài batch');
reset role;
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T21')),
  (select v from t.ids where k = 'X1'), 'Chuyến ngoài batch không bị sửa để nhường xe');
select is((select staff_id from public.trip_crew where trip_id = (select v from t.ids where k = 'T21') and role = 'lai_xe_1' and active),
  (select v from t.ids where k = 'D1'), 'Chuyến ngoài batch không bị sửa để nhường lái');
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T20')),
  (select v from t.ids where k = 'X2'), 'Chuyến trong batch theo đúng xe cuối cùng từ Vexere');
select is((select staff_id from public.trip_crew where trip_id = (select v from t.ids where k = 'T20') and role = 'lai_xe_1' and active),
  (select v from t.ids where k = 'D1'), 'Chuyến trong batch theo đúng lái cuối cùng từ Vexere');
select lives_ok(format(
  'select public.sync_vexere_day(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[])',
  app.local_today() + 3, '{}'::uuid[], '[]'::jsonb, '[]'::jsonb,
  array[(select v from t.ids where k = 'T21')]::uuid[]
), 'Sync Vexere hủy T21 để kiểm tra giữ lịch sử tổ lái');
select lives_ok(format(
  'select public.sync_vexere_day(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[])',
  app.local_today() + 3,
  array[(select v from t.ids where k = 'T21')]::uuid[],
  '[]'::jsonb,
  jsonb_build_array(jsonb_build_object(
    'trip_id', (select v from t.ids where k = 'T21'),
    'vehicle_id', (select v from t.ids where k = 'X1'),
    'driver1', (select v from t.ids where k = 'D1')
  )),
  '{}'::uuid[]
), 'Sync Vexere mở lại T21 và phân công lại mà không xóa lịch sử tổ lái');
select is((select count(*)::int from public.trip_crew
  where trip_id = (select v from t.ids where k = 'T21') and role = 'lai_xe_1'),
  3, 'Sync Vexere giữ cả bản ghi phân công lái cũ sau hủy/mở lại');
select is((select count(*)::int from public.trip_crew
  where trip_id = (select v from t.ids where k = 'T21') and role = 'lai_xe_1' and active),
  1, 'Sync Vexere chỉ kích hoạt một bản ghi phân công lái hiện tại');


-- Hoán đổi riêng xe, sau đó hoán đổi riêng lái: mỗi thao tác giữ nguyên
-- phân công còn lại và được kiểm tra bằng cách đọc lại dữ liệu đã ghi.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok(format(
  'select public.sync_vexere_day(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[])',
  app.local_today() + 3, '{}'::uuid[], '[]'::jsonb,
  jsonb_build_array(
    jsonb_build_object('trip_id', (select v from t.ids where k = 'T20'), 'vehicle_id', (select v from t.ids where k = 'X1'), 'driver1', (select v from t.ids where k = 'D2')),
    jsonb_build_object('trip_id', (select v from t.ids where k = 'T21'), 'vehicle_id', (select v from t.ids where k = 'X2'), 'driver1', (select v from t.ids where k = 'D1'))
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
  'select public.sync_vexere_day(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[])',
  app.local_today() + 3, '{}'::uuid[], '[]'::jsonb,
  jsonb_build_array(
    jsonb_build_object('trip_id', (select v from t.ids where k = 'T20'), 'vehicle_id', (select v from t.ids where k = 'X1'), 'driver1', (select v from t.ids where k = 'D1')),
    jsonb_build_object('trip_id', (select v from t.ids where k = 'T21'), 'vehicle_id', (select v from t.ids where k = 'X2'), 'driver1', (select v from t.ids where k = 'D2'))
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
  position('public.import_schedule(' in
    pg_catalog.pg_get_functiondef('public.import_schedule_atomic(jsonb,text,uuid[],uuid[],uuid[],text)'::regprocedure)) > 0
  and position('app.vexere_authoritative_sync' in
    pg_catalog.pg_get_functiondef('public.import_schedule_atomic(jsonb,text,uuid[],uuid[],uuid[],text)'::regprocedure)) > 0,
  'RPC nguyên tử gọi đúng overload import_schedule và bật context nguồn Vexere trong transaction'
);
select ok(
  position('perform public.reopen_trip(v_trip_id)' in lower(
    pg_catalog.pg_get_functiondef('public.import_schedule_atomic(jsonb,text,uuid[],uuid[],uuid[],text)'::regprocedure)
  )) = 0
  and position('set status = ''mo''' in lower(
    pg_catalog.pg_get_functiondef('public.import_schedule_atomic(jsonb,text,uuid[],uuid[],uuid[],text)'::regprocedure)
  )) > 0
  and position('set active = false' in lower(
    pg_catalog.pg_get_functiondef('public.import_schedule_atomic(jsonb,text,uuid[],uuid[],uuid[],text)'::regprocedure)
  )) > 0
  and position('set status = ''huy''' in lower(
    pg_catalog.pg_get_functiondef('public.import_schedule_atomic(jsonb,text,uuid[],uuid[],uuid[],text)'::regprocedure)
  )) > 0
  and position('public.cancel_trip(' in
    pg_catalog.pg_get_functiondef('public.import_schedule_atomic(jsonb,text,uuid[],uuid[],uuid[],text)'::regprocedure)) = 0,
  'Mở lại/hủy mềm trong cùng RPC, giữ lịch sử tổ lái và không gọi hàm hủy cũ'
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
  exists (select 1 from pg_catalog.pg_trigger
          where tgrelid = 'public.trips'::regclass
            and tgname = 'trips_guard_vexere_auto_assignment'
            and not tgisinternal),
  'Cập nhật xe có trigger bảo vệ auto-apply ở database'
);
select ok(
  position('app.vexere_auto_apply' in pg_catalog.pg_get_functiondef(
    'public.import_schedule_atomic_auto(jsonb,text,uuid[],uuid[],uuid[],text,jsonb,jsonb,jsonb,jsonb)'::regprocedure
  )) > 0,
  'RPC auto-apply bật cờ transaction-local trước khi ghi'
);
select ok(
  position('app.vexere_authoritative_sync' in lower(pg_catalog.pg_get_functiondef(
    'app.guard_vexere_auto_assignment()'::regprocedure
  ))) > 0
  and position('seat_inventory' in lower(pg_catalog.pg_get_functiondef(
    'app.guard_vexere_auto_assignment()'::regprocedure
  ))) > 0
  and position('shipments' in lower(pg_catalog.pg_get_functiondef(
    'app.guard_vexere_auto_assignment()'::regprocedure
  ))) > 0
  and position('departed_at' in lower(pg_catalog.pg_get_functiondef(
    'app.guard_vexere_auto_assignment()'::regprocedure
  ))) > 0,
  'Chỉ sync Vexere được bỏ qua guard; auto-apply nguồn khác vẫn bị chặn khi có vé/hàng/xuất bến'
);
select ok(
  position('cho_xep' in lower(pg_catalog.pg_get_functiondef(
    'app.check_trip_type_change()'::regprocedure
  ))) > 0
  and position('vehicle_type_seats' in lower(pg_catalog.pg_get_functiondef(
    'app.check_trip_type_change()'::regprocedure
  ))) > 0,
  'Đổi xe vẫn bị chặn nếu sơ đồ xe mới không có ghế của vé hiện hữu'
);
select ok(
  position('from public.seat_inventory s' in lower(pg_catalog.pg_get_functiondef(
    'app.check_trip_type_change()'::regprocedure
  ))) > 0
  and position('vehicle_type_id = v_type' in lower(pg_catalog.pg_get_functiondef(
    'app.check_trip_type_change()'::regprocedure
  ))) > 0,
  'Vé/ghế được kiểm tra fail-closed kể cả khi chuyến cũ chưa có vehicle_type_id hoặc xe mới thiếu sơ đồ'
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

-- ---------------------------------------------------------------- 13) Vexere hủy/mở lại chuyến ĐÃ XUẤT BẾN có vé: giữ nguyên vé và departure history.
create table t.departure_before (trip_id uuid primary key, departed_at timestamptz not null, depart_at timestamptz not null);
insert into t.departure_before
select id, departed_at, depart_at from public.trips where id = (select v from t.ids where k = 'T6');

insert into public.seat_inventory (
  tenant_id, booking_id, trip_id, seat_label, from_stop_id, to_stop_id,
  from_idx, to_idx, price, status, hold_until, created_by
)
values (
  (select v from t.ids where k = 'A'), (select v from t.ids where k = 'BOOK'),
  (select v from t.ids where k = 'T6'), 'A1',
  (select id from public.stops where code = 'HN'),
  (select id from public.stops where code = 'VT'),
  0, 1, 100000, 'giu', now() + interval '5 minutes',
  '00000000-0000-0000-0000-0000000000b1'
);

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok(format(
  'select public.sync_vexere_day(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[])',
  (select service_date from public.trips where id = (select v from t.ids where k = 'T6')),
  '{}'::uuid[], '[]'::jsonb,
  jsonb_build_array(jsonb_build_object(
    'trip_id', (select v from t.ids where k = 'T6'),
    'vehicle_id', (select vehicle_id from public.trips where id = (select v from t.ids where k = 'T6')),
    'driver1', (select staff_id from public.trip_crew where trip_id = (select v from t.ids where k = 'T6') and role = 'lai_xe_1' and active),
    'depart_at', (select depart_at + interval '15 minutes' from public.trips where id = (select v from t.ids where k = 'T6')),
    'arrive_at', (select arrive_at + interval '15 minutes' from public.trips where id = (select v from t.ids where k = 'T6')),
    'cancel_after_assignment', true
  )),
  array[(select v from t.ids where k = 'T6')]::uuid[]
), 'Vexere cập nhật giờ rồi hủy chuyến đã xuất bến có vé trong cùng transaction');
reset role;
select is((select status from public.trips where id = (select v from t.ids where k = 'T6')),
  'huy', 'Trạng thái chuyến theo Vexere được cập nhật thành hủy');
select is((select depart_at from public.trips where id = (select v from t.ids where k = 'T6')),
  (select depart_at + interval '15 minutes' from t.departure_before where trip_id = (select v from t.ids where k = 'T6')),
  'Giờ lịch được cập nhật theo Vexere trước khi hủy chuyến');
select is((select count(*)::int from public.seat_inventory
           where trip_id = (select v from t.ids where k = 'T6') and status = 'giu' and seat_label = 'A1'),
  1, 'Vé giữ chỗ và nhãn ghế còn nguyên sau khi Vexere hủy');
select is((select departed_at from public.trips where id = (select v from t.ids where k = 'T6')),
  (select departed_at from t.departure_before where trip_id = (select v from t.ids where k = 'T6')),
  'Thời điểm xuất bến lịch sử không bị thay đổi');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok(format(
  'select public.sync_vexere_day(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[])',
  (select service_date from public.trips where id = (select v from t.ids where k = 'T6')),
  array[(select v from t.ids where k = 'T6')]::uuid[],
  '[]'::jsonb,
  jsonb_build_array(jsonb_build_object(
    'trip_id', (select v from t.ids where k = 'T6'),
    'vehicle_id', (select v from t.ids where k = 'X1'),
    'driver1', (select v from t.ids where k = 'D1')
  )),
  '{}'::uuid[]
), 'Vexere mở lại chuyến đã xuất bến có vé và đồng bộ phân công');
reset role;
select is((select status from public.trips where id = (select v from t.ids where k = 'T6')),
  'mo', 'Chuyến được mở lại theo trạng thái Vexere');
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T6')),
  (select v from t.ids where k = 'X1'), 'Xe được cập nhật theo Vexere sau khi mở lại');
select is((select staff_id from public.trip_crew
           where trip_id = (select v from t.ids where k = 'T6') and role = 'lai_xe_1' and active),
  (select v from t.ids where k = 'D1'), 'Lái xe được cập nhật theo Vexere sau khi mở lại');
select is((select count(*)::int from public.seat_inventory
           where trip_id = (select v from t.ids where k = 'T6') and status = 'giu' and seat_label = 'A1'),
  1, 'Vé/ghế giữ nguyên sau khi mở lại');
select is((select departed_at from public.trips where id = (select v from t.ids where k = 'T6')),
  (select departed_at from t.departure_before where trip_id = (select v from t.ids where k = 'T6')),
  'Lịch sử xuất bến được giữ nguyên sau khi mở lại');

-- ---------------------------------------------------------------- 14) Vexere ghi rõ Chưa xếp xe/lái: chỉ gỡ phân công, KHÔNG hủy chuyến.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok(format(
  'select public.sync_vexere_day(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[])',
  (select service_date from public.trips where id = (select v from t.ids where k = 'T6')),
  '{}'::uuid[],
  '[]'::jsonb,
  jsonb_build_array(jsonb_build_object(
    'trip_id', (select v from t.ids where k = 'T6'),
    'vehicle_id', null,
    'driver1', null
  )),
  '{}'::uuid[]
), 'Vexere xác nhận chưa xếp xe/lái: gỡ phân công mà không hủy chuyến có vé');
reset role;
select is((select status from public.trips where id = (select v from t.ids where k = 'T6')),
  'mo', 'Chuyến thiếu xe/lái vẫn giữ trạng thái đang hoạt động');
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T6')),
  null::uuid, 'Xe được gỡ theo trạng thái nguồn Chưa xếp xe');
select is((select count(*)::int from public.trip_crew
           where trip_id = (select v from t.ids where k = 'T6') and role = 'lai_xe_1' and active),
  0, 'Lái xe được gỡ theo trạng thái nguồn Chưa xếp lái');
select is((select count(*)::int from public.seat_inventory
           where trip_id = (select v from t.ids where k = 'T6') and status = 'giu' and seat_label = 'A1'),
  1, 'Vé giữ chỗ và nhãn ghế không đổi khi gỡ phân công');
select is((select departed_at from public.trips where id = (select v from t.ids where k = 'T6')),
  (select departed_at from t.departure_before where trip_id = (select v from t.ids where k = 'T6')),
  'Gỡ phân công không xóa lịch sử xuất bến');

-- ---------------------------------------------------------------- 15) Vexere đổi giờ chuyến đã xuất bến: cập nhật giờ kế hoạch, giữ departed_at và vé/ghế.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok(format(
  'select public.sync_vexere_day(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[])',
  (select service_date from public.trips where id = (select v from t.ids where k = 'T6')),
  '{}'::uuid[],
  '[]'::jsonb,
  jsonb_build_array(jsonb_build_object(
    'trip_id', (select v from t.ids where k = 'T6'),
    'vehicle_id', null,
    'driver1', null,
    'depart_at', '2026-12-05T09:00:00+07:00',
    'arrive_at', '2026-12-05T11:00:00+07:00'
  )),
  '{}'::uuid[]
), 'Vexere đổi giờ kế hoạch của chuyến đã xuất bến có vé');
reset role;
select is((select depart_at from public.trips where id = (select v from t.ids where k = 'T6')),
  '2026-12-05T09:00:00+07:00'::timestamptz, 'Giờ khởi hành kế hoạch khớp Vexere');
select is((select arrive_at from public.trips where id = (select v from t.ids where k = 'T6')),
  '2026-12-05T11:00:00+07:00'::timestamptz, 'Giờ đến kế hoạch giữ đúng thời lượng chuyến');
select is((select departed_at from public.trips where id = (select v from t.ids where k = 'T6')),
  (select departed_at from t.departure_before where trip_id = (select v from t.ids where k = 'T6')),
  'Đổi giờ kế hoạch không ghi đè thời điểm xuất bến thực tế');
select is((select count(*)::int from public.seat_inventory
           where trip_id = (select v from t.ids where k = 'T6') and status = 'giu' and seat_label = 'A1'),
  1, 'Đổi giờ không xóa vé giữ chỗ hoặc đổi nhãn ghế');

-- ---------------------------------------------------------------- 16) Dòng Hủy tường minh vẫn cập nhật lịch Vexere trước khi soft-cancel cùng transaction.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok(format(
  'select public.sync_vexere_day(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[])',
  (select service_date from public.trips where id = (select v from t.ids where k = 'T6')),
  '{}'::uuid[],
  '[]'::jsonb,
  jsonb_build_array(jsonb_build_object(
    'trip_id', (select v from t.ids where k = 'T6'),
    'vehicle_id', null,
    'driver1', null,
    'depart_at', '2026-12-05T10:00:00+07:00',
    'arrive_at', '2026-12-05T12:00:00+07:00',
    'cancel_after_assignment', true
  )),
  array[(select v from t.ids where k = 'T6')]::uuid[]
), 'Vexere cập nhật giờ kế hoạch rồi Hủy mềm chuyến trong cùng transaction');
reset role;
select is((select status from public.trips where id = (select v from t.ids where k = 'T6')),
  'huy'::text, 'Trạng thái chuyến theo đúng lệnh Hủy tường minh');
select is((select depart_at from public.trips where id = (select v from t.ids where k = 'T6')),
  '2026-12-05T10:00:00+07:00'::timestamptz, 'Giờ kế hoạch từ dòng Hủy được cập nhật trước khi soft-cancel');
select is((select departed_at from public.trips where id = (select v from t.ids where k = 'T6')),
  (select departed_at from t.departure_before where trip_id = (select v from t.ids where k = 'T6')),
  'Soft-cancel không ghi đè lịch sử xuất bến thực tế');
select is((select count(*)::int from public.seat_inventory
           where trip_id = (select v from t.ids where k = 'T6') and status = 'giu' and seat_label = 'A1'),
  1, 'Soft-cancel không xóa vé giữ chỗ hoặc đổi nhãn ghế');

-- ---------------------------------------------------------------- 17) Manual import RPC cũng cho phép áp lịch nguồn rồi Hủy tường minh trong một transaction.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok(format('select public.reopen_trip(%L::uuid)',
  (select v from t.ids where k = 'T6')), 'Mở lại chuyến để kiểm tra manual atomic RPC');
select lives_ok(format(
  'select public.import_schedule_atomic(%L::jsonb, %L, %L::uuid[], %L::uuid[], %L::uuid[], %L)',
  jsonb_build_array(jsonb_build_object(
    'trip_id', (select v from t.ids where k = 'T6'),
    'vehicle_id', null,
    'driver1', null,
    'depart_at', '2026-12-05T10:00:00+07:00',
    'arrive_at', '2026-12-05T12:00:00+07:00',
    'cancel_after_assignment', true
  )),
  'Vexere',
  '{}'::uuid[],
  '{}'::uuid[],
  array[(select v from t.ids where k = 'T6')]::uuid[],
  'Hủy theo Vexere'
), 'Manual atomic RPC áp lịch trước rồi Hủy mềm');
reset role;
select is((select status from public.trips where id = (select v from t.ids where k = 'T6')),
  'huy'::text, 'Manual atomic RPC giữ trạng thái Hủy nguồn');
select is((select count(*)::int from public.seat_inventory
           where trip_id = (select v from t.ids where k = 'T6') and status = 'giu' and seat_label = 'A1'),
  1, 'Manual atomic RPC không xóa vé/ghế khi Hủy');

select is((select trip_id from public.shipments where code = 'VEXERE-SHIP-T6'),
  (select v from t.ids where k = 'T6'), 'Đổi giờ/Hủy chuyến không xóa hoặc chuyển phiếu gửi sang chuyến khác');
select is((select status from public.shipments where code = 'VEXERE-SHIP-T6'),
  'nhan'::text, 'Đổi giờ/Hủy chuyến không đổi trạng thái phiếu gửi');
select is((select fee_paid_at from public.shipments where code = 'VEXERE-SHIP-T6'),
  '2026-12-01T08:00:00+07:00'::timestamptz, 'Đổi giờ/Hủy chuyến không sửa mốc thu phí');
select is((select cod_amount from public.shipments where code = 'VEXERE-SHIP-T6'),
  5000, 'Đổi giờ/Hủy chuyến không sửa số tiền thu hộ');
select is((select cod_collected_at from public.shipments where code = 'VEXERE-SHIP-T6'),
  '2026-12-05T08:10:00+07:00'::timestamptz, 'Đổi giờ/Hủy chuyến không sửa mốc thu hộ');
select is((select cod_paid_out_at from public.shipments where code = 'VEXERE-SHIP-T6'),
  '2026-12-05T08:30:00+07:00'::timestamptz, 'Đổi giờ/Hủy chuyến không sửa mốc chi trả thu hộ');
select is((select shipment_id from public.ledger_transactions where note = 'VEXERE-T6-LEDGER-REFERENCE'),
  (select id from public.shipments where code = 'VEXERE-SHIP-T6'),
  'Đổi giờ/Hủy chuyến không xóa hoặc đổi liên kết sổ cái của phiếu gửi');
select is((select request_id from public.shipments where code = 'VEXERE-SHIP-T6'),
  '99999999-9999-9999-9999-999999999991'::uuid,
  'Đổi giờ/Hủy chuyến không làm mất idempotency/webhook reference của phiếu gửi');

-- 18) Vexere là nguồn chuẩn: xung đột phân công được ghi theo nguồn, không tự sửa chuyến khác.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok($$ select public.add_extra_trip((select v from t.ids where k = 'R'), 'di', app.local_today() + 3, '07:00', null) $$, 'Tạo chuyến nền 07:00');
select lives_ok($$ select public.add_extra_trip((select v from t.ids where k = 'R'), 'di', app.local_today() + 3, '08:00', null) $$, 'Tạo chuyến Vexere 08:00');
insert into t.ids select 'T7', id from public.trips
 where route_id = (select v from t.ids where k = 'R') and service_date = app.local_today() + 3
   and to_char(depart_at at time zone 'Asia/Ho_Chi_Minh', 'HH24:MI') = '07:00';
insert into t.ids select 'T8', id from public.trips
 where route_id = (select v from t.ids where k = 'R') and service_date = app.local_today() + 3
   and to_char(depart_at at time zone 'Asia/Ho_Chi_Minh', 'HH24:MI') = '08:00';
select lives_ok(format('select public.import_schedule(%L, %L)',
  jsonb_build_array(jsonb_build_object('trip_id', (select v from t.ids where k = 'T7'),
    'vehicle_id', (select v from t.ids where k = 'X1'), 'driver1', (select v from t.ids where k = 'D2'),
    'depart_at', (app.local_today() + 3 + time '07:00')::timestamp at time zone 'Asia/Ho_Chi_Minh',
    'arrive_at', (app.local_today() + 3 + time '10:00')::timestamp at time zone 'Asia/Ho_Chi_Minh')),
  'lịch Vexere'), 'Xếp chuyến nền 07:00 bằng xe X1');
select lives_ok($$ select public.import_schedule_atomic(
  jsonb_build_array(jsonb_build_object(
    'trip_id', (select v from t.ids where k = 'T8'),
    'vehicle_id', (select v from t.ids where k = 'X1'),
    'driver1', (select v from t.ids where k = 'D1'),
    'depart_at', (app.local_today() + 3 + time '08:00')::timestamp at time zone 'Asia/Ho_Chi_Minh',
    'arrive_at', (app.local_today() + 3 + time '11:00')::timestamp at time zone 'Asia/Ho_Chi_Minh'
  )),
  'lịch Vexere',
  array[(select v from t.ids where k = 'R')]::uuid[],
  array[]::uuid[],
  array[]::uuid[],
  null
) $$, 'Vexere ghi chuyến 08:00 dù xe X1 đang có chuyến trùng giờ');
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T8')),
  (select v from t.ids where k = 'X1'), 'Chuyến Vexere nhận đúng xe X1 theo nguồn');
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T7')),
  (select v from t.ids where k = 'X1'), 'Không tự sửa chuyến nền để nhường xe');
select lives_ok(format(
  'select public.import_schedule_atomic(%L::jsonb, %L, %L::uuid[], %L::uuid[], %L::uuid[], %L)',
  '[]'::jsonb, 'Vexere', '{}'::uuid[], '{}'::uuid[],
  array[(select v from t.ids where k = 'T8')]::uuid[], 'Hủy theo Vexere'
), 'Vexere hủy chuyến đã có phân công mà không xóa lịch sử tổ lái');
select lives_ok(format(
  'select public.import_schedule_atomic(%L::jsonb, %L, %L::uuid[], %L::uuid[], %L::uuid[], %L)',
  jsonb_build_array(jsonb_build_object(
    'trip_id', (select v from t.ids where k = 'T8'),
    'vehicle_id', (select v from t.ids where k = 'X1'),
    'driver1', (select v from t.ids where k = 'D1')
  )),
  'Vexere', '{}'::uuid[],
  array[(select v from t.ids where k = 'T8')]::uuid[],
  '{}'::uuid[], null
), 'Vexere mở lại đúng chuyến cũ và phân công lại trong cùng transaction');
select is((select count(*)::int from public.trip_crew
  where trip_id = (select v from t.ids where k = 'T8') and role = 'lai_xe_1'),
  2, 'Mở lại không DELETE dòng tổ lái cũ; lịch sử phân công được giữ');
select is((select count(*)::int from public.trip_crew
  where trip_id = (select v from t.ids where k = 'T8') and role = 'lai_xe_1' and active),
  1, 'Sau mở lại chỉ có một phân công lái xe đang hoạt động');
select ok(
  position('perform public.reopen_trip' in lower(pg_catalog.pg_get_functiondef(
    'public.import_schedule_atomic(jsonb,text,uuid[],uuid[],uuid[],text)'::regprocedure
  ))) = 0,
  'Manual Vexere atomic RPC không gọi hàm mở lại cũ có thao tác DELETE lịch sử tổ lái'
);
select ok(
  position('case' in lower(pg_catalog.pg_get_functiondef(
    'public.import_schedule_atomic(jsonb,text,uuid[],uuid[],uuid[],text)'::regprocedure
  ))) > 0
  and position('then ''{}''::uuid[]' in lower(pg_catalog.pg_get_functiondef(
    'public.import_schedule_atomic(jsonb,text,uuid[],uuid[],uuid[],text)'::regprocedure
  ))) > 0,
  'RPC Vexere không dọn phân công của chuyến ngoài batch khi xe/lái bị trùng giờ'
);


select is(current_setting('app.vexere_auto_apply', true), 'off',
  'Cờ bỏ qua xung đột chỉ tồn tại trong RPC Vexere và được reset sau giao dịch');
select is(coalesce(current_setting('app.vexere_authoritative_sync', true), 'off'), 'off',
  'Context nguồn Vexere được khôi phục sau khi RPC hoàn tất, không rò sang lệnh kế tiếp');
select is(coalesce(current_setting('app.vexere_snapshot_fingerprint', true), ''), '',
  'Fingerprint snapshot được khôi phục sau RPC, không rò sang transaction kế tiếp');
select ok(
  position('v_previous_auto_context' in lower(pg_catalog.pg_get_functiondef(
    'public.import_schedule_atomic_auto(jsonb,text,uuid[],uuid[],uuid[],text,jsonb,jsonb,jsonb,jsonb)'::regprocedure
  ))) > 0
  and position('set_config' in lower(pg_catalog.pg_get_functiondef(
    'public.import_schedule_atomic_auto(jsonb,text,uuid[],uuid[],uuid[],text,jsonb,jsonb,jsonb,jsonb)'::regprocedure
  ))) > 0,
  'Auto-apply khôi phục cờ transaction-local sau khi RPC lồng hoàn tất'
);
select ok(
  position('app.vexere_authoritative_sync' in pg_catalog.pg_get_functiondef(
    'public.import_schedule(jsonb,text,uuid[])'::regprocedure
  )) > 0
  and position('set active = false' in lower(pg_catalog.pg_get_functiondef(
    'public.import_schedule(jsonb,text,uuid[])'::regprocedure
  ))) > 0,
  'Luồng Vexere thay phân công bằng cách lưu lịch sử crew cũ, không xóa rồi tạo lại'
);
select ok(
  position('app.vexere_snapshot_fingerprint' in lower(pg_catalog.pg_get_functiondef(
    'public.sync_vexere_day(date,uuid[],jsonb,jsonb,uuid[])'::regprocedure
  ))) > 0
  and position('snapshot:' in lower(pg_catalog.pg_get_functiondef(
    'public.import_schedule(jsonb,text,uuid[])'::regprocedure
  ))) > 0
  and position('updated_at' in lower(pg_catalog.pg_get_functiondef(
    'public.import_schedule(jsonb,text,uuid[])'::regprocedure
  ))) > 0,
  'Audit chuyến lưu nguồn Vexere, fingerprint snapshot và thời điểm cập nhật'
);
select ok(
  position('perform public.reopen_trip' in lower(pg_catalog.pg_get_functiondef(
    'public.sync_vexere_day(date,uuid[],jsonb,jsonb,uuid[])'::regprocedure
  ))) = 0
  and position('set active = false' in lower(pg_catalog.pg_get_functiondef(
    'public.sync_vexere_day(date,uuid[],jsonb,jsonb,uuid[])'::regprocedure
  ))) > 0,
  'Mở lại chuyến theo Vexere không gọi RPC cũ có thao tác DELETE trip_crew'
);

reset role;

select * from finish();
rollback;
