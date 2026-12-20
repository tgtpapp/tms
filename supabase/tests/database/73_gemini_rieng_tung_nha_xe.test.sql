-- Kiểm thử: Gemini API Key riêng của từng nhà xe
-- - Chỉ người có quyền sửa cấu hình (settings.edit) của CHÍNH nhà xe mới lưu / ngắt được khóa.
-- - Người dùng Hỏi AI (ai.use) chỉ xem được trạng thái, không thấy khóa.
-- - Khóa nằm trong Vault; chỉ service_role đọc được (trình duyệt bị từ chối).
-- - Nhà xe khác không thấy, không sửa, không ngắt được; nhật ký không ghi khóa.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'p@test.local'),
  ('00000000-0000-0000-0000-0000000000b1', 'ua@test.local'),
  ('00000000-0000-0000-0000-0000000000b5', 'lx@test.local'),
  ('00000000-0000-0000-0000-0000000000b6', 'ai-scope@test.local'),
  ('00000000-0000-0000-0000-0000000000c1', 'ub@test.local');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select lives_ok($$ select public.bootstrap_platform_admin() $$, 'Khởi tạo');
select lives_ok($$ select public.create_tenant('nha-xe-a', 'Nhà xe A') $$, 'Tạo nhà xe A');
select lives_ok($policy$ select public.create_tenant('nha-xe-b', 'Nhà xe B') $policy$, 'Tạo nhà xe B');
reset role;

-- Super Admin duyệt danh sách model Free Tier trước khi nhà xe được kết nối.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select lives_ok($policy$ select public.platform_set_tenant_gemini_models(
  (select id from public.tenants where code = 'nha-xe-a'),
  array['gemini-3.5-flash-lite', 'gemini-3.8-flash']
) $policy$, 'Super Admin duyệt model miễn phí cho nhà xe A');
select lives_ok($policy$ select public.platform_set_tenant_gemini_models(
  (select id from public.tenants where code = 'nha-xe-b'),
  array['gemini-3.8-flash']
) $policy$, 'Super Admin duyệt model miễn phí cho nhà xe B');
select is((select allowed_models from public.platform_tenant_gemini_models()
  where tenant_id = (select id from public.tenants where code = 'nha-xe-a')),
  array['gemini-3.5-flash-lite', 'gemini-3.8-flash']::text[],
  'Super Admin đọc được allowlist đúng nhà xe');
select throws_ok($policy$ select public.platform_set_tenant_gemini_models(
  (select id from public.tenants where code = 'nha-xe-a'),
  array['gemini-4-neon']
) $policy$, '22023', null, 'Từ chối model ngoài danh sách Free Tier được duyệt');
reset role;
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b1', (select id from public.tenants where code = 'nha-xe-a'), '0900000001', 'Chủ A', 'owner') $$, 'Chủ A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b5', (select id from public.tenants where code = 'nha-xe-a'), '0900000005', 'Lái A', 'driver') $$, 'Lái xe A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000c1', (select id from public.tenants where code = 'nha-xe-b'), '0900000009', 'Chủ B', 'owner') $$, 'Chủ B');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b6', (select id from public.tenants where code = 'nha-xe-a'), '0900000006', 'Nhân viên AI theo chi nhánh', 'driver') $$, 'Tài khoản kiểm thử ai.use theo phạm vi');

-- Cấp riêng ai.use ở phạm vi chi nhánh (không có settings.edit toàn nhà xe).
insert into public.branches (tenant_id, code, name)
select id, 'ai-test-branch', 'Chi nhánh kiểm thử AI' from public.tenants where code = 'nha-xe-a';
insert into public.roles (tenant_id, code, name)
select id, 'ai_scope_test', 'Kiểm thử quyền AI theo chi nhánh' from public.tenants where code = 'nha-xe-a';
insert into public.role_permissions (tenant_id, role_id, permission_code)
select t.id, r.id, 'ai.use'
from public.tenants t join public.roles r on r.tenant_id = t.id and r.code = 'ai_scope_test'
where t.code = 'nha-xe-a';
insert into public.user_roles (tenant_id, user_id, role_id, scope_type, scope_id)
select t.id, '00000000-0000-0000-0000-0000000000b6', r.id, 'branch', b.id
from public.tenants t
join public.roles r on r.tenant_id = t.id and r.code = 'ai_scope_test'
join public.branches b on b.tenant_id = t.id and b.code = 'ai-test-branch'
where t.code = 'nha-xe-a';

