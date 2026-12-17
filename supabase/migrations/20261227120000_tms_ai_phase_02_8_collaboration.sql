-- TMS AI Phase 02.8 — tenant-scoped DAG collaboration over the existing 02.6 worker.
-- This migration extends the existing ai_tasks queue; it does not create a second runner.
-- No business-table writes are performed by an Agent. Write intents remain in ai_approvals.

-- Forward compatibility for installations that already applied 02.4/02.6 from main.
-- Keep historical migrations immutable; new deployments and existing databases get the
-- same approval/worker contract here before creating collaboration objects.
alter table public.ai_approvals add column if not exists expires_at timestamptz;
alter table public.ai_approvals add column if not exists kind text not null default 'proposal';
do $$ declare v_name text; begin
  if not exists(select 1 from pg_constraint where conrelid='public.ai_approvals'::regclass and conname='ai_approvals_kind_check') then
    alter table public.ai_approvals add constraint ai_approvals_kind_check check (kind in ('proposal','action'));
  end if;
  for v_name in select conname from pg_constraint where conrelid='public.ai_approvals'::regclass and contype='c' and pg_get_constraintdef(oid) like '%decided_at%' and pg_get_constraintdef(oid) like '%decided_by%' and conname <> 'ai_approvals_decision_state_check' loop
    execute format('alter table public.ai_approvals drop constraint %I',v_name);
  end loop;
  if not exists(select 1 from pg_constraint where conrelid='public.ai_approvals'::regclass and conname='ai_approvals_decision_state_check') then
    alter table public.ai_approvals add constraint ai_approvals_decision_state_check check ((status='cho_duyet' and decided_at is null and decided_by is null) or (status in ('da_duyet','tu_choi') and decided_at is not null and decided_by is not null) or (status='het_han' and decided_at is not null));
  end if;
  if not exists(select 1 from pg_constraint where conrelid='public.ai_tasks'::regclass and conname='ai_tasks_execution_state_check' and pg_get_constraintdef(oid) like '%waiting_approval%') then
    alter table public.ai_tasks drop constraint if exists ai_tasks_execution_state_check;
    alter table public.ai_tasks add constraint ai_tasks_execution_state_check check (execution_state in ('queued','claimed','running','waiting_approval','succeeded','failed','cancelled'));
  end if;
end $$;
create unique index if not exists ai_approvals_tenant_id_idx on public.ai_approvals(tenant_id,id);
update public.ai_tasks set execution_state='waiting_approval',claim_token=null,lease_expires_at=null,worker_id=null
 where status='cho_duyet' and execution_state is distinct from 'waiting_approval';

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
  elsif new.status = 'cho_duyet' then
    new.execution_state := 'waiting_approval';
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

