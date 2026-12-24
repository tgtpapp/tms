-- SA07: keep inactive providers visible so Super Admin can reactivate them.
-- The legacy list remains unchanged for existing callers.
-- Disabled providers are intentionally included here so Super Admin can reactivate them.
create or replace function app.infrastructure_list_all()
returns table (
  id uuid, category_id uuid, category_code text, category_name text,
  provider_id uuid, provider_name text, provider_display_name text, adapter_type text,
  component_id uuid, component_name text, component_type text, status text,
  endpoint text, last_checked timestamptz, provider_is_active boolean
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  return query
  select
    cat.id, cat.id, cat.code, cat.name,
    p.id, p.name, p.display_name, p.adapter_type,
    comp.id, comp.name, comp.component_type, comp.status,
    comp.endpoint, comp.last_checked, p.is_active
  from app.infrastructure_categories cat
  left join app.infrastructure_providers p on p.category_id = cat.id
  left join app.infrastructure_components comp on comp.provider_id = p.id
  where cat.is_active
  order by cat.code, p.name, comp.name;
end;
$$;

create or replace function public.platform_infrastructure_list_all()
returns table (
  id uuid, category_id uuid, category_code text, category_name text,
  provider_id uuid, provider_name text, provider_display_name text, adapter_type text,
  component_id uuid, component_name text, component_type text, status text,
  endpoint text, last_checked timestamptz, provider_is_active boolean
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  return query select * from app.infrastructure_list_all();
end;
$$;

revoke all on function app.infrastructure_list_all() from public, anon;
grant execute on function app.infrastructure_list_all() to authenticated;
revoke all on function public.platform_infrastructure_list_all() from public, anon;
grant execute on function public.platform_infrastructure_list_all() to authenticated;
