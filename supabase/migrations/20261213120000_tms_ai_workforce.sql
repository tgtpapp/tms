-- =====================================================================
-- TMS AI – Backend Phase 02.4
-- AI Workforce: agents, tasks, approvals, activity log.
--
-- Safety contract:
-- - Tenant isolation uses composite tenant/id foreign keys + RLS.
-- - Browser roles can SELECT only; all writes go through guarded RPCs.
-- - SECURITY DEFINER functions use an empty search_path and derive identity
--   exclusively from auth.uid() / app.current_tenant_id().
-- - service_role is reserved for trusted server-side workers.
-- - No provider, task runner, autonomous approval, or production deployment.
-- =====================================================================

create table public.ai_agents (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null default app.current_tenant_id() references public.tenants (id),
  code         text not null check (code ~ '^[a-z0-9][a-z0-9_-]{1,59}$'),
  name         text not null check (length(trim(name)) between 1 and 120),
  role         text not null check (length(trim(role)) between 1 and 120),
  expertise    text[] not null default '{}',
  description  text,
  status       text not null default 'nhap' check (status in ('hoat_dong', 'tam_dung', 'nhap')),
  scope        text[] not null default '{}',
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (tenant_id, id),
  unique (tenant_id, code)
);
create index ai_agents_tenant_status_idx on public.ai_agents (tenant_id, status, name);
create trigger ai_agents_touch before update on public.ai_agents
  for each row execute function app.touch_updated_at();

