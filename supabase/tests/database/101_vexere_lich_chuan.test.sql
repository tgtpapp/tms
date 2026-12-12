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
select lives_ok($$ insert into public.vehicle_types (code, name, reg_seats, reg_berths) values ('G29', 'Ghế 29', 29, 0) $$, 'Loại xe');
select lives_ok($$ insert into public.vehicles (id, plate, vehicle_type_id, manufacture_year) values
  ('66666666-6666-6666-6666-666666666661', '51B-111.11', (select id from public.vehicle_types where code = 'G29'), 2020),
  ('66666666-6666-6666-6666-666666666662', '51B-222.22', (select id from public.vehicle_types where code = 'G29'), 2020) $$, 'Hai xe');
select lives_ok($$ select public.save_staff('33333333-3333-3333-3333-333333333331', '{"full_name": "Lái Một", "position": "lai_xe", "joined_on": "2020-01-01"}') $$, 'Lái xe 1');
select lives_ok($$ select public.save_staff('33333333-3333-3333-3333-333333333332', '{"full_name": "Lái Hai", "position": "lai_xe", "joined_on": "2020-01-01"}') $$, 'Lái xe 2');
insert into t.ids values ('D1', '33333333-3333-3333-3333-333333333331'), ('D2', '33333333-3333-3333-3333-333333333332'),
                         ('X1', '66666666-6666-6666-6666-666666666661'), ('X2', '66666666-6666-6666-6666-666666666662');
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
select throws_ok(format('select public.assign_trip(%L, %L, %L, null, null, null)',
    (select v from t.ids where k = 'T6'), (select v from t.ids where k = 'X2'), (select v from t.ids where k = 'D2')),
  '42501', null, 'Ngoài nhập lịch: chuyến đã xuất bến vẫn khóa sửa');

-- ---------------------------------------------------------------- 3) Gỡ xe / lái chồng giờ: chỉ chuyến CHƯA xuất bến, chỉ trong p_scope
-- Chuyến 06:30 (đã xuất bến) đang giữ X1; thêm chuyến 07:00 chưa xuất bến cũng giữ X1 (dữ liệu cũ chồng giờ).
reset role;
insert into public.trips (tenant_id, route_id, direction, service_date, depart_at, arrive_at, vehicle_id, status)
values ((select v from t.ids where k = 'A'), (select v from t.ids where k = 'R'), 'di', app.local_today() + 3,
        (app.local_today() + 3 + time '07:00') at time zone 'Asia/Ho_Chi_Minh',
        (app.local_today() + 3 + time '10:00') at time zone 'Asia/Ho_Chi_Minh',
        (select v from t.ids where k = 'X1'), 'mo');
insert into t.ids select 'T7', id from public.trips where service_date = app.local_today() + 3
  and to_char(depart_at at time zone 'Asia/Ho_Chi_Minh', 'HH24:MI') = '07:00';

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
-- Nhập lịch cho chuyến 16:00 dùng X1; p_scope có tuyến HN-VT
select is((select bool_and((e ->> 'ok')::boolean) from jsonb_array_elements(
    public.import_schedule(jsonb_build_array(jsonb_build_object('trip_id', (select v from t.ids where k = 'T16'),
      'vehicle_id', (select v from t.ids where k = 'X1'), 'driver1', (select v from t.ids where k = 'D1'))),
      'lịch Vexere', array[(select v from t.ids where k = 'R')]::uuid[])) e),
  true, 'Nhập lịch có p_scope: xếp được chuyến trong lô');
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T7')), null,
  'Gỡ xe chồng giờ ở chuyến CHƯA xuất bến (đúng Vexere là chuẩn)');
select is((select vehicle_id from public.trips where id = (select v from t.ids where k = 'T6')), (select v from t.ids where k = 'X1'),
  'KHÔNG gỡ xe của chuyến ĐÃ xuất bến (giữ lịch sử)');

-- ---------------------------------------------------------------- 4) Cách ly nhà xe
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}';
select throws_ok(format('select public.import_schedule(%L, %L, %L)',
    jsonb_build_array(jsonb_build_object('trip_id', (select v from t.ids where k = 'T16'), 'vehicle_id', null, 'driver1', null)),
    'lịch Vexere', array[(select v from t.ids where k = 'R')]::uuid[]),
  'P0002', null, 'Nhà xe B không nhập lịch vào chuyến của nhà xe A');
select is((select vehicle_id from public.trips where tenant_id = (select v from t.ids where k = 'A') and id = (select v from t.ids where k = 'T16')),
  (select v from t.ids where k = 'X1'), 'Chuyến của nhà xe A không bị nhà xe B sửa');

select * from finish();
rollback;
