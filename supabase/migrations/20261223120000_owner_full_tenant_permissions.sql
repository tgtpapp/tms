-- Chủ nhà xe có toàn quyền trong phạm vi tenant của mình.
-- Không mở rộng quyền sang tenant khác; nhân sự vẫn chịu giới hạn role/scope hiện có.
create or replace function app.has_permission(
  p_perm text,
  p_branch_id uuid default null,
  p_office_id uuid default null
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  with me as (
    select app.current_tenant_id() as tid
  ),
  tenant_owner as (
    select exists (
      select 1
      from me
      join public.user_roles ur
        on ur.tenant_id = me.tid
       and ur.user_id = auth.uid()
       and ur.scope_type = 'tenant'
       and ur.scope_id is null
      join public.roles r
        on r.id = ur.role_id
       and r.tenant_id = ur.tenant_id
       and r.code = 'owner'
    ) as is_owner
  ),
  office_branch as (
    select o.branch_id
    from public.ticket_offices o, me
    where p_office_id is not null
      and o.id = p_office_id
      and o.tenant_id = me.tid
  )
  select case
    when (select is_owner from tenant_owner) then true
    else exists (
      select 1
      from me
      join public.user_roles ur
        on ur.tenant_id = me.tid
       and ur.user_id = auth.uid()
      join public.role_permissions rp
        on rp.tenant_id = ur.tenant_id
       and rp.role_id = ur.role_id
      where rp.permission_code = p_perm
        and (
          ur.scope_type = 'tenant'
          or (ur.scope_type = 'branch' and ur.scope_id = p_branch_id)
          or (ur.scope_type = 'branch' and ur.scope_id in (select branch_id from office_branch))
          or (ur.scope_type = 'ticket_office' and ur.scope_id = p_office_id)
        )
    ) and not exists (
      select 1
      from public.user_permission_denies d, me
      where d.tenant_id = me.tid
        and d.user_id = auth.uid()
        and d.permission_code = p_perm
    )
  end
$function$;
