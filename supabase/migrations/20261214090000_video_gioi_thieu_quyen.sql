-- Sửa quyền bucket gioi-thieu: quyền cấu hình nhà xe trong role_permissions là settings.edit (không phải settings.manage).
drop policy if exists gioi_thieu_insert on storage.objects;
drop policy if exists gioi_thieu_update on storage.objects;
drop policy if exists gioi_thieu_delete on storage.objects;

create policy gioi_thieu_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'gioi-thieu' and (storage.foldername(name))[1] = app.current_tenant_id()::text
              and app.has_permission('settings.edit'));

create policy gioi_thieu_update on storage.objects for update to authenticated
  using (bucket_id = 'gioi-thieu' and (storage.foldername(name))[1] = app.current_tenant_id()::text
         and app.has_permission('settings.edit'))
  with check (bucket_id = 'gioi-thieu' and (storage.foldername(name))[1] = app.current_tenant_id()::text
              and app.has_permission('settings.edit'));

create policy gioi_thieu_delete on storage.objects for delete to authenticated
  using (bucket_id = 'gioi-thieu' and (storage.foldername(name))[1] = app.current_tenant_id()::text
         and app.has_permission('settings.edit'));
