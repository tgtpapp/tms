-- TMS AI tenant-wide admin permissions, safely scoped to the active tenant.
insert into public.permissions (code, module, name) values
 ('ai.use','ai','AI Workforce: Xem và sử dụng'),
 ('ai.agent.edit','ai','AI Workforce: Quản lý nhân viên AI'),
 ('ai.task.assign','ai','AI Workforce: Giao và hủy nhiệm vụ'),
 ('ai.task.approve','ai','AI Workforce: Phê duyệt nhiệm vụ')
on conflict (code) do update set module=excluded.module,name=excluded.name;

insert into public.role_permissions (tenant_id,role_id,permission_code)
select r.tenant_id,r.id,p.code from public.roles r cross join public.permissions p
where r.code in ('owner','admin')
 and p.code in ('ai.use','ai.agent.edit','ai.task.assign','ai.task.approve')
on conflict do nothing;

create or replace function app.ai_require_permission(p_permission text)
returns uuid language plpgsql stable security definer set search_path=''
as $$
declare v_tenant uuid := app.current_tenant_id();
begin
 if auth.uid() is null or v_tenant is null then
  raise exception 'Chưa đăng nhập hoặc phiên không thuộc nhà xe đang hoạt động' using errcode='42501';
 end if;
 if p_permission not in ('ai.agent.edit','ai.task.assign','ai.task.approve')
    or (not app.is_tenant_admin() and not app.has_permission(p_permission)) then
  raise exception 'Không có quyền thực hiện thao tác AI Workforce' using errcode='42501';
 end if;
 return v_tenant;
end;
$$;
revoke all on function app.ai_require_permission(text) from public,anon,authenticated;

drop policy if exists ai_agents_select on public.ai_agents;
create policy ai_agents_select on public.ai_agents for select to authenticated
 using (tenant_id=app.current_tenant_id() and (app.is_tenant_admin() or app.has_permission('ai.use')));
drop policy if exists ai_tasks_select on public.ai_tasks;
create policy ai_tasks_select on public.ai_tasks for select to authenticated
 using (tenant_id=app.current_tenant_id() and (app.is_tenant_admin() or app.has_permission('ai.use')));
drop policy if exists ai_approvals_select on public.ai_approvals;
create policy ai_approvals_select on public.ai_approvals for select to authenticated
 using (tenant_id=app.current_tenant_id() and (app.is_tenant_admin() or app.has_permission('ai.use')));
drop policy if exists ai_activity_log_select on public.ai_activity_log;
create policy ai_activity_log_select on public.ai_activity_log for select to authenticated
 using (tenant_id=app.current_tenant_id() and (app.is_tenant_admin() or app.has_permission('ai.use')));
