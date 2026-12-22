-- =====================================================================
-- Super Admin: danh sách tài khoản Super Admin + nhật ký kiểm toán cấp nền tảng
-- Chỉ Super Admin được gọi. Không đọc/sửa dữ liệu nghiệp vụ bên trong nhà xe.
-- Không xóa hoặc thay đổi migration đã triển khai; chỉ thêm hàm/RPC mới.
-- =====================================================================

-- RPC: liệt kê tất cả tài khoản Super Admin (email từ auth.users)
-- CREATE OR REPLACE is required because the earlier email-type correction
-- migration already defines this same signature in a clean replay.
create or replace function public.platform_admins_list()
returns table (
  user_id uuid,
  email text,
  created_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  return query
  select pa.user_id, au.email::text, pa.created_at
  from public.platform_admins pa
  join auth.users au on au.id = pa.user_id
  order by pa.created_at desc;
end;
$$;

revoke execute on function public.platform_admins_list() from public, anon, authenticated;
grant execute on function public.platform_admins_list() to authenticated;

-- RPC: nhật ký kiểm toán cấp nền tảng (toàn hệ thống, không giới hạn nhà xe)
create or replace function public.platform_audit_logs_list(
  p_limit integer default 200,
  p_offset integer default 0
)
returns table (
  id bigint,
  tenant_id uuid,
  actor_id uuid,
  actor_email text,
  action text,
  entity text,
  entity_id text,
  detail jsonb,
  created_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;
  return query
  select al.id, al.tenant_id, al.actor_id, au.email::text, al.action, al.entity,
         al.entity_id, al.detail, al.created_at
  from public.audit_logs al
  left join auth.users au on au.id = al.actor_id
  -- Chỉ đọc audit cấp nền tảng; tuyệt đối không trả nhật ký nghiệp vụ của tenant.
  where al.tenant_id is null
  order by al.created_at desc, al.id desc
  limit least(greatest(coalesce(p_limit, 50), 1), 200)
  offset greatest(coalesce(p_offset, 0), 0);
end;
$$;

revoke execute on function public.platform_audit_logs_list(integer, integer) from public, anon, authenticated;
grant execute on function public.platform_audit_logs_list(integer, integer) to authenticated;

-- Thay thế RPC cũ 2 tham số để không còn đường đổi trạng thái thiếu lý do/thiếu audit.
drop function if exists public.set_tenant_status(uuid, text);

-- Cập nhật set_tenant_status: thêm lý do + ghi nhật ký kiểm toán cấp nền tảng
create or replace function public.set_tenant_status(
  p_tenant_id uuid,
  p_status text,
  p_reason text default null
)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;

  if p_status not in ('active', 'suspended', 'pending') then
    raise exception 'Trạng thái không hợp lệ' using errcode = '22023';
  end if;
  if nullif(trim(p_reason), '') is null then
    raise exception 'Bắt buộc nhập lý do thay đổi trạng thái' using errcode = '22023';
  end if;

  if not exists (select 1 from public.tenants where id = p_tenant_id) then
    raise exception 'Không tìm thấy nhà xe' using errcode = 'P0002';
  end if;

  update public.tenants set status = p_status where id = p_tenant_id;

  -- Ghi nhật ký kiểm toán cấp nền tảng, không lưu trong phạm vi dữ liệu vận hành tenant.
  insert into public.audit_logs (tenant_id, actor_id, action, entity, entity_id, detail)
  values (
    null,
    auth.uid(),
    'update',
    'tenants',
    p_tenant_id::text,
    jsonb_build_object(
      'tenant_id', p_tenant_id,
      'status', p_status,
      'reason', p_reason
    )
  );
end;
$$;

revoke execute on function public.set_tenant_status(uuid, text, text) from public, anon;
grant execute on function public.set_tenant_status(uuid, text, text) to authenticated, service_role;
