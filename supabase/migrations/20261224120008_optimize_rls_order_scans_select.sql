-- Tối ưu initplan cho order_scans_select; giữ nguyên phạm vi quyền hiện hành.
alter policy order_scans_select on public.order_scans using (tenant_id = app.current_tenant_id() and (created_by = (select auth.uid()) or (trip_id is not null and app.is_my_trip(trip_id)) or app.has_permission('archive.view') or app.can_issue_order()));