-- Chủ A: chưa kết nối, lưu khóa sai định dạng bị từ chối
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select is(public.tenant_gemini_connection('status', null, 'gemini-3.5-flash-lite') ->> 'connected', 'false', 'Chưa kết nối');
select throws_ok($$ select public.tenant_gemini_connection('save', 'sk-khong-phai-gemini', 'gemini-3.5-flash-lite') $$,
  '22023', null, 'Khóa không bắt đầu bằng AIza: từ chối');
select throws_ok($$ select public.tenant_gemini_connection('save', 'AIzaFakeKeyForTenantA000000000', 'gpt-4') $$,
  '22023', null, 'Model không phải Gemini: từ chối');
select throws_ok($$ select public.tenant_gemini_connection('xoa_het', null, 'gemini-3.5-flash-lite') $$,
  '22023', null, 'Thao tác lạ: từ chối');

-- Chủ A kết nối khóa riêng
select is(public.tenant_gemini_connection('save', 'AIzaFakeKeyForTenantA000000000', 'gemini-3.5-flash-lite') ->> 'model',
  'gemini-3.5-flash-lite', 'Lưu khóa riêng của nhà xe A');
select is(public.tenant_gemini_connection('save', 'AQ.' || repeat('A', 24), 'gemini-3.5-flash-lite') ->> 'model',
  'gemini-3.5-flash-lite', 'Chấp nhận định dạng API Key Gemini mới AQ.');
reset role;
select is((select count(*)::int from public.tenant_ai_connections), 1, 'Có đúng 1 kết nối');
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select is(public.tenant_gemini_connection('status', null, 'gemini-3.5-flash-lite') ->> 'connected', 'true', 'Trạng thái: đã kết nối');
select is(public.tenant_gemini_connection('status', null, 'gemini-3.5-flash-lite') -> 'allowed_models',
  '["gemini-3.5-flash-lite","gemini-3.8-flash"]'::jsonb, 'Status chỉ trả danh sách model được duyệt');
-- Không trả khóa ra ngoài ở bất kỳ trường nào
select ok(position('AIzaFakeKeyForTenantA000000000' in public.tenant_gemini_connection('status', null, 'gemini-3.5-flash-lite')::text) = 0,
  'Trạng thái không chứa khóa');
reset role;
select ok((select position('AIzaFakeKeyForTenantA000000000' in coalesce(string_agg(detail::text, ' '), '')) from public.audit_logs
            where action = 'tenant_gemini_connect') = 0, 'Nhật ký không ghi khóa');
select is((select detail ->> 'model' from public.audit_logs
             where action = 'tenant_gemini_connect'
             order by created_at desc limit 1), 'gemini-3.5-flash-lite',
  'Nhật ký kết nối gần nhất chỉ ghi model, không ghi khóa');
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
-- Trình duyệt không đọc được bảng/bí mật
select throws_ok($$ select * from public.tenant_ai_connections $$, '42501', null, 'Không đọc thẳng được bảng kết nối');
select throws_ok($$ select * from vault.secrets $$, '42501', null, 'Không đọc thẳng được Vault');
select throws_ok($$ select * from public.tenant_gemini_model_policies $$, '42501', null,
  'Không đọc thẳng được chính sách model Gemini của nhà xe');
select throws_ok($policy$ select * from public.svc_tenant_gemini_secret((select id from public.tenants where code = 'nha-xe-a')) $policy$,
  '42501', null, 'Trình duyệt không đọc được khóa qua hàm máy chủ');
select throws_ok($policy$ select public.platform_set_tenant_gemini_models(
  (select id from public.tenants where code = 'nha-xe-a'),
  array['gemini-3.8-flash']
) $policy$, '42501', null, 'Chủ nhà xe không được tự sửa allowlist cấp nền tảng');
select throws_ok($policy$ select * from public.platform_tenant_gemini_models() $policy$,
  '42501', null, 'Chủ nhà xe không được xem allowlist của toàn nền tảng');

-- Lái xe (không có settings.edit, không có ai.use) không xem / không lưu được
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b5","role":"authenticated"}';
select throws_ok($$ select public.tenant_gemini_connection('status', null, 'gemini-3.5-flash-lite') $$, '42501', null, 'Lái xe không xem được trạng thái');
select throws_ok($$ select public.tenant_gemini_connection('save', 'AIzaFakeKeyForDriver000000000', 'gemini-3.5-flash-lite') $$, '42501', null, 'Lái xe không lưu được khóa');

-- Người chỉ có ai.use theo phạm vi chi nhánh: được xem trạng thái, không được lưu/ngắt khóa.
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b6","role":"authenticated"}';
select is(public.tenant_gemini_connection('status', null, 'gemini-3.5-flash-lite') ->> 'connected', 'true',
  'Người có ai.use theo chi nhánh xem được trạng thái kết nối');
