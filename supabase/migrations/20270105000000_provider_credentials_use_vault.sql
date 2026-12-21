-- Move provider credentials into Supabase Vault. The application table stores only Vault IDs.
-- Existing values are encrypted by Vault before the legacy plaintext column is dropped.
alter table app.provider_credentials add column if not exists vault_secret_id uuid;

do $$
declare
  r record;
  v_secret_id uuid;
begin
  for r in
    select id, secret_key, encrypted_value
    from app.provider_credentials
    where vault_secret_id is null
  loop
    v_secret_id := vault.create_secret(
      r.encrypted_value,
      'tms-provider-' || r.id::text,
      'Provider credential ' || r.secret_key
    );
    update app.provider_credentials
       set vault_secret_id = v_secret_id
     where id = r.id;
  end loop;
end;
$$;

alter table app.provider_credentials
  alter column vault_secret_id set not null;

alter table app.provider_credentials
  drop constraint if exists provider_credentials_vault_secret_fk;
alter table app.provider_credentials
  add constraint provider_credentials_vault_secret_fk
  foreign key (vault_secret_id) references vault.secrets(id) on delete restrict;

-- The old uniqueness rule prevented separate tenants from using the same key name.
alter table app.provider_credentials
  drop constraint if exists provider_credentials_provider_id_secret_key_key;
create unique index if not exists provider_credentials_platform_key_uidx
  on app.provider_credentials(provider_id, secret_key) where tenant_id is null;
create unique index if not exists provider_credentials_tenant_key_uidx
  on app.provider_credentials(provider_id, secret_key, tenant_id) where tenant_id is not null;
create unique index if not exists provider_credentials_vault_secret_uidx
  on app.provider_credentials(vault_secret_id);

-- RESTRICT avoids a circular FK/trigger cascade: delete the app row first, then the AFTER DELETE trigger removes its Vault secret.
-- No plaintext credential column remains in the application schema.
alter table app.provider_credentials drop column encrypted_value;

create or replace function app.delete_provider_vault_secret()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from vault.secrets where id = old.vault_secret_id;
  return old;
end;
$$;
revoke all on function app.delete_provider_vault_secret() from public, anon, authenticated;
drop trigger if exists provider_credentials_delete_vault_secret on app.provider_credentials;
create trigger provider_credentials_delete_vault_secret
  after delete on app.provider_credentials
  for each row execute function app.delete_provider_vault_secret();

-- Keep the legacy RPC signature for compatibility; its value is now immediately stored in Vault.
create or replace function public.platform_provider_secret_set(
  p_provider_id uuid,
  p_secret_key text,
  p_encrypted_value text,
  p_tenant_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_scope text := app.sync_provider_secret_scope(p_tenant_id);
  v_secret_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Chưa đăng nhập' using errcode = '42501';
  end if;

  if v_scope = 'platform' then
    if not app.is_platform_admin() then
      raise exception 'Chỉ Super Admin được thiết lập API Key nền tảng' using errcode = '42501';
    end if;
  elsif not app.is_platform_admin()
        and (p_tenant_id is null or p_tenant_id <> app.current_tenant_id()) then
    raise exception 'Không được thao tác API Key của tenant khác' using errcode = '42501';
  end if;

  if nullif(trim(p_secret_key), '') is null
     or nullif(trim(p_encrypted_value), '') is null then
    raise exception 'Tên khóa và giá trị khóa không được để trống' using errcode = '22023';
  end if;
  if not exists (select 1 from app.infrastructure_providers where id = p_provider_id) then
    raise exception 'Không tìm thấy nhà cung cấp hạ tầng' using errcode = 'P0002';
  end if;

  -- Serialize concurrent writes to the same provider/key/scope to avoid orphaned Vault secrets.
  perform pg_advisory_xact_lock(hashtext(
    p_provider_id::text || ':' || coalesce(p_tenant_id::text, 'platform') || ':' || trim(p_secret_key)
  ));

  select pc.vault_secret_id into v_secret_id
    from app.provider_credentials pc
   where pc.provider_id = p_provider_id
     and pc.secret_key = trim(p_secret_key)
     and pc.tenant_id is not distinct from p_tenant_id
   for update;

  if v_secret_id is null then
    v_secret_id := vault.create_secret(
      trim(p_encrypted_value),
      'tms-provider-' || p_provider_id::text || '-' || coalesce(p_tenant_id::text, 'platform') || '-' || trim(p_secret_key),
      'Provider credential ' || trim(p_secret_key)
    );
    insert into app.provider_credentials(provider_id, secret_key, tenant_id, vault_secret_id)
    values (p_provider_id, trim(p_secret_key), p_tenant_id, v_secret_id);
  else
    perform vault.update_secret(
      v_secret_id,
      trim(p_encrypted_value),
      'tms-provider-' || p_provider_id::text || '-' || coalesce(p_tenant_id::text, 'platform') || '-' || trim(p_secret_key),
      'Provider credential ' || trim(p_secret_key)
    );
  end if;
end;
$$;

create or replace function public.platform_provider_secret_revoke(
  p_provider_id uuid,
  p_secret_key text,
  p_tenant_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_scope text := app.sync_provider_secret_scope(p_tenant_id);
begin
  if auth.uid() is null then
    raise exception 'Chưa đăng nhập' using errcode = '42501';
  end if;
  if v_scope = 'platform' then
    if not app.is_platform_admin() then
      raise exception 'Chỉ Super Admin được thu hồi API Key nền tảng' using errcode = '42501';
    end if;
  elsif not app.is_platform_admin()
        and (p_tenant_id is null or p_tenant_id <> app.current_tenant_id()) then
    raise exception 'Không được thu hồi API Key của tenant khác' using errcode = '42501';
  end if;

  -- Serialize revoke with set for the same provider/key/scope.
  perform pg_advisory_xact_lock(hashtext(
    p_provider_id::text || ':' || coalesce(p_tenant_id::text, 'platform') || ':' || trim(p_secret_key)
  ));

  delete from app.provider_credentials
   where provider_id = p_provider_id
     and secret_key = trim(p_secret_key)
     and tenant_id is not distinct from p_tenant_id;
end;
$$;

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
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_scope text := app.sync_provider_secret_scope(p_tenant_id);
begin
  if coalesce(current_setting('role', true), '') <> 'service_role'
     and coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    raise exception 'Chỉ máy chủ được đọc API Key' using errcode = '42501';
  end if;

  if v_scope = 'platform' then
    return query
      select pc.secret_key, ds.decrypted_secret, 'platform'::text, null::uuid
        from app.provider_credentials pc
        join vault.decrypted_secrets ds on ds.id = pc.vault_secret_id
       where pc.provider_id = p_provider_id and pc.tenant_id is null;
  else
    return query
      select pc.secret_key, ds.decrypted_secret, 'tenant'::text, pc.tenant_id
        from app.provider_credentials pc
        join vault.decrypted_secrets ds on ds.id = pc.vault_secret_id
       where pc.provider_id = p_provider_id and pc.tenant_id = p_tenant_id;
  end if;
end;
$$;

revoke all on function public.svc_platform_provider_secret(uuid, uuid) from public, anon, authenticated;
grant execute on function public.svc_platform_provider_secret(uuid, uuid) to service_role;
revoke execute on function public.platform_provider_secret_set(uuid, text, text, uuid) from public, anon;
grant execute on function public.platform_provider_secret_set(uuid, text, text, uuid) to authenticated, service_role;
revoke execute on function public.platform_provider_secret_revoke(uuid, text, uuid) from public, anon;
grant execute on function public.platform_provider_secret_revoke(uuid, text, uuid) to authenticated, service_role;
