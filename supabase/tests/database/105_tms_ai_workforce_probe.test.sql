-- TMS AI – Phase 02.5: kiểm thử hàm dò chỉ-đọc `ai_workforce_probe`.
-- Giao diện AI Command Center dùng hàm này để báo "Trạng thái máy chủ"; nếu probe liệt kê
-- thiếu RPC mà nút bấm vẫn hiện thì sẽ có chức năng "chỉ có giao diện". Bộ test khoá lại điều đó.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'probe-admin@test.local'),
  ('00000000-0000-0000-0000-0000000000b1', 'probe-owner@test.local');

insert into public.platform_bootstrap_allowlist(user_id) values ('00000000-0000-0000-0000-0000000000a1') on conflict do nothing;
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select lives_ok($$ select public.bootstrap_platform_admin() $$, 'Khởi tạo hệ thống');
select lives_ok($$ select public.create_tenant('p25-probe', 'Nhà xe Probe 02.5') $$, 'Tạo nhà xe kiểm thử');
reset role;

select lives_ok(
  $$ select public.svc_register_app_user('00000000-0000-0000-0000-0000000000b1',
       (select id from public.tenants where code = 'p25-probe'), '0900002501', 'Chủ Probe', 'owner') $$,
  'Đăng ký chủ nhà xe kiểm thử');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000b1","role":"authenticated"}';

-- Danh sách probe phải khớp đúng các RPC mà giao diện Phase 02.5 gọi thật.
select is(
  (select count(*) from public.ai_workforce_probe()),
  7::bigint,
  'Probe liệt kê đủ 7 RPC bắt buộc của AI Command Center');

select ok(
  not exists (select 1 from public.ai_workforce_probe() where not is_present or not can_execute),
  'Mọi RPC đều tồn tại và role authenticated gọi được');

select ok(
  exists (select 1 from public.ai_workforce_probe() where name = 'ai_agent_revoke'),
  'Probe có RPC thu hồi quyền nhân viên AI');
select ok(
  exists (select 1 from public.ai_workforce_probe() where name = 'ai_agent_restore'),
  'Probe có RPC khôi phục nhân viên AI');

select ok(
  not has_function_privilege('anon', 'public.ai_workforce_probe()', 'EXECUTE'),
  'anon không được dò trạng thái backend');
select ok(
  has_function_privilege('authenticated', 'public.ai_workforce_probe()', 'EXECUTE'),
  'authenticated được dò trạng thái backend');

reset role;
select * from finish();
rollback;
