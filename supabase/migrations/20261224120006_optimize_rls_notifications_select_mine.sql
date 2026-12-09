-- Tối ưu initplan cho notifications_select_mine; giữ nguyên phạm vi quyền hiện hành.
alter policy notifications_select_mine on public.notifications using (tenant_id = app.current_tenant_id() and user_id = (select auth.uid()));
