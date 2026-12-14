-- TMS AI Phase 02.6 — Agent Execution Worker.
-- Additive extension of the existing 02.4 queue and 02.7 capability contract.
-- No new provider, no production deployment, no browser write access.

alter table public.ai_tasks
  add column if not exists execution_state text not null default 'queued'
    check (execution_state in ('queued','claimed','running','succeeded','failed','cancelled')),
  add column if not exists attempt_count integer not null default 0
    check (attempt_count >= 0),
  add column if not exists max_attempts integer not null default 3
    check (max_attempts between 1 and 5),
  add column if not exists worker_id text,
  add column if not exists claim_token uuid,
  add column if not exists claimed_at timestamptz,
  add column if not exists started_at timestamptz,
  add column if not exists last_heartbeat_at timestamptz,
  add column if not exists lease_expires_at timestamptz,
  add column if not exists retry_after timestamptz,
  add column if not exists idempotency_key text;

-- Backfill the worker state for tasks created before Phase 02.6.
update public.ai_tasks
   set execution_state = case status
     when 'xong' then 'succeeded'
     when 'loi' then 'failed'
     when 'huy' then 'cancelled'
     when 'dang_chay' then 'running'
     when 'cho_duyet' then 'succeeded'
     else 'queued'
   end;

create index if not exists ai_tasks_execution_queue_idx
  on public.ai_tasks (tenant_id, execution_state, retry_after, created_at)
  where execution_state in ('queued','claimed','running');

create unique index if not exists ai_tasks_tenant_idempotency_idx
  on public.ai_tasks (tenant_id, idempotency_key)
  where idempotency_key is not null;

-- Keep legacy task status compatible with the current Command Center.
-- Revocation/cancellation from existing 02.4/02.7 RPCs is reflected in the worker state.
create or replace function app.ai_task_sync_execution_state()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status = 'huy' then
    new.execution_state := 'cancelled';
    new.claim_token := null;
    new.lease_expires_at := null;
    new.worker_id := null;
  elsif new.status = 'xong' then
    new.execution_state := 'succeeded';
    new.claim_token := null;
    new.lease_expires_at := null;
    new.worker_id := null;
  elsif new.status = 'loi' then
    new.execution_state := 'failed';
    new.claim_token := null;
    new.lease_expires_at := null;
    new.worker_id := null;
  end if;
  return new;
end;
$$;
revoke all on function app.ai_task_sync_execution_state() from public, anon, authenticated;
drop trigger if exists ai_tasks_sync_execution_state on public.ai_tasks;
create trigger ai_tasks_sync_execution_state
  before insert or update of status on public.ai_tasks
  for each row execute function app.ai_task_sync_execution_state();

