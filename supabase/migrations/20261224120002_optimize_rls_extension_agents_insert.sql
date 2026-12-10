-- Tối ưu initplan cho extension_agents_insert; giữ nguyên phạm vi quyền hiện hành.
alter policy extension_agents_insert on public.extension_agents with check (tenant_id = app.current_tenant_id() and user_id = (select auth.uid()) and app.has_permission('trip.add'));
