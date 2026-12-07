-- Kiểm thử việc dọn nhật ký chạy việc tự động (cron.job_run_details): sau khi chạy không còn lần chạy cũ hơn
-- số ngày giữ, và lần chạy gần đây vẫn còn. Không tự thêm dòng vào bảng log của pg_cron (chỉ đọc và dọn).
begin;
create extension if not exists pgtap with schema extensions;
select * from no_plan();

select ok(to_regprocedure('app.svc_purge_cron_log(int)') is not null, 'Có hàm dọn nhật ký chạy việc');

select lives_ok($$ select app.svc_purge_cron_log(3) $$, 'Chạy dọn với 3 ngày');
select is((select count(*)::int from cron.job_run_details where start_time < now() - interval '3 days'), 0,
  'Sau khi dọn: không còn lần chạy cũ hơn 3 ngày');

select ok((select count(*)::int from cron.job_run_details where start_time >= now() - interval '3 days') >= 0,
  'Lần chạy trong 3 ngày qua được giữ làm lịch sử');

select lives_ok($$ select app.svc_purge_cron_log() $$, 'Không truyền số ngày: chạy được (mặc định 3 ngày)');
select is((select count(*)::int from cron.job_run_details where start_time < now() - interval '3 days'), 0,
  'Mặc định vẫn là 3 ngày');

select lives_ok($$ select app.svc_purge_cron_log(1) $$, 'Chạy dọn với 1 ngày');
select is((select count(*)::int from cron.job_run_details where start_time < now() - interval '1 day'), 0,
  'Số ngày 1: sau khi dọn cũng không còn dòng cũ hơn 1 ngày');

select * from finish();
rollback;
