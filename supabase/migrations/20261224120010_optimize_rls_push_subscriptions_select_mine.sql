-- Tối ưu initplan cho push_subscriptions_select_mine; giữ nguyên phạm vi quyền hiện hành.
alter policy push_subscriptions_select_mine on public.push_subscriptions using (tenant_id = app.current_tenant_id() and user_id = (select auth.uid()));
