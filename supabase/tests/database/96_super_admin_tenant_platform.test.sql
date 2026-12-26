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

select throws_ok($$ select public.platform_migration_create_job('platform',null,'server-moi') $$,
  '22023',null,'RPC từ chối nguồn NULL dù bỏ qua required ở giao diện');
select throws_ok($$ select public.platform_migration_create_job('platform','server-cu',null) $$,
  '22023',null,'RPC từ chối đích NULL dù gọi trực tiếp');
select throws_ok($$ select public.platform_migration_create_job('platform','   ','server-moi') $$,
  '22023',null,'RPC từ chối nguồn chỉ có khoảng trắng');
select throws_ok($q$ select public.platform_migration_create_job('platform','server-cu','   ') $q$,
  '22023',null,'RPC từ chối đích chỉ có khoảng trắng');
select throws_ok($q$ select public.platform_migration_create_job('platform',E'\t\t','server-moi') $q$,
  '22023',null,'RPC từ chối nguồn chỉ có tab');
select throws_ok($q$ select public.platform_migration_create_job('platform','server-cu',E'\n\r') $q$,
  '22023',null,'RPC từ chối đích chỉ có xuống dòng');
select lives_ok($$ select public.platform_migration_create_job('tenants','server-cu','server-moi') $$,
  'Tạo job migration bằng RPC có kiểm tra quyền và endpoint hợp lệ');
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
select throws_ok($$ select public.platform_migration_update_step(
  (select id from public.platform_migration_list_jobs() order by created_at desc limit 1),7,'ok','{"cutover":"approved_and_done"}'::jsonb,null) $$,
  '55000',null,'Không cho phép đánh dấu Cutover khi chưa có adapter thực thi');

select throws_ok($$ select public.platform_migration_update_step(
  (select id from public.platform_migration_list_jobs() order by created_at desc limit 1),2,'ok','{"verified":true}'::jsonb,null) $$,
  '55000',null,'Không cho nhảy bước kiểm tra khi bước 1 chưa hoàn tất');

select throws_ok($$ select public.platform_migration_update_step(
  (select id from public.platform_migration_list_jobs() order by created_at desc limit 1),1,'ok',
  '{"source_ref":"   ","dest_ref":"server-moi"}'::jsonb,null) $$,
  '22023',null,'Bước 1 từ chối nguồn rỗng khi gọi trực tiếp RPC');
select throws_ok($q$ select public.platform_migration_update_step(
  (select id from public.platform_migration_list_jobs() order by created_at desc limit 1),1,'ok',
  '{"source_ref":"server-cu","dest_ref":""}'::jsonb,null) $q$,
  '22023',null,'Bước 1 từ chối đích rỗng khi gọi trực tiếp RPC');
select throws_ok($q$ select public.platform_migration_update_step(
  (select id from public.platform_migration_list_jobs() order by created_at desc limit 1),1,'ok',
  jsonb_build_object('source_ref',E'\t','dest_ref','server-moi'),null) $q$,
  '22023',null,'Bước 1 từ chối nguồn chỉ có tab');
select throws_ok($q$ select public.platform_migration_update_step(
  (select id from public.platform_migration_list_jobs() order by created_at desc limit 1),1,'ok',
  jsonb_build_object('source_ref','server-cu','dest_ref',E'\n\r'),null) $q$,
  '22023',null,'Bước 1 từ chối đích chỉ có xuống dòng');
select lives_ok($$ select public.platform_migration_update_step(
  (select id from public.platform_migration_list_jobs() order by created_at desc limit 1),1,'ok',
  '{"source_ref":"server-cu","dest_ref":"server-moi"}'::jsonb,null) $$,
  'Xác nhận bước 1 đúng nguồn và đích đã khai báo');

select throws_ok($$ select public.platform_migration_update_step(
  (select id from public.platform_migration_list_jobs() order by created_at desc limit 1),2,'ok','{"verified":true}'::jsonb,null) $$,
  '22023',null,'Không chấp nhận bằng chứng kiểm tra thiếu');

select throws_ok($$ select public.platform_migration_update_step(
  (select id from public.platform_migration_list_jobs() order by created_at desc limit 1),2,'ok',
  jsonb_build_object('checks',(select jsonb_agg(jsonb_build_object('name','fake-'||n,'verified',true)) from generate_series(1,14) n)),null) $$,
  '22023',null,'Bước 2 từ chối 14 tên tự đặt dù tất cả verified=true');
