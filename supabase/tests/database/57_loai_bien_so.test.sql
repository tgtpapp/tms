-- Kiểm thử loại biển số xe (vàng / trắng): mặc định, giá trị hợp lệ, cách ly nhà xe.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'p@test.local'),
  ('00000000-0000-0000-0000-0000000000b1', 'ua@test.local'),
  ('00000000-0000-0000-0000-0000000000c1', 'ub@test.local');

create schema t;
create table t.ids (k text primary key, v uuid not null);
grant usage on schema t to authenticated;
grant select on t.ids to authenticated;

insert into public.platform_bootstrap_allowlist(user_id) values ('00000000-0000-0000-0000-0000000000a1') on conflict do nothing;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select lives_ok($$ select public.bootstrap_platform_admin() $$, 'Khởi tạo');
select lives_ok($$ select public.create_tenant('nha-xe-a', 'Nhà xe A') $$, 'Tạo nhà xe A');
select lives_ok($$ select public.create_tenant('nha-xe-b', 'Nhà xe B') $$, 'Tạo nhà xe B');
reset role;
insert into t.ids select 'A', id from public.tenants where code = 'nha-xe-a';
insert into t.ids select 'B', id from public.tenants where code = 'nha-xe-b';
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b1', (select v from t.ids where k = 'A'), '0900000001', 'Chủ A', 'owner') $$, 'Chủ A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000c1', (select v from t.ids where k = 'B'), '0900000003', 'Chủ B', 'owner') $$, 'Chủ B');

-- Cấu trúc cột
select col_default_is('public', 'vehicles', 'plate_color', 'vang', 'Mặc định biển vàng');
select col_not_null('public', 'vehicles', 'plate_color', 'Loại biển không được trống');

-- Chủ A: thêm xe, mặc định vàng; đổi sang trắng; giá trị lạ bị từ chối
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok($$ insert into public.vehicle_types (code, name, reg_seats) values ('G45', 'Ghế ngồi 45 chỗ', 45) $$, 'Chủ A tạo loại xe');
select lives_ok($$ insert into public.vehicles (id, plate, vehicle_type_id) values ('22222222-2222-2222-2222-222222222222', '51B-222.22', (select id from public.vehicle_types where code = 'G45')) $$, 'Chủ A thêm xe');
select is((select plate_color from public.vehicles where id = '22222222-2222-2222-2222-222222222222'), 'vang', 'Xe mới mặc định biển vàng');
select throws_ok($$ update public.vehicles set plate_color = 'xanh' where id = '22222222-2222-2222-2222-222222222222' $$, '23514', 'new row for relation "vehicles" violates check constraint "vehicles_plate_color_check"', 'Từ chối loại biển lạ');
select lives_ok($$ update public.vehicles set plate_color = 'trang' where id = '22222222-2222-2222-2222-222222222222' $$, 'Chủ A đổi sang biển trắng');
select is((select plate_color from public.vehicles where id = '22222222-2222-2222-2222-222222222222'), 'trang', 'Đã lưu biển trắng');
reset role;

-- Cách ly nhà xe: chủ B không thấy và không sửa được xe của nhà xe A
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}';
select is((select count(*)::int from public.vehicles where id = '22222222-2222-2222-2222-222222222222'), 0, 'Nhà xe B không thấy xe nhà xe A');
update public.vehicles set plate_color = 'vang' where id = '22222222-2222-2222-2222-222222222222';   -- nhà xe B: không khớp dòng nào (RLS)
reset role;
select is((select plate_color from public.vehicles where id = '22222222-2222-2222-2222-222222222222'), 'trang', 'Biển xe nhà xe A không bị đổi bởi nhà xe B');

select * from finish();
rollback;
