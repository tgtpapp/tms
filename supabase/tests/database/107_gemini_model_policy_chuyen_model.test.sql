-- Chính sách model Gemini của nhà xe không được làm gián đoạn AI đang chạy:
--  • Khi Super Admin còn duyệt model nhà xe đang dùng → không cho gỡ khỏi danh sách (phải đổi model trước).
--  • Khi model đó đã bị gỡ khỏi registry miễn phí → tự chuyển nhà xe sang model đã duyệt đầu tiên,
--    ghi audit 'platform_tenant_model_switch' (không để nhà xe trỏ vào model đã thu hồi).
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000e001', 'switch-admin@test.local'),
  ('00000000-0000-0000-0000-00000000e002', 'switch-owner@test.local');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000e001","role":"authenticated"}';
select lives_ok($$ select public.bootstrap_platform_admin() $$, 'Khởi tạo Super Admin');
select lives_ok($$ select public.create_tenant('nha-xe-switch', 'Nhà xe chuyển model') $$, 'Tạo nhà xe');
-- Registry còn trống: chính sách chỉ được dùng danh sách miễn phí mặc định của ứng dụng.
select lives_ok($$ select public.platform_set_tenant_gemini_models(
  (select id from public.tenants where code = 'nha-xe-switch'),
  array['gemini-3.5-flash-lite']
) $$, 'Duyệt model mặc định cho nhà xe');
reset role;

select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-00000000e002', (select id from public.tenants where code = 'nha-xe-switch'), '0900000011', 'Chủ nhà xe', 'owner') $$, 'Chủ nhà xe');

-- Chủ nhà xe kết nối khóa riêng với model miễn phí đã duyệt.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000e002","role":"authenticated"}';
select is(public.tenant_gemini_connection('save', 'AIzaFakeKeyForSwitchTenant00000', 'gemini-3.5-flash-lite') ->> 'model',
  'gemini-3.5-flash-lite', 'Nhà xe kết nối khóa riêng');
reset role;

-- Còn duyệt model đang dùng ⇒ từ chối gỡ khỏi danh sách.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000e001","role":"authenticated"}';
select throws_ok($$ select public.platform_set_tenant_gemini_models(
  (select id from public.tenants where code = 'nha-xe-switch'),
  array['gemini-3.8-flash']
) $$, '22023', null, 'Không gỡ model đang dùng khi model đó vẫn được duyệt');

-- Registry đổi: chỉ còn duyệt gemini-3.8-flash ⇒ model cũ bị thu hồi.
select lives_ok($$ select public.platform_ai_model_registry_upsert('gemini','gemini-3.8-flash','text',true,true,5,'https://ai.google.dev/gemini-api/docs/pricing') $$,
  'Super Admin xác minh model miễn phí mới');
select is(public.platform_set_tenant_gemini_models(
  (select id from public.tenants where code = 'nha-xe-switch'),
  array['gemini-3.8-flash']) ->> 'active_model', 'gemini-3.8-flash',
  'Nhà xe được chuyển sang model miễn phí còn được duyệt');
reset role;

select is((select model from public.tenant_ai_connections
            where tenant_id = (select id from public.tenants where code = 'nha-xe-switch')),
  'gemini-3.8-flash', 'Kết nối của nhà xe trỏ đúng model mới');
select is((select count(*)::int from public.audit_logs
            where action = 'platform_tenant_model_switch'), 1,
  'Có đúng 1 bản ghi audit chuyển model');
select is((select detail ->> 'from' from public.audit_logs
            where action = 'platform_tenant_model_switch'), 'gemini-3.5-flash-lite',
  'Audit ghi model cũ');
select is((select detail ->> 'to' from public.audit_logs
            where action = 'platform_tenant_model_switch'), 'gemini-3.8-flash',
  'Audit ghi model mới');
select is((select detail ->> 'reason' from public.audit_logs
            where action = 'platform_tenant_model_switch'), 'model_removed_from_registry',
  'Audit ghi lý do thu hồi model');

-- Bảo mật: chủ nhà xe không tự chuyển model cấp nền tảng, không thấy khóa.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000e002","role":"authenticated"}';
select throws_ok($$ select public.platform_set_tenant_gemini_models(
  (select id from public.tenants where code = 'nha-xe-switch'),
  array['gemini-3.5-flash-lite']
) $$, '42501', null, 'Chủ nhà xe không tự sửa danh sách model nền tảng');
select is(public.tenant_gemini_connection('status', null, 'gemini-3.8-flash') ->> 'model', 'gemini-3.8-flash',
  'Nhà xe thấy model đang chạy sau khi chuyển');
select ok(position('AIzaFakeKeyForSwitchTenant00000' in public.tenant_gemini_connection('status', null, 'gemini-3.8-flash')::text) = 0,
  'Trạng thái không lộ khóa Gemini');
reset role;

select * from finish();
rollback;