-- User-JWT authorization boundary. Tenant identity is derived from the session;
-- requested capabilities must be assigned to the agent and allowed to the caller.
create or replace function public.ai_task_worker_authorize(p_task uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.ai_require_permission('ai.task.assign');
  v_task public.ai_tasks;
  v_agent public.ai_agents;
  v_requested text[];
  v_allowed text[];
  v_bad text;
  v_explicit boolean;
begin
  if auth.uid() is null or not app.has_permission('ai.use') then
    raise exception 'Không có quyền sử dụng AI Workforce' using errcode = '42501';
  end if;

  select * into v_task
    from public.ai_tasks t
   where t.tenant_id = v_tenant and t.id = p_task;
  if not found then
    raise exception 'Không tìm thấy nhiệm vụ trong nhà xe hiện tại' using errcode = 'P0002';
  end if;
  if v_task.status not in ('cho_giao','dang_chay')
     or v_task.execution_state not in ('queued','claimed','running') then
    raise exception 'Nhiệm vụ không ở trạng thái có thể thực thi' using errcode = '22023';
  end if;

  select * into v_agent
    from public.ai_agents a
   where a.tenant_id = v_tenant and a.id = v_task.agent_id;
  if not found or v_agent.status <> 'hoat_dong' or v_agent.revoked_at is not null then
    raise exception 'Nhân viên AI không hoạt động hoặc đã bị thu hồi quyền' using errcode = '42501';
  end if;

  -- No explicit task scope means only read-only capabilities that THIS caller can use.
  -- Write capabilities must be named explicitly and will create a human approval request.
  v_explicit := coalesce(cardinality(v_task.scope), 0) > 0;
  if not v_explicit then
    select coalesce(array_agg(c.code order by c.code), '{}') into v_requested
      from public.ai_capabilities c
     where c.code = any(v_agent.capabilities)
       and c.chi_doc
       and app.ai_agent_can(v_agent.id, c.code);
  else
    select coalesce(array_agg(distinct x order by x), '{}') into v_requested
      from unnest(v_task.scope) x;
  end if;

  select string_agg(x, ', ') into v_bad
    from unnest(coalesce(v_requested, '{}')) x
   where x <> all(coalesce(v_agent.capabilities, '{}'))
      or not exists (select 1 from public.ai_capabilities c where c.code = x);
  if v_bad is not null then
    raise exception 'Nhiệm vụ yêu cầu nghiệp vụ ngoài phạm vi nhân viên AI: %', v_bad
      using errcode = '42501';
  end if;

  select coalesce(array_agg(x order by x), '{}') into v_allowed
    from unnest(coalesce(v_requested, '{}')) x
   where app.ai_agent_can(v_agent.id, x);

  if v_explicit and cardinality(v_allowed) <> cardinality(coalesce(v_requested, '{}')) then
    raise exception 'Người giao nhiệm vụ không có đủ quyền cho phạm vi AI được yêu cầu'
      using errcode = '42501';
  end if;

  return jsonb_build_object(
    'tenant_id', v_tenant,
    'task_id', v_task.id,
    'agent_id', v_agent.id,
    'agent_name', v_agent.name,
    'agent_role', v_agent.role,
    'task_title', v_task.title,
    'task_scope', coalesce(v_task.scope, '{}'),
    'capabilities', coalesce(v_allowed, '{}')
  );
end;
$$;
revoke all on function public.ai_task_worker_authorize(uuid) from public, anon;
grant execute on function public.ai_task_worker_authorize(uuid) to authenticated;

-- The following RPCs are internal to the Edge Function and executable only by service_role.
create or replace function public.ai_task_worker_claim(
  p_tenant uuid,
  p_task uuid,
  p_worker_id text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_task public.ai_tasks;
  v_agent public.ai_agents;
  v_token uuid;
begin
  if p_tenant is null or p_task is null or p_worker_id is null
     or length(trim(p_worker_id)) not between 1 and 80 then
    raise exception 'Worker claim payload không hợp lệ' using errcode = '22023';
  end if;

  select * into v_task from public.ai_tasks t
   where t.tenant_id = p_tenant and t.id = p_task
   for update;
  if not found then
    return jsonb_build_object('claimed', false, 'reason', 'not_found');
  end if;

  if v_task.status in ('xong','loi','huy','cho_duyet')
     or v_task.execution_state in ('succeeded','failed','cancelled') then
    return jsonb_build_object('claimed', false, 'reason', 'terminal');
  end if;

  if v_task.execution_state in ('claimed','running')
     and v_task.lease_expires_at is not null and v_task.lease_expires_at > now() then
    return jsonb_build_object('claimed', false, 'reason', 'already_claimed');
  end if;

  if v_task.retry_after is not null and v_task.retry_after > now() then
    return jsonb_build_object('claimed', false, 'reason', 'retry_later',
      'retry_after', v_task.retry_after);
  end if;

  if v_task.attempt_count >= v_task.max_attempts then
    update public.ai_tasks
       set status = 'loi', execution_state = 'failed',
           error = 'Đã vượt quá số lần thử thực thi cho phép',
           finished_at = now(), claim_token = null, lease_expires_at = null, worker_id = null
     where tenant_id = p_tenant and id = p_task;
    insert into public.ai_activity_log (tenant_id, agent_id, task_id, level, message)
    values (p_tenant, v_task.agent_id, p_task, 'loi',
            'Nhiệm vụ kết thúc do đã vượt quá số lần thử thực thi');
    return jsonb_build_object('claimed', false, 'reason', 'max_attempts');
  end if;

  select * into v_agent from public.ai_agents a
   where a.tenant_id = p_tenant and a.id = v_task.agent_id;
  if not found or v_agent.status <> 'hoat_dong' or v_agent.revoked_at is not null then
    update public.ai_tasks
       set status = 'huy', error = 'Nhân viên AI không còn hoạt động hoặc đã bị thu hồi quyền',
           finished_at = now()
     where tenant_id = p_tenant and id = p_task;
    return jsonb_build_object('claimed', false, 'reason', 'agent_inactive');
  end if;

  v_token := gen_random_uuid();
  update public.ai_tasks
     set execution_state = 'claimed',
         attempt_count = attempt_count + 1,
         worker_id = trim(p_worker_id),
         claim_token = v_token,
         claimed_at = now(),
         last_heartbeat_at = now(),
         lease_expires_at = now() + interval '90 seconds',
         retry_after = null,
         error = null
   where tenant_id = p_tenant and id = p_task;

  insert into public.ai_activity_log (tenant_id, agent_id, task_id, level, message)
  values (p_tenant, v_task.agent_id, p_task, 'info',
          format('Worker đã nhận nhiệm vụ (lần thử %s/%s)', v_task.attempt_count + 1, v_task.max_attempts));

  return jsonb_build_object(
    'claimed', true, 'task_id', p_task, 'tenant_id', p_tenant,
    'agent_id', v_task.agent_id, 'claim_token', v_token,
    'attempt_count', v_task.attempt_count + 1,
    'max_attempts', v_task.max_attempts
  );
end;
$$;

create or replace function public.ai_task_worker_start(p_tenant uuid, p_task uuid, p_token uuid)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare v_count integer;
begin
  update public.ai_tasks t
     set execution_state = 'running', status = 'dang_chay',
         progress = greatest(coalesce(t.progress, 0), 5),
         started_at = coalesce(t.started_at, now()),
         last_heartbeat_at = now(), lease_expires_at = now() + interval '90 seconds'
   where t.tenant_id = p_tenant and t.id = p_task
     and t.execution_state = 'claimed' and t.claim_token = p_token
     and t.lease_expires_at > now() and t.status <> 'huy'
     and exists (
       select 1 from public.ai_agents a
        where a.tenant_id = p_tenant and a.id = t.agent_id
          and a.status = 'hoat_dong' and a.revoked_at is null
     );
  get diagnostics v_count = row_count;
  if v_count <> 1 then return false; end if;
  insert into public.ai_activity_log (tenant_id, task_id, level, message)
  values (p_tenant, p_task, 'info', 'Worker bắt đầu thực thi nhiệm vụ');
  return true;
end;
$$;

create or replace function public.ai_task_worker_heartbeat(
  p_tenant uuid, p_task uuid, p_token uuid, p_progress integer
)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare v_count integer;
begin
  if p_progress is null or p_progress not between 1 and 99 then
    raise exception 'Tiến độ Worker không hợp lệ' using errcode = '22023';
  end if;
  update public.ai_tasks t
     set progress = greatest(coalesce(t.progress, 0), p_progress),
         last_heartbeat_at = now(), lease_expires_at = now() + interval '90 seconds'
   where t.tenant_id = p_tenant and t.id = p_task
     and t.execution_state = 'running' and t.claim_token = p_token
     and t.lease_expires_at > now() and t.status <> 'huy'
     and exists (
       select 1 from public.ai_agents a
        where a.tenant_id = p_tenant and a.id = t.agent_id
          and a.status = 'hoat_dong' and a.revoked_at is null
     );
  get diagnostics v_count = row_count;
  return v_count = 1;
end;
$$;

create or replace function public.ai_task_worker_succeed(
  p_tenant uuid, p_task uuid, p_token uuid, p_result jsonb,
  p_requires_approval boolean default false,
  p_approval_action text default null,
  p_approval_impact text default null
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_task public.ai_tasks;
  v_approval uuid;
begin
  if p_result is null or pg_column_size(p_result) > 65536 then
    raise exception 'Kết quả Worker không hợp lệ hoặc vượt 64 KB' using errcode = '22023';
  end if;
  if coalesce(p_requires_approval, false)
     and (p_approval_action is null or length(trim(p_approval_action)) not between 1 and 160) then
    raise exception 'Thiếu mô tả hành động cần phê duyệt' using errcode = '22023';
  end if;

  select * into v_task from public.ai_tasks t
   where t.tenant_id = p_tenant and t.id = p_task
     and t.execution_state = 'running' and t.claim_token = p_token
     and t.lease_expires_at > now()
     and exists (
       select 1 from public.ai_agents a
        where a.tenant_id = p_tenant and a.id = t.agent_id
          and a.status = 'hoat_dong' and a.revoked_at is null
     )
   for update;
  if not found then
    raise exception 'Claim đã hết hạn, bị hủy hoặc đã được Worker khác tiếp nhận'
      using errcode = 'P0002';
  end if;

  update public.ai_tasks
     set status = 'xong', execution_state = 'succeeded',
         progress = 100, result = p_result, error = null,
         finished_at = now(), claim_token = null, lease_expires_at = null, worker_id = null
   where tenant_id = p_tenant and id = p_task;

  if coalesce(p_requires_approval, false) then
    insert into public.ai_approvals
      (tenant_id, agent_id, task_id, action, impact, requested_by)
    values
      (p_tenant, v_task.agent_id, p_task, trim(p_approval_action),
       nullif(left(trim(coalesce(p_approval_impact, '')), 1000), ''),
       v_task.created_by)
    returning id into v_approval;
  end if;

  insert into public.ai_activity_log (tenant_id, agent_id, task_id, level, message)
  values (p_tenant, v_task.agent_id, p_task, 'info',
          case when v_approval is null
            then 'Worker hoàn tất nhiệm vụ'
            else 'Worker hoàn tất bản đề xuất; đã tạo yêu cầu người có thẩm quyền xem xét' end);

  return jsonb_build_object('succeeded', true, 'approval_id', v_approval);
end;
$$;

create or replace function public.ai_task_worker_fail(
  p_tenant uuid, p_task uuid, p_token uuid, p_error text, p_retryable boolean default true
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_task public.ai_tasks;
  v_retry boolean;
  v_delay integer;
begin
  select * into v_task from public.ai_tasks t
   where t.tenant_id = p_tenant and t.id = p_task
     and t.claim_token = p_token
     and t.execution_state in ('claimed','running')
   for update;
  if not found then
    return jsonb_build_object('recorded', false, 'reason', 'claim_lost_or_cancelled');
  end if;

  v_retry := coalesce(p_retryable, true) and v_task.attempt_count < v_task.max_attempts;
  v_delay := least(300, 5 * (2 ^ greatest(v_task.attempt_count - 1, 0)))::integer;

  update public.ai_tasks
     set status = case when v_retry then 'cho_giao' else 'loi' end,
         execution_state = case when v_retry then 'queued' else 'failed' end,
         error = left(trim(coalesce(p_error, 'Lỗi thực thi không xác định')), 1000),
         progress = case when v_retry then 0 else coalesce(progress, 0) end,
         started_at = case when v_retry then null else started_at end,
         finished_at = case when v_retry then null else now() end,
         retry_after = case when v_retry then now() + make_interval(secs => v_delay) else null end,
         claim_token = null, lease_expires_at = null, worker_id = null
   where tenant_id = p_tenant and id = p_task;

  insert into public.ai_activity_log (tenant_id, agent_id, task_id, level, message)
  values (p_tenant, v_task.agent_id, p_task, case when v_retry then 'canh_bao' else 'loi' end,
          case when v_retry then 'Worker gặp lỗi; nhiệm vụ được xếp lịch thử lại'
               else 'Worker kết thúc nhiệm vụ do lỗi hoặc hết số lần thử' end);

  return jsonb_build_object('recorded', true, 'retry_scheduled', v_retry,
                            'retry_after', case when v_retry then now() + make_interval(secs => v_delay) else null end);
end;
$$;

revoke all on function public.ai_task_worker_claim(uuid, uuid, text),
  public.ai_task_worker_start(uuid, uuid, uuid),
  public.ai_task_worker_heartbeat(uuid, uuid, uuid, integer),
  public.ai_task_worker_succeed(uuid, uuid, uuid, jsonb, boolean, text, text),
  public.ai_task_worker_fail(uuid, uuid, uuid, text, boolean)
from public, anon, authenticated;
grant execute on function public.ai_task_worker_claim(uuid, uuid, text),
  public.ai_task_worker_start(uuid, uuid, uuid),
  public.ai_task_worker_heartbeat(uuid, uuid, uuid, integer),
  public.ai_task_worker_succeed(uuid, uuid, uuid, jsonb, boolean, text, text),
  public.ai_task_worker_fail(uuid, uuid, uuid, text, boolean)
to service_role;

comment on column public.ai_tasks.execution_state is
  'Worker state machine: queued -> claimed -> running -> succeeded/failed/cancelled; separate from legacy UI status.';
comment on column public.ai_tasks.claim_token is
  'Internal worker lease token; never exposed to authenticated/browser roles.';
comment on function public.ai_task_worker_authorize(uuid) is
  'User-JWT authorization boundary for the internal Agent Execution Worker.';
