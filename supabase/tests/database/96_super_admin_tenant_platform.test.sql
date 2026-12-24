-- Super Admin: kiểm thử quản lý gói thuê bao, Gemini Vault, migration và hạ tầng.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

insert into auth.users(id,email) values
 ('00000000-0000-0000-0000-0000000000d1','platform-subscription@test.local'),
 ('00000000-0000-0000-0000-0000000000d2','not-platform-admin@test.local');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated"}';
select lives_ok($$ select public.bootstrap_platform_admin() $$,'Bootstrap Super Admin');
select lives_ok($$ select public.platform_create_tenant('tenant-trial-test','Tenant Trial Test',null,null,'trial',10) $$,
  'Super Admin tạo nhà xe gói Trial');
select is((select subscription_plan from public.tenants where code='tenant-trial-test'),'trial',
  'Nhà xe mới nhận đúng gói Trial');
select is((select allowed_models[1] from public.platform_tenant_gemini_models() where tenant_id=(select id from public.tenants where code='tenant-trial-test')),
  'gemini-3.5-flash-lite','Nhà xe mới tự nhận model Gemini miễn phí được duyệt mặc định');
select ok((select trial_ends_at > trial_started_at + interval '9 days' and trial_ends_at <= trial_started_at + interval '11 days'
  from public.tenants where code='tenant-trial-test'),'Trial có thời hạn đúng xấp xỉ 10 ngày');
select is((select count(*)::int from public.platform_tenants_admin_list() where code='tenant-trial-test'),1,
  'Danh sách Super Admin đọc được gói nhà xe');

select lives_ok($$ select public.platform_tenant_gemini_configure(
  (select id from public.tenants where code='tenant-trial-test'),
  'AIzaFakeKeyForTenantAdminTest000000','gemini-3.5-flash-lite') $$,
  'Super Admin cấu hình Gemini cho tenant qua Vault');
select is((select gemini_model from public.platform_tenants_admin_list() where code='tenant-trial-test'),
  'gemini-3.5-flash-lite','Model Gemini được hiển thị nhưng API key không được trả về');
select ok((select gemini_connected from public.platform_tenants_admin_list() where code='tenant-trial-test'),
  'Trạng thái Gemini được xác nhận từ secret Vault còn tồn tại');

select lives_ok($$ select public.platform_migration_create_job('tenants','server-cu','server-moi') $$,
  'Tạo job migration bằng RPC có kiểm tra quyền');
select is((select count(*)::int from public.platform_migration_get_steps(
  (select id from public.platform_migration_list_jobs() order by created_at desc limit 1))),8,'Job migration có đủ 8 bước');
select lives_ok($$ select public.platform_migration_add_tenant(
  (select id from public.platform_migration_list_jobs() order by created_at desc limit 1),'tenant-trial-test') $$,
  'Thêm tenant theo mã nhà xe vào phạm vi migration');
select lives_ok($$ select public.platform_migration_add_asset(
  (select id from public.platform_migration_list_jobs() order by created_at desc limit 1),'domain','tmsadmin.pages.dev') $$,
  'Thêm tài sản domain vào phạm vi migration');
select is((select count(*)::int from public.platform_migration_get_assets(
  (select id from public.platform_migration_list_jobs() order by created_at desc limit 1))),1,'Đọc danh sách tài sản migration không lỗi');
select is((select count(*)::int from public.platform_migration_get_tenants(
  (select id from public.platform_migration_list_jobs() order by created_at desc limit 1))),1,'Phạm vi migration có đúng tenant được chọn');
select lives_ok($$ select public.platform_migration_update_step(
  (select id from public.platform_migration_list_jobs() order by created_at desc limit 1),2,'ok','{"verified":true}'::jsonb,null) $$,
  'Cập nhật trạng thái bước migration');
select is((select status from public.platform_migration_get_steps(
  (select id from public.platform_migration_list_jobs() order by created_at desc limit 1)) where step_number=2),'ok',
  'Trạng thái bước được lưu đúng');

