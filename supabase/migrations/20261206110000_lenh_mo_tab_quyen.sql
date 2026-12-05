-- =====================================================================
-- Sửa quyền của hàng đợi lệnh "đọc lịch từ tab Vexere" (extension_commands).
-- Lỗi: các chính sách dùng mã quyền 'trip.manage'. Mã này chỉ là nhóm trên giao diện,
-- trong DB không còn dòng nào mang mã đó (xem 20261120110000), nên mọi tài khoản đều bị chặn,
-- kể cả Chủ nhà xe và Quản trị ("new row violates row-level security policy").
-- Cách sửa: dùng đúng mã quyền mà hàm tạo chuyến dùng:
-- - xem hàng đợi: trip.view
-- - thêm / nhận / ghi kết quả lệnh: trip.add (giống add_extra_trip, là quyền để thêm chuyến mới)
-- Chạy lại an toàn (idempotent): drop policy if exists rồi create lại.
-- =====================================================================

drop policy if exists extension_commands_select on public.extension_commands;
create policy extension_commands_select on public.extension_commands for select to authenticated
  using (tenant_id = app.current_tenant_id() and app.has_permission('trip.view'));

drop policy if exists extension_commands_insert on public.extension_commands;
create policy extension_commands_insert on public.extension_commands for insert to authenticated
  with check (tenant_id = app.current_tenant_id() and app.has_permission('trip.add') and status = 'cho' and result is null);

drop policy if exists extension_commands_update on public.extension_commands;
create policy extension_commands_update on public.extension_commands for update to authenticated
  using (tenant_id = app.current_tenant_id() and app.has_permission('trip.add'))
  with check (tenant_id = app.current_tenant_id() and app.has_permission('trip.add'));
