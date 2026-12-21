-- =====================================================================
-- Super Admin: bổ sung throttle cho password-login gateway của portal + thu hồi quyền Super Admin
-- Đây là lớp bổ sung cho UI gateway; Supabase Auth native rate limits vẫn là lớp bảo vệ chính.
-- Chỉ ghi nhận lần thử đăng nhập cấp nền tảng; không đọc dữ liệu nhà xe.
-- =====================================================================

-- Ghi nhận từng lần thử đăng nhập Super Admin (email, trạng thái, thời điểm)
create table public.platform_login_attempts (
  id        bigint generated always as identity primary key,
  email     text not null check (length(trim(email)) > 0),
  status    text not null check (status in ('success', 'failure')),
  created_at timestamptz not null default now()
);
alter table public.platform_login_attempts enable row level security;

create index platform_login_attempts_email_time_idx
  on public.platform_login_attempts (email, created_at desc);

-- Bảng này chỉ dành cho backend; không mở quyền đọc trực tiếp cho trình duyệt.

-- service_role ghi nhận (gọi từ Edge Function / RPC sau xác thực)
revoke all on public.platform_login_attempts from public, anon, authenticated;
grant insert on public.platform_login_attempts to service_role;
grant select on public.platform_login_attempts to service_role;

-- Kiểm tra xem email có bị khóa tạm do quá nhiều lần sai không
-- Trả về: is_locked boolean, failures integer, window_start timestamptz
-- Chỉ service_role (backend được xác thực) được gọi; không cho frontend dò trạng thái email.
create function public.platform_check_login_lockout(p_email text)
returns table (
  is_locked boolean,
  failures integer,
  window_start timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
  v_count integer;
  v_since timestamptz;
  v_last_success timestamptz;
begin
  if length(v_email) = 0 then
    raise exception 'Email không hợp lệ' using errcode = '22023';
  end if;

  -- Một lần đăng nhập thành công reset chuỗi lỗi trước đó.
  select max(created_at) into v_last_success
  from public.platform_login_attempts
  where email = v_email and status = 'success';

  -- Đếm số lần sai trong 15 phút kể từ lần thành công gần nhất.
  select count(*), min(created_at) into v_count, v_since
  from public.platform_login_attempts
  where email = v_email
    and status = 'failure'
    and created_at > greatest(now() - interval '15 minutes', coalesce(v_last_success, '-infinity'::timestamptz));

  if v_count is null then v_count := 0; end if;

  -- Khóa nếu >= 5 lần thất bại trong 15 phút
  is_locked := v_count >= 5;
  failures := v_count;
  window_start := v_since;
  return;
end;
$$;

revoke execute on function public.platform_check_login_lockout(text) from public, anon, authenticated;
grant execute on function public.platform_check_login_lockout(text) to service_role;

-- Ghi nhận một lần thử đăng nhập (gọi sau mỗi lần signInWithPassword)
-- Chỉ service_role (backend Edge Function). Không cho frontend gọi trực tiếp,
-- không cho người dùng tự gửi email / trạng thái tùy ý để giả mạo nhật ký.
create function public.platform_record_login_attempt(p_email text, p_status text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
  v_count integer;
begin
  -- Chuẩn hóa email và kiểm tra hợp lệ
  if length(v_email) = 0 or position('@' in v_email) = 0 then
    raise exception 'Email không hợp lệ' using errcode = '22023';
  end if;

  -- Trạng thái hợp lệ
  if p_status is null or p_status not in ('success', 'failure') then
    raise exception 'Trạng thái đăng nhập không hợp lệ' using errcode = '22023';
  end if;

  -- Khóa theo email để phép đếm + ghi không vượt giới hạn khi nhiều request đồng thời.
  perform pg_advisory_xact_lock(hashtext(v_email));

  -- Giới hạn tần suất: tối đa 10 bản ghi/email/phút (chống spam / ghi log giả)
  select count(*) into v_count
  from public.platform_login_attempts
  where email = v_email
    and created_at > now() - interval '1 minute';
  if v_count >= 10 then
    raise exception 'Quá nhiều yêu cầu ghi nhận, vui lòng thử lại sau' using errcode = '42501';
  end if;

  insert into public.platform_login_attempts (email, status)
  values (v_email, p_status);
end;
$$;

revoke execute on function public.platform_record_login_attempt(text, text) from public, anon, authenticated;
grant execute on function public.platform_record_login_attempt(text, text) to service_role;

-- Thu hồi quyền Super Admin của một tài khoản (xóa khỏi platform_admins)
-- Không thể thu hồi quyền của chính mình.
create function public.platform_lock_admin(p_target_user_id uuid, p_reason text default null)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;

  if p_target_user_id = auth.uid() then
    raise exception 'Không thu hồi quyền của chính mình' using errcode = '42501';
  end if;

  if not exists (select 1 from public.platform_admins where user_id = p_target_user_id) then
    raise exception 'Tài khoản không phải Super Admin' using errcode = 'P0002';
  end if;
  if nullif(trim(p_reason), '') is null then
    raise exception 'Bắt buộc nhập lý do thu hồi quyền Super Admin' using errcode = '22023';
  end if;

  delete from public.platform_admins where user_id = p_target_user_id;

  -- Ghi nhật ký kiểm toán
  insert into public.audit_logs (tenant_id, actor_id, action, entity, entity_id, detail)
  values (
    null,
    auth.uid(),
    'update',
    'platform_admins',
    p_target_user_id::text,
    jsonb_build_object('action', 'lock_admin', 'reason', p_reason)
  );
end;
$$;

revoke execute on function public.platform_lock_admin(uuid, text) from public, anon, authenticated;
grant execute on function public.platform_lock_admin(uuid, text) to authenticated;

