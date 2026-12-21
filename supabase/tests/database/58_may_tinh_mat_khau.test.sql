-- Đăng nhập máy tính bằng số điện thoại + mật khẩu KHÔNG bị ép chỉ QR, kể cả khi nhà xe còn bật cài đặt cũ "bao_mat.may_tinh_qr".
-- Kiểm thử đúng cấu hình production: nhân viên (vai trò staff) vào bằng mật khẩu trên máy tính → được duyệt, không 'chi_qr'.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'p@test.local'),
  ('00000000-0000-0000-0000-0000000000b1', 'ua@test.local'),
  ('00000000-0000-0000-0000-0000000000e1', 'nv@test.local');

create schema t;
create table t.ids (k text primary key, v uuid not null);
grant usage on schema t to authenticated;
grant select on t.ids to authenticated;

insert into public.platform_bootstrap_allowlist(user_id) values ('00000000-0000-0000-0000-0000000000a1') on conflict do nothing;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select lives_ok($$ select public.bootstrap_platform_admin() $$, 'Khởi tạo');
select lives_ok($$ select public.create_tenant('nha-xe-a', 'Nhà xe A') $$, 'Tạo nhà xe A');
reset role;
insert into t.ids select 'A', id from public.tenants where code = 'nha-xe-a';
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b1', (select v from t.ids where k = 'A'), '0900000001', 'Chủ A', 'owner') $$, 'Chủ A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000e1', (select v from t.ids where k = 'A'), '0900000005', 'Nhân viên A', 'staff') $$, 'Nhân viên A');

-- Cài đặt cũ của nhà xe vẫn bật (đúng production)
insert into public.tenant_settings (tenant_id, key, value)
  values ((select v from t.ids where k = 'A'), 'bao_mat.may_tinh_qr', '{"on": true, "roles": ["staff"]}'::jsonb);

-- Phiên mật khẩu trên máy tính của nhân viên
insert into auth.sessions (id, user_id, user_agent)
  values ('33333333-3333-3333-3333-333333333333', '00000000-0000-0000-0000-0000000000e1', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0');

select is(app.desktop_qr_required('00000000-0000-0000-0000-0000000000e1'), false, 'Máy tính không còn bị ép QR');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000e1","role":"authenticated","session_id":"33333333-3333-3333-3333-333333333333"}';
select is(public.device_hello('mt-desktop-0001', 'Máy tính văn phòng', null, null, true), 'ok', 'Đăng nhập mật khẩu trên máy tính: được vào (không chi_qr, không chờ QR)');
select is(app.session_ok(), true, 'Phiên máy tính mật khẩu được coi là hợp lệ');
select is((select via from public.session_devices where session_id = '33333333-3333-3333-3333-333333333333'), 'mat_khau', 'Ghi nhận đăng nhập bằng mật khẩu');
reset role;

select * from finish();
rollback;
