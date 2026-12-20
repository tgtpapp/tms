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
  ('00000000-0000-0000-0000-000000000001', 'super@test.local', null, null, '{"phone_verified": "true"}'),
  ('00000000-0000-0000-0000-000000000002', 'usera@test.local', '0900000001', now(), '{"phone_verified": "true"}'),
  ('00000000-0000-0000-0000-000000000003', 'userb@test.local', '0900000002', now(), '{"phone_verified": "true"}');

-- Tạo Super Admin (sa)
insert into public.platform_admins (user_id) values
  ('00000000-0000-0000-0000-000000000001');

-- Tạo hai tenant A và B
insert into public.tenants (code, name, status) values
  ('nha-xe-a', 'Nhà xe A', 'active'),
  ('nha-xe-b', 'Nhà xe B', 'active');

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
-- Không set request.jwt.claims -> auth.uid() = null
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
select is(
  (select count(*)::int from app.provider_credentials
   where provider_id = '00000000-0000-0000-0000-000000000004'
     and tenant_id = (select v from t.ids where k = 'B')),
  0,
  'RLS ngăn Tenant A đọc trực tiếp secret của tenant B từ bảng'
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
      and (using_expr ilike '%true%' or with_check_expr ilike '%true%')
  ),
  'Không có RLS policy chứa điều kiện vô điều kiện (true)'
);

-- ---------------------------------------------------------------------
-- 18. OTP: tạo OTP cho phiên claim (đúng tài khoản, đúng số điện thoại)
-- ---------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok(
  $$
  select public.platform_create_owner_claim_otp(
    '0900000001',
    (select v from t.ids where k = 'A'),
    crypt('123456', gen_salt('bf')),
    300
  )
  $$,
  'Tạo OTP thành công cho tài khoản đã xác minh số điện thoại'
);

-- ---------------------------------------------------------------------
-- 19. OTP: claim_owner với OTP đúng, đúng tài khoản
-- ---------------------------------------------------------------------
select lives_ok(
  $$
  select public.platform_claim_owner(
    '0900000001',
    '123456',
    (select v from t.ids where k = 'A')
  )
  $$,
  'Claim Owner thành công: OTP đúng, đúng tài khoản'
);

-- ---------------------------------------------------------------------
-- 20. OTP: claim_owner với OTP của User A nhưng phiên đăng nhập là User B (chéo tenant)
-- ---------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok(
  $$
  select public.platform_claim_owner(
    '0900000001',
    '123456',
    (select v from t.ids where k = 'A')
  )
  $$,
  '42501', null,
  'User B cố dùng OTP của User A: số điện thoại không khớp với phiên đang đăng nhập, bị từ chối'
);

-- ---------------------------------------------------------------------
-- 21. OTP: số điện thoại chưa xác minh
-- ---------------------------------------------------------------------
-- Tạo user chưa xác minh số điện thoại
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000000005', 'userx@test.local', '0900000003', null, '{"phone_verified": "false"}');
insert into public.app_users (id, tenant_id, phone, full_name, status) values
  ('00000000-0000-0000-0000-000000000005', null, '0900000003', 'User X', 'active');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000005","role":"authenticated"}';
select throws_ok(
  $$
  select public.platform_create_owner_claim_otp(
    '0900000003',
    (select v from t.ids where k = 'A'),
    crypt('123456', gen_salt('bf')),
    300
  )
  $$,
  '42501', null,
  'Số điện thoại chưa xác minh: không được tạo OTP claim'
);

-- ---------------------------------------------------------------------
-- 22. OTP: OTP hết hạn
-- ---------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000002","role":"authenticated"}';
select lives_ok(
  $$
  select public.platform_create_owner_claim_otp(
    '0900000001',
    (select v from t.ids where k = 'A'),
    crypt('654321', gen_salt('bf')),
    -1
  )
  $$,
  'Tạo OTP hết hạn ngay lập tức (expires_in_seconds = -1)'
);
select throws_ok(
  $$
  select public.platform_claim_owner(
    '0900000001',
    '654321',
    (select v from t.ids where k = 'A')
  )
  $$,
  '42501', null,
  'OTP hết hạn: không được claim owner'
);

-- ---------------------------------------------------------------------
-- 23. OTP: OTP nhập sai quá giới hạn attempts
-- ---------------------------------------------------------------------
select lives_ok(
  $$
  select public.platform_create_owner_claim_otp(
    '0900000001',
    (select v from t.ids where k = 'A'),
    crypt('000000', gen_salt('bf')),
    300
  )
  $$,
  'Tạo OTP mới để kiểm tra giới hạn attempts'
);
select throws_ok(
  $$
  select public.platform_claim_owner(
    '0900000001',
    'wrong_otp',
    (select v from t.ids where k = 'A')
  )
  $$,
  '42501', null,
  'OTP sai lần 1: tăng attempts'
);
select throws_ok(
  $$
  select public.platform_claim_owner(
    '0900000001',
    'wrong_otp',
    (select v from t.ids where k = 'A')
  )
  $$,
  '42501', null,
  'OTP sai lần 2: tăng attempts'
);
select throws_ok(
  $$
  select public.platform_claim_owner(
    '0900000001',
    'wrong_otp',
    (select v from t.ids where k = 'A')
  )
  $$,
  '42501', null,
  'OTP sai lần 3: tăng attempts'
);
select throws_ok(
  $$
  select public.platform_claim_owner(
    '0900000001',
    'wrong_otp',
    (select v from t.ids where k = 'A')
  )
  $$,
  '42501', null,
  'OTP sai lần 4: tăng attempts'
);
select throws_ok(
  $$
  select public.platform_claim_owner(
    '0900000001',
    'wrong_otp',
    (select v from t.ids where k = 'A')
  )
  $$,
  '42501', null,
  'OTP sai lần 5: vượt quá giới hạn attempts, bị từ chối'
);

-- ---------------------------------------------------------------------
-- 24. OTP: tenant đã có Chủ nhà xe (không cho claim thêm)
-- ---------------------------------------------------------------------
-- Tenant A đã có Chủ nhà xe (user ta đã claim ở test 19)
-- Tạo user mới thuộc tenant B, thử claim làm Chủ cho tenant A
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-000000000003","role":"authenticated"}';
select throws_ok(
  $$
  select public.platform_claim_owner(
    '0900000002',
    'any_otp',
    (select v from t.ids where k = 'A')
  )
  $$,
  '42501', null,
  'Tenant đã có Chủ nhà xe: không cho tài khoản khác claim thêm'
);

-- ---------------------------------------------------------------------
-- Kết thúc
-- ---------------------------------------------------------------------
rollback;
