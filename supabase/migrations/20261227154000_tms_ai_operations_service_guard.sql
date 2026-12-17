-- Forward Phase 03.0: public service entry must verify outer role, and NULL must not mean real execution.
create or replace function public.ai_ops_run(p_tenant uuid default null,p_dry_run boolean default false) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_t uuid; v_source text;
begin
  if p_dry_run is null then
    raise exception 'Thiếu trạng thái chạy thử/thật' using errcode='22023';
  end if;
  -- PostgREST SET LOCAL ROLE is visible here; auth.role() alone is client claim data.
  if coalesce(nullif(nullif(current_setting('role',true),''),'none'),session_user)='service_role' then
    v_t:=p_tenant; v_source:='ai';
  else
    v_t:=app.ai_ops_require('ai.ops.run'); v_source:='nguoi';
    if p_tenant is not null and p_tenant is distinct from v_t then
      raise exception 'Không được chạy giám sát cho nhà xe khác' using errcode='42501';
    end if;
  end if;
  return app.ai_ops_run_internal(v_t,p_dry_run,v_source,case when v_source='nguoi' then auth.uid() else null end);
end $$;
create or replace function app.ai_ops_run_internal(p_tenant uuid, p_dry_run boolean, p_source text, p_requester uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_tenant   uuid;
  v_stop     boolean;
  v_max      int;
  v_rule     record;
  v_row      record;
  v_created  int := 0;
  v_skipped  int := 0;
  v_checked  int := 0;
  v_dedup      text;
  v_task       uuid;
  v_alert      uuid;
  v_capability text;
  v_approval uuid;
  v_approval_requester uuid;
begin
  if p_dry_run is null then raise exception 'Thiếu trạng thái chạy thử/thật' using errcode='22023'; end if;
  v_tenant := p_tenant;
  if p_source is null or p_source not in ('ai','nguoi') then
    raise exception 'Nguồn giám sát không hợp lệ' using errcode='22023';
  end if;
  if v_tenant is null then
    raise exception 'Thiếu nhà xe để chạy giám sát' using errcode = '22023';
  end if;
  if p_source='ai' and not exists(select 1 from public.tenants t where t.id=v_tenant and t.status='active') then
    raise exception 'Nhà xe không hoạt động' using errcode='42501';
  end if;

  select emergency_stop, max_alerts_per_run into v_stop, v_max
    from public.ai_ops_settings where tenant_id = v_tenant;
  v_max := coalesce(v_max, 50);

  -- Không ghi nhật ký khi chỉ chạy thử. Mỗi lượt thật chỉ INSERT một bản ghi
  -- kết quả cuối cùng để giữ ai_ops_runs append-only (không UPDATE/DELETE).
  if not coalesce(p_dry_run, false) then
    perform app.ai_log_direct(v_tenant, 'bat_dau_giam_sat',
      format('Bắt đầu chạy giám sát (%s)', p_source));
  end if;

  if coalesce(v_stop, false) then
    if not coalesce(p_dry_run, false) then
      insert into public.ai_ops_runs
        (tenant_id, source, triggered_by, status, finished_at)
      values (v_tenant, p_source, p_requester, 'dung_khan_cap', clock_timestamp());
    end if;
    return jsonb_build_object('status', 'dung_khan_cap', 'created', 0, 'suppressed', 0,
                              'message', 'Đang dừng khẩn cấp, không quy tắc nào được chạy');
  end if;

  for v_rule in
    select * from public.ai_ops_rules r
     where r.tenant_id = v_tenant and r.enabled
     order by r.severity desc, r.code
  loop
    if exists(select 1 from public.ai_ops_settings s where s.tenant_id=v_tenant and s.emergency_stop) then
      exit;
    end if;
    v_checked := v_checked + 1;

    for v_row in
      select * from app.ai_ops_detect(v_tenant, v_rule.detector, v_rule.threshold)
    loop
      exit when v_created >= v_max;
      if exists(select 1 from public.ai_ops_settings s where s.tenant_id=v_tenant and s.emergency_stop) then exit; end if;

      -- Khoá chống trùng: quy tắc + đối tượng + kỳ (theo cooldown)
      v_dedup := format('%s:%s:%s', v_rule.code, v_row.subject_kind, v_row.subject_id);

      -- Nếu còn cảnh báo cũ chưa xử lý trong thời gian chống lặp ⇒ bỏ qua
      if exists (
        select 1 from public.ai_ops_alerts a
         where a.tenant_id = v_tenant and a.dedup_key = v_dedup
           and a.created_at > now() - make_interval(hours => v_rule.cooldown_hours)
      ) then
        v_skipped := v_skipped + 1;
        continue;
      end if;

      if coalesce(p_dry_run, false) then
        v_created := v_created + 1;
        continue;
      end if;

      -- Không xóa cảnh báo cũ: partial unique index chỉ khóa cảnh báo đang mở,
      -- còn cooldown phía trên vẫn chống lặp cả với cảnh báo đã kết thúc.

      begin
        insert into public.ai_ops_alerts
          (tenant_id, rule_id, subject_kind, subject_id, severity, title, evidence,
           suggestion, dedup_key)
        values
          (v_tenant, v_rule.id, v_row.subject_kind, v_row.subject_id, v_rule.severity,
           v_row.title, v_row.evidence, v_row.suggestion, v_dedup)
        returning id into v_alert;
        v_created := v_created + 1;
      exception when unique_violation then
        -- Đã có cảnh báo cùng khoá (chạy song song) ⇒ bỏ qua, không tạo trùng
        v_skipped := v_skipped + 1;
        continue;
      end;

      -- Hành động tự động DUY NHẤT được phép: tạo nhiệm vụ AI cho con người xử lý.
      -- Không sửa/xoá dữ liệu nghiệp vụ. Chỉ khi quy tắc đã bật auto_action.
      if v_rule.auto_action and not exists(select 1 from public.ai_ops_settings s where s.tenant_id=v_tenant and s.emergency_stop) then
        declare
          v_agent uuid;
        begin
          -- Chọn đúng nghiệp vụ đọc theo loại đối tượng; không giao nhầm mọi việc
          -- cho agent chỉ có trip.read.
          v_agent := null;
          v_capability := case v_row.subject_kind
            when 'vehicle' then 'vehicle.read'
            when 'document' then 'vehicle.read'
            when 'trip' then 'dispatch.read'
            else null
          end;

          if v_capability is not null then
            select a.id into v_agent from public.ai_agents a
             where a.tenant_id = v_tenant and a.status = 'hoat_dong' and a.revoked_at is null
               and v_capability = any(coalesce(a.capabilities, '{}'))
               and exists (select 1 from public.ai_capabilities c
                            where c.code = v_capability and c.chi_doc)
             order by a.created_at limit 1;
          end if;

          if v_agent is not null then
            v_approval_requester := p_requester;
            if p_source='ai' and p_requester is null then
              select s.scheduler_approved_by into v_approval_requester from public.ai_ops_settings s where s.tenant_id=v_tenant;
            end if;
            insert into public.ai_tasks (tenant_id, agent_id, title, scope, status, execution_state, created_by)
            values (v_tenant, v_agent, left(format('[Giám sát] %s', v_row.title), 2000), array[v_capability], 'cho_duyet', 'waiting_approval', v_approval_requester)
            returning id into v_task;
            insert into public.ai_approvals (tenant_id,agent_id,task_id,action,impact,requested_by,expires_at,kind)
            values (v_tenant,v_agent,v_task,left(format('Xem xét hành động giám sát: %s',v_row.title),160),'Chưa thực thi; cần người có thẩm quyền duyệt nhiệm vụ AI này.',v_approval_requester,now()+interval '24 hours','action')
            returning id into v_approval;
            update public.ai_ops_alerts set task_id=v_task, approval_id=v_approval where tenant_id=v_tenant and id=v_alert;
          end if;
        end;
      end if;
    end loop;
  end loop;

  if not coalesce(p_dry_run, false) then
    insert into public.ai_ops_runs
      (tenant_id, source, triggered_by, status, finished_at,
       rules_checked, alerts_created, alerts_suppressed)
    values
      (v_tenant, p_source, p_requester, 'xong', clock_timestamp(),
       v_checked, v_created, v_skipped);

    perform app.ai_log_direct(v_tenant, 'ket_thuc_giam_sat',
      format('Kết thúc giám sát: %s quy tắc, %s cảnh báo mới, %s bỏ qua',
             v_checked, v_created, v_skipped));
  end if;

  return jsonb_build_object('status', 'xong', 'rules_checked', v_checked,
                            'created', v_created, 'suppressed', v_skipped,
                            'dry_run', coalesce(p_dry_run, false));
end;
$$;
revoke all on function app.ai_ops_run_internal(uuid,boolean,text,uuid) from public,anon,authenticated,service_role;
revoke all on function public.ai_ops_run(uuid,boolean) from public,anon;
grant execute on function public.ai_ops_run(uuid,boolean) to authenticated,service_role;
