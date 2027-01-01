-- =====================================================================
-- pgTAP: Cấp phát AI của Super Admin (SA04/SA05) — một nguồn cấu hình duy nhất
-- từ danh mục provider/model tới runtime của từng nhà xe.
-- Bao phủ 10 ca bắt buộc:
--   1. Thêm/sửa/xoá/tắt provider    6. Cấp/thu hồi model cho nhà xe
--   2. Thêm/sửa/bật/tắt model       7. Nhà xe A không đọc được khóa của B
--   3. Kiểm tra kết nối             8. Dự phòng theo thứ tự ưu tiên
--   4. Nhà xe chỉ dùng model được cấp   9. Hết hạn mức không gọi vượt
--   5. Provider lỗi không làm sập      10. Phục hồi sau khi provider trở lại
-- Không dùng 'or true' trong assertion: mỗi câu đều có thể thất bại khi cấu hình sai.
-- =====================================================================
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

create schema t;
create table t.ids (k text primary key, v uuid not null);
grant usage on schema t to authenticated, service_role;
grant select on t.ids to authenticated, service_role;
grant insert on t.ids to service_role;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000e0001', 'ai-super@test.local'),
  ('00000000-0000-0000-0000-0000000e0002', 'ai-owner-a@test.local'),
  ('00000000-0000-0000-0000-0000000e0003', 'ai-owner-b@test.local'),
  ('00000000-0000-0000-0000-0000000e0004', 'ai-user-a@test.local');

-- ---------------------------------------------------------------------
-- Chuẩn bị: Super Admin + hai nhà xe, mỗi nhà xe một khóa Gemini riêng
-- ---------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000e0001","role":"authenticated"}';
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000e0001';
select lives_ok($$ select public.bootstrap_platform_admin() $$, 'Khởi tạo Super Admin cho kiểm thử cấp phát AI');
select lives_ok($$ select public.create_tenant('nha-xe-ai-a', 'Nhà xe AI A') $$, 'Tạo nhà xe AI A');
select lives_ok($$ select public.create_tenant('nha-xe-ai-b', 'Nhà xe AI B') $$, 'Tạo nhà xe AI B');
reset role;
insert into t.ids select 'A', id from public.tenants where code = 'nha-xe-ai-a';
insert into t.ids select 'B', id from public.tenants where code = 'nha-xe-ai-b';
select is((select count(*)::int from t.ids), 2, 'Ánh xạ đủ hai nhà xe kiểm thử');

-- Khởi tạo Super Admin phải để lại danh mục model dùng được NGAY: nếu danh mục rỗng,
-- mọi nhà xe bị chặn 'capability_not_allocated' dù đã kết nối khóa riêng.
select is((select count(*)::int from public.platform_ai_models
            where provider = 'gemini' and capability = 'text' and free_tier and enabled), 5,
  'Khởi tạo Super Admin cấp sẵn danh mục model văn bản miễn phí đã xác minh');
select is((select count(*)::int from public.platform_ai_models
            where provider = 'gemini' and capability = 'text' and free_tier and enabled
              and free_source_url = 'https://ai.google.dev/gemini-api/docs/pricing'
              and free_verified_by = (select user_id from public.platform_admins limit 1)
              and free_verified_at is not null), 5,
  'Mọi model seed đều có nguồn giá chính thức và do Super Admin đầu tiên xác minh');
-- Cấp lại danh mục không được nhân bản, cũng không được bật lại model đã bị tắt có chủ đích.
update public.platform_ai_models set enabled = false
 where provider = 'gemini' and model_id = 'gemini-3.6-flash' and capability = 'text';
select lives_ok($$ select app.seed_platform_ai_free_models((select user_id from public.platform_admins limit 1)) $$,
  'Cấp lại danh mục model là idempotent');
select is((select count(*)::int from public.platform_ai_models
            where provider = 'gemini' and capability = 'text' and free_tier), 5,
  'Cấp lại danh mục không nhân bản model');
select is((select enabled from public.platform_ai_models
            where provider = 'gemini' and model_id = 'gemini-3.6-flash' and capability = 'text'), false,
  'Cấp lại danh mục không bật lại model Super Admin đã tắt');
