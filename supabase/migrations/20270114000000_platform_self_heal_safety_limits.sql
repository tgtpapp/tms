-- =====================================================================
-- SA05 – Giới hạn an toàn tự sửa cấu hình được (CLAUDE.md §20.5/§20.6).
-- Migration delta tách riêng vì 20270113000000 đã được áp dụng trên
-- Production trước khi thêm tính năng này (migration đã áp là bất biến).
-- Trên DB sạch: chạy sau 20270113000000 khi bảng đã tồn tại.
-- Trên Production: db push áp delta này để bổ sung 5 cột + RPC mới.
-- =====================================================================

alter table public.platform_self_heal_settings
  add column if not exists max_repair_rounds smallint not null default 3 check (max_repair_rounds between 1 and 5),
  add column if not exists max_run_minutes smallint not null default 30 check (max_run_minutes between 5 and 35),
  add column if not exists max_concurrent_branches smallint not null default 3 check (max_concurrent_branches between 1 and 5),
  add column if not exists max_concurrent_opencode_runs smallint not null default 1 check (max_concurrent_opencode_runs between 1 and 3),
  add column if not exists repair_scope text not null default 'source_ci' check (repair_scope in ('source_ci', 'source_only', 'ci_only'));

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
