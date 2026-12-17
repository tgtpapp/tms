-- Forward fix for Phase 02.8: a Worker may hand off a dependency without the
-- collaboration creator's JWT. The human RPC remains creator/admin-only.

-- Shared, private handoff implementation. The human wrapper supplies its
-- authenticated actor; the service wrapper deliberately supplies NULL.
create or replace function app.ai_task_worker_handoff_data(p_tenant uuid, p_task uuid, p_actor uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_task public.ai_tasks;
  v_run record;
  v_dependencies jsonb;
begin
  select * into v_task
    from public.ai_tasks t
   where t.tenant_id = p_tenant and t.id = p_task
   for share;
  if not found then
    raise exception 'Không tìm thấy nhiệm vụ trong nhà xe hiện tại' using errcode = 'P0002';
  end if;

  select r.id, r.goal, r.status, r.created_by, ct.task_key
    into v_run
    from public.ai_collaboration_tasks ct
    join public.ai_collaboration_runs r
      on r.tenant_id = ct.tenant_id and r.id = ct.run_id
   where ct.tenant_id = p_tenant and ct.task_id = p_task;
  if not found then
    return jsonb_build_object('collaboration', false);
  end if;
  if p_actor is not null and v_run.created_by is distinct from p_actor and not app.is_tenant_admin() then
    raise exception 'Chỉ người tạo run hoặc quản trị nhà xe được nhận bàn giao kết quả' using errcode = '42501';
  end if;
  if v_task.execution_state not in ('claimed','running') then
    raise exception 'Task chưa được Worker nhận để xử lý bàn giao' using errcode = '22023';
  end if;
  if v_run.status = 'cancelled' or (v_run.status in ('failed','partial','succeeded')
      and v_task.execution_state not in ('succeeded','failed','cancelled')) then
    raise exception 'Collaboration run không còn khả dụng để bàn giao' using errcode = '22023';
  end if;

  if exists (
    select 1
      from public.ai_collaboration_dependencies d
      join public.ai_tasks dep
        on dep.tenant_id = d.tenant_id and dep.id = d.depends_on_task_id
     where d.tenant_id = p_tenant and d.run_id = v_run.id and d.task_id = p_task
       and (dep.execution_state <> 'succeeded' or dep.status <> 'xong')
  ) then
    raise exception 'Kết quả phụ thuộc chưa sẵn sàng để bàn giao' using errcode = '22023';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'key', parent.task_key,
           'result', dep.result
         ) order by parent.ordinal), '[]'::jsonb)
    into v_dependencies
    from public.ai_collaboration_dependencies d
    join public.ai_collaboration_tasks parent
      on parent.tenant_id = d.tenant_id and parent.run_id = d.run_id
     and parent.task_id = d.depends_on_task_id
    join public.ai_tasks dep
      on dep.tenant_id = parent.tenant_id and dep.id = parent.task_id
   where d.tenant_id = p_tenant and d.run_id = v_run.id and d.task_id = p_task;
  if pg_column_size(v_dependencies) > 131072 then
    raise exception 'Tổng kết quả bàn giao vượt giới hạn 128 KB' using errcode = '22023';
  end if;

  insert into public.ai_activity_log (tenant_id, agent_id, task_id, level, message, actor_id)
  values (p_tenant, v_task.agent_id, p_task, 'info',
    format('Đã nhận bàn giao %s kết quả phụ thuộc cho task %s', jsonb_array_length(v_dependencies), v_run.task_key),
    p_actor);

  return jsonb_build_object(
    'collaboration', true,
    'run_id', v_run.id,
    'goal', v_run.goal,
    'task_key', v_run.task_key,
    'dependencies', v_dependencies
  );
end;
$$;
revoke all on function app.ai_task_worker_handoff_data(uuid, uuid, uuid) from public, anon, authenticated, service_role;

-- Preserve the human entry point and its existing tenant/permission/creator/admin
-- contract. Service role is deliberately NOT granted access to this wrapper.
create or replace function public.ai_task_worker_handoff(p_task uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.ai_require_permission('ai.task.assign');
  v_actor uuid := auth.uid();
begin
  if v_actor is null or not app.has_permission('ai.use') then
    raise exception 'Không có quyền sử dụng AI Collaboration' using errcode = '42501';
  end if;
  if p_task is null then
    raise exception 'Thiếu mã nhiệm vụ' using errcode = '22023';
  end if;
  return app.ai_task_worker_handoff_data(v_tenant, p_task, v_actor);
end;
$$;
revoke all on function public.ai_task_worker_handoff(uuid) from public, anon, authenticated, service_role;
grant execute on function public.ai_task_worker_handoff(uuid) to authenticated;

-- Only the trusted Edge Worker can use this entry point. A claim token is
-- scoped to one tenant/task and must still own a live lease. No creator JWT is
-- accepted or needed; passing a user ID in a claim does not change the actor.
create or replace function public.ai_task_worker_handoff_internal(p_tenant uuid, p_task uuid, p_claim_token uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_task public.ai_tasks;
  v_handoff jsonb;
begin
  -- PostgreSQL's role GUC records the outer SET ROLE (PostgREST switches to
  -- service_role); current_user inside SECURITY DEFINER is the function owner.
  -- The session fallback supports a direct service_role login. Do not trust
  -- request.jwt.claim.role: a JWT claim/custom GUC is not a PostgreSQL role.
  if coalesce(nullif(nullif(current_setting('role', true), ''), 'none'), session_user) <> 'service_role' then
    raise exception 'Chỉ Worker nội bộ được nhận bàn giao kết quả' using errcode = '42501';
  end if;
  if p_tenant is null or p_task is null then
    raise exception 'Thiếu nhà xe hoặc nhiệm vụ để nhận bàn giao' using errcode = '22023';
  end if;
  if p_claim_token is null then
    raise exception 'Thiếu claim hợp lệ để nhận bàn giao' using errcode = '42501';
  end if;

  select * into v_task
    from public.ai_tasks t
   where t.tenant_id = p_tenant and t.id = p_task
   for share;
  if not found then
    raise exception 'Không tìm thấy nhiệm vụ trong nhà xe đã xác minh' using errcode = 'P0002';
  end if;
  if v_task.claim_token is null or v_task.claim_token is distinct from p_claim_token then
    raise exception 'Claim không hợp lệ cho nhiệm vụ và nhà xe này' using errcode = '42501';
  end if;
  if v_task.execution_state not in ('claimed','running') then
    raise exception 'Task chưa được Worker nhận để xử lý bàn giao' using errcode = '22023';
  end if;
  if v_task.lease_expires_at is null or v_task.lease_expires_at <= clock_timestamp() then
    raise exception 'Lease Worker đã hết hạn; cần nhận nhiệm vụ lại' using errcode = '40001';
  end if;

  v_handoff := app.ai_task_worker_handoff_data(p_tenant, p_task, null);
  if v_task.lease_expires_at <= clock_timestamp() then
    raise exception 'Lease Worker đã hết hạn trong lúc nhận bàn giao' using errcode = '40001';
  end if;
  return v_handoff;
end;
$$;
revoke all on function public.ai_task_worker_handoff_internal(uuid, uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.ai_task_worker_handoff_internal(uuid, uuid, uuid) to service_role;

comment on function public.ai_task_worker_handoff(uuid) is
  'Human-only: direct dependency results for the run creator or tenant administrator; capped at 128 KB.';
comment on function public.ai_task_worker_handoff_internal(uuid, uuid, uuid) is
  'Service-role Worker only: direct dependency results for the supplied tenant/task and active claim token/lease; capped at 128 KB.';
