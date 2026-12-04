-- =====================================================================
-- Lưu trữ hồ sơ chậm: chính sách RLS gọi app.has_permission_anywhere(...) cho TỪNG DÒNG
-- (1000 dòng ≈ 750 ms), nên tải 6 nghìn hồ sơ mất nhiều giây.
-- Bọc lời gọi trong (select ...) để Postgres chỉ tính một lần cho cả câu lệnh (1000 dòng ≈ 5 ms).
-- Điều kiện không đổi: vẫn là tenant_id = nhà xe hiện tại và có quyền archive.* ở bất kỳ phạm vi nào.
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
  using (tenant_id = app.current_tenant_id() and (select app.has_permission_anywhere('archive.view')));
create policy archive_folders_insert on public.archive_folders for insert to authenticated
  with check (tenant_id = app.current_tenant_id() and (select app.has_permission_anywhere('archive.add')));
create policy archive_folders_update on public.archive_folders for update to authenticated
  using (tenant_id = app.current_tenant_id() and (select app.has_permission_anywhere('archive.edit')))
  with check (tenant_id = app.current_tenant_id() and (select app.has_permission_anywhere('archive.edit')));
create policy archive_folders_delete on public.archive_folders for delete to authenticated
  using (tenant_id = app.current_tenant_id() and (select app.has_permission_anywhere('archive.delete')));

create policy archive_items_select on public.archive_items for select to authenticated
  using (tenant_id = app.current_tenant_id() and (select app.has_permission_anywhere('archive.view')));
create policy archive_items_insert on public.archive_items for insert to authenticated
  with check (tenant_id = app.current_tenant_id() and (select app.has_permission_anywhere('archive.add')));
create policy archive_items_update on public.archive_items for update to authenticated
  using (tenant_id = app.current_tenant_id() and (select app.has_permission_anywhere('archive.edit')))
  with check (tenant_id = app.current_tenant_id() and (select app.has_permission_anywhere('archive.edit')));
create policy archive_items_delete on public.archive_items for delete to authenticated
  using (tenant_id = app.current_tenant_id() and (select app.has_permission_anywhere('archive.delete')));
