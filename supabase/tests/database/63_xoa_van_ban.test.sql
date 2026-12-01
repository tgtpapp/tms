-- Kiểm thử xóa văn bản: chỉ người có quyền xóa, chỉ trong nhà xe của mình,
-- số đã xóa không cấp lại, xóa được cả văn bản đã hủy.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'p@test.local'), ('00000000-0000-0000-0000-0000000000b1', 'ua@test.local'),
  ('00000000-0000-0000-0000-0000000000b3', 'bv@test.local'), ('00000000-0000-0000-0000-0000000000c1', 'ub@test.local');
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
select is(public.save_official_doc(null, 'giay_xac_nhan', '2026-03-10', 'Về việc xác nhận 1', null, '{}', null) ->> 'number', '001/2026/GX', 'Giấy 001');
select is(public.save_official_doc(null, 'giay_xac_nhan', '2026-03-11', 'Về việc xác nhận 2', null, '{}', null) ->> 'number', '002/2026/GX', 'Giấy 002');
select is(public.save_official_doc(null, 'giay_xac_nhan', '2026-03-12', 'Về việc xác nhận 3', null, '{}', null) ->> 'number', '003/2026/GX', 'Giấy 003');
reset role;

-- Bán vé (không có quyền xóa văn bản) không xóa được
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b3","role":"authenticated"}';
select throws_ok($$ select public.delete_official_doc((select id from public.official_docs where seq = 1)) $$, '42501', null, 'Bán vé không xóa được văn bản');
reset role;

-- Nhà xe khác không thấy và không xóa được văn bản của nhà xe A
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}';
select throws_ok($$ select public.delete_official_doc((select id from public.official_docs where seq = 1)) $$, 'P0002', null, 'Nhà xe B không xóa được văn bản nhà xe A');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select lives_ok($$ select public.delete_official_doc((select id from public.official_docs where seq = 2)) $$, 'Chủ A xóa văn bản 002');
select is((select count(*)::int from public.official_docs), 2, 'Sau xóa còn 2 văn bản');
select throws_ok($$ select public.delete_official_doc((select id from public.official_docs where seq = 2)) $$, 'P0002', null, 'Xóa lại văn bản đã xóa: không tìm thấy');
select is(public.save_official_doc(null, 'giay_xac_nhan', '2026-03-13', 'Về việc xác nhận 4', null, '{}', null) ->> 'number', '004/2026/GX', 'Số 002 đã xóa không cấp lại (cấp 004)');
select lives_ok($$ select public.cancel_official_doc((select id from public.official_docs where seq = 1), 'Nhập nhầm') $$, 'Hủy văn bản 001');
select lives_ok($$ select public.delete_official_doc((select id from public.official_docs where seq = 1)) $$, 'Xóa được văn bản đã hủy');
reset role;
select is((select count(*)::int from public.official_docs), 2, 'Còn 2 văn bản (003, 004)');
select finish();
rollback;
