-- Super Admin-only configuration for isolated branch maintenance.
create table if not exists public.platform_self_heal_settings (
  id boolean primary key default true check (id),
  enabled boolean not null default false,
  schedule_mode text not null default 'manual' check (schedule_mode in ('manual','recurring','date_range')),
  start_time time not null default '00:00',
  end_time time not null default '05:00',
  weekdays smallint[] not null default array[0,1,2,3,4,5,6]::smallint[],
  date_from date,
  date_to date,
  selected_dates date[] not null default '{}',
  timezone text not null default 'Asia/Ho_Chi_Minh' check (timezone = 'Asia/Ho_Chi_Minh'),
  -- Giới hạn an toàn cấu hình được (CLAUDE.md §20.5): vòng sửa, thời gian, đồng thời, phạm vi.
  max_repair_rounds smallint not null default 3 check (max_repair_rounds between 1 and 5),
  max_run_minutes smallint not null default 30 check (max_run_minutes between 5 and 35),
  max_concurrent_branches smallint not null default 3 check (max_concurrent_branches between 1 and 5),
  max_concurrent_opencode_runs smallint not null default 1 check (max_concurrent_opencode_runs between 1 and 3),
  repair_scope text not null default 'source_ci' check (repair_scope in ('source_ci', 'source_only', 'ci_only')),
  stop_requested boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);
alter table public.platform_self_heal_settings enable row level security;
revoke all on public.platform_self_heal_settings from public, anon, authenticated;

create table if not exists public.platform_self_heal_runs (
  id uuid primary key default gen_random_uuid(),
  requested_by uuid references auth.users(id),
  requested_at timestamptz not null default now(),
  status text not null default 'queued' check (status in ('queued','dispatching','running','success','failure','cancelled')),
  mode text not null check (mode in ('scheduled','manual')),
  details jsonb not null default '{}'::jsonb
);
alter table public.platform_self_heal_runs enable row level security;
revoke all on public.platform_self_heal_runs from public, anon, authenticated;

-- A scheduled slot is globally unique: concurrent cron invocations cannot enqueue duplicate scans.
create unique index if not exists platform_self_heal_runs_scheduled_slot_uidx
  on public.platform_self_heal_runs ((details ->> 'scheduled_slot'))
  where mode = 'scheduled' and details ? 'scheduled_slot';

create or replace function public.platform_self_heal_settings_get()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v jsonb;
begin
 if not app.is_platform_admin() then raise exception 'Chỉ Super Admin' using errcode='42501'; end if;
 select to_jsonb(s) into v from public.platform_self_heal_settings s where id=true;
 return coalesce(v, jsonb_build_object('enabled',false,'schedule_mode','manual','start_time','00:00','end_time','05:00','weekdays',array[0,1,2,3,4,5,6],'selected_dates',array[]::text[],'timezone','Asia/Ho_Chi_Minh','max_repair_rounds',3,'max_run_minutes',30,'max_concurrent_branches',3,'max_concurrent_opencode_runs',1,'repair_scope','source_ci','stop_requested',false));
end; $$;
revoke execute on function public.platform_self_heal_settings_get() from public, anon;
grant execute on function public.platform_self_heal_settings_get() to authenticated;

