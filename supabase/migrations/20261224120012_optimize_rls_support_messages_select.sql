-- Tối ưu initplan cho support_messages_select; giữ nguyên phạm vi quyền hiện hành.
alter policy support_messages_select on public.support_messages using (tenant_id = app.current_tenant_id() and exists (select 1 from public.support_tickets t where t.tenant_id = support_messages.tenant_id and t.id = support_messages.ticket_id and (t.created_by = (select auth.uid()) or app.support_can_handle())));
