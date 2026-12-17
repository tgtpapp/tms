-- TMS AI – Phase 02.5: mở rộng phép dò chỉ-đọc `ai_workforce_probe`.
-- Giao diện AI Command Center (Phase 02.5) dùng thêm hai RPC quản lý vòng đời nhân viên AI
-- của Phase 02.7 (`ai_agent_revoke`, `ai_agent_restore`). Nếu probe không liệt kê chúng thì
-- màn "Trạng thái máy chủ" sẽ báo sai mức sẵn sàng và nút thao tác không được kiểm chứng.
--
-- An toàn: giữ nguyên nguyên tắc của bản 20261215140000 — chỉ đọc metadata hàm,
-- KHÔNG thực thi bất kỳ RPC nghiệp vụ nào, security invoker, không nhận tham số từ client.
create or replace function public.ai_workforce_probe()
returns table (
  name text,
  is_present boolean,
  can_execute boolean
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if app.current_tenant_id() is null then
    raise exception 'Không xác định được nhà xe hiện tại' using errcode = '42501';
  end if;

  return query
  select
    v.name,
    pg_catalog.to_regprocedure(v.signature) is not null as is_present,
    case
      when pg_catalog.to_regprocedure(v.signature) is null then false
      else pg_catalog.has_function_privilege(
        current_user,
        pg_catalog.to_regprocedure(v.signature),
        'EXECUTE'
      )
    end as can_execute
  from (values
    ('ai_agent_set_status', 'public.ai_agent_set_status(uuid,text)'),
    ('ai_task_assign', 'public.ai_task_assign(uuid,text,text[])'),
    ('ai_task_cancel', 'public.ai_task_cancel(uuid,text)'),
    ('ai_approval_decide', 'public.ai_approval_decide(uuid,boolean,text)'),
    ('ai_task_worker_authorize', 'public.ai_task_worker_authorize(uuid)'),
    ('ai_agent_revoke', 'public.ai_agent_revoke(uuid,text)'),
    ('ai_agent_restore', 'public.ai_agent_restore(uuid,text[])')
  ) as v(name, signature)
  order by v.name;
end;
$$;

revoke all on function public.ai_workforce_probe() from public, anon;
grant execute on function public.ai_workforce_probe() to authenticated, service_role;

notify pgrst, 'reload schema';
