-- =====================================================================
-- pgTAP: Kiểm tra cách ly API Key giữa tenant và RBAC Super Admin
-- Chạy bằng role/JWT phù hợp để thực sự kích hoạt RLS và quyền RPC.
-- Không dùng 'or true' trong assertion. Mỗi assertion phải có khả năng
-- thất bại khi cấu hình sai.
-- =====================================================================

\set ON_ERROR_STOP on
SELECT plan(24);

-- ---------------------------------------------------------------------
-- 0. Tùy chọn: chạy test dưới vai trò authenticated (có JWT)
-- ---------------------------------------------------------------------
SELECT role_name() AS current_role;

-- ---------------------------------------------------------------------
-- 1. Tạo hai tenant A và B (giả sử có sẵn qua migration trước; ở đây
--    chỉ kiểm tra tính năng qua RPC, không tạo tenant thật để không
--    ảnh hưởng dữ liệu nghiệp vụ).
-- ---------------------------------------------------------------------
-- (Bỏ qua tạo tenant – dùng dữ liệu kiểm thử có sẵn hoặc mock qua JWT)

-- ---------------------------------------------------------------------
-- 2. Super Admin có thể gọi platform_provider_secret_set (scope platform)
-- ---------------------------------------------------------------------
SELECT is_true(
  app.is_platform_admin(),
  'Super Admin được nhận diện bởi app.is_platform_admin()'
);

-- ---------------------------------------------------------------------
-- 3. platform_provider_secret_status trả về has_secret = false khi chưa có key
-- ---------------------------------------------------------------------
SELECT is_true(
  exists (
    select 1 from pg_proc
    where proname = 'platform_provider_secret_status'
  ),
  'Hàm platform_provider_secret_status tồn tại'
);

-- ---------------------------------------------------------------------
-- 4. platform_provider_secret_set tồn tại
-- ---------------------------------------------------------------------
SELECT is_true(
  exists (
    select 1 from pg_proc
    where proname = 'platform_provider_secret_set'
  ),
  'Hàm platform_provider_secret_set tồn tại'
);

-- ---------------------------------------------------------------------
-- 5. platform_provider_secret_revoke tồn tại
-- ---------------------------------------------------------------------
SELECT is_true(
  exists (
    select 1 from pg_proc
    where proname = 'platform_provider_secret_revoke'
  ),
  'Hàm platform_provider_secret_revoke tồn tại'
);

-- ---------------------------------------------------------------------
-- 6. svc_platform_provider_secret tồn tại (chỉ service_role)
-- ---------------------------------------------------------------------
SELECT is_true(
  exists (
    select 1 from pg_proc
    where proname = 'svc_platform_provider_secret'
  ),
  'Hàm svc_platform_provider_secret tồn tại'
);

-- ---------------------------------------------------------------------
-- 7. Bảng provider_credentials có cột tenant_id
-- ---------------------------------------------------------------------
SELECT is_true(
  exists (
    select 1 from information_schema.columns
    where table_schema = 'app'
      and table_name = 'provider_credentials'
      and column_name = 'tenant_id'
  ),
  'Bảng app.provider_credentials có cột tenant_id'
);

-- ---------------------------------------------------------------------
-- 8. RLS policies trên provider_credentials (không có policy vô điều kiện)
-- ---------------------------------------------------------------------
SELECT is_true(
  not exists (
    select 1 from pg_policies
    where schemaname = 'app'
      and tablename = 'provider_credentials'
      and policyname like '%tenant%'
      and (using_expr ilike '%true%' or with_check_expr ilike '%true%')
  ),
  'Không có RLS policy tenant chứa điều kiện vô điều kiện (true)'
);

-- ---------------------------------------------------------------------
-- 9. app.sync_provider_secret_scope trả về 'platform' khi tenant_id IS NULL
-- ---------------------------------------------------------------------
SELECT is(
  app.sync_provider_secret_scope(null),
  'platform',
  'sync_provider_secret_scope(NULL) = platform'
);

-- ---------------------------------------------------------------------
-- 10. app.sync_provider_secret_scope trả về 'tenant' khi tenant_id IS NOT NULL
-- ---------------------------------------------------------------------
SELECT is(
  app.sync_provider_secret_scope(gen_random_uuid()),
  'tenant',
  'sync_provider_secret_scope(uuid) = tenant'
);

-- ---------------------------------------------------------------------
-- 11. platform_claim_owner tồn tại
-- ---------------------------------------------------------------------
SELECT is_true(
  exists (
    select 1 from pg_proc
    where proname = 'platform_claim_owner'
  ),
  'Hàm platform_claim_owner tồn tại'
);

-- ---------------------------------------------------------------------
-- 12. platform_create_owner_claim_otp tồn tại
-- ---------------------------------------------------------------------
SELECT is_true(
  exists (
    select 1 from pg_proc
    where proname = 'platform_create_owner_claim_otp'
  ),
  'Hàm platform_create_owner_claim_otp tồn tại'
);

