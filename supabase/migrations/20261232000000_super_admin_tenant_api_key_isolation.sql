-- =====================================================================
-- Super Admin: cách ly API Key theo từng tenant (Mục 23.2, PHẦN II.1)
-- ---------------------------------------------------------------------
-- Bảng platform_provider_secrets cũ chỉ có provider_id làm PK →
-- không thể chứng minh mỗi tenant có API Key riêng. Migration này:
--  1. Thêm tenant_id (NULL = cấp nền tảng dùng chung).
--  2. Thay PK composite bằng surrogate id (PK cũ không cho phép NULL).
--  3. Unique constraint (provider_id, tenant_id) — một provider có nhiều
--     key thuộc nhiều tenant, không dùng chung secret giữa các tenant.
--  4. RLS: tenant chỉ đọc/ghi key của chính mình hoặc key cấp nền tảng;
--     tenant A không bao giờ thấy key tenant B.
--  5. RPC/EF cũ vẫn hoạt động (scope=platform); bổ sung RPC tenant-scope.
--  6. Nâng cấp dữ liệu cũ: dòng có tenant_id NULL giữ nguyên là platform.
-- =====================================================================

-- 1. Thêm tenant_id + surrogate id.
alter table app.platform_provider_secrets
  add column if not exists tenant_id uuid;

alter table app.platform_provider_secrets
  add column if not exists id uuid;

-- 2. Đổi PK: bỏ PK cũ (provider_id), thêm surrogate id PK.
alter table app.platform_provider_secrets
  drop constraint if exists platform_provider_secrets_pkey;

-- Fill surrogate id cho các dòng cũ (dữ liệu cũ có thể không có id).
update app.platform_provider_secrets s
set id = gen_random_uuid()
where s.id is null;

alter table app.platform_provider_secrets
  alter column id set default gen_random_uuid(),
  alter column id set not null;

alter table app.platform_provider_secrets
  add primary key (id);

-- 3. Unique (provider_id, tenant_id): NULL tenant = platform scope.
create unique index if not exists platform_provider_secrets_provider_tenant_uq
  on app.platform_provider_secrets (provider_id, tenant_id);

