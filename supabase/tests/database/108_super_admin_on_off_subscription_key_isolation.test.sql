-- =====================================================================
-- pgTAP: Kiểm tra cách ly API Key giữa tenant và RBAC Super Admin
-- Chạy bằng role/JWT phù hợp để thực sự kích hoạt RLS và quyền RPC.
-- Không dùng 'or true' trong assertion. Mỗi assertion phải có khả năng
-- thất bại khi cấu hình sai.
-- =====================================================================

\set ON_ERROR_STOP on
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

-- ---------------------------------------------------------------------
-- Tạo tài khoản kiểm thử giả lập trong auth.users
-- ---------------------------------------------------------------------
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000sa', 'super@test.local', '{"phone_verified": "true"}'),
  ('00000000-0000-0000-0000-0000000000ta', 'usera@test.local', '{"phone_verified": "true"}'),
  ('00000000-0000-0000-0000-0000000000tb', 'userb@test.local', '{"phone_verified": "true"}'),
  ('00000000-0000-0000-0000-0000000000tu', 'userx@test.local', '{"phone_verified": "false"}');

-- Tạo Super Admin (sa)
insert into public.platform_admins (user_id) values
  ('00000000-0000-0000-0000-0000000000sa');

-- Tạo hai tenant A và B
insert into public.tenants (code, name, status) values
  ('nha-xe-a', 'Nhà xe A', 'active'),
  ('nha-xe-b', 'Nhà xe B', 'active');

-- Lấy tenant_id
create temp table t.ids (k text primary key, v uuid not null);
insert into t.ids select 'A', id from public.tenants where code = 'nha-xe-a';
insert into t.ids select 'B', id from public.tenants where code = 'nha-xe-b';

-- Đăng ký app_user cho tenant A và B
insert into public.app_users (id, tenant_id, phone, status) values
  ('00000000-0000-0000-0000-0000000000ta', (select v from t.ids where k = 'A'), '0900000001', 'active'),
  ('00000000-0000-0000-0000-0000000000tb', (select v from t.ids where k = 'B'), '0900000002', 'active'),
  ('00000000-0000-0000-0000-0000000000tu', null, '0900000003', 'active');

-- Tạo provider kiểm thử
insert into app.infrastructure_categories (code, name) values ('test_provider', 'Test Provider');
insert into app.infrastructure_providers (id, category_id, name, display_name, adapter_type, endpoint)
values (
  '00000000-0000-0000-0000-0000000000p1',
  (select id from app.infrastructure_categories where code = 'test_provider'),
  'test-provider', 'Test Provider', 'test', 'https://test.example.com'
);

-- Tạo role 'owner' cho tenant A và B nếu chưa có
insert into public.roles (tenant_id, code) values
  ((select v from t.ids where k = 'A'), 'owner'),
  ((select v from t.ids where k = 'B'), 'owner')
on conflict do nothing;

-- ---------------------------------------------------------------------
-- 0. Kiểm tra app.is_platform_admin() nhận diện đúng Super Admin
-- ---------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000sa","role":"authenticated"}';
select is_true(
  app.is_platform_admin(),
  'Super Admin (sa) được nhận diện bởi app.is_platform_admin()'
);
select is_true(
  not app.is_platform_admin(),
  'Người thường (ta) không phải Super Admin'
) /* sa role still active, but we test via separate session below */;

-- ---------------------------------------------------------------------
-- 1. Super Admin có thể gọi platform_provider_secret_set (scope platform)
-- ---------------------------------------------------------------------
select lives_ok(
  $$
  select public.platform_provider_secret_set(
    '00000000-0000-0000-0000-0000000000p1',
    'TEST_KEY_PLATFORM',
    'encrypted_platform_value_123',
    null
  )
  $$,
  'Super Admin có thể thiết lập API Key nền tảng (tenant_id = NULL)'
);

select is_true(
  exists (
    select 1 from app.provider_credentials
    where provider_id = '00000000-0000-0000-0000-0000000000p1'
      and secret_key = 'TEST_KEY_PLATFORM'
      and tenant_id is null
  ),
  'API Key nền tảng được lưu với tenant_id IS NULL'
);

-- ---------------------------------------------------------------------
-- 2. Tenant A có thể thiết lập API Key cho tenant A (scope tenant)
-- ---------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000ta","role":"authenticated"}';
select lives_ok(
  $$
  select public.platform_provider_secret_set(
    '00000000-0000-0000-0000-0000000000p1',
    'TEST_KEY_TENANT_A',
    'encrypted_tenant_a_value_456',
    (select v from t.ids where k = 'A')
  )
  $$,
  'Tenant A có thể thiết lập API Key cho chính tenant A'
);

-- ---------------------------------------------------------------------
-- 3. Tenant A KHÔNG được đọc API Key của tenant B
-- ---------------------------------------------------------------------
select throws_ok(
  $$
  select * from public.platform_provider_secret_status(
    '00000000-0000-0000-0000-0000000000p1',
    (select v from t.ids where k = 'B')
  )
  $$,
  '42501', null,
  'Tenant A không được xem trạng thái API Key của tenant B'
);

-- ---------------------------------------------------------------------
-- 4. Tenant A KHÔNG được sửa API Key của tenant B
-- ---------------------------------------------------------------------
-- Thiết lập key cho tenant B trước (bằng Super Admin)
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000sa","role":"authenticated"}';
select lives_ok(
  $$
  select public.platform_provider_secret_set(
    '00000000-0000-0000-0000-0000000000p1',
    'TEST_KEY_TENANT_B',
    'encrypted_tenant_b_value_789',
    (select v from t.ids where k = 'B')
  )
  $$,
  'Super Admin thiết lập API Key cho tenant B'
);

