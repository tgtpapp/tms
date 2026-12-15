-- Kiểm thử: công tắc bật/tắt Trợ lý AI Đa phương thức (tenant_settings 'ai.tro_ly_da_phuong_thuc')
-- - Chỉ người có quyền settings.manage của nhà xe mới bật/tắt được công tắc của NHÀ XE MÌNH.
-- - Cách ly nhà xe: không thấy, không sửa/ghi công tắc của nhà xe khác.
-- - Người thường trong nhà xe vẫn ĐỌC được công tắc (giao diện cần biết để hiện trợ lý hay không).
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
select lives_ok($$ select public.create_tenant('nha-xe-a', 'Nhà xe A') $$, 'Tạo nhà xe A');
select lives_ok($$ select public.create_tenant('nha-xe-b', 'Nhà xe B') $$, 'Tạo nhà xe B');
reset role;
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b1', (select id from public.tenants where code = 'nha-xe-a'), '0900000001', 'Chủ A', 'owner') $$, 'Chủ A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b2', (select id from public.tenants where code = 'nha-xe-a'), '0900000002', 'Nhân viên A2', null) $$, 'Nhân viên A2');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000c1', (select id from public.tenants where code = 'nha-xe-b'), '0900000003', 'Chủ B', 'owner') $$, 'Chủ B');

-- Chủ A tắt rồi bật lại công tắc của nhà xe mình
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok($$ insert into public.tenant_settings (tenant_id, key, value)
  values ((select id from public.tenants where code = 'nha-xe-a'), 'ai.tro_ly_da_phuong_thuc', 'false'::jsonb) $$,
  'Chủ A tắt Trợ lý AI Đa phương thức');
select is((select value from public.tenant_settings where key = 'ai.tro_ly_da_phuong_thuc'), 'false'::jsonb,
  'Công tắc đang tắt');
select lives_ok($$ update public.tenant_settings set value = 'true'::jsonb where key = 'ai.tro_ly_da_phuong_thuc' $$,
  'Chủ A bật lại Trợ lý AI Đa phương thức');

-- Người thường cùng nhà xe: ĐỌC được (giao diện cần), nhưng KHÔNG sửa/ghi được
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated"}';
select is((select count(*)::int from public.tenant_settings where key = 'ai.tro_ly_da_phuong_thuc'), 1,
  'Người thường cùng nhà xe vẫn đọc được công tắc');
-- RLS lọc mất dòng khỏi UPDATE thì câu lệnh thành công nhưng 0 dòng — kiểm chứng bằng giá trị không đổi.
select lives_ok($$ update public.tenant_settings set value = 'false'::jsonb where key = 'ai.tro_ly_da_phuong_thuc' $$,
  'Người thường sửa công tắc: câu lệnh chạy nhưng không chạm được dòng nào');
select is((select value from public.tenant_settings where key = 'ai.tro_ly_da_phuong_thuc'), 'true'::jsonb,
  'Người thường không sửa được công tắc (giá trị không đổi)');
select throws_ok($$ insert into public.tenant_settings (tenant_id, key, value)
  values ((select id from public.tenants where code = 'nha-xe-a'), 'ai.tro_ly_da_phuong_thuc', 'false'::jsonb) $$,
  '42501', null, 'Người thường không ghi thêm được công tắc');

-- Nhà xe B: không thấy và không đụng được công tắc nhà xe A
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}';
select is((select count(*)::int from public.tenant_settings where key = 'ai.tro_ly_da_phuong_thuc'), 0,
  'Nhà xe B không thấy công tắc nhà xe A');
select lives_ok($$ update public.tenant_settings set value = 'false'::jsonb where key = 'ai.tro_ly_da_phuong_thuc' $$,
  'Sửa theo key trong nhà xe B không chạm được dòng nhà xe A');
select throws_ok($$ insert into public.tenant_settings (tenant_id, key, value)
  values ((select id from public.tenants where code = 'nha-xe-a'), 'ai.tro_ly_da_phuong_thuc', 'false'::jsonb) $$,
  '42501', null, 'Nhà xe B không ghi được công tắc của nhà xe A');

-- Kiểm chứng cuối (vai trò gốc): công tắc nhà xe A vẫn 'true', không bị nhà xe B thay đổi
reset role;
select is((select value from public.tenant_settings
           where tenant_id = (select id from public.tenants where code = 'nha-xe-a')
             and key = 'ai.tro_ly_da_phuong_thuc'), 'true'::jsonb,
  'Công tắc nhà xe A không bị nhà xe B thay đổi');
select * from finish();
rollback;
