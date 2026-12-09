-- Tối ưu initplan cho extension_agents_update; giữ nguyên phạm vi quyền hiện hành.
alter policy extension_agents_update on public.extension_agents using (tenant_id = app.current_tenant_id() and user_id = (select auth.uid())) with check (tenant_id = app.current_tenant_id() and user_id = (select auth.uid()));
