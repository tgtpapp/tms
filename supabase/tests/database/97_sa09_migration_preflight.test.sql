-- SA09: isolated pgTAP coverage for migration preflight RPC validation.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

insert into auth.users(id,email) values
 ('00000000-0000-0000-0000-0000000000e1','sa09-migration-admin@test.local');
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000e1","role":"authenticated"}';
select lives_ok($$ select public.bootstrap_platform_admin() $$,'Bootstrap Super Admin for SA09');

select throws_ok($q$ select public.platform_migration_create_job(null,'server-cu','server-moi') $q$,'22023',null,'Từ chối scope NULL');
select throws_ok($q$ select public.platform_migration_create_job('platform',null,'server-moi') $q$,'22023',null,'Từ chối nguồn NULL');
select throws_ok($q$ select public.platform_migration_create_job('platform','server-cu',null) $q$,'22023',null,'Từ chối đích NULL');
select throws_ok($q$ select public.platform_migration_create_job('platform','   ','server-moi') $q$,'22023',null,'Từ chối nguồn chỉ có dấu cách');
select throws_ok($q$ select public.platform_migration_create_job('platform','server-cu','   ') $q$,'22023',null,'Từ chối đích chỉ có dấu cách');
select throws_ok($q$ select public.platform_migration_create_job('platform',E'\\t\\t','server-moi') $q$,'22023',null,'Từ chối nguồn chỉ có tab');
select throws_ok($q$ select public.platform_migration_create_job('platform','server-cu',E'\\n\\r') $q$,'22023',null,'Từ chối đích chỉ có xuống dòng');

select lives_ok($q$ select public.platform_migration_create_job('platform',E' \\tserver-cu\\n',E'\\nserver-moi\\t ') $q$,'Chấp nhận endpoint hợp lệ có khoảng trắng bao quanh và lưu giá trị đã trim');
select is((select count(*)::int from public.platform_migration_get_steps((select id from public.platform_migration_list_jobs() order by created_at desc limit 1))),8,'Job có đủ 8 bước');

select throws_ok($q$ select public.platform_migration_update_step((select id from public.platform_migration_list_jobs() order by created_at desc limit 1),1,'ok',jsonb_build_object('source_ref',E'\\t','dest_ref','server-moi'),null) $q$,'22023',null,'Bước 1 từ chối nguồn chỉ có tab');
select throws_ok($q$ select public.platform_migration_update_step((select id from public.platform_migration_list_jobs() order by created_at desc limit 1),1,'ok',jsonb_build_object('source_ref','server-cu','dest_ref',E'\\n\\r'),null) $q$,'22023',null,'Bước 1 từ chối đích chỉ có xuống dòng');
select lives_ok($q$ select public.platform_migration_update_step((select id from public.platform_migration_list_jobs() order by created_at desc limit 1),1,'ok','{"source_ref":"server-cu","dest_ref":"server-moi"}'::jsonb,null) $q$,'Bước 1 xác nhận đúng nguồn/đích đã trim');

