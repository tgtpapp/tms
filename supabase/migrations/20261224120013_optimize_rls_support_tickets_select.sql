-- Tối ưu initplan cho support_tickets_select; giữ nguyên phạm vi quyền hiện hành.
alter policy support_tickets_select on public.support_tickets using (tenant_id = app.current_tenant_id() and (created_by = (select auth.uid()) or app.support_can_handle()));
