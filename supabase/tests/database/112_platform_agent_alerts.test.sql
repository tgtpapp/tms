-- Platform AI Agent alerts: separate from tenant notifications and platform-admin only.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000c1', 'platform-alert-admin@test.local', '{}'),
  ('00000000-0000-0000-0000-0000000000c2', 'platform-alert-outsider@test.local', '{}');
insert into public.platform_admins (user_id)
values ('00000000-0000-0000-0000-0000000000c1');

insert into public.platform_agent_alerts (github_run_id, title, body, conclusion, run_url)
values (990001, 'AI Coding Agent đã dừng do lỗi', 'Workflow thất bại · Bước lỗi: Verify application code',
        'failure', 'https://github.com/tgtpapp/tms/actions/runs/990001');

select ok(not has_table_privilege('anon', 'public.platform_agent_alerts', 'SELECT'),
  'Anon không đọc được cảnh báo nền tảng');
select ok(not has_table_privilege('authenticated', 'public.platform_agent_alerts', 'SELECT'),
  'Authenticated không được đọc trực tiếp bảng cảnh báo');
select ok(not has_table_privilege('authenticated', 'public.platform_agent_push_subscriptions', 'SELECT'),
  'Authenticated không được đọc trực tiếp đăng ký push nền tảng');
select ok(has_table_privilege('service_role', 'public.platform_agent_alerts', 'SELECT,INSERT,UPDATE,DELETE'),
  'Chỉ service_role có quyền thao tác bảng cảnh báo');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000c2","role":"authenticated"}';
select throws_ok($$ select * from public.platform_agent_alerts_list() $$, '42501', null,
  'Tài khoản không phải Super Admin không đọc được cảnh báo');

set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000c1","role":"authenticated"}';
select is((select count(*)::int from public.platform_agent_alerts_list()), 1,
  'Super Admin đọc được cảnh báo AI nền tảng');
select lives_ok(
  $$ select public.platform_agent_alert_mark_read((select id from public.platform_agent_alerts_list() limit 1)) $$,
  'Super Admin đánh dấu đã đọc được');
reset role;

select ok((select read_at is not null from public.platform_agent_alerts where github_run_id = 990001),
  'Trạng thái đã đọc được lưu');
select * from finish();
rollback;
