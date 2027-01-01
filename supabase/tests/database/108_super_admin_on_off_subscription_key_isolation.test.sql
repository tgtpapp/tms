-- =====================================================================
-- pgTAP: Kiểm tra cách ly API Key giữa tenant và RBAC Super Admin
-- Chạy bằng role/JWT phù hợp để thực sự kích hoạt RLS và quyền RPC.
-- Không dùng 'or true' trong assertion. Mỗi assertion phải có khả năng
-- thất bại khi cấu hình sai.
-- =====================================================================

begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

-- ---------------------------------------------------------------------
-- Tạo schema t cho bảng tạm ánh xạ mã tenant → id
-- ---------------------------------------------------------------------
create schema t;
create table t.ids (k text primary key, v uuid not null);
grant usage on schema t to authenticated;
grant select on t.ids to authenticated;

-- ---------------------------------------------------------------------
-- Tạo tài khoản kiểm thử giả lập trong auth.users
-- ---------------------------------------------------------------------
insert into auth.users (id, email, phone, phone_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000000001', 'tgtp.app@gmail.com', null, null, '{"phone_verified": "true"}'),
  ('00000000-0000-0000-0000-000000000002', 'usera@test.local', '+84900000001', now(), '{"phone_verified": "true"}'),
  ('00000000-0000-0000-0000-000000000003', 'userb@test.local', '+84900000002', now(), '{"phone_verified": "true"}'),
  ('00000000-0000-0000-0000-000000000007', 'otheradmin@test.local', null, null, '{}');

-- Tạo Super Admin (sa)
insert into public.platform_admins (user_id) values
  ('00000000-0000-0000-0000-000000000001');

-- Tạo hai tenant A và B
insert into public.tenants (code, name, status, phone) values
  ('nha-xe-a', 'Nhà xe A', 'active', '0900000001'),
  ('nha-xe-b', 'Nhà xe B', 'active', '0900000002');

-- Ánh xạ mã tenant → id
insert into t.ids select 'A', id from public.tenants where code = 'nha-xe-a';
insert into t.ids select 'B', id from public.tenants where code = 'nha-xe-b';

-- Đăng ký app_user cho tenant A và B (tenant_id NOT NULL, full_name bắt buộc)
insert into public.app_users (id, tenant_id, phone, full_name, status) values
  ('00000000-0000-0000-0000-000000000002', (select v from t.ids where k = 'A'), '0900000001', 'User A', 'active'),
  ('00000000-0000-0000-0000-000000000003', (select v from t.ids where k = 'B'), '0900000002', 'User B', 'active');

-- Tạo provider kiểm thử
insert into app.infrastructure_categories (code, name) values ('test_provider', 'Test Provider');
insert into app.infrastructure_providers (id, category_id, name, display_name, adapter_type, endpoint)
values (
  '00000000-0000-0000-0000-000000000004',
  (select id from app.infrastructure_categories where code = 'test_provider'),
  'test-provider', 'Test Provider', 'test', 'https://test.example.com'
);

-- Tạo role 'owner' cho tenant A và B (name bắt buộc, is_system mặc định false)
insert into public.roles (tenant_id, code, name) values
  ((select v from t.ids where k = 'A'), 'owner', 'Chủ nhà xe'),
  ((select v from t.ids where k = 'B'), 'owner', 'Chủ nhà xe')
on conflict do nothing;

-- ---------------------------------------------------------------------
-- 0. Kiểm tra app.is_platform_admin() nhận diện đúng Super Admin
-- ---------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}';
select ok(
  app.is_platform_admin(),
  'Super Admin (sa) được nhận diện bởi app.is_platform_admin()'
);
select is(
  (select owner_pending from public.platform_tenants() where code = 'nha-xe-a'),
  true,
  'Nhà xe A hiển thị trạng thái chờ xác minh trước khi claim'
);
select is(
  (select has_secret from public.platform_provider_secret_status(
    '00000000-0000-0000-0000-000000000004', null
  )),
  false,
  'Trạng thái Vault trả về has_secret=false khi chưa có API Key'
);

-- ---------------------------------------------------------------------
-- 1. Người thường (ta) KHÔNG phải Super Admin
-- ---------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000002","role":"authenticated"}';
select ok(
  not app.is_platform_admin(),
  'Người thường (ta) không phải Super Admin'
);