create table public.ai_tasks (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null default app.current_tenant_id() references public.tenants (id),
  agent_id     uuid not null,
  title        text not null check (length(trim(title)) between 1 and 2000),
  status       text not null default 'cho_giao'
               check (status in ('cho_giao', 'dang_chay', 'xong', 'loi', 'huy', 'cho_duyet')),
  progress     int check (progress between 0 and 100),
  scope        text[],
  result       jsonb,
  error        text,
  created_by   uuid references auth.users (id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  finished_at  timestamptz,
  unique (tenant_id, id),
  foreign key (tenant_id, agent_id) references public.ai_agents (tenant_id, id) on delete restrict,
  check ((status in ('xong', 'loi', 'huy')) = (finished_at is not null))
);
create index ai_tasks_tenant_created_idx on public.ai_tasks (tenant_id, created_at desc);
create index ai_tasks_tenant_agent_idx on public.ai_tasks (tenant_id, agent_id, created_at desc);
create index ai_tasks_tenant_status_idx on public.ai_tasks (tenant_id, status, created_at desc);
create trigger ai_tasks_touch before update on public.ai_tasks
  for each row execute function app.touch_updated_at();

create table public.ai_approvals (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null default app.current_tenant_id() references public.tenants (id),
  agent_id       uuid not null,
  task_id        uuid,
  action         text not null check (length(trim(action)) between 1 and 160),
  impact         text,
  status         text not null default 'cho_duyet'
                 check (status in ('cho_duyet', 'da_duyet', 'tu_choi', 'het_han')),
  requested_by   uuid references auth.users (id) on delete set null,
  requested_at   timestamptz not null default now(),
  decided_at     timestamptz,
  decided_by     uuid references auth.users (id) on delete set null,
  decision_note  text,
  foreign key (tenant_id, agent_id) references public.ai_agents (tenant_id, id) on delete restrict,
  foreign key (tenant_id, task_id) references public.ai_tasks (tenant_id, id) on delete restrict,
  check (
    (status = 'cho_duyet' and decided_at is null and decided_by is null)
    or (status <> 'cho_duyet' and decided_at is not null and decided_by is not null)
  )
);
create index ai_approvals_tenant_status_idx on public.ai_approvals (tenant_id, status, requested_at desc);
create index ai_approvals_tenant_task_idx on public.ai_approvals (tenant_id, task_id);

create table public.ai_activity_log (
  id          bigint generated always as identity primary key,
  tenant_id   uuid not null default app.current_tenant_id() references public.tenants (id),
  agent_id    uuid,
  task_id     uuid,
  level       text not null default 'info' check (level in ('info', 'canh_bao', 'loi')),
  message     text not null check (length(trim(message)) between 1 and 4000),
  actor_id    uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  foreign key (tenant_id, agent_id) references public.ai_agents (tenant_id, id) on delete restrict,
  foreign key (tenant_id, task_id) references public.ai_tasks (tenant_id, id) on delete restrict
);
create index ai_activity_log_tenant_created_idx on public.ai_activity_log (tenant_id, created_at desc);
create index ai_activity_log_tenant_agent_idx on public.ai_activity_log (tenant_id, agent_id, created_at desc);

-- Activity history is append-only even for service_role; no UPDATE/DELETE path.
create function app.ai_activity_log_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Nhật ký AI Workforce là bất biến' using errcode = '42501';
end;
$$;
create trigger ai_activity_log_immutable
  before update or delete on public.ai_activity_log
  for each row execute function app.ai_activity_log_immutable();

-- Explicitly closed by default; browser receives read-only access.
alter table public.ai_agents enable row level security;
alter table public.ai_tasks enable row level security;
alter table public.ai_approvals enable row level security;
alter table public.ai_activity_log enable row level security;

revoke all on public.ai_agents, public.ai_tasks, public.ai_approvals, public.ai_activity_log
  from public, anon, authenticated;
grant select on public.ai_agents, public.ai_tasks, public.ai_approvals, public.ai_activity_log
  to authenticated;
grant all on public.ai_agents, public.ai_tasks, public.ai_approvals, public.ai_activity_log
  to service_role;
grant usage, select on sequence public.ai_activity_log_id_seq to service_role;

create policy ai_agents_select on public.ai_agents for select to authenticated
  using (tenant_id = app.current_tenant_id() and app.has_permission('ai.use'));
create policy ai_tasks_select on public.ai_tasks for select to authenticated
  using (tenant_id = app.current_tenant_id() and app.has_permission('ai.use'));
create policy ai_approvals_select on public.ai_approvals for select to authenticated
  using (tenant_id = app.current_tenant_id() and app.has_permission('ai.use'));
create policy ai_activity_log_select on public.ai_activity_log for select to authenticated
  using (tenant_id = app.current_tenant_id() and app.has_permission('ai.use'));

-- Shared server-side authorization guard. No tenant/user identifier is accepted
-- from the caller; it is derived from the verified Supabase session.
create function app.ai_require_permission(p_permission text)
returns uuid
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_tenant uuid := app.current_tenant_id();
begin
  if auth.uid() is null or v_tenant is null then
    raise exception 'Chưa đăng nhập hoặc phiên không thuộc nhà xe đang hoạt động'
      using errcode = '42501';
  end if;
  if p_permission not in ('ai.agent.edit', 'ai.task.assign', 'ai.task.approve')
     or not app.has_permission(p_permission) then
    raise exception 'Không có quyền thực hiện thao tác AI Workforce'
      using errcode = '42501';
  end if;
  return v_tenant;
end;
$$;
revoke all on function app.ai_require_permission(text) from public, anon, authenticated;

-- Change agent status. The target agent is always constrained to caller tenant.
create function public.ai_agent_set_status(p_agent uuid, p_status text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_tenant uuid := app.ai_require_permission('ai.agent.edit');
  v_name text;
begin
  if p_agent is null or p_status is null or p_status not in ('hoat_dong', 'tam_dung') then
    raise exception 'Dữ liệu trạng thái nhân viên AI không hợp lệ' using errcode = '22023';
  end if;

  update public.ai_agents
     set status = p_status
   where tenant_id = v_tenant and id = p_agent
   returning name into v_name;
  if not found then
    raise exception 'Không tìm thấy nhân viên AI trong nhà xe hiện tại' using errcode = 'P0002';
  end if;

  insert into public.ai_activity_log (tenant_id, agent_id, level, message, actor_id)
  values (v_tenant, p_agent, 'info',
          case when p_status = 'hoat_dong' then 'Đã kích hoạt nhân viên AI: ' else 'Đã tạm dừng nhân viên AI: ' end || v_name,
          auth.uid());
end;
$$;

-- Create a task in the queue. It is not executed by this migration.
create function public.ai_task_assign(p_agent uuid, p_title text, p_scope text[] default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_tenant uuid := app.ai_require_permission('ai.task.assign');
  v_task uuid;
  v_name text;
begin
  if p_agent is null or p_title is null or length(trim(p_title)) not between 1 and 2000 then
    raise exception 'Nội dung nhiệm vụ không hợp lệ' using errcode = '22023';
  end if;

  select name into v_name from public.ai_agents
   where tenant_id = v_tenant and id = p_agent and status = 'hoat_dong';
  if not found then
    raise exception 'Nhân viên AI không tồn tại hoặc đang tạm dừng' using errcode = 'P0002';
  end if;

  insert into public.ai_tasks (tenant_id, agent_id, title, scope, status, created_by)
  values (v_tenant, p_agent, trim(p_title), p_scope, 'cho_giao', auth.uid())
  returning id into v_task;

  insert into public.ai_activity_log (tenant_id, agent_id, task_id, level, message, actor_id)
  values (v_tenant, p_agent, v_task, 'info', 'Đã tạo nhiệm vụ chờ điều phối cho ' || v_name, auth.uid());

  return jsonb_build_object('id', v_task);
end;
$$;

-- Cancel only non-terminal tasks in the caller tenant.
create function public.ai_task_cancel(p_task uuid, p_reason text default null)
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

  insert into public.ai_activity_log (tenant_id, agent_id, task_id, level, message, actor_id)
  values (v_tenant, v_agent, p_task, 'canh_bao',
          'Nhiệm vụ đã được người quản lý dừng' ||
          case when nullif(trim(coalesce(p_reason, '')), '') is null then '' else ': ' || left(trim(p_reason), 1000) end,
          auth.uid());
end;
$$;

-- Only a human manager can decide a pending approval. The requester cannot approve
-- their own request; agent records are not authentication identities.
create function public.ai_approval_decide(p_id uuid, p_approve boolean, p_note text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_tenant uuid := app.ai_require_permission('ai.task.approve');
  v_agent uuid;
  v_task uuid;
  v_requester uuid;
  v_action text;
  v_status text;
begin
  if p_id is null or p_approve is null then
    raise exception 'Quyết định phê duyệt không hợp lệ' using errcode = '22023';
  end if;

  select agent_id, task_id, requested_by, action
    into v_agent, v_task, v_requester, v_action
    from public.ai_approvals
   where tenant_id = v_tenant and id = p_id and status = 'cho_duyet'
   for update;
  if not found then
    raise exception 'Yêu cầu không tồn tại hoặc đã được xử lý' using errcode = 'P0002';
  end if;
  if v_requester is not null and v_requester = auth.uid() then
    raise exception 'Người gửi yêu cầu không được tự phê duyệt' using errcode = '42501';
  end if;

  v_status := case when p_approve then 'da_duyet' else 'tu_choi' end;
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
end;
$$;

revoke execute on function public.ai_agent_set_status(uuid, text),
  public.ai_task_assign(uuid, text, text[]),
  public.ai_task_cancel(uuid, text),
  public.ai_approval_decide(uuid, boolean, text)
  from public, anon, authenticated;
grant execute on function public.ai_agent_set_status(uuid, text),
  public.ai_task_assign(uuid, text, text[]),
  public.ai_task_cancel(uuid, text),
  public.ai_approval_decide(uuid, boolean, text)
  to authenticated;

-- Register the least-privilege permissions and grant them only to tenant owners/admins.
insert into public.permissions (code, module, name) values
  ('ai.agent.edit', 'ai', 'AI Workforce: Quản lý nhân viên AI'),
  ('ai.task.assign', 'ai', 'AI Workforce: Giao và hủy nhiệm vụ'),
  ('ai.task.approve', 'ai', 'AI Workforce: Phê duyệt nhiệm vụ')
on conflict (code) do update
  set module = excluded.module, name = excluded.name;

insert into public.role_permissions (tenant_id, role_id, permission_code)
select r.tenant_id, r.id, p.code
from public.roles r
cross join public.permissions p
where r.code in ('owner', 'admin')
  and p.code in ('ai.agent.edit', 'ai.task.assign', 'ai.task.approve')
on conflict do nothing;
