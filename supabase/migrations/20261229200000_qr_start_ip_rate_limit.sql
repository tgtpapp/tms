-- Giới hạn tạo phiên đăng nhập QR theo IP do Supabase Platform đặt tại cf-connecting-ip.
-- Không tin IP do client gửi trong body hoặc các header chuyển tiếp tùy ý.
create table if not exists public.qr_start_attempts (
  ip_hash text not null,
  created_at timestamptz not null default now()
);

create index if not exists qr_start_attempts_ip_created_idx
  on public.qr_start_attempts (ip_hash, created_at desc);

alter table public.qr_start_attempts enable row level security;
revoke all on public.qr_start_attempts from public, anon, authenticated;

create or replace function public.qr_start(p_name text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_secret text := encode(extensions.gen_random_bytes(24), 'hex');
  v_id uuid;
  v_headers jsonb;
  v_ip text;
  v_ip_hash text;
  v_attempts integer;
begin
  v_headers := coalesce(
    nullif(pg_catalog.current_setting('request.headers', true), '')::jsonb,
    '{}'::jsonb
  );
  v_ip := nullif(pg_catalog.btrim(coalesce(v_headers ->> 'cf-connecting-ip', '')), '');

  if v_ip is null then
    raise exception 'Không xác định được địa chỉ kết nối, vui lòng thử lại'
      using errcode = '42501';
  end if;

  begin
    v_ip := (v_ip::inet)::text;
  exception when others then
    raise exception 'Thông tin kết nối không hợp lệ' using errcode = '42501';
  end;

  -- Chỉ lưu SHA-256 của IP trong bảng giới hạn tần suất.
  v_ip_hash := encode(extensions.digest(v_ip, 'sha256'), 'hex');

  -- Khóa theo IP để các yêu cầu đồng thời không vượt qua giới hạn.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_ip_hash, 0));

  delete from public.qr_start_attempts
   where created_at < now() - interval '1 day';

  select count(*)::integer
    into v_attempts
    from public.qr_start_attempts
   where ip_hash = v_ip_hash
     and created_at > now() - interval '10 minutes';

  if v_attempts >= 10 then
    raise exception 'Bạn tạo mã QR quá nhiều lần. Vui lòng đợi ít phút rồi thử lại.'
      using errcode = '53000';
  end if;

  insert into public.qr_start_attempts (ip_hash) values (v_ip_hash);

  -- Giữ nguyên dọn dẹp và ngưỡng bảo vệ tổng thể hiện tại.
  delete from public.qr_logins where created_at < now() - interval '1 day';
  if (
    select count(*) from public.qr_logins
     where created_at > now() - interval '10 minutes'
  ) > 5000 then
    raise exception 'Đang quá tải, thử lại sau ít phút' using errcode = '53000';
  end if;

  insert into public.qr_logins (secret_hash, name)
  values (
    encode(extensions.digest(v_secret, 'sha256'), 'hex'),
    nullif(left(trim(coalesce(p_name, '')), 120), '')
  )
  returning id into v_id;

  return jsonb_build_object('id', v_id, 'secret', v_secret);
end;
$function$;
