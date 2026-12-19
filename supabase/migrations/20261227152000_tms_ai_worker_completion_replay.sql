-- Forward Phase 02.8: replay is successful only while a proposal is pending or approved.
-- A cancelled task, rejected proposal or expired decision must never look successful.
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
    if coalesce(p_requires_approval,false) and exists(select 1 from public.ai_tasks t where t.tenant_id=p_tenant and t.id=p_task and t.status in ('cho_duyet','xong') and t.result=p_result) then
      select a.id into v_existing from public.ai_approvals a join public.ai_tasks t
        on t.tenant_id=a.tenant_id and t.id=a.task_id
       where a.tenant_id=p_tenant and a.task_id=p_task and a.kind='proposal'
         and ((t.status='cho_duyet' and a.status='cho_duyet' and (a.expires_at is null or a.expires_at>now())) or (t.status='xong' and a.status='da_duyet'))
       order by a.requested_at desc limit 1;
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
