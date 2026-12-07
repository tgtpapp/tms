-- =====================================================================
-- Dọn nhật ký chạy việc tự động của PostgreSQL (cron.job_run_details).
-- - 5 việc chạy mỗi phút nên bảng này lớn nhanh (~4.600 dòng/ngày); trước đây không có việc nào dọn.
-- - Mỗi đêm xóa các lần chạy cũ hơn số ngày giữ; chạy lại 2 lần một ngày (khung giờ khác nhau) phòng khi
--   máy chủ bỏ một lần. Chỉ đụng log của pg_cron, không đụng dữ liệu nghiệp vụ.
-- =====================================================================
create or replace function app.svc_purge_cron_log(p_days int default 3)
returns int
language plpgsql security definer set search_path = ''
as $$
declare n int;
begin
  if to_regclass('cron.job_run_details') is null then return 0; end if;
  delete from cron.job_run_details where start_time < now() - make_interval(days => greatest(1, coalesce(p_days, 3)));
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke execute on function app.svc_purge_cron_log(int) from public, anon, authenticated;
grant execute on function app.svc_purge_cron_log(int) to service_role;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('don-log-chay-viec', '25 17 * * *', 'select app.svc_purge_cron_log(3)');   -- 00:25 giờ VN
    perform cron.schedule('don-log-chay-viec-2', '25 5 * * *', 'select app.svc_purge_cron_log(3)');  -- 12:25 giờ VN
  else
    raise notice 'Máy chủ không có pg_cron: không dọn được nhật ký chạy việc';
  end if;
exception when others then
  raise notice 'Không đặt được lịch dọn nhật ký chạy việc (%)', sqlerrm;
end $$;
