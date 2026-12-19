-- =====================================================================
-- Super Admin: ranh giới RLS/RBAC + OTP Chủ nhà xe + API Key Vault (Mục 18, 22, 23, 24)
-- Chứng minh ở DATABASE (không phải ẩn menu):
--  1. Super Admin không SELECT/INSERT/UPDATE/DELETE dữ liệu nghiệp vụ của tenant nào,
--     kể cả khi JWT claims tự khai tenant_id.
--  2. Chủ nhà xe / nhân viên tenant A không thấy dữ liệu tenant B.
--  3. Không đủ quyền → không gọi được RPC quản trị nền tảng.
--  4. OTP: đúng mã mới nhận vai trò Chủ nhà xe; sai/hết hạn/quá 5 lần bị chặn;
--     số điện thoại trùng bị từ chối; Super Admin không thể gán owner trực tiếp.
--  5. API Key: chỉ lưu Vault; metadata masked; không trả plaintext cho client;
--     thêm key không tự bật provider; revoke xóa secret.
-- =====================================================================
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

-- Fixture: 1 Super Admin (a1), chủ/nhân viên A (b1, b3), chủ B (c1 cũ), người được mời (d1, d2).
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'p@test.local'),
  ('00000000-0000-0000-0000-0000000000b1', 'ua@test.local'),
  ('00000000-0000-0000-0000-0000000000b3', 'bv@test.local'),
  ('00000000-0000-0000-0000-0000000000c1', 'ub@test.local'),
  ('00000000-0000-0000-0000-0000000000d1', 'moi1@test.local'),
  ('00000000-0000-0000-0000-0000000000d2', 'moi2@test.local');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select lives_ok($$ select public.bootstrap_platform_admin() $$, 'Khởi tạo Super Admin');
select lives_ok($$ select public.create_tenant('nha-xe-a', 'Nhà xe A') $$, 'Tạo nhà xe A');
select lives_ok($$ select public.create_tenant('nha-xe-b', 'Nhà xe B') $$, 'Tạo nhà xe B');
select lives_ok($$ select public.create_tenant('nha-xe-c', 'Nhà xe C') $$, 'Tạo nhà xe C (chưa có chủ)');
reset role;
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b1', (select id from public.tenants where code = 'nha-xe-a'), '0900000001', 'Chủ A', 'owner') $$, 'Chủ A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b3', (select id from public.tenants where code = 'nha-xe-a'), '0900000004', 'Bán vé A', 'seller') $$, 'Nhân viên A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000c1', (select id from public.tenants where code = 'nha-xe-b'), '0900000003', 'Chủ B', 'owner') $$, 'Chủ B');

-- Dữ liệu nghiệp vụ thật của từng nhà xe (nạp trực tiếp như dữ liệu đã có trong hệ thống;
-- bảng customers chỉ có policy SELECT — đúng như thiết kế ghi qua RPC/Edge của ứng dụng).
reset role;
select lives_ok($$
  insert into public.customers (tenant_id, phone, name)
  values ((select id from public.tenants where code = 'nha-xe-a'), '0911000011', 'Khách A1')
$$, 'Dữ liệu khách hàng nhà xe A');
select lives_ok($$
  insert into public.customers (tenant_id, phone, name)
  values ((select id from public.tenants where code = 'nha-xe-b'), '0911000022', 'Khách B1')
$$, 'Dữ liệu khách hàng nhà xe B');

-- ================= 1. Super Admin KHÔNG đọc dữ liệu nghiệp vụ =================
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select is((select count(*)::int from public.customers), 0, 'Super Admin không đọc khách hàng của nhà xe');
select is((select count(*)::int from public.vehicles), 0, 'Super Admin không đọc phương tiện');
select is((select count(*)::int from public.bookings), 0, 'Super Admin không đọc vé');
select is((select count(*)::int from public.shipments), 0, 'Super Admin không đọc bưu kiện');
select is((select count(*)::int from public.staff_members), 0, 'Super Admin không đọc nhân sự');
select is((select count(*)::int from public.app_users), 0, 'Super Admin không đọc tài khoản nhà xe');