create or replace function public.platform_self_heal_settings_save(
 p_enabled boolean, p_schedule_mode text, p_start_time time, p_end_time time,
 p_weekdays smallint[], p_date_from date, p_date_to date, p_selected_dates date[],
 p_max_repair_rounds smallint, p_max_run_minutes smallint,
 p_max_concurrent_branches smallint, p_max_concurrent_opencode_runs smallint,
 p_repair_scope text
) returns void language plpgsql security definer set search_path = '' as $$
begin
 if not app.is_platform_admin() then raise exception 'Chỉ Super Admin' using errcode='42501'; end if;
 if p_schedule_mode not in ('manual','recurring','date_range') then raise exception 'Chế độ lịch không hợp lệ' using errcode='22023'; end if;
 if p_schedule_mode='date_range' and (p_date_from is null or p_date_to is null or p_date_to < p_date_from) then raise exception 'Khoảng ngày không hợp lệ' using errcode='22023'; end if;
 if p_schedule_mode='recurring' and (coalesce(array_length(p_weekdays,1),0)=0 or exists(select 1 from unnest(p_weekdays) d where d<0 or d>6)) then raise exception 'Ngày lặp không hợp lệ' using errcode='22023'; end if;
 if p_max_repair_rounds is null or p_max_repair_rounds < 1 or p_max_repair_rounds > 5 then raise exception 'Số vòng sửa không hợp lệ (1-5)' using errcode='22023'; end if;
 if p_max_run_minutes is null or p_max_run_minutes < 5 or p_max_run_minutes > 35 then raise exception 'Thời gian sửa không hợp lệ (5-35 phút)' using errcode='22023'; end if;
 if p_max_concurrent_branches is null or p_max_concurrent_branches < 1 or p_max_concurrent_branches > 5 then raise exception 'Số nhánh đồng thời không hợp lệ (1-5)' using errcode='22023'; end if;
 if p_max_concurrent_opencode_runs is null or p_max_concurrent_opencode_runs < 1 or p_max_concurrent_opencode_runs > 3 then raise exception 'Số lần chạy OpenCode đồng thời không hợp lệ (1-3)' using errcode='22023'; end if;
 if p_repair_scope is null or p_repair_scope not in ('source_ci','source_only','ci_only') then raise exception 'Phạm vi sửa không hợp lệ' using errcode='22023'; end if;
 insert into public.platform_self_heal_settings(id,enabled,schedule_mode,start_time,end_time,weekdays,date_from,date_to,selected_dates,
   max_repair_rounds,max_run_minutes,max_concurrent_branches,max_concurrent_opencode_runs,repair_scope,
   stop_requested,updated_at,updated_by)
 values(true,coalesce(p_enabled,false),p_schedule_mode,p_start_time,p_end_time,coalesce(p_weekdays,'{}'),p_date_from,p_date_to,coalesce(p_selected_dates,'{}'),
   p_max_repair_rounds,p_max_run_minutes,p_max_concurrent_branches,p_max_concurrent_opencode_runs,p_repair_scope,
   false,now(),auth.uid())
 on conflict(id) do update set enabled=excluded.enabled,schedule_mode=excluded.schedule_mode,start_time=excluded.start_time,end_time=excluded.end_time,weekdays=excluded.weekdays,date_from=excluded.date_from,date_to=excluded.date_to,selected_dates=excluded.selected_dates,
   max_repair_rounds=excluded.max_repair_rounds,max_run_minutes=excluded.max_run_minutes,max_concurrent_branches=excluded.max_concurrent_branches,max_concurrent_opencode_runs=excluded.max_concurrent_opencode_runs,repair_scope=excluded.repair_scope,
   stop_requested=case when excluded.enabled then false else public.platform_self_heal_settings.stop_requested end,
   updated_at=now(),updated_by=auth.uid();
 insert into public.audit_logs(tenant_id,actor_id,action,entity,detail)
 values(null,auth.uid(),'update','platform_self_heal_settings',jsonb_build_object('enabled',p_enabled,'schedule_mode',p_schedule_mode,'timezone','Asia/Ho_Chi_Minh','max_repair_rounds',p_max_repair_rounds,'max_run_minutes',p_max_run_minutes,'max_concurrent_branches',p_max_concurrent_branches,'max_concurrent_opencode_runs',p_max_concurrent_opencode_runs,'repair_scope',p_repair_scope));
end; $$;
revoke execute on function public.platform_self_heal_settings_save(boolean,text,time,time,smallint[],date,date,date[],smallint,smallint,smallint,smallint,text) from public, anon;
grant execute on function public.platform_self_heal_settings_save(boolean,text,time,time,smallint[],date,date,date[],smallint,smallint,smallint,smallint,text) to authenticated;

create or replace function public.platform_self_heal_run_now()
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
 if not app.is_platform_admin() then raise exception 'Chỉ Super Admin' using errcode='42501'; end if;
 if exists(select 1 from public.platform_self_heal_settings where id=true and stop_requested=true) then
   raise exception 'Đang bật dừng khẩn cấp. Hãy lưu lại cấu hình và bật lại trước khi chạy.' using errcode='55000';
 end if;
 insert into public.platform_self_heal_runs(requested_by,mode,status)
 values(auth.uid(),'manual','queued') returning id into v_id;
 insert into public.audit_logs(tenant_id,actor_id,action,entity,entity_id,detail)
 values(null,auth.uid(),'request','platform_self_heal_run',v_id::text,jsonb_build_object('mode','manual'));
 return v_id;
end; $$;
revoke execute on function public.platform_self_heal_run_now() from public, anon;
grant execute on function public.platform_self_heal_run_now() to authenticated;

