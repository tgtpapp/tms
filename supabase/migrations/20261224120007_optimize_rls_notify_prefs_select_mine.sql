-- Tối ưu initplan cho notify_prefs_select_mine; giữ nguyên phạm vi quyền hiện hành.
alter policy notify_prefs_select_mine on public.notify_prefs using (tenant_id = app.current_tenant_id() and user_id = (select auth.uid()));