-- Tự khai tenant_id trong JWT claims cũng không giúp đọc được (RLS đọc app_users, không tin claims).
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated","tenant_id":"00000000-0000-0000-0000-0000000000e1"}';
select is((select count(*)::int from public.customers), 0,
  'JWT claims tự khai tenant_id không mở được dữ liệu nghiệp vụ');

-- Không INSERT/UPDATE/DELETE dữ liệu nghiệp vụ.
select throws_ok(
  $$ insert into public.customers (tenant_id, phone, name) values (app.current_tenant_id(), '0999000001', 'X') $$,
  '42501', null, 'Super Admin không thêm được dữ liệu nghiệp vụ');
select throws_ok(
  $$ update public.customers set name = 'X' $$,
  '42501', null, 'Super Admin không sửa được dữ liệu nghiệp vụ');
select throws_ok(
  $$ delete from public.customers $$,
  '42501', null, 'Super Admin không xóa được dữ liệu nghiệp vụ');

-- RPC nền tảng chỉ trả metadata: không có cột chủ sở hữu/số điện thoại.
select has_column('public', 'platform_admins', 'user_id', 'platform_admins chỉ chứa user_id');
select is((select count(*)::int from public.platform_tenants()), 3,
  'platform_tenants trả đúng metadata các nhà xe');

-- ================= 2. Tenant A / Tenant B cách ly 2 chiều =================
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select is((select count(*)::int from public.customers), 1, 'Chủ A thấy đúng 1 khách của mình');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b3","role":"authenticated"}';
select is((select count(*)::int from public.customers), 1, 'Nhân viên A thấy dữ liệu nhà xe mình');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}';
select is((select count(*)::int from public.customers), 1, 'Chủ B thấy đúng 1 khách của mình');
select is((select count(*)::int from public.customers where name = 'Khách A1'), 0, 'Chủ B không thấy khách nhà xe A');

-- ================= 3. RBAC: không đủ quyền không gọi được API nền tảng =================
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select throws_ok($$ select * from public.platform_tenants() $$, '42501', null, 'Chủ nhà xe không gọi được danh sách nhà xe');
select throws_ok($$ select * from public.platform_audit_list() $$, '42501', null, 'Chủ nhà xe không đọc được audit nền tảng');
select throws_ok(
  $$ select public.platform_invite_owner((select id from public.tenants where code = 'nha-xe-b'), '0900000099') $$,
  '42501', null, 'Chủ nhà xe không mời được chủ nhà xe khác');
select throws_ok(
  $$ select public.platform_provider_secret_set((select p.id from app.infrastructure_providers p limit 1), 'AIzaABCDEFGHIJKLMNOPQRSTUVWXYZabcdefgh', 'platform') $$,
  '42501', null, 'Chủ nhà xe không đặt được API key nền tảng');
select throws_ok(
  $$ select public.svc_platform_provider_secret(null::uuid) $$,
  '42501', null, 'Đường đọc secret service-only không gọi được bằng tài khoản thường');
select throws_ok(
  $$ select public.bootstrap_platform_admin() $$,
  '42501', null, 'Không tự thêm được Super Admin khi hệ thống đã khởi tạo');
reset role;

-- Super Admin gạt ON/OFF nhà xe: bắt buộc lý do khi OFF (Mục 24) + có audit.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select throws_ok(
  $$ select public.set_tenant_status((select id from public.tenants where code = 'nha-xe-b'), 'suspended', null) $$,
  '22023', null, 'Tạm ngưng nhà xe phải ghi lý do');
select lives_ok(
  $$ select public.set_tenant_status((select id from public.tenants where code = 'nha-xe-b'), 'suspended', 'Vi phạm điều khoản dịch vụ') $$,
  'Tạm ngưng nhà xe kèm lý do');
