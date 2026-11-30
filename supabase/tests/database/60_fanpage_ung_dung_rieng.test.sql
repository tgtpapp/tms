-- Fanpage, ứng dụng Meta riêng của nhà xe: trình duyệt không đọc được khóa, ràng buộc định dạng, mã xác minh duy nhất.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'p@test.local'),
  ('00000000-0000-0000-0000-0000000000b1', 'ua@test.local'),
  ('00000000-0000-0000-0000-0000000000c1', 'ub@test.local');

create schema t;
create table t.ids (k text primary key, v uuid not null);
grant usage on schema t to authenticated;
grant select on t.ids to authenticated;

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select lives_ok($$ select public.bootstrap_platform_admin() $$, 'Khởi tạo');
select lives_ok($$ select public.create_tenant('nha-xe-a', 'Nhà xe A') $$, 'Tạo nhà xe A');
select lives_ok($$ select public.create_tenant('nha-xe-b', 'Nhà xe B') $$, 'Tạo nhà xe B');
reset role;
insert into t.ids select 'A', id from public.tenants where code = 'nha-xe-a';
insert into t.ids select 'B', id from public.tenants where code = 'nha-xe-b';
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b1', (select v from t.ids where k = 'A'), '0900000001', 'Chủ A', 'owner') $$, 'Chủ A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000c1', (select v from t.ids where k = 'B'), '0900000003', 'Chủ B', 'owner') $$, 'Chủ B');

-- Cấu trúc: bật RLS, không FORCE, bảng khóa không có quyền cho trình duyệt
select ok((select relrowsecurity from pg_class where oid = 'public.fanpage_apps'::regclass), 'Bật RLS cho bảng ứng dụng Meta');
select ok(not (select relforcerowsecurity from pg_class where oid = 'public.fanpage_apps'::regclass), 'Không FORCE RLS');
select col_is_pk('public', 'fanpage_apps', 'tenant_id', 'Khóa chính theo nhà xe');
select col_type_is('public', 'fanpage_connections', 'app_id', 'text', 'Kết nối ghi ứng dụng Meta đã dùng');
select col_type_is('public', 'fanpage_oauth_states', 'app_id', 'text', 'Phiên OAuth ghi ứng dụng Meta đã dùng');

-- Chủ nhà xe không đọc, không ghi được bảng khóa (kể cả của chính mình)
insert into public.fanpage_apps (tenant_id, app_id, app_secret, verify_token)
  values ((select v from t.ids where k = 'A'), '123456789012', 'abcdef0123456789abcdef', 'mot-ma-xac-minh-rat-dai-a');
insert into public.fanpage_apps (tenant_id, app_id, app_secret, verify_token)
  values ((select v from t.ids where k = 'B'), '223456789012', 'bcdef0123456789abcdef0', 'mot-ma-xac-minh-rat-dai-b');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select throws_ok($$ select app_secret from public.fanpage_apps $$, '42501', null, 'Chủ A không đọc được App Secret');
select throws_ok($$ insert into public.fanpage_apps (tenant_id, app_id, app_secret, verify_token) values ((select v from t.ids where k = 'A'), '999999999', 'abcdef0123456789xyz', 'ma-xac-minh-chen-truc-tiep') $$, '42501', null, 'Chủ A không ghi trực tiếp được bảng khóa');
select throws_ok($$ update public.fanpage_apps set app_secret = 'abcdef0123456789zzz' $$, '42501', null, 'Chủ A không sửa được khóa');
select throws_ok($$ delete from public.fanpage_apps $$, '42501', null, 'Chủ A không xóa được khóa');
reset role;

-- Ràng buộc định dạng và mã xác minh duy nhất
select throws_ok($$ insert into public.fanpage_apps (tenant_id, app_id, app_secret, verify_token) values ((select v from t.ids where k = 'A'), 'abc', 'abcdef0123456789xyz', 'ma-khac-ma-khac-ma-khac') $$, '23514', null, 'Từ chối App ID không phải chữ số');
select throws_ok($$ insert into public.fanpage_apps (tenant_id, app_id, app_secret, verify_token) values ((select v from t.ids where k = 'A'), '123456789012', 'co khoang trang trong', 'ma-khac-ma-khac-ma-khac') $$, '23514', null, 'Từ chối App Secret có khoảng trắng');
select throws_ok($$ insert into public.fanpage_apps (tenant_id, app_id, app_secret, verify_token) values ((select v from t.ids where k = 'A'), '123456789012', 'abcdef0123456789xyz', 'mot-ma-xac-minh-rat-dai-b') $$, '23505', null, 'Mã xác minh không được trùng giữa các nhà xe');

-- Kết nối có thể trỏ tới ứng dụng riêng của đúng nhà xe đó (không ràng buộc chéo nhà xe ở đây: đã kiểm tra trong Edge Function)
insert into public.fanpage_connections (tenant_id, page_id, page_name, page_token, app_id)
  values ((select v from t.ids where k = 'A'), '123456789', 'Nhà xe A', 'TOKEN-MAU', '123456789012');
select is((select app_id from public.fanpage_connections where tenant_id = (select v from t.ids where k = 'A')), '123456789012', 'Lưu ứng dụng đã dùng cho kết nối');
select throws_ok($$ insert into public.fanpage_connections (tenant_id, page_id, page_name, page_token, app_id) values ((select v from t.ids where k = 'B'), '987654321', 'Nhà xe B', 'TOKEN-B', 'xyz') $$, '23514', null, 'Từ chối ứng dụng có định dạng lạ ở kết nối');

-- Nhà xe B không thấy kết nối của nhà xe A (kiểm tra bằng quyền service đã bị khóa với trình duyệt)
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}';
select throws_ok($$ select page_token from public.fanpage_connections $$, '42501', null, 'Nhà xe B không đọc được mã truy cập Fanpage');
reset role;

select * from finish();
rollback;