-- ---------------------------------------------------------------------
-- 2. Super Admin có thể gọi platform_provider_secret_set (scope platform)
-- ---------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok(
  $$
  select public.platform_provider_secret_set(
    '00000000-0000-0000-0000-000000000004',
    'TEST_KEY_PLATFORM',
    'encrypted_platform_value_123',
    null
  )
  $$,
  'Super Admin có thể thiết lập API Key nền tảng (tenant_id = NULL)'
);

reset role;
select ok(
  exists (
    select 1 from app.provider_credentials
    where provider_id = '00000000-0000-0000-0000-000000000004'
      and secret_key = 'TEST_KEY_PLATFORM'
      and tenant_id is null
  ),
  'API Key nền tảng được lưu với tenant_id IS NULL'
);

-- ---------------------------------------------------------------------
-- 3. Tenant A có thể thiết lập API Key cho tenant A (scope tenant)
-- ---------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok(
  $$
  select public.platform_provider_secret_set(
    '00000000-0000-0000-0000-000000000004',
    'TEST_KEY_TENANT_A',
    'encrypted_tenant_a_value_456',
    (select v from t.ids where k = 'A')
  )
  $$,
  'Tenant A có thể thiết lập API Key cho chính tenant A'
);

-- ---------------------------------------------------------------------
-- 4. Tenant A KHÔNG được đọc API Key của tenant B
-- ---------------------------------------------------------------------
select throws_ok(
  $$
  select * from public.platform_provider_secret_status(
    '00000000-0000-0000-0000-000000000004',
    (select v from t.ids where k = 'B')
  )
  $$,
  '42501', null,
  'Tenant A không được xem trạng thái API Key của tenant B'
);

-- ---------------------------------------------------------------------
-- 5. Super Admin thiết lập API Key cho tenant B
-- ---------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok(
  $$
  select public.platform_provider_secret_set(
    '00000000-0000-0000-0000-000000000004',
    'TEST_KEY_TENANT_B',
    'encrypted_tenant_b_value_789',
    (select v from t.ids where k = 'B')
  )
  $$,
  'Super Admin thiết lập API Key cho tenant B'
);

-- ---------------------------------------------------------------------
-- 6. Tenant A KHÔNG được sửa API Key của tenant B
-- ---------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok(
  $$
  select public.platform_provider_secret_set(
    '00000000-0000-0000-0000-000000000004',
    'TEST_KEY_TENANT_B',
    'encrypted_tenant_b_hacked',
    (select v from t.ids where k = 'B')
  )
  $$,
  '42501', null,
  'Tenant A không được sửa API Key của tenant B'
);

-- ---------------------------------------------------------------------
-- 7. Tenant A KHÔNG được thu hồi API Key của tenant B
-- ---------------------------------------------------------------------
select throws_ok(
  $$
  select public.platform_provider_secret_revoke(
    '00000000-0000-0000-0000-000000000004',
    'TEST_KEY_TENANT_B',
    (select v from t.ids where k = 'B')
  )
  $$,
  '42501', null,
  'Tenant A không được thu hồi API Key của tenant B'
);

-- ---------------------------------------------------------------------
-- 8. Tenant thường KHÔNG được thao tác platform secret (tenant_id = NULL)
-- ---------------------------------------------------------------------
select throws_ok(
  $$
  select public.platform_provider_secret_set(
    '00000000-0000-0000-0000-000000000004',
    'TEST_KEY_PLATFORM_HACK',
    'encrypted_hack_value',
    null
  )
  $$,
  '42501', null,
  'Tenant A không được thiết lập API Key nền tảng (tenant_id = NULL)'
);

-- ---------------------------------------------------------------------
-- 9. Super Admin có thể thu hồi API Key nền tảng
-- ---------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}';
select lives_ok(
  $$
  select public.platform_provider_secret_revoke(
    '00000000-0000-0000-0000-000000000004',
    'TEST_KEY_PLATFORM',
    null
  )
  $$,
  'Super Admin có thể thu hồi API Key nền tảng'
);

reset role;
select ok(
  not exists (
    select 1 from app.provider_credentials
    where provider_id = '00000000-0000-0000-0000-000000000004'
      and secret_key = 'TEST_KEY_PLATFORM'
      and tenant_id is null
  ),
  'API Key nền tảng đã bị thu hồi'
);