select is((select status from public.tenants where code = 'nha-xe-b'), 'suspended', 'Trạng thái nhà xe đổi đúng');
select lives_ok(
  $$ select public.set_tenant_status((select id from public.tenants where code = 'nha-xe-b'), 'active', null) $$,
  'Kích hoạt lại không cần lý do');
reset role;
select is((select count(*)::int from app.platform_audit_logs where action = 'tenant_status_change'),
          2, 'Mỗi lần đổi trạng thái có một dòng audit');

-- ================= 4. OTP xác minh Chủ nhà xe =================
-- Lời mời: Super Admin tạo, nhận mã OTP một lần.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
create temporary table test_invite_otp (otp text);
grant insert, select, update on test_invite_otp to authenticated;
select lives_ok($$
  insert into test_invite_otp (otp)
  select (public.platform_invite_owner((select id from public.tenants where code = 'nha-xe-c'), '0900000009'))->>'otp_once'
$$, 'Super Admin mời Chủ nhà xe C và nhận mã OTP một lần');
select is(length((select otp from test_invite_otp)), 6, 'Mã OTP dài 6 số');
select throws_ok($$
  select public.platform_invite_owner((select id from public.tenants where code = 'nha-xe-c'), '0900000009')
$$, '22023', null, 'Gửi lại mã trong 60 giây bị chặn (chống dò mã)');
-- Số điện thoại đã là chủ nhà xe A → không mời cho nhà xe C.
select throws_ok($$
  select public.platform_invite_owner((select id from public.tenants where code = 'nha-xe-c'), '0900000001')
$$, '23505', null, 'Số điện thoại đã dùng cho nhà xe khác bị từ chối');
reset role;

-- Người được mời nhập SAI mã: mỗi lần bị từ chối và bị đếm (bộ đếm giữ vĩnh viễn chống dò mã).
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated"}';
select is((public.platform_claim_owner('nha-xe-c', '0900000009', '000001', 'Chủ C'))->>'ok'),
  'false', 'Sai mã lần 1 bị từ chối');
select is((public.platform_claim_owner('nha-xe-c', '0900000009', '000002', 'Chủ C'))->>'attempts_left'),
  '3', 'Sai mã lần 2 còn 3 lần thử');
select is((public.platform_claim_owner('nha-xe-c', '0900000009', '000003', 'Chủ C'))->>'attempts_left'),
  '2', 'Sai mã lần 3 còn 2 lần thử');
select is((public.platform_claim_owner('nha-xe-c', '0900000009', '000004', 'Chủ C'))->>'attempts_left'),
  '1', 'Sai mã lần 4 còn 1 lần thử');
select is((public.platform_claim_owner('nha-xe-c', '0900000009', '000005', 'Chủ C'))->>'attempts_left'),
  '0', 'Sai mã lần 5 hết lượt thử');
-- Dù bây giờ nhập ĐÚNG mã cũng bị khóa (đã vượt giới hạn thử).
select throws_ok($$ select public.platform_claim_owner('nha-xe-c', '0900000009', (select otp from test_invite_otp), 'Chủ C') $$,
  '42501', null, 'Quá 5 lần sai bị khóa kể cả khi nhập đúng');
-- Super Admin không thể tự xác minh thay: chính Super Admin không gọi được claim (mục 22.2).
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select throws_ok($$ select public.platform_claim_owner('nha-xe-c', '0900000009', (select otp from test_invite_otp), 'X') $$,
  '42501', null, 'Super Admin không thể tự nhận vai trò Chủ nhà xe');
reset role;
-- Mời lại (mở khóa bằng quy trình: tạo lời mời mới) → OTP mới.
select lives_ok($$
  update app.platform_owner_invites set last_sent_at = null
  where tenant_id = (select id from public.tenants where code = 'nha-xe-c') and phone = '0900000009'
$$, 'Quản trị cho phép gửi lại (mô phỏng hết thời gian chờ)');
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select lives_ok($$
  update test_invite_otp set otp = (public.platform_invite_owner((select id from public.tenants where code = 'nha-xe-c'), '0900000009'))->>'otp_once'
$$, 'Gửi lại mã OTP mới');
reset role;

