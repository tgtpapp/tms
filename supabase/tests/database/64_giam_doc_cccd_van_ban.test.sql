-- Kiểm thử hàm doc_company_director: người soạn văn bản đọc được CCCD giám đốc của nhà xe mình,
-- người không có quyền văn bản không đọc được, nhà xe khác không đọc được.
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

-- Dữ liệu CCCD giám đốc: nhà xe A có, nhà xe B không có
insert into public.tenant_private (tenant_id, director_id_no, director_id_date, director_id_place)
  select id, '031073026942', '2021-12-27', 'CỤC TRƯỞNG CỤC CẢNH SÁT QUẢN LÝ HÀNH CHÍNH VỀ TRẬT TỰ XÃ HỘI' from public.tenants where code = 'nha-xe-a'
  on conflict (tenant_id) do update set director_id_no = excluded.director_id_no, director_id_date = excluded.director_id_date, director_id_place = excluded.director_id_place;

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';
select is(public.doc_company_director() ->> 'cccd', '031073026942', 'Chủ A đọc được CCCD giám đốc nhà xe A');
select is(public.doc_company_director() ->> 'cccd_on', '2021-12-27', 'Ngày cấp đúng');
select is(public.doc_company_director() ->> 'cccd_by', 'CỤC TRƯỞNG CỤC CẢNH SÁT QUẢN LÝ HÀNH CHÍNH VỀ TRẬT TỰ XÃ HỘI', 'Nơi cấp đúng');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b3","role":"authenticated"}';
select is(public.doc_company_director(), null, 'Bán vé (không có quyền văn bản) không đọc được CCCD giám đốc');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}';
select is(public.doc_company_director() ->> 'cccd', null, 'Nhà xe B không đọc được CCCD nhà xe A');
reset role;
select finish();
rollback;
