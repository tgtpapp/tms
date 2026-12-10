-- Siết quyền đọc thư viện banner: giao diện chỉ hiển thị mục thiết kế cho người có settings.view/settings.edit.
-- RLS vẫn cô lập tenant; bucket ảnh giữ private, signed URL chỉ cấp sau khi đọc được object.
drop policy if exists banner_designs_select on public.banner_designs;
create policy banner_designs_select on public.banner_designs for select to authenticated
  using (
    tenant_id = app.current_tenant_id()
    and (app.has_permission('settings.view') or app.has_permission('settings.edit'))
  );

drop policy if exists banner_designs_obj_select on storage.objects;
create policy banner_designs_obj_select on storage.objects for select to authenticated
  using (
    bucket_id = 'banner-designs'
    and (storage.foldername(name))[1] = app.current_tenant_id()::text
    and (app.has_permission('settings.view') or app.has_permission('settings.edit'))
  );
