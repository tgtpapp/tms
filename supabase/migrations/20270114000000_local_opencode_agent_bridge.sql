-- Isolated, platform-scoped queue for a Windows OpenCode agent.
-- No tenant business data is stored here. The agent receives only approved code tasks.
create schema if not exists platform_agent;
revoke all on schema platform_agent from public, anon, authenticated;
grant usage on schema platform_agent to service_role;

create table if not exists platform_agent.settings (
  id boolean primary key default true check (id),
  enabled boolean not null default false,
  stop_requested boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);
insert into platform_agent.settings(id) values (true) on conflict (id) do nothing;

create table if not exists platform_agent.devices (
  id uuid primary key default gen_random_uuid(),
  label text not null check (char_length(label) between 1 and 80),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  token_prefix text not null check (char_length(token_prefix) between 8 and 16),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz,
  revoked_at timestamptz
);

create table if not exists platform_agent.jobs (
  id uuid primary key default gen_random_uuid(),
  prompt text not null check (char_length(prompt) between 1 and 12000),
  status text not null default 'queued'
    check (status in ('queued','claimed','running','success','failure','cancelled')),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  claimed_by uuid references platform_agent.devices(id),
  claimed_at timestamptz,
  finished_at timestamptz,
  result_summary text check (result_summary is null or char_length(result_summary) <= 8000),
  error_code text check (error_code is null or char_length(error_code) <= 80)
);

alter table platform_agent.settings enable row level security;
alter table platform_agent.devices enable row level security;
alter table platform_agent.jobs enable row level security;
revoke all on all tables in schema platform_agent from public, anon, authenticated;
grant select, insert, update, delete on all tables in schema platform_agent to service_role;
alter default privileges in schema platform_agent revoke all on tables from public, anon, authenticated;

create index if not exists platform_agent_jobs_queue_idx
  on platform_agent.jobs(created_at) where status = 'queued';
create index if not exists platform_agent_jobs_device_idx
  on platform_agent.jobs(claimed_by, status, created_at);

create or replace function platform_agent.claim_next_job(p_device_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_enabled boolean; v_stop boolean; v_device platform_agent.devices%rowtype; v_job platform_agent.jobs%rowtype;
begin
  select enabled, stop_requested into v_enabled, v_stop
    from platform_agent.settings where id = true for update;
  if not found or not v_enabled or v_stop then return null; end if;
  select * into v_device from platform_agent.devices
    where id = p_device_id and revoked_at is null for update;
  if not found then return null; end if;
  select * into v_job from platform_agent.jobs
    where status = 'queued' order by created_at
    for update skip locked limit 1;
  if not found then
    update platform_agent.devices set last_seen_at = now() where id = p_device_id;
    return null;
  end if;
  update platform_agent.jobs set status='claimed', claimed_by=p_device_id, claimed_at=now()
    where id=v_job.id;
  update platform_agent.devices set last_seen_at=now() where id=p_device_id;
  return jsonb_build_object('id',v_job.id,'prompt',v_job.prompt,'created_at',v_job.created_at);
end;
$$;
revoke all on function platform_agent.claim_next_job(uuid) from public, anon, authenticated;
grant execute on function platform_agent.claim_next_job(uuid) to service_role;

create or replace function platform_agent.finish_job(
  p_device_id uuid, p_job_id uuid, p_status text, p_summary text, p_error_code text
) returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  if p_status not in ('success','failure') then return false; end if;
  update platform_agent.jobs set status=p_status, finished_at=now(),
    result_summary=left(coalesce(p_summary,''),8000), error_code=left(coalesce(p_error_code,''),80)
    where id=p_job_id and claimed_by=p_device_id and status in ('claimed','running');
  update platform_agent.devices set last_seen_at=now()
    where id=p_device_id and revoked_at is null;
  return found;
end;
$$;
revoke all on function platform_agent.finish_job(uuid,uuid,text,text,text) from public, anon, authenticated;
grant execute on function platform_agent.finish_job(uuid,uuid,text,text,text) to service_role;

create or replace function platform_agent.mark_running(p_device_id uuid, p_job_id uuid)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare v_enabled boolean; v_stop boolean;
begin
  select enabled, stop_requested into v_enabled, v_stop from platform_agent.settings where id=true;
  if not found or not v_enabled or v_stop then return false; end if;
  update platform_agent.jobs set status='running'
    where id=p_job_id and claimed_by=p_device_id and status='claimed';
  update platform_agent.devices set last_seen_at=now()
    where id=p_device_id and revoked_at is null;
  return found;
end;
$$;
revoke all on function platform_agent.mark_running(uuid,uuid) from public, anon, authenticated;
grant execute on function platform_agent.mark_running(uuid,uuid) to service_role;

create or replace function platform_agent.agent_may_continue(p_device_id uuid, p_job_id uuid)
returns boolean language sql security definer stable set search_path = ''
as $$
  select coalesce((
    select s.enabled and not s.stop_requested
      and d.revoked_at is null
      and j.status = 'running' and j.claimed_by = d.id
    from platform_agent.settings s
    join platform_agent.devices d on d.id=p_device_id
    join platform_agent.jobs j on j.id=p_job_id
    where s.id=true
  ), false);
$$;
revoke all on function platform_agent.agent_may_continue(uuid,uuid) from public, anon, authenticated;
grant execute on function platform_agent.agent_may_continue(uuid,uuid) to service_role;
