-- Tối ưu initplan cho ledger_transactions_select; giữ nguyên phạm vi quyền hiện hành.
alter policy ledger_transactions_select on public.ledger_transactions using (tenant_id = app.current_tenant_id() and (app.has_permission('settings.view') or created_by = (select auth.uid())));
