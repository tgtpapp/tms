-- Kiểm thử Nội quy lao động (QĐ ban hành + Nội quy): dãy số riêng NQ theo năm,
-- cấp lại số nhỏ nhất còn trống khi xóa, chỉ người có quyền soạn văn bản được cấp số, cô lập nhà xe.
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
select is(public.save_official_doc(null, 'noi_quy_ld', '2026-01-05', 'Về việc ban hành Nội quy lao động', null,
  '{"ngay_y_kien":"2026-01-02","co_quan_ld":"Sở Nội vụ tỉnh Đồng Nai"}', null) ->> 'number', '001/2026/NQ-TGTP', 'Nội quy lao động: dãy riêng NQ bắt đầu 001');
select is(public.save_official_doc(null, 'noi_quy_ld', '2026-06-01', 'Về việc ban hành Nội quy lao động (sửa đổi)', null, '{}', null) ->> 'number',
  '002/2026/NQ-TGTP', 'NQ tự tăng 002');
select is(public.save_official_doc(null, 'quyet_dinh', '2026-01-06', 'Về việc khác', null, '{}', null) ->> 'number', '001/2026/QĐ-TGTP', 'Dãy QĐ không bị ảnh hưởng');
select is((select count(*)::int from public.official_docs where template = 'noi_quy_ld' and code = 'NQ'), 2, 'Hai văn bản được ghi mã NQ');
-- Xóa số 001 → cấp lại 001
select lives_ok($$ select public.delete_official_doc((select id from public.official_docs where number = '001/2026/NQ-TGTP')) $$, 'Xóa NQ 001');
select is(public.save_official_doc(null, 'noi_quy_ld', '2026-07-01', 'Về việc ban hành Nội quy lao động mới', null, '{}', null) ->> 'number',
  '001/2026/NQ-TGTP', 'Cấp lại số 001 còn trống');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b3","role":"authenticated"}';
select throws_ok($$ select public.save_official_doc(null, 'noi_quy_ld', '2026-06-01', 'x', null, '{}', null) $$, '42501', null, 'Bán vé không soạn nội quy lao động');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}';
select is((select count(*)::int from public.official_docs), 0, 'Nhà xe khác không xem nội quy của nhà xe A');
select is(public.save_official_doc(null, 'noi_quy_ld', '2026-01-05', 'Về việc ban hành Nội quy lao động', null, '{}', null) ->> 'number', '001/2026/NQ', 'Nhà xe B dãy riêng 001');
reset role;
select * from finish();
rollback;
