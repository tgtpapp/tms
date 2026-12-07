-- Video giới thiệu nhà xe: bucket riêng, tối đa 100 MB, chỉ MP4.
-- Đường dẫn: {tenant_id}/gioi-thieu-60s.mp4. Xem: mọi người dùng trong nhà xe. Tải lên, thay, xóa: settings.manage.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('gioi-thieu', 'gioi-thieu', false, 104857600, array['video/mp4'])
on conflict (id) do update set public = false, file_size_limit = 104857600, allowed_mime_types = array['video/mp4'];

create policy gioi_thieu_select on storage.objects for select to authenticated
  using (bucket_id = 'gioi-thieu' and (storage.foldername(name))[1] = app.current_tenant_id()::text);

create policy gioi_thieu_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'gioi-thieu' and (storage.foldername(name))[1] = app.current_tenant_id()::text
              and app.has_permission('settings.manage'));

create policy gioi_thieu_update on storage.objects for update to authenticated
  using (bucket_id = 'gioi-thieu' and (storage.foldername(name))[1] = app.current_tenant_id()::text
         and app.has_permission('settings.manage'))
  with check (bucket_id = 'gioi-thieu' and (storage.foldername(name))[1] = app.current_tenant_id()::text
              and app.has_permission('settings.manage'));

create policy gioi_thieu_delete on storage.objects for delete to authenticated
  using (bucket_id = 'gioi-thieu' and (storage.foldername(name))[1] = app.current_tenant_id()::text
         and app.has_permission('settings.manage'));