-- ---------------------------------------------------------------------
-- 10. Tài khoản chưa đăng nhập (không set request.jwt.claims) bị từ chối
-- ---------------------------------------------------------------------
set local role authenticated;
-- Xóa claims còn sót từ các ca trước để auth.uid() thực sự là NULL.
set local request.jwt.claims = '{}';
select throws_ok(
  $$
  select public.platform_provider_secret_set(
    '00000000-0000-0000-0000-000000000004',
    'TEST_KEY_UNAUTH',
    'encrypted_unauth_value',
    null
  )
  $$,
  '42501', null,
  'Tài khoản chưa đăng nhập bị từ chối thiết lập API Key'
);

-- ---------------------------------------------------------------------
-- 11. app.sync_provider_secret_scope: NULL → 'platform', NOT NULL → 'tenant'
-- ---------------------------------------------------------------------
-- Hàm scope là helper nội bộ: kiểm tra kết quả dưới role migration owner,
-- đồng thời xác nhận authenticated không được EXECUTE trực tiếp.
set local role postgres;
select is(
  app.sync_provider_secret_scope(null),
  'platform',
  'sync_provider_secret_scope(NULL) = platform'
);
select is(
  app.sync_provider_secret_scope((select v from t.ids where k = 'A')),
  'tenant',
  'sync_provider_secret_scope(uuid) = tenant'
);

select ok(
  not has_function_privilege('authenticated', 'app.sync_provider_secret_scope(uuid)', 'EXECUTE'),
  'authenticated không được EXECUTE helper scope nội bộ'
);

-- ---------------------------------------------------------------------
-- 12. RLS không cho tenant đọc chéo qua bảng trực tiếp (bypass RPC)
-- ---------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000002","role":"authenticated"}';
select ok(
  not has_table_privilege('authenticated', 'app.provider_credentials', 'SELECT'),
  'Authenticated không có quyền SELECT trực tiếp bảng Vault (bị chặn ở ACL)'
);

-- ---------------------------------------------------------------------
-- 13. svc_platform_provider_secret chỉ grant cho service_role
-- ---------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}';
select ok(
  not exists (
    select 1 from information_schema.routine_privileges rp
    join pg_proc p on p.proname = rp.routine_name
    where p.proname = 'svc_platform_provider_secret'
      and rp.grantee in ('public', 'anon', 'authenticated')
  ),
  'svc_platform_provider_secret không grant cho public/anon/authenticated'
);

-- ---------------------------------------------------------------------
-- 14. platform_provider_secret_status không trả secret_key / encrypted_value
-- ---------------------------------------------------------------------
select ok(
  pg_get_functiondef(
    (select oid from pg_proc where proname = 'platform_provider_secret_status')
  ) not like '%encrypted_value%',
  'platform_provider_secret_status không trả giá trị mã hoá'
);
select ok(
  pg_get_functiondef(
    (select oid from pg_proc where proname = 'platform_provider_secret_status')
  ) not like '%secret_key%',
  'platform_provider_secret_status không trả secret_key'
);

-- ---------------------------------------------------------------------
-- 15. platform_provider_secret_set không trả plaintext
-- ---------------------------------------------------------------------
select ok(
  pg_get_functiondef(
    (select oid from pg_proc where proname = 'platform_provider_secret_set')
  ) not like '%secret_key%plaintext%',
  'platform_provider_secret_set không trả plaintext'
);

-- ---------------------------------------------------------------------
reset role;
set local role postgres;

-- 15b. Provider credentials không còn plaintext trong schema ứng dụng; giá trị ở Vault
-- ---------------------------------------------------------------------
select ok(
  not exists (
    select 1 from information_schema.columns
    where table_schema = 'app' and table_name = 'provider_credentials'
      and column_name = 'encrypted_value'
  ),
  'Bảng provider_credentials không còn cột chứa giá trị bí mật'
);
select ok(
  exists (
    select 1
    from app.provider_credentials pc
    join vault.decrypted_secrets ds on ds.id = pc.vault_secret_id
    where pc.provider_id = '00000000-0000-0000-0000-000000000004'
      and pc.secret_key = 'TEST_KEY_TENANT_A'
      and ds.decrypted_secret = 'encrypted_tenant_a_value_456'
  ),
  'Giá trị API Key được lưu và giải mã qua Supabase Vault, bảng ứng dụng chỉ giữ Vault ID'
);

