-- =====================================================================
-- Super Admin: RBAC, audit; claim Chủ nhà xe dựa trên phone verification của Supabase Auth
-- Nguyên tắc:
--  * Supabase Auth tự tạo, gửi SMS OTP và xác minh mã; client không tự tạo hash.
--  * Chỉ chấp nhận phone_confirmed_at của auth.users cho đúng auth.uid().
--  * Số điện thoại Auth và hồ sơ người dùng phải khớp số liên hệ tenant.
--  * Một tenant chỉ có một Chủ nhà xe hợp lệ; khóa tenant để chống claim đồng thời.
--  * Super Admin không tự nhận quyền Chủ nhà xe.
--  * Tài khoản đã thuộc tenant khác không nhận quyền tenant mới trái phép.
-- =====================================================================

-- OTP tự quản lý cũ bị loại bỏ: client không được tạo hash hoặc sửa số lần thử.
-- Việc gửi/xác minh SMS dùng Supabase Auth (updateUser({ phone }) + verifyOtp(type=phone_change)).
-- Auth chỉ đánh dấu phone_confirmed_at sau khi mã do máy chủ gửi được xác minh.
drop function if exists public.platform_create_owner_claim_otp(text, uuid, text, integer);
drop function if exists public.platform_claim_owner(text, text, uuid);
drop table if exists public.platform_owner_claim_otp cascade;

-- Claim Chủ nhà xe chỉ dựa trên số điện thoại đã được Supabase Auth xác minh.
-- Bắt buộc số điện thoại Auth, hồ sơ app_users và số liên hệ tenant phải trùng nhau.
create or replace function public.platform_claim_owner(p_tenant_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_auth_phone text;
  v_auth_phone_digits text;
  v_tenant_phone text;
  v_tenant_phone_digits text;
  v_user_phone text;
  v_user_phone_digits text;
  v_phone_confirmed boolean;
  v_is_platform_admin boolean;
  v_user_tenant_id uuid;
  v_user_status text;
  v_existing_owner boolean;
  v_owner_role_id uuid;
begin
  if v_user_id is null then
    raise exception 'Chưa đăng nhập' using errcode = '42501';
  end if;

  select exists (
    select 1 from public.platform_admins where user_id = v_user_id
  ) into v_is_platform_admin;
  if v_is_platform_admin then
    raise exception 'Super Admin không được nhận quyền Chủ nhà xe' using errcode = '42501';
  end if;

  select au.phone, au.phone_confirmed_at is not null
    into v_auth_phone, v_phone_confirmed
  from auth.users au
  where au.id = v_user_id;

  if v_auth_phone is null or not coalesce(v_phone_confirmed, false) then
    raise exception 'Số điện thoại chưa được xác minh trong Supabase Auth' using errcode = '42501';
  end if;

  -- Khóa dòng tenant để hai yêu cầu claim đồng thời không thể cùng vượt kiểm tra owner.
  select t.phone into v_tenant_phone
  from public.tenants t
  where t.id = p_tenant_id and t.status = 'active'
  for update;

  if not found or v_tenant_phone is null or trim(v_tenant_phone) = '' then
    raise exception 'Nhà xe không tồn tại, chưa hoạt động hoặc chưa khai báo số điện thoại liên hệ'
      using errcode = 'P0002';
  end if;

  select u.tenant_id, u.phone, u.status
    into v_user_tenant_id, v_user_phone, v_user_status
  from public.app_users u
  where u.id = v_user_id
  for update;

  if not found then
    raise exception 'Tài khoản chưa có hồ sơ người dùng hợp lệ' using errcode = '42501';
  end if;
  if v_user_status <> 'active' then
    raise exception 'Tài khoản đang bị khóa, không thể nhận quyền Chủ nhà xe' using errcode = '42501';
  end if;

  if v_user_tenant_id is not null and v_user_tenant_id <> p_tenant_id then
    raise exception 'Tài khoản đã thuộc nhà xe khác, không thể claim nhà xe này' using errcode = '42501';
  end if;

  -- Chuẩn hóa E.164 Việt Nam (+84...) về số nội địa 0xxxxxxxxx trước khi so sánh.
  v_auth_phone_digits := regexp_replace(v_auth_phone, '[^0-9]', '', 'g');
  v_tenant_phone_digits := regexp_replace(v_tenant_phone, '[^0-9]', '', 'g');
  v_user_phone_digits := regexp_replace(v_user_phone, '[^0-9]', '', 'g');

  if length(v_auth_phone_digits) = 11 and left(v_auth_phone_digits, 2) = '84' then
    v_auth_phone_digits := '0' || substr(v_auth_phone_digits, 3);
  end if;
  if length(v_tenant_phone_digits) = 11 and left(v_tenant_phone_digits, 2) = '84' then
    v_tenant_phone_digits := '0' || substr(v_tenant_phone_digits, 3);
  end if;
  if length(v_user_phone_digits) = 11 and left(v_user_phone_digits, 2) = '84' then
    v_user_phone_digits := '0' || substr(v_user_phone_digits, 3);
  end if;

  if v_auth_phone_digits <> v_tenant_phone_digits
     or v_user_phone_digits <> v_tenant_phone_digits then
    raise exception 'Số điện thoại đã xác minh không khớp số liên hệ đăng ký của nhà xe'
      using errcode = '42501';
  end if;

  select exists (
    select 1
    from public.user_roles ur
    join public.roles r on r.tenant_id = ur.tenant_id and r.id = ur.role_id
    where ur.tenant_id = p_tenant_id
      and r.code = 'owner'
      and ur.user_id <> v_user_id
  ) into v_existing_owner;

  if v_existing_owner then
    raise exception 'Nhà xe đã có Chủ nhà xe' using errcode = '42501';
  end if;

  select r.id into v_owner_role_id
  from public.roles r
  where r.tenant_id = p_tenant_id and r.code = 'owner'
  limit 1;

  if v_owner_role_id is null then
    raise exception 'Nhà xe chưa được khởi tạo vai trò Chủ nhà xe' using errcode = 'P0002';
  end if;

  insert into public.user_roles (user_id, tenant_id, role_id, scope_type)
  select v_user_id, p_tenant_id, v_owner_role_id, 'tenant'
  where not exists (
    select 1 from public.user_roles ur
    where ur.user_id = v_user_id
      and ur.tenant_id = p_tenant_id
      and ur.role_id = v_owner_role_id
  );

  update public.app_users
  set tenant_id = p_tenant_id, updated_at = now()
  where id = v_user_id;

  -- Owner claim is a platform lifecycle event, not a tenant operations log.
  -- Keep only the tenant/user identifiers needed for platform accountability; never store the phone itself.
  insert into public.audit_logs (tenant_id, actor_id, action, entity, entity_id, detail)
  values (
    null,
    v_user_id,
    'update',
    'tenant_owner',
    p_tenant_id::text,
    jsonb_build_object(
      'action', 'claim_owner',
      'tenant_id', p_tenant_id,
      'user_id', v_user_id,
      'phone_verified', true
    )
  );
end;
$$;

revoke execute on function public.platform_claim_owner(uuid) from public, anon;
grant execute on function public.platform_claim_owner(uuid) to authenticated;
