-- Tối ưu RLS: cố định kết quả auth.uid() một lần mỗi câu lệnh thay vì mỗi dòng.
-- Không thay đổi phạm vi quyền; chỉ tối ưu các policy đã được Supabase Performance Advisor chỉ ra.

alter policy app_users_select on public.app_users
  using ((id = (select auth.uid())) or ((tenant_id = app.current_tenant_id()) and app.can_read_user(id)));

alter policy extension_agents_insert on public.extension_agents
  with check (tenant_id = app.current_tenant_id() and user_id = (select auth.uid()) and app.has_permission('trip.add'));

alter policy extension_agents_update on public.extension_agents
  using (tenant_id = app.current_tenant_id() and user_id = (select auth.uid()))
  with check (tenant_id = app.current_tenant_id() and user_id = (select auth.uid()));

alter policy ledger_lines_select on public.ledger_lines
  using (tenant_id = app.current_tenant_id() and (app.has_permission('settings.view') or holder_id = (select auth.uid())));

alter policy ledger_transactions_select on public.ledger_transactions
  using (tenant_id = app.current_tenant_id() and (app.has_permission('settings.view') or created_by = (select auth.uid())));

alter policy notifications_select_mine on public.notifications
  using (tenant_id = app.current_tenant_id() and user_id = (select auth.uid()));

alter policy notify_prefs_select_mine on public.notify_prefs
  using (tenant_id = app.current_tenant_id() and user_id = (select auth.uid()));

alter policy order_scans_select on public.order_scans
  using (tenant_id = app.current_tenant_id()
    and (created_by = (select auth.uid()) or (trip_id is not null and app.is_my_trip(trip_id))
      or app.has_permission('archive.view') or app.can_issue_order()));

alter policy platform_admins_select on public.platform_admins
  using (user_id = (select auth.uid()));

alter policy push_subscriptions_select_mine on public.push_subscriptions
  using (tenant_id = app.current_tenant_id() and user_id = (select auth.uid()));

alter policy session_devices_own on public.session_devices
  using (user_id = (select auth.uid()));

alter policy support_messages_select on public.support_messages
  using (tenant_id = app.current_tenant_id() and exists (
    select 1 from public.support_tickets t
    where t.tenant_id = support_messages.tenant_id
      and t.id = support_messages.ticket_id
      and (t.created_by = (select auth.uid()) or app.support_can_handle())
  ));

alter policy support_tickets_select on public.support_tickets
  using (tenant_id = app.current_tenant_id()
    and (created_by = (select auth.uid()) or app.support_can_handle()));

alter policy tracking_consents_select on public.tracking_consents
  using (tenant_id = app.current_tenant_id()
    and (user_id = (select auth.uid()) or app.is_tenant_admin()));

alter policy trusted_devices_own on public.trusted_devices
  using (user_id = (select auth.uid()));

alter policy user_permission_denies_select on public.user_permission_denies
  using (tenant_id = app.current_tenant_id()
    and (user_id = (select auth.uid()) or app.has_permission('user.view')));

alter policy vehicle_positions_select on public.vehicle_positions
  using (tenant_id = app.current_tenant_id()
    and (app.has_permission('trip.view') or app.is_tenant_admin() or user_id = (select auth.uid())));
