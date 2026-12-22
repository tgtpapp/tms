-- TMS AI Coding Agent tasks: platform-admin only, redaction, idempotency, rate limit and workspace lock.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000d1', 'coding-admin@test.local', '{}'),
  ('00000000-0000-0000-0000-0000000000d2', 'coding-tenant-owner@test.local', '{}');

insert into public.platform_admins (user_id)
values ('00000000-0000-0000-0000-0000000000d1');

select ok(not has_table_privilege('anon', 'public.platform_coding_tasks', 'SELECT'),
  'Anon không đọc được bảng tác vụ coding nền tảng');
select ok(not has_table_privilege('authenticated', 'public.platform_coding_tasks', 'SELECT,INSERT,UPDATE,DELETE'),
  'Authenticated không được truy cập trực tiếp bảng tác vụ coding');
select ok(has_table_privilege('service_role', 'public.platform_coding_tasks', 'SELECT,INSERT,UPDATE,DELETE'),
  'Chỉ service_role thao tác trực tiếp bảng tác vụ coding');

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000d2","role":"authenticated"}';
select throws_ok($$ select * from public.platform_coding_task_list() $$, '42501', null,
  'Tenant owner không đọc được tác vụ coding nền tảng');
select throws_ok(
  $$ select * from public.platform_coding_task_create('Tự ý sửa code', 'tenant-task-0001', null) $$,
  '42501', null, 'Tenant owner không gửi được tác vụ coding nền tảng');
select throws_ok($$ select * from public.platform_coding_tasks limit 1 $$, '42501', null,
  'Tenant owner không đọc trực tiếp bảng tác vụ coding');

set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated"}';
select lives_ok(
  $$ select * from public.platform_coding_task_create(
    'Sửa nút lưu; api_key=sk-abcdefghijklmnopqrstuv', 'coding-task-0001', null
  ) $$,
  'Super Admin tạo được tác vụ coding'
);
select is(
  (select deduplicated from public.platform_coding_task_create(
    'Sửa nút lưu; api_key=sk-abcdefghijklmnopqrstuv', 'coding-task-0001', null
  )),
  true, 'Gửi trùng cùng idempotency key được nhận diện'
);
select is(
  (select task_id from public.platform_coding_task_create('Nội dung khác', 'coding-task-0001', null)),
  (select id from public.platform_coding_task_list() limit 1),
  'Gửi trùng trả về đúng tác vụ cũ'
);
select is((select count(*)::int from public.platform_coding_task_list()), 1,
  'Gửi trùng không tạo thêm tác vụ');
select throws_ok(
  $$ select * from public.platform_coding_task_create('Tác vụ thứ hai khi đang chạy', 'coding-task-lock', null) $$,
  '55P03', null, 'Không cho tạo tác vụ thứ hai khi workspace đang có tác vụ hoạt động'
);
reset role;
select is((select count(*)::int from public.platform_coding_tasks), 1,
  'Khóa tuần tự giữ đúng một tác vụ khi bị chặn');
select ok((select request_text like '%[REDACTED]%' from public.platform_coding_tasks where idempotency_key = 'coding-task-0001'),
  'Nội dung yêu cầu đã che khóa API trước khi lưu');
select ok((select request_text not like '%abcdefghijklmnopqrstuv%' from public.platform_coding_tasks where idempotency_key = 'coding-task-0001'),
  'Không lưu khóa API thô trong tác vụ coding');
update public.platform_coding_tasks set status = 'completed' where idempotency_key = 'coding-task-0001';

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated"}';
select lives_ok(
  $$ select * from public.platform_coding_task_create('Tác vụ tiếp theo 2', 'coding-task-0002', null) $$,
  'Tạo được tác vụ mới sau khi tác vụ trước hoàn tất'
);
reset role;
update public.platform_coding_tasks set status = 'completed' where idempotency_key = 'coding-task-0002';

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated"}';
select lives_ok(
  $$ select * from public.platform_coding_task_create('Tác vụ tiếp theo 3', 'coding-task-0003', null) $$,
  'Tạo được tác vụ thứ 3 trong cửa sổ giới hạn'
);
reset role;
update public.platform_coding_tasks set status = 'completed' where idempotency_key = 'coding-task-0003';

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated"}';
select lives_ok(
  $$ select * from public.platform_coding_task_create('Tác vụ tiếp theo 4', 'coding-task-0004', null) $$,
  'Tạo được tác vụ thứ 4 trong cửa sổ giới hạn'
);
reset role;
update public.platform_coding_tasks set status = 'completed' where idempotency_key = 'coding-task-0004';

set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000d1","role":"authenticated"}';
select lives_ok(
  $$ select * from public.platform_coding_task_create('Tác vụ tiếp theo 5', 'coding-task-0005', null) $$,
  'Tạo được tác vụ thứ 5 trong cửa sổ giới hạn'
);
select throws_ok(
  $$ select * from public.platform_coding_task_create('Tác vụ thứ 6 vượt giới hạn', 'coding-task-0006', null) $$,
  '54000', null, 'Rate limit chặn tác vụ thứ 6 trong 10 phút'
);
select is((select count(*)::int from public.platform_coding_task_list()), 5,
  'Danh sách trả đúng 5 tác vụ đã tạo');
reset role;

select ok(exists (
  select 1 from public.audit_logs
  where entity = 'platform_coding_task' and action = 'create'
), 'Tạo tác vụ coding được ghi nhật ký kiểm toán nền tảng');

select * from finish();
rollback;
