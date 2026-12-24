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
  attempt_count integer not null default 0 check (attempt_count >= 0),
  max_attempts integer not null default 3 check (max_attempts between 1 and 5),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  claimed_by uuid references platform_agent.devices(id),
  claimed_at timestamptz,
  lease_expires_at timestamptz,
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
  -- Recover jobs whose worker disappeared; lease expiry is checked atomically before claim.
  update platform_agent.jobs set
    status=case when attempt_count >= max_attempts then 'failure' else 'queued' end,
    finished_at=case when attempt_count >= max_attempts then now() else null end,
    error_code=case when attempt_count >= max_attempts then 'lease_expired_max_attempts' else error_code end,
    claimed_by=null,claimed_at=null,lease_expires_at=null
    where status in ('claimed','running') and lease_expires_at <= now();
  select * into v_job from platform_agent.jobs
    where status = 'queued' order by created_at
    for update skip locked limit 1;
  if not found then
    update platform_agent.devices set last_seen_at = now() where id = p_device_id;
    return null;
  end if;
  update platform_agent.jobs set status='claimed', claimed_by=p_device_id, claimed_at=now(),
    attempt_count=attempt_count+1, lease_expires_at=now()+interval '120 seconds'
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
    result_summary=left(coalesce(p_summary,''),8000), error_code=left(coalesce(p_error_code,''),80), lease_expires_at=null
    where id=p_job_id and claimed_by=p_device_id and status in ('claimed','running')
      and lease_expires_at > now();
  if not found then return false; end if;
  update platform_agent.devices set last_seen_at=now()
    where id=p_device_id and revoked_at is null;
  return true;
end;
$$;
revoke all on function platform_agent.finish_job(uuid,uuid,text,text,text) from public, anon, authenticated;
grant execute on function platform_agent.finish_job(uuid,uuid,text,text,text) to service_role;

create or replace function platform_agent.mark_running(p_device_id uuid, p_job_id uuid)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare v_enabled boolean; v_stop boolean;
begin
  select enabled, stop_requested into v_enabled, v_stop from platform_agent.settings where id=true for update;
  if not found or not v_enabled or v_stop then return false; end if;
  update platform_agent.jobs set status='running',lease_expires_at=now()+interval '120 seconds'
    where id=p_job_id and claimed_by=p_device_id and status='claimed'
      and lease_expires_at > now()
      and exists(select 1 from platform_agent.devices d where d.id=p_device_id and d.revoked_at is null);
  if not found then return false; end if;
  update platform_agent.devices set last_seen_at=now()
    where id=p_device_id and revoked_at is null;
  return true;
end;
$$;
revoke all on function platform_agent.mark_running(uuid,uuid) from public, anon, authenticated;
grant execute on function platform_agent.mark_running(uuid,uuid) to service_role;

create or replace function platform_agent.agent_may_continue(p_device_id uuid, p_job_id uuid)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
  update platform_agent.jobs j set lease_expires_at=now()+interval '120 seconds'
    where j.id=p_job_id and j.claimed_by=p_device_id and j.status='running'
      and j.lease_expires_at > now()
      and exists (
        select 1 from platform_agent.settings s
        join platform_agent.devices d on d.id=p_device_id
        where s.id=true and s.enabled and not s.stop_requested and d.revoked_at is null
      );
  if not found then return false; end if;
  update platform_agent.devices set last_seen_at=now() where id=p_device_id and revoked_at is null;
  return true;
end;
$$;
revoke all on function platform_agent.agent_may_continue(uuid,uuid) from public, anon, authenticated;
grant execute on function platform_agent.agent_may_continue(uuid,uuid) to service_role;

-- Public-schema RPC wrappers are the only PostgREST entry points. The data tables
-- remain in the unexposed platform_agent schema; every wrapper is service_role-only.
create or replace function public.platform_agent_auth(p_token_hash text)
returns table(id uuid,label text,revoked_at timestamptz)
language sql security definer set search_path = ''
as $$ select d.id,d.label,d.revoked_at from platform_agent.devices d where d.token_hash=p_token_hash limit 1 $$;
revoke all on function public.platform_agent_auth(text) from public, anon, authenticated;
grant execute on function public.platform_agent_auth(text) to service_role;

