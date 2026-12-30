-- SA05: đối soát run tồn đọng + heartbeat cron (migration 20270116000000).
-- Chạy: supabase test db — tái hiện run kẹt 25–26/12 và xác minh cơ chế reconcile.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

insert into public.platform_self_heal_settings (id, enabled, stop_requested)
values (true, true, false)
on conflict (id) do update set enabled = true, stop_requested = false;

-- Run mẫu: 2 run kẹt queued (25–26/12), 1 run queued còn tươi, 1 running mất tim đập,
-- 1 running có heartbeat tươi, 1 running không heartbeat nhưng còn tươi, 1 run đã chốt.
insert into public.platform_self_heal_runs (id, mode, status, requested_at, details) values
  ('00000000-0000-4000-8000-00000000d001', 'manual', 'queued',    now() - interval '2 days',  '{}'),
  ('00000000-0000-4000-8000-00000000d002', 'manual', 'queued',    now() - interval '1 day',   '{}'),
  ('00000000-0000-4000-8000-00000000d003', 'manual', 'queued',    now() - interval '5 minutes', '{}'),
  ('00000000-0000-4000-8000-00000000d004', 'manual', 'running',   now() - interval '4 hours', jsonb_build_object('worker_last_checked_at', now() - interval '3 hours')),
  ('00000000-0000-4000-8000-00000000d005', 'manual', 'running',   now() - interval '20 minutes', jsonb_build_object('worker_last_checked_at', now() - interval '5 minutes')),
  ('00000000-0000-4000-8000-00000000d006', 'manual', 'running',   now() - interval '20 minutes', '{}'),
  ('00000000-0000-4000-8000-00000000d007', 'manual', 'success',   now() - interval '2 days', '{}'),
  ('00000000-0000-4000-8000-00000000d008', 'manual', 'dispatching', now() - interval '1 day', '{}'),
  ('00000000-0000-4000-8000-00000000d009', 'manual', 'queued',      now() - interval '1 day', jsonb_build_object('issue_number', 9009));

set local role service_role;

-- ------------------------------------------------------- Reconciliation lượt 1
select is(
  (select count(*) from public.platform_self_heal_runs_reconcile_stale(
    30, 90,
    array['00000000-0000-4000-8000-00000000d008']::uuid[],
    array[9009]::bigint[]
  )),
  3::bigint, 'Lượt đầu đối soát 3 run; giữ dispatching/queued có worker GitHub live');

select is(
  (select status from public.platform_self_heal_runs where id = '00000000-0000-4000-8000-00000000d001'),
  'failure', 'Run queued kẹt 2 ngày → failure');
select is(
  (select details->>'reconcile_reason' from public.platform_self_heal_runs where id = '00000000-0000-4000-8000-00000000d001'),
  'stale_pending_no_dispatch', 'Lý do đối soát queued = stale_pending_no_dispatch');
select is(
  (select status from public.platform_self_heal_runs where id = '00000000-0000-4000-8000-00000000d002'),
  'failure', 'Run queued kẹt 1 ngày → failure');
select is(
  (select details->>'reconcile_reason' from public.platform_self_heal_runs where id = '00000000-0000-4000-8000-00000000d004'),
  'stale_worker_lost', 'Running mất tim đập 3 giờ → stale_worker_lost');
select is(
  (select status from public.platform_self_heal_runs where id = '00000000-0000-4000-8000-00000000d004'),
  'failure', 'Running mất tim đập → failure');

-- Chống đóng nhầm + bảo toàn lịch sử
select is(
  (select status from public.platform_self_heal_runs where id = '00000000-0000-4000-8000-00000000d003'),
  'queued', 'Run queued còn tươi (5 phút) KHÔNG được đụng');
select is(
  (select status from public.platform_self_heal_runs where id = '00000000-0000-4000-8000-00000000d005'),
  'running', 'Running còn tim đập tươi (5 phút) KHÔNG được đụng — run đang chạy thật');
select is(
  (select status from public.platform_self_heal_runs where id = '00000000-0000-4000-8000-00000000d006'),
  'running', 'Running mới claim chưa kịp heartbeat KHÔNG được đụng');
select is(
  (select status from public.platform_self_heal_runs where id = '00000000-0000-4000-8000-00000000d007'),
  'success', 'Run đã chốt (success) không bao giờ bị sửa — bảo toàn lịch sử');
