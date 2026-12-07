-- Kiểm thử việc dọn nhật ký chạy việc tự động (cron.job_run_details): chỉ xóa lần chạy cũ hơn số ngày giữ,
-- giữ nguyên lần chạy gần đây và không đụng dữ liệu khác.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

select ok(to_regprocedure('app.svc_purge_cron_log(int)') is not null, 'Có hàm dọn nhật ký chạy việc');

insert into cron.job_run_details (jobid, status, start_time, end_time, return_message)
values (999, 'succeeded', now() - interval '10 days', now() - interval '10 days', 'cũ'),
       (999, 'succeeded', now() - interval '2 days', now() - interval '2 days', 'mới');

select ok(app.svc_purge_cron_log(3) >= 1, 'Dọn: xóa lần chạy cũ hơn 3 ngày');
select is((select count(*)::int from cron.job_run_details where jobid = 999), 1, 'Giữ lần chạy gần đây');
select is((select count(*)::int from cron.job_run_details where jobid = 999 and return_message = 'mới'), 1, 'Đúng dòng còn lại');
-- Không truyền số ngày: mặc định 3 ngày
insert into cron.job_run_details (jobid, status, start_time, end_time) values (999, 'succeeded', now() - interval '5 days', now() - interval '5 days');
select ok(app.svc_purge_cron_log() >= 1, 'Không truyền số ngày: vẫn dọn theo mặc định 3 ngày');
-- Số ngày nhỏ hơn 1 vẫn không xóa dữ liệu trong ngày
insert into cron.job_run_details (jobid, status, start_time, end_time) values (999, 'succeeded', now() - interval '1 hour', now());
select is(app.svc_purge_cron_log(0), 0, 'Số ngày 0 vẫn giữ lần chạy trong ngày');

select * from finish();
rollback;
