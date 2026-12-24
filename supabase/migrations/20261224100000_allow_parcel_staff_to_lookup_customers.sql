-- Cho phép nhân viên có quyền Gửi hàng tra cứu khách hàng đã lưu trong chính tenant.
-- Giữ nguyên ranh giới tenant; không mở quyền đọc hồ sơ nhà xe khác.
drop policy if exists customers_select on public.customers;
create policy customers_select on public.customers for select to authenticated
  using (
    tenant_id = app.current_tenant_id()
    and (app.has_permission('ticket.sell') or app.has_permission('parcel.manage'))
  );
