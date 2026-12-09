-- Kiểm thử số liệu màn "Giới thiệu nhà xe" (hàm company_overview):
-- - đúng số liệu của nhà xe, chỉ tính mục đang dùng
-- - vai trò bị giới hạn "chỉ xe của mình" (lái xe / phụ xe) vẫn thấy đủ số liệu giới thiệu của cả nhà xe
-- - chỉ đọc dữ liệu nhà xe mình: nhà xe khác không lẫn sang
-- - "Giới thiệu thêm" đọc từ cấu hình gioi_thieu.them.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000f1', 'sa@test.local'),
  ('00000000-0000-0000-0000-0000000000f2', 'chua@test.local'),
  ('00000000-0000-0000-0000-0000000000f4', 'lxa@test.local');

create schema t;
create table t.ids (k text primary key, v uuid not null);
grant usage on schema t to authenticated;
grant select on t.ids to authenticated;

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000f1","role":"authenticated"}';
select lives_ok($$ select public.bootstrap_platform_admin() $$, 'Khởi tạo nền tảng');
select lives_ok($$ select public.create_tenant('nha-xe-gt', 'Nhà xe Giới thiệu') $$, 'Tạo nhà xe');
select lives_ok($$ select public.create_tenant('nha-xe-trong', 'Nhà xe mới') $$, 'Tạo nhà xe thứ hai (chưa có dữ liệu)');
reset role;
insert into t.ids select 'A', id from public.tenants where code = 'nha-xe-gt';
insert into t.ids select 'B', id from public.tenants where code = 'nha-xe-trong';

select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000f2', (select v from t.ids where k = 'A'), '0900000011', 'Chủ nhà xe', 'owner') $$, 'Tài khoản chủ nhà xe');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000f4', (select v from t.ids where k = 'A'), '0900000012', 'Lái xe', 'staff') $$, 'Tài khoản nhân viên (chỉ xe của mình)');

-- Chủ nhà xe khai dữ liệu nền
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000f2","role":"authenticated"}';
select lives_ok($$ insert into public.stops (code, name, kind) values ('HN', 'BX Hố Nai', 'ben_xe'), ('VT', 'BX Vũng Tàu', 'ben_xe') $$, 'Điểm dừng');
select lives_ok($$ insert into public.routes (code, name, distance_km) values ('HN-VT', 'Hố Nai – Vũng Tàu', 110) $$, 'Tuyến');
select lives_ok($$ insert into public.vehicle_types (code, name, reg_seats, reg_berths) values ('G16', 'Xe 16 chỗ', 16, 0), ('G29', 'Xe 29 chỗ', 29, 0) $$, 'Loại xe');
select lives_ok($$ insert into public.vehicles (plate, vehicle_type_id) values
  ('51B-111.11', (select id from public.vehicle_types where code = 'G16')),
  ('51B-222.22', (select id from public.vehicle_types where code = 'G16')),
  ('51B-333.33', (select id from public.vehicle_types where code = 'G29')) $$, 'Ba xe đang dùng');
select lives_ok($$ insert into public.vehicles (plate, vehicle_type_id, is_active) values
  ('51B-444.44', (select id from public.vehicle_types where code = 'G29'), false) $$, 'Một xe đã nghỉ: không tính');
select lives_ok($$ select public.save_staff(gen_random_uuid(), '{"full_name": "Lái Một", "position": "lai_xe", "joined_on": "2024-01-01"}') $$, 'Lái xe 1');
select lives_ok($$ select public.save_staff(gen_random_uuid(), '{"full_name": "Lái Hai", "position": "lai_xe", "joined_on": "2024-01-01"}') $$, 'Lái xe 2');
select lives_ok($$ select public.save_staff(gen_random_uuid(), '{"full_name": "Phụ Ba", "position": "phu_xe", "joined_on": "2024-01-01"}') $$, 'Phụ xe');
select lives_ok($$ insert into public.branches (code, name) values ('PV-HN', 'Phòng vé Hố Nai'), ('LX', 'Phòng Lái Xe') $$, 'Chi nhánh (1 phòng vé)');
-- Lịch chạy và cấu hình: bảng chỉ cho đọc từ trình duyệt (ghi qua hàm), nên dựng dữ liệu bằng quyền chủ
reset role;
select lives_ok($$ insert into public.schedules (tenant_id, route_id, direction, depart_time, valid_from) values
  ((select v from t.ids where k = 'A'), (select id from public.routes where code = 'HN-VT'), 'di', '05:30', current_date - 1),
  ((select v from t.ids where k = 'A'), (select id from public.routes where code = 'HN-VT'), 'di', '13:00', current_date - 1),
  ((select v from t.ids where k = 'A'), (select id from public.routes where code = 'HN-VT'), 've', '17:45', current_date - 1) $$, 'Lịch chạy 3 nốt');
