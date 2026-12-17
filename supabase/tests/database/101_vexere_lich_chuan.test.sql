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

-- ---------------------------------------------------------------- 11) Ngày 19/12/2026: chuyến thực sự chưa xếp xe ở giờ mới được tạo rồi hủy mềm;
-- hủy mềm không xóa vé, ghế, thanh toán hay lịch sử.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok(format(
  'select public.sync_vexere_day(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[])',
  app.local_today() + 3, '{}'::uuid[],
  jsonb_build_array(jsonb_build_object(
    'route_id', (select v from t.ids where k = 'R'),
    'direction', 've', 'depart_time', '19:30',
    'vehicle_id', null, 'driver1', null
  )),
  '[]'::jsonb, '{}'::uuid[]
), 'Chuyến mới chưa có xe lẫn lái được tạo rồi hủy mềm nguyên tử');
reset role;
insert into t.ids select 'T_CHUA_XEP_XE', id from public.trips
 where tenant_id = (select v from t.ids where k = 'A')
   and route_id = (select v from t.ids where k = 'R')
   and direction = 've'
   and service_date = app.local_today() + 3
   and to_char(depart_at at time zone 'Asia/Ho_Chi_Minh', 'HH24:MI') = '19:30';
select is((select status from public.trips where id = (select v from t.ids where k = 'T_CHUA_XEP_XE')),
  'huy', 'Chuyến mới chưa xếp xe bị ẩn ngay, không để ở lịch hoạt động');
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T_CHUA_XEP_XE')),
  null, 'Chuyến mới chưa xếp xe không giữ xe');
select is((select count(*)::int from public.trip_crew where trip_id = (select v from t.ids where k = 'T_CHUA_XEP_XE') and active),
  0, 'Chuyến mới chưa xếp xe không có tổ lái hoạt động');
select is((select cancel_reason from public.trips where id = (select v from t.ids where k = 'T_CHUA_XEP_XE')),
  'Không có trong lịch Vexere (thiếu xe hoặc lái; đồng bộ nguồn chuẩn)',
  'Lý do hủy mềm ghi đúng để điều hành ẩn chuyến');
select is((select count(*)::int from public.trips where id = (select v from t.ids where k = 'T_CHUA_XEP_XE')),
  1, 'Chuyến chưa xếp xe chỉ tạo đúng một bản ghi, không nhân bản');

-- Hủy mềm chuyến đang có vé: vé vẫn giữ nguyên, chỉ đổi trạng thái chuyến.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok($$ select public.add_extra_trip((select v from t.ids where k = 'R'), 'di', app.local_today() + 3, '23:00', null) $$,
  'Tạo chuyến có vé để kiểm thử hủy mềm giữ vé');
reset role;
insert into t.ids select 'T_CO_VE', id from public.trips
 where tenant_id = (select v from t.ids where k = 'A')
   and route_id = (select v from t.ids where k = 'R')
   and direction = 'di'
   and service_date = app.local_today() + 3
   and to_char(depart_at at time zone 'Asia/Ho_Chi_Minh', 'HH24:MI') = '23:00';
with b2 as (
  insert into public.bookings (tenant_id, code, created_by)
  values ((select v from t.ids where k = 'A'), 'VEXERE-UNASSIGNED-BOOKING', '00000000-0000-0000-0000-0000000000b1')
  returning id
)
insert into t.ids (k, v) select 'BOOK2', id from b2;
insert into public.seat_inventory (
  tenant_id, booking_id, trip_id, seat_label, from_stop_id, to_stop_id,
  from_idx, to_idx, price, status, hold_until, created_by
)
values (
  (select v from t.ids where k = 'A'), (select v from t.ids where k = 'BOOK2'),
  (select v from t.ids where k = 'T_CO_VE'), 'A1',
  (select id from public.stops where code = 'HN'),
  (select id from public.stops where code = 'VT'),
  0, 1, 100000, 'giu', now() + interval '5 minutes',
  '00000000-0000-0000-0000-0000000000b1'
);
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok(format(
  'select public.sync_vexere_day(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[])',
  app.local_today() + 3, '{}'::uuid[], '[]'::jsonb, '[]'::jsonb,
  array[(select v from t.ids where k = 'T_CO_VE')]
), 'Hủy mềm chuyến đang có vé vẫn ghi được trong một transaction');
reset role;
select is((select status from public.trips where id = (select v from t.ids where k = 'T_CO_VE')),
  'huy', 'Chuyến có vé bị ẩn sau khi hủy mềm');
select is((select count(*)::int from public.seat_inventory where trip_id = (select v from t.ids where k = 'T_CO_VE')),
  1, 'Vé của chuyến bị hủy mềm vẫn được giữ, không bị xóa');
select is((select status from public.seat_inventory where trip_id = (select v from t.ids where k = 'T_CO_VE')),
  'giu', 'Trạng thái vé của chuyến bị hủy mềm không bị sửa');
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T_CO_VE')),
  null, 'Chuyến bị hủy mềm không còn giữ xe');

-- Nhà xe B không hủy được chuyến của nhà xe A.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok($$ select public.add_extra_trip((select v from t.ids where k = 'R'), 'di', app.local_today() + 3, '23:30', null) $$,
  'Tạo chuyến của nhà xe A để kiểm thử cách ly nhà xe');
reset role;
insert into t.ids select 'T_NHA_A', id from public.trips
 where tenant_id = (select v from t.ids where k = 'A')
   and route_id = (select v from t.ids where k = 'R')
   and direction = 'di'
   and service_date = app.local_today() + 3
   and to_char(depart_at at time zone 'Asia/Ho_Chi_Minh', 'HH24:MI') = '23:30';
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}';
select throws_ok(format(
  'select public.sync_vexere_day(%L::date, %L::uuid[], %L::jsonb, %L::jsonb, %L::uuid[])',
  app.local_today() + 3, '{}'::uuid[], '[]'::jsonb, '[]'::jsonb,
  array[(select v from t.ids where k = 'T_NHA_A')]
), '22023', null, 'Nhà xe khác không hủy được chuyến của nhà xe này');
reset role;
select is((select status from public.trips where id = (select v from t.ids where k = 'T_NHA_A')),
  'mo', 'Chuyến của nhà xe A vẫn mở sau khi nhà xe khác thử hủy');

select * from finish();
rollback;