select lives_ok($$ select public.platform_tenant_subscription_set(
  (select id from public.tenants where code='tenant-trial-test'),'premium',14,null,'Nghiệm thu chuyển gói') $$,
  'Chuyển gói Trial sang Premium');
select is((select subscription_plan from public.tenants where code='tenant-trial-test'),'premium',
  'Gói Premium được lưu');
select is((select trial_ends_at from public.tenants where code='tenant-trial-test'),null::timestamptz,
  'Chuyển khỏi Trial thì xóa mốc Trial');

select lives_ok($$ select public.platform_infrastructure_provider_create(
  (select id from public.platform_infrastructure_list() where category_code='backend' limit 1),
  'test-provider','Test Provider','supabase','https://example.com','{"region":"ap-southeast-1"}'::jsonb,
  'Test API','api') $$,'Tạo provider đồng thời tạo component giám sát');
select is((select count(*)::int from public.platform_infrastructure_list() where provider_display_name='Test Provider'),1,
  'Danh sách hạ tầng đọc qua RPC public');
select is((select count(*)::int from public.platform_infrastructure_list() where component_name='Test API'),1,
  'Provider mới có component để kiểm tra health');
select lives_ok($$ select public.platform_infrastructure_health_record(
  (select component_id from public.platform_infrastructure_list() where provider_display_name='Test Provider' limit 1),
  'ok',7,'HTTP 200') $$,'Ghi kết quả health check');
select is((select status from public.platform_infrastructure_list() where provider_display_name='Test Provider' limit 1),
  'ok','Trạng thái health được cập nhật vào component');
select lives_ok($cmd$ select * from public.platform_health_stats() $cmd$,'Đọc telemetry nền tảng qua RPC có kiểm tra quyền');

select lives_ok($cmd$ select public.platform_infrastructure_provider_update(
  (select provider_id from public.platform_infrastructure_list() where provider_name='test-provider' limit 1),
  null,null,null,false) $cmd$,'Super Admin có thể tạm ngưng provider qua RPC');
select is((select provider_is_active from public.platform_infrastructure_list_all()
  where provider_name='test-provider' limit 1),false,'Danh sách quản trị vẫn hiển thị provider đã tạm ngưng');
select lives_ok($cmd$ select public.platform_infrastructure_provider_update(
  (select provider_id from public.platform_infrastructure_list_all() where provider_name='test-provider' limit 1),
  null,null,null,true) $cmd$,'Super Admin có thể kích hoạt lại provider qua RPC');
select is((select provider_is_active from public.platform_infrastructure_list_all()
  where provider_name='test-provider' limit 1),true,'Trạng thái kích hoạt được hiển thị chính xác');

reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000d2","role":"authenticated"}';
select throws_ok($$ select * from public.platform_tenants_admin_list() $$,'42501',null,
  'Tài khoản thường không đọc được danh sách tenant nền tảng');
select throws_ok($$ select public.platform_create_tenant('blocked-tenant','Blocked',null,null,'trial',7) $$,'42501',null,
  'Tài khoản thường không tạo được tenant');
select throws_ok($$ select public.platform_tenant_gemini_configure(
  (select id from public.tenants where code='tenant-trial-test'),'AIzaFakeKeyForTenantAdminTest000000','gemini-3.5-flash-lite') $$,
  '42501',null,'Tài khoản thường không cấu hình được Gemini tenant khác');
select throws_ok($$ select public.platform_migration_create_job('platform','a','b') $$,'42501',null,
  'Tài khoản thường không tạo được job migration');
select throws_ok($$ select * from public.platform_infrastructure_list() $$,'42501',null,
  'Tài khoản thường không đọc được hạ tầng nền tảng');
select throws_ok($$ select * from public.platform_health_stats() $$,'42501',null,
  'Tài khoản thường không đọc được telemetry nền tảng');
reset role;

select * from finish();
rollback;
