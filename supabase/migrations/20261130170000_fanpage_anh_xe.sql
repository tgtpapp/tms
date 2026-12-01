-- =====================================================================
-- Bỏ mod Ảnh quảng bá: bài fanpage lấy ảnh từ ảnh xe đang lưu trong app (<mã nhà xe>/anh_xe/<mã xe>.jpg).
-- Chỉ thay hàm set_fanpage_post (kiểm tra tên ảnh); không xóa ảnh đã tải lên trong thư viện cũ.
-- =====================================================================

create or replace function public.set_fanpage_post(p_id uuid, p_content text, p_photos text[], p_scheduled_for timestamptz, p_approve boolean)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_tid uuid := app.current_tenant_id();
  v_photos text[] := coalesce(p_photos, '{}');
  v_row public.fanpage_posts;
  v_n int;
  v_id uuid;
begin
  if v_tid is null or not app.has_permission('settings.edit') then
    raise exception 'Không có quyền sửa fanpage' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_content, ''))) = 0 or length(p_content) > 2000 then
    raise exception 'Nội dung bài phải từ 1 đến 2000 ký tự' using errcode = '22023';
  end if;
  if cardinality(v_photos) > 3 then
    raise exception 'Tối đa 3 ảnh mỗi bài' using errcode = '22023';
  end if;
  if p_scheduled_for is null then
    raise exception 'Thiếu giờ đăng' using errcode = '22023';
  end if;
  select count(*) into v_n from public.file_store f
   where f.tenant_id = v_tid and f.name = any(v_photos) and f.name like (v_tid::text || '/anh_xe/%');
  if v_n <> cardinality(v_photos) then
    raise exception 'Ảnh không phải ảnh xe của nhà xe này' using errcode = '22023';
  end if;

  if p_id is null then
    insert into public.fanpage_posts (tenant_id, kind, status, content, photos, scheduled_for, approved_by)
    values (v_tid, 'tay', case when p_approve then 'da_duyet' else 'nhap' end, p_content, v_photos, p_scheduled_for,
            case when p_approve then auth.uid() end)
    returning id into v_id;
  else
    select * into v_row from public.fanpage_posts where id = p_id and tenant_id = v_tid for update;
    if not found then raise exception 'Không tìm thấy bài' using errcode = 'P0002'; end if;
    if v_row.status not in ('nhap', 'da_duyet', 'loi') then
      raise exception 'Bài đã đăng hoặc đã bỏ qua, không sửa được' using errcode = '22023';
    end if;
    update public.fanpage_posts
       set content = p_content, photos = v_photos, scheduled_for = p_scheduled_for,
           status = case when p_approve then 'da_duyet' else 'nhap' end,
           approved_by = case when p_approve then auth.uid() else null end,
           error = null, updated_at = now()
     where id = p_id and tenant_id = v_tid
    returning id into v_id;
  end if;
  return v_id;
end $$;
revoke execute on function public.set_fanpage_post(uuid, text, text[], timestamptz, boolean) from public, anon, authenticated;
grant execute on function public.set_fanpage_post(uuid, text, text[], timestamptz, boolean) to authenticated;