-- Hết hạn mã: kéo thời hạn về quá khứ → chặn.
select lives_ok($$
  update app.platform_owner_invites set otp_expires_at = now() - interval '1 minute'
  where tenant_id = (select id from public.tenants where code = 'nha-xe-c') and phone = '0900000009'
$$, 'Mô phỏng mã hết hạn');
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated"}';
select throws_ok($$ select public.platform_claim_owner('nha-xe-c', '0900000009', (select otp from test_invite_otp), 'Chủ C') $$,
  '42501', null, 'Mã hết hạn bị chặn');
reset role;
select lives_ok($$
  update app.platform_owner_invites set otp_expires_at = now() + interval '10 minutes', otp_attempts = 0
  where tenant_id = (select id from public.tenants where code = 'nha-xe-c') and phone = '0900000009'
$$, 'Cấp mã hiệu lực trở lại');
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated"}';
select lives_ok($$
  select public.platform_claim_owner('nha-xe-c', '0900000009', (select otp from test_invite_otp), 'Chủ Nhà Xe C')
$$, 'Nhập đúng OTP → nhận vai trò Chủ nhà xe');
select is((select count(*)::int from public.app_users where id = '00000000-0000-0000-0000-0000000000d1'),
          1, 'Tài khoản người được mời gắn vào đúng nhà xe');
select ok(exists (
  select 1 from public.user_roles ur
  join public.roles r on r.id = ur.role_id and r.code = 'owner'
  where ur.user_id = '00000000-0000-0000-0000-0000000000d1'
    and ur.tenant_id = (select id from public.tenants where code = 'nha-xe-c')
), 'Vai trò Chủ nhà xe được cấp cho đúng nhà xe');
select throws_ok($$ select public.platform_claim_owner('nha-xe-c', '0900000009', (select otp from test_invite_otp), 'Lần hai') $$,
  '23505', null, 'Nhà xe đã có chủ → không nhận chủ thứ hai');
reset role;
select is((select status from app.platform_owner_invites
           where tenant_id = (select id from public.tenants where code = 'nha-xe-c') and phone = '0900000009'),
          'verified', 'Lời mời chuyển trạng thái verified');
select is((select count(*)::int from app.platform_audit_logs where action = 'owner_claim_verified'),
          1, 'Xác minh chủ nhà xe có audit');
select is((select count(*)::int from app.platform_audit_logs where action = 'owner_claim_failed'),
          5, 'Mỗi lần nhập sai OTP có một dòng audit (không bị rollback); không lưu mã thử');
select ok(not exists (
  select 1 from app.platform_audit_logs
  where action in ('owner_invite_created', 'owner_claim_verified', 'owner_claim_failed')
    and detail::text like '%' || (select otp from test_invite_otp) || '%'
), 'Audit không chứa mã OTP');

-- ================= 5. API Key nền tảng trong Vault =================
reset role;
select lives_ok($$
  insert into app.infrastructure_categories (id, code, name, is_active)
  values ('00000000-0000-0000-0000-0000000000f1', 'ai', 'Nhà cung cấp AI', true)
  on conflict (code) do nothing
$$, 'Tạo danh mục hạ tầng');
select lives_ok($$
  insert into app.infrastructure_providers (id, category_id, name, display_name, adapter_type, is_active)
  values ('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-0000000000f1',
          'gemini', 'Google Gemini', 'gemini', false)
  on conflict do nothing
$$, 'Tạo provider Gemini đang OFF');
select lives_ok($$
  insert into app.infrastructure_providers (id, category_id, name, display_name, adapter_type, is_active)
  values ('00000000-0000-0000-0000-0000000000f3', '00000000-0000-0000-0000-0000000000f1',
          'test-other', 'Provider khác', 'generic', true)
  on conflict do nothing
$$, 'Tạo provider khác');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select throws_ok(
  $$ select public.platform_provider_secret_set('00000000-0000-0000-0000-0000000000f2', 'khong-dung-dinh-dang', 'platform') $$,
  '22023', null, 'Gemini key sai định dạng bị từ chối');
