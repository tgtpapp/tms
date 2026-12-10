-- Tối ưu initplan cho app_users_select; giữ nguyên phạm vi quyền hiện hành.
alter policy app_users_select on public.app_users using ((id = (select auth.uid())) or ((tenant_id = app.current_tenant_id()) and app.can_read_user(id)));
