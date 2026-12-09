-- Tối ưu initplan cho ledger_lines_select; giữ nguyên phạm vi quyền hiện hành.
alter policy ledger_lines_select on public.ledger_lines using (tenant_id = app.current_tenant_id() and (app.has_permission('settings.view') or holder_id = (select auth.uid())));
