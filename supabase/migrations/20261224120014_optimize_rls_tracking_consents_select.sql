-- Tối ưu initplan cho tracking_consents_select; giữ nguyên phạm vi quyền hiện hành.
alter policy tracking_consents_select on public.tracking_consents using (tenant_id = app.current_tenant_id() and (user_id = (select auth.uid()) or app.is_tenant_admin()));