update public.platform_ai_models set enabled = true
 where provider = 'gemini' and model_id = 'gemini-3.6-flash' and capability = 'text';
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000e0002',
  (select v from t.ids where k = 'A'), '0900001001', 'Chủ nhà xe AI A', 'owner') $$, 'Tạo Chủ nhà xe A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000e0003',
  (select v from t.ids where k = 'B'), '0900001002', 'Chủ nhà xe AI B', 'owner') $$, 'Tạo Chủ nhà xe B');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000e0004',
  (select v from t.ids where k = 'A'), '0900001003', 'Nhân viên nhà xe A', 'driver') $$, 'Tạo người dùng thường của nhà xe A');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000e0002","role":"authenticated"}';
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000e0002';
select is(public.tenant_gemini_connection('save', 'AIzaTenantAiA0000000000000', 'gemini-3.5-flash-lite') ->> 'model',
  'gemini-3.5-flash-lite', 'Nhà xe A lưu khóa Gemini riêng (không dùng khóa nền tảng)');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000e0003","role":"authenticated"}';
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000e0003';
select is(public.tenant_gemini_connection('save', 'AIzaTenantAiB0000000000000', 'gemini-3.5-flash-lite') ->> 'model',
  'gemini-3.5-flash-lite', 'Nhà xe B lưu khóa Gemini riêng của mình');
reset role;

-- ---------------------------------------------------------------------
-- CA 1: Thêm / sửa / tắt / xoá provider
-- ---------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000e0001","role":"authenticated"}';
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000e0001';
select lives_ok($$ select public.platform_ai_provider_upsert('gemini', 'Google Gemini', 'gemini', 'active', null,
  'https://ai.google.dev/gemini-api/docs/pricing') $$, 'Super Admin thêm provider có bộ chuyển đổi runtime');
select lives_ok($$ select public.platform_ai_provider_upsert('gemini', 'Google Gemini API', 'gemini', 'active',
  'Tên hiển thị đã sửa', 'https://ai.google.dev/gemini-api/docs/pricing') $$, 'Super Admin sửa provider (một bản ghi duy nhất, không nhân bản)');
select is((select display_name from public.platform_ai_provider_list() where code = 'gemini'),
  'Google Gemini API', 'Sửa provider có hiệu lực ngay trong danh mục');
select is((select count(*)::int from public.platform_ai_provider_list() where code = 'gemini'), 1,
  'Danh mục chỉ có một bản ghi cho mỗi provider');
select ok((select runtime_supported from public.platform_ai_provider_list() where code = 'gemini'),
  'Provider Gemini được đánh dấu có bộ chuyển đổi runtime');
select throws_ok($$ select public.platform_ai_provider_upsert('openrouter', 'OpenRouter', 'openrouter') $$,
  '22023', null, 'Provider chưa có adapter runtime bị từ chối (không hiện mô hình runtime không dùng)');
select throws_ok($$ select public.platform_ai_provider_set_status('gemini', 'disabled', '   ') $$,
  '22023', null, 'Tắt provider bắt buộc có lý do kiểm toán');
select throws_ok($$ delete from public.platform_ai_providers where code = 'gemini' $$,
  '42501', null, 'Trình duyệt không xoá cứng được provider qua bảng');

-- ---------------------------------------------------------------------
-- CA 2: Thêm / sửa / bật / tắt / xoá model
-- ---------------------------------------------------------------------
select lives_ok($$ select public.platform_ai_model_registry_upsert('gemini', 'gemini-3.5-flash-lite', 'text',
  true, true, 10, 'https://ai.google.dev/gemini-api/docs/pricing') $$, 'Thêm model văn bản miễn phí đã xác minh');
select lives_ok($$ select public.platform_ai_model_registry_upsert('gemini', 'gemini-3.8-flash', 'text',
  true, true, 20, 'https://ai.google.dev/gemini-api/docs/pricing', null, 'Model dự phòng thứ hai') $$, 'Thêm model dự phòng thứ hai');
select lives_ok($$ select public.platform_ai_model_registry_upsert('gemini', 'gemini-2.5-flash-image', 'image',
  false, true, 100, null, null, 'Chưa xác minh giá, cần duyệt tường minh') $$, 'Thêm model ảnh chưa xác minh giá');