select is(
  (select status from public.platform_self_heal_runs where id = '00000000-0000-4000-8000-00000000d008'),
  'dispatching', 'Dispatching quá 1 ngày nhưng có worker run_id live vẫn phải giữ');
select is(
  (select status from public.platform_self_heal_runs where id = '00000000-0000-4000-8000-00000000d009'),
  'queued', 'Queued quá 1 ngày nhưng Issue workflow live vẫn phải giữ');

-- Bằng chứng đối soát được ghi vào details, bản ghi KHÔNG bị xóa
select is(
  (select (details->>'reconciled_at') is not null and details ? 'reconcile_evidence'
    from public.platform_self_heal_runs where id = '00000000-0000-4000-8000-00000000d001'),
  true, 'Run đã đối soát phải còn nguyên bản ghi + bằng chứng reconcile_*');
select is(
  (select jsonb_typeof(details->'reconcile_evidence'->'stale_minutes') = 'number'
    from public.platform_self_heal_runs where id = '00000000-0000-4000-8000-00000000d001'),
  true, 'Bằng chứng phải có số phút stale');

-- --------------------------------------- Reconciliation lượt 2 (idempotent)
select is(
  (select count(*) from public.platform_self_heal_runs_reconcile_stale(
    30, 90,
    array['00000000-0000-4000-8000-00000000d008']::uuid[],
    array[9009]::bigint[]
  )),
  0::bigint, 'Lượt hai với bằng chứng GitHub live không đổi gì thêm (idempotent)');
select is(
  (select count(*) from public.platform_self_heal_runs_reconcile_stale()),
  2::bigint, 'Khi worker không còn active, 2 pending stale được đối soát');
select is(
  (select count(*) from public.platform_self_heal_runs_reconcile_stale()),
  0::bigint, 'Sau khi đã đối soát hết pending stale, lần chạy kế tiếp idempotent');
select is(
  (select count(*) from public.platform_self_heal_runs where status = 'failure' and details ? 'reconcile_reason'),
  5::bigint, 'Đúng 5 run được đối soát sau khi hết bằng chứng worker live');

-- -------------------------------------------- Ngưỡng vô lý bị từ chối
select throws_ok(
  $$ select public.platform_self_heal_runs_reconcile_stale(0, 90) $$,
  '22023', null, 'Ngưỡng pending < 1 bị từ chối');
select throws_ok(
  $$ select public.platform_self_heal_runs_reconcile_stale(30, 0) $$,
  '22023', null, 'Ngưỡng running < 1 bị từ chối');

-- -------------------------------------------- Cron heartbeat
select lives_ok(
  $$ select public.platform_self_heal_cron_heartbeat_record('ticked') $$,
  'Ghi heartbeat tick thành công');
select is(
  (public.platform_self_heal_cron_heartbeat_get() ->> 'last_result'),
  'ticked', 'Heartbeat đọc lại đúng kết quả tick');
select lives_ok(
  $$ select public.platform_self_heal_cron_heartbeat_record('error', 'DB down') $$,
  'Ghi heartbeat khi tick lỗi');
select is(
  (public.platform_self_heal_cron_heartbeat_get() ->> 'last_result'),
  'error', 'Heartbeat lỗi được ghi nhận để cảnh báo');
select is(
  (select last_error from public.platform_self_heal_cron_heartbeats),
  'DB down', 'Chi tiết lỗi được lưu');
select ok(
  (select last_tick_at > now() - interval '1 minute' from public.platform_self_heal_cron_heartbeats),
  'Thời điểm tick cuối được cập nhật');

-- --------------------------------------------- Cô lập quyền
reset role;
select ok(not has_table_privilege('anon', 'public.platform_self_heal_cron_heartbeats', 'SELECT'),
  'anon không được SELECT heartbeat');
select ok(not has_table_privilege('authenticated', 'public.platform_self_heal_cron_heartbeats', 'UPDATE'),
  'authenticated không được UPDATE heartbeat');
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-0000-0000-0000000000a1","role":"authenticated"}';
select throws_ok(
  $$ select public.platform_self_heal_runs_reconcile_stale() $$,
  '42501', null, 'authenticated không được gọi reconcile (chỉ service_role)');

select * from finish();
rollback;
