-- Kiểm thử Giấy xác nhận + giấy giới thiệu người điều khiển xe vi phạm: dãy số riêng GX theo năm,
-- chỉ người có quyền soạn văn bản được cấp số, cô lập nhà xe.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'p@test.local'), ('00000000-0000-0000-0000-0000000000b1', 'ua@test.local'),
  ('00000000-0000-0000-0000-0000000000b3', 'bv@test.local'), ('00000000-0000-0000-0000-0000000000c1', 'ub@test.local');
insert into public.platform_bootstrap_allowlist(user_id) values ('00000000-0000-0000-0000-0000000000a1') on conflict do nothing;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select lives_ok($$ select public.bootstrap_platform_admin() $$, 'Khởi tạo');
select lives_ok($$ select public.create_tenant('nha-xe-a', 'Nhà xe A') $$, 'Tạo nhà xe A');
select lives_ok($$ select public.create_tenant('nha-xe-b', 'Nhà xe B') $$, 'Tạo nhà xe B');
reset role;
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b1', (select id from public.tenants where code = 'nha-xe-a'), '0900000001', 'Chủ A', 'owner') $$, 'Chủ A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b3', (select id from public.tenants where code = 'nha-xe-a'), '0900000004', 'Bán vé A', 'seller') $$, 'Bán vé A');
select lives_ok($$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000c1', (select id from public.tenants where code = 'nha-xe-b'), '0900000003', 'Chủ B', 'owner') $$, 'Chủ B');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok($$ insert into public.tenant_settings (key, value) values ('lenh.hau_to', '"TGTP"') $$, 'Hậu tố');
select lives_ok($$ select public.save_staff('00000000-0000-0000-0000-00000000aa01', '{"full_name":"Lê Văn Lái","joined_on":"2024-01-01","position":"lai_xe"}') $$, 'Tài xế');
select is(public.save_official_doc(null, 'giay_xac_nhan', '2026-03-10', 'Về việc xác nhận người điều khiển xe vi phạm', '00000000-0000-0000-0000-00000000aa01',
  '{"bien_so":"60F-004.05","loai_xe":"oto"}', null) ->> 'number', '001/2026/GX-TGTP', 'Giấy xác nhận: dãy riêng GX bắt đầu 001');
select is(public.save_official_doc(null, 'giay_xac_nhan', '2026-03-11', 'Về việc xác nhận người điều khiển xe vi phạm 2', '00000000-0000-0000-0000-00000000aa01', '{}', null) ->> 'number',
  '002/2026/GX-TGTP', 'GX tự tăng 002');
select is(public.save_official_doc(null, 'quyet_dinh', '2026-03-12', 'Về việc khác', null, '{}', null) ->> 'number', '001/2026/QĐ-TGTP', 'Dãy QĐ không bị ảnh hưởng');
select is((select count(*)::int from public.official_docs where template = 'giay_xac_nhan' and code = 'GX'), 2, 'Hai giấy được ghi mã GX');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b3","role":"authenticated"}';
select throws_ok($$ select public.save_official_doc(null, 'giay_xac_nhan', '2026-06-01', 'x', null, '{}', null) $$, '42501', null, 'Bán vé không soạn giấy xác nhận');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}';
select is((select count(*)::int from public.official_docs), 0, 'Nhà xe khác không xem giấy của nhà xe A');
select is(public.save_official_doc(null, 'giay_xac_nhan', '2026-03-10', 'Về việc xác nhận', null, '{}', null) ->> 'number', '001/2026/GX', 'Nhà xe B dãy riêng 001');
reset role;
select * from finish();
rollback;