select lives_ok($q$ select public.platform_ai_model_registry_upsert('gemini', 'gemini-3.8-flash', 'text',
  true, true, 15, 'https://ai.google.dev/gemini-api/docs/pricing', null, 'Đổi thứ tự ưu tiên') $q$, 'Sửa model (đổi thứ tự ưu tiên)');
select lives_ok($q$ select public.platform_ai_model_registry_upsert('gemini', 'gemini-paid-text-test', 'text',
  false, true, 30, null, 'https://ai.google.dev/gemini-api/docs/pricing', 'Model trả phí dùng để kiểm tra chặn quota') $q$,
  'Đăng ký model trả phí để kiểm tra policy quota');
reset role;
select is((select pricing_class from public.platform_ai_models
            where provider = 'gemini' and model_id = 'gemini-3.5-flash-lite' and capability = 'text'),
  'free', 'Phân loại giá của model miễn phí do database sinh');
select is((select pricing_class from public.platform_ai_models
            where provider = 'gemini' and model_id = 'gemini-2.5-flash-image' and capability = 'image'),
  'unverified', 'Model chưa có nguồn giá được phân loại "chưa xác minh", không bị coi là miễn phí');
select is((select fallback_priority from public.platform_ai_models
            where provider = 'gemini' and model_id = 'gemini-3.8-flash' and capability = 'text'),
  15, 'Sửa thứ tự ưu tiên được lưu đúng');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000e0001","role":"authenticated"}';
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000e0001';
select lives_ok($$ select public.platform_ai_model_registry_set_enabled('gemini', 'gemini-3.8-flash', 'text', false) $$,
  'Super Admin tắt một model');
select lives_ok($$ select public.platform_ai_model_registry_set_enabled('gemini', 'gemini-3.8-flash', 'text', true) $$,
  'Super Admin bật lại model');
select lives_ok($$ select public.platform_ai_model_registry_upsert('gemini', 'gemini-3.1-flash-lite-xoa', 'text',
  false, true, 900, null, 'https://ai.google.dev/gemini-api/docs/pricing') $$, 'Thêm model nháp để kiểm tra xoá');
select lives_ok($$ select public.platform_ai_model_registry_remove('gemini', 'gemini-3.1-flash-lite-xoa', 'text') $$,
  'Xoá được model chưa cấp cho nhà xe nào');
select throws_ok($$ select public.platform_ai_model_registry_upsert('gemini', 'gemini-3-pro-image', 'video',
  false, true, 100) $$, '22023', null, 'Từ chối mã năng lực không hợp lệ');
reset role;
-- Provider chỉ hỗ trợ năng lực hẹp: model khai sai năng lực phải bị từ chối ở tầng cấu hình,
-- để giao diện không bao giờ hiển thị model mà runtime không gọi được.
insert into public.platform_ai_providers
  (code, display_name, adapter, runtime_supported, capabilities, credential_scope, status)
values ('vision-test', 'Provider kiểm thử chỉ có ảnh', 'gemini', true,
        array['image']::text[], 'tenant', 'active')
on conflict (code) do nothing;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000e0001","role":"authenticated"}';
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000e0001';
select throws_ok($$ select public.platform_ai_model_registry_upsert('vision-test', 'vision-test-model', 'text',
  false, true, 500) $$, '22023', null, 'Từ chối model dùng năng lực provider không hỗ trợ');

-- ---------------------------------------------------------------------
-- CA 3: Kiểm tra kết nối + lịch sử
-- ---------------------------------------------------------------------
select lives_ok($$ select public.platform_ai_check_record('tenant_key', 'gemini', 'gemini-3.5-flash-lite',
  (select v from t.ids where k = 'A'), 'ok', 180, 200, 'Khóa và model dùng được') $$,
  'Super Admin ghi nhận kết quả kiểm tra kết nối của nhà xe A');
select is((select count(*)::int from public.platform_ai_check_list(null, 50)), 1, 'Lịch sử kiểm tra được lưu đúng một bản ghi');
select is((select status from public.platform_ai_check_list(null, 50) limit 1), 'ok', 'Lịch sử kiểm tra trả đúng trạng thái');
select is((select tenant_code from public.platform_ai_check_list(null, 50) limit 1), 'nha-xe-ai-a',
  'Lịch sử kiểm tra gắn đúng nhà xe');
