-- Màn hình Super Admin → Hạ tầng phải gọi được RPC thật từ trình duyệt:
-- wrapper public.infrastructure_list() chỉ Super Admin, không lộ bảng app.*.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000f001', 'infra-admin@test.local'),
  ('00000000-0000-0000-0000-00000000f002', 'infra-user@test.local');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000f001","role":"authenticated"}';
select lives_ok($$ select public.bootstrap_platform_admin() $$, 'Khởi tạo Super Admin');
select lives_ok($$ select count(*) from public.infrastructure_list() $$, 'Super Admin gọi được public.infrastructure_list()');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-00000000f002","role":"authenticated"}';
select throws_ok($$ select * from public.infrastructure_list() $$, '42501', null,
  'Người dùng thường không xem được hạ tầng nền tảng');
reset role;

set local role anon;
select throws_ok($$ select * from public.infrastructure_list() $$, '42501', null,
  'Khách chưa đăng nhập không gọi được RPC hạ tầng');
reset role;

select * from finish();
rollback;
