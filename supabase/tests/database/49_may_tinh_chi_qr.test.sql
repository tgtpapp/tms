-- Kiểm thử máy tính đăng nhập được cả hai cách (số điện thoại + mật khẩu, và mã QR):
-- không còn bị ép chỉ QR; máy tính bằng mật khẩu đi theo quy tắc duyệt thiết bị lạ như điện thoại;
-- QR vẫn dùng được; lái xe không bị ảnh hưởng; nhà xe khác không ảnh hưởng.
-- Cài đặt cũ bao_mat.may_tinh_qr vẫn bật nhưng không còn chặn gì.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'p@test.local'), ('00000000-0000-0000-0000-0000000000b1', 'ua@test.local'),
  ('00000000-0000-0000-0000-0000000000b2', 'lx@test.local'), ('00000000-0000-0000-0000-0000000000b3', 'bv@test.local'),
  ('00000000-0000-0000-0000-0000000000c1', 'ub@test.local');
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select lives_ok($$ select public.bootstrap_platform_admin() $$, 'Khởi tạo');
select lives_ok($$ select public.create_tenant('nha-xe-a', 'Nhà xe A') $$, 'Tạo nhà xe A');
select lives_ok($$ select public.create_tenant('nha-xe-b', 'Nhà xe B') $$, 'Tạo nhà xe B');
reset role;
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b1', (select id from public.tenants where code = 'nha-xe-a'), '0900000001', 'Chủ A', 'owner') $$, 'Chủ A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b2', (select id from public.tenants where code = 'nha-xe-a'), '0900000002', 'Lái A', 'driver') $$, 'Lái xe A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b3', (select id from public.tenants where code = 'nha-xe-a'), '0900000004', 'Bán vé A', 'seller') $$, 'Bán vé A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000c1', (select id from public.tenants where code = 'nha-xe-b'), '0900000003', 'Chủ B', 'owner') $$, 'Chủ B');
insert into auth.sessions (id, user_id, created_at, updated_at, user_agent) values
  ('11111111-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000b3', now(), now(), 'Mozilla/5.0 (Linux; Android 14) Chrome/130'),
  ('11111111-0000-0000-0000-000000000002', '00000000-0000-0000-0000-0000000000b3', now(), now(), 'Mozilla/5.0 (Windows NT 10.0) Chrome/130'),
  ('11111111-0000-0000-0000-000000000003', '00000000-0000-0000-0000-0000000000b2', now(), now(), 'Mozilla/5.0 (Windows NT 10.0) Chrome/130'),
  ('11111111-0000-0000-0000-000000000004', '00000000-0000-0000-0000-0000000000b1', now(), now(), 'Mozilla/5.0 (Windows NT 10.0) Chrome/130'),
  ('22222222-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000c1', now(), now(), 'Mozilla/5.0 (Windows NT 10.0) Chrome/130');

-- Nhà xe A bật cài đặt cũ "máy tính chỉ QR" (mọi nhóm trừ Lái xe): vẫn không được chặn máy tính
reset role;
insert into public.tenant_settings (tenant_id, key, value) values ((select id from public.tenants where code = 'nha-xe-a'), 'bao_mat.may_tinh_qr',
  '{"on": true, "roles": ["owner", "seller", "office_manager", "dispatcher", "accountant"]}');
set local role anon;
select is(public.login_policy('nha-xe-a') ->> 'may_tinh_qr', 'true', 'Cài đặt cũ vẫn lưu được');
select is(public.login_policy('nha-xe-b') ->> 'may_tinh_qr', 'false', 'Nhà xe B không bật');

-- Điện thoại: mật khẩu dùng được
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b3","role":"authenticated","session_id":"11111111-0000-0000-0000-000000000001"}';
select is(public.device_hello('dt-ban-ve-0001', 'Chrome · Android'), 'ok', 'Bán vé trên điện thoại: dùng mật khẩu được');
select ok(app.current_tenant_id() is not null, 'Điện thoại thấy dữ liệu nhà xe');

-- Máy tính bằng số điện thoại + mật khẩu: vào được như điện thoại (không chờ quản lý, không bị ép QR)
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b3","role":"authenticated","session_id":"11111111-0000-0000-0000-000000000002"}';
select is(public.device_hello('mt-ban-ve-0002', 'Chrome · Windows', null, null, false), 'ok', 'Bán vé trên máy tính bằng mật khẩu: vào được');
select is(public.device_hello('mt-ban-ve-0002', 'Chrome · Windows', null, null, false), 'ok', 'Mở lại vẫn vào được');
select ok(app.current_tenant_id() is not null, 'Máy tính bằng mật khẩu thấy dữ liệu nhà xe');
reset role;
select is((select via from public.session_devices where session_id = '11111111-0000-0000-0000-000000000002'), 'mat_khau', 'Ghi phiên máy tính bằng mật khẩu');
select is((select count(*)::int from public.notifications where kind = 'thiet_bi'), 0, 'Không báo quản lý khi máy tính đăng nhập bằng mật khẩu');