select is((select last_check_status from public.platform_ai_provider_list() where code = 'gemini'), 'ok',
  'Trạng thái kiểm tra được cập nhật ngược lại danh mục provider');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000e0004","role":"authenticated"}';
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000e0004';
select throws_ok($$ select public.platform_ai_check_list(null, 10) $$, '42501', null,
  'Không phải Super Admin không đọc được lịch sử kiểm tra');
select throws_ok($$ select public.platform_ai_check_record('provider', 'gemini', null, null, 'ok', 1, 200, null) $$,
  '42501', null, 'Không phải Super Admin không ghi được kết quả kiểm tra');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000e0001","role":"authenticated"}';
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000e0001';

-- ---------------------------------------------------------------------
-- CA 4: Cấp model + hạn mức cho nhà xe; thu hồi
-- ---------------------------------------------------------------------
select lives_ok($$ select public.platform_tenant_ai_policy_set(
  (select v from t.ids where k = 'A'),
  array['gemini-3.5-flash-lite', 'gemini-3.8-flash'], false, 100, true, false, 'Cấp thử hai model văn bản') $$,
  'Super Admin cấp hai model miễn phí cho nhà xe A');
select is((select allowed_models from public.platform_tenant_ai_policy_list()
            where tenant_id = (select v from t.ids where k = 'A')),
  array['gemini-3.5-flash-lite', 'gemini-3.8-flash']::text[], 'Danh sách model được cấp đọc lại đúng');
select throws_ok($$ select public.platform_tenant_ai_policy_set(
  (select v from t.ids where k = 'A'), array['model-khong-ton-tai'], false, 100, true, false, null) $$,
  '22023', null, 'Từ chối model không có trong danh mục nền tảng');
select throws_ok($$ select public.platform_tenant_ai_policy_set(
  (select v from t.ids where k = 'A'), array['gemini-2.5-flash-image'], false, 100, true, false, null) $$,
  '22023', null, 'Từ chối model chưa xác minh giá khi chưa cho phép tường minh');

-- ---------------------------------------------------------------------
-- CA 5: Runtime chỉ dùng model đã cấp cho đúng nhà xe
-- ---------------------------------------------------------------------
set local role service_role;
select is((select allocated_models from public.svc_tenant_ai_runtime_config(
            (select v from t.ids where k = 'A'), 'text')),
  array['gemini-3.5-flash-lite', 'gemini-3.8-flash']::text[], 'Runtime chỉ nhận đúng hai model đã cấp');
select is((select configured_model from public.svc_tenant_ai_runtime_config(
            (select v from t.ids where k = 'A'), 'text')),
  'gemini-3.5-flash-lite', 'Model đang dùng nằm trong danh sách được cấp');
select is((select api_key from public.svc_tenant_ai_runtime_config(
            (select v from t.ids where k = 'A'), 'text')),
  'AIzaTenantAiA0000000000000', 'Runtime đọc đúng khóa riêng của nhà xe A');
select is((select blocked from public.svc_tenant_ai_runtime_config(
            (select v from t.ids where k = 'A'), 'image')),
  true, 'Năng lực ảnh chưa cấp bị chặn, không tự dùng model khác');
select is((select block_reason from public.svc_tenant_ai_runtime_config(
            (select v from t.ids where k = 'A'), 'image')),
  'capability_not_allocated', 'Lý do chặn năng lực ảnh là chưa được cấp model');
reset role;

-- ---------------------------------------------------------------------
-- CA 6: Nhà xe A không đọc được khóa của nhà xe B (cách ly tenant)
-- ---------------------------------------------------------------------
set local role service_role;
select isnt((select api_key from public.svc_tenant_ai_runtime_config(
              (select v from t.ids where k = 'A'), 'text')),
  (select api_key from public.svc_tenant_ai_runtime_config(
     (select v from t.ids where k = 'B'), 'text')),
  'Hai nhà xe dùng hai khóa khác nhau, không có khóa dùng chung');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000e0002","role":"authenticated"}';
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000e0002';
select throws_ok($$ select * from public.svc_tenant_ai_runtime_config(
  (select v from t.ids where k = 'B'), 'text') $$, '42501', null,
  'Nhà xe A không đọc được cấu hình AI của nhà xe B');