-- Atomic dispatch/worker claims serialize with emergency stop on the settings row.
create or replace function public.platform_self_heal_dispatch_claim(p_run_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_stop boolean; v_status text;
begin
  select stop_requested into v_stop
  from public.platform_self_heal_settings where id=true for update;
  if not found or coalesce(v_stop,true) then return false; end if;
  select status into v_status from public.platform_self_heal_runs where id=p_run_id for update;
  if not found or v_status <> 'queued' then return false; end if;
  update public.platform_self_heal_runs
    set status='dispatching', details=details || jsonb_build_object('dispatch_claimed_at',now())
    where id=p_run_id and status='queued';
  return found;
end; $$;
revoke all on function public.platform_self_heal_dispatch_claim(uuid) from public, anon, authenticated;
grant execute on function public.platform_self_heal_dispatch_claim(uuid) to service_role;

-- Called by the GitHub worker before checkout or any repair action.
-- Repeated checks are idempotent while the request remains active.
create or replace function public.platform_self_heal_worker_claim(p_run_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_stop boolean; v_status text;
begin
  select stop_requested into v_stop
  from public.platform_self_heal_settings where id=true for update;
  if not found or coalesce(v_stop,true) then return false; end if;
  select status into v_status from public.platform_self_heal_runs where id=p_run_id for update;
  if not found or v_status not in ('dispatching','running') then return false; end if;
  update public.platform_self_heal_runs
    set status='running', details=details || jsonb_build_object('worker_last_checked_at',now())
    where id=p_run_id and status in ('dispatching','running');
  return found;
end; $$;
revoke all on function public.platform_self_heal_worker_claim(uuid) from public, anon, authenticated;
grant execute on function public.platform_self_heal_worker_claim(uuid) to service_role;

create or replace function public.platform_self_heal_stop()
returns void language plpgsql security definer set search_path = '' as $$
begin
 if not app.is_platform_admin() then raise exception 'Chỉ Super Admin' using errcode='42501'; end if;
 -- Same settings-row lock as both claim RPCs: stop wins or the claim wins,
 -- never an uncoordinated read/write race.
 perform 1 from public.platform_self_heal_settings where id=true for update;
 insert into public.platform_self_heal_settings(id,enabled,stop_requested,updated_at,updated_by)
 values(true,false,true,now(),auth.uid())
 on conflict(id) do update set enabled=false,stop_requested=true,updated_at=now(),updated_by=auth.uid();
 update public.platform_self_heal_runs
   set status='cancelled',details=details||jsonb_build_object('cancel_reason','emergency_stop','cancelled_at',now())
   where status in ('queued','dispatching','running');
 insert into public.audit_logs(tenant_id,actor_id,action,entity,detail)
 values(null,auth.uid(),'emergency_stop','platform_self_heal_settings','{"stop_requested":true}'::jsonb);
end; $$;
revoke execute on function public.platform_self_heal_stop() from public, anon;
grant execute on function public.platform_self_heal_stop() to authenticated;

create or replace function public.platform_self_heal_runs_list()
returns table(id uuid,requested_at timestamptz,status text,mode text,details jsonb)
language plpgsql stable security definer set search_path = '' as $$
begin
 if not app.is_platform_admin() then raise exception 'Chỉ Super Admin' using errcode='42501'; end if;
 return query select r.id,r.requested_at,r.status,r.mode,r.details from public.platform_self_heal_runs r order by r.requested_at desc limit 30;
end; $$;
revoke execute on function public.platform_self_heal_runs_list() from public, anon;
grant execute on function public.platform_self_heal_runs_list() to authenticated;


-- Scheduler nền: chỉ đánh thức Edge Function; cấu hình mặc định OFF.
create table if not exists public.platform_self_heal_secret (
  id boolean primary key default true check (id),
  function_url text not null default 'https://vnqkmaauqygnckgtshus.supabase.co/functions/v1/platform-self-heal',
  cron_secret text not null default encode(extensions.gen_random_bytes(32), 'hex'),
  updated_at timestamptz not null default now()
);
insert into public.platform_self_heal_secret(id) values(true) on conflict(id) do nothing;
alter table public.platform_self_heal_secret enable row level security;
revoke all on public.platform_self_heal_secret from public, anon, authenticated, service_role;
grant select on public.platform_self_heal_secret to service_role;

create or replace function app.svc_platform_self_heal_tick()
returns void
language plpgsql security definer set search_path = ''
as $$
declare c record;
begin
  select function_url, cron_secret into c
  from public.platform_self_heal_secret where id = true;
  if c.function_url is null or c.cron_secret is null then return; end if;
  perform net.http_post(
    url := c.function_url,
    body := '{"action":"cron"}'::jsonb,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-self-heal-cron', c.cron_secret
    ),
    timeout_milliseconds := 55000
  );
end;
$$;
revoke all on function app.svc_platform_self_heal_tick() from public, anon, authenticated, service_role;

do $$
declare v_job bigint;
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron')
     and exists (select 1 from pg_extension where extname = 'pg_net')
     and to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is not null then
    select jobid into v_job from cron.job where jobname = 'platform-self-heal-tick' limit 1;
    if v_job is not null then perform cron.unschedule(v_job); end if;
    perform cron.schedule('platform-self-heal-tick', '*/5 * * * *', 'select app.svc_platform_self_heal_tick()');
  else
    raise notice 'AI Self-Healing scheduler chưa được đăng ký: thiếu pg_cron hoặc pg_net.';
  end if;
end;
$$;