create or replace function public.platform_agent_create_device(p_label text,p_hash text,p_prefix text,p_created_by uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v platform_agent.devices%rowtype;
begin
 insert into platform_agent.devices(label,token_hash,token_prefix,created_by)
 values(p_label,p_hash,p_prefix,p_created_by) returning * into v;
 insert into public.audit_logs(tenant_id,actor_id,action,entity,entity_id,detail)
 values(null,p_created_by,'create','platform_agent_device',v.id::text,
   jsonb_build_object('label',v.label,'token_prefix',v.token_prefix));
 return jsonb_build_object('id',v.id,'label',v.label,'token_prefix',v.token_prefix,'created_at',v.created_at);
end $$;
revoke all on function public.platform_agent_create_device(text,text,text,uuid) from public, anon, authenticated;
grant execute on function public.platform_agent_create_device(text,text,text,uuid) to service_role;

create or replace function public.platform_agent_enqueue(p_prompt text,p_created_by uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v platform_agent.jobs%rowtype;
begin
 if char_length(trim(p_prompt)) not between 1 and 12000 then raise exception 'Prompt length invalid'; end if;
 if not exists(select 1 from platform_agent.settings s where s.id=true and s.enabled and not s.stop_requested) then
   raise exception 'Agent disabled or emergency stop active';
 end if;
 insert into platform_agent.jobs(prompt,created_by) values(trim(p_prompt),p_created_by) returning * into v;
 insert into public.audit_logs(tenant_id,actor_id,action,entity,entity_id,detail)
 values(null,p_created_by,'enqueue','platform_agent_job',v.id::text,
   jsonb_build_object('prompt_length',char_length(p_prompt)));
 return jsonb_build_object('id',v.id,'status',v.status,'created_at',v.created_at);
end $$;
revoke all on function public.platform_agent_enqueue(text,uuid) from public, anon, authenticated;
grant execute on function public.platform_agent_enqueue(text,uuid) to service_role;

create or replace function public.platform_agent_settings_update(p_enabled boolean,p_stop boolean,p_user uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_enabled boolean := coalesce(p_enabled,false) and not coalesce(p_stop,true);
  v_stop boolean := coalesce(p_stop,true) or not coalesce(p_enabled,false);
begin
 update platform_agent.settings set enabled=v_enabled,stop_requested=v_stop,updated_at=now(),updated_by=p_user where id=true;
 if v_stop then
   update platform_agent.jobs set status='cancelled',finished_at=now(),lease_expires_at=null
     where status in ('queued','claimed','running');
 end if;
 insert into public.audit_logs(tenant_id,actor_id,action,entity,detail)
 values(null,p_user,case when v_stop then 'emergency_stop' else 'update' end,
   'platform_agent_settings',jsonb_build_object('enabled',v_enabled,'stop_requested',v_stop));
 return jsonb_build_object('enabled',v_enabled,'stop_requested',v_stop);
end $$;
revoke all on function public.platform_agent_settings_update(boolean,boolean,uuid) from public, anon, authenticated;
grant execute on function public.platform_agent_settings_update(boolean,boolean,uuid) to service_role;

create or replace function public.platform_agent_revoke_device(p_device_id uuid,p_actor uuid)
returns boolean language plpgsql security definer set search_path = ''
as $$
begin
 update platform_agent.devices set revoked_at=now() where id=p_device_id and revoked_at is null;
 if not found then return false; end if;
 update platform_agent.jobs set status='cancelled',finished_at=now(),lease_expires_at=null
   where claimed_by=p_device_id and status in ('claimed','running');
 insert into public.audit_logs(tenant_id,actor_id,action,entity,entity_id,detail)
 values(null,p_actor,'revoke','platform_agent_device',p_device_id::text,'{"revoked":true}'::jsonb);
 return true;
end;
$$;
revoke all on function public.platform_agent_revoke_device(uuid,uuid) from public, anon, authenticated;
grant execute on function public.platform_agent_revoke_device(uuid,uuid) to service_role;

create or replace function public.platform_agent_status()
returns jsonb language sql security definer stable set search_path = ''
as $$
 select jsonb_build_object(
  'settings',(select jsonb_build_object('enabled',enabled,'stop_requested',stop_requested,'updated_at',updated_at) from platform_agent.settings where id=true),
  'devices',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'label',label,'token_prefix',token_prefix,'created_at',created_at,'last_seen_at',last_seen_at,'revoked_at',revoked_at) order by created_at desc),'[]'::jsonb) from (select * from platform_agent.devices order by created_at desc limit 20) d),
  'jobs',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'status',status,'created_at',created_at,'claimed_at',claimed_at,'lease_expires_at',lease_expires_at,'attempt_count',attempt_count,'max_attempts',max_attempts,'finished_at',finished_at,'result_summary',result_summary,'error_code',error_code) order by created_at desc),'[]'::jsonb) from (select * from platform_agent.jobs order by created_at desc limit 30) j)
 )
$$;
revoke all on function public.platform_agent_status() from public, anon, authenticated;
grant execute on function public.platform_agent_status() to service_role;

create or replace function public.platform_agent_claim_next_job(p_device_id uuid)
returns jsonb language sql security definer set search_path = ''
as $$ select platform_agent.claim_next_job(p_device_id) $$;
revoke all on function public.platform_agent_claim_next_job(uuid) from public, anon, authenticated;
grant execute on function public.platform_agent_claim_next_job(uuid) to service_role;

create or replace function public.platform_agent_mark_running(p_device_id uuid,p_job_id uuid)
returns boolean language sql security definer set search_path = ''
as $$ select platform_agent.mark_running(p_device_id,p_job_id) $$;
revoke all on function public.platform_agent_mark_running(uuid,uuid) from public, anon, authenticated;
grant execute on function public.platform_agent_mark_running(uuid,uuid) to service_role;

create or replace function public.platform_agent_may_continue(p_device_id uuid,p_job_id uuid)
returns boolean language sql security definer set search_path = ''
as $$ select platform_agent.agent_may_continue(p_device_id,p_job_id) $$;
revoke all on function public.platform_agent_may_continue(uuid,uuid) from public, anon, authenticated;
grant execute on function public.platform_agent_may_continue(uuid,uuid) to service_role;

create or replace function public.platform_agent_finish_job(p_device_id uuid,p_job_id uuid,p_status text,p_summary text,p_error_code text)
returns boolean language sql security definer set search_path = ''
as $$ select platform_agent.finish_job(p_device_id,p_job_id,p_status,p_summary,p_error_code) $$;
revoke all on function public.platform_agent_finish_job(uuid,uuid,text,text,text) from public, anon, authenticated;
grant execute on function public.platform_agent_finish_job(uuid,uuid,text,text,text) to service_role;
