-- Add provider configuration after the historical provider table migration.
-- This migration is still pending in Production; keep the already-applied migration immutable.
alter table app.infrastructure_providers
  add column if not exists config jsonb not null default '{}'::jsonb;

-- Keep every tenant's Gemini model policy initialized and enforce it for platform-managed keys.
-- Existing tenants receive the approved free default only when no policy exists.
insert into public.tenant_gemini_model_policies (tenant_id, allowed_models)
select t.id, array['gemini-3.5-flash-lite']::text[]
from public.tenants t
left join public.tenant_gemini_model_policies p on p.tenant_id = t.id
where p.tenant_id is null
on conflict (tenant_id) do nothing;

-- New tenants created through any supported flow receive a safe, approved default.
create or replace function app.ensure_tenant_gemini_model_policy()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.tenant_gemini_model_policies (tenant_id, allowed_models)
  values (new.id, array['gemini-3.5-flash-lite']::text[])
  on conflict (tenant_id) do nothing;
  return new;
end;
$$;

revoke all on function app.ensure_tenant_gemini_model_policy() from public, anon, authenticated;
drop trigger if exists ensure_tenant_gemini_model_policy on public.tenants;
create trigger ensure_tenant_gemini_model_policy
after insert on public.tenants
for each row execute function app.ensure_tenant_gemini_model_policy();

-- Super Admin must not configure a model that the tenant runtime is forbidden to use.
create or replace function public.platform_tenant_gemini_configure(
  p_tenant_id uuid, p_api_key text, p_model text default 'gemini-3.5-flash-lite'
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret uuid;
  v_models text[];
  v_model text := coalesce(nullif(trim(p_model), ''), 'gemini-3.5-flash-lite');
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin được cấu hình AI cho nhà xe' using errcode = '42501';
  end if;
  if p_api_key is null or length(trim(p_api_key)) < 20 or length(trim(p_api_key)) > 256
     or trim(p_api_key) !~ '^AIza[0-9A-Za-z_-]+$' then
    raise exception 'Gemini API Key không đúng định dạng' using errcode = '22023';
  end if;
  if v_model !~ '^gemini-[A-Za-z0-9.-]{1,80}$' then
    raise exception 'Tên model Gemini không hợp lệ' using errcode = '22023';
  end if;

  perform 1 from public.tenants t where t.id = p_tenant_id for update;
  if not found then
    raise exception 'Không tìm thấy nhà xe' using errcode = 'P0002';
  end if;

  select p.allowed_models into v_models
  from public.tenant_gemini_model_policies p
  where p.tenant_id = p_tenant_id
  for update;
  if not found or cardinality(coalesce(v_models, array[]::text[])) = 0 then
    raise exception 'Nhà xe chưa có chính sách model Gemini được duyệt' using errcode = '42501';
  end if;
  if not (v_model = any(v_models)) then
    raise exception 'Model Gemini chưa được Super Admin phê duyệt cho nhà xe này' using errcode = '42501';
  end if;

  select c.secret_id into v_secret
  from public.tenant_ai_connections c
  join vault.decrypted_secrets s on s.id = c.secret_id
  where c.tenant_id = p_tenant_id;

  if v_secret is null then
    v_secret := vault.create_secret(
      trim(p_api_key),
      'tms-gemini-' || p_tenant_id::text,
      'Gemini API key cho tenant ' || p_tenant_id::text
    );
    insert into public.tenant_ai_connections (tenant_id, provider, secret_id, model, connected_by)
    values (p_tenant_id, 'gemini', v_secret, v_model, auth.uid())
    on conflict (tenant_id) do update
      set provider = 'gemini',
          secret_id = excluded.secret_id,
          model = excluded.model,
          connected_by = auth.uid(),
          connected_at = now(),
          updated_at = now();
  else
    perform vault.update_secret(
      v_secret,
      trim(p_api_key),
      'tms-gemini-' || p_tenant_id::text,
      'Gemini API key cho tenant ' || p_tenant_id::text
    );
    update public.tenant_ai_connections
    set provider = 'gemini', model = v_model, connected_by = auth.uid(), updated_at = now()
    where tenant_id = p_tenant_id;
  end if;

  perform public.platform_write_audit(
    'update', 'tenant_ai_connection', p_tenant_id::text,
    jsonb_build_object('provider', 'gemini', 'model', v_model, 'secret_updated', true)
  );
  return jsonb_build_object('connected', true, 'model', v_model);
end;
$$;

revoke all on function public.platform_tenant_gemini_configure(uuid, text, text) from public, anon;
grant execute on function public.platform_tenant_gemini_configure(uuid, text, text) to authenticated;

-- RETURNS TABLE exposes an output variable named id; qualify migration_jobs.id to avoid PL/pgSQL ambiguity.
create or replace function public.platform_migration_get_tenants(p_job_id uuid)
returns table(id uuid, tenant_id uuid, status text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  if not exists (select 1 from app.migration_jobs j where j.id = p_job_id) then
    raise exception 'Không tìm thấy job di dời' using errcode = 'P0002';
  end if;
  return query
    select t.id, t.tenant_id, t.status
    from app.migration_job_tenants t
    where t.job_id = p_job_id
    order by t.tenant_id;
end;
$$;

create or replace function public.platform_migration_get_assets(p_job_id uuid)
returns table(id uuid, asset_type text, asset_name text, status text, detail jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  if not exists (select 1 from app.migration_jobs j where j.id = p_job_id) then
    raise exception 'Không tìm thấy job di dời' using errcode = 'P0002';
  end if;
  return query
    select a.id, a.asset_type, a.asset_name, a.status, a.detail
    from app.migration_job_assets a
    where a.job_id = p_job_id
    order by a.asset_type, a.asset_name;
end;
$$;

revoke all on function public.platform_migration_get_tenants(uuid) from public, anon;
revoke all on function public.platform_migration_get_assets(uuid) from public, anon;
grant execute on function public.platform_migration_get_tenants(uuid) to authenticated;
grant execute on function public.platform_migration_get_assets(uuid) to authenticated;
