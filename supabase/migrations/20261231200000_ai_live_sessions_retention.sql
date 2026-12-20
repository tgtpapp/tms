-- =====================================================================
-- Lưu trữ có giới hạn cho nhật ký Trợ lý AI Đa phương thức (Gemini Live).
-- `ai_live_sessions.transcript` là dữ liệu cá nhân (lời nói người dùng), hiện không có
-- đường dọn nên bảng chỉ phình thêm. Giữ 90 ngày như nhật ký thao tác (chốt 19/11/2026),
-- xóa hẳn bản cũ, chạy mỗi đêm bằng pg_cron.
-- KHÔNG đụng `ai_activity_log` (cố ý bất biến kể cả service_role) và không đụng dữ liệu nghiệp vụ.
-- =====================================================================
create or replace function app.svc_ai_live_purge(p_keep_days integer default 90)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_days integer := coalesce(p_keep_days, 90);
  n integer;
begin
  if v_days < 30 or v_days > 730 then
    raise exception 'Số ngày giữ nhật ký trợ lý AI phải từ 30 đến 730' using errcode = '22023';
  end if;
  delete from public.ai_live_sessions s
   where s.ended_at < now() - make_interval(days => v_days);
  get diagnostics n = row_count;
  return n;
end;
$$;

revoke execute on function app.svc_ai_live_purge(integer) from public, anon, authenticated;
grant execute on function app.svc_ai_live_purge(integer) to service_role;

comment on function app.svc_ai_live_purge(integer) is
  'Dọn nhật ký phiên Trợ lý giọng nói cũ hơn số ngày giữ (mặc định 90, cho phép 30–730); chỉ máy chủ gọi được.';

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('don-nhat-ky-ai-live', '35 17 * * *', 'select app.svc_ai_live_purge()');  -- 00:35 giờ VN
  else
    raise notice 'Máy chủ không có pg_cron: nhật ký trợ lý AI không tự dọn';
  end if;
exception when others then
  raise notice 'Không đặt được lịch dọn nhật ký trợ lý AI (%)', sqlerrm;
end;
$$;
