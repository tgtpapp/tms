-- Super Admin chỉ thấy danh sách nhà xe + đã có Chủ hay chưa; nhân viên nhà xe không gọi được.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();
create temporary table test_platform_migration_job (id uuid);
grant insert, select on test_platform_migration_job to authenticated;
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'p@test.local'), ('00000000-0000-0000-0000-0000000000b1', 'ua@test.local');
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select lives_ok($$ select public.bootstrap_platform_admin() $$, 'Khởi tạo');
select lives_ok($$ select public.create_tenant('nha-xe-a', 'Nhà xe A') $$, 'Tạo nhà xe A');
select lives_ok($$ select public.create_tenant('nha-xe-b', 'Nhà xe B') $$, 'Tạo nhà xe B');
reset role;
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b1', (select id from public.tenants where code = 'nha-xe-a'), '0900000001', 'Chủ A', 'owner') $$, 'Chủ A');
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select is((select has_owner from public.platform_tenants() where code = 'nha-xe-a'), true, 'Nhà xe A đã có Chủ');
select is((select has_owner from public.platform_tenants() where code = 'nha-xe-b'), false, 'Nhà xe B chưa có Chủ');
select is((select count(*)::int from public.app_users), 0, 'Super Admin không đọc tài khoản nhà xe');
select lives_ok(
  $$ insert into test_platform_migration_job select public.platform_migration_create_job('tenants', null, null, '{}'::jsonb) $$,
  'Super Admin tạo được kế hoạch chuyển đổi'
);
select lives_ok(
  $$ select public.platform_migration_add_tenant(
    (select id from test_platform_migration_job), 'nha-xe-a'
  ) $$,
  'Super Admin thêm nhà xe theo mã vào phạm vi kế hoạch'
);
select is(
  (select count(*)::int from public.platform_migration_get_tenants(
    (select id from test_platform_migration_job)
  )),
  1,
  'Kế hoạch ghi nhận đúng một nhà xe được chọn'
);
select throws_ok(
  $$ select public.platform_infrastructure_create_provider(
    null, 'test-provider', 'Test provider', 'test', null, '{"api_key":"must-not-persist"}'::jsonb
  ) $$,
  '22023', null, 'Không cho lưu API key trong cấu hình nhà cung cấp'
);
select throws_ok(
  $$ select public.platform_infrastructure_update_provider(
    null, null, null, '{"nested":{"password":"must-not-persist"}}'::jsonb, null
  ) $$,
  '22023', null, 'Không cho lưu mật khẩu lồng trong cấu hình nhà cung cấp'
);
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select throws_ok($$ select * from public.platform_tenants() $$, '42501', null, 'Chủ nhà xe không gọi được');
select throws_ok($$ select * from public.platform_infrastructure_list() $$, '42501', null, 'Tài khoản nhà xe không xem được hạ tầng nền tảng');
select throws_ok(
  $$ select public.platform_migration_add_tenant(null, 'nha-xe-a') $$,
  '42501', null, 'Tài khoản nhà xe không sửa được phạm vi chuyển đổi'
);
reset role;
select * from finish();
rollback;
