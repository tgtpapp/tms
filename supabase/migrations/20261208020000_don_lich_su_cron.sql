-- Lịch sử chạy việc định kỳ (cron.job_run_details) tăng khoảng 4.600 dòng mỗi ngày: tự dọn, chỉ giữ 7 ngày gần nhất
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('don-lich-su-cron', '40 17 * * *', 'delete from cron.job_run_details where end_time < now() - interval ''7 days''');   -- 00:40 giờ VN
  else
    raise notice 'Máy chủ không có pg_cron: lịch sử cron không tự dọn';
  end if;
exception when others then
  raise notice 'Không đặt được lịch dọn lịch sử cron (%)', sqlerrm;
end $$;