select throws_ok($$ select public.platform_migration_update_step(
  (select id from public.platform_migration_list_jobs() order by created_at desc limit 1),2,'ok',
  jsonb_build_object('checks',(select jsonb_agg(jsonb_build_object('name',name,'verified','true')) from unnest(array['Dịch vụ AI','Dịch vụ phụ thuộc bên ngoài','Hàm xử lý phía máy chủ','Kho lưu trữ và tệp','Môi trường chạy (Node.js / Deno / Python)','Tác vụ nền và lịch chạy định kỳ','Thư viện phụ thuộc (tên và phiên bản)','Tiện ích mở rộng cơ sở dữ liệu','Tên miền và TLS','Biến môi trường','Webhook và kết nối tích hợp','Xác thực (Supabase Auth, …)','Cấu trúc dữ liệu và chính sách phân quyền','Phiên bản cơ sở dữ liệu']::text[]) as approved(name))),null) $$,
  '22023',null,'Bước 2 từ chối verified dạng chuỗi thay vì JSON boolean');
select throws_ok($$ select public.platform_migration_update_step(
  (select id from public.platform_migration_list_jobs() order by created_at desc limit 1),2,'ok',
  jsonb_build_object('checks',(select jsonb_agg(jsonb_build_object('name',name,'verified',true)) from unnest(array['Dịch vụ AI','Dịch vụ phụ thuộc bên ngoài','Hàm xử lý phía máy chủ','Kho lưu trữ và tệp','Môi trường chạy (Node.js / Deno / Python)','Tác vụ nền và lịch chạy định kỳ','Thư viện phụ thuộc (tên và phiên bản)','Tiện ích mở rộng cơ sở dữ liệu','Tên miền và TLS','Biến môi trường','Webhook và kết nối tích hợp','Xác thực (Supabase Auth, …)','Cấu trúc dữ liệu và chính sách phân quyền','Phiên bản cơ sở dữ liệu']::text[]) with ordinality as approved(name, ordinal) where ordinal <= 13)),null) $$,
  '22023',null,'Bước 2 từ chối danh sách thiếu một hạng mục cố định');
select lives_ok($$ select public.platform_migration_update_step(
  (select id from public.platform_migration_list_jobs() order by created_at desc limit 1),2,'ok',
  jsonb_build_object('checks',(select jsonb_agg(jsonb_build_object('name',name,'verified',true)) from unnest(array['Dịch vụ AI','Dịch vụ phụ thuộc bên ngoài','Hàm xử lý phía máy chủ','Kho lưu trữ và tệp','Môi trường chạy (Node.js / Deno / Python)','Tác vụ nền và lịch chạy định kỳ','Thư viện phụ thuộc (tên và phiên bản)','Tiện ích mở rộng cơ sở dữ liệu','Tên miền và TLS','Biến môi trường','Webhook và kết nối tích hợp','Xác thực (Supabase Auth, …)','Cấu trúc dữ liệu và chính sách phân quyền','Phiên bản cơ sở dữ liệu']::text[]) as approved(name))),null) $$,
  'Bước 2 chỉ chấp nhận đúng 14 hạng mục cố định với JSON boolean true');

select throws_ok($$ select public.platform_migration_add_tenant(
  (select id from public.platform_migration_list_jobs() order by created_at desc limit 1),'tenant-trial-test') $$,
  '55000',null,'Khóa phạm vi tenant sau khi bắt đầu kiểm tra');

select throws_ok($$ select public.platform_migration_add_asset(
  (select id from public.platform_migration_list_jobs() order by created_at desc limit 1),'domain','late-change.example') $$,
  '55000',null,'Khóa phạm vi tài sản sau khi bắt đầu kiểm tra');

select throws_ok($$ select public.platform_migration_update_step(
  (select id from public.platform_migration_list_jobs() order by created_at desc limit 1),1,'pending','{}'::jsonb,null) $$,
  '22023',null,'Không cho reset bước đã hoàn tất');

select throws_ok($$ select public.platform_migration_update_step(
  (select id from public.platform_migration_list_jobs() order by created_at desc limit 1),4,'ok','{"backup":"completed"}'::jsonb,null) $$,
  '55000',null,'Không cho giả lập hoàn tất backup khi chưa có adapter');

select is((select status from public.platform_migration_get_steps(
  (select id from public.platform_migration_list_jobs() order by created_at desc limit 1)) where step_number=2),'ok',
  'Trạng thái bước kiểm tra được lưu sau khi đủ bằng chứng');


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
select lives_ok($$ select * from public.platform_health_stats() $$,'Đọc telemetry nền tảng qua RPC có kiểm tra quyền');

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
