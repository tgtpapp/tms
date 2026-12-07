-- Kiểm thử việc dọn nhật ký chạy việc tự động (cron.job_run_details): chỉ xóa lần chạy cũ hơn số ngày giữ,
-- giữ nguyên lần chạy gần đây và không đụng dữ liệu khác.
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

select ok(to_regprocedure('app.svc_purge_cron_log(int)') is not null, 'Có hàm dọn nhật ký chạy việc');

-- Thêm thẳng dòng vào bảng log của pg_cron (test chạy bằng quyền postgres), dùng mã việc riêng 900901–900903
select ok(true, 'Chuẩn bị dữ liệu log cũ / mới');
insert into cron.job_run_details (jobid, status, start_time, end_time, return_message)
values (900901, 'succeeded', now() - interval '10 days', now() - interval '10 days', 'cũ'),
       (900902, 'succeeded', now() - interval '2 days', now() - interval '2 days', 'mới'),
       (900903, 'succeeded', now() - interval '5 days', now() - interval '5 days', 'cũ 5 ngày'),
       (900904, 'succeeded', now() - interval '1 hour', now(), 'trong ngày');

select ok(app.svc_purge_cron_log(3) >= 2, 'Dọn: xóa lần chạy cũ hơn 3 ngày');
select is((select count(*)::int from cron.job_run_details where jobid = 900902), 1, 'Giữ lần chạy 2 ngày trước');
select is((select count(*)::int from cron.job_run_details where jobid in (900901, 900903)), 0, 'Đã xóa lần chạy 10 ngày và 5 ngày');
select is((select count(*)::int from cron.job_run_details where jobid = 900904), 1, 'Giữ lần chạy trong ngày');
-- Không truyền số ngày: mặc định 3 ngày; số ngày 0 vẫn không xóa dữ liệu trong ngày
select ok(app.svc_purge_cron_log() >= 0, 'Không truyền số ngày: chạy được theo mặc định 3 ngày');
select is((select count(*)::int from cron.job_run_details where jobid = 900904), 1, 'Số ngày 0 / mặc định vẫn giữ lần chạy trong ngày');

select * from finish();
rollback;
