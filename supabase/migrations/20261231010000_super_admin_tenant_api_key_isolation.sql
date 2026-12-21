-- =====================================================================
-- Super Admin: API Key Vault – cách ly theo tenant (platform vs tenant)
-- Nguyên tắc:
--  * Mọi RPC SECURITY DEFINER phải xác thực quyền bên trong hàm.
--  * Scope 'platform': chỉ app.is_platform_admin() được thao tác.
--  * Scope 'tenant': chỉ được thao tác tenant của phiên đang xác thực
--    (app.current_tenant_id()); không cho truyền tenant_id tùy ý.
--  * Không bao giờ trả plaintext API Key về frontend.
--  * Kiểm tra quyền cả ở RPC lẫn Edge Function.
-- =====================================================================

-- 1. Bổ sung cột tenant_id vào bảng provider_credentials (nếu chưa có)
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'app' and table_name = 'provider_credentials' and column_name = 'tenant_id'
  ) then
    alter table app.provider_credentials
      add column tenant_id uuid references public.tenants (id) on delete cascade;
  end if;
end $$;

-- Chỉ service_role đọc/ghi cột mới (frontend không đọc trực tiếp)
grant select, insert, update, delete on app.provider_credentials to service_role;

-- Bật RLS cho bảng nếu chưa bật
alter table app.provider_credentials enable row level security;

-- Xóa các policy cũ có thể tồn tại (để tạo lại sạch)
drop policy if exists provider_credentials_platform_select on app.provider_credentials;
drop policy if exists provider_credentials_platform_insert on app.provider_credentials;
drop policy if exists provider_credentials_platform_update on app.provider_credentials;
drop policy if exists provider_credentials_platform_delete on app.provider_credentials;
drop policy if exists provider_credentials_tenant_select on app.provider_credentials;
drop policy if exists provider_credentials_tenant_insert on app.provider_credentials;
drop policy if exists provider_credentials_tenant_update on app.provider_credentials;
drop policy if exists provider_credentials_tenant_delete on app.provider_credentials;

-- Policy platform: chỉ Super Admin (is_platform_admin) và tenant_id IS NULL
create policy provider_credentials_platform_select on app.provider_credentials
  for select to authenticated
  using (tenant_id is null and app.is_platform_admin());

create policy provider_credentials_platform_insert on app.provider_credentials
  for insert to authenticated
  with check (tenant_id is null and app.is_platform_admin());

create policy provider_credentials_platform_update on app.provider_credentials
  for update to authenticated
  using (tenant_id is null and app.is_platform_admin())
  with check (tenant_id is null and app.is_platform_admin());

create policy provider_credentials_platform_delete on app.provider_credentials
  for delete to authenticated
  using (tenant_id is null and app.is_platform_admin());

-- Policy tenant: chỉ được thao tác tenant của phiên hiện tại (app.current_tenant_id())
-- Không cho truyền tenant_id tùy ý để vượt quyền.
create policy provider_credentials_tenant_select on app.provider_credentials
  for select to authenticated
  using (tenant_id is not null
         and tenant_id = app.current_tenant_id());

create policy provider_credentials_tenant_insert on app.provider_credentials
  for insert to authenticated
  with check (tenant_id is not null
              and tenant_id = app.current_tenant_id());

create policy provider_credentials_tenant_update on app.provider_credentials
  for update to authenticated
  using (tenant_id is not null
         and tenant_id = app.current_tenant_id())
  with check (tenant_id is not null
              and tenant_id = app.current_tenant_id());

create policy provider_credentials_tenant_delete on app.provider_credentials
  for delete to authenticated
  using (tenant_id is not null
         and tenant_id = app.current_tenant_id());

-- 2. Hàm đồng bộ scope: tenant_id IS NULL → 'platform', tenant_id IS NOT NULL → 'tenant'
-- Viết bằng IF/ELSE, không dùng biểu thức ternary ? :, không dùng COALESCE trộn UUID và TEXT.
create or replace function app.sync_provider_secret_scope(p_tenant_id uuid)
returns text
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_scope text;
begin
  if p_tenant_id is null then
    v_scope := 'platform';
  else
    v_scope := 'tenant';
  end if;
  return v_scope;
