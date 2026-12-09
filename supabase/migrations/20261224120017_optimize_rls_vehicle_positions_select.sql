-- Tối ưu initplan cho vehicle_positions_select; giữ nguyên phạm vi quyền hiện hành.
alter policy vehicle_positions_select on public.vehicle_positions using (tenant_id = app.current_tenant_id() and (app.has_permission('trip.view') or app.is_tenant_admin() or user_id = (select auth.uid())));
