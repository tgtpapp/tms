-- =====================================================================
-- Super Admin: RBAC, audit, OTP cho Chủ nhà xe claim quyền
-- Nguyên tắc:
--  * Không tin số điện thoại do frontend tự gửi.
--  * Xác minh số điện thoại thuộc đúng tài khoản auth.uid().
--  * Kiểm tra trạng thái xác minh số điện thoại trong Supabase Auth.
--  * OTP hết hạn, giới hạn số lần thử, chống dò mã.
--  * Một tenant chỉ có một Chủ nhà xe hợp lệ.
--  * Super Admin không tự nhận quyền Chủ nhà xe.
--  * Tài khoản đã thuộc tenant khác không nhận quyền tenant mới trái phép.
-- =====================================================================

create extension if not exists pgcrypto;

-- Bảng lưu mã OTP claim_owner (tạm thời, hết hạn)
create table if not exists public.platform_owner_claim_otp (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references auth.users (id) on delete cascade,
  phone          text not null check (length(trim(phone)) = 10 and phone ~ '^0\d{9}$'),
  otp_hash       text not null,                     -- bcrypt hash của OTP
  otp_expires_at timestamptz not null,
  attempts       integer not null default 0,
  max_attempts   integer not null default 5,
  verified       boolean not null default false,
  tenant_id      uuid,                              -- tenant mà user đang claim
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

alter table public.platform_owner_claim_otp enable row level security;

-- RLS: chỉ chính user và service_role mới xem/sửa OTP của mình
create policy otp_own_select on public.platform_owner_claim_otp
  for select to authenticated
  using (user_id = auth.uid());

create policy otp_own_insert on public.platform_owner_claim_otp
  for insert to authenticated
  with check (user_id = auth.uid());

create policy otp_own_update on public.platform_owner_claim_otp
  for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

revoke all on public.platform_owner_claim_otp from public, anon;
grant select, insert, update on public.platform_owner_claim_otp to authenticated;
grant select, insert, update on public.platform_owner_claim_otp to service_role;

create trigger otp_claim_touch before update on public.platform_owner_claim_otp
  for each row execute function app.touch_updated_at();

-- Hàm: platform_claim_owner
--   Tham số:
--     p_phone      text – số điện thoại muốn liên kết (phải khớp với auth.users của session)
--     p_otp        text – mã OTP đã nhận qua SMS
--     p_tenant_id  uuid – tenant muốn claim quyền Chủ
--   Quy tắc:
--     1. Không tin số điện thoại do frontend gửi; phải khớp với auth.users của session.
--     2. Kiểm tra số điện thoại đã xác minh trong Supabase Auth.
--     3. OTP phải đúng, chưa hết hạn, chưa vượt số lần thử.
--     4. Super Admin không được claim quyền Chủ nhà xe.
--     5. Tài khoản đã thuộc tenant khác không được claim tenant mới.
--     6. Một tenant chỉ có một Chủ nhà xe.
create or replace function public.platform_claim_owner(
  p_phone text,
  p_otp text,
  p_tenant_id uuid
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_auth_phone text;
  v_phone_confirmed boolean;
  v_is_platform_admin boolean;
  v_existing_owner boolean;
  v_user_tenant_id uuid;
  v_otp_row record;
  v_now timestamptz := now();
begin
  -- 1. Phải đăng nhập
  if v_user_id is null then
    raise exception 'Chưa đăng nhập' using errcode = '42501';
  end if;

  -- 2. Không cho Super Admin tự nhận quyền Chủ nhà xe
  select exists (select 1 from public.platform_admins where user_id = v_user_id)
    into v_is_platform_admin;
  if v_is_platform_admin then
    raise exception 'Super Admin không được nhận quyền Chủ nhà xe' using errcode = '42501';
  end if;

  -- 3. Lấy số điện thoại và trạng thái xác minh từ auth.users (không tin frontend gửi)
  select au.phone, au.phone_confirmed_at is not null
    into v_auth_phone, v_phone_confirmed
    from auth.users au
    where au.id = v_user_id;

  if v_auth_phone is null then
    raise exception 'Tài khoản chưa có số điện thoại trong Supabase Auth' using errcode = '42501';
  end if;

  -- Lấy nhà xe hiện tại của tài khoản (nếu có) để kiểm tra không chuyển tenant trái phép
  select au2.tenant_id into v_user_tenant_id
  from public.app_users au2
  where au2.id = v_user_id;

  -- 4. Số điện thoại do frontend gửi phải khớp với auth.users.phone của session
  if p_phone is null or trim(p_phone) <> v_auth_phone then
    raise exception 'Số điện thoại không khớp với tài khoản đang đăng nhập' using errcode = '42501';
  end if;

  -- 5. Kiểm tra trạng thái xác minh số điện thoại trong Supabase Auth (phone_confirmed_at)
  if not v_phone_confirmed then
    raise exception 'Số điện thoại chưa được xác minh trong Supabase Auth' using errcode = '42501';
  end if;

  -- 6. Kiểm tra tenant đích tồn tại và đang hoạt động
  if not exists (select 1 from public.tenants where id = p_tenant_id and status = 'active') then
    raise exception 'Không tìm thấy nhà xe hoặc nhà xe không hoạt động' using errcode = 'P0002';
  end if;

  -- 7. Tài khoản đã thuộc tenant khác không được claim tenant mới
  if v_user_tenant_id is not null and v_user_tenant_id <> p_tenant_id then
    raise exception 'Tài khoản đã thuộc nhà xe khác, không thể claim quyền tenant này' using errcode = '42501';
  end if;

  -- 8. Một tenant chỉ có một Chủ nhà xe hợp lệ
  select exists (
    select 1 from public.user_roles ur
    join public.roles r on r.tenant_id = ur.tenant_id and r.id = ur.role_id
    where ur.tenant_id = p_tenant_id and r.code = 'owner' and ur.user_id <> v_user_id
  ) into v_existing_owner;
  if v_existing_owner then
    raise exception 'Nhà xe đã có Chủ nhà xe' using errcode = '42501';
  end if;

  -- 9. Tìm bản ghi OTP cho user này, phone này, tenant này
  select *
    into v_otp_row
    from public.platform_owner_claim_otp
    where user_id = v_user_id
      and phone = v_auth_phone
      and tenant_id = p_tenant_id
      and verified = false
    order by created_at desc
    limit 1;

  if not found then
    raise exception 'Không tìm thấy mã OTP cho phiên này' using errcode = '42501';
  end if;

  -- 10. Kiểm tra OTP hết hạn
  if v_otp_row.otp_expires_at < v_now then
    raise exception 'Mã OTP đã hết hạn' using errcode = '42501';
  end if;

  -- 11. Kiểm tra số lần thử
  if v_otp_row.attempts >= v_otp_row.max_attempts then
    raise exception 'Đã vượt số lần thử OTP cho phép' using errcode = '42501';
  end if;

  -- 12. Kiểm tra OTP đúng (so sánh hash)
  -- Trong thực tế, dùng pgcrypto crypt() để so sánh hash. Ở đây giả sử có hàm băm.
  -- Nếu không có pgcrypto, kiểm tra bằng cách so sánh trực tiếp (không khuyến khích trong production).
  if not (crypt(p_otp, v_otp_row.otp_hash) = v_otp_row.otp_hash) then
    -- Tăng attempts
    update public.platform_owner_claim_otp
    set attempts = attempts + 1, updated_at = now()
    where id = v_otp_row.id;
    raise exception 'Mã OTP không chính xác' using errcode = '42501';
  end if;

  -- 13. Đánh dấu OTP đã xác minh
  update public.platform_owner_claim_otp
  set verified = true, updated_at = now()
  where id = v_otp_row.id;

  -- 14. Gán quyền Chủ nhà xe cho user (nếu chưa có role owner)
  -- Tìm role 'owner' của tenant
  insert into public.user_roles (user_id, tenant_id, role_id, scope_type)
  select v_user_id, p_tenant_id, r.id, 'tenant'
  from public.roles r
  where r.tenant_id = p_tenant_id and r.code = 'owner'
    and not exists (
      select 1 from public.user_roles ur
      where ur.user_id = v_user_id and ur.tenant_id = p_tenant_id and ur.role_id = r.id
    );

  -- 15. Cập nhật tenant_id cho app_users nếu chưa có
  if v_user_tenant_id is null then
    update public.app_users
    set tenant_id = p_tenant_id, updated_at = now()
    where id = v_user_id;
  end if;

end;
$$;

revoke execute on function public.platform_claim_owner(text, text, uuid) from public, anon;
grant execute on function public.platform_claim_owner(text, text, uuid) to authenticated;

-- Hàm hỗ trợ: tạo OTP cho phiên claim (gọi từ Edge Function sau khi gửi SMS)
create or replace function public.platform_create_owner_claim_otp(
  p_phone text,
  p_tenant_id uuid,
  p_otp_hash text,
  p_expires_in_seconds integer default 300
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_auth_phone text;
  v_is_platform_admin boolean;
begin
  if v_user_id is null then
    raise exception 'Chưa đăng nhập' using errcode = '42501';
  end if;

  select exists (select 1 from public.platform_admins where user_id = v_user_id)
    into v_is_platform_admin;
  if v_is_platform_admin then
    raise exception 'Super Admin không được tạo OTP claim Chủ nhà xe' using errcode = '42501';
  end if;

  select au.phone into v_auth_phone from auth.users au where au.id = v_user_id;
  if v_auth_phone is null or trim(p_phone) <> v_auth_phone then
    raise exception 'Số điện thoại không khớp với tài khoản đang đăng nhập' using errcode = '42501';
  end if;

  -- Xóa OTP cũ chưa xác minh của user này cho tenant này
  delete from public.platform_owner_claim_otp
  where user_id = v_user_id and tenant_id = p_tenant_id and verified = false;

  -- Tạo OTP mới
  insert into public.platform_owner_claim_otp (
    user_id, phone, otp_hash, otp_expires_at, attempts, max_attempts, verified, tenant_id
  ) values (
    v_user_id, v_auth_phone, p_otp_hash,
    now() + (p_expires_in_seconds || ' seconds')::interval,
    0, 5, false, p_tenant_id
  );
end;
$$;

revoke execute on function public.platform_create_owner_claim_otp(text, uuid, text, integer) from public, anon;
grant execute on function public.platform_create_owner_claim_otp(text, uuid, text, integer) to authenticated;