select throws_ok($$ select * from public.tenant_ai_connections $$, '42501', null,
  'Trình duyệt không đọc trực tiếp được bảng kết nối khóa');
select throws_ok($$ select public.platform_tenant_ai_policy_set(
  (select v from t.ids where k = 'A'), array['gemini-3.5-flash-lite'], false, 100, true, false, null) $$,
  '42501', null, 'Người dùng nhà xe không tự cấp phát AI cho chính mình (chặn sửa tenant_id/giả mạo)');

-- ---------------------------------------------------------------------
-- CA 7: Thu hồi quyền sử dụng AI
-- ---------------------------------------------------------------------
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000e0001","role":"authenticated"}';
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000e0001';
select lives_ok($$ select public.platform_tenant_ai_policy_revoke(
  (select v from t.ids where k = 'A'), 'Thu hồi để kiểm thử') $$,
  'Super Admin thu hồi quyền dùng AI của nhà xe A');
select throws_ok($$ select public.platform_tenant_ai_policy_revoke(
  (select v from t.ids where k = 'A'), '  ') $$, '22023', null,
  'Thu hồi bắt buộc có lý do');
reset role;
set local role service_role;
select is((select blocked from public.svc_tenant_ai_runtime_config(
            (select v from t.ids where k = 'A'), 'text')), true,
  'Sau thu hồi runtime bị chặn');
select is((select api_key from public.svc_tenant_ai_runtime_config(
            (select v from t.ids where k = 'A'), 'text')), null::text,
  'Sau thu hồi runtime không trả khóa API');
select is((select block_reason from public.svc_tenant_ai_runtime_config(
            (select v from t.ids where k = 'A'), 'text')), 'policy_disabled',
  'Lý do chặn sau thu hồi là policy_disabled');
reset role;

-- Cấp lại để kiểm tra dự phòng
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000e0001","role":"authenticated"}';
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000e0001';
select lives_ok($$ select public.platform_tenant_ai_policy_set(
  (select v from t.ids where k = 'A'),
  array['gemini-3.5-flash-lite', 'gemini-3.8-flash'], false, 100, true, false, 'Cấp lại sau thu hồi') $$,
  'Super Admin cấp lại quyền dùng AI cho nhà xe A');

-- ---------------------------------------------------------------------
-- CA 8: Dự phòng theo thứ tự ưu tiên (và tự thu hẹp khi model bị tắt)
-- ---------------------------------------------------------------------
reset role;
set local role service_role;
select is((select fallback_models from public.svc_tenant_ai_runtime_config(
            (select v from t.ids where k = 'A'), 'text')),
  array['gemini-3.5-flash-lite', 'gemini-3.8-flash']::text[],
  'Vòng xoay dự phòng đúng thứ tự ưu tiên (flash-lite 10 trước 3.8-flash 15)');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000e0001","role":"authenticated"}';
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000e0001';
select lives_ok($$ select public.platform_ai_model_registry_upsert('gemini', 'gemini-3.8-flash', 'text',
  true, true, 5, 'https://ai.google.dev/gemini-api/docs/pricing') $$, 'Đổi ưu tiên để 3.8-flash đứng trước');
reset role;
set local role service_role;
select is((select fallback_models from public.svc_tenant_ai_runtime_config(
            (select v from t.ids where k = 'A'), 'text')),
  array['gemini-3.8-flash', 'gemini-3.5-flash-lite']::text[],
  'Đổi thứ tự ưu tiên là đổi ngay thứ tự dự phòng của runtime');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000e0001","role":"authenticated"}';
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000e0001';
select lives_ok($$ select public.platform_ai_model_registry_set_enabled('gemini', 'gemini-3.8-flash', 'text', false) $$,
  'Tắt model ưu tiên cao nhất để kiểm tra dự phòng');
reset role;
set local role service_role;
select is((select allocated_models from public.svc_tenant_ai_runtime_config(
            (select v from t.ids where k = 'A'), 'text')),
  array['gemini-3.5-flash-lite']::text[], 'Runtime tự thu hẹp về model còn bật, không lỗi');
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000e0001","role":"authenticated"}';
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000e0001';
select lives_ok($$ select public.platform_ai_model_registry_set_enabled('gemini', 'gemini-3.8-flash', 'text', true) $$,
  'Bật lại model dự phòng');

