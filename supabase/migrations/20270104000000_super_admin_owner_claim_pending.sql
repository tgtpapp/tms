-- Expose only a boolean pending-owner state to the standalone Super Admin portal.
-- No user identity, phone, password, or Auth metadata is returned.
drop function if exists public.platform_tenants();

create function public.platform_tenants()
returns table (
  id uuid,
  code text,
  name text,
  status text,
  has_owner boolean,
  owner_pending boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;

  return query
  select
    t.id,
    t.code,
    t.name,
    t.status,
    exists (
      select 1
      from public.user_roles ur
      join public.roles r on r.tenant_id = ur.tenant_id and r.id = ur.role_id
      where ur.tenant_id = t.id and r.code = 'owner'
    ) as has_owner,
    exists (
      select 1
      from public.app_users u
      where u.tenant_id = t.id
        and u.phone = t.phone
        and not exists (
          select 1
          from public.user_roles ur
          join public.roles r on r.tenant_id = ur.tenant_id and r.id = ur.role_id
          where ur.tenant_id = t.id
            and ur.user_id = u.id
            and r.code = 'owner'
        )
    ) as owner_pending
  from public.tenants t
  order by t.created_at;
end;
$$;

revoke execute on function public.platform_tenants() from public, anon;
grant execute on function public.platform_tenants() to authenticated, service_role;