insert into public.tenant_settings (tenant_id, key, value) values ((select v from t.ids where k = 'A'), 'gioi_thieu.them', '"Có phòng chờ máy lạnh tại bến."'::jsonb);
select is((select count(*)::int from public.tenant_settings where key = 'gioi_thieu.them'), 1, 'Nhà xe tự viết giới thiệu thêm');

-- Trở lại quyền chủ nhà xe để kiểm số liệu
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000f2","role":"authenticated"}';

-- Chủ nhà xe: số liệu đúng, chỉ tính mục đang dùng
select is((select (public.company_overview() #>> '{vehicles,total}')::int), 3, 'Tổng xe: chỉ xe đang hoạt động');
select is((select public.company_overview() #> '{vehicles,types}' -> 0 ->> 'name'), 'Xe 16 chỗ', 'Loại xe nhiều nhất đứng đầu');
select is((select (public.company_overview() #> '{vehicles,types}' -> 0 ->> 'count')::int), 2, 'Xe 16 chỗ: 2 xe');
select is((select jsonb_array_length(public.company_overview() -> 'routes')), 1, 'Một tuyến đang chạy');
select is((select (public.company_overview() #> '{routes,0}' ->> 'di')::int), 2, 'Tuyến có 2 chuyến chiều đi');
select is((select (public.company_overview() #> '{routes,0}' ->> 've')::int), 1, 'Tuyến có 1 chuyến chiều về');
select is((select public.company_overview() #> '{routes,0}' ->> 'first'), '05:30', 'Giờ xuất bến sớm nhất');
select is((select public.company_overview() #> '{routes,0}' ->> 'last'), '17:45', 'Giờ xuất bến muộn nhất');
select is((select (public.company_overview() #>> '{staff,lanes}')::int), 2, 'Hai lái xe');
select is((select (public.company_overview() #>> '{staff,crew}')::int), 1, 'Một phụ xe');
select is((select (public.company_overview() #>> '{stops}')::int), 2, 'Hai điểm đón trả');
select is((select public.company_overview() -> 'offices'), '["Phòng vé Hố Nai"]'::jsonb, 'Phòng vé: bỏ "Phòng Lái Xe"');
select is((select public.company_overview() #>> '{extra}'), 'Có phòng chờ máy lạnh tại bến.', 'Đọc phần nhà xe tự viết');
select is((select (public.company_overview() #>> '{can_edit}')::boolean), true, 'Chủ nhà xe sửa được phần tự viết');

-- Lái xe (gắn hồ sơ nhân sự, chỉ thấy xe mình từng chạy) vẫn đọc đủ số liệu giới thiệu
select lives_ok($$ select public.save_staff(gen_random_uuid(), jsonb_build_object(
  'full_name', 'Lái Bốn', 'position', 'lai_xe', 'joined_on', '2024-01-01',
  'user_id', '00000000-0000-0000-0000-0000000000f4')) $$, 'Gắn tài khoản nhân viên với hồ sơ lái xe');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000f4","role":"authenticated"}';
select is((select (public.company_overview() #>> '{vehicles,total}')::int), 3, 'Lái xe vẫn đọc đúng tổng số xe giới thiệu');
select is((select (public.company_overview() #>> '{staff,lanes}')::int), 3, 'Lái xe đọc đúng số lái xe');
select is((select (public.company_overview() #>> '{can_edit}')::boolean), false, 'Lái xe không sửa được phần tự viết');
select is((select count(*)::int from public.vehicles), 0, 'Nhưng danh sách xe (màn Xe) vẫn chỉ có xe của mình: RLS giữ nguyên');

-- Nhà xe khác không lẫn số liệu sang
reset role;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000f5', 'chusb@test.local');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000f5', (select v from t.ids where k = 'B'), '0900000013', 'Chủ nhà xe mới', 'owner') $$, 'Chủ nhà xe thứ hai');
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000f5","role":"authenticated"}';
select is((select (public.company_overview() #>> '{vehicles,total}')::int), 0, 'Nhà xe chưa có xe: 0 xe (không lấy của nhà xe khác)');
select is((select public.company_overview() -> 'routes'), '[]'::jsonb, 'Nhà xe chưa có tuyến: danh sách rỗng');
select is((select public.company_overview() #>> '{extra}'), '', 'Nhà xe chưa viết: phần tự viết rỗng');

select * from finish();
rollback;
