-- Kiểm thử lưu trữ hồ sơ theo quyền cả nhà xe: người được gán vai trò theo chi nhánh có Xem/Thêm/Sửa lưu trữ
-- thì thấy và ghi được; người không có quyền lưu trữ thì không thấy, không ghi được; nhà xe khác không thấy gì.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'p@test.local'),
  ('00000000-0000-0000-0000-0000000000b1', 'ua@test.local'),
  ('00000000-0000-0000-0000-0000000000b2', 'ua2@test.local'),
  ('00000000-0000-0000-0000-0000000000c1', 'ub@test.local');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select lives_ok($$ select public.bootstrap_platform_admin() $$, 'Khởi tạo');
select lives_ok($$ select public.create_tenant('nha-xe-luu-a', 'Nhà xe A') $$, 'Tạo nhà xe A');
select lives_ok($$ select public.create_tenant('nha-xe-luu-b', 'Nhà xe B') $$, 'Tạo nhà xe B');
reset role;

select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b1', (select id from public.tenants where code = 'nha-xe-luu-a'), '0900000021', 'Chủ A', 'owner') $$, 'Chủ A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b2', (select id from public.tenants where code = 'nha-xe-luu-a'), '0900000022', 'Nhân viên A', 'driver') $$, 'Nhân viên A (vai trò thử)');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000c1', (select id from public.tenants where code = 'nha-xe-luu-b'), '0900000023', 'Chủ B', 'owner') $$, 'Chủ B');

-- Vai trò thử: có Xem / Thêm / Sửa lưu trữ, gán theo CHI NHÁNH
insert into public.branches (id, tenant_id, code, name) values
  ('00000000-0000-0000-0000-00000000cb21', (select id from public.tenants where code = 'nha-xe-luu-a'), 'CN-LT', 'Chi nhánh lưu trữ');
insert into public.role_permissions (tenant_id, role_id, permission_code)
select r.tenant_id, r.id, p.code from public.roles r
cross join (values ('archive.view'), ('archive.add'), ('archive.edit')) as p(code)
where r.code = 'driver' and r.tenant_id = (select id from public.tenants where code = 'nha-xe-luu-a')
on conflict do nothing;
update public.user_roles set scope_type = 'branch', scope_id = '00000000-0000-0000-0000-00000000cb21'
where user_id = '00000000-0000-0000-0000-0000000000b2';

-- Dữ liệu có sẵn do chủ nhà xe A tạo (ghi bằng quyền quản trị)
insert into public.archive_folders (tenant_id, parent_id, name)
  values ((select id from public.tenants where code = 'nha-xe-luu-a'), null, 'Thư mục thử');
insert into public.archive_items (tenant_id, folder_id, kind, name, drive_id)
  select (select id from public.tenants where code = 'nha-xe-luu-a'), f.id, 'file', 'Hồ sơ có sẵn', 'drive-thu-1'
  from public.archive_folders f where f.name = 'Thư mục thử';

set local role authenticated;

-- Nhân viên theo chi nhánh có quyền lưu trữ: thấy hồ sơ của nhà xe và ghi được
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}';
select ok((select count(*) from public.archive_folders) >= 1, 'Nhân viên theo chi nhánh thấy thư mục của nhà xe');
select ok((select count(*) from public.archive_items where name = 'Hồ sơ có sẵn') = 1, 'Nhân viên theo chi nhánh thấy hồ sơ của nhà xe');
select lives_ok($$ insert into public.archive_items (tenant_id, folder_id, kind, name, drive_id)
  select app.current_tenant_id(), f.id, 'file', 'Hồ sơ mới', 'drive-thu-2' from public.archive_folders f where f.name = 'Thư mục thử' $$,
  'Nhân viên theo chi nhánh lưu được hồ sơ mới');
select lives_ok($$ insert into public.archive_folders (tenant_id, parent_id, name) values (app.current_tenant_id(), null, 'Thư mục mới') $$,
  'Nhân viên theo chi nhánh tạo được thư mục');
select lives_ok($$ update public.archive_items set is_old = true where name = 'Hồ sơ có sẵn' $$, 'Nhân viên có Sửa lưu trữ ẩn được bản cũ');
reset role;

-- Người ở nhà xe khác (không có quyền ở nhà xe A): không thấy, không ghi được
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}';
select is((select count(*) from public.archive_items where name = 'Hồ sơ có sẵn'), 0::bigint, 'Nhà xe B không thấy hồ sơ của nhà xe A');
select throws_ok($$ insert into public.archive_items (tenant_id, folder_id, kind, name, drive_id)
  values ('00000000-0000-0000-0000-0000000000cc', null, 'file', 'Lạ', 'drive-x') $$, '42501', null, 'Nhà xe B không ghi được vào nhà xe A');
reset role;

select * from finish();
rollback;
