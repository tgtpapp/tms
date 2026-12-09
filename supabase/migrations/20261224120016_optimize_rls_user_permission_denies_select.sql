-- Tối ưu initplan cho user_permission_denies_select; giữ nguyên phạm vi quyền hiện hành.
alter policy user_permission_denies_select on public.user_permission_denies using (tenant_id = app.current_tenant_id() and (user_id = (select auth.uid()) or app.has_permission('user.view')));