create or replace function public.ai_task_cancel(p_task uuid, p_reason text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_tenant uuid := app.ai_require_permission('ai.task.assign');
  v_agent uuid;
begin
  if p_task is null then
    raise exception 'Thiếu mã nhiệm vụ' using errcode = '22023';
  end if;

  update public.ai_tasks
     set status = 'huy',
         error = nullif(left(trim(coalesce(p_reason, '')), 1000), ''),
         finished_at = now()
   where tenant_id = v_tenant and id = p_task
     and status in ('cho_giao', 'dang_chay', 'cho_duyet')
  returning agent_id into v_agent;
  if not found then
    raise exception 'Không tìm thấy nhiệm vụ hoặc nhiệm vụ đã kết thúc' using errcode = 'P0002';
  end if;
  update public.ai_approvals set status='het_han', decided_at=now(), decided_by=auth.uid(), decision_note=left(coalesce(nullif(trim(p_reason),''),'Nhiệm vụ đã bị hủy.'),1000)
   where tenant_id=v_tenant and task_id=p_task and status='cho_duyet';

  insert into public.ai_activity_log (tenant_id, agent_id, task_id, level, message, actor_id)
  values (v_tenant, v_agent, p_task, 'canh_bao',
          'Nhiệm vụ đã được người quản lý dừng' ||
          case when nullif(trim(coalesce(p_reason, '')), '') is null then '' else ': ' || left(trim(p_reason), 1000) end,
          auth.uid());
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
  v_existing uuid;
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
    if coalesce(p_requires_approval,false) and exists(select 1 from public.ai_tasks t where t.tenant_id=p_tenant and t.id=p_task and t.status in ('cho_duyet','xong','huy') and t.result=p_result) then
      select id into v_existing from public.ai_approvals where tenant_id=p_tenant and task_id=p_task and kind='proposal' order by requested_at desc limit 1;
      if v_existing is not null then return jsonb_build_object('succeeded',true,'approval_id',v_existing,'existing',true); end if;
    end if;
    if not coalesce(p_requires_approval,false) and exists(select 1 from public.ai_tasks t where t.tenant_id=p_tenant and t.id=p_task and t.status='xong' and t.result=p_result) then
      return jsonb_build_object('succeeded',true,'approval_id',null,'existing',true);
    end if;
    raise exception 'Claim đã hết hạn, bị hủy hoặc đã được Worker khác tiếp nhận'
      using errcode = 'P0002';
  end if;

  update public.ai_tasks
     set status = case when coalesce(p_requires_approval, false) then 'cho_duyet' else 'xong' end,
         execution_state = case when coalesce(p_requires_approval, false) then 'waiting_approval' else 'succeeded' end,
         progress = case when coalesce(p_requires_approval, false) then 90 else 100 end, result = p_result, error = null,
         finished_at = case when coalesce(p_requires_approval, false) then null else now() end, claim_token = null, lease_expires_at = null, worker_id = null
   where tenant_id = p_tenant and id = p_task;

  if coalesce(p_requires_approval, false) then
    insert into public.ai_approvals
      (tenant_id, agent_id, task_id, action, impact, requested_by, expires_at)
    values
      (p_tenant, v_task.agent_id, p_task, trim(p_approval_action),
       nullif(left(trim(coalesce(p_approval_impact, '')), 1000), ''),
       v_task.created_by, now() + interval '24 hours')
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

revoke all on function public.ai_task_worker_succeed(uuid,uuid,uuid,jsonb,boolean,text,text) from public,anon,authenticated;
grant execute on function public.ai_task_worker_succeed(uuid,uuid,uuid,jsonb,boolean,text,text) to service_role;
comment on column public.ai_tasks.execution_state is 'Worker state machine: queued -> claimed -> running -> waiting_approval/succeeded/failed/cancelled; legacy status stays synchronized.';

-- Private transaction marker used only by SECURITY DEFINER cancellation paths.
-- A client-controlled GUC must never be able to suppress dependency/audit triggers.
create table app.ai_collaboration_internal_flags (
  backend_pid integer not null,
  transaction_id bigint not null,
  run_id uuid not null,
  operation text not null check (operation in ('cancel','deadline')),
  primary key (backend_pid, transaction_id, run_id, operation)
);
alter table app.ai_collaboration_internal_flags enable row level security;
revoke all on app.ai_collaboration_internal_flags from public, anon, authenticated, service_role;

create table public.ai_collaboration_runs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null default app.current_tenant_id() references public.tenants(id),
  goal text not null check (length(trim(goal)) between 1 and 2000),
  status text not null default 'queued'
    check (status in ('queued','running','waiting_approval','partial','succeeded','failed','cancelled')),
  created_by uuid references auth.users(id) on delete set null,
  idempotency_key text check (idempotency_key is null or length(trim(idempotency_key)) between 1 and 120),
  request_fingerprint text not null check (request_fingerprint ~ '^[0-9a-f]{32}$'),
  max_parallel_tasks integer not null default 4 check (max_parallel_tasks between 1 and 8),
  deadline_at timestamptz,
  final_result jsonb,
  error text check (error is null or length(error) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (tenant_id, id),
  check (deadline_at is null or deadline_at > created_at)
);
create unique index ai_collaboration_runs_idempotency_idx
  on public.ai_collaboration_runs (tenant_id, idempotency_key)
  where idempotency_key is not null;
create index ai_collaboration_runs_tenant_created_idx
  on public.ai_collaboration_runs (tenant_id, created_at desc);

create table public.ai_collaboration_tasks (
  tenant_id uuid not null,
  run_id uuid not null,
  task_id uuid not null,
  task_key text not null check (task_key ~ '^[a-z0-9][a-z0-9_-]{0,59}$'),
  ordinal integer not null check (ordinal between 1 and 32),
  created_at timestamptz not null default now(),
  primary key (tenant_id, run_id, task_id),
  unique (tenant_id, run_id, task_key),
  unique (tenant_id, task_id),
  foreign key (tenant_id, run_id) references public.ai_collaboration_runs(tenant_id, id) on delete restrict,
  foreign key (tenant_id, task_id) references public.ai_tasks(tenant_id, id) on delete restrict
);
create index ai_collaboration_tasks_run_ordinal_idx
  on public.ai_collaboration_tasks (tenant_id, run_id, ordinal);

create table public.ai_collaboration_dependencies (
  tenant_id uuid not null,
  run_id uuid not null,
  task_id uuid not null,
  depends_on_task_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (tenant_id, run_id, task_id, depends_on_task_id),
  check (task_id <> depends_on_task_id),
  foreign key (tenant_id, run_id, task_id)
    references public.ai_collaboration_tasks(tenant_id, run_id, task_id) on delete restrict,
  foreign key (tenant_id, run_id, depends_on_task_id)
    references public.ai_collaboration_tasks(tenant_id, run_id, task_id) on delete restrict
);
create index ai_collaboration_dependencies_parent_idx
  on public.ai_collaboration_dependencies (tenant_id, run_id, depends_on_task_id);

alter table public.ai_collaboration_runs enable row level security;
alter table public.ai_collaboration_tasks enable row level security;
alter table public.ai_collaboration_dependencies enable row level security;

revoke all on public.ai_collaboration_runs, public.ai_collaboration_tasks, public.ai_collaboration_dependencies
  from public, anon, authenticated, service_role;
grant select on public.ai_collaboration_runs, public.ai_collaboration_tasks, public.ai_collaboration_dependencies
  to authenticated;
-- Writes are performed by owner-owned SECURITY DEFINER RPCs; no direct service_role table grant.

create policy ai_collaboration_runs_select on public.ai_collaboration_runs
  for select to authenticated
  using (tenant_id = app.current_tenant_id() and app.has_permission('ai.use'));
create policy ai_collaboration_tasks_select on public.ai_collaboration_tasks
  for select to authenticated
  using (tenant_id = app.current_tenant_id() and app.has_permission('ai.use'));
create policy ai_collaboration_dependencies_select on public.ai_collaboration_dependencies
  for select to authenticated
  using (tenant_id = app.current_tenant_id() and app.has_permission('ai.use'));

create function app.ai_collaboration_refresh_run(p_run uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run public.ai_collaboration_runs;
  v_total integer;
  v_succeeded integer;
  v_failed integer;
  v_active integer;
  v_pending_approvals integer;
  v_status text;
  v_result jsonb;
begin
  select * into v_run
    from public.ai_collaboration_runs r
   where r.id = p_run
   for update;
  if not found or v_run.status = 'cancelled' then
    return;
  end if;

  select count(*)::integer,
         count(*) filter (where t.execution_state = 'succeeded')::integer,
         count(*) filter (where t.execution_state in ('failed','cancelled'))::integer,
         count(*) filter (where t.execution_state in ('claimed','running'))::integer
    into v_total, v_succeeded, v_failed, v_active
    from public.ai_collaboration_tasks ct
    join public.ai_tasks t on t.tenant_id = ct.tenant_id and t.id = ct.task_id
   where ct.tenant_id = v_run.tenant_id and ct.run_id = p_run;

  select count(*)::integer into v_pending_approvals
    from public.ai_approvals ap
    join public.ai_collaboration_tasks ct
      on ct.tenant_id = ap.tenant_id and ct.task_id = ap.task_id
   where ct.tenant_id = v_run.tenant_id and ct.run_id = p_run
     and ap.status = 'cho_duyet';

  select coalesce(jsonb_agg(jsonb_build_object(
           'key', ct.task_key,
           'task_id', t.id,
           'agent_id', t.agent_id,
           'status', t.execution_state,
           'result', t.result,
           'error', t.error,
           'finished_at', t.finished_at
         ) order by ct.ordinal), '[]'::jsonb)
    into v_result
    from public.ai_collaboration_tasks ct
    join public.ai_tasks t on t.tenant_id = ct.tenant_id and t.id = ct.task_id
   where ct.tenant_id = v_run.tenant_id and ct.run_id = p_run;

  if v_total = 0 then
    v_status := 'queued';
  elsif v_pending_approvals > 0 then
    v_status := 'waiting_approval';
  elsif v_succeeded + v_failed = v_total then
    if v_failed = 0 then
      v_status := 'succeeded';
    elsif v_succeeded > 0 then
      v_status := 'partial';
    else
      v_status := 'failed';
    end if;
  elsif v_active > 0 or v_succeeded > 0 or v_failed > 0 then
    v_status := 'running';
  else
    v_status := 'queued';
  end if;

  update public.ai_collaboration_runs
     set status = v_status,
         final_result = v_result,
         error = case
           when v_status = 'partial' then 'Một hoặc nhiều nhiệm vụ con thất bại hoặc bị hủy.'
           when v_status = 'failed' then 'Tất cả nhiệm vụ con đều thất bại hoặc bị hủy.'
           else null
         end,
         finished_at = case when v_status in ('succeeded','partial','failed') then now() else null end,
         updated_at = now()
   where tenant_id = v_run.tenant_id and id = p_run
     and status is distinct from 'cancelled';

  if v_run.status is distinct from v_status then
    insert into public.ai_activity_log (tenant_id, level, message, actor_id)
    values (v_run.tenant_id, 'info',
      format('Collaboration run %s chuyển trạng thái: %s → %s', p_run, v_run.status, v_status),
      auth.uid());
  end if;
end;
$$;
revoke all on function app.ai_collaboration_refresh_run(uuid) from public, anon, authenticated;

create function app.ai_collaboration_task_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run uuid;
begin
  select ct.run_id into v_run
    from public.ai_collaboration_tasks ct
   where ct.tenant_id = new.tenant_id and ct.task_id = new.id;
  if v_run is null then
    return new;
  end if;
  if exists (
    select 1 from app.ai_collaboration_internal_flags f
     where f.backend_pid = pg_catalog.pg_backend_pid()
       and f.transaction_id = pg_catalog.pg_current_xact_id()::text::bigint
       and f.run_id = v_run
  ) then
    return new;
  end if;

  -- A terminal failure blocks every descendant. Cancel those descendants in-place;
  -- the existing 02.6 trigger invalidates their worker leases and preserves history.
  if new.execution_state in ('failed','cancelled') then
    -- Cancel only direct dependants here. Their own row triggers propagate to the
    -- next DAG level, avoiding repeated updates of the same row in one SQL command.
    update public.ai_tasks t
       set status = 'huy',
           error = left('Nhiệm vụ phụ thuộc không thể tiếp tục vì một nhiệm vụ trước đó thất bại hoặc bị hủy.', 1000),
           finished_at = now()
     where t.tenant_id = new.tenant_id
       and t.id in (
         select d.task_id
           from public.ai_collaboration_dependencies d
          where d.tenant_id = new.tenant_id and d.run_id = v_run
            and d.depends_on_task_id = new.id
       )
       and t.execution_state not in ('succeeded','failed','cancelled');
  end if;

  perform app.ai_collaboration_refresh_run(v_run);
  return new;
end;
$$;
revoke all on function app.ai_collaboration_task_changed() from public, anon, authenticated;
create trigger ai_collaboration_task_changed
  after update of execution_state, status, result, error, finished_at on public.ai_tasks
  for each row execute function app.ai_collaboration_task_changed();

create function app.ai_collaboration_guard_approval_decision()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op='UPDATE' and old.status <> 'cho_duyet' and new.status is distinct from old.status then
    raise exception 'Quyết định đã kết thúc không thể thay đổi' using errcode='22023';
  end if;
  if new.status in ('da_duyet','tu_choi') and (new.decided_at is null or new.decided_by is null) then
    raise exception 'Quyết định cần người duyệt và thời điểm' using errcode='22023';
  end if;
  if new.status in ('da_duyet','tu_choi') and exists (
    select 1
      from public.ai_collaboration_tasks ct
      join public.ai_collaboration_runs r
        on r.tenant_id = ct.tenant_id and r.id = ct.run_id
     where ct.tenant_id = new.tenant_id and ct.task_id = new.task_id
       and r.status = 'cancelled'
  ) then
    raise exception 'Collaboration run đã hủy; không thể phê duyệt đề xuất cũ'
      using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function app.ai_collaboration_guard_approval_decision() from public, anon, authenticated;
create trigger ai_collaboration_guard_approval_decision
  before update of status on public.ai_approvals
  for each row execute function app.ai_collaboration_guard_approval_decision();

create function app.ai_collaboration_approval_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_run uuid;
begin
  select ct.run_id into v_run
    from public.ai_collaboration_tasks ct
   where ct.tenant_id = new.tenant_id and ct.task_id = new.task_id;
  if v_run is not null and not exists (
    select 1 from app.ai_collaboration_internal_flags f
     where f.backend_pid = pg_catalog.pg_backend_pid()
       and f.transaction_id = pg_catalog.pg_current_xact_id()::text::bigint
       and f.run_id = v_run
  ) then
    perform app.ai_collaboration_refresh_run(v_run);
  end if;
  return new;
end;
$$;
revoke all on function app.ai_collaboration_approval_changed() from public, anon, authenticated;
create trigger ai_collaboration_approval_changed
  after insert or update of status on public.ai_approvals
  for each row execute function app.ai_collaboration_approval_changed();

create function public.ai_collaboration_create(
  p_goal text,
  p_tasks jsonb,
  p_idempotency_key text default null,
  p_max_parallel_tasks integer default 4,
  p_deadline_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.ai_require_permission('ai.task.assign');
  v_run uuid;
  v_fingerprint text;
  v_item jsonb;
  v_task_key text;
  v_agent uuid;
  v_title text;
  v_scope text[];
  v_task_id uuid;
  v_task_map jsonb := '{}'::jsonb;
  v_dep text;
  v_bad text;
  v_depth integer;
  v_edge_count integer;
begin
  if auth.uid() is null or not app.has_permission('ai.use') then
    raise exception 'Không có quyền sử dụng AI Collaboration' using errcode = '42501';
  end if;
  if p_goal is null or length(trim(p_goal)) not between 1 and 2000 then
    raise exception 'Mục tiêu phối hợp phải từ 1 đến 2000 ký tự' using errcode = '22023';
  end if;
  if p_tasks is null or jsonb_typeof(p_tasks) <> 'array' then
    raise exception 'Danh sách nhiệm vụ con phải là một mảng JSON' using errcode = '22023';
  end if;
  if jsonb_array_length(p_tasks) not between 1 and 32 then
    raise exception 'Một collaboration run phải có từ 1 đến 32 nhiệm vụ con' using errcode = '22023';
  end if;
  if pg_column_size(p_tasks) > 262144 then
    raise exception 'Payload collaboration vượt giới hạn 256 KB' using errcode = '22023';
  end if;
  if p_max_parallel_tasks is null or p_max_parallel_tasks not between 1 and 8 then
    raise exception 'Số Agent chạy song song phải từ 1 đến 8' using errcode = '22023';
  end if;
  if p_deadline_at is not null and
     (p_deadline_at <= now() or p_deadline_at > now() + interval '24 hours') then
    raise exception 'Thời hạn run phải nằm trong 24 giờ tới' using errcode = '22023';
  end if;
  if p_idempotency_key is not null and length(trim(p_idempotency_key)) not between 1 and 120 then
    raise exception 'Idempotency key phải từ 1 đến 120 ký tự' using errcode = '22023';
  end if;

  -- Validate shape, stable keys, dependency arrays and references before creating any task.
  if exists (
    select 1 from jsonb_array_elements(p_tasks) e(value)
     where jsonb_typeof(value) <> 'object'
        or coalesce(value->>'key','') !~ '^[a-z0-9][a-z0-9_-]{0,59}$'
        or coalesce(value->>'title','') = ''
        or length(value->>'title') > 2000
        or coalesce(value->>'agent_id','') = ''
        or (value ? 'scope' and jsonb_typeof(value->'scope') <> 'array')
        or (value ? 'depends_on' and jsonb_typeof(value->'depends_on') <> 'array')
  ) then
    raise exception 'Cấu trúc nhiệm vụ con không hợp lệ' using errcode = '22023';
  end if;

  if exists (
    select 1 from jsonb_array_elements(p_tasks) e(value)
     where (value ? 'scope' and jsonb_array_length(value->'scope') > 16)
        or (value ? 'depends_on' and jsonb_array_length(value->'depends_on') > 31)
  ) then
    raise exception 'Mỗi task tối đa 16 capability và 31 dependency' using errcode = '22023';
  end if;

  select count(*)::integer into v_edge_count
    from jsonb_array_elements(p_tasks) e(value)
    cross join lateral jsonb_array_elements_text(coalesce(value->'depends_on','[]'::jsonb)) d(dep);
  if v_edge_count > 64 then
    raise exception 'DAG vượt giới hạn 64 dependency edges' using errcode = '22023';
  end if;

  if (select count(*) from (select value->>'key' k from jsonb_array_elements(p_tasks)) q)
     <> (select count(distinct value->>'key') from jsonb_array_elements(p_tasks)) then
    raise exception 'Task key bị trùng trong cùng collaboration run' using errcode = '22023';
  end if;

  if exists (
    select 1
      from jsonb_array_elements(p_tasks) e(value)
      cross join lateral jsonb_array_elements_text(coalesce(value->'depends_on','[]'::jsonb)) d(dep)
     where d.dep = value->>'key'
  ) then
    raise exception 'Nhiệm vụ không thể phụ thuộc vào chính nó' using errcode = '22023';
  end if;

  select string_agg(distinct d.dep, ', ') into v_bad
    from jsonb_array_elements(p_tasks) e(value)
    cross join lateral jsonb_array_elements_text(coalesce(value->'depends_on','[]'::jsonb)) d(dep)
   where not exists (
     select 1 from jsonb_array_elements(p_tasks) x(value) where x.value->>'key' = d.dep
   );
  if v_bad is not null then
    raise exception 'Dependency tham chiếu task key không tồn tại: %', v_bad using errcode = '22023';
  end if;

  if exists (
    select 1
      from jsonb_array_elements(p_tasks) e(value)
      cross join lateral jsonb_array_elements_text(coalesce(value->'depends_on','[]'::jsonb)) d(dep)
     group by value->>'key', d.dep
    having count(*) > 1
  ) then
    raise exception 'Dependency bị khai báo trùng' using errcode = '22023';
  end if;

  -- Reject cycles and bound the longest dependency chain to four edges.
  if exists (
    with recursive defs as (
      select value->>'key' as task_key,
             coalesce(value->'depends_on','[]'::jsonb) as deps
        from jsonb_array_elements(p_tasks)
    ),
    edges as (
      select d.task_key, x.dep
        from defs d
        cross join lateral jsonb_array_elements_text(d.deps) x(dep)
    ),
    walk(origin, node, path, is_cycle) as (
      select e.task_key, e.dep, array[e.task_key, e.dep], e.task_key = e.dep
        from edges e
      union all
      select w.origin, e.dep, w.path || e.dep, e.dep = any(w.path)
        from walk w
        join edges e on e.task_key = w.node
       where not w.is_cycle
    )
    select 1 from walk where is_cycle
  ) then
    raise exception 'Dependency graph có chu trình; không thể điều phối' using errcode = '22023';
  end if;

  with recursive defs as (
    select value->>'key' as task_key,
           coalesce(value->'depends_on','[]'::jsonb) as deps
      from jsonb_array_elements(p_tasks)
  ),
  edges as (
    select d.task_key, x.dep
      from defs d
      cross join lateral jsonb_array_elements_text(d.deps) x(dep)
  ),
  walk(origin, node, depth) as (
    select d.task_key, d.task_key, 0 from defs d
    union all
    select w.origin, e.dep, w.depth + 1
      from walk w join edges e on e.task_key = w.node
     where w.depth < 32
  )
  select coalesce(max(depth),0) into v_depth from walk;
  if v_depth > 4 then
    raise exception 'Độ sâu phân rã vượt quá 4 cấp' using errcode = '22023';
  end if;

  -- Check each Agent and every explicitly requested capability against the caller's
  -- current tenant permissions. Worker 02.6 repeats authorization at execution time.
  for v_item in select value from jsonb_array_elements(p_tasks)
  loop
    begin
      v_agent := (v_item->>'agent_id')::uuid;
    exception when others then
      raise exception 'Agent ID không hợp lệ cho task %', v_item->>'key' using errcode = '22023';
    end;
    select coalesce(array(select jsonb_array_elements_text(v_item->'scope')), null) into v_scope;
    if not exists (
      select 1 from public.ai_agents a
       where a.tenant_id = v_tenant and a.id = v_agent
         and a.status = 'hoat_dong' and a.revoked_at is null
    ) then
      raise exception 'Agent không hoạt động hoặc không thuộc nhà xe hiện tại: %', v_item->>'key'
        using errcode = '42501';
    end if;
    if coalesce(cardinality(v_scope),0) > 0 then
      foreach v_dep in array v_scope loop
        if not app.ai_agent_can(v_agent, v_dep) then
          raise exception 'Agent hoặc người giao không có capability % cho task %', v_dep, v_item->>'key'
            using errcode = '42501';
        end if;
      end loop;
    end if;
  end loop;

  v_fingerprint := md5(jsonb_build_object(
    'goal', trim(p_goal), 'tasks', p_tasks,
    'max_parallel_tasks', p_max_parallel_tasks, 'deadline_at', p_deadline_at
  )::text);

  insert into public.ai_collaboration_runs
    (tenant_id, goal, created_by, idempotency_key, request_fingerprint, max_parallel_tasks, deadline_at)
  values
    (v_tenant, trim(p_goal), auth.uid(), nullif(trim(coalesce(p_idempotency_key,'')), ''),
     v_fingerprint, p_max_parallel_tasks, p_deadline_at)
  on conflict (tenant_id, idempotency_key) where idempotency_key is not null do nothing
  returning id into v_run;

  if v_run is null then
    select id, request_fingerprint into v_run, v_bad
      from public.ai_collaboration_runs
     where tenant_id = v_tenant and idempotency_key = trim(p_idempotency_key)
     for update;
    if v_bad is distinct from v_fingerprint then
      raise exception 'Idempotency key đã được dùng cho một yêu cầu khác' using errcode = '23505';
    end if;
    return jsonb_build_object('run_id', v_run, 'existing', true);
  end if;
  for v_item in
    select value from jsonb_array_elements(p_tasks) with ordinality as x(value, ord) order by ord
  loop
    v_task_key := v_item->>'key';
    v_agent := (v_item->>'agent_id')::uuid;
    v_title := trim(v_item->>'title');
    select coalesce(array(select jsonb_array_elements_text(v_item->'scope')), null) into v_scope;
    select (public.ai_task_assign(v_agent, v_title, v_scope)->>'id')::uuid into v_task_id;
    insert into public.ai_collaboration_tasks (tenant_id, run_id, task_id, task_key, ordinal)
    values (v_tenant, v_run, v_task_id, v_task_key,
      (select ord::integer from jsonb_array_elements(p_tasks) with ordinality x(value,ord)
        where x.value->>'key' = v_task_key));
    v_task_map := v_task_map || jsonb_build_object(v_task_key, v_task_id);
  end loop;

  for v_item in select value from jsonb_array_elements(p_tasks)
  loop
    v_task_id := (v_task_map->>(v_item->>'key'))::uuid;
    for v_dep in
      select jsonb_array_elements_text(coalesce(v_item->'depends_on','[]'::jsonb))
    loop
      insert into public.ai_collaboration_dependencies
        (tenant_id, run_id, task_id, depends_on_task_id)
      values (v_tenant, v_run, v_task_id, (v_task_map->>v_dep)::uuid);
    end loop;
  end loop;

  insert into public.ai_activity_log (tenant_id, agent_id, task_id, level, message, actor_id)
  select d.tenant_id, child.agent_id, d.task_id, 'info',
         format('Đã khai báo bàn giao phụ thuộc %s → %s trong collaboration run %s',
                parent.task_key, child_link.task_key, v_run),
         auth.uid()
    from public.ai_collaboration_dependencies d
    join public.ai_tasks child on child.tenant_id = d.tenant_id and child.id = d.task_id
    join public.ai_collaboration_tasks child_link
      on child_link.tenant_id = d.tenant_id and child_link.run_id = d.run_id and child_link.task_id = d.task_id
    join public.ai_collaboration_tasks parent
      on parent.tenant_id = d.tenant_id and parent.run_id = d.run_id and parent.task_id = d.depends_on_task_id
   where d.tenant_id = v_tenant and d.run_id = v_run;

  insert into public.ai_activity_log (tenant_id, level, message, actor_id)
  values (v_tenant, 'info',
    format('Đã tạo collaboration run %s với %s nhiệm vụ con', v_run, jsonb_array_length(p_tasks)),
    auth.uid());

  perform app.ai_collaboration_refresh_run(v_run);
  return jsonb_build_object('run_id', v_run, 'existing', false, 'task_count', jsonb_array_length(p_tasks));
end;
$$;

create function public.ai_collaboration_cancel(p_run uuid, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.ai_require_permission('ai.task.assign');
  v_status text;
begin
  if p_run is null then
    raise exception 'Thiếu mã collaboration run' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_run::text, 0));
  select status into v_status
    from public.ai_collaboration_runs
   where tenant_id = v_tenant and id = p_run;
  if not found then
    raise exception 'Không tìm thấy collaboration run trong nhà xe hiện tại' using errcode = 'P0002';
  end if;
  if v_status in ('succeeded','partial','failed','cancelled') then
    raise exception 'Collaboration run đã kết thúc' using errcode = '22023';
  end if;

  -- Suppress per-row aggregate refresh while bulk-cancelling. This avoids holding
  -- the run row while waiting on child-task/approval locks owned by other workers.
  insert into app.ai_collaboration_internal_flags (backend_pid, transaction_id, run_id, operation)
  values (pg_catalog.pg_backend_pid(), pg_catalog.pg_current_xact_id()::text::bigint, p_run, 'cancel');

  -- Cancel child tasks before changing the run row. Worker completion locks a task
  -- before refreshing the run; this order avoids a run↔task deadlock.
  update public.ai_tasks t
     set status = 'huy',
         error = left(coalesce(nullif(trim(p_reason),''),'Người vận hành đã hủy collaboration run.'),1000),
         finished_at = now()
   where t.tenant_id = v_tenant
     and t.id in (
       select ct.task_id from public.ai_collaboration_tasks ct
        where ct.tenant_id = v_tenant and ct.run_id = p_run
     )
     and t.execution_state not in ('succeeded','failed','cancelled');

  -- Pending proposals expire with a human-initiated run cancellation.
  update public.ai_approvals ap
     set status = 'het_han',
         decided_at = now(),
         decided_by = auth.uid(),
         decision_note = left(coalesce(nullif(trim(p_reason),''),'Collaboration run đã bị hủy.'),1000)
   where ap.tenant_id = v_tenant and ap.status = 'cho_duyet'
     and ap.task_id in (
       select ct.task_id from public.ai_collaboration_tasks ct
        where ct.tenant_id = v_tenant and ct.run_id = p_run
     );

  update public.ai_collaboration_runs r
     set status = 'cancelled',
         error = nullif(left(trim(coalesce(p_reason,'')),1000),''),
         final_result = coalesce((
           select jsonb_agg(jsonb_build_object(
             'key', ct.task_key, 'task_id', t.id, 'agent_id', t.agent_id,
             'status', t.execution_state, 'result', t.result, 'error', t.error,
             'finished_at', t.finished_at
           ) order by ct.ordinal)
             from public.ai_collaboration_tasks ct
             join public.ai_tasks t on t.tenant_id = ct.tenant_id and t.id = ct.task_id
            where ct.tenant_id = v_tenant and ct.run_id = p_run
         ), '[]'::jsonb),
         finished_at = now(),
         updated_at = now()
   where r.tenant_id = v_tenant and r.id = p_run;

  delete from app.ai_collaboration_internal_flags
   where backend_pid = pg_catalog.pg_backend_pid()
     and transaction_id = pg_catalog.pg_current_xact_id()::text::bigint
     and run_id = p_run and operation = 'cancel';

  insert into public.ai_activity_log (tenant_id, level, message, actor_id)
  values (v_tenant, 'canh_bao', format('Người vận hành đã hủy collaboration run %s', p_run), auth.uid());
end;
$$;

create function public.ai_collaboration_get(p_run uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.current_tenant_id();
  v_result jsonb;
begin
  if auth.uid() is null or v_tenant is null or not app.has_permission('ai.use') then
    raise exception 'Không có quyền xem AI Collaboration' using errcode = '42501';
  end if;
  select jsonb_build_object(
    'id', r.id, 'goal', r.goal, 'status', r.status,
    'created_by', r.created_by,
    'can_execute', (r.created_by = auth.uid() or app.is_tenant_admin()),
    'created_at', r.created_at,
    'deadline_at', r.deadline_at, 'max_parallel_tasks', r.max_parallel_tasks,
    'error', r.error, 'result', r.final_result,
    'tasks', coalesce((
      select jsonb_agg(jsonb_build_object(
        'key', ct.task_key, 'task_id', t.id, 'agent_id', t.agent_id,
        'title', t.title,
        'status', case when t.status = 'cho_duyet' then 'waiting_approval' else t.execution_state end,
        'progress', t.progress, 'result', t.result, 'error', t.error, 'retry_after', t.retry_after,
        'depends_on', coalesce((
          select jsonb_agg(parent.task_key order by parent.ordinal)
            from public.ai_collaboration_dependencies d
            join public.ai_collaboration_tasks parent
              on parent.tenant_id = d.tenant_id and parent.run_id = d.run_id
             and parent.task_id = d.depends_on_task_id
           where d.tenant_id = ct.tenant_id and d.run_id = ct.run_id and d.task_id = ct.task_id
        ), '[]'::jsonb)
      ) order by ct.ordinal)
        from public.ai_collaboration_tasks ct
        join public.ai_tasks t on t.tenant_id = ct.tenant_id and t.id = ct.task_id
       where ct.tenant_id = r.tenant_id and ct.run_id = r.id
    ), '[]'::jsonb)
  ) into v_result
    from public.ai_collaboration_runs r
   where r.tenant_id = v_tenant and r.id = p_run;
  if v_result is null then
    raise exception 'Không tìm thấy collaboration run trong nhà xe hiện tại' using errcode = 'P0002';
  end if;
  return v_result;
end;
$$;

create function public.ai_task_worker_handoff(p_task uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.ai_require_permission('ai.task.assign');
  v_task public.ai_tasks;
  v_run record;
  v_dependencies jsonb;
begin
  if auth.uid() is null or not app.has_permission('ai.use') then
    raise exception 'Không có quyền sử dụng AI Collaboration' using errcode = '42501';
  end if;
  if p_task is null then
    raise exception 'Thiếu mã nhiệm vụ' using errcode = '22023';
  end if;

  select * into v_task
    from public.ai_tasks t
   where t.tenant_id = v_tenant and t.id = p_task;
  if not found then
    raise exception 'Không tìm thấy nhiệm vụ trong nhà xe hiện tại' using errcode = 'P0002';
  end if;

  select r.id, r.goal, r.status, r.created_by, ct.task_key
    into v_run
    from public.ai_collaboration_tasks ct
    join public.ai_collaboration_runs r
      on r.tenant_id = ct.tenant_id and r.id = ct.run_id
   where ct.tenant_id = v_tenant and ct.task_id = p_task;
  if not found then
    return jsonb_build_object('collaboration', false);
  end if;
  if v_run.created_by is distinct from auth.uid() and not app.is_tenant_admin() then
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
     where d.tenant_id = v_tenant and d.run_id = v_run.id and d.task_id = p_task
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
   where d.tenant_id = v_tenant and d.run_id = v_run.id and d.task_id = p_task;
  if pg_column_size(v_dependencies) > 131072 then
    raise exception 'Tổng kết quả bàn giao vượt giới hạn 128 KB' using errcode = '22023';
  end if;

  insert into public.ai_activity_log (tenant_id, agent_id, task_id, level, message, actor_id)
  values (v_tenant, v_task.agent_id, p_task, 'info',
    format('Đã nhận bàn giao %s kết quả phụ thuộc cho task %s', jsonb_array_length(v_dependencies), v_run.task_key),
    auth.uid());

  return jsonb_build_object(
    'collaboration', true,
    'run_id', v_run.id,
    'goal', v_run.goal,
    'task_key', v_run.task_key,
    'dependencies', v_dependencies
  );
end;
$$;

-- Serialize approval decisions with run cancellation/deadline expiry. The same
-- advisory lock is acquired before either path locks task/approval rows.
create or replace function public.ai_approval_decide(p_id uuid, p_approve boolean, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := app.ai_require_permission('ai.task.approve');
  v_agent uuid;
  v_task uuid;
  v_requester uuid;
  v_action text;
  v_status text;
  v_run uuid;
  v_old text;
  v_decided_by uuid;
  v_expires timestamptz;
  v_kind text;
begin
  if p_id is null or p_approve is null then
    raise exception 'Quyết định phê duyệt không hợp lệ' using errcode = '22023';
  end if;

  select ct.run_id into v_run
    from public.ai_approvals ap
    join public.ai_collaboration_tasks ct
      on ct.tenant_id = ap.tenant_id and ct.task_id = ap.task_id
   where ap.tenant_id = v_tenant and ap.id = p_id;
  if v_run is not null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_run::text, 0));
  end if;

  select agent_id, task_id, requested_by, action, status, decided_by, expires_at, kind
    into v_agent, v_task, v_requester, v_action, v_old, v_decided_by, v_expires, v_kind
    from public.ai_approvals
   where tenant_id = v_tenant and id = p_id
   for update;
  if not found or v_old='het_han' then
    raise exception 'Yêu cầu không tồn tại hoặc đã được xử lý' using errcode = 'P0002';
  end if;
  v_status := case when p_approve then 'da_duyet' else 'tu_choi' end;
  if v_old <> 'cho_duyet' then
    if v_old = v_status and v_decided_by=auth.uid() then return; end if;
    raise exception 'Yêu cầu đã có quyết định khác' using errcode='22023';
  end if;
  if v_expires is not null and v_expires <= now() then
    -- Do not raise after writes: PostgreSQL rolls back the whole RPC, including expiry.
    -- Return normally and let the client read the durable 'het_han' status.
    update public.ai_approvals set status='het_han', decided_at=now(), decided_by=null, decision_note='Yêu cầu đã hết hạn' where tenant_id=v_tenant and id=p_id;
    update public.ai_tasks set status='huy', finished_at=now(), error='Yêu cầu phê duyệt đã hết hạn' where tenant_id=v_tenant and id=v_task and status='cho_duyet';
    if v_run is not null then perform app.ai_collaboration_refresh_run(v_run); end if;
    return;
  end if;
  if v_requester is not null and v_requester = auth.uid() then
    raise exception 'Người gửi yêu cầu không được tự phê duyệt' using errcode = '42501';
  end if;

  update public.ai_approvals
     set status = v_status,
         decided_at = now(),
         decided_by = auth.uid(),
         decision_note = nullif(left(trim(coalesce(p_note, '')), 1000), '')
   where tenant_id = v_tenant and id = p_id;

  insert into public.ai_activity_log (tenant_id, agent_id, task_id, level, message, actor_id)
  values (v_tenant, v_agent, v_task, 'info',
          case when p_approve then 'Đã phê duyệt: ' else 'Đã từ chối: ' end || v_action,
          auth.uid());
  update public.ai_tasks
    set status=case when not p_approve then 'huy' when v_kind='action' then 'cho_giao' else 'xong' end,
        execution_state=case when not p_approve then 'cancelled' when v_kind='action' then 'queued' else 'succeeded' end,
        progress=case when not p_approve then progress when v_kind='action' then 0 else 100 end,
        finished_at=case when not p_approve or v_kind='proposal' then now() else null end,
        error=case when p_approve then null else left(coalesce(nullif(trim(p_note),''),'Đề xuất bị từ chối.'),1000) end
   where tenant_id=v_tenant and id=v_task and status='cho_duyet';
  if v_run is not null then
    perform app.ai_collaboration_refresh_run(v_run);
  end if;
end;
$$;

revoke execute on function public.ai_approval_decide(uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.ai_approval_decide(uuid, boolean, text) to authenticated;

-- Extend the existing 02.6 claim boundary: serialize claims per run, enforce
-- max_parallel_tasks, reject blocked dependencies, and keep all execution on 02.6.
create or replace function public.ai_task_worker_claim(
  p_tenant uuid, p_task uuid, p_worker_id text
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
  v_run public.ai_collaboration_runs;
  v_run_id uuid;
  v_active integer;
begin
  if p_tenant is null or p_task is null or p_worker_id is null
     or length(trim(p_worker_id)) not between 1 and 80 then
    raise exception 'Worker claim payload không hợp lệ' using errcode = '22023';
  end if;

  select run_id into v_run_id
    from public.ai_collaboration_tasks
   where tenant_id = p_tenant and task_id = p_task;
  if v_run_id is not null then
    -- Advisory lock serializes all claims for this run without locking the run row.
    -- Worker completion locks its task before refreshing the run, so a row lock here
    -- would introduce a run↔task deadlock under concurrent claim/complete.
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_run_id::text, 0));
    select * into v_run
      from public.ai_collaboration_runs
     where tenant_id = p_tenant and id = v_run_id;
    if not found then
      return jsonb_build_object('claimed', false, 'reason', 'run_not_found');
    end if;
    if v_run.status in ('succeeded','partial','failed','cancelled') then
      return jsonb_build_object('claimed', false, 'reason', 'run_terminal');
    end if;
    if v_run.deadline_at is not null and v_run.deadline_at <= now() then
      insert into app.ai_collaboration_internal_flags (backend_pid, transaction_id, run_id, operation)
      values (pg_catalog.pg_backend_pid(), pg_catalog.pg_current_xact_id()::text::bigint, v_run_id, 'deadline');
      update public.ai_tasks t
         set status = 'huy', error = 'Collaboration run đã hết thời hạn.', finished_at = now()
       where t.tenant_id = p_tenant
         and t.id in (select task_id from public.ai_collaboration_tasks
                       where tenant_id = p_tenant and run_id = v_run_id)
         and t.execution_state not in ('succeeded','failed','cancelled');
      update public.ai_approvals ap set status='het_han', decided_at=now(), decision_note='Collaboration run đã hết thời hạn'
       where ap.tenant_id=p_tenant and ap.status='cho_duyet' and ap.task_id in (select task_id from public.ai_collaboration_tasks where tenant_id=p_tenant and run_id=v_run_id);
      update public.ai_collaboration_runs r
         set status = 'cancelled', error = 'Collaboration run đã hết thời hạn.',
             final_result = coalesce((
               select jsonb_agg(jsonb_build_object(
                 'key', ct.task_key, 'task_id', t.id, 'agent_id', t.agent_id,
                 'status', t.execution_state, 'result', t.result, 'error', t.error,
                 'finished_at', t.finished_at
               ) order by ct.ordinal)
                 from public.ai_collaboration_tasks ct
                 join public.ai_tasks t on t.tenant_id = ct.tenant_id and t.id = ct.task_id
                where ct.tenant_id = p_tenant and ct.run_id = v_run_id
             ), '[]'::jsonb),
             finished_at = now(), updated_at = now()
       where r.tenant_id = p_tenant and r.id = v_run_id;
      delete from app.ai_collaboration_internal_flags
       where backend_pid = pg_catalog.pg_backend_pid()
         and transaction_id = pg_catalog.pg_current_xact_id()::text::bigint
         and run_id = v_run_id and operation = 'deadline';
      insert into public.ai_activity_log (tenant_id, level, message)
      values (p_tenant, 'canh_bao', format('Collaboration run %s đã hết thời hạn', v_run_id));
      return jsonb_build_object('claimed', false, 'reason', 'deadline_exceeded');
    end if;

    if exists (
      select 1
        from public.ai_collaboration_dependencies d
        join public.ai_tasks dep
          on dep.tenant_id = d.tenant_id and dep.id = d.depends_on_task_id
       where d.tenant_id = p_tenant and d.run_id = v_run_id and d.task_id = p_task
         and dep.execution_state in ('failed','cancelled')
    ) then
      update public.ai_tasks set status = 'huy',
        error = 'Nhiệm vụ phụ thuộc đã thất bại hoặc bị hủy.', finished_at = now()
       where tenant_id = p_tenant and id = p_task
         and execution_state not in ('succeeded','failed','cancelled');
      return jsonb_build_object('claimed', false, 'reason', 'dependency_failed');
    end if;

    if exists (
      select 1
        from public.ai_collaboration_dependencies d
        join public.ai_tasks dep
          on dep.tenant_id = d.tenant_id and dep.id = d.depends_on_task_id
       where d.tenant_id = p_tenant and d.run_id = v_run_id and d.task_id = p_task
         and (
           dep.execution_state <> 'succeeded'
           or dep.status <> 'xong'
           or exists (
             select 1 from public.ai_approvals ap
              where ap.tenant_id = d.tenant_id
                and ap.task_id = dep.id
                and ap.status = 'cho_duyet'
           )
         )
    ) then
      return jsonb_build_object('claimed', false, 'reason', 'dependency_pending');
    end if;

    select count(*)::integer into v_active
      from public.ai_collaboration_tasks ct
      join public.ai_tasks t on t.tenant_id = ct.tenant_id and t.id = ct.task_id
     where ct.tenant_id = p_tenant and ct.run_id = v_run_id
       and ct.task_id <> p_task
       and t.execution_state in ('claimed','running')
       and t.lease_expires_at > now();
    if v_active >= v_run.max_parallel_tasks then
      return jsonb_build_object('claimed', false, 'reason', 'parallel_limit');
    end if;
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
    return jsonb_build_object('claimed', false, 'reason', 'retry_later', 'retry_after', v_task.retry_after);
  end if;
  if v_task.attempt_count >= v_task.max_attempts then
    update public.ai_tasks
       set status = 'loi', execution_state = 'failed',
           error = 'Đã vượt quá số lần thử thực thi cho phép',
           finished_at = now(), claim_token = null, lease_expires_at = null, worker_id = null
     where tenant_id = p_tenant and id = p_task;
    insert into public.ai_activity_log (tenant_id, agent_id, task_id, level, message)
    values (p_tenant, v_task.agent_id, p_task, 'loi', 'Nhiệm vụ kết thúc do đã vượt quá số lần thử thực thi');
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
     set execution_state = 'claimed', attempt_count = attempt_count + 1,
         worker_id = trim(p_worker_id), claim_token = v_token,
         claimed_at = now(), last_heartbeat_at = now(),
         lease_expires_at = now() + interval '90 seconds',
         retry_after = null, error = null
   where tenant_id = p_tenant and id = p_task;

  insert into public.ai_activity_log (tenant_id, agent_id, task_id, level, message)
  values (p_tenant, v_task.agent_id, p_task, 'info',
    format('Worker đã nhận nhiệm vụ (lần thử %s/%s)', v_task.attempt_count + 1, v_task.max_attempts));

  return jsonb_build_object('claimed', true, 'task_id', p_task, 'tenant_id', p_tenant,
    'agent_id', v_task.agent_id, 'claim_token', v_token,
    'attempt_count', v_task.attempt_count + 1, 'max_attempts', v_task.max_attempts);
end;
$$;

-- A task may not start if its run was cancelled/expired or a dependency stopped succeeding.
create or replace function public.ai_task_worker_start(p_tenant uuid, p_task uuid, p_token uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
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
     )
     and not exists (
       select 1 from public.ai_collaboration_tasks ct
       join public.ai_collaboration_runs r
         on r.tenant_id = ct.tenant_id and r.id = ct.run_id
       where ct.tenant_id = p_tenant and ct.task_id = p_task
         and (r.status = 'cancelled' or (r.deadline_at is not null and r.deadline_at <= now()))
     )
     and not exists (
       select 1 from public.ai_collaboration_dependencies d
       join public.ai_tasks dep
         on dep.tenant_id = d.tenant_id and dep.id = d.depends_on_task_id
       where d.tenant_id = p_tenant and d.task_id = p_task
         and (dep.execution_state <> 'succeeded' or dep.status <> 'xong')
     );
  get diagnostics v_count = row_count;
  if v_count <> 1 then return false; end if;
  insert into public.ai_activity_log (tenant_id, task_id, level, message)
  values (p_tenant, p_task, 'info', 'Worker bắt đầu thực thi nhiệm vụ');
  return true;
end;
$$;

revoke all on function public.ai_task_worker_claim(uuid, uuid, text),
  public.ai_task_worker_start(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.ai_task_worker_claim(uuid, uuid, text),
  public.ai_task_worker_start(uuid, uuid, uuid) to service_role;

revoke all on function public.ai_collaboration_create(text, jsonb, text, integer, timestamptz),
  public.ai_collaboration_cancel(uuid, text),
  public.ai_collaboration_get(uuid),
  public.ai_task_worker_handoff(uuid)
  from public, anon, authenticated;
grant execute on function public.ai_collaboration_create(text, jsonb, text, integer, timestamptz),
  public.ai_collaboration_cancel(uuid, text),
  public.ai_collaboration_get(uuid),
  public.ai_task_worker_handoff(uuid)
  to authenticated;

comment on table public.ai_collaboration_runs is
  'Tenant-scoped multi-agent DAG run. Child work executes only through the existing Phase 02.6 Worker.';
comment on table public.ai_collaboration_dependencies is
  'Directed dependency edges between child ai_tasks in the same tenant and collaboration run.';
comment on function public.ai_collaboration_create(text, jsonb, text, integer, timestamptz) is
  'Creates an idempotent, bounded DAG of existing ai_tasks after validating tenant, agent and capability permissions.';
comment on function public.ai_task_worker_handoff(uuid) is
  'Returns only direct dependency results for one authorized child task; capped at 128 KB and tenant-scoped.';