end;
$$;

-- Hàm nội bộ, chỉ service_role gọi qua các RPC SECURITY DEFINER;
-- thu hồi khỏi PUBLIC/anon/authenticated để không bị dò từ trình duyệt.
revoke all on function app.sync_provider_secret_scope(uuid) from public, anon, authenticated;

-- 3. RPC: platform_provider_secret_set – lưu/ghi đè API Key Vault
--   * platform scope: chỉ is_platform_admin, tenant_id phải NULL
--   * tenant scope: tenant_id phải bằng app.current_tenant_id(), không cho vượt quyền
--   * Không trả plaintext về frontend
create or replace function public.platform_provider_secret_set(
  p_provider_id uuid,
  p_secret_key text,
  p_encrypted_value text,
  p_tenant_id uuid default null
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_scope text := app.sync_provider_secret_scope(p_tenant_id);
  v_exists boolean;
begin
  -- Xác thực quyền ngay bên trong hàm
  if v_scope = 'platform' then
    if not app.is_platform_admin() then
      raise exception 'Chỉ Super Admin được thiết lập API Key nền tảng' using errcode = '42501';
    end if;
    -- Platform secret phải có tenant_id IS NULL
    if p_tenant_id is not null then
      raise exception 'API Key nền tảng không được gắn tenant_id' using errcode = '42501';
    end if;
  else
    -- Tenant scope: chỉ được thao tác tenant của phiên hiện tại;
    -- Super Admin được thao tác mọi tenant.
    if p_tenant_id is null then
      raise exception 'API Key tenant phải chỉ định tenant_id' using errcode = '42501';
    end if;
    if not app.is_platform_admin() and p_tenant_id <> app.current_tenant_id() then
      raise exception 'Không được thao tác API Key của tenant khác' using errcode = '42501';
    end if;
  end if;

  -- Kiểm tra provider tồn tại
  if not exists (select 1 from app.infrastructure_providers where id = p_provider_id) then
    raise exception 'Không tìm thấy nhà cung cấp hạ tầng' using errcode = 'P0002';
  end if;

  -- Upsert: cập nhật nếu đã tồn tại, chèn nếu chưa
  select exists (
    select 1 from app.provider_credentials
    where provider_id = p_provider_id and secret_key = p_secret_key and tenant_id is not distinct from p_tenant_id
  ) into v_exists;

  if v_exists then
    update app.provider_credentials
    set encrypted_value = p_encrypted_value, updated_at = now()
    where provider_id = p_provider_id and secret_key = p_secret_key and tenant_id is not distinct from p_tenant_id;
  else
    insert into app.provider_credentials (provider_id, secret_key, encrypted_value, tenant_id)
    values (p_provider_id, p_secret_key, p_encrypted_value, p_tenant_id);
  end if;
end;
$$;

revoke execute on function public.platform_provider_secret_set(uuid, text, text, uuid) from public, anon;
grant execute on function public.platform_provider_secret_set(uuid, text, text, uuid) to authenticated, service_role;

-- 4. RPC: platform_provider_secret_status – xem trạng thái (không trả plaintext)
--   Trả về: có key hay chưa, lần cập nhật cuối, scope, tenant_id (mã hoá)
create or replace function public.platform_provider_secret_status(
  p_provider_id uuid,
  p_tenant_id uuid default null
)
returns table (
  has_secret boolean,
  scope text,
  tenant_id uuid,
  updated_at timestamptz
)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_scope text := app.sync_provider_secret_scope(p_tenant_id);
begin
  if v_scope = 'platform' then
    if not app.is_platform_admin() then
      raise exception 'Chỉ Super Admin được xem trạng thái API Key nền tảng' using errcode = '42501';
    end if;
    return query
    select
      exists (select 1 from app.provider_credentials pc
              where pc.provider_id = p_provider_id and pc.tenant_id is null) as has_secret,
      'platform'::text as scope,
      null::uuid as tenant_id,
      (select max(pc.updated_at) from app.provider_credentials pc
       where pc.provider_id = p_provider_id and pc.tenant_id is null) as updated_at;
  else
    if p_tenant_id is null then
      raise exception 'Phải chỉ định tenant_id' using errcode = '42501';
    end if;
    if not app.is_platform_admin() and p_tenant_id <> app.current_tenant_id() then
      raise exception 'Không được xem trạng thái API Key của tenant khác' using errcode = '42501';
    end if;
    return query
    select
      exists (select 1 from app.provider_credentials pc
              where pc.provider_id = p_provider_id and pc.tenant_id = p_tenant_id) as has_secret,
      'tenant'::text as scope,
      p_tenant_id as tenant_id,
      (select max(pc.updated_at) from app.provider_credentials pc
       where pc.provider_id = p_provider_id and pc.tenant_id = p_tenant_id) as updated_at;
  end if;
end;
$$;

revoke execute on function public.platform_provider_secret_status(uuid, uuid) from public, anon;
grant execute on function public.platform_provider_secret_status(uuid, uuid) to authenticated, service_role;

-- 5. RPC: platform_provider_secret_revoke – xóa API Key
--   Các quy tắc kiểm tra tương tự platform_provider_secret_set
create or replace function public.platform_provider_secret_revoke(
  p_provider_id uuid,
  p_secret_key text,
  p_tenant_id uuid default null
)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_scope text := app.sync_provider_secret_scope(p_tenant_id);
begin
  if v_scope = 'platform' then
    if not app.is_platform_admin() then
      raise exception 'Chỉ Super Admin được thu hồi API Key nền tảng' using errcode = '42501';
    end if;
    if p_tenant_id is not null then
      raise exception 'API Key nền tảng không được gắn tenant_id' using errcode = '42501';
    end if;
  else
    if p_tenant_id is null then
      raise exception 'Phải chỉ định tenant_id' using errcode = '42501';
    end if;
    if not app.is_platform_admin() and p_tenant_id <> app.current_tenant_id() then
      raise exception 'Không được thu hồi API Key của tenant khác' using errcode = '42501';
    end if;
  end if;

  delete from app.provider_credentials
  where provider_id = p_provider_id and secret_key = p_secret_key and tenant_id is not distinct from p_tenant_id;
end;
$$;

revoke execute on function public.platform_provider_secret_revoke(uuid, text, uuid) from public, anon;
grant execute on function public.platform_provider_secret_revoke(uuid, text, uuid) to authenticated, service_role;

-- 6. Hàm đọc secret (chỉ service_role gọi) – phân biệt platform vs tenant scope
--   Platform mặc định chỉ đọc tenant_id IS NULL.
--   Tenant chỉ đọc key của chính tenant được xác thực.
create or replace function public.svc_platform_provider_secret(
  p_provider_id uuid,
  p_tenant_id uuid default null
)
returns table (
  secret_key text,
  encrypted_value text,
  scope text,
  tenant_id uuid
)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_scope text := app.sync_provider_secret_scope(p_tenant_id);
begin
  if v_scope = 'platform' then
    if not app.is_platform_admin() then
      raise exception 'Chỉ Super Admin được đọc API Key nền tảng' using errcode = '42501';
    end if;
    return query
    select secret_key, encrypted_value, 'platform'::text as scope, null::uuid as tenant_id
    from app.provider_credentials
    where provider_id = p_provider_id and tenant_id is null;
  else
    if p_tenant_id is null then
      raise exception 'Phải chỉ định tenant_id' using errcode = '42501';
    end if;
    if not app.is_platform_admin() and p_tenant_id <> app.current_tenant_id() then
      raise exception 'Không được đọc API Key của tenant khác' using errcode = '42501';
    end if;
    return query
    select secret_key, encrypted_value, 'tenant'::text as scope, p_tenant_id as tenant_id
    from app.provider_credentials
    where provider_id = p_provider_id and tenant_id = p_tenant_id;
  end if;
end;
$$;

revoke all on function public.svc_platform_provider_secret(uuid, uuid) from public, anon, authenticated;
grant execute on function public.svc_platform_provider_secret(uuid, uuid) to service_role;

-- 7. Ghi nhật ký kiểm toán khi thiết lập/thu hồi API Key (dùng platform_write_audit nếu có)
--    (Bổ sung; không làm thay đổi migration đã triển khai)
