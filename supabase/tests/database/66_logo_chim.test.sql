-- Kiểm thử logo chìm theo từng hợp đồng: cột logo_chim (mặc định bật) ở hợp đồng lao động, thuê xe, hợp đồng chuyến;
-- hàm set_logo_chim: không gọi được khi chưa đăng nhập, loại sai / không tìm thấy thì báo đúng lỗi, anon không được gọi.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

select has_column('public', 'labor_contracts', 'logo_chim', 'HĐLĐ có cột logo_chim');
select has_column('public', 'vehicle_leases', 'logo_chim', 'Thuê xe có cột logo_chim');
select has_column('public', 'charters', 'logo_chim', 'Hợp đồng chuyến có cột logo_chim');
select col_default_is('public', 'labor_contracts', 'logo_chim', 'true', 'Mặc định bật logo (HĐLĐ)');
select col_default_is('public', 'vehicle_leases', 'logo_chim', 'true', 'Mặc định bật logo (thuê xe)');
select col_default_is('public', 'charters', 'logo_chim', 'true', 'Mặc định bật logo (hợp đồng chuyến)');
select has_function('public', 'set_logo_chim', array['text', 'uuid', 'boolean'], 'Có hàm set_logo_chim');
select ok(not has_function_privilege('anon', 'public.set_logo_chim(text, uuid, boolean)', 'execute'), 'anon không gọi được set_logo_chim');

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'p@test.local'), ('00000000-0000-0000-0000-0000000000b1', 'ua@test.local');
insert into public.platform_bootstrap_allowlist(user_id) values ('00000000-0000-0000-0000-0000000000a1') on conflict do nothing;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select lives_ok($$ select public.bootstrap_platform_admin() $$, 'Khởi tạo');
reset role;
select lives_ok($$ select public.create_tenant('nha-xe-logo', 'Nhà xe logo') $$, 'Tạo nhà xe');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b1', (select id from public.tenants where code = 'nha-xe-logo'), '0900000011', 'Chủ logo', 'owner') $$, 'Chủ nhà xe');
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';

select throws_ok($$ select public.set_logo_chim('loai_la', gen_random_uuid(), true) $$, '22023', 'Loại văn bản không hợp lệ', 'Loại sai bị từ chối');
select throws_ok($$ select public.set_logo_chim('hdld', gen_random_uuid(), true) $$, 'P0002', 'Không tìm thấy hợp đồng', 'Hợp đồng không tồn tại / khác nhà xe bị từ chối');
select throws_ok($$ select public.set_logo_chim('thue_xe', gen_random_uuid(), false) $$, 'P0002', 'Không tìm thấy hợp đồng', 'Thuê xe không tồn tại bị từ chối');
select throws_ok($$ select public.set_logo_chim('chuyen', gen_random_uuid(), false) $$, 'P0002', 'Không tìm thấy hợp đồng', 'Hợp đồng chuyến không tồn tại bị từ chối');

select * from finish();
rollback;
