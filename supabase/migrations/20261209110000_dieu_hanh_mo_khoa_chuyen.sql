-- =====================================================================
-- Điều hành (trip.manage) cũng mở / khóa sửa chuyến đã xuất bến, không chỉ quản trị (settings.manage).
-- Khi đã mở khóa thì sửa xe, giờ, tổ lái, vé và hủy chuyến được như bình thường.
-- =====================================================================

create or replace function public.set_trip_edit_lock(p_trip_id uuid, p_unlock boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_tid uuid := app.current_tenant_id();
begin
  -- Quyền mới sau 20261120110000: điều hành = trip.edit, quản trị = settings.edit
  if v_tid is null or not (app.has_permission('trip.edit') or app.has_permission('settings.edit')) then
    raise exception 'Chỉ điều hành hoặc quản trị nhà xe mới mở khóa được' using errcode = '42501';
  end if;
  update public.trips
  set edit_unlocked_at = case when p_unlock then now() end,
      edit_unlocked_by = case when p_unlock then auth.uid() end
  where tenant_id = v_tid and id = p_trip_id and departed_at is not null;
  if not found then
    raise exception 'Không tìm thấy chuyến đã xuất bến' using errcode = 'P0002';
  end if;
end;
$$;
revoke execute on function public.set_trip_edit_lock(uuid, boolean) from public, anon, authenticated;
grant execute on function public.set_trip_edit_lock(uuid, boolean) to authenticated;
