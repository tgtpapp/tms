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
  status text not null default 'queued' check (status in ('queued','running','success','failure','cancelled')),
  mode text not null check (mode in ('scheduled','manual')),
  details jsonb not null default '{}'::jsonb
);
alter table public.platform_self_heal_runs enable row level security;
revoke all on public.platform_self_heal_runs from public, anon, authenticated;

create or replace function public.platform_self_heal_settings_get()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v jsonb;
begin
 if not app.is_platform_admin() then raise exception 'Chỉ Super Admin' using errcode='42501'; end if;
 select to_jsonb(s) into v from public.platform_self_heal_settings s where id=true;
 return coalesce(v, jsonb_build_object('enabled',false,'schedule_mode','manual','start_time','00:00','end_time','05:00','weekdays',array[0,1,2,3,4,5,6],'selected_dates',array[]::text[],'timezone','Asia/Ho_Chi_Minh','stop_requested',false));
end; $$;
revoke execute on function public.platform_self_heal_settings_get() from public, anon;
grant execute on function public.platform_self_heal_settings_get() to authenticated;

create or replace function public.platform_self_heal_settings_save(
 p_enabled boolean, p_schedule_mode text, p_start_time time, p_end_time time,
 p_weekdays smallint[], p_date_from date, p_date_to date, p_selected_dates date[]
) returns void language plpgsql security definer set search_path = '' as $$
begin
 if not app.is_platform_admin() then raise exception 'Chỉ Super Admin' using errcode='42501'; end if;
 if p_schedule_mode not in ('manual','recurring','date_range') then raise exception 'Chế độ lịch không hợp lệ' using errcode='22023'; end if;
 if p_schedule_mode='date_range' and (p_date_from is null or p_date_to is null or p_date_to < p_date_from) then raise exception 'Khoảng ngày không hợp lệ' using errcode='22023'; end if;
 if p_schedule_mode='recurring' and (coalesce(array_length(p_weekdays,1),0)=0 or exists(select 1 from unnest(p_weekdays) d where d<0 or d>6)) then raise exception 'Ngày lặp không hợp lệ' using errcode='22023'; end if;
 insert into public.platform_self_heal_settings(id,enabled,schedule_mode,start_time,end_time,weekdays,date_from,date_to,selected_dates,stop_requested,updated_at,updated_by)
 values(true,coalesce(p_enabled,false),p_schedule_mode,p_start_time,p_end_time,coalesce(p_weekdays,'{}'),p_date_from,p_date_to,coalesce(p_selected_dates,'{}'),false,now(),auth.uid())
 on conflict(id) do update set enabled=excluded.enabled,schedule_mode=excluded.schedule_mode,start_time=excluded.start_time,end_time=excluded.end_time,weekdays=excluded.weekdays,date_from=excluded.date_from,date_to=excluded.date_to,selected_dates=excluded.selected_dates,
   stop_requested=case when excluded.enabled then false else public.platform_self_heal_settings.stop_requested end,
   updated_at=now(),updated_by=auth.uid();
 insert into public.audit_logs(tenant_id,actor_id,action,entity,detail)
 values(null,auth.uid(),'update','platform_self_heal_settings',jsonb_build_object('enabled',p_enabled,'schedule_mode',p_schedule_mode,'timezone','Asia/Ho_Chi_Minh'));
end; $$;
revoke execute on function public.platform_self_heal_settings_save(boolean,text,time,time,smallint[],date,date,date[]) from public, anon;
grant execute on function public.platform_self_heal_settings_save(boolean,text,time,time,smallint[],date,date,date[]) to authenticated;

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

create or replace function public.platform_self_heal_stop()
returns void language plpgsql security definer set search_path = '' as $$
begin
 if not app.is_platform_admin() then raise exception 'Chỉ Super Admin' using errcode='42501'; end if;
 insert into public.platform_self_heal_settings(id,enabled,stop_requested,updated_at,updated_by)
 values(true,false,true,now(),auth.uid())
 on conflict(id) do update set enabled=false,stop_requested=true,updated_at=now(),updated_by=auth.uid();
 update public.platform_self_heal_runs set status='cancelled',details=details||jsonb_build_object('cancel_reason','emergency_stop')
 where status='queued';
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