select lives_ok(
  $$ select public.platform_provider_secret_set('00000000-0000-0000-0000-0000000000f2', 'AIzaABCDEFGHIJKLMNOPQRSTUVWXYZabcdefgh', 'platform') $$,
  'Lưu được Gemini key vào Vault');
reset role;
select is((select is_active from app.infrastructure_providers where id = '00000000-0000-0000-0000-0000000000f2'),
          false, 'Thêm key KHÔNG tự bật provider (Mục 23.3)');
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
create temporary table test_secret_status (j jsonb);
grant insert, select on test_secret_status to authenticated;
select lives_ok($$
  insert into test_secret_status (j)
  select public.platform_provider_secret_status('00000000-0000-0000-0000-0000000000f2')
$$, 'Xem trạng thái key');
select is(((select j from test_secret_status)->>'has_key'), 'true', 'Key đã lưu');
select is(((select j from test_secret_status)->>'masked'), '••••efgh', 'Chỉ trả dạng che (4 ký tự cuối)');
select ok(((select j from test_secret_status)::text not like '%AIza%'),
  'Trạng thái không chứa plaintext key');
reset role;
select ok(exists (
  select 1 from vault.secrets
  where name = 'tms-platform-00000000-0000-0000-0000-0000000000f2'
), 'Secret nằm trong Supabase Vault');
select ok(not exists (
  select 1 from app.platform_audit_logs
  where action = 'provider_secret_set' and detail::text like '%AIza%'
), 'Audit không lưu key gốc');
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select lives_ok(
  $$ select public.platform_provider_secret_record_test('00000000-0000-0000-0000-0000000000f2', 'ok', 'GET models 200 (12 ms)') $$,
  'Ghi kết quả kiểm tra kết nối');
select lives_ok(
  $$ select public.platform_provider_secret_revoke('00000000-0000-0000-0000-0000000000f2') $$,
  'Thu hồi key');
reset role;
select ok(not exists (
  select 1 from vault.secrets
  where name = 'tms-platform-00000000-0000-0000-0000-0000000000f2'
), 'Thu hồi xóa secret trong Vault');

-- Service nội bộ đọc được plaintext (đường runtime), tài khoản thường thì không.
set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
select is((select public.svc_platform_provider_secret('00000000-0000-0000-0000-0000000000f2') is null),
          true, 'Sau thu hồi service đọc secret trả rỗng');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select lives_ok(
  $$ select public.platform_provider_secret_set('00000000-0000-0000-0000-0000000000f3', 'AIzaABCDEFGHIJKLMNOPQRSTUVWXYZabcdefgh', 'platform') $$,
  'Lưu key cho provider thứ hai');
select lives_ok(
  $$ select public.platform_provider_secret_record_test('00000000-0000-0000-0000-0000000000f3', 'ok', 'GET models 200 (12 ms)') $$,
  'Ghi kết quả kiểm tra kết nối cho provider thứ hai');
reset role;
set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
select is((select public.svc_platform_provider_secret('00000000-0000-0000-0000-0000000000f3') is not null),
          true, 'Service nội bộ đọc được plaintext key cho runtime');

-- ================= 6. Audit nền tảng chỉ đọc được qua RPC có quyền =================
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select is((select count(*)::int from public.platform_audit_list(50)) >= 5, true,
  'Super Admin đọc được audit nền tảng qua RPC');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select throws_ok($$ select * from public.platform_audit_list() $$, '42501', null, 'Tenant không đọc audit nền tảng (nhắc lại)');

select * from finish();
rollback;