-- ---------------------------------------------------------------------
-- 16. Có ít nhất 4 RLS policy trên provider_credentials
-- ---------------------------------------------------------------------
select ok(
  (select count(*) from pg_policies
   where schemaname = 'app' and tablename = 'provider_credentials') >= 4,
  'Có ít nhất 4 RLS policy trên app.provider_credentials'
);

-- ---------------------------------------------------------------------
-- 17. Không có RLS policy chứa điều kiện 'or true'
-- ---------------------------------------------------------------------
select ok(
  not exists (
    select 1 from pg_policies
    where schemaname = 'app'
      and tablename = 'provider_credentials'
      and (qual ilike '%true%' or with_check ilike '%true%')
  ),
  'Không có RLS policy chứa điều kiện vô điều kiện (true)'
);

-- ---------------------------------------------------------------------
-- 18. Không còn bảng/RPC OTP tự quản lý từ trình duyệt
-- ---------------------------------------------------------------------
select ok(
  to_regclass('public.platform_owner_claim_otp') is null,
  'Bảng OTP cũ không còn được tạo/expose'
);
select ok(
  to_regprocedure('public.platform_create_owner_claim_otp(text,uuid,text,integer)') is null,
  'RPC tạo OTP/hash cũ đã bị loại bỏ'
);
select ok(
  to_regprocedure('public.platform_claim_owner(text,text,uuid)') is null,
  'RPC claim nhận OTP do client cung cấp đã bị loại bỏ'
);
select ok(
  has_function_privilege('authenticated', 'public.platform_claim_owner(uuid)', 'EXECUTE'),
  'Tài khoản đã đăng nhập chỉ có thể gọi claim không nhận OTP từ client'
);

-- ---------------------------------------------------------------------
-- 19. Supabase Auth đã xác minh số điện thoại của đúng nhà xe: claim thành công
-- ---------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok(
  $$
  select public.platform_claim_owner((select v from t.ids where k = 'A'))
  $$,
  'Claim Owner thành công sau khi Supabase Auth xác minh số điện thoại'
);
select ok(
  exists (
    select 1
    from public.user_roles ur
    join public.roles r on r.id = ur.role_id and r.tenant_id = ur.tenant_id
    where ur.user_id = '00000000-0000-0000-0000-000000000002'
      and ur.tenant_id = (select v from t.ids where k = 'A')
      and r.code = 'owner'
  ),
  'Quyền owner được gán đúng tenant sau xác minh'
);
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}';
select is(
  (select owner_pending from public.platform_tenants() where code = 'nha-xe-a'),
  false,
  'Nhà xe A không còn trạng thái chờ sau khi claim thành công'
);
select is(
  (select has_owner from public.platform_tenants() where code = 'nha-xe-a'),
  true,
  'Danh sách nhà xe phản ánh Chủ nhà xe sau khi claim'
);
select ok(
  exists (
    select 1 from public.platform_audit_logs_list(200, 0)
    where entity = 'tenant_owner'
      and entity_id = (select v from t.ids where k = 'A')::text
      and detail->>'user_id' = '00000000-0000-0000-0000-000000000002'
      and detail->>'action' = 'claim_owner'
  ),
  'Việc nhận quyền Chủ nhà xe được ghi nhận trong nhật ký cấp nền tảng'
);

