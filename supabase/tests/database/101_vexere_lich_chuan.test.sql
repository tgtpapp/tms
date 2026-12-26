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
  'RPC atomic dùng scope rỗng để không gỡ phân công chuyến ngoài batch');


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
), 'Đồng bộ thiếu xe/lái hủy mềm chuyến có vé trong transaction');
reset role;
select is((select status from public.trips where id = (select v from t.ids where k = 'T16')),
  'huy', 'Chuyến thiếu phân công được ẩn bằng trạng thái hủy mềm');
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T16')),
  null, 'Hủy mềm gỡ xe khỏi chuyến');
select is((select count(*)::int from public.trip_crew where trip_id = (select v from t.ids where k = 'T16') and active),
  0, 'Hủy mềm gỡ tài xế đang hoạt động');
select is((select count(*)::int from public.seat_inventory where trip_id = (select v from t.ids where k = 'T16') and status = 'giu'),
  1, 'Hủy mềm giữ nguyên vé/ghế hiện hữu');
select ok((select cancel_reason from public.trips where id = (select v from t.ids where k = 'T16')) like 'Không có trong lịch Vexere%',
  'Lý do hủy mềm giúp giao diện nhận diện và ẩn chuyến nguồn Vexere');

-- Chuyến mới có giờ nhưng thiếu tài xế: tạo và ẩn trong cùng RPC, không để chuyến mở thiếu phân công.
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
), 'Chuyến mới thiếu tài xế được tạo rồi hủy mềm nguyên tử');
insert into t.ids select 'T_UNASSIGNED', id from public.trips
 where tenant_id = (select v from t.ids where k = 'A')
   and route_id = (select v from t.ids where k = 'R')
   and service_date = app.local_today() + 3
   and to_char(depart_at at time zone 'Asia/Ho_Chi_Minh', 'HH24:MI') = '20:30';
select is((select status from public.trips where id = (select v from t.ids where k = 'T_UNASSIGNED')),
  'huy', 'Chuyến mới thiếu tài xế không được để ở lịch hoạt động');
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T_UNASSIGNED')),
  null, 'Chuyến mới thiếu tài xế không giữ lại xe đã đọc một phần');
select is((select count(*)::int from public.trip_crew where trip_id = (select v from t.ids where k = 'T_UNASSIGNED') and active),
  0, 'Chuyến mới thiếu tài xế không có tổ lái hoạt động');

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

-- T21 ở ngoài batch. Không được gỡ xe hoặc lái của T21 để xếp T20.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select throws_ok(format(
  'select public.sync_vexere_day(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[])',
  app.local_today() + 3, '{}'::uuid[], '[]'::jsonb,
  jsonb_build_array(jsonb_build_object('trip_id', (select v from t.ids where k = 'T20'),
    'vehicle_id', (select v from t.ids where k = 'X1'), 'driver1', (select v from t.ids where k = 'D2'))), '{}'::uuid[]
), '23514', null, 'Không dùng xe đang được phân công ngoài batch');
select throws_ok(format(
  'select public.sync_vexere_day(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[])',
  app.local_today() + 3, '{}'::uuid[], '[]'::jsonb,
  jsonb_build_array(jsonb_build_object('trip_id', (select v from t.ids where k = 'T20'),
    'vehicle_id', (select v from t.ids where k = 'X2'), 'driver1', (select v from t.ids where k = 'D1'))), '{}'::uuid[]
), '23514', null, 'Không dùng tài xế đang được phân công ngoài batch');
reset role;
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T21')),
  (select v from t.ids where k = 'X1'), 'Chuyến ngoài batch vẫn giữ xe sau hai xung đột');
select is((select staff_id from public.trip_crew where trip_id = (select v from t.ids where k = 'T21') and role = 'lai_xe_1' and active),
  (select v from t.ids where k = 'D1'), 'Chuyến ngoài batch vẫn giữ lái sau hai xung đột');
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T20')),
  (select v from t.ids where k = 'X2'), 'Chuyến trong batch giữ xe sau hai xung đột');
select is((select staff_id from public.trip_crew where trip_id = (select v from t.ids where k = 'T20') and role = 'lai_xe_1' and active),
  (select v from t.ids where k = 'D2'), 'Chuyến trong batch giữ lái sau hai xung đột');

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

select * from finish();
rollback;