-- ---------------------------------------------------------------------
-- CA 9: Hạn mức — hết hạn mức thì chặn, không gọi vượt, không ảnh hưởng nhà xe khác
-- ---------------------------------------------------------------------
select lives_ok($$ select public.platform_tenant_ai_policy_set(
  (select v from t.ids where k = 'A'),
  array['gemini-3.5-flash-lite', 'gemini-3.8-flash'], false, 2, true, false, 'Hạn mức 2 lượt để kiểm thử') $$,
  'Super Admin đặt hạn mức 2 lượt/tháng cho nhà xe A');
reset role;
set local role service_role;
select lives_ok($$ select public.svc_tenant_ai_usage_record(
  (select v from t.ids where k = 'A'), 'text', 'gemini', 'gemini-3.5-flash-lite', true) $$,
  'Máy chủ ghi nhận lượt sử dụng thứ nhất');
select lives_ok($$ select public.svc_tenant_ai_usage_record(
  (select v from t.ids where k = 'A'), 'text', 'gemini', 'gemini-3.5-flash-lite', true) $$,
  'Máy chủ ghi nhận lượt sử dụng thứ hai');
select is((select blocked from public.svc_tenant_ai_runtime_config(
            (select v from t.ids where k = 'A'), 'text')), true,
  'Dùng hết hạn mức thì runtime bị chặn trước khi gọi nhà cung cấp');
select is((select block_reason from public.svc_tenant_ai_runtime_config(
            (select v from t.ids where k = 'A'), 'text')), 'quota_exceeded',
  'Lý do chặn là hết hạn mức');
select is((select api_key from public.svc_tenant_ai_runtime_config(
            (select v from t.ids where k = 'A'), 'text')), null::text,
  'Hết hạn mức thì không trả khóa API (không thể gọi vượt)');
select is((select blocked from public.svc_tenant_ai_runtime_config(
            (select v from t.ids where k = 'B'), 'text')), false,
  'Hạn mức của nhà xe A không ảnh hưởng nhà xe B');
reset role;
select is((select sum(success_count + failure_count)::int from public.tenant_ai_usage_daily
            where tenant_id = (select v from t.ids where k = 'A')),
  2, 'Đọc cấu hình bị chặn không làm tăng bộ đếm sử dụng (không tiêu hao hạn mức)');
select ok((select quota_blocked from public.platform_tenant_ai_policy_list()
            where tenant_id = (select v from t.ids where k = 'A')),
  'Giao diện Super Admin nhìn thấy trạng thái bị chặn do hạn mức');

-- Atomic reservation: active reservations count immediately, concurrent calls cannot overspend,
-- and finalization/release are idempotent.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000e0001","role":"authenticated"}';
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000e0001';
select lives_ok($$ select public.platform_tenant_ai_policy_set(
  (select v from t.ids where k = 'A'),
  array['gemini-3.5-flash-lite', 'gemini-3.8-flash'], false, 3, true, false, 'Kiểm tra reservation nguyên tử') $$,
  'Đặt hạn mức 3 để kiểm tra reservation');
reset role;
set local role service_role;
-- Simulate a stale legacy allowlist containing a paid model while the explicit
-- paid-model switch remains OFF. Runtime reservation must still reject it.
update public.tenant_gemini_model_policies
   set allowed_models = array_append(allowed_models, 'gemini-paid-text-test')
 where tenant_id = (select v from t.ids where k = 'A');
select throws_ok($q$ select * from public.svc_tenant_ai_quota_reserve(
  (select v from t.ids where k = 'A'), 'text', 'gemini', 'gemini-paid-text-test', 1, 300) $q$,
  '42501', null, 'Quota reserve rejects a paid model when allow_paid_models is false, even if stale allowlist contains it');
-- A stale legacy allowlist must not bypass the separate unverified-pricing switch either.
update public.tenant_gemini_model_policies
   set allowed_models = array_append(allowed_models, 'gemini-2.5-flash-image')
 where tenant_id = (select v from t.ids where k = 'A');
select throws_ok($q$ select * from public.svc_tenant_ai_quota_reserve(
  (select v from t.ids where k = 'A'), 'image', 'gemini', 'gemini-2.5-flash-image', 1, 300) $q$,
  '42501', null, 'Quota reserve rejects an unverified model when allow_unverified_models is false, even if stale allowlist contains it');