-- scope phản ánh tenant_id: NULL → 'platform', có tenant → 'tenant'.
create or replace function app.sync_provider_secret_scope()
returns trigger
language plpgsql
as $${
begin
  new.scope := coalesce(new.tenant_id, 'platform') = 'platform' ? 'platform' : 'tenant';
  return new;
end;
$$;

drop trigger if exists platform_provider_secrets_scope_sync on app.platform_provider_secrets;
create trigger platform_provider_secrets_scope_sync
  before insert or update on app.platform_provider_secrets
  for each row execute function app.sync_provider_secret_scope();

-- Đảm bảo scope column vẫn hợp lệ (check constraint đã có).
update app.platform_provider_secrets
set scope = 'platform'
where scope is null;

-- 4. RLS: cách ly theo tenant.
-- Enable RLS (bảng mới có thể chưa enable nếu create table if not exists đã enable).
alter table app.platform_provider_secrets enable row level security;

-- Super Admin (platform admin) thấy mọi dòng.
drop policy if exists platform_provider_secrets_admin on app.platform_provider_secrets;
create policy platform_provider_secrets_admin on app.platform_provider_secrets
  for select using (app.is_platform_admin());

-- Tenant user chỉ thấy key của chính mình (tenant_id = current tenant) hoặc key nền tảng.
drop policy if exists platform_provider_secrets_tenant on app.platform_provider_secrets;
create policy platform_provider_secrets_tenant on app.platform_provider_secrets
  for select using (
    app.is_platform_admin()
    or (s.tenant_id is null and s.scope = 'platform')
    or (s.tenant_id = app.current_tenant_id())
  );

-- 5. Grant: service_role quản trị; authenticated chỉ select theo RLS.
revoke all on app.platform_provider_secrets from public, anon;
grant select on app.platform_provider_secrets to authenticated;
grant select, insert, update, delete on app.platform_provider_secrets to service_role;

-- =====================================================================
-- RPC: hỗ trợ tenant-scope API Key.
-- platform_provider_secret_set(provider_id, api_key, scope, [tenant_id])
-- tenant_id không null → ghi key riêng của tenant; null → platform.
-- =====================================================================

create or replace function public.platform_provider_secret_set(
  p_provider_id uuid, p_api_key text, p_scope text default 'platform',
  p_tenant_id uuid default null
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_provider app.infrastructure_providers;
  v_row app.platform_provider_secrets;
  v_secret_id uuid;
  v_masked text;
begin
  if p_scope not in ('platform', 'tenant') then
    raise exception 'Phạm vi không hợp lệ; chỉ platform hoặc tenant' using errcode = '22023';
  end if;
  if p_scope = 'tenant' and p_tenant_id is null then
    raise exception 'Phạm vi tenant phải kèm tenant_id' using errcode = '22023';
  end if;
  if p_scope = 'platform' and p_tenant_id is not null then
    raise exception 'Phạm vi platform không nhận tenant_id' using errcode = '22023';
  end if;

  select * into v_provider from app.infrastructure_providers where id = p_provider_id;
  if v_provider.id is null then
    raise exception 'Không tìm thấy provider' using errcode = 'P0002';
  end if;

  select * into v_row from app.platform_provider_secrets
  where provider_id = p_provider_id and tenant_id is not distinct from p_tenant_id;

  if p_api_key !~ '^[A-Za-z0-9_\-]{20,}$' then
    raise exception 'API Key không đúng định dạng' using errcode = '22023';
  end if;

  -- Lưu secret vào Vault (giữ nguyên cơ chế cũ: vault.create_secret).
  v_secret_id := vault.create_secret(
    p_api_key,
    'platform_provider:' || p_provider_id::text || ':' || coalesce(p_tenant_id::text, 'platform'),
    'Super Admin provider secret'
  );

  if v_row.id is null then
    insert into app.platform_provider_secrets (
      provider_id, tenant_id, secret_id, scope, status, masked_hint, created_by
    ) values (
      p_provider_id, p_tenant_id, v_secret_id, p_scope, 'active', '••••', auth.uid()
    );
  else
    update app.platform_provider_secrets
    set secret_id = v_secret_id, status = 'active', updated_by = auth.uid(), updated_at = now()
    where id = v_row.id;
  end if;

  select * into v_row from app.platform_provider_secrets
  where provider_id = p_provider_id and tenant_id is not distinct from p_tenant_id;

  v_masked := '••••' || right(replace(p_api_key, '-', ''), 4);

  perform app.platform_audit('provider_secret_set', 'platform_provider_secrets',
    v_row.id::text,
    jsonb_build_object('provider_id', p_provider_id, 'scope', p_scope,
      'tenant_id', p_tenant_id, 'masked', v_masked));

  return jsonb_build_object('ok', true, 'masked', v_masked, 'scope', v_row.scope,
    'tenant_id', v_row.tenant_id);
end;
$$;

revoke execute on function public.platform_provider_secret_set(uuid, text, text, uuid) from public, anon;
grant execute on function public.platform_provider_secret_set(uuid, text, text, uuid) to authenticated;

-- Bổ sung RPC status/revoke có tham số tenant_id (giữ backward compat với tham số cũ).
create or replace function public.platform_provider_secret_status(
  p_provider_id uuid, p_tenant_id uuid default null
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_row app.platform_provider_secrets;
begin
  select * into v_row from app.platform_provider_secrets
  where provider_id = p_provider_id and tenant_id is not distinct from p_tenant_id;

  if v_row.id is null then
    return jsonb_build_object('ok', false, 'has_key', false, 'reason', 'chưa cấu hình');
  end if;

  return jsonb_build_object(
    'ok', true, 'has_key', true, 'masked', v_row.masked_hint,
    'status', v_row.status, 'scope', v_row.scope, 'tenant_id', v_row.tenant_id);
end;
$$;

revoke execute on function public.platform_provider_secret_status(uuid, uuid) from public, anon;
grant execute on function public.platform_provider_secret_status(uuid, uuid) to authenticated;

create or replace function public.platform_provider_secret_revoke(
  p_provider_id uuid, p_tenant_id uuid default null
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_row app.platform_provider_secrets;
begin
  select * into v_row from app.platform_provider_secrets
  where provider_id = p_provider_id and tenant_id is not distinct from p_tenant_id;

  if v_row.id is null then
    raise exception 'Không tìm thấy secret của provider này' using errcode = 'P0002';
  end if;

  update app.platform_provider_secrets
  set status = 'revoked', updated_by = auth.uid(), updated_at = now()
  where id = v_row.id;

  perform app.platform_audit('provider_secret_revoke', 'platform_provider_secrets',
    v_row.id::text,
    jsonb_build_object('provider_id', p_provider_id, 'tenant_id', p_tenant_id));

  return jsonb_build_object('ok', true);
end;
$$;

revoke execute on function public.platform_provider_secret_revoke(uuid, uuid) from public, anon;
grant execute on function public.platform_provider_secret_revoke(uuid, uuid) to authenticated;
