-- =====================================================================
-- Lưu trữ hồ sơ: nhân viên được gán vai trò theo CHI NHÁNH / PHÒNG VÉ (phạm vi branch / ticket_office)
-- không thấy và không lưu được hồ sơ, vì các chính sách RLS của archive_items / archive_folders
-- kiểm quyền bằng app.has_permission(...) không có chi nhánh → luôn false với phạm vi chi nhánh.
-- Hồ sơ lưu trữ không có khái niệm chi nhánh, nên quyền Xem / Thêm / Sửa / Xóa lưu trữ kiểm theo
-- "có quyền ở bất kỳ phạm vi nào" (app.has_permission_anywhere), đúng như máy chủ đã kiểm trước khi ghi.
-- Không đổi bảng, vai trò hay quyền; chỉ đổi 8 chính sách của 2 bảng này.
-- =====================================================================

drop policy if exists archive_folders_select on public.archive_folders;
drop policy if exists archive_folders_insert on public.archive_folders;
drop policy if exists archive_folders_update on public.archive_folders;
drop policy if exists archive_folders_delete on public.archive_folders;
drop policy if exists archive_items_select on public.archive_items;
drop policy if exists archive_items_insert on public.archive_items;
drop policy if exists archive_items_update on public.archive_items;
drop policy if exists archive_items_delete on public.archive_items;

create policy archive_folders_select on public.archive_folders for select to authenticated
  using (tenant_id = app.current_tenant_id() and app.has_permission_anywhere('archive.view'));
create policy archive_folders_insert on public.archive_folders for insert to authenticated
  with check (tenant_id = app.current_tenant_id() and app.has_permission_anywhere('archive.add'));
create policy archive_folders_update on public.archive_folders for update to authenticated
  using (tenant_id = app.current_tenant_id() and app.has_permission_anywhere('archive.edit'))
  with check (tenant_id = app.current_tenant_id() and app.has_permission_anywhere('archive.edit'));
create policy archive_folders_delete on public.archive_folders for delete to authenticated
  using (tenant_id = app.current_tenant_id() and app.has_permission_anywhere('archive.delete'));

create policy archive_items_select on public.archive_items for select to authenticated
  using (tenant_id = app.current_tenant_id() and app.has_permission_anywhere('archive.view'));
create policy archive_items_insert on public.archive_items for insert to authenticated
  with check (tenant_id = app.current_tenant_id() and app.has_permission_anywhere('archive.add'));
create policy archive_items_update on public.archive_items for update to authenticated
  using (tenant_id = app.current_tenant_id() and app.has_permission_anywhere('archive.edit'))
  with check (tenant_id = app.current_tenant_id() and app.has_permission_anywhere('archive.edit'));
create policy archive_items_delete on public.archive_items for delete to authenticated
  using (tenant_id = app.current_tenant_id() and app.has_permission_anywhere('archive.delete'));