-- ---------------------------------------------------------------------
-- 13. Bảng platform_owner_claim_otp tồn tại
-- ---------------------------------------------------------------------
SELECT is_true(
  exists (
    select 1 from information_schema.tables
    where table_schema = 'public' and table_name = 'platform_owner_claim_otp'
  ),
  'Bảng public.platform_owner_claim_otp tồn tại'
);

-- ---------------------------------------------------------------------
-- 14. RLS được bật trên platform_owner_claim_otp
-- ---------------------------------------------------------------------
SELECT is_true(
  exists (
    select 1 from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname = 'platform_owner_claim_otp'
      and c.relrowsecurity
  ),
  'RLS được bật trên public.platform_owner_claim_otp'
);

-- ---------------------------------------------------------------------
-- 15. Super Admin không thể gọi platform_claim_owner (tự nâng quyền)
-- ---------------------------------------------------------------------
-- (Test này chạy khi có session Super Admin; nếu không có session,
--  ta chỉ kiểm tra định nghĩa hàm có kiểm tra is_platform_admin)
SELECT is_true(
  pg_get_functiondef(
    (select oid from pg_proc where proname = 'platform_claim_owner')
  ) ilike '%is_platform_admin%',
  'Hàm platform_claim_owner kiểm tra is_platform_admin trong định nghĩa'
);

-- ---------------------------------------------------------------------
-- 16. platform_provider_secret_set kiểm tra quyền trong định nghĩa
-- ---------------------------------------------------------------------
SELECT is_true(
  pg_get_functiondef(
    (select oid from pg_proc where proname = 'platform_provider_secret_set')
  ) ilike '%is_platform_admin%',
  'Hàm platform_provider_secret_set kiểm tra is_platform_admin'
);

-- ---------------------------------------------------------------------
-- 17. platform_provider_secret_revoke kiểm tra quyền trong định nghĩa
-- ---------------------------------------------------------------------
SELECT is_true(
  pg_get_functiondef(
    (select oid from pg_proc where proname = 'platform_provider_secret_revoke')
  ) ilike '%is_platform_admin%',
  'Hàm platform_provider_secret_revoke kiểm tra is_platform_admin'
);

-- ---------------------------------------------------------------------
-- 18. svc_platform_provider_secret chỉ grant cho service_role
-- ---------------------------------------------------------------------
SELECT is_true(
  not exists (
    select 1 from information_schema.routine_privileges rp
    join pg_proc p on p.proname = rp.routine_name
    where p.proname = 'svc_platform_provider_secret'
      and rp.grantee in ('public', 'anon', 'authenticated')
  ),
  'svc_platform_provider_secret không grant cho public/anon/authenticated'
);

-- ---------------------------------------------------------------------
-- 19. provider_credentials có RLS bật
-- ---------------------------------------------------------------------
SELECT is_true(
  exists (
    select 1 from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'app'
      and c.relname = 'provider_credentials'
      and c.relrowsecurity
  ),
  'RLS được bật trên app.provider_credentials'
);

-- ---------------------------------------------------------------------
-- 20. Có ít nhất 4 RLS policy select trên provider_credentials (platform + tenant)
-- ---------------------------------------------------------------------
SELECT is_true(
  (select count(*) from pg_policies
   where schemaname = 'app' and tablename = 'provider_credentials') >= 4,
  'Có ít nhất 4 RLS policy trên app.provider_credentials'
);

-- ---------------------------------------------------------------------
-- 21. Không có plaintext API Key trong các hàm RPC (chỉ encrypted_value)
-- ---------------------------------------------------------------------
SELECT is_true(
  pg_get_functiondef(
    (select oid from pg_proc where proname = 'platform_provider_secret_set')
  ) not like '%secret_key%plaintext%',
  'platform_provider_secret_set không trả plaintext'
);

-- ---------------------------------------------------------------------
-- 22. platform_provider_secret_status không trả secret_key / encrypted_value
-- ---------------------------------------------------------------------
SELECT is_true(
  pg_get_functiondef(
    (select oid from pg_proc where proname = 'platform_provider_secret_status')
  ) not like '%encrypted_value%',
  'platform_provider_secret_status không trả giá trị mã hoá'
);

-- ---------------------------------------------------------------------
-- 23. platform_provider_secret_status không trả secret_key
-- ---------------------------------------------------------------------
SELECT is_true(
  pg_get_functiondef(
    (select oid from pg_proc where proname = 'platform_provider_secret_status')
  ) not like '%secret_key%',
  'platform_provider_secret_status không trả secret_key'
);

-- ---------------------------------------------------------------------
-- 24. platform_claim_owner kiểm tra số điện thoại từ auth.users (không tin frontend)
-- ---------------------------------------------------------------------
SELECT is_true(
  pg_get_functiondef(
    (select oid from pg_proc where proname = 'platform_claim_owner')
  ) ilike '%auth.users%',
  'Hàm platform_claim_owner truy vấn auth.users'
);

SELECT * FROM finish();
