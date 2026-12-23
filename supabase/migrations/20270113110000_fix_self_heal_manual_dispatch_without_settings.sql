-- SA05: manual self-heal must work before any schedule settings have been saved.
-- Create only the default OFF row; never enable scheduled maintenance implicitly.
create or replace function public.platform_self_heal_run_now()
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
  v_stop boolean;
begin
  if auth.uid() is null or not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode='42501';
  end if;

  insert into public.platform_self_heal_settings(id)
  values(true)
  on conflict(id) do nothing;

  select stop_requested into v_stop
  from public.platform_self_heal_settings
  where id=true
  for update;

  if not found or coalesce(v_stop,true) then
    raise exception 'Đang bật dừng khẩn cấp. Hãy chủ động lưu lại cấu hình và bật lại trước khi chạy.' using errcode='55000';
  end if;

  insert into public.platform_self_heal_runs(requested_by,mode,status)
  values(auth.uid(),'manual','queued')
  returning id into v_id;

  insert into public.audit_logs(tenant_id,actor_id,action,entity,entity_id,detail)
  values(null,auth.uid(),'request','platform_self_heal_run',v_id::text,jsonb_build_object('mode','manual'));

  return v_id;
end;
$$;

revoke execute on function public.platform_self_heal_run_now() from public, anon;
grant execute on function public.platform_self_heal_run_now() to authenticated;
