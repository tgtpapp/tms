-- Super Admin API bridge:
-- Giữ các bảng và RPC nội bộ trong schema app; chỉ công bố các thao tác hẹp
-- qua public RPC có xác thực platform admin ở phía máy chủ.

alter table app.infrastructure_providers
  add column if not exists config jsonb not null default '{}'::jsonb;

-- Provider config chỉ chứa thông tin không bí mật. Không cho phép lách qua
-- trường JSONB để lưu API key/token/password thay cho Vault/KMS.
create or replace function app.platform_config_has_secret_keys(p_value jsonb)
returns boolean
language sql immutable
set search_path = ''
as $$
  select case jsonb_typeof(p_value)
    when 'object' then exists (
      select 1
      from jsonb_each(p_value) as item(key, value)
      where lower(item.key) ~ '(api.?key|token|secret|password|credential|private.?key|service.?role)'
         or app.platform_config_has_secret_keys(item.value)
    )
    when 'array' then exists (
      select 1
      from jsonb_array_elements(p_value) as item(value)
      where app.platform_config_has_secret_keys(item.value)
    )
    else false
  end;
$$;
revoke execute on function app.platform_config_has_secret_keys(jsonb) from public, anon, authenticated;

create or replace function public.platform_infrastructure_list()
returns table (
  id uuid, category_id uuid, category_code text, category_name text,
  provider_id uuid, provider_name text, provider_display_name text, adapter_type text,
  component_id uuid, component_name text, component_type text, status text,
  endpoint text, last_checked timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  return query
  select cat.id, cat.id, cat.code, cat.name,
         p.id, p.name, p.display_name, p.adapter_type,
         comp.id, comp.name, comp.component_type, comp.status,
         comp.endpoint, comp.last_checked
  from app.infrastructure_categories cat
  left join app.infrastructure_providers p on p.category_id = cat.id and p.is_active
  left join app.infrastructure_components comp on comp.provider_id = p.id
  where cat.is_active
  order by cat.code, p.name, comp.name;
end;
$$;

create or replace function public.platform_infrastructure_create_provider(
  p_category_id uuid,
  p_name text,
  p_display_name text,
  p_adapter_type text,
  p_endpoint text default null,
  p_config jsonb default '{}'::jsonb
)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  if jsonb_typeof(coalesce(p_config, '{}'::jsonb)) <> 'object'
     or app.platform_config_has_secret_keys(coalesce(p_config, '{}'::jsonb)) then
    raise exception 'Cấu hình chỉ được chứa thông tin không bí mật; API key và thông tin xác thực phải chờ tích hợp Vault/KMS' using errcode = '22023';
  end if;
  insert into app.infrastructure_providers
    (category_id, name, display_name, adapter_type, endpoint, config, is_active)
  values
    (p_category_id, trim(p_name), trim(p_display_name), trim(p_adapter_type),
     nullif(trim(p_endpoint), ''), coalesce(p_config, '{}'::jsonb), true)
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.platform_infrastructure_update_provider(
  p_provider_id uuid,
  p_display_name text default null,
  p_endpoint text default null,
  p_config jsonb default null,
  p_is_active boolean default null
)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  if p_config is not null and (
    jsonb_typeof(p_config) <> 'object'
    or app.platform_config_has_secret_keys(p_config)
  ) then
    raise exception 'Cấu hình chỉ được chứa thông tin không bí mật; API key và thông tin xác thực phải chờ tích hợp Vault/KMS' using errcode = '22023';
  end if;
  update app.infrastructure_providers
  set display_name = coalesce(nullif(trim(p_display_name), ''), display_name),
      endpoint = case when p_endpoint is null then endpoint else nullif(trim(p_endpoint), '') end,
      config = coalesce(p_config, config),
      is_active = coalesce(p_is_active, is_active)
  where id = p_provider_id;
  if not found then raise exception 'Không tìm thấy nhà cung cấp' using errcode = 'P0002'; end if;
end;
$$;

create or replace function public.platform_infrastructure_delete_provider(p_provider_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  delete from app.infrastructure_providers where id = p_provider_id;
  if not found then raise exception 'Không tìm thấy nhà cung cấp' using errcode = 'P0002'; end if;
end;
$$;

create or replace function public.platform_infrastructure_get_component(p_component_id uuid)
returns table (id uuid, name text, component_type text, endpoint text, provider_id uuid)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  return query
  select c.id, c.name, c.component_type, c.endpoint, c.provider_id
  from app.infrastructure_components c where c.id = p_component_id;
end;
$$;

create or replace function public.platform_infrastructure_record_health(
  p_component_id uuid, p_status text, p_latency_ms integer, p_message text
)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  if p_status not in ('ok', 'degraded', 'down') or coalesce(p_latency_ms, -1) < 0 then
    raise exception 'Dữ liệu kiểm tra sức khỏe không hợp lệ' using errcode = '22023';
  end if;
  update app.infrastructure_components
  set status = p_status, last_checked = now()
  where id = p_component_id;
  if not found then raise exception 'Không tìm thấy thành phần hạ tầng' using errcode = 'P0002'; end if;
  insert into app.infrastructure_health_checks(component_id, status, latency_ms, message)
  values (p_component_id, p_status, p_latency_ms, left(p_message, 1000));
end;
$$;

create or replace function public.platform_migration_create_job(
  p_scope text, p_source_ref text default null, p_dest_ref text default null,
  p_config jsonb default '{}'::jsonb
)
returns uuid
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  return app.migration_create_job(p_scope, p_source_ref, p_dest_ref, coalesce(p_config, '{}'::jsonb));
end;
$$;

create or replace function public.platform_migration_list_jobs()
returns table (
  id uuid, scope text, source_ref text, dest_ref text, status text,
  error_message text, created_by uuid, created_at timestamptz,
  started_at timestamptz, completed_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  return query
  select j.id, j.scope, j.source_ref, j.dest_ref, j.status, j.error_message,
         j.created_by, j.created_at, j.started_at, j.completed_at
  from app.migration_jobs j order by j.created_at desc;
end;
$$;

create or replace function public.platform_migration_get_steps(p_job_id uuid)
returns table (step_number integer, step_name text, status text, detail jsonb, error_message text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  return query
  select s.step_number, s.step_name, s.status, s.detail, s.error_message
  from app.migration_steps s where s.job_id = p_job_id order by s.step_number;
end;
$$;

create or replace function public.platform_migration_get_tenants(p_job_id uuid)
returns table (id uuid, tenant_id uuid, status text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  return query
  select t.id, t.tenant_id, t.status from app.migration_job_tenants t where t.job_id = p_job_id;
end;
$$;

create or replace function public.platform_migration_get_assets(p_job_id uuid)
returns table (id uuid, asset_type text, asset_name text, status text, detail jsonb)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  return query
  select a.id, a.asset_type, a.asset_name, a.status, a.detail
  from app.migration_job_assets a where a.job_id = p_job_id;
end;
$$;

create or replace function public.platform_migration_update_step(
  p_job_id uuid, p_step_number integer, p_status text,
  p_detail jsonb default '{}'::jsonb, p_error_message text default null
)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  perform app.migration_update_step(p_job_id, p_step_number, p_status, coalesce(p_detail, '{}'::jsonb), p_error_message);
end;
$$;

create or replace function public.platform_migration_add_tenant(p_job_id uuid, p_tenant_code text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_tenant_id uuid;
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  select t.id into v_tenant_id
  from public.tenants t
  where t.code = trim(p_tenant_code);
  if v_tenant_id is null then
    raise exception 'Không tìm thấy nhà xe theo mã đã nhập' using errcode = 'P0002';
  end if;
  insert into app.migration_job_tenants(job_id, tenant_id, status)
  values (p_job_id, v_tenant_id, 'pending')
  on conflict (job_id, tenant_id) do nothing;
end;
$$;

create or replace function public.platform_migration_add_asset(
  p_job_id uuid, p_asset_type text, p_asset_name text
)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  insert into app.migration_job_assets(job_id, asset_type, asset_name, status)
  values (p_job_id, p_asset_type, trim(p_asset_name), 'pending');
end;
$$;

revoke execute on function public.platform_infrastructure_list() from public, anon;
revoke execute on function public.platform_infrastructure_create_provider(uuid,text,text,text,text,jsonb) from public, anon;
revoke execute on function public.platform_infrastructure_update_provider(uuid,text,text,jsonb,boolean) from public, anon;
revoke execute on function public.platform_infrastructure_delete_provider(uuid) from public, anon;
revoke execute on function public.platform_infrastructure_get_component(uuid) from public, anon;
revoke execute on function public.platform_infrastructure_record_health(uuid,text,integer,text) from public, anon;
revoke execute on function public.platform_migration_create_job(text,text,text,jsonb) from public, anon;
revoke execute on function public.platform_migration_list_jobs() from public, anon;
revoke execute on function public.platform_migration_get_steps(uuid) from public, anon;
revoke execute on function public.platform_migration_get_tenants(uuid) from public, anon;
revoke execute on function public.platform_migration_get_assets(uuid) from public, anon;
revoke execute on function public.platform_migration_update_step(uuid,integer,text,jsonb,text) from public, anon;
revoke execute on function public.platform_migration_add_tenant(uuid,text) from public, anon;
revoke execute on function public.platform_migration_add_asset(uuid,text,text) from public, anon;
grant execute on function public.platform_infrastructure_list() to authenticated;
grant execute on function public.platform_infrastructure_create_provider(uuid,text,text,text,text,jsonb) to authenticated;
grant execute on function public.platform_infrastructure_update_provider(uuid,text,text,jsonb,boolean) to authenticated;
grant execute on function public.platform_infrastructure_delete_provider(uuid) to authenticated;
grant execute on function public.platform_infrastructure_get_component(uuid) to authenticated;
grant execute on function public.platform_infrastructure_record_health(uuid,text,integer,text) to authenticated;
grant execute on function public.platform_migration_create_job(text,text,text,jsonb) to authenticated;
grant execute on function public.platform_migration_list_jobs() to authenticated;
grant execute on function public.platform_migration_get_steps(uuid) to authenticated;
grant execute on function public.platform_migration_get_tenants(uuid) to authenticated;
grant execute on function public.platform_migration_get_assets(uuid) to authenticated;
grant execute on function public.platform_migration_update_step(uuid,integer,text,jsonb,text) to authenticated;
grant execute on function public.platform_migration_add_tenant(uuid,text) to authenticated;
grant execute on function public.platform_migration_add_asset(uuid,text,text) to authenticated;
