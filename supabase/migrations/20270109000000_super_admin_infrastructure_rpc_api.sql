-- Expose safe infrastructure operations through public RPCs.
-- app schema remains private; browser and Edge Functions never access app tables directly.
alter table app.infrastructure_providers
  add column if not exists config jsonb not null default '{}'::jsonb;

create or replace function public.platform_infrastructure_list()
returns table(
  id uuid, category_id uuid, category_code text, category_name text,
  provider_id uuid, provider_name text, provider_display_name text, adapter_type text,
  component_id uuid, component_name text, component_type text, status text,
  endpoint text, last_checked timestamptz
)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode='42501';
  end if;
  return query select * from app.infrastructure_list();
end;
$$;

create or replace function public.platform_infrastructure_provider_create(
  p_category_id uuid,p_name text,p_display_name text,p_adapter_type text,
  p_endpoint text default null,p_config jsonb default '{}'::jsonb,
  p_component_name text default null,p_component_type text default null
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare v_provider_id uuid;
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode='42501';
  end if;
  if nullif(trim(p_name),'') is null or nullif(trim(p_display_name),'') is null
     or p_adapter_type !~ '^[a-z0-9_]{2,60}$'
     or nullif(trim(p_component_name),'') is null
     or p_component_type !~ '^[a-z0-9_]{2,60}$' then
    raise exception 'Thông tin nhà cung cấp hoặc thành phần hạ tầng không hợp lệ' using errcode='22023';
  end if;
  if not exists(select 1 from app.infrastructure_categories where id=p_category_id and is_active) then
    raise exception 'Danh mục hạ tầng không tồn tại hoặc đã tắt' using errcode='P0002';
  end if;
  insert into app.infrastructure_providers(category_id,name,display_name,adapter_type,endpoint,config,is_active)
  values(p_category_id,trim(p_name),trim(p_display_name),p_adapter_type,p_endpoint,coalesce(p_config,'{}'::jsonb),true)
  returning id into v_provider_id;
  insert into app.infrastructure_components(provider_id,category_id,name,component_type,endpoint,config,status)
  values(v_provider_id,p_category_id,trim(p_component_name),p_component_type,p_endpoint,coalesce(p_config,'{}'::jsonb),'pending');
  return v_provider_id;
end;
$$;

create or replace function public.platform_infrastructure_provider_update(
  p_provider_id uuid,p_display_name text default null,p_endpoint text default null,
  p_config jsonb default null,p_is_active boolean default null
) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode='42501';
  end if;
  update app.infrastructure_providers set
    display_name=coalesce(nullif(trim(p_display_name),''),display_name),
    endpoint=case when p_endpoint is null then endpoint else p_endpoint end,
    config=coalesce(p_config,config),
    is_active=coalesce(p_is_active,is_active),
    updated_at=now()
  where id=p_provider_id;
  if not found then raise exception 'Không tìm thấy nhà cung cấp' using errcode='P0002'; end if;
end;
$$;

create or replace function public.platform_infrastructure_provider_delete(p_provider_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode='42501';
  end if;
  delete from app.infrastructure_providers where id=p_provider_id;
  if not found then raise exception 'Không tìm thấy nhà cung cấp' using errcode='P0002'; end if;
end;
$$;

create or replace function public.platform_infrastructure_component_get(p_component_id uuid)
returns table(id uuid,name text,component_type text,endpoint text,config jsonb,provider_id uuid)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode='42501';
  end if;
  return query
  select c.id,c.name,c.component_type,coalesce(c.endpoint,p.endpoint),c.config,c.provider_id
  from app.infrastructure_components c
  join app.infrastructure_providers p on p.id=c.provider_id
  where c.id=p_component_id and p.is_active;
  if not found then raise exception 'Không tìm thấy thành phần hạ tầng' using errcode='P0002'; end if;
end;
$$;

create or replace function public.platform_infrastructure_health_record(
  p_component_id uuid,p_status text,p_latency_ms integer,p_message text
) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode='42501';
  end if;
  if p_status not in ('ok','degraded','down') then
    raise exception 'Trạng thái sức khỏe không hợp lệ' using errcode='22023';
  end if;
  update app.infrastructure_components set status=p_status,last_checked=now(),updated_at=now()
    where id=p_component_id;
  if not found then raise exception 'Không tìm thấy thành phần hạ tầng' using errcode='P0002'; end if;
  insert into app.infrastructure_health_checks(component_id,status,latency_ms,message)
    values(p_component_id,p_status,greatest(0,p_latency_ms),left(p_message,1000));
end;
$$;

revoke all on function public.platform_infrastructure_list() from public,anon;
revoke all on function public.platform_infrastructure_provider_create(uuid,text,text,text,text,jsonb,text,text) from public,anon;
revoke all on function public.platform_infrastructure_provider_update(uuid,text,text,jsonb,boolean) from public,anon;
revoke all on function public.platform_infrastructure_provider_delete(uuid) from public,anon;
revoke all on function public.platform_infrastructure_component_get(uuid) from public,anon;
revoke all on function public.platform_infrastructure_health_record(uuid,text,integer,text) from public,anon;
grant execute on function public.platform_infrastructure_list() to authenticated;
grant execute on function public.platform_infrastructure_provider_create(uuid,text,text,text,text,jsonb,text,text) to authenticated;
grant execute on function public.platform_infrastructure_provider_update(uuid,text,text,jsonb,boolean) to authenticated;
grant execute on function public.platform_infrastructure_provider_delete(uuid) to authenticated;
grant execute on function public.platform_infrastructure_component_get(uuid) to authenticated;
grant execute on function public.platform_infrastructure_health_record(uuid,text,integer,text) to authenticated;