update public.tenant_gemini_model_policies
   set allowed_models = array_remove(
     array_remove(allowed_models, 'gemini-paid-text-test'), 'gemini-2.5-flash-image')
 where tenant_id = (select v from t.ids where k = 'A');
insert into t.ids(k,v)
select 'quota-reservation', reservation_id
  from public.svc_tenant_ai_quota_reserve(
    (select v from t.ids where k = 'A'), 'text', 'gemini', 'gemini-3.5-flash-lite', 1, 300);
select is((select quota_used from public.svc_tenant_ai_runtime_config(
  (select v from t.ids where k = 'A'), 'text')), 3::bigint,
  'Runtime tính cả reservation đang hoạt động vào hạn mức');
select throws_ok($$ select * from public.svc_tenant_ai_quota_reserve(
  (select v from t.ids where k = 'A'), 'text', 'gemini', 'gemini-3.5-flash-lite', 1, 300) $$,
  'P0001', null, 'Reservation thứ hai bị từ chối khi tổng usage + reservation vượt quota');
select throws_ok($q$ select public.svc_tenant_ai_quota_finalize(
  (select v from t.ids where k = 'quota-reservation'), true, 'gemini', 'gemini-not-allocated', 1) $q$,
  '22023', null, 'Finalize từ chối model không được cấp cho tenant');
select is(public.svc_tenant_ai_quota_finalize(
  (select v from t.ids where k = 'quota-reservation'), true, 'gemini', 'gemini-3.8-flash', 1),
  true, 'Finalize chấp nhận model dự phòng khác model đặt trước nếu model đó đã được cấp');
select is((select sum(success_count + failure_count)::int from public.tenant_ai_usage_daily
  where tenant_id = (select v from t.ids where k = 'A')), 3,
  'Finalize chuyển reservation thành usage đúng một lần');
select is(public.svc_tenant_ai_quota_finalize(
  (select v from t.ids where k = 'quota-reservation'), true, 'gemini', 'gemini-3.8-flash', 1),
  false, 'Finalize lặp lại không ghi trùng usage');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000e0001","role":"authenticated"}';
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000e0001';
select lives_ok($$ select public.platform_tenant_ai_policy_set(
  (select v from t.ids where k = 'A'),
  array['gemini-3.5-flash-lite', 'gemini-3.8-flash'], false, 100, true, false, 'Nâng hạn mức') $$,
  'Super Admin nâng hạn mức trở lại');
reset role;
set local role service_role;
insert into t.ids(k,v)
select 'quota-release', reservation_id
  from public.svc_tenant_ai_quota_reserve(
    (select v from t.ids where k = 'A'), 'text', 'gemini', 'gemini-3.5-flash-lite', 1, 300);
select is(public.svc_tenant_ai_quota_release((select v from t.ids where k = 'quota-release')),
  true, 'Release reservation không dùng trả lại hạn mức');
select is((select quota_used from public.svc_tenant_ai_runtime_config(
  (select v from t.ids where k = 'A'), 'text')), 3::bigint,
  'Release không làm tăng usage');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000e0002","role":"authenticated"}';
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000e0002';
select throws_ok($$ select * from public.svc_tenant_ai_quota_reserve(
  (select v from t.ids where k = 'A'), 'text', 'gemini', 'gemini-3.5-flash-lite', 1, 300) $$,
  '42501', null, 'Tenant không được tự đặt trước hạn mức qua RPC service-only');
reset role;

-- ---------------------------------------------------------------------
-- CA 10: Provider gặp sự cố — runtime trả trạng thái có kiểm soát, rồi tự phục hồi
-- ---------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000e0001","role":"authenticated"}';
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000e0001';
select lives_ok($$ select public.platform_ai_provider_set_status('gemini', 'disabled', 'Sự cố nhà cung cấp (kiểm thử)') $$,
  'Super Admin tắt provider khi có sự cố');
reset role;
select is((select count(*)::int from public.platform_ai_models where provider = 'gemini' and enabled), 0,
  'Tắt provider tự tắt toàn bộ model (giao diện và runtime cùng thấy một trạng thái)');
