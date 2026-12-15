-- TMS AI – read-only health probe for AI Workforce RPCs.
-- Do not depend on PostgREST OpenAPI being enabled. This function only inspects
-- PostgreSQL function metadata and never invokes any business RPC.
create or replace function public.ai_workforce_probe()
returns table (
  name text,
  is_present boolean,
  can_execute boolean
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if app.current_tenant_id() is null then
    raise exception 'Không xác định được nhà xe hiện tại' using errcode = '42501';
  end if;

  return query
  select
    v.name,
    pg_catalog.to_regprocedure(v.signature) is not null as is_present,
    case
      when pg_catalog.to_regprocedure(v.signature) is null then false
      else pg_catalog.has_function_privilege(
        current_user,
        pg_catalog.to_regprocedure(v.signature),
        'EXECUTE'
      )
    end as can_execute
  from (values
    ('ai_agent_set_status', 'public.ai_agent_set_status(uuid,text)'),
    ('ai_task_assign', 'public.ai_task_assign(uuid,text,text[])'),
    ('ai_task_cancel', 'public.ai_task_cancel(uuid,text)'),
    ('ai_approval_decide', 'public.ai_approval_decide(uuid,boolean,text)'),
    ('ai_task_worker_authorize', 'public.ai_task_worker_authorize(uuid)')
  ) as v(name, signature)
  order by v.name;
end;
$$;

revoke all on function public.ai_workforce_probe() from public, anon;
grant execute on function public.ai_workforce_probe() to authenticated, service_role;

notify pgrst, 'reload schema';