select throws_ok($$ select public.tenant_gemini_connection('save', 'AIzaFakeKeyScopedUser0000000', 'gemini-3.5-flash-lite') $$,
  '42501', null, 'ai.use theo chi nhánh không được lưu khóa');
select throws_ok($$ select public.tenant_gemini_connection('disconnect', null, 'gemini-3.5-flash-lite') $$,
  '42501', null, 'ai.use theo chi nhánh không được ngắt khóa');
select is(public.tenant_gemini_connection('status', null, 'gemini-3.5-flash-lite') ->> 'connected', 'true',
  'Khóa vẫn kết nối sau khi người có ai.use thử ghi/ngắt');

-- Nhà xe B không thấy và không ngắt được kết nối của nhà xe A
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}';
select is(public.tenant_gemini_connection('status', null, 'gemini-3.5-flash-lite') ->> 'connected', 'false', 'Nhà xe B: chưa kết nối');
select is(public.tenant_gemini_connection('save', 'AIzaFakeKeyForTenantB000000000', 'gemini-3.8-flash') ->> 'model',
  'gemini-3.8-flash', 'Nhà xe B lưu khóa riêng');
reset role;
select is((select count(*)::int from public.tenant_ai_connections), 2, 'Hai nhà xe hai kết nối riêng');
select is((select model from public.tenant_ai_connections c join public.tenants t on t.id = c.tenant_id where t.code = 'nha-xe-a'),
  'gemini-3.5-flash-lite', 'Khóa của A không bị B ghi đè');
select is((select count(distinct secret_id)::int from public.tenant_ai_connections), 2, 'Mỗi nhà xe một bí mật riêng trong Vault');

-- Chỉ service_role đọc được khóa; đọc đúng khóa của đúng nhà xe
set local role service_role;
select is((select api_key from public.svc_tenant_gemini_secret((select id from public.tenants where code = 'nha-xe-a'))),
  'AQ.' || repeat('A', 24), 'Máy chủ đọc đúng khóa AQ. của nhà xe A');
select is((select model from public.svc_tenant_gemini_secret((select id from public.tenants where code = 'nha-xe-b'))),
  'gemini-3.8-flash', 'Máy chủ đọc đúng model của nhà xe B');
select is((select allowed_models from public.svc_tenant_gemini_secret((select id from public.tenants where code = 'nha-xe-a'))),
  array['gemini-3.5-flash-lite', 'gemini-3.8-flash']::text[],
  'Worker nhận đúng allowlist của nhà xe A cùng khóa riêng');
reset role;

-- Ngắt kết nối: xóa bí mật khỏi Vault, nhà xe B vẫn còn
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select is(public.tenant_gemini_connection('disconnect', null, 'gemini-3.5-flash-lite') ->> 'connected', 'false', 'Ngắt kết nối A');
reset role;
select is((select count(*)::int from public.tenant_ai_connections), 1, 'Chỉ còn kết nối của nhà xe B');
select is((select count(*)::int from vault.secrets where name like 'tms-gemini-%'), 1, 'Đã xóa bí mật của A trong Vault');
select ok((select position('AIza' in coalesce(string_agg(detail::text, ' '), '')) from public.audit_logs
            where action = 'tenant_gemini_disconnect') = 0, 'Nhật ký ngắt kết nối không ghi khóa');

-- Nếu secret bị xóa ngoài luồng quản lý, trạng thái không được báo đã kết nối giả.
reset role;
delete from vault.secrets
 where id = (select secret_id from public.tenant_ai_connections c
             join public.tenants t on t.id = c.tenant_id where t.code = 'nha-xe-b');
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}';
select is(public.tenant_gemini_connection('status', null, 'gemini-3.5-flash-lite') ->> 'connected',
  'false', 'Vault secret bị mất thì trạng thái phải báo chưa kết nối');
select is(public.tenant_gemini_connection('save', 'AIzaFakeKeyForTenantBRestored000000', 'gemini-3.8-flash') ->> 'connected',
  'true', 'Kết nối lại sẽ tự tạo secret Vault mới nếu secret cũ đã mất');
reset role;
set local role service_role;
select is((select api_key from public.svc_tenant_gemini_secret(
  (select id from public.tenants where code = 'nha-xe-b'))),
  'AIzaFakeKeyForTenantBRestored000000', 'Secret mới được lưu và máy chủ đọc lại được');
select * from finish();
rollback;