set local role service_role;
select lives_ok($$ select * from public.svc_tenant_ai_runtime_config(
  (select v from t.ids where k = 'A'), 'text') $$,
  'Provider lỗi không làm sập runtime AI Workforce (trả bản ghi thay vì ném lỗi)');
select is((select block_reason from public.svc_tenant_ai_runtime_config(
            (select v from t.ids where k = 'A'), 'text')), 'provider_disabled',
  'Lý do chặn ghi nhận đúng là provider bị tắt');
select is((select api_key from public.svc_tenant_ai_runtime_config(
            (select v from t.ids where k = 'A'), 'text')), null::text,
  'Provider lỗi thì không trả khóa API');
select is(public.svc_platform_ai_approved_models('gemini', 'text'), array[]::text[],
  'Vòng xoay dự phòng nền tảng rỗng khi provider bị tắt');

-- Phục hồi
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000e0001","role":"authenticated"}';
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000e0001';
select lives_ok($$ select public.platform_ai_provider_set_status('gemini', 'active', 'Nhà cung cấp hoạt động trở lại') $$,
  'Super Admin bật lại provider sau sự cố');
select lives_ok($$ select public.platform_ai_model_registry_set_enabled('gemini', 'gemini-3.5-flash-lite', 'text', true) $$,
  'Bật lại model văn bản chính');
select lives_ok($$ select public.platform_ai_model_registry_set_enabled('gemini', 'gemini-3.8-flash', 'text', true) $$,
  'Bật lại model văn bản dự phòng');
reset role;
set local role service_role;
select is((select blocked from public.svc_tenant_ai_runtime_config(
            (select v from t.ids where k = 'A'), 'text')), false,
  'Runtime tự phục hồi sau khi provider hoạt động lại, không cần đổi cấu hình nhà xe');
select is((select api_key from public.svc_tenant_ai_runtime_config(
            (select v from t.ids where k = 'A'), 'text')),
  'AIzaTenantAiA0000000000000', 'Sau phục hồi runtime dùng lại đúng khóa của nhà xe A');
reset role;

-- ---------------------------------------------------------------------
-- Kiểm tra an toàn bổ sung: audit, bảng nội bộ, không lộ khóa
-- ---------------------------------------------------------------------
select ok(exists (select 1 from public.audit_logs where entity = 'platform_ai_provider'),
  'Thay đổi provider được ghi nhật ký cấp nền tảng');
select ok(exists (select 1 from public.audit_logs where entity = 'platform_ai_model'),
  'Thay đổi model được ghi nhật ký cấp nền tảng');
select ok(exists (select 1 from public.audit_logs where entity = 'tenant_ai_policy'),
  'Cấp phát/thu hồi AI của nhà xe được ghi nhật ký');
select ok(position('AIzaTenantAiA0000000000000' in coalesce(string_agg(detail::text, ' '), '')) = 0,
  'Nhật ký cấp phát AI không chứa khóa API')
from public.audit_logs;

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000e0001","role":"authenticated"}';
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000e0001';
select throws_ok($$ select * from public.platform_ai_models $$, '42501', null,
  'Trình duyệt không đọc trực tiếp bảng danh mục model');
select throws_ok($$ select * from public.tenant_ai_usage_daily $$, '42501', null,
  'Trình duyệt không đọc trực tiếp bảng theo dõi hạn mức');
-- Người dùng của nhà xe A (không phải Super Admin) không được cấp phát cho nhà xe B:
-- chặn cả việc tự nâng quyền AI lẫn việc giả mạo tenant_id.
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000e0004","role":"authenticated"}';
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000e0004';
select throws_ok($$ select * from public.platform_tenant_ai_policy_set(
  (select v from t.ids where k = 'B'), array['gemini-3.5-flash-lite'], false, 100, true, false, null) $$,
  '42501', null, 'Không cấp phát được cho nhà xe khác khi không phải Super Admin (chặn giả mạo tenant_id)');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000e0001","role":"authenticated"}';
set local request.jwt.claim.sub = '00000000-0000-0000-0000-0000000e0001';
select lives_ok($$ select public.platform_tenant_ai_policy_list() $$,
  'Super Admin vẫn đọc được danh sách cấp phát sau khi bị từ chối ở trên');

select * from finish();
rollback;