-- Lái xe trên máy tính: vẫn dùng được; nhà xe B không ảnh hưởng
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b2","role":"authenticated","session_id":"11111111-0000-0000-0000-000000000003"}';
select is(public.device_hello('mt-lai-xe-0003', 'Chrome · Windows'), 'ok', 'Lái xe không áp dụng');
select ok(app.current_tenant_id() is not null, 'Lái xe trên máy tính vẫn thấy dữ liệu');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated","session_id":"22222222-0000-0000-0000-000000000001"}';
select is(public.device_hello('mt-chu-b-0001', 'Chrome · Windows'), 'ok', 'Nhà xe B không ảnh hưởng');

-- Máy tính bằng mã QR: dùng được, ghi nhận là QR
reset role;
insert into auth.sessions (id, user_id, created_at, updated_at, user_agent) values
  ('11111111-0000-0000-0000-000000000006', '00000000-0000-0000-0000-0000000000b3', now(), now(), 'Mozilla/5.0 (Windows NT 10.0) Chrome/130');
insert into public.qr_logins (id, secret_hash, user_id, ok, taken_at) values
  ('44444444-0000-0000-0000-000000000001', encode(extensions.digest('bi-mat-qr', 'sha256'), 'hex'), '00000000-0000-0000-0000-0000000000b3', true, now());
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b3","role":"authenticated","session_id":"11111111-0000-0000-0000-000000000006"}';
select is(public.device_hello('mt-ban-ve-0006', 'Chrome · Windows', '44444444-0000-0000-0000-000000000001', 'bi-mat-qr'), 'ok', 'Máy tính vào bằng QR: dùng được');
select ok(app.current_tenant_id() is not null, 'Phiên QR thấy dữ liệu');
reset role;
select is((select via from public.session_devices where session_id = '11111111-0000-0000-0000-000000000006'), 'qr', 'Ghi phiên vào bằng QR');

-- Duyệt thiết bị lạ vẫn áp dụng cho máy tính: Bán vé bật "Luôn cần duyệt", máy tính lạ phải được Chủ A cho phép
reset role;
update public.app_users set device_check = 'can' where id = '00000000-0000-0000-0000-0000000000b3';
insert into auth.sessions (id, user_id, created_at, updated_at, user_agent) values
  ('11111111-0000-0000-0000-000000000005', '00000000-0000-0000-0000-0000000000b1', now(), now(), 'Mozilla/5.0 (iPhone) Safari'),
  ('11111111-0000-0000-0000-000000000007', '00000000-0000-0000-0000-0000000000b3', now(), now(), 'Mozilla/5.0 (Windows NT 10.0) Chrome/130');
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated","session_id":"11111111-0000-0000-0000-000000000005"}';
select is(public.device_hello('dt-chu-a-0005', 'Safari · iPhone'), 'ok', 'Chủ A trên điện thoại');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b3","role":"authenticated","session_id":"11111111-0000-0000-0000-000000000007"}';
select is(public.device_hello('mt-ban-ve-0007', 'Chrome · Windows'), 'cho_duyet', 'Bán vé luôn cần duyệt: máy tính lạ phải chờ');
select ok(app.current_tenant_id() is null, 'Máy tính chưa được duyệt không thấy dữ liệu');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated","session_id":"11111111-0000-0000-0000-000000000005"}';
select is((select count(*)::int from public.pending_devices() where session_id = '11111111-0000-0000-0000-000000000007'), 1, 'Chủ A thấy yêu cầu duyệt máy tính');
select lives_ok($$ select public.approve_device('11111111-0000-0000-0000-000000000007', true) $$, 'Chủ A cho phép máy tính');
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b3","role":"authenticated","session_id":"11111111-0000-0000-0000-000000000007"}';
select is(public.device_hello('mt-ban-ve-0007', 'Chrome · Windows'), 'ok', 'Được cho phép: vào app');
select ok(app.current_tenant_id() is not null, 'Được cho phép: thấy dữ liệu');
select * from finish();
rollback;