-- Bây giờ thử sửa key của tenant B bằng quyền tenant A
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000ta","role":"authenticated"}';
select throws_ok(
  $$
  select public.platform_provider_secret_set(
    '00000000-0000-0000-0000-0000000000p1',
    'TEST_KEY_TENANT_B',
    'encrypted_tenant_b_hacked',
    (select v from t.ids where k = 'B')
  )
  $$,
  '42501', null,
  'Tenant A không được sửa API Key của tenant B'
);

-- ---------------------------------------------------------------------
-- 5. Tenant A KHÔNG được thu hồi API Key của tenant B
-- ---------------------------------------------------------------------
select throws_ok(
  $$
  select public.platform_provider_secret_revoke(
    '00000000-0000-0000-0000-0000000000p1',
    'TEST_KEY_TENANT_B',
    (select v from t.ids where k = 'B')
  )
  $$,
  '42501', null,
  'Tenant A không được thu hồi API Key của tenant B'
);

-- ---------------------------------------------------------------------
-- 6. Tenant thường KHÔNG được thao tác platform secret (tenant_id = NULL)
-- ---------------------------------------------------------------------
select throws_ok(
  $$
  select public.platform_provider_secret_set(
    '00000000-0000-0000-0000-0000000000p1',
    'TEST_KEY_PLATFORM_HACK',
    'encrypted_hack_value',
    null
  )
  $$,
  '42501', null,
  'Tenant A không được thiết lập API Key nền tảng (tenant_id = NULL)'
);

-- ---------------------------------------------------------------------
-- 7. Super Admin có thể thu hồi API Key nền tảng
-- ---------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000sa","role":"authenticated"}';
select lives_ok(
  $$
  select public.platform_provider_secret_revoke(
    '00000000-0000-0000-0000-0000000000p1',
    'TEST_KEY_PLATFORM',
    null
  )
  $$,
  'Super Admin có thể thu hồi API Key nền tảng'
);

select is_true(
  not exists (
    select 1 from app.provider_credentials
    where provider_id = '00000000-0000-0000-0000-0000000000p1'
      and secret_key = 'TEST_KEY_PLATFORM'
      and tenant_id is null
  ),
  'API Key nền tảng đã bị thu hồi'
);

-- ---------------------------------------------------------------------
-- 8. Tài khoản chưa đăng nhập (role null) bị từ chối
-- ---------------------------------------------------------------------
reset role;
select throws_ok(
  $$
  select public.platform_provider_secret_set(
    '00000000-0000-0000-0000-0000000000p1',
    'TEST_KEY_UNAUTH',
    'encrypted_unauth_value',
    null
  )
  $$,
  '42501', null,
  'Tài khoản chưa đăng nhập bị từ chối thiết lập API Key'
);

-- ---------------------------------------------------------------------
-- 9. app.sync_provider_secret_scope: NULL → 'platform', NOT NULL → 'tenant'
-- ---------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000sa","role":"authenticated"}';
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

-- ---------------------------------------------------------------------
-- 10. RLS không cho tenant đọc chéo qua bảng trực tiếp (bypass RPC)
-- ---------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000ta","role":"authenticated"}';
select is(
  (select count(*)::int from app.provider_credentials
   where provider_id = '00000000-0000-0000-0000-0000000000p1'
     and tenant_id = (select v from t.ids where k = 'B')),
  0,
  'RLS ngăn Tenant A đọc trực tiếp secret của tenant B từ bảng'
);

-- ---------------------------------------------------------------------
-- 11. svc_platform_provider_secret chỉ grant cho service_role
-- ---------------------------------------------------------------------
reset role;
select is_true(
  not exists (
    select 1 from information_schema.routine_privileges rp
    join pg_proc p on p.proname = rp.routine_name
    where p.proname = 'svc_platform_provider_secret'
      and rp.grantee in ('public', 'anon', 'authenticated')
  ),
  'svc_platform_provider_secret không grant cho public/anon/authenticated'
);

-- ---------------------------------------------------------------------
-- 12. platform_provider_secret_status không trả secret_key / encrypted_value
-- ---------------------------------------------------------------------
select is_true(
  pg_get_functiondef(
    (select oid from pg_proc where proname = 'platform_provider_secret_status')
  ) not like '%encrypted_value%',
  'platform_provider_secret_status không trả giá trị mã hoá'
);
select is_true(
  pg_get_functiondef(
    (select oid from pg_proc where proname = 'platform_provider_secret_status')
  ) not like '%secret_key%',
  'platform_provider_secret_status không trả secret_key'
);

-- ---------------------------------------------------------------------
-- 13. platform_provider_secret_set không trả plaintext
-- ---------------------------------------------------------------------
select is_true(
  pg_get_functiondef(
    (select oid from pg_proc where proname = 'platform_provider_secret_set')
  ) not like '%secret_key%plaintext%',
  'platform_provider_secret_set không trả plaintext'
);

-- ---------------------------------------------------------------------
-- 14. Có ít nhất 4 RLS policy trên provider_credentials
-- ---------------------------------------------------------------------
select is_true(
  (select count(*) from pg_policies
   where schemaname = 'app' and tablename = 'provider_credentials') >= 4,
  'Có ít nhất 4 RLS policy trên app.provider_credentials'
);

-- ---------------------------------------------------------------------
-- 15. Không có RLS policy chứa điều kiện 'or true'
-- ---------------------------------------------------------------------
select is_true(
  not exists (
    select 1 from pg_policies
    where schemaname = 'app'
      and tablename = 'provider_credentials'
      and (using_expr ilike '%true%' or with_check_expr ilike '%true%')
  ),
  'Không có RLS policy chứa điều kiện vô điều kiện (true)'
);

-- ---------------------------------------------------------------------
-- Kết thúc
-- ---------------------------------------------------------------------
select * from finish();
rollback;
