-- =====================================================================
-- Super Admin: đổi trạng thái nhà xe (kích hoạt / tạm ngưng).
-- Chỉ Super Admin được gọi. Nhà xe tạm ngưng vẫn giữ dữ liệu, chỉ không cho
-- nhân viên nhà xe đó đăng nhập / thao tác nghiệp vụ (để lại cho các module
-- tenant xử lý phần chặn truy cập khi status <> 'active').
-- =====================================================================

create or replace function public.set_tenant_status(p_tenant_id uuid, p_status text)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not app.is_platform_admin() then
    raise exception 'Chỉ Super Admin' using errcode = '42501';
  end if;

  if p_status not in ('active', 'suspended', 'pending') then
    raise exception 'Trạng thái không hợp lệ' using errcode = '22023';
  end if;

  if not exists (select 1 from public.tenants where id = p_tenant_id) then
    raise exception 'Không tìm thấy nhà xe' using errcode = 'P0002';
  end if;

  update public.tenants set status = p_status where id = p_tenant_id;
end;
$$;

revoke execute on function public.set_tenant_status(uuid, text) from public, anon;
grant execute on function public.set_tenant_status(uuid, text) to authenticated, service_role;
