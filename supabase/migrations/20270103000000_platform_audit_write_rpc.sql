-- =====================================================================
-- Super Admin: RPC ghi nhật ký kiểm toán cấp nền tảng cho các thao tác
-- không gắn với nhà xe cụ thể (infrastructure, migration, …)
-- Chỉ Super Admin được gọi. Không đọc dữ liệu nghiệp vụ nhà xe.
-- =====================================================================

create function public.platform_write_audit(
  p_action text,
  p_entity text,
  p_entity_id text default null,
  p_detail jsonb default '{}'::jsonb
)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;

  insert into public.audit_logs (tenant_id, actor_id, action, entity, entity_id, detail)
  values (
    null,
    auth.uid(),
    lower(p_action),
    p_entity,
    p_entity_id,
    p_detail
  );
end;
$$;

revoke execute on function public.platform_write_audit(text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.platform_write_audit(text, text, text, jsonb) to authenticated;