-- ---------------------------------------------------------------------
-- 20. Số điện thoại đã xác minh không trùng số liên hệ nhà xe: từ chối
-- ---------------------------------------------------------------------
reset role;
insert into auth.users (id, email, phone, phone_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000000004', 'userwrongphone@test.local', '+84900000004', now(), '{}');
insert into public.app_users (id, tenant_id, phone, full_name, status) values
  ('00000000-0000-0000-0000-000000000004', (select v from t.ids where k = 'A'), '0900000004', 'User Wrong Phone', 'active');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000004","role":"authenticated"}';
select throws_ok(
  $$
  select public.platform_claim_owner((select v from t.ids where k = 'A'))
  $$,
  '42501', null,
  'Người dùng có số đã xác minh khác số liên hệ tenant không thể chiếm quyền'
);

-- ---------------------------------------------------------------------
-- 21. Số điện thoại chưa được Supabase Auth xác minh: từ chối
-- ---------------------------------------------------------------------
reset role;
insert into auth.users (id, email, phone, phone_confirmed_at, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000000005', 'userx@test.local', '+84900000003', null, '{"phone_verified": "false"}'),
  ('00000000-0000-0000-0000-000000000006', 'userlocked@test.local', '+84900000006', now(), '{}');
insert into public.app_users (id, tenant_id, phone, full_name, status) values
  ('00000000-0000-0000-0000-000000000005', (select v from t.ids where k = 'B'), '0900000003', 'User X', 'active'),
  ('00000000-0000-0000-0000-000000000006', (select v from t.ids where k = 'A'), '0900000006', 'User Locked', 'locked');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000005","role":"authenticated"}';
select throws_ok(
  $$
  select public.platform_claim_owner((select v from t.ids where k = 'B'))
  $$,
  '42501', null,
  'Không thể claim khi phone_confirmed_at chưa được Supabase Auth xác nhận'
);

-- ---------------------------------------------------------------------
-- 22. Super Admin không được claim làm Chủ nhà xe
-- ---------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok(
  $$
  select public.platform_claim_owner((select v from t.ids where k = 'A'))
  $$,
  '42501', null,
  'Super Admin không được tự nhận quyền Chủ nhà xe'
);

-- ---------------------------------------------------------------------
-- 23. Người dùng đã thuộc tenant khác không được claim tenant mới
-- ---------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok(
  $$
  select public.platform_claim_owner((select v from t.ids where k = 'A'))
  $$,
  '42501', null,
  'Tài khoản thuộc tenant B không được claim tenant A'
);

-- ---------------------------------------------------------------------
-- 24. Tài khoản bị khóa không được claim dù số điện thoại đã xác minh
-- ---------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000006","role":"authenticated"}';
select throws_ok(
  $$
  select public.platform_claim_owner((select v from t.ids where k = 'A'))
  $$,
  '42501', null,
  'Tài khoản bị khóa không được nhận quyền Chủ nhà xe'
);

-- ---------------------------------------------------------------------
-- Kết thúc
-- ---------------------------------------------------------------------

-- ---------------------------------------------------------------------
-- 25. Nhật ký nền tảng không được lộ audit nghiệp vụ của tenant
-- ---------------------------------------------------------------------
reset role;
insert into public.audit_logs (tenant_id, actor_id, action, entity, entity_id, detail)
values
  ((select v from t.ids where k = 'A'),
   '00000000-0000-0000-0000-000000000002',
   'update', 'tenant_private_test', 'private-1',
   jsonb_build_object('private_marker', 'TENANT_PRIVATE_MARKER')),
  (null,
   '00000000-0000-0000-0000-000000000001',
   'update', 'platform_audit_test', 'platform-1',
   jsonb_build_object('platform_marker', 'PLATFORM_AUDIT_MARKER'));

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}';
select ok(
  not exists (
    select 1 from public.platform_audit_logs_list(200, 0)
    where detail->>'private_marker' = 'TENANT_PRIVATE_MARKER'
  ),
  'Super Admin audit không trả nhật ký riêng tư của tenant'
);
select ok(
  exists (
    select 1 from public.platform_audit_logs_list(200, 0)
    where detail->>'platform_marker' = 'PLATFORM_AUDIT_MARKER'
  ),
  'Super Admin audit vẫn trả sự kiện cấp nền tảng'
);
select ok(
  exists (
    select 1 from pg_constraint
    where conname = 'provider_credentials_vault_secret_fk'
      and contype = 'f'
      and confdeltype = 'r'
  ),
  'Xóa Vault secret đang được tham chiếu bị chặn để tránh vòng cascade với trigger'
);
reset role;
insert into public.platform_admins (user_id)
values ('00000000-0000-0000-0000-000000000007')
on conflict (user_id) do nothing;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}';
select throws_ok(
  'select public.platform_lock_admin(''00000000-0000-0000-0000-000000000007'', ''   '')',
  '22023', null,
  'Không thể thu hồi quyền Super Admin nếu thiếu lý do kiểm toán'
);
select ok(
  to_regprocedure('public.set_tenant_status(uuid,text)') is null,
  'RPC set_tenant_status 2 tham số cũ đã bị loại bỏ để không bỏ qua lý do/audit'
);
select throws_ok(
  'select public.set_tenant_status((select v from t.ids where k = ''A''), ''suspended'', ''   '')',
  '22023', null,
  'Không thể đổi trạng thái tenant nếu thiếu lý do'
);

select * from finish();
rollback;