select throws_ok($q$ select public.platform_migration_update_step((select id from public.platform_migration_list_jobs() order by created_at desc limit 1),2,'ok',jsonb_build_object('checks',(select jsonb_agg(jsonb_build_object('name','fake-'||n,'verified',true)) from generate_series(1,14) n)),null) $q$,'22023',null,'Bước 2 từ chối tên checklist giả');
select throws_ok($q$ select public.platform_migration_update_step((select id from public.platform_migration_list_jobs() order by created_at desc limit 1),2,'ok',jsonb_build_object('checks',(select jsonb_agg(jsonb_build_object('name',name,'verified','true')) from unnest(array['Dịch vụ AI','Dịch vụ phụ thuộc bên ngoài','Hàm xử lý phía máy chủ','Kho lưu trữ và tệp','Môi trường chạy (Node.js / Deno / Python)','Tác vụ nền và lịch chạy định kỳ','Thư viện phụ thuộc (tên và phiên bản)','Tiện ích mở rộng cơ sở dữ liệu','Tên miền và TLS','Biến môi trường','Webhook và kết nối tích hợp','Xác thực (Supabase Auth, …)','Cấu trúc dữ liệu và chính sách phân quyền','Phiên bản cơ sở dữ liệu']::text[]) as approved(name))),null) $q$,'22023',null,'Bước 2 từ chối verified dạng chuỗi');
select throws_ok($q$ select public.platform_migration_update_step((select id from public.platform_migration_list_jobs() order by created_at desc limit 1),2,'ok',jsonb_build_object('checks',(select jsonb_agg(jsonb_build_object('name',name,'verified',true)) from unnest(array['Dịch vụ AI','Dịch vụ phụ thuộc bên ngoài','Hàm xử lý phía máy chủ','Kho lưu trữ và tệp','Môi trường chạy (Node.js / Deno / Python)','Tác vụ nền và lịch chạy định kỳ','Thư viện phụ thuộc (tên và phiên bản)','Tiện ích mở rộng cơ sở dữ liệu','Tên miền và TLS','Biến môi trường','Webhook và kết nối tích hợp','Xác thực (Supabase Auth, …)','Cấu trúc dữ liệu và chính sách phân quyền','Phiên bản cơ sở dữ liệu']::text[]) with ordinality as approved(name,ordinal) where ordinal <= 13)),null) $q$,'22023',null,'Bước 2 từ chối danh sách thiếu');
select throws_ok($q$ select public.platform_migration_update_step((select id from public.platform_migration_list_jobs() order by created_at desc limit 1),2,'ok',jsonb_build_object('checks',(with chosen as (select name from unnest(array['Dịch vụ AI','Dịch vụ phụ thuộc bên ngoài','Hàm xử lý phía máy chủ','Kho lưu trữ và tệp','Môi trường chạy (Node.js / Deno / Python)','Tác vụ nền và lịch chạy định kỳ','Thư viện phụ thuộc (tên và phiên bản)','Tiện ích mở rộng cơ sở dữ liệu','Tên miền và TLS','Biến môi trường','Webhook và kết nối tích hợp','Xác thực (Supabase Auth, …)','Cấu trúc dữ liệu và chính sách phân quyền','Phiên bản cơ sở dữ liệu']::text[]) with ordinality as approved(name,ordinal) where ordinal <= 13 union all select 'Dịch vụ AI') select jsonb_agg(jsonb_build_object('name',name,'verified',true)) from chosen)),null) $q$,'22023',null,'Bước 2 từ chối checklist trùng tên');
select lives_ok($q$ select public.platform_migration_update_step((select id from public.platform_migration_list_jobs() order by created_at desc limit 1),2,'ok',jsonb_build_object('checks',(select jsonb_agg(jsonb_build_object('name',name,'verified',true)) from unnest(array['Dịch vụ AI','Dịch vụ phụ thuộc bên ngoài','Hàm xử lý phía máy chủ','Kho lưu trữ và tệp','Môi trường chạy (Node.js / Deno / Python)','Tác vụ nền và lịch chạy định kỳ','Thư viện phụ thuộc (tên và phiên bản)','Tiện ích mở rộng cơ sở dữ liệu','Tên miền và TLS','Biến môi trường','Webhook và kết nối tích hợp','Xác thực (Supabase Auth, …)','Cấu trúc dữ liệu và chính sách phân quyền','Phiên bản cơ sở dữ liệu']::text[]) as approved(name))),null) $q$,'Bước 2 chỉ chấp nhận đúng 14 tên cố định với JSON boolean true');

select throws_ok($q$ select public.platform_migration_update_step((select id from public.platform_migration_list_jobs() order by created_at desc limit 1),4,'ok','{"backup":"completed"}'::jsonb,null) $q$,'55000',null,'Bước 4–8 tiếp tục fail-closed');
select * from finish();
rollback;
